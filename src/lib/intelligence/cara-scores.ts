// ══════════════════════════════════════════════════════════════════════════════
// CARA'S SCORES FOR A CHILD, AND FOR THE HOME
//
// A score is only ever what Cara worked out from the records it was shown.
//
// They used to be topped up. A score Cara left out was stored as 50 (or 75, 80,
// 90 for the home), Cara was told to answer 50 or 70 when there was nothing to
// go on, and with the AI service off a whole set of placeholder 50s was stored
// as if somebody had looked at the child. On screen, "Safety 50" from no
// evidence reads exactly like "Safety 50" from a month of records.
//
// So: no evidence is null and shows as "—", and an answer with no scores in it
// is not stored at all.
// ══════════════════════════════════════════════════════════════════════════════

import type { ChildExperienceSnapshot, HomeClimateSnapshot } from "@/types/extended";

export const CHILD_SCORES = [
  "safety_score", "belonging_score", "regulation_score", "engagement_score",
  "relationships_score", "participation_score", "health_score", "education_score",
  "stability_score", "achievement_score",
] as const;

export const CLIMATE_SCORES = [
  "staffing_consistency_score", "incident_frequency_score", "missing_episode_score",
  "complaints_score", "safeguarding_score", "peer_tension_score",
  "training_compliance_score", "maintenance_score",
] as const;

/** The AI service is off or refused. Asking again for the next child won't help. */
export class CaraUnavailable extends Error {}

/** A whole number from 0 to 100, or null when Cara gave none. */
export function scoreGiven(value: unknown): number | null {
  if (typeof value !== "number" && !(typeof value === "string" && value.trim() !== "")) return null;
  const n = Number(value);
  return Number.isFinite(n) && n >= 0 && n <= 100 ? Math.round(n) : null;
}

function given<K extends string>(answer: Record<string, unknown>, names: readonly K[]): Record<K, number | null> {
  return Object.fromEntries(names.map((name) => [name, scoreGiven(answer[name])])) as Record<K, number | null>;
}

export const NOTHING_TO_GO_ON = "There isn't enough recorded yet for Cara to score. Nothing has been saved.";

/** Cara's answer, or an error in words the person can act on. */
export function readAnswer(reply: unknown): Record<string, unknown> {
  const data = (reply as { data?: { parsed?: unknown; model?: string } } | null)?.data;
  if (data?.model === "deterministic") {
    throw new CaraUnavailable("Cara can't score at the moment because the AI service isn't available. Nothing has been saved.");
  }
  const parsed = data?.parsed;
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Cara's answer couldn't be read, so nothing has been saved. Please try again.");
  }
  return parsed as Record<string, unknown>;
}

const textList = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

const TRENDS = ["improving", "stable", "worsening", "mixed"] as const;

/** What to store for a child. The overall score is the average of the scores given. */
export function childSnapshotFrom(answer: Record<string, unknown>) {
  const scores = given(answer, CHILD_SCORES);
  const real = Object.values(scores).filter((s): s is number => s !== null);
  if (real.length === 0) throw new Error(NOTHING_TO_GO_ON);
  return {
    ...scores,
    overall_score: Math.round(real.reduce((sum, s) => sum + s, 0) / real.length),
    narrative: typeof answer.narrative === "string" ? answer.narrative : "",
    trend: TRENDS.find((t) => t === answer.trend),
    strengths: textList(answer.strengths),
    concerns: textList(answer.concerns),
    computed_by: "cara",
  } satisfies Partial<ChildExperienceSnapshot>;
}

/** What to store for the home. Its overall score is weighted, so it is Cara's own. */
export function climateSnapshotFrom(answer: Record<string, unknown>) {
  const scores = given(answer, CLIMATE_SCORES);
  const overall = scoreGiven(answer.overall_climate_score);
  if (overall === null || Object.values(scores).every((s) => s === null)) throw new Error(NOTHING_TO_GO_ON);
  return {
    ...scores,
    overall_climate_score: overall,
    narrative: typeof answer.narrative === "string" ? answer.narrative : "",
    hotspot_times: textList(answer.hotspot_times),
    risk_flags: textList(answer.risk_flags),
    computed_by: "cara",
  } satisfies Partial<HomeClimateSnapshot>;
}

export async function askCaraForScores(
  mode: "compute_experience_snapshot" | "compute_home_climate",
  records: string,
  prompt: string,
): Promise<Record<string, unknown>> {
  const res = await fetch("/api/v1/cara", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ mode, stream: false, source_content: records, prompt }),
  });
  const reply = await res.json().catch(() => null);
  if (!res.ok) throw new Error((reply as { error?: string } | null)?.error ?? `Cara returned ${res.status}`);
  return readAnswer(reply);
}
