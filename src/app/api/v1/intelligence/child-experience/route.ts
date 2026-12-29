import { readSignedBody } from "@/lib/http/read-signed";
import { saving } from "@/lib/http/storage-error";
import { homeFor } from "@/lib/supabase/tenant";
import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity, assertChildHomeAccess } from "@/lib/auth-guard";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { CHILD_SCORES } from "@/lib/intelligence/cara-scores";
import type { ChildExperienceSnapshot } from "@/types/extended";

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const denied = assertChildHomeAccess(identity, childId);
  if (denied) return denied;
  const latest = searchParams.get("latest") === "true";

  if (!childId) {
    return NextResponse.json({ error: "child_id is required" }, { status: 400 });
  }

  if (latest) {
    const snapshot = await intelligenceDal.childExperience.findLatest(childId);
    // A child with no experience snapshot yet is a normal empty state, not an
    // error — returning 404 here made the client's global handler raise a
    // "Couldn't load that" toast for every child without a snapshot (and, on a
    // live tenant where the in-memory store is empty, for all of them). Return
    // null with 200 so the UI renders nothing; consumers already null-guard
    // `data.data`.
    return NextResponse.json({ data: snapshot ?? null });
  }

  const snapshots = await intelligenceDal.childExperience.findByChild(childId);
  return NextResponse.json({
    data: snapshots,
    meta: {
      total: snapshots.length,
      latest_score: snapshots[0]?.overall_score ?? null,
      latest_delta: snapshots[0]?.score_delta ?? null,
    },
  });
}

export const POST = saving("This record", async (req: NextRequest) => {

  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;
  const __parsed = await readSignedBody(req);
  if (!__parsed.ok) return __parsed.response;
  const body = __parsed.data as Partial<ChildExperienceSnapshot>;
  const denied = assertChildHomeAccess(identity, (body as { child_id?: string }).child_id);
  if (denied) return denied;

  const required = ["child_id", "period_start", "period_end", "overall_score", "narrative"] as const;

  for (const field of required) {
    if (body[field] === undefined || body[field] === null) {
      return NextResponse.json({ error: `Missing required field: ${field}` }, { status: 400 });
    }
  }

  // Validate scores are in range. An indicator may be left out: that means there
  // was nothing recorded to score it on, and it is stored as exactly that.
  for (const field of [...CHILD_SCORES, "overall_score"] as const) {
    const val = body[field];
    if (val == null) continue;
    if (typeof val !== "number" || !(val >= 0 && val <= 100)) {
      return NextResponse.json({ error: `${field} must be a number between 0 and 100` }, { status: 400 });
    }
  }

  const snapshot = await intelligenceDal.childExperience.create({
    child_id: body.child_id!,
    home_id: homeFor(body.home_id),
    period_start: body.period_start!,
    period_end: body.period_end!,
    safety_score: body.safety_score ?? null,
    belonging_score: body.belonging_score ?? null,
    regulation_score: body.regulation_score ?? null,
    engagement_score: body.engagement_score ?? null,
    relationships_score: body.relationships_score ?? null,
    participation_score: body.participation_score ?? null,
    health_score: body.health_score ?? null,
    education_score: body.education_score ?? null,
    stability_score: body.stability_score ?? null,
    achievement_score: body.achievement_score ?? null,
    overall_score: body.overall_score!,
    score_delta: body.score_delta ?? null,
    narrative: body.narrative!,
    trend: body.trend,
    strengths: body.strengths ?? [],
    concerns: body.concerns ?? [],
    evidence_refs: body.evidence_refs ?? [],
    computed_by: body.computed_by ?? "cara",
    reviewed_by: body.reviewed_by ?? null,
  });

  return NextResponse.json({ data: snapshot }, { status: 201 });
});
