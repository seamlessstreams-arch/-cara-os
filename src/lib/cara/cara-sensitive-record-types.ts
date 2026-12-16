// ══════════════════════════════════════════════════════════════════════════════
// Cara STUDIO — SAFEGUARDING-SENSITIVE RECORD TYPES (single source of truth)
//
// Extracted into its own dependency-free module so BOTH the in-memory lib
// (cara-suggested-records.ts) and the live DB service (suggested-records.service.ts)
// can import it without a circular dependency — and so the safeguarding
// classification is never duplicated and cannot drift between the two paths.
//
// These record types require the stricter approve_outputs RBAC path on commit
// (for non-sensitive types, commit_to_records is sufficient). The gate is
// enforced in the API route layer, never in SQL/RLS.
// ══════════════════════════════════════════════════════════════════════════════

import type { CaraSuggestedRecordType } from "@/types/cara-studio";

export const SAFEGUARDING_SENSITIVE_RECORD_TYPES: CaraSuggestedRecordType[] = [
  "risk_update",
  "incident_summary",
  "behaviour_note",
  "exploitation_screening",
];

export function isSafeguardingSensitiveRecordType(
  recordType: CaraSuggestedRecordType,
): boolean {
  return SAFEGUARDING_SENSITIVE_RECORD_TYPES.includes(recordType);
}
