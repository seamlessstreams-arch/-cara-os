// ══════════════════════════════════════════════════════════════════════════════
// CARA — CHECKING WHAT STAFF TYPED (server only)
//
// Every recording form is checked with these, so a date means the same thing
// whichever screen it came from. A blank stays blank ("not recorded"); something
// that cannot be read is handed back to be corrected, never stored as a blank.
//
// They throw InputError, whose message goes on the person's screen as it stands.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db/dal";
import { InputError } from "@/lib/http/input-error";
import { isFutureDate } from "@/lib/http/retrospective-dates";
import { idOrNull, moodOrNull, timeOrNull } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { todayStr } from "@/lib/utils";

export const textOf = (value: unknown): string => (typeof value === "string" ? value.trim() : "");

export function requireText(value: unknown, what: string): string {
  const text = textOf(value);
  if (!text) throw new InputError(`${what} is needed before this can be saved.`);
  return text;
}

/** The day something happened. Blank means today; one that isn't a real day, or
 *  hasn't come yet, goes back: a mistyped year puts a record at the top of the
 *  child's chronology and nothing later can tell. */
export function readPastDate(value: unknown): string {
  const date = textOf(value) || todayStr();
  if (!isCalendarDate(date)) throw new InputError("The date needs to be a real date, like 2026-01-31.");
  if (isFutureDate(date)) throw new InputError(`This has already happened, so its date can't be in the future (today is ${todayStr()}). Please check the date.`);
  return date;
}

/** A date that must be given, past or to come. `what` starts the sentence. */
export function requireDate(value: unknown, what: string): string {
  const date = requireText(value, what);
  if (!isCalendarDate(date)) throw new InputError(`${what} needs to be a real date, like 2026-01-31.`);
  return date;
}

/** A date that can be left blank, past or to come. */
export function readDueDate(value: unknown, what = "The due date"): string | null {
  return textOf(value) ? requireDate(value, what) : null;
}

export function readTime(value: unknown): string | null {
  const given = textOf(value);
  const time = timeOrNull(given);
  if (given && !time) throw new InputError("The time needs to be in 24-hour form, like 14:30.");
  return time;
}

export function requireTime(value: unknown, what: string): string {
  requireText(value, what);
  return readTime(value) as string; // not blank, and readTime throws if it isn't a time
}

export function readMood(value: unknown): number | null {
  if (value === undefined || value === null || value === "") return null;
  const mood = moodOrNull(Number(value));
  if (mood === null) throw new InputError("Mood needs to be a whole number from 1 to 10.");
  return mood;
}

export function readChoice<T extends string>(value: unknown, allowed: readonly T[], what: string, ifBlank?: T): T {
  const given = textOf(value);
  if (!given && ifBlank) return ifBlank;
  const choice = allowed.find((option) => option === given);
  if (!choice) throw new InputError(given ? `That ${what} isn't one Cara recognises. Please choose it again.` : `Please choose the ${what}.`);
  return choice;
}

/** The child a record is about, or null for none. On a live home it must be one
 *  of ours: a record filed under an id nobody recognises is never found again. */
export async function readChild(value: unknown): Promise<string | null> {
  const chosen = textOf(value);
  if (!chosen || chosen === "none") return null;
  if (isSupabaseEnabled() && !(idOrNull(chosen) && (await dal.youngPeople.findById(chosen)))) {
    throw new InputError("That young person isn't in Cara's records. Please choose them again.");
  }
  return chosen;
}

export async function requireChild(value: unknown): Promise<string> {
  const child = await readChild(value);
  if (!child) throw new InputError("Please choose the young person this is about.");
  return child;
}

/** A member of staff a record names, or null for none. */
export async function readStaff(value: unknown): Promise<string | null> {
  const chosen = textOf(value);
  if (!chosen) return null;
  if (isSupabaseEnabled() && !(await dal.staff.findAll()).some((s) => s.id === chosen)) {
    throw new InputError("That member of staff isn't in Cara's records. Please choose them again.");
  }
  return chosen;
}

export async function requireStaff(value: unknown): Promise<string> {
  const person = await readStaff(value);
  if (!person) throw new InputError("Please choose the member of staff this is about.");
  return person;
}

/** Everybody a record names, each once. */
export async function readStaffList(value: unknown): Promise<string[]> {
  const chosen = [...new Set(readTexts(value))];
  if (isSupabaseEnabled() && chosen.length > 0) {
    const known = new Set((await dal.staff.findAll()).map((s) => s.id));
    if (!chosen.every((id) => known.has(id))) {
      throw new InputError("One of those members of staff isn't in Cara's records. Please choose them again.");
    }
  }
  return chosen;
}

/** A list of short texts, without the blanks. */
export function readTexts(value: unknown): string[] {
  return Array.isArray(value) ? value.map(textOf).filter(Boolean) : [];
}

function isCalendarDate(value: string): boolean {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(`${value}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(value);
}
