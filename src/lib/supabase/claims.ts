// Who is signed in, from the session in their cookie.
//
// The check can need the network, and the library gives up on the first dropped
// connection. That read as "nobody is signed in", so a save was turned away as
// "Unauthorized". A check that never got an answer is made once more. A refusal
// is an answer, and stands.

import { isAuthRetryableFetchError, type SupabaseClient } from "@supabase/supabase-js";

type Client = { auth: Pick<SupabaseClient["auth"], "getClaims"> };

export async function readClaims(client: Client) {
  const first = await client.auth.getClaims();
  const { data } = isAuthRetryableFetchError(first.error) ? await client.auth.getClaims() : first;
  return data?.claims ?? null;
}
