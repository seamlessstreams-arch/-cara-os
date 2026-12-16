// ══════════════════════════════════════════════════════════════════════════════
// Cara STUDIO — CARE EVENT → SUGGESTED RECORD BRIDGE  (Milestone 12)
//
// When a Care Event is verified, Cara drafts the matching written record
// (behaviour note, incident summary, risk update, reflection, etc.) and
// pushes it into the Suggested Records commit queue (M10). The manager
// then edits or commits, exactly like any other Cara suggestion.
//
// Idempotent: re-running for the same Care Event will not create a
// second suggestion of the same record_type — the existing one is
// returned instead. This keeps the M10 queue clean if a verifier
// triggers more than once or the bridge is replayed.
//
// Spec invariant: Cara drafts. Humans decide. Only authorised humans
// approve and commit to the official record.
// ══════════════════════════════════════════════════════════════════════════════

import { db } from "@/lib/db/store";
import type {
  CareEvent,
  CareEventCategory,
  EvidencePrompt,
} from "@/types/care-events";
import type {
  CaraSuggestedRecord,
  CaraSuggestedRecordType,
  CaraSuggestedSourceRef,
} from "@/types/cara-studio";
import {
  proposeSuggestedRecord,
  findExistingSuggestionForCareEvent,
} from "@/lib/cara/cara-suggested-records";
import { efhSignSpotting } from "@/lib/cara/contextual-safeguarding";

/**
 * Care Event category → which written records Cara should draft on verify.
 * A category may map to more than one record type. Daily/general categories
 * are intentionally excluded — the daily log routing already covers them.
 */
const RECORDS_BY_CATEGORY: Partial<Record<CareEventCategory, CaraSuggestedRecordType[]>> = {
  behaviour:             ["behaviour_note", "reflection"],
  safeguarding:          ["incident_summary", "risk_update"],
  missing_episode:       ["incident_summary", "risk_update"],
  physical_intervention: ["incident_summary", "risk_update"],
  restraint:             ["incident_summary", "risk_update"],
  complaint:             ["reflection"],
  health:                ["care_plan_update"],
  medication:            ["reflection"],
  wellbeing:             ["keywork_summary"],
};

/**
 * Build a short Cara-flavoured body draft from the source Care Event.
 */
function draftBody(event: CareEvent, recordType: CaraSuggestedRecordType): string {
  const lines: string[] = [];
  lines.push(`Drafted by Cara from verified care event "${event.title}" on ${event.event_date}.`);
  lines.push("");
  lines.push(event.content);

  const completedPrompts = (event.evidence_prompts ?? []).filter(
    (p: EvidencePrompt) => p.completed && p.answer,
  );
  if (completedPrompts.length > 0) {
    lines.push("");
    lines.push("Evidence captured at time of recording:");
    for (const p of completedPrompts) {
      lines.push(`- ${p.question} ${p.answer}`);
    }
  }

  if (recordType === "incident_summary" || recordType === "risk_update") {
    lines.push("");
    lines.push(
      "Cara draft only — manager to confirm wording, statutory categorisation and any onward referrals before committing to the official record.",
    );
  } else {
    lines.push("");
    lines.push(
      "Cara draft only — manager to confirm wording before committing to the record.",
    );
  }

  return lines.join("\n");
}

function draftTitle(event: CareEvent, recordType: CaraSuggestedRecordType): string {
  switch (recordType) {
    case "incident_summary":
      return `Incident summary — ${event.title}`;
    case "risk_update":
      return `Risk update — ${event.title}`;
    case "behaviour_note":
      return `Behaviour note — ${event.title}`;
    case "reflection":
      return `Reflection — ${event.title}`;
    case "keywork_summary":
      return `Keywork summary — ${event.title}`;
    case "care_plan_update":
      return `Care plan update — ${event.title}`;
    case "daily_log_summary":
      return `Daily log summary — ${event.title}`;
    case "exploitation_screening":
      return `Possible exploitation indicators — consider screening — ${event.title}`;
  }
}

/**
 * Build the EFH sign-spotting haystack for a care event: title, free-text
 * content, and any completed evidence-prompt answers. Exploitation cues turn up
 * in daily logs and keywork notes as readily as in safeguarding records, so
 * this is deliberately category-agnostic.
 */
function efhTextForEvent(event: CareEvent): string {
  return [
    event.title,
    event.content,
    ...(event.evidence_prompts ?? [])
      .filter((p: EvidencePrompt) => p.completed && p.answer)
      .map((p: EvidencePrompt) => String(p.answer)),
  ].join("\n");
}

/**
 * Body for an exploitation-screening prompt. Quotes the cue that fired (never
 * invents), names the context, and holds the guardianship-not-surveillance
 * framing: these are indicators to screen and disrupt, not proof of wrongdoing.
 */
