// ══════════════════════════════════════════════════════════════════════════════
// API: /api/cara/safeguarding — Safeguarding Intelligence
//
// Analyses safeguarding: missing episodes, restraint, bullying, exploitation.
// Pure deterministic — no AI. Returns structured assessment.
// CHR 2015 Reg 12 alignment (Protection of children).
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { analyseSafeguarding } from "@/lib/cara/safeguarding-intelligence";
import { createServerClient, isSupabaseEnabled } from "@/lib/supabase/server";
import type {
  SafeguardingInput,
  MissingEpisode,
  RestraintIncident,
  BullyingIncident,
  SafeguardingReferral,
  RiskLevel,
} from "@/lib/cara/safeguarding-intelligence";

import { seedDay } from "@/lib/seed-date";
import type { SB } from "@/lib/supabase/loose-client";

export async function GET(req: NextRequest) {
  try {
    const url = new URL(req.url);
    const childId = url.searchParams.get("childId");

    if (!childId) {
      return NextResponse.json(
        { error: "childId query parameter is required" },
        { status: 400 },
      );
    }

    const sb = createServerClient();
    let input: SafeguardingInput;

    if (sb && isSupabaseEnabled()) {
      input = await fetchData(sb, childId);
    } else {
      input = buildDemoData(childId);
    }

    const assessment = analyseSafeguarding(input);

    return NextResponse.json({ success: true, data: assessment });
  } catch (err) {
    console.error("[cara/safeguarding] Error:", err);
    return NextResponse.json(
      { error: "Safeguarding intelligence failed" },
      { status: 500 },
    );
  }
}

// ── Supabase Fetch ──────────────────────────────────────────────────────────

async function fetchData(sb: NonNullable<ReturnType<typeof createServerClient>>, childId: string): Promise<SafeguardingInput> {
  const { data: child } = await sb.from("young_people")
    .select("id, first_name, last_name, date_of_birth")
    .eq("id", childId)
    .single();

  const childName = child ? `${child.first_name} ${child.last_name}` : "Unknown";
  const age = child?.date_of_birth
    ? Math.floor((Date.now() - new Date(child.date_of_birth).getTime()) / 31557600000)
    : 15;

  // Missing episodes (last 6 months)
  const cutoff6m = new Date(Date.now() - 180 * 86400000).toISOString().slice(0, 10);
  const { data: rawMissing } = await sb.from("missing_episodes")
    .select("*")
    .eq("child_id", childId)
    .gte("date_missing", cutoff6m)
    .order("date_missing", { ascending: true });

  const missingEpisodes: MissingEpisode[] = (rawMissing ?? []).map((m: any) => ({
    date: m.date_missing,
    durationHours: m.duration_hours ?? 4,
    severity: m.severity ?? "missing",
    returnInterviewCompleted: m.return_interview_completed ?? false,
    returnInterviewWithin72Hours: m.return_interview_within_72h ?? false,
    policeInvolved: m.police_involved ?? false,
    triggerIdentified: m.trigger_identified ?? false,
  }));

  // Restraint incidents (last 6 months)
  const { data: rawRestraint } = await (sb.from("restraint_incidents") as SB)
    .select("*")
    .eq("child_id", childId)
    .gte("date", cutoff6m)
    .order("date", { ascending: true });

  const restraintIncidents: RestraintIncident[] = (rawRestraint ?? []).map((r: any) => ({
    date: r.date,
    type: r.type ?? "physical",
    durationMinutes: r.duration_minutes ?? null,
    debrief: r.debrief ?? false,
    injuryToChild: r.injury_to_child ?? false,
    injuryToStaff: r.injury_to_staff ?? false,
    ofstedNotified: r.ofsted_notified ?? false,
  }));

  // Bullying incidents (last 6 months)
  const { data: rawBullying } = await (sb.from("bullying_incidents") as SB)
    .select("*")
    .eq("child_id", childId)
    .gte("date", cutoff6m)
    .order("date", { ascending: true });

  const bullyingIncidents: BullyingIncident[] = (rawBullying ?? []).map((b: any) => ({
    date: b.date,
    role: b.role ?? "victim",
    type: b.type ?? "verbal",
    actionTaken: b.action_taken ?? null,
    resolved: b.resolved ?? false,
  }));

  // Safeguarding referrals (last 12 months)
  const cutoff12m = new Date(Date.now() - 365 * 86400000).toISOString().slice(0, 10);
  const { data: rawReferrals } = await (sb.from("safeguarding_referrals") as SB)
    .select("*")
    .eq("child_id", childId)
    .gte("date", cutoff12m)
    .order("date", { ascending: true });

  const safeguardingReferrals: SafeguardingReferral[] = (rawReferrals ?? []).map((r: any) => ({
    date: r.date,
    type: r.type ?? "other",
    outcome: r.outcome ?? "unknown",
    agencyInvolved: r.agency ?? null,
  }));

  // Config
  const { data: config } = await (sb.from("safeguarding_config") as SB)
    .select("*")
    .eq("child_id", childId)
    .single();

  return {
    childId,
    childName,
    age,
    missingEpisodes,
    missingTrend: config?.missing_trend ?? "stable",
    restraintIncidents,
    restraintTrend: config?.restraint_trend ?? "stable",
    bullyingIncidents,
    safeguardingReferrals,
    cseRiskLevel: (config?.cse_risk ?? "none") as RiskLevel,
    cceRiskLevel: (config?.cce_risk ?? "none") as RiskLevel,
    radicalisationRiskLevel: (config?.radicalisation_risk ?? "none") as RiskLevel,
    onlineSafetyRiskLevel: (config?.online_risk ?? "none") as RiskLevel,
    riskAssessmentCurrent: config?.risk_assessment_current ?? null,
    riskAssessmentDate: config?.risk_assessment_date ?? undefined,
    safeguardingPlanInPlace: config?.safeguarding_plan ?? null,
    locationRiskAssessmentDone: config?.location_ra_done ?? null,
    childAwareOfRisks: config?.child_aware ?? null,
    onlineSafetyPlanInPlace: config?.online_safety_plan ?? null,
    antibullyingPolicyShared: config?.antibullying_shared ?? null,
    restraintPolicyShared: config?.restraint_policy_shared ?? null,
    independentReturnInterviews: config?.independent_ri ?? null,
    staffSafeguardingTrained: config?.staff_trained ?? null,
    designatedSafeguardingLead: config?.dsl_in_place ?? null,
    localaSafeguardingContactKnown: config?.la_contact_known ?? null,
    childKnowsHowToComplain: config?.child_knows_complain ?? null,
    regularSafeguardingAudits: config?.regular_audits ?? null,
  };
}

