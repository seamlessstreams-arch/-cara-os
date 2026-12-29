import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { InputError } from "@/lib/http/input-error";
import { loadFailure, saving, storageFailure } from "@/lib/http/storage-error";
import { createServerClient, isSupabaseEnabled } from "@/lib/supabase/server";
import { writeIntelligenceAudit } from "@/lib/intelligence/audit";
import { passportFor, readRestrictions, restrictionText, type PassportRestriction } from "@/lib/intelligence/competence-passport";
import { intelligenceActor, intelligenceScope } from "@/lib/intelligence/request-scope";
import { PERMISSIONS } from "@/lib/permissions";
import { requireText, textOf } from "@/lib/recording/read-input";
import { staffName } from "@/lib/staffing/staff-name";
import { dal } from "@/lib/db";
import { todayStr } from "@/lib/utils";
import { staffPassportRecords, staffPassportToFlatRecord } from "@/lib/intelligence/fallback-store";

import type { SB as LooseSupabase } from "@/lib/supabase/loose-client";

/** The competence records. `?passports=1` answers everyone who works here instead, whether or not they have one yet. */
export async function GET(request: NextRequest) {
  const { searchParams } = new URL(request.url);
  const staffId = searchParams.get("staffId");

  // Live: the session's home, never ?homeId= (see request-scope.ts).
  const scope = await intelligenceScope(request, { homeId: searchParams.get("homeId") });
  if (scope instanceof NextResponse) return scope;
  const { homeId } = scope;

  if (!isSupabaseEnabled()) {
    let rows = [...staffPassportRecords];
    if (staffId) rows = rows.filter((r) => r.id === staffId);
    // `records` = flat shape for dashboard/compliance metrics; `richRecords` =
    // nested passport shape for the Staff Passport page. Both derived from the
    // same seed so they never disagree.
    return NextResponse.json({
      ok: true,
      records: rows.map(staffPassportToFlatRecord),
      richRecords: rows,
      persisted: true,
    });
  }

  const supabase = createServerClient() as unknown as LooseSupabase;
  let query = supabase.from("staff_competence_records").select("*").order("updated_at", { ascending: false });

  if (homeId) query = query.eq("home_id", homeId);
  if (staffId) query = query.eq("staff_id", staffId);

  const { data, error } = await query.limit(100);
  if (error) return storageFailure("Staff competence records", error);
  const records = (data ?? []) as Record<string, unknown>[];
  if (searchParams.get("passports") === null) return NextResponse.json({ ok: true, records, persisted: true });

  try {
    const staff = await dal.staff.findActive();
    const richRecords = staff.map((person) => passportFor(person, records.find((r) => r.staff_id === person.id)));
    return NextResponse.json({ ok: true, records, richRecords, persisted: true });
  } catch (err) {
    return loadFailure("The staff list", err);
  }
}

/**
 * camelCase field → column, for the fields a caller may set.
 *
 * This map exists to make the upsert PARTIAL. It used to list every column
 * with a `?? false` / `?? "not_started"` / `?? []` default, which meant a
 * caller sending one field wrote ALL of them: the page's "Approve Competency"
 * button sends only `mandatoryTrainingComplete`, and that upsert reset the
 * same staff member's DBS status to "not_started", right-to-work and
 * references to false, and cleared restrictions, compliments and performance
 * concerns to empty arrays — silently, while reporting success.
 *
 * A default is only safe on INSERT. On the conflict path it is a deletion
 * wearing the shape of an update, which is the fabricate-on-empty rule applied
 * to a write: absent must mean "not supplied", never "supplied as nothing".
 */
