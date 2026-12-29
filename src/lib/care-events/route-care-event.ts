// ══════════════════════════════════════════════════════════════════════════════
// CARA — ROUTE A CARE EVENT (server only)
//
// The one place that decides which router runs: the database-backed one on a
// live home, the in-memory one in the demo. Everything that submits or retries
// a care event comes through here.
// ══════════════════════════════════════════════════════════════════════════════

import { isSupabaseEnabled } from "@/lib/supabase/server";
import type { CareEvent } from "@/types/care-events";
import { processCareEvent, retryFailedRoutes, type ProcessResult } from "./processor";

export async function routeCareEvent(event: CareEvent, actorId: string): Promise<ProcessResult> {
  if (!isSupabaseEnabled()) return processCareEvent(event);
  const { routeCareEventLive } = await import("./live-router");
  return routeCareEventLive(event, actorId);
}

export async function retryCareEventRouting(event: CareEvent, actorId: string): Promise<ProcessResult> {
  if (!isSupabaseEnabled()) return retryFailedRoutes(event.id);
  const { retryCareEventLive } = await import("./live-router");
  return retryCareEventLive(event, actorId);
}