// ── Demo Data ───────────────────────────────────────────────────────────────

function buildDemoData(childId: string): SafeguardingInput {
  const isJordan = childId.includes("jordan") || childId === "child_1";

  if (!isJordan) {
    // Sam — good safeguarding profile, no incidents
    return {
      childId,
      childName: "Sam",
      age: 14,
      missingEpisodes: [],
      missingTrend: "stable",
      restraintIncidents: [],
      restraintTrend: "stable",
      bullyingIncidents: [],
      safeguardingReferrals: [],
      cseRiskLevel: "none",
      cceRiskLevel: "none",
      radicalisationRiskLevel: "none",
      onlineSafetyRiskLevel: "none",
      riskAssessmentCurrent: true,
      riskAssessmentDate: seedDay(-90),
      safeguardingPlanInPlace: true,
      locationRiskAssessmentDone: true,
      childAwareOfRisks: true,
      onlineSafetyPlanInPlace: true,
      antibullyingPolicyShared: true,
      restraintPolicyShared: true,
      independentReturnInterviews: true,
      staffSafeguardingTrained: true,
      designatedSafeguardingLead: true,
      localaSafeguardingContactKnown: true,
      childKnowsHowToComplain: true,
      regularSafeguardingAudits: true,
    };
  }

  // Jordan — some complexity: 2 missing episodes (decreasing), 1 restraint, CSE low risk
  return {
    childId,
    childName: "Jordan",
    age: 15,
    missingEpisodes: [
      {
        date: seedDay(-118),
        durationHours: 6,
        severity: "missing",
        returnInterviewCompleted: true,
        returnInterviewWithin72Hours: true,
        policeInvolved: true,
        triggerIdentified: true,
      },
      {
        date: seedDay(-78),
        durationHours: 3,
        severity: "unauthorised_absence",
        returnInterviewCompleted: true,
        returnInterviewWithin72Hours: true,
        policeInvolved: false,
        triggerIdentified: true,
      },
    ],
    missingTrend: "decreasing",
    restraintIncidents: [
      {
        date: seedDay(-144),
        type: "physical",
        durationMinutes: 4,
        debrief: true,
        injuryToChild: false,
        injuryToStaff: false,
        ofstedNotified: true,
      },
    ],
    restraintTrend: "decreasing",
    bullyingIncidents: [
      {
        date: seedDay(-108),
        role: "victim",
        type: "verbal",
        actionTaken: true,
        resolved: true,
      },
    ],
    safeguardingReferrals: [
      {
        date: seedDay(-219),
        type: "cse",
        outcome: "no_further_action",
        agencyInvolved: "MACE Panel",
      },
    ],
    cseRiskLevel: "low",
    cceRiskLevel: "none",
    radicalisationRiskLevel: "none",
    onlineSafetyRiskLevel: "low",
    riskAssessmentCurrent: true,
    riskAssessmentDate: seedDay(-68),
    safeguardingPlanInPlace: true,
    locationRiskAssessmentDone: true,
    childAwareOfRisks: true,
    onlineSafetyPlanInPlace: true,
    antibullyingPolicyShared: true,
    restraintPolicyShared: true,
    independentReturnInterviews: true,
    staffSafeguardingTrained: true,
    designatedSafeguardingLead: true,
    localaSafeguardingContactKnown: true,
    childKnowsHowToComplain: true,
    regularSafeguardingAudits: true,
  };
}
