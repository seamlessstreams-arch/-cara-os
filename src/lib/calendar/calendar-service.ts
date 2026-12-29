import "server-only";
import { tenantHomeId } from "@/lib/supabase/tenant";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — CALENDAR service (route-facing)
//
// Wires the pure projection engine to the live store: resolves names, fans the
// store's dated collections into the feed, and owns the write path for the one
// editable collection (create/update/cancel/RSVP). Reminders and invite
// notifications go through the EXISTING notification system — never a new one.
//
// Boundary: nothing here sends external email. "Send invite" produces an .ics
// for download + a mailto the user sends themselves, and notifies internal
// staff in-app. Reminders create in-app notifications only.
// ══════════════════════════════════════════════════════════════════════════════

import { z } from "zod";
import { getStore } from "@/lib/db/store";
import { dal } from "@/lib/db";
import type { KeyWorkingSession } from "@/types/extended";
import { writeTask } from "@/lib/recording/write";
import { logRecordingFailure, recordingFailureReason } from "@/lib/supabase/recording";
import { generateId } from "@/lib/utils";
import type { CalendarEvent, CalendarAttendee, CalendarSource } from "./calendar-types";
import {
  buildCalendarFeed,
  dueReminders,
  notifiableStaffIds,
  type CalendarProjectionInput,
} from "./calendar-engine";

import { expandOccurrences } from "@/lib/calendar/recurrence";
import { circleDefinition } from "@/lib/relational-rhythm/rhythm-engine";

/** Circles are a rhythm, not a dated record: with no explicit range, show the
 *  coming fortnight rather than expanding a daily circle to the hard cap. */
function defaultCircleWindow(): { from: string; to: string } {
  const now = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  return { from: iso(now), to: iso(new Date(now.getTime() + 14 * 86_400_000)) };
}


const HOME_ID = tenantHomeId();

// ── Name resolvers from the LIVE store (stays correct as the store grows) ──────

function makeResolvers(): Pick<CalendarProjectionInput, "resolveChild" | "resolveStaff"> {
  const store = getStore();
  return {
    resolveChild: (id) => {
      if (!id) return null;
      const yp = store.youngPeople.find((y) => y.id === id);
      return yp ? yp.preferred_name || yp.first_name || "Unknown" : null;
    },
    resolveStaff: (id) => {
      if (!id) return null;
      const s = store.staff.find((m) => m.id === id);
      return s ? s.full_name || `${s.first_name} ${s.last_name}`.trim() : null;
    },
  };
}

// ── Feed ───────────────────────────────────────────────────────────────────────

export async function getCalendarFeed(opts: {
  from?: string;
  to?: string;
  sources?: CalendarSource[];
}) {
  // Sources that have a real table come through the dal (live = Supabase;
  // demo = the seeded store). Events were the sharp one: they have written
  // through since migration 416 but nothing read them back, so a live tenant's
  // calendar was blank while its rows sat in the table. The remaining sources
  // (appointments, LAC reviews, family time, interviews, training, shifts,
  // circles) have no live table yet and stay store-fed — honestly empty on a
  // live tenant rather than wrong.
  const [keyWorking, events, tasks, supervisions] = await Promise.all([
    dal.keyWorkingSessions.findAll(),
    dal.calendarEvents.findAll(),
    dal.tasks.findAll(),
    dal.supervisions.findAll(),
  ]);
  return buildFeed(opts, keyWorking, {
    events,
    tasks: tasks.map((t) => ({
      id: t.id,
      title: t.title,
      due_date: t.due_date ?? null,
      status: t.status,
      linked_child_id: t.linked_child_id ?? null,
      assigned_to: t.assigned_to ?? null,
    })),
    supervisions: supervisions.map((s) => ({
      id: s.id,
      staff_id: s.staff_id,
      scheduled_date: s.scheduled_date,
      type: s.type,
      status: s.status,
    })),
  });
}

/** Store-only variant for the documented full-store boundary (ask-cara's
 *  snapshot builder stays synchronous and store-fed by design). */
export function getCalendarFeedFromStore(opts: {
  from?: string;
  to?: string;
  sources?: CalendarSource[];
}) {
  return buildFeed(opts, getStore().keyWorkingSessions ?? []);
}

