// ══════════════════════════════════════════════════════════════════════════════
// CARA — A CANDIDATE'S WHOLE FILE  (server-side)
//
// Every recruitment screen, the command centre and the reminder sync read
// candidates through here, so they can't disagree about what is on file.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db/dal";
import type { CommandCandidateInput } from "@/lib/engines/safer-recruitment-command-engine";
import type { RecruitmentAuditEntry } from "@/types/recruitment";

export interface CandidateFile extends CommandCandidateInput {
  audit: RecruitmentAuditEntry[];
}

/** Throws when any part can't be read: a missing part would look like a missing check. */
export async function loadCandidateFiles(): Promise<CandidateFile[]> {
  const [profiles, vacancies, checks, references, history, gaps, interviews, offers, audit] = await Promise.all([
    dal.candidateProfiles.findAll(), dal.vacancies.findAll(), dal.candidateChecks.findAll(), dal.candidateReferences.findAll(),
    dal.employmentHistory.findAll(), dal.gapExplanations.findAll(), dal.candidateInterviews.findAll(),
    dal.conditionalOffers.findAll(), dal.recruitmentAudit.findAll(),
  ]);
  return profiles.map((profile) => {
    const theirs = <T extends { candidate_id: string | null }>(records: T[]) => records.filter((r) => r.candidate_id === profile.id);
    return {
      profile,
      vacancy: vacancies.find((v) => v.id === profile.vacancy_id) ?? null,
      checks: theirs(checks),
      references: theirs(references),
      employment_history: theirs(history),
      gaps: theirs(gaps),
      interviews: theirs(interviews),
      offer: theirs(offers)[0] ?? null,
      audit: theirs(audit),
    };
  });
}

export async function loadCandidateFile(id: string): Promise<CandidateFile | null> {
  return (await loadCandidateFiles()).find((file) => file.profile.id === id) ?? null;
}