function draftExploitationBody(
  event: CareEvent,
  signs: ReturnType<typeof efhSignSpotting>,
): string {
  const lines: string[] = [];
  lines.push(
    `Cara spotted possible extra-familial / exploitation indicators in verified care event "${event.title}" on ${event.event_date}.`,
  );
  lines.push("");
  lines.push("Contexts flagged (cue quoted from the record, never invented):");
  for (const s of signs) {
    lines.push(`- ${s.context}: "${s.cue}" — ${s.reflection}`);
  }
  lines.push("");
  lines.push(
    "This is a prompt to consider whether a contextual / exploitation screening (CSE, CCE, county lines, etc.) is warranted. Cara has NOT created a screening or referral — it surfaces the indicators for a practitioner to judge.",
  );
  lines.push("");
  lines.push(
    "Guardianship, not surveillance: treat these as constrained choices to understand and disrupt, never as proof a child is dangerous. Cara draft only — manager to confirm and complete any screening or referral before committing to the official record.",
  );
  return lines.join("\n");
}

/** Structured summary of the detected contexts/cues for the suggestion fields. */
function exploitationFields(
  signs: ReturnType<typeof efhSignSpotting>,
): Record<string, string | number | boolean | null> {
  return {
    detector: "efhSignSpotting",
    signal_count: signs.length,
    contexts: signs.map((s) => s.context).join(", "),
    cues: signs.map((s) => s.cue).join("; "),
  };
}

export interface BridgeResult {
  careEventId: string;
  proposed: CaraSuggestedRecord[];
  reused: CaraSuggestedRecord[];
  skipped: boolean;
  reason?: string;
}

/**
 * Propose Cara-drafted suggested records for one Care Event. Idempotent.
 *
 * @param event       The verified Care Event (or one being verified).
 * @param generatedBy Acting user id (audit trail).
 */
export async function proposeRecordsFromCareEvent(
  event: CareEvent,
  generatedBy: string,
): Promise<BridgeResult> {
  const categoryTypes = RECORDS_BY_CATEGORY[event.category] ?? [];

  // Content-based contextual-safeguarding detection runs for ANY category:
  // the extra-familial-harm cue-spotter is promoted from a passive reflection
  // into an actionable (human-approved) exploitation-screening prompt. This is
  // the one record type raised from the event TEXT rather than its category.
  const efhSigns = efhSignSpotting(efhTextForEvent(event));

  const recordTypes: CaraSuggestedRecordType[] = [...categoryTypes];
  if (efhSigns.length > 0 && !recordTypes.includes("exploitation_screening")) {
    recordTypes.push("exploitation_screening");
  }

  if (recordTypes.length === 0) {
    return {
      careEventId: event.id,
      proposed: [],
      reused: [],
      skipped: true,
      reason: `No Cara suggested records mapped for category '${event.category}' and no contextual-safeguarding markers found`,
    };
  }

  const sourceRef: CaraSuggestedSourceRef = {
    type: "care_event",
    id: event.id,
    label: `Care event – ${event.title}`,
  };

  const proposed: CaraSuggestedRecord[] = [];
  const reused: CaraSuggestedRecord[] = [];

  for (const recordType of recordTypes) {
    const existing = await findExistingSuggestionForCareEvent(
      event.home_id,
      event.id,
      recordType,
    );
    if (existing) {
      reused.push(existing);
      continue;
    }
    const isExploitation = recordType === "exploitation_screening";
    const rec = await proposeSuggestedRecord({
      homeId: event.home_id,
      childId: event.child_id,
      recordType,
      suggestedTitle: draftTitle(event, recordType),
      suggestedBody: isExploitation
        ? draftExploitationBody(event, efhSigns)
        : draftBody(event, recordType),
      suggestedFields: isExploitation ? exploitationFields(efhSigns) : undefined,
      sourceEvidence: [sourceRef],
      generatedBy,
    });
    proposed.push(rec);
  }

  return {
    careEventId: event.id,
    proposed,
    reused,
    skipped: false,
  };
}

/**
 * Bulk-bridge every verified care event in a home that has not yet been
 * bridged for any of its mapped record types. Used by the manual
 * "Draft from latest verified care events" trigger.
 */
export async function backfillSuggestedRecordsFromCareEvents(
  homeId: string,
  generatedBy: string,
  limit = 25,
): Promise<BridgeResult[]> {
  const events = db.careEvents
    .findAll()
    .filter((e) => e.home_id === homeId)
    .filter((e) => e.status === "verified" || e.status === "locked")
    .filter(
      (e) =>
        (RECORDS_BY_CATEGORY[e.category]?.length ?? 0) > 0 ||
        efhSignSpotting(efhTextForEvent(e)).length > 0,
    )
    .sort((a, b) => (a.verified_at ?? a.updated_at) < (b.verified_at ?? b.updated_at) ? 1 : -1)
    .slice(0, limit);

  // Sequential — a backfill is not latency-critical, and this keeps the write
  // volume gentle rather than firing dozens of concurrent inserts.
  const results: BridgeResult[] = [];
  for (const e of events) {
    results.push(await proposeRecordsFromCareEvent(e, generatedBy));
  }
  return results;
}

export const CARE_EVENT_BRIDGE_RECORDS_BY_CATEGORY = RECORDS_BY_CATEGORY;
