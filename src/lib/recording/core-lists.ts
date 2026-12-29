// ══════════════════════════════════════════════════════════════════════════════
// CARA — READING THE MAIN LISTS (server only)
//
// Screens ask for part of these ("my tasks", "incidents awaiting oversight") and
// show counts beside them. The shared endpoint (api/v1/[...slug]) sends every
// other list whole, so a question it has no answer to here would be ignored, and
// the screen would show everybody's tasks as yours.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db/dal";
import { missingRiskForScoring } from "@/lib/missing/risk-level";
import { daysFromNow, todayStr } from "@/lib/utils";
import type { DailyLogEntry, Incident, Task } from "@/types";
import type { MaintenanceItem, MissingEpisode } from "@/types/extended";

/** The rows whose fields hold what the address asks for (?status=open). */
function matching<T>(rows: T[], params: URLSearchParams, fields: (keyof T & string)[]): T[] {
  return rows.filter((row) => fields.every((field) => !params.get(field) || row[field] === params.get(field)));
}

const count = <T>(rows: T[], test: (row: T) => boolean) => rows.filter(test).length;

const newestFirst = (a: { date: string; time: string }, b: { date: string; time: string }) =>
  b.date.localeCompare(a.date) || (b.time ?? "").localeCompare(a.time ?? "");

const TASK_PRIORITIES: Task["priority"][] = ["urgent", "high", "medium", "low"];

function tasks(all: Task[], params: URLSearchParams) {
  const today = todayStr();
  const unfinished = (t: Task) => t.status !== "completed" && t.status !== "cancelled";
  const isOverdue = (t: Task) => unfinished(t) && t.due_date !== null && t.due_date < today;
  const data = matching(all, params, ["assigned_to", "status", "priority", "category"])
    .filter((t) => params.get("overdue") !== "true" || isOverdue(t))
    .sort((a, b) => Number(isOverdue(b)) - Number(isOverdue(a))
      || TASK_PRIORITIES.indexOf(a.priority) - TASK_PRIORITIES.indexOf(b.priority));
  return {
    data,
    meta: {
      total: data.length,
      overdue: count(data, isOverdue),
      due_today: count(data, (t) => unfinished(t) && t.due_date === today),
      urgent: count(data, (t) => unfinished(t) && t.priority === "urgent"),
    },
  };
}

function incidents(all: Incident[], params: URLSearchParams) {
  const awaitsOversight = (i: Incident) => i.requires_oversight && !i.oversight_by;
  const data = matching(all, params, ["status", "child_id"])
    .filter((i) => params.get("needs_oversight") !== "true" || awaitsOversight(i))
    .sort(newestFirst);
  return {
    data,
    meta: { total: data.length, open: count(data, (i) => i.status === "open"), awaiting_oversight: count(data, awaitsOversight) },
  };
}

function dailyLog(all: DailyLogEntry[], params: URLSearchParams) {
  const days = Number(params.get("days"));
  const since = days > 0 && !params.get("date") ? daysFromNow(-days) : "";
  const data = matching(all, params, ["date", "entry_type"]).filter((e) => e.date >= since).sort(newestFirst);
  const by_type: Record<string, number> = {};
  for (const { entry_type } of data) by_type[entry_type] = (by_type[entry_type] ?? 0) + 1;
  return { data, meta: { total: data.length, by_type } };
}

function maintenance(all: MaintenanceItem[], params: URLSearchParams) {
  const data = matching(all, params, ["status", "priority"]);
  const at = (status: MaintenanceItem["status"]) => count(data, (m) => m.status === status);
  return {
    data,
    meta: {
      total: data.length, open: at("open"), scheduled: at("scheduled"), completed: at("completed"),
      urgent: count(data, (m) => m.priority === "urgent" && m.status !== "completed"),
    },
  };
}

const RISK_ORDER = ["low", "medium", "high", "critical"];
/** One nobody has assessed counts as high, just behind one assessed as high. */
const riskRank = (e: MissingEpisode) =>
  RISK_ORDER.indexOf(missingRiskForScoring(e.risk_level)) - (e.risk_level === "not_assessed" ? 0.5 : 0);
const interviewOwed = (e: MissingEpisode) => e.status === "closed" && !e.return_interview_completed;

/** The counts and each child's pattern take in every episode, whatever the filter. */
async function missingEpisodes(all: MissingEpisode[], params: URLSearchParams) {
  const latestFirst = [...all].sort((a, b) => b.date_missing.localeCompare(a.date_missing));
  const today = todayStr();
  const byChild = new Map<string, MissingEpisode[]>();
  for (const e of latestFirst) byChild.set(e.child_id, [...(byChild.get(e.child_id) ?? []), e]);
  const children = await dal.youngPeople.findAll();
  return {
    data: matching(latestFirst, params, ["status", "risk_level"]),
    meta: {
      total: all.length,
      active: count(all, (e) => e.status === "active"),
      this_month: count(all, (e) => e.date_missing.startsWith(today.slice(0, 7))),
      this_year: count(all, (e) => e.date_missing.startsWith(today.slice(0, 4))),
      contextual_risk: count(all, (e) => !!e.contextual_safeguarding_risk),
      unresolved: count(all, interviewOwed),
    },
    pattern_analysis: [...byChild].map(([child_id, episodes]) => {
      const child = children.find((c) => c.id === child_id);
      const lengths = episodes.flatMap((e) => e.duration_hours ?? []);
      return {
        child_id,
        child_name: child ? `${child.preferred_name || child.first_name} ${child.last_name}` : "Unknown",
        total_episodes: episodes.length,
        avg_duration_hours: Math.round((lengths.reduce((sum, h) => sum + h, 0) / (lengths.length || 1)) * 10) / 10,
        highest_risk: [...episodes].sort((a, b) => riskRank(b) - riskRank(a))[0].risk_level,
        contextual_risk: episodes.some((e) => !!e.contextual_safeguarding_risk),
        return_interview_outstanding: episodes.some(interviewOwed),
        last_episode_date: episodes[0].date_missing,
      };
    }),
  };
}

type Answer = { data: unknown[]; meta: Record<string, unknown> };

/** By the address each screen asks. */
export const CORE_LISTS: { [slug: string]: ((all: never[], params: URLSearchParams) => Answer | Promise<Answer>) | undefined } = {
  "tasks": tasks,
  "incidents": incidents,
  "daily-log": dailyLog,
  "maintenance": maintenance,
  "missing-episodes": missingEpisodes,
};