/** The dal-fed sources; omitted by the store-only path, which uses the store. */
interface FeedOverrides {
  events?: CalendarEvent[];
  tasks?: { id: string; title: string; due_date: string | null; status: string; linked_child_id: string | null; assigned_to: string | null }[];
  supervisions?: { id: string; staff_id: string; scheduled_date: string; type: string; status: string }[];
}

function buildFeed(opts: {
  from?: string;
  to?: string;
  sources?: CalendarSource[];
}, kwSessions: KeyWorkingSession[], over: FeedOverrides = {}) {
  const store = getStore();
  const resolvers = makeResolvers();
  const range = opts.from && opts.to ? { from: opts.from, to: opts.to } : undefined;

  return buildCalendarFeed({
    events: over.events ?? store.calendarEvents,
    tasks: over.tasks ?? store.tasks.map((t) => ({
      id: t.id,
      title: t.title,
      due_date: t.due_date,
      status: t.status,
      linked_child_id: t.linked_child_id,
      assigned_to: t.assigned_to,
    })),
    appointments: store.appointments.map((a) => ({
      id: a.id,
      child_id: a.child_id,
      date: a.date,
      time: a.time,
      type: a.type,
      title: a.title,
      location: a.location,
      status: a.status,
    })),
    supervisions: over.supervisions ?? store.supervisions.map((s) => ({
      id: s.id,
      staff_id: s.staff_id,
      scheduled_date: s.scheduled_date,
      type: s.type,
      status: s.status,
    })),
    lacReviews: store.lacReviews.map((r) => ({
      id: r.id,
      child_id: r.child_id,
      date: r.date,
      review_type: r.review_type,
      venue: r.venue,
    })),
    familyTime: store.familyTimeSessions.map((f) => ({
      id: f.id,
      child_id: f.child_id,
      date: f.date,
      time: f.time,
      location: f.location,
    })),
    interviews: store.candidateInterviews.map((i) => ({
      id: i.id,
      scheduled_at: i.scheduled_at,
      interview_type: i.interview_type,
      location: i.location,
    })),
    training: store.trainingRecords.map((t) => ({
      id: t.id,
      staff_id: t.staff_id,
      course_name: t.course_name,
      expiry_date: t.expiry_date,
      status: t.status,
    })),
    keyWorking: kwSessions.map((k) => ({
      id: k.id,
      child_id: k.child_id,
      staff_id: k.staff_id,
      date: k.date,
      type: k.type,
    })),
    shifts: store.shifts.map((s) => ({
      id: s.id,
      staff_id: s.staff_id,
      date: s.date,
      start_time: s.start_time,
      end_time: s.end_time,
      shift_type: s.shift_type,
      status: s.status,
    })),
    // Relational circles (doctrine 2.1.3). Expanded through the SAME recurrence
    // maths as everything else — one scheduler, not two. Only enabled rhythms
    // appear: a circle a home has switched off should vanish, not nag.
    circles: (store.circleRhythms ?? [])
      .filter((r) => r.enabled)
      .flatMap((r) =>
        expandOccurrences(r.starts_at, r.recurrence, range ?? defaultCircleWindow(), 120).map((start) => ({
          id: r.id,
          kind: r.kind,
          label: circleDefinition(r.kind).label,
          purpose: circleDefinition(r.kind).purpose,
          start,
        })),
      ),
    ...resolvers,
    range,
    sources: opts.sources,
  });
}

// ── Validation ─────────────────────────────────────────────────────────────────

const AttendeeSchema = z.object({
  kind: z.enum(["staff", "external"]),
  name: z.string().trim().min(1),
  email: z.string().trim().email().nullable().optional(),
  staff_id: z.string().nullable().optional(),
});

const RecurrenceSchema = z
  .object({
    freq: z.enum(["daily", "weekly", "fortnightly", "monthly"]),
    interval: z.number().int().min(1).max(52).default(1),
    until: z.string().nullable().default(null),
    count: z.number().int().min(1).max(365).nullable().default(null),
  })
  .nullable()
  .optional();

