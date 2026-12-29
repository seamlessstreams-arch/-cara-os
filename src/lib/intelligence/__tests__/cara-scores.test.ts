import { describe, expect, it } from "vitest";
import { buildDeterministicIntelligence } from "@/lib/cara/deterministic-intelligence";
import { CaraUnavailable, childSnapshotFrom, climateSnapshotFrom, readAnswer, scoreGiven } from "../cara-scores";

describe("a score is only what Cara gave", () => {
  it("reads a number, and nothing else", () => {
    expect(scoreGiven(72.4)).toBe(72);
    expect(scoreGiven("64")).toBe(64);
    expect(scoreGiven(0)).toBe(0);
    for (const none of [null, undefined, "", " ", "unknown", 140, -3, NaN, true, {}]) {
      expect(scoreGiven(none), String(none)).toBeNull();
    }
  });

  it("leaves an unscored area empty and averages the rest", () => {
    const stored = childSnapshotFrom({ safety_score: 80, belonging_score: 61, health_score: null, overall_score: 12, narrative: "Settled.", trend: "stable" });
    expect(stored.safety_score).toBe(80);
    expect(stored.health_score).toBeNull();
    expect(stored.education_score).toBeNull();
    expect(stored.overall_score).toBe(71);
    expect(stored.trend).toBe("stable");
  });

  it("stores nothing when nothing was scored", () => {
    expect(() => childSnapshotFrom({ overall_score: 50, narrative: "…" })).toThrow(/Nothing has been saved/);
    expect(() => climateSnapshotFrom({ overall_climate_score: 70 })).toThrow(/Nothing has been saved/);
    expect(() => climateSnapshotFrom({ safeguarding_score: 70 })).toThrow(/Nothing has been saved/);
  });

  it("keeps the home's own overall score, and leaves unscored areas empty", () => {
    const stored = climateSnapshotFrom({ safeguarding_score: 88, overall_climate_score: 81, risk_flags: ["Contact days", 4] });
    expect(stored.overall_climate_score).toBe(81);
    expect(stored.training_compliance_score).toBeNull();
    expect(stored.risk_flags).toEqual(["Contact days"]);
  });

  it("refuses the stand-in answer given when the AI service is off", () => {
    for (const mode of ["compute_experience_snapshot", "compute_home_climate"]) {
      const parsed = buildDeterministicIntelligence(mode);
      expect(() => readAnswer({ data: { parsed, model: "deterministic" } })).toThrow(CaraUnavailable);
    }
    expect(() => childSnapshotFrom(buildDeterministicIntelligence("compute_experience_snapshot") as Record<string, unknown>)).toThrow();
    expect(() => climateSnapshotFrom(buildDeterministicIntelligence("compute_home_climate") as Record<string, unknown>)).toThrow();
  });

  it("says so when the answer can't be read", () => {
    for (const reply of [null, {}, { data: { parsed: null } }, { data: { parsed: [] } }]) {
      expect(() => readAnswer(reply)).toThrow(/couldn't be read/);
    }
  });
});
