// ══════════════════════════════════════════════════════════════════════════════
// API: /api/hr/cases
//
// POST    /api/hr/cases             — open a new HR case
// GET     /api/hr/cases?id=...      — one case, with its actions and chronology
// GET     /api/hr/cases?staffId=... — a person's cases, newest first
// GET     /api/hr/cases             — the home's cases, newest first
// PATCH   /api/hr/cases             — update a case (status, risk, closure)
//
// Safeguarding cases are only shown to roles that can read them. Opening, reading
// and changing a case, and being refused one, are all kept in hr_audit_log.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { draftDatabase, notKept, run, type DraftRow } from "@/lib/cara/draft-review";
import { can, checkHrAccess } from "@/lib/hr/permissions";
import { ABOUT_YOU, hrActor, logHr, notAllowed, requireEmployee } from "@/lib/hr/request";
import type { HrCaseStatus, HrCaseType, HrChildImpactStatus, HrRiskLevel, HrSafeguardingStatus } from "@/lib/hr/types";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { readChoice, readTexts, requireText, textOf } from "@/lib/recording/read-input";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { generateId } from "@/lib/utils";

const CASE_TYPES: HrCaseType[] = [
  "disciplinary", "grievance", "capability", "sickness_absence", "probation",
  "conduct", "gross_misconduct", "bullying_harassment", "whistleblowing",
  "suspension", "safeguarding_allegation", "professional_boundaries",
  "medication_error", "poor_recording", "staff_conflict", "union_involvement",
  "appeal", "informal_concern", "restorative",
];
const RISK_LEVELS: HrRiskLevel[] = ["green", "amber", "red", "black"];
const SAFEGUARDING: HrSafeguardingStatus[] = [
  "not_safeguarding", "possible_safeguarding", "safeguarding_open", "lado_consulted",
  "lado_substantiated", "lado_unsubstantiated", "lado_unfounded", "lado_malicious",
];
const CHILD_IMPACT: HrChildImpactStatus[] = ["no_impact", "possible_impact", "direct_impact", "unknown"];
const STATUSES: HrCaseStatus[] = [
  "open", "investigation", "suspended", "meeting_scheduled", "outcome_pending", "awaiting_appeal", "closed", "withdrawn",
];

/** Treated as possible safeguarding, and seen by the RI, unless somebody says otherwise. */
const MAY_BE_SAFEGUARDING = new Set<HrCaseType>([
  "safeguarding_allegation", "gross_misconduct", "professional_boundaries", "medication_error",
]);

const LIST = "id, staff_id, case_type, status, risk_level, safeguarding_status, opened_at, closed_at";

// ─── POST: open a case ───────────────────────────────────────────────────────

export const POST = saving("This case", async (req: NextRequest) => {
  const actor = await hrActor(req, "case.create");
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("HR cases");
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const staffId = await requireEmployee(body.staffId, actor);
  const caseType = readChoice(body.caseType, CASE_TYPES, "type of case");
  const concern = requireText(body.concernSummary, "A summary of the concern");
  if (concern.length < 10) throw new InputError("Please say a little more about the concern (at least 10 characters).");
  const riskLevel = readChoice(body.riskLevel, RISK_LEVELS, "risk level", "amber");
  const safeguardingStatus = readChoice(
    body.safeguardingStatus, SAFEGUARDING, "safeguarding status", MAY_BE_SAFEGUARDING.has(caseType) ? "possible_safeguarding" : "not_safeguarding",
  );
  const childImpactStatus = readChoice(body.childImpactStatus, CHILD_IMPACT, "impact on children", "unknown");
  const serious = riskLevel === "red" || riskLevel === "black";
  const riOversightRequired = MAY_BE_SAFEGUARDING.has(caseType) || serious;

  const id = generateId("hrc");
  const now = new Date().toISOString();
  await run(db.from("hr_cases").insert({
    id,
    staff_id: staffId,
    home_id: tenantHomeId(),
    case_type: caseType,
    case_owner: textOf(body.caseOwner) || actor.userId,
    concern_summary: concern,
    risk_level: riskLevel,
    safeguarding_status: safeguardingStatus,
    child_impact_status: childImpactStatus,
    status: "open",
    opened_at: now,
    ri_oversight_required: riOversightRequired,
  }));

  const not_updated: string[] = [];
  try {
    await run(db.from("hr_case_chronology").insert({
      id: generateId("hrc_chr"),
      case_id: id,
      occurred_at: now,
      entry_type: "concern_raised",
      summary: concern.slice(0, 500),
      significance: serious ? "critical" : "significant",
      recorded_by: actor.userId,
    }));
  } catch (err) {
    logRecordingFailure("HR case chronology", err);
    not_updated.push("The case's chronology could not be started.");
  }
  not_updated.push(...(await logHr(db, actor, "hr_case", id, "created", {
    caseType, riskLevel, safeguardingStatus, childImpactStatus, riOversightRequired,
  })));
  return NextResponse.json({ data: { id, riOversightRequired }, not_updated });
});

