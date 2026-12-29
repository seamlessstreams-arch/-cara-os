import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice } from "@/lib/recording/read-input";

// PATCH /api/v1/expenses/:id { status } → approve or reject a claim. Who decided,
// and when, is whoever is signed in, now.
export const PATCH = saving("This decision", async (req: NextRequest, { params }: { params: Promise<{ id: string }> }) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.APPROVE_EXPENSES);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  const { id } = await params;
  const status = readChoice(parsed.data.status, ["approved", "rejected"] as const, "decision");
  const before = (await dal.expenses.findAll()).find((claim) => claim.id === id);
  if (!before) return NextResponse.json({ error: "Expense claim not found" }, { status: 404 });
  const old = { ...before };
  const updated = await dal.expenses.update(id, { status, approved_by: auth.userId, approved_at: new Date().toISOString() });
  auditFromRequest(req, {
    entityType: "expense", entityId: id, action: status === "approved" ? "approve" : "reject", before: old, after: { ...updated }, performedBy: auth.userId,
  });
  return NextResponse.json({ data: updated });
});
