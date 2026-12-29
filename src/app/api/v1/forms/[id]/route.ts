import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { saving } from "@/lib/http/storage-error";
import { readCareForm } from "@/lib/recording/care-form";
import { textOf } from "@/lib/recording/read-input";

type RouteParams = { params: Promise<{ id: string }> };

// ── GET /api/v1/forms/:id ─────────────────────────────────────────────────────

export async function GET(req: NextRequest, { params }: RouteParams) {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_FORMS);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const form = await dal.careForms.findById(id);
  if (!form) return NextResponse.json({ error: "Form not found" }, { status: 404 });
  return NextResponse.json({ data: form });
}

// ── PATCH /api/v1/forms/:id ───────────────────────────────────────────────────
// Only a draft can be changed, and each step can only follow the one before it.
// Whoever is signed in is the person who submitted, approved or changed it.

const CAN_CHANGE = ["draft", "rejected"];
const CAN_APPROVE = ["submitted", "pending_review", "under_review"];

export const PATCH = saving("This change", async (req: NextRequest, { params }: RouteParams) => {
  const { id } = await params;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const { action } = body;

  const auth = await requirePermissionAsync(
    req,
    action === "submit" ? PERMISSIONS.SUBMIT_FORMS
      : action === "approve" ? PERMISSIONS.APPROVE_FORMS
      : PERMISSIONS.EDIT_FORMS,
  );
  if (auth instanceof NextResponse) return auth;

  const form = await dal.careForms.findById(id);
  if (!form) return NextResponse.json({ error: "Form not found" }, { status: 404 });
  const before = { ...form };

  const allowed = action === "approve" ? CAN_APPROVE : CAN_CHANGE;
  if (!allowed.includes(form.status)) {
    const why = action === "approve"
      ? "Only a form that has been submitted and is waiting for review can be approved."
      : "This form has already been submitted, so it can't be changed.";
    return NextResponse.json({ error: `${why} Please refresh the page.` }, { status: 409 });
  }

  const updated =
    action === "submit" ? await dal.careForms.submit(id, auth.userId)
    : action === "approve" ? await dal.careForms.approve(id, auth.userId, textOf(body.review_notes) || undefined)
    : await dal.careForms.update(id, { ...(await readCareForm(body, form)), updated_by: auth.userId });

  auditFromRequest(req, {
    entityType: "form_submission",
    entityId: id,
    homeId: before.home_id ?? null,
    action: action === "approve" ? "approve" : "update",
    before: before as unknown as Record<string, unknown>,
    after: updated as unknown as Record<string, unknown>,
    performedBy: auth.userId,
  });
  return NextResponse.json({ data: updated });
});
