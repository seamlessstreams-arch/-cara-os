// CARA INTELLIGENCE — PACE child profile API ("what works for this child")
//   GET  /api/v1/pace/child-profile?childId=…   (requires view_young_people)
//   PUT  /api/v1/pace/child-profile { childId, … } (requires edit_young_people)
// Permission-controlled + auditable (updatedBy/updatedAt). Sensitive child data.
import { NextRequest, NextResponse } from "next/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { dal } from "@/lib/db/dal";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { PERMISSIONS } from "@/lib/permissions";
import type { ChildPACEProfile } from "@/lib/cara-intelligence/pace";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { requireChild } from "@/lib/recording/read-input";

export const dynamic = "force-dynamic";

function arr(v: unknown, fallback: string[] = []): string[] {
  return Array.isArray(v) ? v.map((x) => String(x)).filter(Boolean) : fallback;
}

export const GET = loading("This child's PACE profile", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_YOUNG_PEOPLE);
  if (auth instanceof NextResponse) return auth;
  const childId = new URL(req.url).searchParams.get("childId");
  if (!childId) return NextResponse.json({ error: "childId is required" }, { status: 400 });
  return NextResponse.json({ data: { childId, profile: await dal.childPaceProfiles.findByChild(childId) } });
});

export const PUT = saving("This child's PACE profile", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.EDIT_YOUNG_PEOPLE);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data as Record<string, unknown>;
  const childId = await requireChild(body.childId);

  const existing = await dal.childPaceProfiles.findByChild(childId);
  const profile: ChildPACEProfile = {
    childId,
    homeId: existing?.homeId ?? tenantHomeId(),
    knownTriggers: arr(body.knownTriggers, existing?.knownTriggers),
    calmingApproaches: arr(body.calmingApproaches, existing?.calmingApproaches),
    trustedAdults: arr(body.trustedAdults, existing?.trustedAdults),
    phrasesThatHelp: arr(body.phrasesThatHelp, existing?.phrasesThatHelp),
    phrasesThatEscalate: arr(body.phrasesThatEscalate, existing?.phrasesThatEscalate),
    sensoryNeeds: arr(body.sensoryNeeds, existing?.sensoryNeeds),
    repairApproaches: arr(body.repairApproaches, existing?.repairApproaches),
    preferredDebriefStyle: body.preferredDebriefStyle != null ? String(body.preferredDebriefStyle) : existing?.preferredDebriefStyle ?? null,
    traumaInformedStrategies: arr(body.traumaInformedStrategies, existing?.traumaInformedStrategies),
    riskLinkedEscalationRules: arr(body.riskLinkedEscalationRules, existing?.riskLinkedEscalationRules),
    updatedBy: auth.userId,
    updatedAt: new Date().toISOString(),
  };
  const before = existing && { ...existing };
  const saved = await dal.childPaceProfiles.upsert(profile);
  auditFromRequest(req, {
    entityType: "child_pace_profile", entityId: childId, action: before ? "update" : "create", performedBy: auth.userId,
    ...(before ? { before, after: { ...saved } } : {}),
  });
  return NextResponse.json({ data: saved }, { status: before ? 200 : 201 });
});

// PATCH behaves identically to PUT (upsert) — the app's api client uses PATCH.
export const PATCH = PUT;
