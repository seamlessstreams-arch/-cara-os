import { saving } from "@/lib/http/storage-error";
import { readJsonBody } from "@/lib/http/read-json";
import { getRequestIdentity } from "@/lib/auth-guard";
import { homeFor } from "@/lib/supabase/tenant";
import { requireFields } from "@/lib/http/require-fields";
import { NextRequest, NextResponse } from "next/server";
import { intelligenceDal } from "@/lib/intelligence/saved";

import { londonDayDiff } from "@/lib/utils";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
export async function GET(req: NextRequest) {
  const homeId     = homeFor(req.nextUrl.searchParams.get("home_id"));
  const incidentId = req.nextUrl.searchParams.get("incident_id");

  const records = await intelligenceDal.piDebriefs.findAll(homeId);
  const filtered = incidentId ? records.filter((r) => r.incident_id === incidentId) : records;

  const pending    = filtered.filter((r) => r.status === "pending").length;
  const incomplete = filtered.filter((r) => !r.yp_debrief_completed || !r.staff_debrief_completed).length;
  const overdue    = filtered.filter((r) => {
    const daysSince = -londonDayDiff(r.created_at);
    return daysSince > 2 && r.status !== "rm_signed_off";
  }).length;

  return NextResponse.json({
    data: filtered,
    meta: { total: filtered.length, pending, incomplete, overdue },
  });
}

export const POST = saving("This restraint debrief", async (req: NextRequest) => {
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Who recorded this, from the authenticated request — never a seed default.
  // A restraint debrief must be recorded even if the author cannot be resolved
  // (losing the account is worse than a missing name), so an unresolved live
  // session records UNATTRIBUTED ("") rather than blocking.
  const __identity = await getRequestIdentity(req);
  const recordedBy = __identity instanceof NextResponse ? "" : __identity.userId;
  // A physical-intervention debrief is a record of what was done to a child.
  // These four used to default — to a named Team Teach hold, a standing
  // position, a nil duration, and an assertion that de-escalation was tried —
  // so a POST carrying only an incident_id produced a restraint record nobody
  // had stated. Note every other risk-bearing flag here already defaults to
  // false; `de_escalation_attempted` was the one defaulting to the answer that
  // flatters the home.
  const __missing = requireFields(body, [
    "incident_id",
    "technique_used",
    "body_position",
    "duration_minutes",
    "de_escalation_attempted",
  ]);
  if (__missing) return __missing;
  const record = await intelligenceDal.piDebriefs.create({
    home_id:     homeFor(body.home_id),
    incident_id: body.incident_id ?? "",
    technique_used:              body.technique_used,
    technique_other:             body.technique_other ?? null,
    duration_minutes:            body.duration_minutes,
    body_position:               body.body_position,
    staff_involved:              body.staff_involved ?? [],
    de_escalation_attempted:     body.de_escalation_attempted,
    de_escalation_description:   body.de_escalation_description ?? null,
    injuries:                    body.injuries ?? [],
    medical_assessment_completed:body.medical_assessment_completed ?? false,
    medical_assessment_notes:    body.medical_assessment_notes ?? null,
    ofsted_notification_required:body.ofsted_notification_required ?? false,
    ofsted_notified_at:          null,
    ofsted_reference:            null,
    la_notification_required:    body.la_notification_required ?? false,
    la_notified_at:              null,
    riddor_reportable:           body.riddor_reportable ?? false,
    riddor_reported_at:          null,
    riddor_reference:            null,
    yp_debrief_completed:        false,
    yp_debrief_date:             null,
    yp_debrief_by:               null,
    yp_debrief_notes:            null,
    yp_debrief_feelings:         null,
    staff_debrief_completed:     false,
    staff_debrief_date:          null,
    staff_debrief_by:            null,
    staff_debrief_notes:         null,
    trigger_identified:          body.trigger_identified ?? null,
    preventative_measures:       null,
    learning_shared_with_team:   false,
    status:                      "pending",
    rm_sign_off_date:            null,
    rm_sign_off_by:              null,
    rm_comments:                 null,
    cara_analysis:               null,
    ...body,
    created_by:                  recordedBy, // after ...body: the request actor is authoritative, a client-sent created_by cannot override it
  });
  auditFromRequest(req, { entityType: "restraint_debrief", entityId: record.id, action: "create", performedBy: recordedBy, after: { ...record } });
  return NextResponse.json({ data: record }, { status: 201 });
});