// ─── GET ─────────────────────────────────────────────────────────────────────

export const GET = loading("HR cases", async (req: NextRequest) => {
  const actor = await hrActor(req, "case.read");
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("HR cases");
  const id = req.nextUrl.searchParams.get("id");

  if (id) {
    const [found] = await run(db.from("hr_cases").select("*, hr_case_actions(*), hr_case_chronology(*)").eq("id", id));
    if (!found) return NextResponse.json({ error: "Not found." }, { status: 404 });
    if (found.staff_id === actor.userId) return notAllowed(ABOUT_YOU);
    const access = checkHrAccess(actor, { action: "case.read", caseSafeguardingStatus: textOf(found.safeguarding_status) || undefined });
    await logHr(db, actor, "hr_case", id, access.allowed ? "viewed" : "restricted_access", access.allowed ? {} : { reason: access.reason });
    return access.allowed ? NextResponse.json({ data: found }) : notAllowed("This is a safeguarding case, which your role can't open.");
  }

  const staffId = req.nextUrl.searchParams.get("staffId");
  let query = db.from("hr_cases").select(LIST).neq("staff_id", actor.userId).order("opened_at", { ascending: false });
  query = staffId ? query.eq("staff_id", staffId) : query.eq("home_id", tenantHomeId());
  if (!can(actor.role, "case.read_safeguarding")) query = query.eq("safeguarding_status", "not_safeguarding");
  return NextResponse.json({ data: await run(query) });
});

// ─── PATCH: update a case ────────────────────────────────────────────────────

export const PATCH = saving("This change", async (req: NextRequest) => {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const closing = body.status === "closed";
  const actor = await hrActor(req, closing ? "case.close" : "case.update");
  if (actor instanceof NextResponse) return actor;
  const db = draftDatabase();
  if (!db) return notKept("HR cases");

  const id = textOf(body.caseId);
  const [found] = await run(db.from("hr_cases").select("staff_id, safeguarding_status").eq("id", id));
  if (!found) return NextResponse.json({ error: "Not found." }, { status: 404 });
  if (found.staff_id === actor.userId) return notAllowed(ABOUT_YOU);
  if (found.safeguarding_status !== "not_safeguarding" && !can(actor.role, "case.read_safeguarding")) {
    return notAllowed("This is a safeguarding case, which your role can't change.");
  }

  const changes: DraftRow = {};
  if (body.riskLevel) changes.risk_level = readChoice(body.riskLevel, RISK_LEVELS, "risk level");
  if (body.safeguardingStatus) changes.safeguarding_status = readChoice(body.safeguardingStatus, SAFEGUARDING, "safeguarding status");
  if (body.childImpactStatus) changes.child_impact_status = readChoice(body.childImpactStatus, CHILD_IMPACT, "impact on children");
  if (body.status) changes.status = readChoice(body.status, STATUSES, "status");
  if (body.learningActions) changes.learning_actions = readTexts(body.learningActions);
  const now = new Date().toISOString();
  if (closing) {
    changes.closed_at = now;
    changes.closure_summary = requireText(body.closureSummary, "A closing summary");
    changes.rationale_for_closure = textOf(body.rationaleForClosure) || changes.closure_summary;
  }

  const [updated] = await run(db.from("hr_cases").update({ ...changes, updated_at: now }).eq("id", id).select());
  const not_updated = await logHr(db, actor, "hr_case", id, closing ? "signed_off" : "edited", { fields: Object.keys(changes) });
  return NextResponse.json({ data: updated, not_updated });
});
