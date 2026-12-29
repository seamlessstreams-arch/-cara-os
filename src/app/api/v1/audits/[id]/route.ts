import { readJsonBody } from "@/lib/http/read-json";
import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { intelligenceDal } from "@/lib/intelligence/saved";

import { seedDay } from "@/lib/seed-date";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { InputError } from "@/lib/http/input-error";
import { saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice } from "@/lib/recording/read-input";
import { todayStr } from "@/lib/utils";
// ── Contextual findings seeded per audit ID ───────────────────────────────────
// Since the Audit model stores finding/action counts but no detail, we derive
// meaningful per-audit narratives here so the detail page is substantive.

interface AuditFinding {
  id: string;
  area: string;
  description: string;
  severity: "critical" | "high" | "medium" | "low";
  standard_ref?: string;
  action_required: string;
  owner: string;
  due_date: string;
  status: "open" | "in_progress" | "resolved";
}

const AUDIT_FINDINGS: Record<string, AuditFinding[]> = {
  a1: [
    {
      id: "f_a1_01",
      area: "MAR Sheet recording",
      description: "One late administration of Fluoxetine recorded without a rationale note. The Care Quality Commission standard requires that all exceptions are explained in writing at the time of the event.",
      severity: "medium",
      standard_ref: "SCCIF: Health — Standard 3.4",
      action_required: "Staff to complete medication error reporting form and clinical review requested. Manager to audit MAR sheets weekly for 4 weeks.",
      owner: "staff_ryan",  // seed-actor-ok: demo audit finding — owner is the responsible assignee, not a record author
      due_date: seedDay(-3),
      status: "in_progress",
    },
  ],
  a2: [
    {
      id: "f_a2_01",
      area: "Fire safety — evacuation signage",
      description: "Two evacuation route signs in the rear corridor have faded and are no longer clearly legible. Signs must be clearly visible and maintained.",
      severity: "high",
      standard_ref: "Regulatory Reform (Fire Safety) Order 2005",
      action_required: "Replace both evacuation signs within 7 days. Include in monthly premises check.",
      owner: "staff_ryan",  // seed-actor-ok: demo audit finding — owner is the responsible assignee, not a record author
      due_date: seedDay(-9),
      status: "open",
    },
    {
      id: "f_a2_02",
      area: "Window restrictors",
      description: "Window restrictor in bedroom 2 requires tightening — restricted movement exceeds 100mm. Immediate action required under restrictive safety standards.",
      severity: "high",
      standard_ref: "BS EN 14351 / CSCI Guidance",
      action_required: "Maintenance team to tighten restrictor today. Re-test and document.",
      owner: "staff_darren",  // seed-actor-ok: demo audit finding — owner is the responsible assignee, not a record author
      due_date: seedDay(-16),
      status: "resolved",
    },
  ],
  a4: [
    {
      id: "f_a4_01",
      area: "Petty cash reconciliation",
      description: "March petty cash reconciliation has a £12.40 discrepancy. Three receipts from the 18–21 March period are missing from the cash box.",
      severity: "medium",
      action_required: "Locate or replace missing receipts. Introduce counter-signature requirement for all petty cash disbursements over £5.",
      owner: "staff_darren",  // seed-actor-ok: demo audit finding — owner is the responsible assignee, not a record author
      due_date: seedDay(-4),
      status: "open",
    },
    {
      id: "f_a4_02",
      area: "Young person activity spend",
      description: "Two activity expense claims submitted without prior manager approval as required by financial policy. Both were within budget but not pre-approved.",
      severity: "low",
      action_required: "Remind team of pre-approval policy. Add to next team meeting agenda.",
      owner: "staff_ryan",  // seed-actor-ok: demo audit finding — owner is the responsible assignee, not a record author
      due_date: seedDay(-4),
      status: "open",
    },
    {
      id: "f_a4_03",
      area: "Emergency fund",
      description: "Emergency fund balance falls below the £100 minimum threshold set in the home's financial procedures.",
      severity: "medium",
      action_required: "Replenish emergency fund to £150. Review cash flow management procedures.",
      owner: "staff_darren",  // seed-actor-ok: demo audit finding — owner is the responsible assignee, not a record author
      due_date: seedDay(-9),
      status: "resolved",
    },
  ],
};

export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const { id } = await params;
  const audit = await dal.qaAudits.findById(id);
  if (!audit) return NextResponse.json({ error: "Not found" }, { status: 404 });

  const findings = AUDIT_FINDINGS[id] ?? [];

  // Linked training needs
  const allNeeds = await intelligenceDal.trainingNeeds.findAll(audit.home_id);
  const linkedNeeds = allNeeds.filter(
    (n) => n.linked_audit_id === id
  );

  // Resolved staff name
  const staff = audit.completed_by ? await dal.staff.findById(audit.completed_by) : null;
  const completedByName = staff
    ? `${staff.first_name} ${staff.last_name}`
    : audit.completed_by ?? null;

  return NextResponse.json({
    data: {
      ...audit,
      completed_by_name: completedByName,
      findings_detail: findings,
      linked_training_needs: linkedNeeds.map((n) => ({
        id: n.id,
        title: n.title,
        priority: n.priority,
        status: n.status,
      })),
    },
  });
}

/** Starting an audit, or recording its result. The person signed in is the one who
 *  completed it, and a completed audit stays as it was recorded. */
export const PATCH = saving("This audit", async (
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_AUDITS);
  if (auth instanceof NextResponse) return auth;

  const { id } = await params;
  const __parsed = await readJsonBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data;

  const audit = await dal.qaAudits.findById(id);
  if (!audit) return NextResponse.json({ error: "Not found" }, { status: 404 });
  if (audit.status === "completed") {
    return NextResponse.json(
      { error: "This audit has already been completed. Please refresh the page to see its result." },
      { status: 409 },
    );
  }

  const before = { ...audit };
  const status = readChoice(body.status, ["in_progress", "completed"] as const, "stage of the audit");
  const updated = await dal.qaAudits.update(id, {
    ...(status === "completed" ? { ...readResult(body), completed_by: auth.userId } : {}),
    status,
    date: todayStr(),
    updated_by: auth.userId,
  });
  auditFromRequest(req, {
    entityType: "audit",
    entityId: id,
    homeId: audit.home_id ?? null,
    action: status === "completed" ? "sign_off" : "update",
    performedBy: auth.userId,
    before: before as unknown as Record<string, unknown>,
    after: updated as unknown as Record<string, unknown>,
  });
  return NextResponse.json({ data: updated });
});

/** An audit that isn't scored is kept with nothing to score out of, never as 0%. */
function readResult(body: Record<string, unknown>) {
  const blank = (value: unknown) => value === undefined || value === null || value === "";
  const count = (value: unknown, what: string) => {
    if (blank(value) || !Number.isInteger(Number(value)) || Number(value) < 0) {
      throw new InputError(`${what} needs to be a whole number. Enter 0 if there were none.`);
    }
    return Number(value);
  };

  let score = 0;
  let max_score = 0;
  if (!blank(body.score)) {
    score = Number(body.score);
    max_score = Number(body.max_score);
    if (!(max_score > 0 && score >= 0 && score <= max_score)) {
      throw new InputError("The score needs to be a number between 0 and what it is out of.");
    }
  }
  return {
    score,
    max_score,
    findings: count(body.findings, "The number of findings"),
    actions: count(body.actions, "The number of actions"),
  };
}
