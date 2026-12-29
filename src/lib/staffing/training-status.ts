// ══════════════════════════════════════════════════════════════════════════════
// CARA — IS THIS TRAINING STILL IN DATE?
// ══════════════════════════════════════════════════════════════════════════════

import { addDays, todayStr } from "@/lib/utils";
import type { TrainingRecord } from "@/types";

/** How long before it runs out a course counts as needing renewal. */
const RENEW_WITHIN_DAYS = 90;

/** Where somebody stands on a course today. Without a completion date there is
 *  nothing to work it out from, so what was recorded stands. */
export function trainingStatus(
  { completed_date, expiry_date, status }: Pick<TrainingRecord, "completed_date" | "expiry_date" | "status">,
): TrainingRecord["status"] {
  const today = todayStr();
  if (expiry_date && expiry_date < today) return "expired";
  if (!completed_date) return status;
  return expiry_date && expiry_date <= addDays(today, RENEW_WITHIN_DAYS) ? "expiring_soon" : "compliant";
}
