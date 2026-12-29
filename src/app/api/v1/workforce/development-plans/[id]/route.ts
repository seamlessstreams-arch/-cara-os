// ══════════════════════════════════════════════════════════════════════════════
// WORKFORCE — DEVELOPMENT PLAN (single record)
//
// GET and PATCH /api/v1/workforce/development-plans/[id]
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { loading, saving } from "@/lib/http/storage-error";
import { changeStaffRecord } from "@/lib/recording/staff-records";

export const dynamic = "force-dynamic";

type Context = { params: Promise<{ id: string }> };

export const GET = loading("This development plan", async (_req: NextRequest, ctx: Context) => {
  const record = await dal.developmentPlans.findById((await ctx.params).id);
  if (!record) return NextResponse.json({ error: "Development plan not found" }, { status: 404 });
  return NextResponse.json({ data: record });
});

export const PATCH = saving("This development plan", (req: NextRequest, ctx: Context) =>
  changeStaffRecord(req, ctx.params, dal.developmentPlans, "development_plan"));
