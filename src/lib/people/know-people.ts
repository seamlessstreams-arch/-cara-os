// ══════════════════════════════════════════════════════════════════════════════
// CARA — NAMES ON THE SERVER (server only)
//
// getYPName and getStaffName answer from the people cache and then from the demo's
// list. The browser fills the cache; nothing did on the server, so on a live home
// every child a route named came back as "Unknown". Await this before using them.
// ══════════════════════════════════════════════════════════════════════════════

import { dal } from "@/lib/db/dal";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { setChildCache, setStaffCache } from "./people-cache";

export async function knowPeople(): Promise<void> {
  if (!isSupabaseEnabled()) return;
  // "all": people who have left are still named on what they wrote.
  const [children, staff] = await Promise.all([dal.youngPeople.findAll(), dal.staff.findAll({ status: "all" })]);
  setChildCache(children);
  setStaffCache(staff);
}
