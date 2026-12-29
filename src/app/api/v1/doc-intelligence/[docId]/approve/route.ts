// POST /api/v1/doc-intelligence/:docId/approve
// Approve AI recommendations — optionally select which tasks to create
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure, saving } from "@/lib/http/storage-error";
import { getRequestIdentity } from "@/lib/auth-guard";
import { NextRequest, NextResponse } from "next/server";
import { changeUploadedDocument, findUploadedDocument, makeSuggestedTasks, tickOff } from "@/lib/compliance/uploaded-documents";
import { daysFromNow } from "@/lib/utils";

export const POST = saving("This decision", async (req: NextRequest, { params }: { params: Promise<{ docId: string }> }) => {
  const { docId } = await params;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  // Approval/rejection is a formal action: the actor is the authenticated
  // caller. Reject an unresolved session rather than attribute it to a seed id.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const actor_id = identity.userId;
  const {
    approved_task_ids = [] as string[],    // IDs from suggested_tasks to create
    create_evidence_link = false,
    create_chronology = false,
    rejection_reason,
    action = "approve",                    // "approve" | "reject" | "request_review"
  } = body;

  const doc = await findUploadedDocument(docId);
  if (!doc) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (!doc.ai_result) return NextResponse.json({ error: "Document has not been analysed yet" }, { status: 400 });

  if (action === "approve") {
    const chosen = doc.ai_result.suggested_tasks.filter((t) => approved_task_ids.includes(t.id));
    const { made, refusal } = await makeSuggestedTasks(doc, chosen, actor_id, (suggestion) => ({
      description: `${suggestion.description}\n\n[Auto-created from document: ${doc.original_file_name}]\n${suggestion.source_quote ? `Source: "${suggestion.source_quote}"` : ""}`,
      dueDate: suggestion.due_date ?? daysFromNow(14),
    }));
    const updated = await changeUploadedDocument(docId, (d) => {
      tickOff(d, made);
      if (refusal) {
        return { action: "document_updated", actor_id, ai_confidence: null, details: `${made.size} of ${chosen.length} task(s) created. The rest could not be stored, so this is not approved yet.` };
      }
      Object.assign(d, {
        document_status: d.tasks_created.length > 0 ? "actioned" : "approved",
        approved_by: actor_id,
        approved_at: new Date().toISOString(),
        evidence_linked: create_evidence_link || d.evidence_linked,
        chronology_created: create_chronology || d.chronology_created,
      });
      return {
        action: "approved", actor_id, ai_confidence: d.classification_confidence,
        details: `Approved by ${actor_id}. ${made.size} task(s) created. Evidence link: ${create_evidence_link}. Chronology: ${create_chronology}.`,
      };
    });
    if (refusal) return saveFailure("This approval", refusal);
    return NextResponse.json({
      data: updated,
      tasks_created: [...made.values()].map((task) => task.id),
      message: `Document approved. ${made.size} task(s) created.`,
    });
  }

  if (action === "reject") {
    const updated = await changeUploadedDocument(docId, (d) => {
      d.document_status = "rejected";
      return { action: "rejected", actor_id, ai_confidence: null, details: `Rejected by ${actor_id}. Reason: ${rejection_reason ?? "Not specified"}` };
    });
    return NextResponse.json({ data: updated, message: "Document rejected." });
  }

  if (action === "request_review") {
    const updated = await changeUploadedDocument(docId, () => ({
      action: "sent_for_review", actor_id, ai_confidence: null, details: `Sent for manager review by ${actor_id}.`,
    }));
    return NextResponse.json({ data: updated, message: "Sent for manager review." });
  }

  return NextResponse.json({ error: "Unknown action" }, { status: 400 });
});
