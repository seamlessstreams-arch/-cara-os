// ══════════════════════════════════════════════════════════════════════════════
// CARA — WHO DID WHAT TO A CANDIDATE'S FILE
//
// The history shown on the candidate's Audit tab and the recruitment audit page.
// The records themselves are saved through `dal`.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db/dal";
import { logRecordingFailure } from "@/lib/supabase/recording";
import type { RecruitmentAuditEntry } from "@/types/recruitment";

/** Add to the history. The change it describes is already stored by now, so if
 *  this can't be, that is logged and the person is still told their change saved. */
export async function createRecruitmentAuditRecord(entry: Partial<RecruitmentAuditEntry>): Promise<void> {
  try {
    await dal.recruitmentAudit.create(entry);
  } catch (err) {
    logRecordingFailure(`recruitment history (${entry.event_type})`, err);
  }
}
