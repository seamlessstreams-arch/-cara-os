// ══════════════════════════════════════════════════════════════════════════════
// CARA — PASSWORD LINKS
//
// The rules behind /auth/reset-password, kept out of the component so they can
// be tested: whose password is about to change, and when a link is used up.
//
// The emailed link carries a one-time code straight to our own page:
//
//   {{ .SiteURL }}/auth/reset-password?token_hash={{ .TokenHash }}&type=recovery
//
// That line lives in the "Reset password" email of EVERY home's Supabase project
// (Authentication → Emails), so a new home needs it too. Opening the link spends
// nothing; the code is spent when the person presses Save. That matters twice:
//   • mail scanners open links before people do, and must not use up the one
//     chance somebody locked out has;
//   • the link works on whichever device they read their email on, not only in
//     the browser that asked for it.
//
// A project still on Supabase's standard email sends people through Supabase
// first and back here with ?code=, #access_token= or #error= instead. Those
// links still work, in the browser that asked for them.
// ══════════════════════════════════════════════════════════════════════════════

import { isAuthRetryableFetchError, type AuthError, type SupabaseClient } from "@supabase/supabase-js";

/** The emailed link's one-time code, or null when the page wasn't opened from it. */
export function emailedCode(params: { get(name: string): string | null }): string | null {
  return params.get("type") === "recovery" ? params.get("token_hash") : null;
}

const LEFT_BY_A_LINK = ["token_hash", "code", "access_token", "error", "error_code", "error_description"];

/**
 * Did this visit start from a link, working or not?
 *
 * If it did, only a session that link created counts. Homes share computers, so
 * whoever is already signed in here may well be somebody else.
 */
export function cameFromLink(url: { search: string; hash: string }): boolean {
  const query = new URLSearchParams(url.search);
  const fragment = new URLSearchParams(url.hash.replace(/^#/, ""));
  return LEFT_BY_A_LINK.some((key) => query.has(key) || fragment.has(key));
}

export type SaveResult =
  | { status: "saved" }
  | { status: "expired" }
  | { status: "failed"; message: string; codeSpent: boolean };

/** supabase-js hands errors back rather than throwing them, a lost connection included. */
function explain(error: AuthError): string {
  return isAuthRetryableFetchError(error)
    ? "Couldn't reach the sign-in service — check your connection and try again."
    : error.message;
}

/**
 * Save a new password, spending the emailed code first when there is one.
 *
 * The order is the safeguard: the password is only touched once the code has
 * signed in the person it was sent to. A code that fails stops everything.
 */
export async function saveNewPassword(
  auth: Pick<SupabaseClient["auth"], "verifyOtp" | "updateUser">,
  password: string,
  code: string | null,
): Promise<SaveResult> {
  if (code) {
    const { error } = await auth.verifyOtp({ token_hash: code, type: "recovery" });
    if (error?.code === "otp_expired") return { status: "expired" };
    if (error) return { status: "failed", message: explain(error), codeSpent: false };
  }

  const { error } = await auth.updateUser({ password });
  if (error) return { status: "failed", message: explain(error), codeSpent: code !== null };
  return { status: "saved" };
}
