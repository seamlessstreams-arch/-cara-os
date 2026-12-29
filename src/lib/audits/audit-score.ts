/** What an audit scored, as a percentage. Null until somebody has finished it and
 *  given it a score: a scheduled audit holds 0, and 0% would read as "done and failed". */
export function auditPercent(audit: {
  status?: string | null;
  score?: number | null;
  max_score?: number | null;
}): number | null {
  if (audit.status !== "completed" || !audit.max_score) return null;
  return Math.round(((audit.score ?? 0) / audit.max_score) * 100);
}
