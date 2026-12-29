import { readJsonBody } from "@/lib/http/read-json";
import { InputError } from "@/lib/http/input-error";
import { saveFailure } from "@/lib/http/storage-error";
import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { dal } from "@/lib/db/dal";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS, type Permission } from "@/lib/permissions";
import { readStaff, textOf } from "@/lib/recording/read-input";
import type { AuditAction } from "@/types/operations";
import type { Task } from "@/types";

type RouteParams = { params: Promise<{ id: string }> };

// ── GET /api/v1/tasks/:id ─────────────────────────────────────────────────────

export async function GET(req: NextRequest, { params }: RouteParams) {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_TASKS);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const task = await dal.tasks.findById(id);
  if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
  return NextResponse.json({ data: task });
}

// ── PATCH /api/v1/tasks/:id ───────────────────────────────────────────────────
// Who completed, signed off or escalated a task, and when, always comes from the
// server: a sign-off is evidence, so the browser doesn't get to name the signer.

/** Set only by the actions below, or never changed. */
const NOT_EDITABLE = [
  "action", "id", "home_id", "created_at", "created_by", "updated_at", "updated_by",
  "completed_at", "completed_by", "signed_off_at", "signed_off_by",
  "escalated", "escalated_at", "escalated_to", "escalation_reason",
];

export async function PATCH(req: NextRequest, { params }: RouteParams) {
  const { id } = await params;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const save = async (
    permission: Permission, action: AuditAction,
    changes: (userId: string, now: string, task: Task) => Partial<Task> | Promise<Partial<Task>>,
  ) => {
    const auth = await requirePermissionAsync(req, permission);
    if (auth instanceof NextResponse) return auth;
    try {
      const task = await dal.tasks.findById(id);
      if (!task) return NextResponse.json({ error: "Task not found" }, { status: 404 });
      const before = { ...task };
      const updated = await dal.tasks.update(id, {
        ...(await changes(auth.userId, new Date().toISOString(), task)), updated_by: auth.userId,
      });
      auditFromRequest(req, { entityType: "task", entityId: id, action, before, after: { ...updated }, performedBy: auth.userId });
      return NextResponse.json({ data: updated });
    } catch (err) {
      return saveFailure("This change to the task", err);
    }
  };

  if (body.action === "complete") {
    return save(PERMISSIONS.COMPLETE_TASKS, "update", (completed_by, completed_at) => ({
      status: "completed", completed_at, completed_by, ...(textOf(body.evidence_note) && { evidence_note: textOf(body.evidence_note) }),
    }));
  }
  if (body.action === "sign_off") {
    return save(PERMISSIONS.SIGN_OFF_TASKS, "sign_off", (signed_off_by, signed_off_at) => ({ signed_off_by, signed_off_at }));
  }
  if (body.action === "escalate") {
    return save(PERMISSIONS.ESCALATE_TASKS, "escalate", async (_userId, escalated_at) => {
      const escalated_to = await readStaff(body.escalated_to);
      if (!escalated_to) throw new InputError("Please choose who to escalate this to.");
      return { escalated: true, escalated_at, escalated_to, escalation_reason: textOf(body.escalation_reason) || null };
    });
  }
  return save(PERMISSIONS.EDIT_OWN_TASKS, "update", (completed_by, completed_at, task) => ({
    ...Object.fromEntries(Object.entries(body).filter(([field]) => !NOT_EDITABLE.includes(field))),
    // Choosing "completed" on the edit form completes it.
    ...(body.status === "completed" && task.status !== "completed" && { completed_at, completed_by }),
  }));
}
