import { NextRequest, NextResponse } from "next/server";
import { careEventsDb, dal } from "@/lib/db";
import { managerToAlertId } from "@/lib/db/home-roles";
import { retryCareEventRouting } from "@/lib/care-events/route-care-event";
import { auditCareEvent, fileSubmittedEvent, notifyAboutCareEvent, routingResultText } from "@/lib/care-events/submit-care-event";
import { buildRoutingPreview, canRetryRouting, classificationFlags, classifyCareEvent } from "@/lib/care-events/routing-engine";
import { readCareEventInput } from "@/lib/care-events/care-event-input";
import { saveFailure } from "@/lib/http/storage-error";
import { textOf } from "@/lib/recording/read-input";
import {
  ALREADY_MOVED, decisionReply, returnCareEvent, unansweredQuestions, verifyCareEvent,
} from "@/lib/care-events/manager-decisions";
import { getRequestIdentity, requirePermissionAsync } from "@/lib/auth-guard";
import { hasPermission, PERMISSIONS } from "@/lib/permissions";
import type {
  CareEvent,
  SubmitCareEventPayload,
  VerifyCareEventPayload,
  ReturnCareEventPayload,
  AmendCareEventPayload,
  EvidencePrompt,
} from "@/types/care-events";
import { AWAITING_MANAGER } from "@/types/care-events";
import { readJsonBody } from "@/lib/http/read-json";

// ── Helpers ───────────────────────────────────────────────────────────────────

/** The evidence questions with staff's answers filled in. A cleared answer
 *  counts as unanswered again. */
function withAnswers(prompts: EvidencePrompt[], answers: Record<string, unknown> | undefined): EvidencePrompt[] {
  return prompts.map((p) => {
    const given = answers?.[p.id];
    if (typeof given !== "string") return p;
    const answer = given.trim();
    return { ...p, completed: answer !== "", answer: answer || undefined };
  });
}

const alreadyMoved = () => NextResponse.json({ error: ALREADY_MOVED.error }, { status: ALREADY_MOVED.status });

// ── GET /api/v1/care-events/[id] ─────────────────────────────────────────────

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const event = await careEventsDb.careEvents.findById(id);

  if (!event) {
    return NextResponse.json({ error: "Care event not found" }, { status: 404 });
  }

  const [routes, auditLog] = await Promise.all([
    careEventsDb.careEventRoutes.findByCareEvent(id),
    careEventsDb.careEventAuditLog.findByCareEvent(id),
  ]);

  // Resolve names via the live-safe dal (staff + young person are Supabase-backed),
  // so the care-event detail shows real names on a live tenant. Prefetch staff once
  // so the version-history loop below is not N+1.
  const allStaff = await dal.staff.findAll();
  const nameOf = (sid: string | null | undefined) => {
    const person = sid ? allStaff.find((s) => s.id === sid) : null;
    return person ? `${person.first_name} ${person.last_name}` : sid ?? null;
  };
  const youngPerson = event.child_id ? await dal.youngPeople.findById(event.child_id) : null;

  // Build version history chain (oldest first)
  const versionHistory: Array<{ id: string; version: number; amended_at: string | null; amendment_reason: string | null; amended_by_name: string | null }> = [];
  let cursor: { previous_version_id: string | null; version: number; amended_at: string | null; amendment_reason: string | null; amended_by: string | null } | null = event;
  while (cursor?.previous_version_id) {
    const prev: CareEvent | null = await careEventsDb.careEvents.findById(cursor.previous_version_id);
    if (!prev) break;
    versionHistory.unshift({
      id: prev.id,
      version: prev.version,
      amended_at: prev.amended_at,
      amendment_reason: prev.amendment_reason,
      amended_by_name: nameOf(prev.amended_by),
    });
    cursor = prev;
  }

  return NextResponse.json({
    data: {
      ...event,
      routes,
      audit_log: auditLog,
      routing_preview: buildRoutingPreview(routes.map((r) => r.route_type)),
      staff_name: nameOf(event.staff_id),
      child_name: youngPerson ? `${youngPerson.first_name} ${youngPerson.last_name}` : event.child_id ?? null,
      submitted_by_name: nameOf(event.submitted_by),
      verified_by_name: nameOf(event.verified_by),
      reviewed_by_name: nameOf(event.manager_id),
      returned_by_name: nameOf(event.returned_by),
      amended_by_name: nameOf(event.amended_by),
      version_history: versionHistory,
    },
  });
}

// ── PATCH /api/v1/care-events/[id] ───────────────────────────────────────────
// body.action: "submit" | "verify" | "return" | "amend" | "lock" | "retry"

export async function PATCH(
  req: NextRequest,
  ctx: { params: Promise<{ id: string }> }
) {
  try {
    return await updateCareEvent(req, ctx);
  } catch (err) {
    return saveFailure("This change", err);
  }
}

