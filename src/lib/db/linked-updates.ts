// ══════════════════════════════════════════════════════════════════════════════
// CARA — LINKED UPDATES ENGINE (server only)
//
// "Record once, update everywhere."
//
// What an incident, a missing episode, a medication exception, a failed building
// check or a vehicle defect sets off once it has been recorded: the child's
// chronology and daily log, the tasks somebody now has to do, and an alert to
// the manager.
//
// Each piece is its own write. One that fails never stops the others and never
// undoes the record that prompted it, but it is REPORTED: every function here
// says what was stored and what was not, and the screen shows both. Staff who
// are told "the manager has been alerted" stop telling the manager, so that may
// only be said when it is true.
//
// (Care Events do not come through here. They have a router of their own.)
// ══════════════════════════════════════════════════════════════════════════════

import { db, getStore } from "@/lib/db/store";
import { dal } from "@/lib/db/dal";
import { deputyOrSeniorId, managerToAlertId, responsibleIndividualId } from "@/lib/db/home-roles";
import { INCIDENT_TYPE_LABELS, type IncidentType } from "@/lib/constants";
import { missingRiskForScoring, missingRiskLabel } from "@/lib/missing/risk-level";
import { sendPushToUser } from "@/lib/push/web-push";
import { writeAlert, writeChronology, writeDailyLog, writeIncidentTaskLinks, writeTask } from "@/lib/recording/write";
import { logRecordingFailure, RecordingError, recordingFailureReason, type AlertInput, type TaskInput } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { formatDateAndTime, generateId, londonTimeStr, todayStr } from "@/lib/utils";
import type { DailyLogEntry, Incident } from "@/types";
import type { ChronologyCategory, MissingEpisode, RecordedNote, TimeSavedEntry, Vehicle } from "@/types/extended";

export interface LinkedUpdates {
  /** What was stored besides the record itself, in words staff can read. */
  updated: string[];
  /** What could not be, and why. Somebody has to do these by hand. */
  failed: string[];
}

// ── Running the steps ─────────────────────────────────────────────────────────

interface Step {
  /** Names it when it could not be done ("Alert to the manager: …"). */
  name: string;
  /** Said when it was ("Manager alerted in Cara"). */
  done: string;
  run: () => Promise<unknown>;
}

async function runSteps(recordId: string, steps: Step[]): Promise<LinkedUpdates> {
  const results = await Promise.allSettled(steps.map((step) => step.run()));
  const outcome: LinkedUpdates = { updated: [], failed: [] };
  results.forEach((result, i) => {
    if (result.status === "fulfilled") {
      outcome.updated.push(steps[i].done);
      return;
    }
    logRecordingFailure(`linked update for ${recordId}, ${steps[i].name}`, result.reason);
    outcome.failed.push(`${steps[i].name}: ${recordingFailureReason(result.reason)}`);
  });
  return outcome;
}

async function alertManager(managerId: string | null, alert: Omit<AlertInput, "recipientId"> & { entityType: string; entityId: string }): Promise<void> {
  if (!managerId) {
    throw new RecordingError("notifications", "Cara has no active manager or senior to alert, so please tell them directly.");
  }
  await writeAlert({ ...alert, recipientId: managerId });
}

/** Names for the wording. A name that cannot be looked up must never stop the
 *  record it was wanted for, so it falls back to a plain description. */
async function namesFor(childId: string | null, staffId: string): Promise<{ child: string; author: string }> {
  const [child, author] = await Promise.all([
    childId ? lookUp(() => dal.youngPeople.findById(childId)) : null,
    lookUp(async () => (await dal.staff.findAll()).find((s) => s.id === staffId)),
  ]);
  return {
    child: child ? `${child.first_name} ${child.last_name}` : "the young person",
    author: author ? `${author.first_name} ${author.last_name}` : "a member of staff",
  };
}

async function lookUp<T>(find: () => Promise<T>): Promise<T | null> {
  try {
    return await find();
  } catch {
    return null;
  }
}

