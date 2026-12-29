// CARA — POST /api/v1/compliance-documents/[id]/track  { taskIds?: string[] }
// Turn a document's suggested actions into real, tracked compliance tasks — so
// they get a due date, surface in the calendar, and trigger reminders instead of
// being forgotten in a folder. Default: track all not-yet-created suggestions.
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { changeUploadedDocument, findUploadedDocument, makeSuggestedTasks, tickOff } from "@/lib/compliance/uploaded-documents";
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure, saving } from "@/lib/http/storage-error";

export const dynamic = "force-dynamic";

export const POST = saving("These tasks", async (req: NextRequest, ctx: { params: Promise<{ id: string }> }) => {
  const { id } = await ctx.params;
  const auth = await getRequestIdentity(req);
  if (auth instanceof NextResponse) return auth;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;
  const only: string[] | null = Array.isArray(body?.taskIds) ? body.taskIds.map(String) : null;

  const doc = await findUploadedDocument(id);
  if (!doc || !doc.ai_result) return NextResponse.json({ error: "Compliance document not found." }, { status: 404 });

  const suggestions = doc.ai_result.suggested_tasks.filter(
    (s) => !s.created_task_id && (!only || only.includes(s.id)),
  );
  if (suggestions.length === 0) {
    return NextResponse.json({ error: "No untracked actions to create." }, { status: 400 });
  }

  const { made, refusal } = await makeSuggestedTasks(doc, suggestions, auth.userId, (s) => ({ description: s.description || s.title, dueDate: s.due_date }));
  const updated = await changeUploadedDocument(id, (d) => {
    tickOff(d, made);
    // Every action is now a task, so there is nothing left to do with the document itself.
    if (d.ai_result?.suggested_tasks.every((s) => !!s.created_task_id)) d.document_status = "actioned";
    return { action: "document_updated", actor_id: auth.userId, ai_confidence: null, details: `${made.size} task(s) created from this document.` };
  });
  if (refusal) return saveFailure(made.size > 0 ? "The rest of these tasks" : "These tasks", refusal);

  return NextResponse.json({
    data: {
      created_count: made.size,
      created_task_ids: [...made.values()].map((t) => t.id),
      all_tracked: updated?.ai_result?.suggested_tasks.every((s) => !!s.created_task_id) ?? false,
    },
  }, { status: 201 });
});
