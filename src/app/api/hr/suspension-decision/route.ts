// ══════════════════════════════════════════════════════════════════════════════
// API: /api/hr/suspension-decision
//
// POST /api/hr/suspension-decision  — think a suspension decision through
//
// Nothing is stored. The suspension letter itself goes through /api/hr/letters
// and the HR Process Guardian.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { hrActor, requireEmployee } from "@/lib/hr/request";
import { analyseSuspensionDecision, type SuspensionDecisionInput, type SuspensionRiskFactor } from "@/lib/hr/suspensionDecision";
import { readJsonBody } from "@/lib/http/read-json";
import { InputError } from "@/lib/http/input-error";
import { readChoice, textOf } from "@/lib/recording/read-input";
import { staffName } from "@/lib/staffing/staff-name";
import { tenantHomeId } from "@/lib/supabase/tenant";

const DECISIONS = ["do_not_suspend", "alternative_arrangement", "suspend"] as const;
const RATINGS = ["low", "medium", "high", "very_high"] as const;
const RISKS: SuspensionRiskFactor[] = [
  "risk_to_children", "risk_to_witnesses", "risk_to_evidence", "risk_to_staff_member", "risk_of_repeat_incident",
];

/** Every risk has to be rated by somebody. One left out never counts as low. */
function readRisks(sent: Partial<SuspensionDecisionInput["riskFactors"]> = {}): SuspensionDecisionInput["riskFactors"] {
  return Object.fromEntries(RISKS.map((risk) => [risk, {
    rating: readChoice(sent[risk]?.rating, RATINGS, `rating for "${risk.replace(/_/g, " ")}"`),
    rationale: textOf(sent[risk]?.rationale),
  }])) as SuspensionDecisionInput["riskFactors"];
}

export async function POST(req: NextRequest) {
  // Suspension is significant, so it takes somebody who can work on HR cases.
  const actor = await hrActor(req, "case.update");
  if (actor instanceof NextResponse) return actor;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const sent = parsed.data as Partial<SuspensionDecisionInput>;

  try {
    const staffId = await requireEmployee(sent.staffId, actor);
    const input: SuspensionDecisionInput = {
      homeId: tenantHomeId(),
      staffId,
      staffName: await staffName(staffId),
      concernSummary: textOf(sent.concernSummary),
      riskFactors: readRisks(sent.riskFactors),
      alternativesConsidered: Array.isArray(sent.alternativesConsidered) ? sent.alternativesConsidered : [],
      alternativeRejectionRationale: textOf(sent.alternativeRejectionRationale),
      hrAdviceSought: !!sent.hrAdviceSought,
      hrAdviceSummary: sent.hrAdviceSummary,
      riAdviceSought: !!sent.riAdviceSought,
      riAdviceSummary: sent.riAdviceSummary,
      ladoAdviceSought: !!sent.ladoAdviceSought,
      ladoAdviceSummary: sent.ladoAdviceSummary,
      ladoAdviceDate: sent.ladoAdviceDate,
      policeOrSocialWorkerInvolved: !!sent.policeOrSocialWorkerInvolved,
      policeOrSocialWorkerNotes: sent.policeOrSocialWorkerNotes,
      welfareSinglePointOfContact: textOf(sent.welfareSinglePointOfContact),
      welfareSupportOffered: Array.isArray(sent.welfareSupportOffered) ? sent.welfareSupportOffered : [],
      welfareReviewIntervalDays: typeof sent.welfareReviewIntervalDays === "number" ? sent.welfareReviewIntervalDays : 14,
      firstReviewDate: textOf(sent.firstReviewDate),
      proposedDecision: readChoice(sent.proposedDecision, DECISIONS, "decision you are proposing"),
      alternativeArrangementDescription: sent.alternativeArrangementDescription,
      effectiveFromDate: sent.effectiveFromDate,
      decisionMakerUserId: actor.userId,
      decisionMakerRole: actor.role,
      caseId: sent.caseId,
    };
    return NextResponse.json({ data: { analysis: analyseSuspensionDecision(input) } });
  } catch (err) {
    if (err instanceof InputError) return NextResponse.json({ error: err.message }, { status: 400 });
    console.error("[hr] suspension decision", err);
    return NextResponse.json({ error: "Cara couldn't work through this decision. Please try again." }, { status: 500 });
  }
}