function daysAfter(date: string, days: number): string {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

/** Long accounts are shortened where they are only being pointed at, and say so. */
function excerpt(text: string, reference: string): string {
  return text.length <= 300 ? text : `${text.slice(0, 300).trimEnd()}… (full account on ${reference})`;
}

/** Repeat patterns and early warnings are worked out again now there is a new
 *  record. Never awaited: a scan must not hold up, or fail, a safeguarding record. */
function refreshSafeguardingPatterns(recordId: string): void {
  if (!isSupabaseEnabled()) return;
  void import("@/lib/cara/cara-safeguarding-patterns")
    .then((m) => m.runSafeguardingScan(tenantHomeId()))
    .catch((err) => logRecordingFailure(`safeguarding scan after ${recordId}`, err));
}

// ── Incidents ─────────────────────────────────────────────────────────────────

/** Types that may have to be notified to Ofsted, whatever their severity. */
const REG40_TYPES: IncidentType[] = [
  "safeguarding_concern", "missing_from_care", "physical_intervention", "self_harm",
  "allegation", "police_involvement", "hospital_attendance", "exploitation_concern",
];

const INCIDENT_CHRONOLOGY: Partial<Record<IncidentType, ChronologyCategory>> = {
  safeguarding_concern: "safeguarding", missing_from_care: "missing",
};

const INCIDENT_DAILY_LOG: Partial<Record<IncidentType, DailyLogEntry["entry_type"]>> = {
  behaviour_incident: "behaviour", physical_intervention: "behaviour", damage_to_property: "behaviour",
  medication_error: "health", hospital_attendance: "health",
};

/** The parts of an incident its follow-up depends on. */
type RecordedIncident = Pick<
  Incident,
  "id" | "reference" | "type" | "severity" | "child_id" | "date" | "description" | "immediate_action"
  | "requires_oversight" | "body_map_required" | "body_map_completed"
> & { time: string | null };

export async function processIncidentCreated(incident: RecordedIncident, createdBy: string): Promise<LinkedUpdates> {
  const [names, managerId] = await Promise.all([namesFor(incident.child_id, createdBy), managerToAlertId()]);
  const { reference } = incident;
  const label = INCIDENT_TYPE_LABELS[incident.type] ?? "Incident";
  const critical = incident.severity === "critical";
  const serious = critical || incident.severity === "high";
  const today = todayStr();
  const headline = `${label} involving ${names.child}, ${formatDateAndTime(incident.date, incident.time)}. Recorded by ${names.author}.`;

  const taskIds: string[] = [];
  const task = (what: string, dueInDays: number, detail: Pick<TaskInput, "title" | "description" | "category" | "priority" | "tags"> & { for: "manager" | "recorder" }): Step => ({
    name: `Task to ${what}`,
    done: `Task created: ${what}`,
    run: async () => {
      const { id } = await writeTask({
        title: detail.title,
        description: `${headline}\n\n${detail.description}`,
        category: detail.category,
        priority: detail.priority,
        tags: ["auto_generated", ...(detail.tags ?? [])],
        dueDate: daysAfter(today, dueInDays),
        assignedTo: detail.for === "manager" ? managerId : createdBy,
        assignedRole: detail.for === "manager" ? "registered_manager" : null,
        linkedChildId: incident.child_id,
        linkedIncidentId: incident.id,
        createdBy,
        autoGenerated: true,
      });
      taskIds.push(id);
    },
  });

  const steps: Step[] = [
    {
      name: "Chronology entry",
      done: "Added to the child's chronology",
      run: () => writeChronology({
        childId: incident.child_id,
        recordedBy: createdBy,
        date: incident.date,
        time: incident.time,
        category: INCIDENT_CHRONOLOGY[incident.type] ?? "incident",
        title: `${label} logged (${reference})`,
        description: excerpt(incident.description, reference),
        significance: critical ? "critical" : serious ? "significant" : "routine",
        linkedIncidentId: incident.id,
      }),
    },
    {
      name: "Daily log entry",
      done: "Added to the child's daily log",
      run: () => writeDailyLog({
        childId: incident.child_id,
        staffId: createdBy,
        date: incident.date,
        time: incident.time,
        entryType: INCIDENT_DAILY_LOG[incident.type] ?? "general",
        content: `[Auto-linked from ${reference}] ${label} recorded. ${incident.immediate_action}`,
        moodScore: null,
        isSignificant: serious,
        autoGenerated: true,
        linkedIncidentId: incident.id,
      }),
    },
  ];

  if (incident.requires_oversight) {
    steps.push(task("add management oversight", 0, {
      for: "manager", tags: ["incident_oversight"],
      title: `Manager oversight required — ${reference}`,
      description: `Please review this incident and add your oversight.${critical ? " It is marked critical, so it needs doing today." : ""}`,
      category: incident.type === "safeguarding_concern" ? "safeguarding" : "compliance",
      priority: critical ? "urgent" : "high",
    }));
  }
  if (REG40_TYPES.includes(incident.type) || critical) {
    steps.push(task("decide whether Ofsted must be notified (Regulation 40)", 0, {
      for: "manager", tags: ["reg40_triage"],
      title: `Assess Regulation 40 notification — ${reference}`,
      description: "This may need a Regulation 40 notification to Ofsted. Nothing has been sent: please decide whether to notify.",
      category: "compliance", priority: "urgent",
    }));
  }
  if (serious) {
    steps.push(task("review the child's risk assessment", 2, {
      for: "manager",
      title: `Review risk assessment for ${names.child} after ${reference}`,
      description: "This incident may change what the child's risk assessment needs to say. Please check the current controls and triggers.",
      category: "safeguarding", priority: "high",
    }));
  }
  if (incident.body_map_required && !incident.body_map_completed) {
    steps.push(task("complete the body map today", 0, {
      for: "recorder",
      title: `Complete body map for ${names.child} — ${reference}`,
      description: "You said a body map is needed. Please complete it and attach it to the incident.",
      category: "safeguarding", priority: "urgent",
    }));
  }
  if (incident.type === "physical_intervention") {
    steps.push(task("complete the full physical intervention record", 1, {
      for: "recorder", tags: ["physical_intervention_record"],
      title: `Complete the physical intervention record — ${reference}`,
      description:
        "Cara has recorded the incident but not the physical intervention itself. Please complete the full record: who was involved, " +
        "the hold and how long it lasted, injuries and body map, medical check, witnesses, and debriefs for the child and staff.",
      category: "safeguarding", priority: "urgent",
    }));
  }
  if (incident.severity === "medium") {
    steps.push(task("check in with the child within 3 days", 3, {
      for: "recorder",
      title: `Check in with ${names.child} after ${reference}`,
      description: "Please check how they are and whether this is still affecting them.",
      category: "young_person_plans", priority: "medium",
    }));
  }

  steps.push({
    name: "Alert to the manager",
    done: "Manager alerted in Cara",
    run: () => alertManager(managerId, {
      title: `${critical ? "🔴 CRITICAL: " : ""}${label} — ${reference}`,
      body: `${headline}${incident.requires_oversight ? " Your oversight is required." : ""}`,
      type: "incident",
      priority: critical ? "urgent" : "high",
      actionUrl: `/incidents/${incident.id}`,
      entityType: "incident",
      entityId: incident.id,
    }),
  });

  const outcome = await runSteps(reference, steps);
  if (taskIds.length > 0) {
    // The tasks already point at the incident; this lists them on its page. Not
    // worth telling staff about: nobody has to do anything if it fails.
    await writeIncidentTaskLinks(incident.id, taskIds)
      .catch((err) => logRecordingFailure(`task list on ${reference}`, err));
  }

  // Ping the manager's device too. Deliberately generic: no incident type or
  // detail on a lock screen.
  if (managerId) {
    void sendPushToUser(managerId, {
      title: critical ? "🔴 Critical incident" : "Incident logged",
      body: incident.requires_oversight ? "A new incident needs your oversight." : "A new incident has been logged.",
      url: "/incidents",
      tag: "incident",
      priority: critical ? "critical" : "normal",
    });
  }
  refreshSafeguardingPatterns(reference);
  flagOnDemoHandover(incident);
  trackTimeSaved(createdBy, "auto_chronology", "Chronology auto-updated from incident");
  trackTimeSaved(createdBy, "auto_task_creation", "Follow-up tasks auto-created from incident");
  return outcome;
}

/** The demo also marks the day's handover. A live handover lists open incidents
 *  itself, and one that has been completed is not rewritten behind its author. */
function flagOnDemoHandover(incident: RecordedIncident): void {
  if (isSupabaseEnabled()) return;
  const handover = db.handovers.findByDate(todayStr())[0];
  if (!handover || handover.linked_incident_ids.includes(incident.id)) return;
  handover.linked_incident_ids.push(incident.id);
  if (incident.severity === "critical") handover.flags.push(`CRITICAL INCIDENT: ${incident.reference}`);
}

// ── Missing episodes ──────────────────────────────────────────────────────────

export async function processMissingEpisodeCreated(episode: MissingEpisode, createdBy: string): Promise<LinkedUpdates> {
  const [names, managerId] = await Promise.all([namesFor(episode.child_id, createdBy), managerToAlertId()]);
  const { reference } = episode;
  const risk = missingRiskLabel(episode.risk_level);
  const headline = `${names.child} missing from ${formatDateAndTime(episode.date_missing, episode.time_missing)}. Recorded by ${names.author}.`;
  const exploitation = episode.contextual_safeguarding_risk ? " Contextual safeguarding risk identified." : "";

  const steps: Step[] = [
    {
      name: "Chronology entry",
      done: "Added to the child's chronology",
      run: () => writeChronology({
        childId: episode.child_id,
        recordedBy: createdBy,
        date: episode.date_missing,
        time: episode.time_missing,
        category: "missing",
        title: `Missing from care episode (${reference}) — ${risk}`,
        description: `${headline} Last seen: ${episode.location_last_seen}.${exploitation}`,
        significance: ["high", "critical"].includes(missingRiskForScoring(episode.risk_level)) ? "critical" : "significant",
        linkedIncidentId: episode.linked_incident_id,
      }),
    },
  ];
  if (!episode.return_interview_completed) {
    steps.push({
      name: "Task to complete the return home interview",
      done: "Task created: complete the return home interview",
      run: () => writeTask({
        title: `Return to home interview — ${reference}`,
        description: `${headline}\n\nComplete the return home interview within 72 hours of their return. Explore contacts, wellbeing, and any safeguarding concerns.`,
        category: "safeguarding",
        priority: "urgent",
        dueDate: episode.date_returned ? daysAfter(episode.date_returned, 3) : todayStr(),
        assignedTo: managerId,
        assignedRole: "registered_manager",
        requiresSignOff: true,
        linkedChildId: episode.child_id,
        linkedIncidentId: episode.linked_incident_id,
        tags: ["auto_generated", "missing_from_care", "return_interview"],
        createdBy,
        autoGenerated: true,
      }),
    });
  }
  steps.push({
    name: "Alert to the manager",
    done: "Manager alerted in Cara",
    run: () => alertManager(managerId, {
      title: `Missing from care — ${reference}`,
      body: `${headline} ${risk}. ${episode.reported_to_police ? "Police informed." : "Police NOT informed."}${exploitation}`,
      type: "safeguarding",
      priority: ["high", "critical"].includes(missingRiskForScoring(episode.risk_level)) ? "urgent" : "high",
      actionUrl: "/missing-from-care",
      entityType: "missing_episode",
      entityId: episode.id,
    }),
  });

  const outcome = await runSteps(reference, steps);
  refreshSafeguardingPatterns(reference);
  trackTimeSaved(createdBy, "auto_chronology", "Chronology auto-updated from MFC episode");
  trackTimeSaved(createdBy, "auto_task_creation", "Return interview task auto-created");
  return outcome;
}

// ── Medication exceptions ─────────────────────────────────────────────────────

export async function processMedicationException(
  administrationId: string, childId: string, staffId: string,
  exceptionType: "refused" | "late" | "missed", notes: string,
): Promise<LinkedUpdates> {
  const managerId = await managerToAlertId();
  const outcome = await runSteps(administrationId, [
    {
      name: "Daily log entry",
      done: "Added to the child's daily log",
      run: () => writeDailyLog({
        childId,
        staffId,
        date: todayStr(),
        time: londonTimeStr(),
        entryType: "health",
        content: `[Medication ${exceptionType}] ${notes}`,
        moodScore: null,
        isSignificant: exceptionType !== "late",
        autoGenerated: true,
      }),
    },
    {
      name: "Alert to the manager",
      done: "Manager alerted in Cara",
      run: () => alertManager(managerId, {
        title: `Medication ${exceptionType} — action required`,
        body: notes,
        type: "medication",
        priority: exceptionType === "missed" ? "urgent" : "high",
        actionUrl: "/medication",
        entityType: "medication_administration",
        entityId: administrationId,
      }),
    },
  ]);
  trackTimeSaved(staffId, "auto_notification", "Medication exception auto-notified manager");
  return outcome;
}

// ── Notes that cannot wait ────────────────────────────────────────────────────

/** A hazard, or anything else about the home that has to be dealt with now. */
export async function processUrgentHomeNote(
  note: { id: string; title: string; text: string; entityType: "home_note" | "maintenance_item"; actionUrl: string },
  createdBy: string,
): Promise<LinkedUpdates> {
  const [names, managerId] = await Promise.all([namesFor(null, createdBy), managerToAlertId()]);
  const headline = `${note.title}. Recorded by ${names.author} on ${formatDateAndTime(todayStr(), londonTimeStr())}.`;
  return runSteps(note.id, [
    {
      name: "Urgent task for the manager",
      done: "Urgent task created for the manager",
      run: () => writeTask({
        title: `Urgent: ${note.title}`,
        description: `${headline}\n\n${note.text}`,
        category: "health_and_safety",
        priority: "urgent",
        dueDate: todayStr(),
        assignedTo: managerId,
        assignedRole: "registered_manager",
        tags: ["auto_generated", note.entityType],
        createdBy,
        autoGenerated: true,
      }),
    },
    {
      name: "Alert to the manager",
      done: "Manager alerted in Cara",
      run: () => alertManager(managerId, {
        title: `Urgent: ${note.title}`,
        body: `${headline} Please make sure it is safe.`,
        type: "system",
        priority: "urgent",
        actionUrl: note.actionUrl,
        entityType: note.entityType,
        entityId: note.id,
      }),
    },
  ]);
}

/** A note about a colleague that cannot wait, such as an allegation. The alert
 *  says only that there is one: what it says, and who it is about, stay in the
 *  note. No task is made, because everyone can see the task list. It never goes
 *  to the person the note is about, even when that is the manager. */
export async function processUrgentStaffNote(note: Pick<RecordedNote, "id" | "staff_id">, createdBy: string): Promise<LinkedUpdates> {
  const [names, managerId, individualId] = await Promise.all([namesFor(null, createdBy), managerToAlertId(), responsibleIndividualId()]);
  const recipientId = [managerId, individualId].find((id) => id && id !== note.staff_id && id !== createdBy) ?? null;
  const who = recipientId && recipientId === managerId ? "Manager" : "Responsible Individual";
  return runSteps(note.id, [{
    name: `Alert to the ${who}`,
    done: `${who} alerted in Cara. The alert does not say who it is about.`,
    run: async () => {
      if (!recipientId) {
        throw new RecordingError("notifications", "Cara has nobody it can alert about this, so please tell the Responsible Individual directly.");
      }
      await writeAlert({
        recipientId,
        title: "A staff note needs your attention",
        body: `${names.author} recorded a note about a member of staff that needs looking at today. Open it to read it.`,
        type: "system",
        priority: "urgent",
        actionUrl: `/record-staff/${note.staff_id}`,
        entityType: "staff_note",
        entityId: note.id,
      });
    },
  }]);
}

// ── Building check failures ───────────────────────────────────────────────────

export async function processBuildingCheckFail(
  checkId: string, result: "fail" | "advisory", checkType: string, areaCode: string,
  riskLevel: string, actionRequired: string, staffId: string,
): Promise<LinkedUpdates> {
  const [managerId, seniorId] = await Promise.all([managerToAlertId(), deputyOrSeniorId()]);
  const area = areaCode.replace(/_/g, " ");
  const what = `${checkType.replace(/_/g, " ")} ${result === "fail" ? "failed" : "needs attention"}`;
  const urgent = riskLevel === "critical";
  const needsTask = urgent || riskLevel === "high";
  const outcome = await runSteps(checkId, [
    ...(needsTask ? [{
      name: "Task to put it right",
      done: "Task created: put it right",
      run: () => writeTask({
        title: `URGENT: ${area}, ${what}`,
        description: actionRequired,
        category: "health_and_safety",
        priority: urgent ? "urgent" : "high",
        dueDate: todayStr(),
        assignedTo: seniorId,
        assignedRole: "deputy_manager",
        requiresSignOff: true,
        tags: ["auto_generated", "building_safety", riskLevel],
        createdBy: staffId,
        autoGenerated: true,
      }),
    } satisfies Step] : []),
    {
      name: "Alert to the manager",
      done: "Manager alerted in Cara",
      run: () => alertManager(managerId, {
        title: `${urgent ? "🔴 CRITICAL" : "⚠️"} Building check: ${area}, ${what}`,
        body: actionRequired,
        type: "building",
        priority: urgent ? "urgent" : "high",
        actionUrl: "/buildings",
        entityType: "building_check",
        entityId: checkId,
      }),
    },
  ]);
  // Every sibling handler credits its automation; without it the home's
  // time-saved figure under-reports what Cara did.
  trackTimeSaved(staffId, "auto_notification", "Building check failure auto-notified manager");
  if (needsTask) trackTimeSaved(staffId, "auto_task_creation", "Maintenance task auto-created from building check failure");
  return outcome;
}

// ── Vehicle defects ───────────────────────────────────────────────────────────

export async function processVehicleDefect(
  checkId: string, { id: vehicleId, registration }: Pick<Vehicle, "id" | "registration">, defects: string,
  severity: "advisory" | "fail", staffId: string,
): Promise<LinkedUpdates> {
  const [managerId, seniorId] = await Promise.all([managerToAlertId(), deputyOrSeniorId()]);
  const unsafe = severity === "fail";

  const outcome = await runSteps(checkId, [
    ...(unsafe ? [{
      name: "Taking the vehicle out of use",
      done: `${registration} marked as not to be driven`,
      run: () => dal.vehicles.setStatus(vehicleId, "restricted"),
    } satisfies Step] : []),
    {
      name: "Task to put the vehicle defect right",
      done: "Task created: put the vehicle defect right",
      run: () => writeTask({
        title: `Vehicle defect — ${registration}`,
        description: defects,
        category: "maintenance",
        priority: unsafe ? "urgent" : "high",
        dueDate: todayStr(),
        assignedTo: seniorId,
        assignedRole: "deputy_manager",
        tags: ["auto_generated", "vehicle", severity],
        createdBy: staffId,
        autoGenerated: true,
      }),
    },
    {
      name: "Alert to the manager",
      done: "Manager alerted in Cara",
      run: () => alertManager(managerId, {
        title: `Vehicle ${unsafe ? "UNSAFE" : "advisory"} — ${registration}`,
        body: defects,
        type: "vehicle",
        priority: unsafe ? "urgent" : "normal",
        actionUrl: "/vehicles",
        // The check, not the vehicle: one alert is sent per record, and a second
        // defect on the same vehicle has to reach the manager too.
        entityType: "vehicle_check",
        entityId: checkId,
      }),
    },
  ]);
  trackTimeSaved(staffId, "auto_task_creation", "Vehicle defect task auto-created");
  trackTimeSaved(staffId, "auto_notification", "Vehicle defect auto-notified manager");
  return outcome;
}

// ── Time saved (demo) ─────────────────────────────────────────────────────────

/** Minutes saved against doing the same thing by hand. */
const TIME_SAVED = { auto_chronology: 8, auto_task_creation: 5, auto_notification: 3 };

/** The demo's running total. A live home's figure comes from its care events,
 *  counted from records that were really stored. */
function trackTimeSaved(staffId: string, action: keyof typeof TIME_SAVED, description: string): void {
  if (isSupabaseEnabled()) return;
  const entry: TimeSavedEntry = {
    id: generateId("ts"),
    home_id: tenantHomeId(),
    staff_id: staffId,
    action_type: action === "auto_task_creation" ? "auto_task" : "linked_record",
    minutes_saved: TIME_SAVED[action],
    description,
    created_at: new Date().toISOString(),
  };
  getStore().timeSaved.push(entry);
}
