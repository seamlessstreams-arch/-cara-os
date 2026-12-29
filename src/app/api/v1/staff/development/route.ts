import { NextRequest, NextResponse } from "next/server";
import { dal } from "@/lib/db/dal";
import { intelligenceDal } from "@/lib/intelligence/saved";
import { below, meanOf, rateOf } from "@/lib/metrics/rate";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { todayStr } from "@/lib/utils";

export async function GET(_req: NextRequest) {
  const today = todayStr();

  const activeStaff = (await dal.staff.findActive()).filter(
    (s) => s.role !== "responsible_individual"
  );

  const allSupervisions = await dal.supervisions.findAll();
  const allTrainingNeeds = await intelligenceDal.trainingNeeds.findAll(isSupabaseEnabled() ? tenantHomeId() : "home_oak");
  const allTrainingRecords = await dal.training.findAll();

  const profiles = activeStaff.map((s) => {
    // Training needs
    const staffNeeds = allTrainingNeeds.filter((n) => {
      if ((n as { staff_id?: string }).staff_id === s.id) return true;
      if (n.affected_staff?.includes(s.id)) return true;
      if (n.affected_roles?.includes(s.role)) return true;
      return false;
    });
    const openNeeds = staffNeeds.filter(
      (n) => n.status !== "completed" && n.status !== "no_action"
    );
    const urgentNeeds = openNeeds.filter((n) => n.priority === "urgent");
    const completedNeeds = staffNeeds.filter((n) => n.status === "completed");

    // Supervisions
    const staffSupervisions = allSupervisions
      .filter((sv) => sv.staff_id === s.id)
      .sort((a, b) => b.scheduled_date.localeCompare(a.scheduled_date));
    const lastSupervision = staffSupervisions.find(
      (sv) => sv.status === "completed"
    );
    const nextSupervision = staffSupervisions.find(
      (sv) => sv.status === "scheduled"
    );
    const overdueSupervision =
      s.next_supervision_due && s.next_supervision_due < today && !nextSupervision;

    // Training records
    const staffRecords = allTrainingRecords.filter(
      (r) => r.staff_id === s.id
    );
    const mandatoryRecords = staffRecords.filter((r) => r.is_mandatory);
    const currentMandatory = mandatoryRecords.filter(
      (r) => r.status === "compliant" && (!r.expiry_date || r.expiry_date >= today)
    );
    // No mandatory training on file means nothing has been evidenced for this
    // person — not that they are fully compliant.
    const trainingCompliancePct = rateOf(currentMandatory, mandatoryRecords);

    // Appraisal status
    const appraisalDue = s.next_appraisal_due;
    const appraisalOverdue = appraisalDue && appraisalDue < today;

    // Overall development status
    let status: "on_track" | "attention" | "at_risk";
    if (urgentNeeds.length > 0 || overdueSupervision || appraisalOverdue) {
      status = "at_risk";
    } else if (openNeeds.length > 0 || below(trainingCompliancePct, 80)) {
      status = "attention";
    } else {
      status = "on_track";
    }

    return {
      staff_id: s.id,
      full_name: s.full_name,
      job_title: s.job_title,
      role: s.role,
      start_date: s.start_date,
      probation_end_date: s.probation_end_date ?? null,
      open_training_needs: openNeeds.length,
      urgent_training_needs: urgentNeeds.length,
      completed_training_needs: completedNeeds.length,
      training_compliance_pct: trainingCompliancePct,
      last_supervision_date: lastSupervision?.actual_date ?? null,
      next_supervision_date: nextSupervision?.scheduled_date ?? s.next_supervision_due ?? null,
      supervision_overdue: overdueSupervision ?? false,
      next_appraisal_due: appraisalDue ?? null,
      appraisal_overdue: !!appraisalOverdue,
      wellbeing_score: lastSupervision?.wellbeing_score ?? null,
      status,
      top_training_needs: openNeeds.slice(0, 2).map((n) => ({
        id: n.id,
        title: n.title,
        priority: n.priority,
        need_type: n.need_type,
        deadline: n.deadline ?? null,
      })),
    };
  });

  const summary = {
    total_staff: profiles.length,
    on_track: profiles.filter((p) => p.status === "on_track").length,
    needs_attention: profiles.filter((p) => p.status === "attention").length,
    at_risk: profiles.filter((p) => p.status === "at_risk").length,
    supervision_overdue: profiles.filter((p) => p.supervision_overdue).length,
    appraisal_overdue: profiles.filter((p) => p.appraisal_overdue).length,
    avg_training_compliance: meanOf(profiles.map((p) => p.training_compliance_pct)),
  };

  return NextResponse.json({ data: profiles, summary });
}
