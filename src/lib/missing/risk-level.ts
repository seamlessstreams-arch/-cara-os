// ══════════════════════════════════════════════════════════════════════════════
// CARA — RISK LEVEL OF A MISSING EPISODE
//
// An episode can be recorded before anybody has judged the risk ("not_assessed").
// Two rules follow from that, and they pull in opposite directions:
//   • people reading it are told it has not been assessed;
//   • anything that counts, ranks or alerts treats it as high risk until it has
//     been — a gap in the paperwork must never make a missing child look safe.
// ══════════════════════════════════════════════════════════════════════════════

import type { MissingEpisode } from "@/types/extended";

export type AssessedMissingRisk = Exclude<MissingEpisode["risk_level"], "not_assessed">;

const ASSESSED: readonly string[] = ["low", "medium", "high", "critical"] satisfies AssessedMissingRisk[];

/** For counting, ranking and alerting. */
export function missingRiskForScoring(level: string | null | undefined): AssessedMissingRisk {
  return ASSESSED.includes(level ?? "") ? (level as AssessedMissingRisk) : "high";
}

/** For people: "High risk", or "Risk not assessed". */
export function missingRiskLabel(level: string | null | undefined): string {
  if (!ASSESSED.includes(level ?? "")) return "Risk not assessed";
  return `${level!.charAt(0).toUpperCase()}${level!.slice(1)} risk`;
}