async function updateCareEvent(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
): Promise<NextResponse> {
  const { id } = await params;
  const event = await careEventsDb.careEvents.findById(id);

  if (!event) {
    return NextResponse.json({ error: "Care event not found" }, { status: 404 });
  }

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const action = body.action as string | undefined;
  if (!action) {
    return NextResponse.json({ error: "action is required" }, { status: 400 });
  }

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const actorId = identity.userId;

  // Manager-only actions require APPROVE_FORMS permission
  if (["verify", "return", "lock"].includes(action)) {
    const auth = await requirePermissionAsync(req, PERMISSIONS.APPROVE_FORMS);
    if (auth instanceof NextResponse) return auth;
  }

  switch (action) {

    // ── EDIT A DRAFT ──────────────────────────────────────────────────────────
    case "edit": {
      if (event.status !== "draft") {
        return NextResponse.json({ error: "Only a draft can be edited. Create an amendment instead." }, { status: 422 });
      }
      // The entry is recorded in its author's name, so only they change its words.
      if (event.staff_id !== actorId) {
        return NextResponse.json(
          { error: "This draft is recorded in someone else's name, so only they can change it. You can submit it as it is, or write your own entry." },
          { status: 403 }
        );
      }
      const input = await readCareEventInput(body);

      const classification = classifyCareEvent({ ...input, previous_version_id: event.previous_version_id });
      const edited = await careEventsDb.careEvents.transition(id, ["draft"], {
        ...input,
        ...classificationFlags(classification),
        // A different category asks different questions.
        ...(input.category === event.category ? {} : { evidence_prompts: classification.evidence_prompts, evidence_prompts_completed: false }),
      });
      if (!edited) return alreadyMoved();

      const changed = (Object.keys(input) as (keyof typeof input)[]).filter((k) => input[k] !== event[k]);
      await auditCareEvent(id, "care_event_edited", actorId, { changed });
      return NextResponse.json({ data: edited });
    }

    // ── SUBMIT ────────────────────────────────────────────────────────────────
    case "submit": {
      const submitBody = body as unknown as SubmitCareEventPayload;

      if (event.status !== "draft") {
        return NextResponse.json(
          { error: "This entry has already been submitted." },
          { status: 422 }
        );
      }

      // The answers arrive with the submission, so they are filled in first and
      // checked second.
      const prompts = withAnswers(event.evidence_prompts ?? [], submitBody.evidence_answers);
      const missing = unansweredQuestions(prompts);
      if (missing.length > 0) {
        return NextResponse.json(
          { error: "Please answer the required evidence questions before submitting.", unanswered_prompts: missing },
          { status: 422 }
        );
      }

      if (submitBody.staff_signature !== true) {
        return NextResponse.json(
          { error: "Staff signature is required to submit" },
          { status: 422 }
        );
      }

      const now = new Date().toISOString();
      const submitted = await careEventsDb.careEvents.transition(id, ["draft"], {
        status: "routing",
        evidence_prompts: prompts,
        evidence_prompts_completed: true,
        staff_signature: true,
        staff_signed_at: now,
        submitted_at: now,
        submitted_by: actorId,
      });
      if (!submitted) return alreadyMoved();

      const result = await fileSubmittedEvent(submitted, actorId);
      return NextResponse.json({ data: await careEventsDb.careEvents.findById(id).catch(() => submitted), result });
    }

    // ── VERIFY ────────────────────────────────────────────────────────────────
    case "verify": {
      const { manager_signature, manager_notes } = body as unknown as VerifyCareEventPayload;
      return decisionReply(await verifyCareEvent(event, actorId, { signed: manager_signature === true, notes: textOf(manager_notes) || null }));
    }

    // ── RETURN ────────────────────────────────────────────────────────────────
    case "return": {
      const { return_reason, manager_notes } = body as unknown as ReturnCareEventPayload;
      const reason = textOf(return_reason);
      if (!reason) {
        return NextResponse.json({ error: "return_reason is required when returning a record" }, { status: 422 });
      }
      return decisionReply(await returnCareEvent(event, actorId, { reason, notes: textOf(manager_notes) || null }));
    }

    // ── AMEND ─────────────────────────────────────────────────────────────────
    case "amend": {
      const amendBody = body as unknown as AmendCareEventPayload;

      if (!amendBody.amendment_reason?.trim()) {
        return NextResponse.json(
          { error: "amendment_reason is required when amending a record" },
          { status: 422 }
        );
      }

      const amendableStatuses = ["verified", "locked", "returned", "routed"];
      if (!amendableStatuses.includes(event.status)) {
        return NextResponse.json(
          { error: `Cannot amend an event with status '${event.status}'. Submit returns to manager first.` },
          { status: 422 }
        );
      }

      // A blank box is not a correction: keep what was recorded.
      const amended = {
        category: amendBody.category ?? event.category,
        title: amendBody.title?.trim() || event.title,
        content: amendBody.content?.trim() || event.content,
        mood_score: amendBody.mood_score !== undefined ? amendBody.mood_score : event.mood_score,
        is_significant: amendBody.is_significant ?? event.is_significant,
        event_date: event.event_date,
        previous_version_id: event.id,
      };
      const classification = classifyCareEvent(amended);

      // Store the new version before retiring the old one: if this fails, the
      // original must still be the entry everybody sees.
      const newVersion = await careEventsDb.careEvents.create({
        ...amended,
        child_id: event.child_id,
        shift_id: event.shift_id,
        staff_id: actorId,
        event_time: event.event_time,
        status: "draft",
        ...classificationFlags(classification),
        // A different category asks different questions.
        evidence_prompts: amended.category === event.category ? event.evidence_prompts ?? [] : classification.evidence_prompts,
        version: (event.version ?? 1) + 1,
        amendment_reason: amendBody.amendment_reason,
        amended_by: actorId,
        amended_at: new Date().toISOString(),
      });
      await careEventsDb.careEvents.patch(id, { is_current_version: false });

      await auditCareEvent(id, "care_event_amended", actorId, {
        new_version_id: newVersion.id,
        new_version: newVersion.version,
        amendment_reason: amendBody.amendment_reason,
      });

      // Notify manager that amendment requires review
      const manager = await managerToAlertId();
      if (manager && manager !== actorId) {
        await notifyAboutCareEvent(
          manager,
          "Amendment requires review",
          `"${event.title}" has been amended (version ${newVersion.version}). Reason: ${amendBody.amendment_reason}`,
          newVersion.id
        );
      }

      return NextResponse.json({ data: newVersion, previous_version_id: id }, { status: 201 });
    }

    // ── LOCK ──────────────────────────────────────────────────────────────────
    case "lock": {
      if (event.status !== "verified") {
        return NextResponse.json(
          { error: `Only verified events can be locked` },
          { status: 422 }
        );
      }

      const now = new Date().toISOString();
      const locked = await careEventsDb.careEvents.transition(id, ["verified"], { status: "locked", locked_at: now, locked_by: actorId });
      if (!locked) return alreadyMoved();
      await auditCareEvent(id, "care_event_locked", actorId, { locked_at: now }, "manager");

      return NextResponse.json({ data: await careEventsDb.careEvents.findById(id) });
    }

    // ── RETRY UNFINISHED ROUTES ───────────────────────────────────────────────
    case "retry": {
      const routes = await careEventsDb.careEventRoutes.findByCareEvent(id);
      if (!canRetryRouting(event, routes)) {
        return NextResponse.json(
          { error: "There is nothing left to retry on this entry." },
          { status: 422 }
        );
      }

      const result = await retryCareEventRouting(event, actorId);
      return NextResponse.json({
        data: await careEventsDb.careEvents.findById(id),
        result: { ...result, routing_summary_text: routingResultText(result) },
      });
    }

    // ── ANSWER THE EVIDENCE QUESTIONS ─────────────────────────────────────────
    case "update_prompts": {
      const answers = body.evidence_answers as Record<string, unknown> | undefined;
      if (!answers) {
        return NextResponse.json({ error: "evidence_answers required" }, { status: 400 });
      }

      // Answers are part of the signed entry. A draft's can be changed freely.
      // Once it is submitted, a question nobody has answered can still be
      // answered until a manager verifies the entry (Record anything files a
      // concern straight away and asks afterwards), but an answer already given
      // changes only by amendment.
      const stored = event.evidence_prompts ?? [];
      const isDraft = event.status === "draft";
      if (!isDraft && !AWAITING_MANAGER.includes(event.status)) {
        return NextResponse.json({ error: "This entry can no longer be added to. Create an amendment instead." }, { status: 422 });
      }
      if (!isDraft && event.staff_id !== actorId && !hasPermission(identity.role, PERMISSIONS.APPROVE_FORMS)) {
        return NextResponse.json(
          { error: "Only the person who recorded this entry, or a manager, can add the missing answers." },
          { status: 403 }
        );
      }
      const prompts = isDraft
        ? withAnswers(stored, answers)
        : stored.map((p) => (p.answer?.trim() ? p : withAnswers([p], answers)[0]));
      const added = prompts.filter((p, i) => p.answer?.trim() && !stored[i].answer?.trim());
      if (!isDraft && added.length === 0) {
        return NextResponse.json({ error: "Please type an answer to at least one unanswered question." }, { status: 422 });
      }

      const updated = await careEventsDb.careEvents.transition(id, isDraft ? ["draft"] : AWAITING_MANAGER, {
        evidence_prompts: prompts,
        evidence_prompts_completed: unansweredQuestions(prompts).length === 0,
      });
      if (!updated) return alreadyMoved();
      if (!isDraft) await auditCareEvent(id, "evidence_prompt_completed", actorId, { questions: added.map((p) => p.question) });
      return NextResponse.json({ data: updated });
    }

    default:
      return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
  }
}
