import { NextRequest, NextResponse } from "next/server";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { writeIntelligenceAudit } from "@/lib/intelligence/audit";
import { nextFallbackId, reg45Reviews } from "@/lib/intelligence/fallback-store";
import { intelligenceActor, intelligenceScope } from "@/lib/intelligence/request-scope";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireDate, requireText, textOf } from "@/lib/recording/read-input";
import type { SB as LooseSupabase } from "@/lib/supabase/loose-client";
import { createServerClient, isSupabaseEnabled } from "@/lib/supabase/server";

const TABLE = "reg45_reviews";
const database = () => createServerClient() as unknown as LooseSupabase;

export const GET = loading("Regulation 45 reviews", async (request: NextRequest) => {
  const { searchParams } = new URL(request.url);
  // Live: the session's home, never ?homeId= (see request-scope.ts).
  const scope = await intelligenceScope(request, { homeId: searchParams.get("homeId") });
  if (scope instanceof NextResponse) return scope;
  const { homeId } = scope;
  const status = searchParams.get("status");

  if (!isSupabaseEnabled()) {
    let rows = [...reg45Reviews];
    if (homeId) rows = rows.filter((r) => r.home_id === homeId);
    if (status) rows = rows.filter((r) => r.status === status);
    rows.sort((a, b) => b.created_at.localeCompare(a.created_at));
    return NextResponse.json({ ok: true, reviews: rows, persisted: true });
  }

  let query = database().from(TABLE).select("*").order("created_at", { ascending: false });
  if (homeId) query = query.eq("home_id", homeId);
  if (status) query = query.eq("status", status);
  const { data, error } = await query.limit(20);
  if (error) throw error;
  return NextResponse.json({ ok: true, reviews: data ?? [], persisted: true });
});

/** Starts a review. Its sections begin empty: they are for the registered person to write. */
export const POST = saving("This review", async (request: NextRequest) => {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const actor = await intelligenceActor(request, body, PERMISSIONS.MANAGE_INSPECTION);
  if (actor instanceof NextResponse) return actor;

  const period_start = requireDate(body.periodStart, "The first day of the period");
  const period_end = requireDate(body.periodEnd, "The last day of the period");
  if (period_end < period_start) throw new InputError("The period can't end before it starts. Please check the dates.");
  const started = { home_id: actor.homeId, period_start, period_end, status: "draft", generated_by: actor.userId };

  let review;
  if (isSupabaseEnabled()) {
    const { data, error } = await database().from(TABLE).insert(started).select().single();
    if (error) throw error;
    review = data;
  } else {
    const now = new Date().toISOString();
    review = {
      ...started, id: nextFallbackId("r"),
      quality_of_care_summary: null, children_experiences_summary: null, outcomes_summary: null,
      safeguarding_summary: null, leadership_summary: null, strengths: null, weaknesses: null,
      improvement_actions: null, children_views: null, parents_views: null,
      placing_authority_views: null, staff_views: null,
      approved_by: null, approved_at: null, created_at: now, updated_at: now,
    };
    reg45Reviews.unshift(review);
  }

  await writeIntelligenceAudit({
    homeId: actor.homeId, entityType: "reg45_review", entityId: review.id, action: "record_created",
    actorUserId: actor.userId, actorRole: actor.role,
  });
  return NextResponse.json({ ok: true, review, persisted: true });
});

/**
 * The twelve narrative sections of a Reg 45 review, camelCase → column.
 *
 * An allowlist, not a spread: the PATCH previously accepted only `content`,
 * `findings` and `recommendations` and mapped all three onto the WRONG
 * columns (content and title both wrote quality_of_care_summary), so eleven of
 * the twelve sections could not be saved at all. Naming them makes the section
 * a caller asks for the section that gets written — and nothing else on the
 * review is writable through this door.
 */
const SECTION_COLUMNS: Record<string, string> = {
  qualityOfCareSummary: "quality_of_care_summary",
  childrenExperiencesSummary: "children_experiences_summary",
  outcomesSummary: "outcomes_summary",
  safeguardingSummary: "safeguarding_summary",
  leadershipSummary: "leadership_summary",
  strengths: "strengths",
  weaknesses: "weaknesses",
  improvementActions: "improvement_actions",
  childrenViews: "children_views",
  parentsViews: "parents_views",
  placingAuthorityViews: "placing_authority_views",
  staffViews: "staff_views",
};

/** Only the sections the caller actually supplied, as columns. */
export function reg45SectionColumns(updates: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, column] of Object.entries(SECTION_COLUMNS)) {
    const value = updates[key];
    if (typeof value === "string" && value.trim()) out[column] = value;
  }
  return out;
}

/** How a review moves on: from where, and who may move it. Once submitted, its words can't be changed. */
const WRITING = { from: ["draft", "in_progress"], needs: PERMISSIONS.MANAGE_INSPECTION };
const STEPS = {
  submitted: WRITING,
  approved: { from: ["submitted"], needs: PERMISSIONS.APPROVE_RI_CONTENT },
  published: { from: ["approved"], needs: PERMISSIONS.APPROVE_RI_CONTENT },
};

export const PATCH = saving("This review", async (request: NextRequest) => {
  const parsed = await readJsonBody(request);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;
  const status = textOf(body.status) ? readChoice(body.status, ["submitted", "approved", "published"] as const, "status") : null;
  const step = status ? STEPS[status] : WRITING;
  const actor = await intelligenceActor(request, body, step.needs);
  if (actor instanceof NextResponse) return actor;

  const id = requireText(body.id, "The review");
  const sections = reg45SectionColumns(body);
  if (!status && Object.keys(sections).length === 0) throw new InputError("Please write something before saving this section.");
  const now = new Date().toISOString();
  const changes = {
    updated_at: now,
    ...(status ? { status } : sections),
    ...(status === "approved" ? { approved_by: actor.userId, approved_at: now } : {}),
  };

  let review;
  let found;
  if (isSupabaseEnabled()) {
    const { data, error } = await database().from(TABLE).update(changes)
      .eq("id", id).eq("home_id", actor.homeId).in("status", step.from).select().maybeSingle();
    if (error) throw error;
    review = data;
    if (!review) {
      const { data: there, error: unread } = await database().from(TABLE).select("id").eq("id", id).maybeSingle();
      if (unread) throw unread;
      found = there;
    }
  } else {
    found = reg45Reviews.find((r) => r.id === id);
    if (found && step.from.includes(found.status)) review = Object.assign(found, changes);
  }
  if (!review) {
    return found
      ? NextResponse.json({ error: "This review has moved on since you opened it, so nothing was changed. Please refresh the page." }, { status: 409 })
      : NextResponse.json({ error: "Not found." }, { status: 404 });
  }

  await writeIntelligenceAudit({
    homeId: actor.homeId, entityType: "reg45_review", entityId: id,
    action: status === "approved" ? "reg45_report_approved" : "record_updated",
    actorUserId: actor.userId, actorRole: actor.role, detail: { status, sections: Object.keys(sections) },
  });
  return NextResponse.json({ ok: true, review, persisted: true });
});
