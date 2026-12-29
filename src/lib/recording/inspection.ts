// An inspection, as it was typed. The date, the type and Ofsted's grade have to be
// given: Cara once filled in "Good" when nobody had said.

import { readChoice, readPastDate, requireText, textOf } from "@/lib/recording/read-input";
import { InputError } from "@/lib/http/input-error";
import type { InspectionRecord, InspectionType, OfstedGrade } from "@/types/extended";
import type { NewRecord } from "@/types/new-record";

const TYPES: readonly InspectionType[] = ["Full inspection", "Short notice", "Focused visit", "Monitoring visit"];
const GRADES: readonly OfstedGrade[] = ["Outstanding", "Good", "Requires improvement", "Inadequate"];

function readCount(value: unknown, what: string): number {
  const count = Number(value ?? 0);
  if (!Number.isInteger(count) || count < 0) throw new InputError(`${what} must be a whole number.`);
  return count;
}

export function readInspection(body: Record<string, unknown>): NewRecord<InspectionRecord> {
  return {
    inspection_date: readPastDate(requireText(body.inspection_date, "The inspection date")),
    inspection_type: readChoice(body.inspection_type, TYPES, "type of inspection"),
    grade: readChoice(body.grade, GRADES, "grade Ofsted gave"),
    inspector_name: textOf(body.inspector_name),
    report_reference: textOf(body.report_reference) || null,
    report_url: textOf(body.report_url) || null,
    actions_required: readCount(body.actions_required, "Actions required"),
    actions_completed: readCount(body.actions_completed, "Actions completed"),
    summary: textOf(body.summary) || null,
    published_at: textOf(body.published_at) || null,
  };
}
