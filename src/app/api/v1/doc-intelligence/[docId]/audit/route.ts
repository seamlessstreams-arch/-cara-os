import { NextRequest, NextResponse } from "next/server";
import { findUploadedDocument } from "@/lib/compliance/uploaded-documents";
import { dal } from "@/lib/db/dal";

export async function GET(_req: NextRequest, { params }: { params: Promise<{ docId: string }> }) {
  const { docId } = await params;
  if (!(await findUploadedDocument(docId))) return NextResponse.json({ error: "Not found" }, { status: 404 });
  const log = await dal.documentAuditLog.findByDocument(docId);
  return NextResponse.json({ data: log.sort((a, b) => b.timestamp.localeCompare(a.timestamp)) });
}
