// CARA STUDIO — GET/PUT /api/cara/profile/[childId]
// The child's learning profile: read, and manager/staff upsert with audit.
// Sensitive child data — every change is attributed and audit-logged.
import { NextResponse, type NextRequest } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { dal } from "@/lib/db/dal";
import { loading, saving } from "@/lib/http/storage-error";
import { generateId } from "@/lib/utils";
import { LearningProfileUpsertSchema, type CaraChildLearningProfile } from "@/lib/cara-studio/cara-types";
import { studioActor } from "@/lib/cara-studio/cara-studio-service";

export const dynamic = "force-dynamic";

export const GET = loading("This child's learning profile", async (_req: NextRequest, ctx: { params: Promise<{ childId: string }> }) => {
  const { childId } = await ctx.params;
  if (!(await dal.youngPeople.findById(childId))) return NextResponse.json({ error: "Child not found" }, { status: 404 });
  const profile = await dal.caraLearningProfiles.findByChild(childId) ?? null;
  return NextResponse.json({ data: { profile } });
});

export const PUT = saving("This learning profile", async (req: NextRequest, ctx: { params: Promise<{ childId: string }> }) => {
  const { childId } = await ctx.params;
  const actor = await studioActor(req);
  if (actor instanceof NextResponse) return actor;
  if (!(await dal.youngPeople.findById(childId))) return NextResponse.json({ error: "Child not found" }, { status: 404 });

  const body = LearningProfileUpsertSchema.safeParse(await req.json().catch(() => null));
  if (!body.success) {
    return NextResponse.json({ error: body.error.issues[0]?.message ?? "Invalid profile" }, { status: 422 });
  }

  const existing = await dal.caraLearningProfiles.findByChild(childId);
  const before = existing ? { ...existing } : undefined;
  const now = new Date().toISOString();
  const profile: CaraChildLearningProfile = {
    id: existing?.id ?? generateId("clp"),
    child_id: childId,
    age: body.data.age ?? existing?.age ?? null,
    developmental_age_notes: body.data.developmental_age_notes ?? null,
    communication_needs: body.data.communication_needs ?? null,
    send_needs: body.data.send_needs ?? null,
    learning_style: body.data.learning_style,
    attention_profile: body.data.attention_profile ?? null,
    sensory_profile: body.data.sensory_profile ?? null,
    emotional_triggers: body.data.emotional_triggers ?? null,
    calming_strategies: body.data.calming_strategies ?? null,
    trauma_considerations: body.data.trauma_considerations ?? null,
    cultural_identity_notes: body.data.cultural_identity_notes ?? null,
    literacy_level: body.data.literacy_level ?? null,
    preferred_activities: body.data.preferred_activities ?? null,
    avoided_topics: body.data.avoided_topics ?? null,
    trusted_adults: body.data.trusted_adults ?? null,
    known_strengths: body.data.known_strengths ?? null,
    current_goals: body.data.current_goals ?? null,
    risk_themes: body.data.risk_themes,
    review_notes: body.data.review_notes ?? null,
    created_by: existing?.created_by ?? actor.userId,
    updated_by: actor.userId,
    created_at: existing?.created_at ?? now,
    updated_at: now,
  };

  await dal.caraLearningProfiles.upsert(profile);
  auditFromRequest(req, {
    entityType: "cara_learning_profile", entityId: profile.id, action: before ? "update" : "create",
    performedBy: actor.userId, before, after: { ...profile }, metadata: { child_id: childId },
  });

  return NextResponse.json({ data: { profile } });
});
