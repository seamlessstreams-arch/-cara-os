import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { changeUploadedDocument, findUploadedDocument } from "@/lib/compliance/uploaded-documents";

type Params = { params: Promise<{ docId: string }> };

const notFound = () => NextResponse.json({ error: "Not found" }, { status: 404 });

// GET /api/v1/doc-intelligence/:docId
export async function GET(_req: NextRequest, { params }: Params) {
  const { docId } = await params;
  const [doc, auditLog] = await Promise.all([findUploadedDocument(docId), dal.documentAuditLog.findByDocument(docId)]);
  if (!doc) return notFound();
  return NextResponse.json({ data: doc, audit_log: auditLog });
}

// PATCH /api/v1/doc-intelligence/:docId — update status, approvals, etc.
export const PATCH = saving("This change", async (req: NextRequest, { params }: Params) => {
  const { docId } = await params;
  const sent = await readSignedBody(req);
  if (!sent.ok) return sent.response;
  // What the document is, and who uploaded it, can't be changed here.
  const {
    actor_id: _actor, id: _id, uploaded_by: _by, uploaded_at: _at, created_at: _created,
    stored_file_path: _file, extracted_text: _text, ...updates
  } = sent.data;

  const updated = await changeUploadedDocument(docId, (doc) => {
    Object.assign(doc, updates);
    return {
      action: "document_updated", actor_id: sent.userId, ai_confidence: null,
      details: `Document updated: ${JSON.stringify(Object.keys(updates))}`,
    };
  });
  return updated ? NextResponse.json({ data: updated }) : notFound();
});
