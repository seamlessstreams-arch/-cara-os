// What somebody typed on a care form, checked. Only the fields that were sent come
// back, so an edit never blanks one it didn't mention. Who wrote, submitted or
// approved the form comes from the sign-in, never from here.

import { CARE_FORM_TYPES } from "@/lib/constants";
import { readChild, readChoice, readDueDate, readStaff, readTexts, requireText, textOf } from "@/lib/recording/read-input";
import type { CareForm } from "@/types";

const PRIORITIES = ["low", "medium", "high", "urgent"] as const;

export async function readCareForm(body: Record<string, unknown>, existing?: CareForm): Promise<Partial<CareForm>> {
  const given = (field: keyof CareForm) => body[field] !== undefined && body[field] !== existing?.[field];
  const link = (field: keyof CareForm) => textOf(body[field]) || null;

  const form: Partial<CareForm> = {};
  if (given("title")) form.title = requireText(body.title, "A title");
  if (given("form_type")) form.form_type = readChoice(body.form_type, CARE_FORM_TYPES, "type of form");
  if (given("priority")) form.priority = readChoice(body.priority, PRIORITIES, "priority");
  if (given("description")) form.description = textOf(body.description);
  if (given("due_date")) form.due_date = readDueDate(body.due_date);
  if (given("tags")) form.tags = readTexts(body.tags);
  if (given("body") && body.body && typeof body.body === "object") form.body = body.body as CareForm["body"];
  if (given("linked_child_id")) form.linked_child_id = await readChild(body.linked_child_id);
  if (given("linked_staff_id")) form.linked_staff_id = await readStaff(body.linked_staff_id);
  if (given("linked_incident_id")) form.linked_incident_id = link("linked_incident_id");
  if (given("linked_shift_id")) form.linked_shift_id = link("linked_shift_id");
  if (given("linked_task_id")) form.linked_task_id = link("linked_task_id");
  return form;
}
