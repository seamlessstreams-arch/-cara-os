import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { computeRiScores } from "@/lib/ri/compute-scores";
import { below, meanOf, meets } from "@/lib/metrics/rate";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";

export async function GET(req: NextRequest) {
  const homeId = isSupabaseEnabled() ? tenantHomeId() : req.nextUrl.searchParams.get("home_id") ?? "home_oak";

  // Gather inputs from stores
  const alerts = await intelligenceDal.riAlerts.findAll(homeId);
  const reg45Items = await intelligenceDal.riReg45Evidence.findAll(homeId);
  const challenges = await intelligenceDal.riChallengeLogs.findAll(homeId);
  const incidents = await dal.incidents.findAll();
  const trainingRecords = await dal.training.findAll();
  const audits = await dal.qaAudits.findAll();
  const dailyLogs = await dal.dailyLog.findAll();
  const careForms = await dal.careForms.findAll();
  const youngPeople = await dal.youngPeople.findAll();
  // Every per-child figure in this scorecard divides by this. It was the
  // literal 3 — right only while the home happens to hold three children, and
  // silently wrong the moment one is admitted or leaves: `coverage = yps /
  // ypCount` then exceeds 1 and pushes the wellbeing score toward its cap.
  const currentChildren = youngPeople.filter((yp) => yp.status === "current").length;

  const scores = computeRiScores({
    // No trainingNeeds collection exists in the store or the dal, so there is
    // nothing to pass. Note the consequence: the score subtracts
    // `urgentN * 8 + highN * 3`, so that penalty never applies.
    trainingNeeds: [],
    trainingRecords,
    alerts,
    incidents,
    supervisionsMeta: {},
    auditsMeta: {},
    audits,
    medicationAudits: audits.filter((a) => a.category === "medication"),
    reg45Items,
    challenges,
    careForms,
    dailyLogs,
    // The engine wants `{ compliance_score }`, and no candidate compliance
    // SCORE exists anywhere — CandidateProfile carries a compliance_STATUS.
    // Deriving a number from it here would be inventing one, so this stays
    // empty and the engine returns null for that dimension, which is honest.
    activeCandidates: [],
    ypCount: currentChildren,
  });

  const overall = scores.overall_governance_score;
  const riskLevel = meets(overall, 80) ? "low"
    : meets(overall, 65) ? "medium"
    : meets(overall, 50) ? "high"
    : below(overall, 50) ? "critical"
    : "unmeasured";

  // Category averages — domains with no records are left out of the mean
  const safeguardingAvg = meanOf([
    scores.safeguarding_oversight_score, scores.incident_management_score,
    scores.missing_episodes_score, scores.child_voice_score, scores.outcome_evidence_score,
  ]);
  const workforceAvg = meanOf([
    scores.staff_supervision_score, scores.training_compliance_score,
    scores.recruitment_compliance_score,
  ]);
  const careQualityAvg = meanOf([
    scores.medication_governance_score, scores.care_planning_score,
    scores.complaint_management_score,
  ]);
  const governanceAvg = meanOf([
    scores.reg45_compliance_score, scores.oversight_quality_score,
    scores.challenge_log_score, scores.building_safety_score,
  ]);

  // Count by RAG status — unmeasured domains are counted separately, never as green
  const allScores = Object.entries(scores)
    .filter(([k]) => k !== "overall_governance_score")
    .map(([, v]) => v as number | null);
  const green = allScores.filter((s) => meets(s, 80)).length;
  const amber = allScores.filter((s) => meets(s, 65) && below(s, 80)).length;
  const red   = allScores.filter((s) => below(s, 65)).length;
  const unmeasured = allScores.filter((s) => s === null).length;

  return NextResponse.json({
    data: scores,
    meta: {
      overall,
      risk_level: riskLevel,
      categories: {
        safeguarding: safeguardingAvg,
        workforce: workforceAvg,
        care_quality: careQualityAvg,
        governance: governanceAvg,
      },
      rag: { green, amber, red, unmeasured },
    },
  });
}
