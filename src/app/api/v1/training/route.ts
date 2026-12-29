import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { TRAINING_CATEGORIES } from "@/lib/constants";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { rateOf } from "@/lib/metrics/rate";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readDueDate, requireStaff, requireText, textOf } from "@/lib/recording/read-input";
import { trainingStatus } from "@/lib/staffing/training-status";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { todayStr } from "@/lib/utils";
import type { TrainingRecord } from "@/types";

export const dynamic = "force-dynamic";

const MOST_PRESSING_FIRST: TrainingRecord["status"][] = ["expired", "expiring_soon", "not_started", "compliant"];

// GET /api/v1/training?staff_id=&status=&category= → what needs doing first, then the rest.
export const GET = loading("Training records", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_TRAINING);
  if (auth instanceof NextResponse) return auth;
  const params = req.nextUrl.searchParams;
  const staffId = params.get("staff_id");
  const status = params.get("status");
  const category = params.get("category");

  const records = (await dal.training.findAll())
    .filter((r) => (!staffId || r.staff_id === staffId) && (!status || r.status === status) && (!category || r.category === category))
    .sort((a, b) => MOST_PRESSING_FIRST.indexOf(a.status) - MOST_PRESSING_FIRST.indexOf(b.status));
  const at = (wanted: TrainingRecord["status"]) => records.filter((r) => r.status === wanted);
  return NextResponse.json({
    data: records,
    meta: {
      total: records.length, compliant: at("compliant").length, expiring: at("expiring_soon").length,
      expired: at("expired").length, not_started: at("not_started").length,
      rate: rateOf(at("compliant"), records) ?? 0,
    },
  });
});

export const POST = saving("This training record", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_TRAINING);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const completed_date = readDueDate(body.completed_date, "The completed date");
  const expiry_date = readDueDate(body.expiry_date, "The expiry date");
  if (completed_date && completed_date > todayStr()) throw new InputError("The completed date is in the future. Please leave it blank until the course is done.");
  if (completed_date && expiry_date && expiry_date < completed_date) throw new InputError("The expiry date is before the completed date.");
  const record = await dal.training.create({
    home_id: tenantHomeId(),
    staff_id: await requireStaff(body.staff_id),
    course_name: requireText(body.course_name, "The course name"),
    category: readChoice(body.category, TRAINING_CATEGORIES, "type of training"),
    provider: textOf(body.provider) || null,
    completed_date, expiry_date,
    certificate_url: textOf(body.certificate_url) || null,
    status: trainingStatus({ completed_date, expiry_date, status: "not_started" }),
    is_mandatory: body.is_mandatory !== false,
    notes: textOf(body.notes) || null,
    created_by: auth.userId,
  });
  auditFromRequest(req, { entityType: "training_record", entityId: record.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: record }, { status: 201 });
});
