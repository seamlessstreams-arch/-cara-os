import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";

/** Signing to say you have read a document. It is always the signature of the
 *  person signed in: nobody can sign for somebody else. */
export const POST = saving("Your signature", async (
  req: NextRequest,
  { params }: { params: Promise<{ docId: string }> }
) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.SIGN_DOCUMENTS);
  if (auth instanceof NextResponse) return auth;

  const { docId } = await params;
  if (!(await dal.documents.findById(docId))) {
    return NextResponse.json({ error: "This document isn't in Cara any more. Please refresh the page." }, { status: 404 });
  }
  const receipt = await dal.documentReadReceipts.upsertSignature(docId, auth.userId);
  auditFromRequest(req, { entityType: "document", entityId: docId, action: "sign_off", performedBy: auth.userId });
  return NextResponse.json({ data: receipt });
});
