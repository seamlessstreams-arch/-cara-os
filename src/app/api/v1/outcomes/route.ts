import { NextRequest, NextResponse } from "next/server";
import { auditFromRequest } from "@/lib/audit/audit-recorder";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { meanOf } from "@/lib/metrics/rate";
import { APP_ROLE_LABELS, PERMISSIONS } from "@/lib/permissions";
import { readChoice, readDueDate, requireChild, requireText, textOf } from "@/lib/recording/read-input";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { addDays, todayStr } from "@/lib/utils";
import type { OutcomeDomain, OutcomeRating, OutcomeTarget } from "@/types/extended";

export const dynamic = "force-dynamic";

const DOMAINS: OutcomeDomain[] = [
  "health", "education", "emotional_wellbeing", "identity", "family_social", "self_care", "independence", "behaviour",
];

function progressOf(active: OutcomeTarget[]) {
  const going = (direction: OutcomeTarget["direction"]) => active.filter((t) => t.direction === direction).length;
  return {
    avg_rating: Math.round((meanOf(active.map((t) => t.current_rating)) ?? 0) * 10) / 10,
    improving: going("improving"), stable: going("stable"), declining: going("declining"),
  };
}

// GET /api/v1/outcomes?child_id=&domain= → targets, their reviews, and how they are going.
export const GET = loading("Outcomes", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_YOUNG_PEOPLE);
  if (auth instanceof NextResponse) return auth;
  const child_id = req.nextUrl.searchParams.get("child_id") ?? undefined;
  const domain = req.nextUrl.searchParams.get("domain") ?? undefined;

  const [targets, reviews] = await Promise.all([
    dal.outcomeTargets.findAll({ child_id, domain }), dal.outcomeReviews.findAll({ child_id }),
  ]);
  const active = targets.filter((t) => t.status === "active");
  const reviewBy = addDays(todayStr(), 14);
  return NextResponse.json({
    data: targets,
    reviews,
    meta: {
      ...progressOf(active),
      total_targets: targets.length,
      active_targets: active.length,
      achieved: targets.filter((t) => t.status === "achieved").length,
      reviews_due_soon: active.filter((t) => t.review_date <= reviewBy).length,
      total_reviews: reviews.length,
    },
    per_child: [...new Set(targets.map((t) => t.child_id))].map((id) => {
      const theirs = active.filter((t) => t.child_id === id);
      return { child_id: id, active_targets: theirs.length, ...progressOf(theirs) };
    }),
    per_domain: [...new Set(targets.map((t) => t.domain))].map((name) => {
      const within = active.filter((t) => t.domain === name);
      return { domain: name, count: within.length, ...progressOf(within) };
    }),
  });
});

function readRating(value: unknown, what: string): OutcomeRating {
  const rating = Number(value);
  if (![1, 2, 3, 4, 5].includes(rating)) throw new InputError(`Please choose ${what}, from 1 to 5.`);
  return rating as OutcomeRating;
}

// POST /api/v1/outcomes → a new target, or with type "review" how one is going.
export const POST = saving("This", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.CREATE_DAILY_LOG);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  if (body.type === "review") {
    const review = await dal.outcomeReviews.create(textOf(body.target_id), {
      new_rating: readRating(body.new_rating, "the new rating"),
      progress_notes: requireText(body.progress_notes, "A note of the progress"),
      yp_participated: body.yp_participated === true,
      yp_voice: textOf(body.yp_voice) || null,
      barriers: textOf(body.barriers) || null,
      next_steps: textOf(body.next_steps) || null,
      review_date: todayStr(),
      reviewer_id: auth.userId,
      reviewer_role: APP_ROLE_LABELS[auth.role],
    });
    if (!review) return NextResponse.json({ error: "That target no longer exists. Please refresh the page." }, { status: 404 });
    auditFromRequest(req, {
      entityType: "outcome_review", entityId: review.id, action: "create", performedBy: auth.userId,
      metadata: { target_id: review.target_id, previous_rating: review.previous_rating, new_rating: review.new_rating },
    });
    return NextResponse.json({ data: review }, { status: 201 });
  }

  const baseline = readRating(body.baseline_rating, "where the young person is now");
  const target = await dal.outcomeTargets.create({
    child_id: await requireChild(body.child_id),
    home_id: tenantHomeId(),
    domain: readChoice(body.domain, DOMAINS, "area this target is for"),
    target_description: requireText(body.target_description, "The target"),
    success_criteria: textOf(body.success_criteria),
    baseline_rating: baseline,
    current_rating: baseline,
    target_rating: readRating(body.target_rating, "the rating to aim for"),
    direction: "stable",
    status: "active",
    review_date: readDueDate(body.review_date, "The review date") ?? addDays(todayStr(), 14),
    set_by: auth.userId,
    set_date: todayStr(),
    yp_voice: textOf(body.yp_voice) || null,
    notes: textOf(body.notes) || null,
    evidence_notes: null,
    linked_care_plan_id: textOf(body.linked_care_plan_id) || null,
  });
  auditFromRequest(req, { entityType: "outcome_target", entityId: target.id, action: "create", performedBy: auth.userId });
  return NextResponse.json({ data: target }, { status: 201 });
});
