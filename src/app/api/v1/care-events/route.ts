import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { careEventsDb } from "@/lib/db";
import { classificationFlags, classifyCareEvent } from "@/lib/care-events/routing-engine";
import { getRequestIdentity } from "@/lib/auth-guard";
import type { CareEvent } from "@/types/care-events";
import { readJsonBody } from "@/lib/http/read-json";
import { saveFailure } from "@/lib/http/storage-error";
import { readCareEventInput } from "@/lib/care-events/care-event-input";

// ─────────────────────────────────────────────────────────────────────────────
// Base care-events collection endpoint.
//
// IMPORTANT: this dedicated route exists because the generic catch-all
// (`/api/v1/[...slug]`) (a) mis-mapped the `care-events` slug to the `staff`
// collection and (b) performs a dumb insert that never runs the care-event
// classification pipeline. Care-event create MUST classify the event so the
// stored record carries the correct routing flags (Reg 40 triage, manager
// review, Reg 45 / Annex A contribution, safeguarding) and evidence prompts,
// and so the UI can show a routing preview before submission.
// ─────────────────────────────────────────────────────────────────────────────

function dayKey(d: string | null | undefined): string {
  return (d ?? "").slice(0, 10);
}

// ── GET /api/v1/care-events ──────────────────────────────────────────────────
// Query: child_id, status, category, date (YYYY-MM-DD), days (window), page, limit
export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const childId = searchParams.get("child_id");
  const status = searchParams.get("status");
  const category = searchParams.get("category");
  const date = searchParams.get("date");
  const fromDate = searchParams.get("from_date");
  const toDate = searchParams.get("to_date");
  const daysParam = searchParams.get("days");
  const pageParam = searchParams.get("page");
  const limitParam = searchParams.get("limit");

  const page = Math.max(1, Number.parseInt(pageParam ?? "1", 10) || 1);
  // limit <= 0 (or absent) means "return everything" — the page renders all
  // recent events without pagination controls, so we must not silently truncate.
  const limit = limitParam ? Math.max(1, Number.parseInt(limitParam, 10) || 0) : 0;

  // Current versions only (amendments supersede their predecessors).
  let list = await careEventsDb.careEvents.findCurrent();

  // Rolling day window — inclusive, date-only prefix compare (consistent with the
  // platform-wide date-boundary hardening; safe for both date-only and timestamptz).
  if (daysParam) {
    const days = Number.parseInt(daysParam, 10);
    if (Number.isFinite(days) && days > 0) {
      const cutoff = new Date();
      cutoff.setDate(cutoff.getDate() - days);
      const cutoffKey = cutoff.toISOString().slice(0, 10);
      list = list.filter((e) => dayKey(e.event_date) >= cutoffKey);
    }
  }
  // Explicit date range (used by the inspection-readiness summary).
  if (fromDate) list = list.filter((e) => dayKey(e.event_date) >= dayKey(fromDate));
  if (toDate) list = list.filter((e) => dayKey(e.event_date) <= dayKey(toDate));
  if (childId) list = list.filter((e) => e.child_id === childId);
  if (category) list = list.filter((e) => e.category === category);
  if (date) list = list.filter((e) => dayKey(e.event_date) === dayKey(date));

  // status_counts is computed BEFORE applying the status filter so the UI's
  // filter pills/stat tiles stay stable regardless of the active filter.
  const statusCounts: Record<string, number> = {};
  for (const e of list) statusCounts[e.status] = (statusCounts[e.status] ?? 0) + 1;

  if (status) list = list.filter((e) => e.status === status);

  // Newest first (by event date+time, then created_at as a tiebreaker).
  list = [...list].sort((a, b) => {
    const ak = `${dayKey(a.event_date)} ${a.event_time ?? ""}`;
    const bk = `${dayKey(b.event_date)} ${b.event_time ?? ""}`;
    if (ak !== bk) return ak < bk ? 1 : -1;
    return (a.created_at ?? "") < (b.created_at ?? "") ? 1 : -1;
  });

  const total = list.length;
  const effLimit = limit > 0 ? limit : Math.max(total, 1);
  const pages = Math.max(1, Math.ceil(total / effLimit));
  const start = (page - 1) * effLimit;
  const paged = limit > 0 ? list.slice(start, start + effLimit) : list;

  // Enrich with display names (the card falls back to raw ids otherwise).
  // Pre-fetch once + index by id, so the enrichment .map() stays sync and doesn't
  // fire N awaits per event (fetch is O(1) — one query per collection, not per row).
  const [allStaff, allYoungPeople] = await Promise.all([
    dal.staff.findAll(),
    dal.youngPeople.findAll(),
  ]);
  const staffById = new Map(allStaff.map((s) => [s.id, s]));
  const youngPeopleById = new Map(allYoungPeople.map((yp) => [yp.id, yp]));

  const data = paged.map((e) => {
    const staffMember = e.staff_id ? staffById.get(e.staff_id) : null;
    const youngPerson = e.child_id ? youngPeopleById.get(e.child_id) : null;
    return {
      ...e,
      staff_name: staffMember ? `${staffMember.first_name} ${staffMember.last_name}` : e.staff_id,
      child_name: youngPerson ? `${youngPerson.first_name} ${youngPerson.last_name}` : e.child_id ?? null,
    };
  });

  return NextResponse.json({
    data,
    meta: {
      total,
      page,
      limit: limit > 0 ? limit : total,
      pages,
      status_counts: statusCounts,
    },
  });
}

// ── POST /api/v1/care-events ─────────────────────────────────────────────────
// Creates a draft care event, classified so it routes correctly on submission.
export async function POST(req: NextRequest) {
  // The author of a care event is the session's staff member, never a header.
  const identity = await getRequestIdentity(req);
  if (identity instanceof NextResponse) return identity;

  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;

  try {
    const input = await readCareEventInput(parsed.data);

    // Classify ONCE — drives routing flags, evidence prompts, Reg-40 triage and the
    // preview the UI shows before submission. Routing (on submit) reads these
    // stored flags for priority/oversight, so they must be set now.
    const classification = classifyCareEvent(input);
    const created: CareEvent = await careEventsDb.careEvents.create({
      ...input,
      ...classificationFlags(classification),
      staff_id: identity.userId || undefined,
      status: "draft",
      evidence_prompts: classification.evidence_prompts,
    });

    await careEventsDb.careEventAuditLog.append({
      care_event_id: created.id, home_id: created.home_id, action: "care_event_created",
      actor_staff_id: identity.userId, actor_role: null, detail: { category: created.category }, ip_address: null,
    });

    return NextResponse.json({ data: created, routing_preview: classification }, { status: 201 });
  } catch (err) {
    return saveFailure("This entry", err);
  }
}
