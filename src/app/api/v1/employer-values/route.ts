// ══════════════════════════════════════════════════════════════════════════════
// CARA — EMPLOYER VALUES PROFILE API
// GET  /api/v1/employer-values  → the home's values profile (for matching)
// PUT  /api/v1/employer-values  → save edits (requires manage_recruitment)
//
// The values profile defines what the home stands for — used by the values-based
// matching engine to SUPPORT (never replace) human recruitment judgement.
// ══════════════════════════════════════════════════════════════════════════════

export const dynamic = "force-dynamic";

import { NextResponse, type NextRequest } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { dal } from "@/lib/db";
import type { EmployerValuesProfile } from "@/lib/engines/values-match-engine";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, readTexts, textOf } from "@/lib/recording/read-input";

const PRIORITIES = ["high", "medium", "low"] as const satisfies readonly EmployerValuesProfile["relational_practice_priority"][];

export const GET = loading("The home's values profile", async () =>
  NextResponse.json({ data: (await dal.employerValuesProfiles.findAll())[0] ?? null }));

export const PUT = saving("The home's values profile", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;

  const existing = (await dal.employerValuesProfiles.findAll())[0];
  // Only what was sent changes.
  const text = (field: keyof EmployerValuesProfile) => (field in body ? textOf(body[field]) : String(existing?.[field] ?? ""));
  const lines = (field: "core_values" | "expected_behaviours" | "non_negotiables") =>
    field in body ? readTexts(body[field]) : existing?.[field] ?? [];

  const saved = await dal.employerValuesProfiles.upsert({
    id: existing?.id ?? `evp_${tenantHomeId()}`,
    home_id: existing?.home_id ?? tenantHomeId(),
    organisation_name: text("organisation_name"),
    home_name: text("home_name"),
    core_values: lines("core_values"),
    care_approach: text("care_approach"),
    leadership_style: text("leadership_style"),
    therapeutic_model: text("therapeutic_model"),
    pace_commitment: text("pace_commitment"),
    trauma_informed_expectations: text("trauma_informed_expectations"),
    safeguarding_culture: text("safeguarding_culture"),
    expected_behaviours: lines("expected_behaviours"),
    non_negotiables: lines("non_negotiables"),
    what_makes_us_different: text("what_makes_us_different"),
    relational_practice_priority: readChoice(
      body.relational_practice_priority, PRIORITIES, "relational practice priority", existing?.relational_practice_priority ?? "high",
    ),
    updated_at: new Date().toISOString(),
    updated_by: auth.userId,
  });
  auditFromRequest(req, {
    entityType: "employer_values_profile", entityId: saved.id, action: existing ? "update" : "create", performedBy: auth.userId,
    ...(existing ? { before: { ...existing }, after: { ...saved } } : {}),
  });
  return NextResponse.json({ data: saved });
});
