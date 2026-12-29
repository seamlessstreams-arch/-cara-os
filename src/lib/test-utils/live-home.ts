// A small home for tests that run as a live tenant against strict-supabase.ts:
// one manager, one care worker and one child, none of them anybody real.
//
//   vi.hoisted(() => { process.env.NEXT_PUBLIC_CARA_MODE = "live"; process.env.SUPABASE_HOME_ID = "…"; });
//
// has to run before the app is imported (the in-memory store decides whether to
// fill itself as it loads), so it stays in each test file.

import { storage } from "./strict-supabase";
import { seedDay } from "@/lib/seed-date";

export const HOME = "11111111-1111-4111-8111-111111111111";
export const MANAGER = "22222222-2222-4222-8222-222222222222";
export const CARER = "33333333-3333-4333-8333-333333333333";
export const CHILD = "44444444-4444-4444-8444-444444444444";

/** Who is signed in. The session is the only thing that says so. */
export const signedIn = { current: null as null | { userId: string; role: string; homeId: string } };
export const signIn = (userId: string) => {
  signedIn.current = { userId, role: userId === MANAGER ? "registered_manager" : "residential_care_worker", homeId: HOME };
};

export function openHome() {
  storage.clear();
  const staff = (id: string, first_name: string, last_name: string, role: string) => ({
    id, home_id: HOME, first_name, last_name, role, job_title: "n/a", start_date: seedDay(-360),
  });
  storage.add("staff_members", staff(MANAGER, "Test", "Manager", "registered_manager"), staff(CARER, "Test", "Carer", "residential_care_worker"));
  storage.add("young_people", {
    id: CHILD, home_id: HOME, first_name: "Test", last_name: "Child", date_of_birth: seedDay(-14 * 365),
    placement_start: seedDay(-360), local_authority: "n/a", legal_status: "n/a",
  });
  signIn(CARER);
}

type Handler = (req: never, ctx: never) => Promise<Response>;

export async function send(handler: Handler, method: string, path: string, body?: object, params: Record<string, unknown> = {}) {
  const url = `http://localhost${path}`;
  const { NextRequest } = await import("next/server");
  const req = new NextRequest(url, {
    method,
    // The header a page could forge. On a live home nothing may believe it.
    headers: { "content-type": "application/json", "x-user-id": "staff_darren" },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  const res = await handler(req as never, { params: Promise.resolve(params) } as never);
  return { status: res.status, body: await res.json() };
}
