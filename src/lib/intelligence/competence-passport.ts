// What a home has recorded about one member of staff, laid out as their competence passport.
// A yes/no column nobody has filled in says "false" in the database, so only what IS recorded is stated;
// everything else reads "Not recorded" and never "failed" or "not allowed".

import { formatDate } from "@/lib/utils";

export type PassportStatus = "valid" | "expiring" | "expired" | "not_started" | "in_progress" | "not_recorded";

export interface PassportRestriction { id: string; restriction: string; reason: string; appliedDate: string; appliedBy: string }

type Row = Record<string, unknown>;
interface Person { id: string; full_name?: string | null; job_title?: string | null; start_date?: string | null }

const DBS: Record<string, PassportStatus> = { current: "valid", due_renewal: "expiring", expired: "expired", applied: "in_progress" };
const PROBATION: Record<string, [PassportStatus, string]> = { passed: ["valid", "Passed"], in_progress: ["in_progress", "In progress"], extended: ["in_progress", "Extended"], failed: ["expired", "Not passed"] };
const LEVEL3: Record<string, [PassportStatus, string]> = { achieved: ["valid", "Achieved"], exempt: ["valid", "Exempt"], enrolled: ["in_progress", "Enrolled"], in_progress: ["in_progress", "In progress"] };

const texts = (value: unknown) => (Array.isArray(value) ? value.filter((v): v is string => typeof v === "string" && v.trim() !== "") : []);

/** The database keeps a list of plain texts, so each restriction is stored as one line of JSON. */
export const restrictionText = (r: PassportRestriction) => JSON.stringify(r);

export function readRestrictions(value: unknown): PassportRestriction[] {
  return texts(value).map((text, i) => {
    let saved: Partial<PassportRestriction> = {};
    try { saved = JSON.parse(text) as Partial<PassportRestriction>; } catch { /* written as plain words */ }
    return { id: saved.id ?? `restriction_${i + 1}`, restriction: saved.restriction ?? text, reason: saved.reason ?? "", appliedDate: saved.appliedDate ?? "", appliedBy: saved.appliedBy ?? "" };
  });
}

/** One person's passport. `row` is their competence record, if they have one. */
export function passportFor(person: Person, row: Row | undefined) {
  const has = (column: string) => row?.[column] === true;
  const day = (column: string) => (typeof row?.[column] === "string" ? formatDate(row[column] as string) : "");
  const item = (label: string, status: PassportStatus, detail: string) => ({ label, status, detail: status === "not_recorded" ? "" : detail });
  const done = (label: string, yes: boolean, detail: string) => item(label, yes ? "valid" : "not_recorded", detail);
  const known = (label: string, found: [PassportStatus, string] | undefined) => item(label, found?.[0] ?? "not_recorded", found?.[1] ?? "");
  const supervised = day("last_supervision_date"), appraised = day("last_appraisal_date"), safeguarding = day("safeguarding_training_date");

  return {
    id: person.id,
    name: person.full_name ?? "",
    role: person.job_title ?? "",
    startDate: person.start_date ?? "",
    passport: [
      item("DBS Status", DBS[String(row?.dbs_status)] ?? "not_recorded", day("dbs_date") && `Dated ${day("dbs_date")}`),
      done("References", has("references_received"), "Received"),
      done("Right to Work", has("right_to_work"), "Checked"),
      done("Induction", has("induction_complete"), `Completed ${day("induction_date")}`.trim()),
      known("Probation", PROBATION[String(row?.probation_status)]),
      known("Level 3 Diploma", LEVEL3[String(row?.level3_status)]),
      done("Mandatory Training", has("mandatory_training_complete"), "Marked complete by a manager"),
      done("Safeguarding Training", safeguarding !== "", `Completed ${safeguarding}`),
      done("Medication Competency", has("medication_competency"), `Assessed ${day("medication_competency_date")}`.trim()),
      done("Physical Intervention", has("physical_intervention_trained"), `Trained ${day("physical_intervention_date")}`.trim()),
      done("Last Supervision", supervised !== "", supervised),
      done("Last Appraisal", appraised !== "", appraised),
    ],
    competencyFlags: ([["Can Lead Shift", "can_lead_shift"], ["Can Administer Medication", "can_administer_medication"], ["Can Lone Work", "can_lone_work"], ["Can Supervise Others", "can_supervise_others"]] as const)
      .filter(([, column]) => has(column)).map(([label]) => ({ label, granted: true })),
    warnings: texts(row?.performance_concerns).map((text, i) => ({ id: `concern_${i + 1}`, severity: "medium", title: "Performance concern", description: text, date: "" })),
    restrictions: readRestrictions(row?.restrictions),
    compliments: texts(row?.compliments).map((text, i) => ({ id: `compliment_${i + 1}`, text, from: "", date: "" })),
  };
}
