import { isSupabaseEnabled } from "./server";

/** The tenant this deployment serves.
 *
 *  It is one fact about the deployment, so it gets one home. (The dal still
 *  declares a private copy: moving it is a no-behaviour change that belongs in its
 *  own commit.)
 *
 *  The fallback is a dev placeholder, not a real home. On the live tenant
 *  SUPABASE_HOME_ID is set and the fallback never fires — verified against
 *  production: every row in notifications, calendar_events, young_people and
 *  incidents carries the real home id, and none carries the placeholder.
 */
export function tenantHomeId(): string {
  return process.env.SUPABASE_HOME_ID ?? "a0000000-0000-0000-0000-000000000001";
}

/** The home a request is about. With a database behind it Cara serves one home, so
 *  what the screen asked for only counts in the demo: some still name the demo's. */
export function homeFor(asked: unknown): string {
  return isSupabaseEnabled() || typeof asked !== "string" || !asked ? tenantHomeId() : asked;
}
