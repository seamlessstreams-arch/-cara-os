import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, textOf } from "@/lib/recording/read-input";
import { ADMISSION_REFERRAL_STATUS_LABEL, type AdmissionReferralStatus } from "@/types/extended";
import { todayStr } from "@/lib/utils";

/** Where a referral can go from where it is. Anything else means somebody has
 *  already moved it on, so two people can't both decide the same referral. */
const NEXT: Partial<Record<AdmissionReferralStatus, readonly AdmissionReferralStatus[]>> = {
  new: ["under_assessment"],
  under_assessment: ["impact_assessment"],
  impact_assessment: ["panel_decision"],
  panel_decision: ["accepted", "declined"],
};

// PATCH /api/v1/admissions/:id { status, decision_reason? } → move a referral on.
// Who decided, and when, is whoever is signed in, now.
export const PATCH = saving("This change", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.EDIT_YOUNG_PEOPLE);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  const { id } = await params;
  const status = readChoice(parsed.data.status, Object.keys(ADMISSION_REFERRAL_STATUS_LABEL) as AdmissionReferralStatus[], "next step");
  const before = await dal.admissionReferrals.findById(id);
  if (!before) return NextResponse.json({ error: "Referral not found" }, { status: 404 });
  if (!NEXT[before.status]?.includes(status)) {
    return NextResponse.json({
      error: `This referral is now at "${ADMISSION_REFERRAL_STATUS_LABEL[before.status]}". Please refresh the page.`,
    }, { status: 409 });
  }

  const old = { ...before };
  const decided = status === "accepted" || status === "declined";
  const updated = await dal.admissionReferrals.update(id, {
    status, updated_by: auth.userId,
    ...(decided && { decision_by: auth.userId, decision_date: todayStr(), decision_reason: textOf(parsed.data.decision_reason) }),
  });
  auditFromRequest(req, {
    entityType: "admission", entityId: id, action: status === "accepted" ? "approve" : status === "declined" ? "reject" : "update",
    before: old, after: { ...updated }, performedBy: auth.userId,
  });
  return NextResponse.json({ data: updated });
});