const COMPETENCE_COLUMNS: Record<string, string> = {
  saferRecruitmentComplete: "safer_recruitment_complete",
  dbsStatus: "dbs_status",
  dbsDate: "dbs_date",
  dbsUpdateService: "dbs_update_service",
  referencesReceived: "references_received",
  referenceCount: "reference_count",
  rightToWork: "right_to_work",
  inductionComplete: "induction_complete",
  inductionDate: "induction_date",
  probationStatus: "probation_status",
  probationEndDate: "probation_end_date",
  level3Status: "level3_status",
  mandatoryTrainingComplete: "mandatory_training_complete",
  safeguardingTrainingDate: "safeguarding_training_date",
  medicationCompetency: "medication_competency",
  medicationCompetencyDate: "medication_competency_date",
  physicalInterventionTrained: "physical_intervention_trained",
  physicalInterventionDate: "physical_intervention_date",
  lastSupervisionDate: "last_supervision_date",
  supervisionFrequencyWeeks: "supervision_frequency_weeks",
  lastAppraisalDate: "last_appraisal_date",
  canLeadShift: "can_lead_shift",
  canAdministerMedication: "can_administer_medication",
  canLoneWork: "can_lone_work",
  canSuperviseOthers: "can_supervise_others",
  restrictions: "restrictions",
  compliments: "compliments",
  performanceConcerns: "performance_concerns",
  roleCompetencies: "role_competencies",
};

/** Only the columns the caller actually supplied. Exported for the tests that
 *  hold the "one field in, one field written" line. */
export function competenceColumns(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, column] of Object.entries(COMPETENCE_COLUMNS)) {
    if (Object.prototype.hasOwnProperty.call(fields, key) && fields[key] !== undefined) {
      out[column] = fields[key];
    }
  }
  return out;
}

/** Saves the fields sent for one person, and adds `restriction: {restriction, reason}` to the limits already in force. */
export const POST = saving("This competence record", async (request: NextRequest) => {
  const read = await readJsonBody(request);
  if (!read.ok) return read.response;
  const body = read.data as Record<string, unknown>;
  const actor = await intelligenceActor(request, body, PERMISSIONS.MANAGE_STAFF);
  if (actor instanceof NextResponse) return actor;

  const staffId = textOf(body.staffId);
  if (!staffId) throw new InputError("Please choose the member of staff.");
  const asked = body.restriction as { restriction?: unknown; reason?: unknown } | undefined;
  const added: PassportRestriction | null = asked === undefined ? null : {
    id: `r_${crypto.randomUUID()}`,
    restriction: requireText(asked?.restriction, "What they may not do"),
    reason: requireText(asked?.reason, "The reason"),
    appliedDate: todayStr(),
    appliedBy: await staffName(actor.userId),
  };

  if (!isSupabaseEnabled()) {
    const { staffId: _staffId, homeId: _homeId, restriction: _restriction, actorUserId: _actorUserId, actorRole: _actorRole, ...fields } = body;
    const person = staffPassportRecords.find((r) => r.id === staffId);
    if (!person) return NextResponse.json({ error: "That person isn't on this home's staff list." }, { status: 404 });
    Object.assign(person, fields, added ? { restrictions: [...(person.restrictions ?? []), added] } : {});
    const training = person.passport?.find((item: { label: string }) => item.label === "Mandatory Training");
    if (training && fields.mandatoryTrainingComplete === true) Object.assign(training, { status: "valid", detail: "Marked complete by a manager" });
    return NextResponse.json({ ok: true, record: person, persisted: true });
  }

  if (!(await dal.staff.findActive()).some((person) => person.id === staffId)) {
    return NextResponse.json({ error: "That person isn't on this home's staff list." }, { status: 404 });
  }
  const table = () => (createServerClient() as unknown as LooseSupabase).from("staff_competence_records");
  const { data: before, error: unread } = await table().select("*").eq("staff_id", staffId).eq("home_id", actor.homeId).maybeSingle();
  if (unread) throw unread;

  const changes: Record<string, unknown> = { ...competenceColumns(body), updated_at: new Date().toISOString() };
  if (added) changes.restrictions = [...readRestrictions(before?.restrictions), added].map(restrictionText);
  const { data, error } = before
    ? await table().update(changes).eq("id", before.id).select().single()
    : await table().insert({ ...changes, staff_id: staffId, home_id: actor.homeId, created_by: actor.userId }).select().single();
  if (error) throw error;

  await writeIntelligenceAudit({
    homeId: actor.homeId,
    entityType: "staff_competence_record",
    entityId: data?.id,
    action: before ? "record_updated" : "record_created",
    actorUserId: actor.userId,
    actorRole: actor.role,
  });
  return NextResponse.json({ ok: true, record: data, persisted: true });
});