export const CreateEventSchema = z.object({
  title: z.string().trim().min(2, "A title is required."),
  description: z.string().trim().optional().default(""),
  event_type: z.enum(["meeting", "appointment", "review", "training", "visit", "deadline", "other"]).default("meeting"),
  start: z.string().min(10, "A start date/time is required."),
  end: z.string().nullable().optional(),
  all_day: z.boolean().default(false),
  location: z.string().trim().nullable().optional(),
  child_id: z.string().nullable().optional(),
  // DEMO default only. The POST route always supplies the session identity,
  // so this is reached only by direct service callers and tests. Do not rely
  // on it in a request path: on a live tenant it names nobody.
  organiser_id: z.string().default(""),
  attendees: z.array(AttendeeSchema).default([]),
  reminder_minutes_before: z.number().int().min(0).max(10080).nullable().optional(),
  recurrence: RecurrenceSchema,
  /** When provided, a linked task is created for each (capture-once: the task lives in store.tasks). */
  tasks: z.array(z.object({ title: z.string().trim().min(2), due_date: z.string().nullable().optional() })).default([]),
});
export type CreateEventInput = z.infer<typeof CreateEventSchema>;
/**
 * What a CLIENT sends. z.infer is the OUTPUT type (defaults already applied), so
 * it wrongly demands fields the schema fills in itself — organiser_id, tasks,
 * attendees. z.input is the pre-parse shape, which is what a request body is.
 */
export type CreateEventBody = z.input<typeof CreateEventSchema>;

export const UpdateEventSchema = z.object({
  title: z.string().trim().min(2).optional(),
  description: z.string().trim().optional(),
  event_type: z.enum(["meeting", "appointment", "review", "training", "visit", "deadline", "other"]).optional(),
  start: z.string().optional(),
  end: z.string().nullable().optional(),
  all_day: z.boolean().optional(),
  location: z.string().trim().nullable().optional(),
  child_id: z.string().nullable().optional(),
  reminder_minutes_before: z.number().int().min(0).max(10080).nullable().optional(),
  recurrence: RecurrenceSchema,
  status: z.enum(["scheduled", "cancelled", "completed"]).optional(),
});

// ── Notifications (existing system) ────────────────────────────────────────────

/** The number of people told. The meeting is stored by now, so an alert that
 *  can't be is logged and doesn't undo it. */
async function notifyStaff(event: CalendarEvent, title: string, body: string): Promise<number> {
  let told = 0;
  for (const recipientId of notifiableStaffIds(event)) {
    // Through the dal: on a live tenant these must land in the notifications
    // TABLE, not the in-memory store (which is emptied at start-up and lost on
    // every deploy). home_id likewise comes from the event, not a constant.
    await dal.notifications.create({
      home_id: event.home_id || HOME_ID,
      recipient_id: recipientId,
      title,
      body,
      action_url: `/calendar?event=${event.id}`,
      type: "task",
      priority: "normal",
      read: false,
      read_at: null,
      entity_type: "calendar_event",
      entity_id: event.id,
    } as Parameters<typeof dal.notifications.create>[0])
      .then(() => { told += 1; })
      .catch((err) => logRecordingFailure(`calendar alert for ${event.id}`, err));
  }
  return told;
}

// ── Write path ─────────────────────────────────────────────────────────────────

/** The event is stored first. Whatever goes with it that can't be is named in
 *  `not_updated`: the meeting itself is in the calendar. */
