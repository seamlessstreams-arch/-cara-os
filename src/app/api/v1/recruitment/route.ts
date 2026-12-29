import { NextRequest, NextResponse } from "next/server";
import { requirePermissionAsync } from "@/lib/auth-guard";
import { meanOf } from "@/lib/metrics/rate";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { loading, saving } from "@/lib/http/storage-error";
import { PERMISSIONS } from "@/lib/permissions";
import { readChoice, requireText, textOf } from "@/lib/recording/read-input";
import { candidateRules, candidateView } from "@/lib/recruitment/candidate-view";
import { CHECK_TYPE_LABELS, DEFAULT_REQUIRED_CHECKS, newCheck } from "@/lib/recruitment-rules";
import { loadCandidateFiles } from "@/lib/safer-recruitment/command-data";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { createRecruitmentAuditRecord } from "@/lib/supabase/recruitment-persist";
import { CANDIDATE_SOURCES, type CandidateCheck } from "@/types/recruitment";
import { londonDayDiff } from "@/lib/utils";

const FINISHED = new Set(["appointed", "unsuccessful", "withdrawn"]);

// GET /api/v1/recruitment → { candidates, vacancies, alerts, stats }, with no
// `data` around them: that is how all eleven screens that ask for it read it.
// Each candidate comes with their whole file, for the checks, references, DBS,
// right to work, interviews, offers and audit pages.
export const GET = loading("Recruitment", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.VIEW_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;

  const [files, vacancies] = await Promise.all([loadCandidateFiles(), dal.vacancies.findAll()]);
  const candidates = files.map(candidateView);
  const appointed = candidates.filter((c) => c.stage === "appointed");

  return NextResponse.json({
    candidates,
    vacancies: vacancies.map((v) => ({
      id: v.id, home_id: v.home_id, role_title: v.title, employment_type: v.employment_type,
      salary_min: v.salary_min, salary_max: v.salary_max, hours_per_week: v.hours,
      status: v.status === "open" ? "active" : v.status === "filled" ? "filled" : "closed",
      posted_date: v.created_at, created_at: v.created_at,
      applications_count: files.filter((f) => f.profile.vacancy_id === v.id).length,
      days_open: Math.max(0, -londonDayDiff(v.created_at)),
    })),
    alerts: files.flatMap((file) => {
      const { blockers, warnings } = candidateRules(file);
      const about = { candidate_id: file.profile.id, candidate_name: `${file.profile.first_name} ${file.profile.last_name}`, check_type: null };
      return [
        ...blockers.map((b) => ({ ...about, issue: b.message, severity: "critical" as const })),
        ...warnings.map((w) => ({ ...about, issue: w.message, severity: "warning" as const })),
      ];
    }),
    stats: {
      total_active: candidates.filter((c) => !FINISHED.has(c.stage)).length,
      blocked: candidates.filter((c) => c.blocker_summary.length > 0).length,
      exceptional_starts: candidates.filter((c) => c.offer?.exceptional_start).length,
      avg_days_to_appoint: meanOf(appointed.map((c) => c.days_total)),
    },
  });
});

// POST /api/v1/recruitment → a new candidate, with the standard checks to carry out.
export const POST = saving("This candidate", async (req: NextRequest) => {
  const auth = await requirePermissionAsync(req, PERMISSIONS.MANAGE_RECRUITMENT);
  if (auth instanceof NextResponse) return auth;
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const body = parsed.data;

  const vacancy = textOf(body.vacancy_id) ? await dal.vacancies.findById(textOf(body.vacancy_id)) : null;
  const profile = await dal.candidateProfiles.create({
    first_name: requireText(body.first_name, "A first name"),
    last_name: requireText(body.last_name, "A last name"),
    preferred_name: null,
    email: textOf(body.email),
    phone: textOf(body.phone) || null,
    dob: null,
    current_address: null,
    source: textOf(body.source) ? readChoice(body.source, CANDIDATE_SOURCES, "source") : null,
    vacancy_id: vacancy?.id ?? null,
    role_applied: textOf(body.role_applied) || null,
    current_stage: "enquiry",
    compliance_status: "not_started",
    risk_level: "low",
    shortlisted: false,
    appointed: false,
    assigned_manager_id: null,
    cv_url: null,
    application_form_url: null,
    cover_letter_url: null,
    adjustments_requested: false,
    adjustments_notes: null,
    notes: null,
    created_by: auth.userId,
  });

  // The candidate is stored now. A check that couldn't be is named, and is made
  // the first time somebody records it.
  const checks: CandidateCheck[] = [];
  const not_updated: string[] = [];
  await Promise.all(DEFAULT_REQUIRED_CHECKS.map(async (check_type) => {
    try {
      checks.push(await dal.candidateChecks.create(newCheck(profile.id, check_type)));
    } catch (err) {
      logRecordingFailure(`${check_type} check for a new candidate`, err);
      not_updated.push(`The ${CHECK_TYPE_LABELS[check_type]} check isn't on their list yet.`);
    }
  }));
  await createRecruitmentAuditRecord({
    candidate_id: profile.id, vacancy_id: profile.vacancy_id, actor_id: auth.userId, event_type: "candidate_added",
    entity_type: "candidate_profile", entity_id: profile.id, before_state: null, after_state: null,
    notes: `${profile.first_name} ${profile.last_name} added`,
  });

  const data = candidateView({ profile, vacancy, checks, references: [], employment_history: [], gaps: [], interviews: [], offer: null, audit: [] });
  return NextResponse.json({ data, not_updated }, { status: 201 });
});
