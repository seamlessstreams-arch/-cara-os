// ══════════════════════════════════════════════════════════════════════════════
// CARA — MEDICATION (server only)
//
// What the Medication page shows, and the recording of one dose: given, or not
// given and why.
//
// `id` is the scheduled dose being recorded or, when nothing was scheduled, the
// medicine itself. An "as needed" medicine is never scheduled, and neither is
// anything else until a home has a dose schedule.
// ══════════════════════════════════════════════════════════════════════════════

import { ADMINISTRATION_STATUSES, type AdministrationStatus } from "@/lib/constants";
import { dal } from "@/lib/db/dal";
import { processMedicationException, type LinkedUpdates } from "@/lib/db/linked-updates";
import { InputError } from "@/lib/http/input-error";
import type { RecordOutcome } from "@/lib/recording/core-records";
import { readChoice, readPastDate, readStaff, readTime, textOf } from "@/lib/recording/read-input";
import { writeDose } from "@/lib/recording/write";
import { daysFromNow, londonTimestamp, todayStr } from "@/lib/utils";
import type { Medication, MedicationAdministration } from "@/types";

const LOW_STOCK = 10;

const OUTCOMES = ADMINISTRATION_STATUSES.filter((s): s is Exclude<AdministrationStatus, "scheduled"> => s !== "scheduled");
const TAKEN = new Set<AdministrationStatus>(["given", "late", "self_administered"]);

export interface MedicationOverview {
  data: {
    medications: Medication[];
    mar: { medication: Medication; administrations: MedicationAdministration[] }[];
    today_schedule: MedicationAdministration[];
    exceptions: MedicationAdministration[];
    scheduled: MedicationAdministration[];
    stock_alerts: Medication[];
  };
  meta: { total_active: number; exceptions_this_week: number; scheduled_today: number };
}

export async function medicationOverview(childId: string | null): Promise<MedicationOverview> {
  const [everyMedicine, everyDose] = await Promise.all([
    dal.medications.findAll(),
    dal.medicationAdministrations.findAll(childId ? { child_id: childId } : undefined),
  ]);
  const medications = everyMedicine.filter((m) => m.is_active && (!childId || m.child_id === childId));
  const doses = everyDose
    .filter((d) => !childId || d.child_id === childId)
    .sort((a, b) => a.scheduled_time.localeCompare(b.scheduled_time));

  const exceptions = doses.filter((d) => d.status === "refused" || d.status === "late" || d.status === "missed");
  const today = doses.filter((d) => d.scheduled_time.startsWith(todayStr()));
  const weekAgo = daysFromNow(-7);
  return {
    data: {
      medications,
      mar: medications.map((medication) => ({ medication, administrations: doses.filter((d) => d.medication_id === medication.id) })),
      today_schedule: today,
      exceptions,
      scheduled: doses.filter((d) => d.status === "scheduled"),
      stock_alerts: medications.filter((m) => m.stock_count !== null && m.stock_count < LOW_STOCK),
    },
    meta: {
      total_active: medications.length,
      exceptions_this_week: exceptions.filter((d) => d.scheduled_time > weekAgo).length,
      scheduled_today: today.filter((d) => d.status === "scheduled").length,
    },
  };
}

export async function recordDose(id: string, body: Record<string, unknown>, author: string): Promise<RecordOutcome<MedicationAdministration>> {
  const [medicines, doses] = await Promise.all([dal.medications.findAll(), dal.medicationAdministrations.findAll()]);
  const due = doses.find((d) => d.id === id) ?? null;
  const medicine = medicines.find((m) => m.id === (due?.medication_id ?? id));
  if (!medicine) throw new InputError("That medicine isn't on Cara's medication list. Please refresh the page and choose it again.");

  const status = readChoice(body.status, OUTCOMES, "outcome");
  const taken = TAKEN.has(status);
  const administeredBy = (await readStaff(body.administered_by)) ?? author;
  const witnessedBy = await readStaff(body.witnessed_by);
  if (witnessedBy === administeredBy) throw new InputError("The witness needs to be someone other than the person who gave it.");

  const dose = await writeDose({
    medicationId: medicine.id,
    childId: medicine.child_id,
    scheduledDoseId: due?.id ?? null,
    when: readWhen(body),
    status,
    taken,
    administeredBy,
    witnessedBy,
    doseGiven: taken ? textOf(body.dose_given) || null : null,
    reasonNotGiven: taken ? null : textOf(body.reason_not_given) || null,
    notes: textOf(body.notes) || null,
    prnReason: textOf(body.prn_reason) || null,
    prnEffectiveness: textOf(body.prn_effectiveness) || null,
    recordedBy: author,
  });
  if (!dose) throw new InputError("This dose has already been recorded. Please refresh the page to see it.");

  // The dose itself is stored by now, so the reply says which follow-ups
  // happened rather than assuming they all did.
  let followUp: LinkedUpdates = { updated: [], failed: [] };
  if (status === "refused" || status === "late" || status === "missed") {
    const why = dose.reason_not_given ?? dose.notes ?? "no reason recorded";
    followUp = await processMedicationException(dose.id, dose.child_id, administeredBy, status, `${medicine.name} ${status}: ${why}`);
  }
  return { data: dose, linked_updates: followUp.updated, not_updated: followUp.failed };
}

function readWhen(body: Record<string, unknown>): string {
  const time = readTime(body.time);
  if (!time) throw new InputError("Please enter the time.");
  const when = londonTimestamp(readPastDate(body.date), time);
  if (Date.parse(when) > Date.now()) throw new InputError("That time hasn't come yet. Please check the date and time.");
  return when;
}