export async function createCalendarEvent(input: CreateEventInput): Promise<{ event: CalendarEvent; not_updated: string[] }> {
  const now = new Date().toISOString();
  const attendees: CalendarAttendee[] = input.attendees.map((a, i) => ({
    id: `att_${i + 1}`,
    kind: a.kind,
    name: a.name,
    email: a.email ?? null,
    staff_id: a.staff_id ?? null,
    response: "pending",
  }));

  let event = await dal.calendarEvents.create({
    id: generateId("cal"),
    home_id: HOME_ID,
    title: input.title,
    description: input.description ?? "",
    event_type: input.event_type,
    start: input.start,
    end: input.end ?? null,
    all_day: input.all_day,
    location: input.location ?? null,
    child_id: input.child_id ?? null,
    organiser_id: input.organiser_id,
    attendees,
    linked_task_ids: [],
    reminder_minutes_before: input.reminder_minutes_before ?? null,
    reminder_sent: false,
    invite_sent: false,
    recurrence: input.recurrence
      ? {
          freq: input.recurrence.freq,
          interval: input.recurrence.interval,
          until: input.recurrence.until,
          count: input.recurrence.count,
        }
      : null,
    last_reminded_occurrence: null,
    status: "scheduled",
    created_by: input.organiser_id,
    created_at: now,
    updated_at: now,
  });

  // Capture-once: linked tasks are REAL tasks, not copies.
  const not_updated: string[] = [];
  const linkedTaskIds: string[] = [];
  for (const t of input.tasks) {
    try {
      const task = await writeTask({
        title: t.title,
        description: `Linked to meeting: ${input.title}`,
        category: "admin",
        priority: "medium",
        dueDate: t.due_date ?? input.start.slice(0, 10),
        assignedTo: input.organiser_id,
        linkedChildId: input.child_id ?? null,
        createdBy: input.organiser_id,
        autoGenerated: false,
      });
      linkedTaskIds.push(task.id);
    } catch (err) {
      logRecordingFailure(`task for calendar event ${event.id}`, err);
      not_updated.push(`Task "${t.title}": ${recordingFailureReason(err)}`);
    }
  }
  if (linkedTaskIds.length > 0) {
    try {
      event = (await dal.calendarEvents.update(event.id, { linked_task_ids: linkedTaskIds })) ?? event;
    } catch (err) {
      logRecordingFailure(`linking tasks to calendar event ${event.id}`, err);
      not_updated.push(`The link from the meeting to its tasks: ${recordingFailureReason(err)}`);
    }
  }

  await notifyStaff(event, "Added to a meeting", `${event.title} — ${event.start.replace("T", " ").slice(0, 16)}`);
  return { event, not_updated };
}

// ★ Live-safe: read + write through the dual-mode dal (Supabase on a live
// tenant, store in demo). These used db.calendarEvents.findById, which is empty
// on live, so every reschedule / cancel / RSVP / invite 404'd. dal.update
// persists to Supabase on live.
export async function updateCalendarEvent(id: string, patch: z.infer<typeof UpdateEventSchema>): Promise<CalendarEvent | null> {
  const before = await dal.calendarEvents.findById(id);
  if (!before) return null;
  const updated = await dal.calendarEvents.update(id, patch);
  if (!updated) return null;
  // Reschedule/cancel are worth telling attendees about.
  if (patch.start && patch.start !== before.start) {
    await notifyStaff(updated, "Meeting rescheduled", `${updated.title} → ${updated.start.replace("T", " ").slice(0, 16)}`);
  }
  if (patch.status === "cancelled" && before.status !== "cancelled") {
    await notifyStaff(updated, "Meeting cancelled", updated.title);
  }
  return updated;
}

export async function setAttendeeResponse(
  id: string,
  attendeeId: string,
  response: CalendarAttendee["response"],
): Promise<CalendarEvent | null> {
  const event = await dal.calendarEvents.findById(id);
  if (!event) return null;
  const attendees = event.attendees.map((a) => (a.id === attendeeId ? { ...a, response } : a));
  const updated = await dal.calendarEvents.update(id, { attendees });
  return updated;
}

/** Mark an invite as sent and notify internal staff. Returns count notified. */
export async function markInviteSent(id: string): Promise<{ event: CalendarEvent; notified: number } | null> {
  const event = await dal.calendarEvents.findById(id);
  if (!event) return null;
  const updated = await dal.calendarEvents.update(id, { invite_sent: true });
  if (!updated) return null;
  const notified = await notifyStaff(updated, "Meeting invite", `Invite sent for: ${updated.title}`);
  return { event: updated, notified };
}

/** Idempotent: fire in-app reminders for events inside their window. */
export async function runDueReminders(now: string): Promise<{ fired: number }> {
  // Reads through the dal. This used to read getStore().calendarEvents, which
  // is emptied on a live tenant — so the sweep could never fire a reminder for
  // a real home's events, however many were in the table.
  const events = await dal.calendarEvents.findAll();
  const due = dueReminders(events, now);
  for (const { event, occurrence, occurrence_day } of due) {
    await notifyStaff(event, "Meeting reminder", `${event.title} starts at ${occurrence.replace("T", " ").slice(0, 16)}`);
    // Recurring events dedupe per occurrence; one-offs flip reminder_sent.
    const patch = event.recurrence
      ? { last_reminded_occurrence: occurrence_day }
      : { reminder_sent: true };
    await dal.calendarEvents.update(event.id, patch);
  }
  return { fired: due.length };
}
