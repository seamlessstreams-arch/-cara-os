import { describe, it, expect, vi } from "vitest";
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { cameFromLink, emailedCode, saveNewPassword } from "@/lib/auth/password-link";

type Auth = Parameters<typeof saveNewPassword>[0];

/** Stands in for Supabase and keeps the order the calls were made in. */
function signInService(answers: { verify?: Error; update?: Error } = {}) {
  const calls: string[] = [];
  const auth = {
    verifyOtp: vi.fn(async (sent: unknown) => {
      calls.push(`verify ${JSON.stringify(sent)}`);
      return { data: {}, error: answers.verify ?? null };
    }),
    updateUser: vi.fn(async (sent: unknown) => {
      calls.push(`update ${JSON.stringify(sent)}`);
      return { data: {}, error: answers.update ?? null };
    }),
  };
  return { auth: auth as unknown as Auth, calls };
}

const expired = new AuthApiError("Email link is invalid or has expired", 403, "otp_expired");
const samePassword = new AuthApiError("New password should be different from the old password.", 422, "same_password");
const offline = new AuthRetryableFetchError("Load failed", 0);

describe("the emailed code", () => {
  it("is read from a password link and nothing else", () => {
    expect(emailedCode(new URLSearchParams("token_hash=abc&type=recovery"))).toBe("abc");
    expect(emailedCode(new URLSearchParams("token_hash=abc&type=invite"))).toBeNull();
    expect(emailedCode(new URLSearchParams("token_hash=abc"))).toBeNull();
    expect(emailedCode(new URLSearchParams("type=recovery"))).toBeNull();
    expect(emailedCode(new URLSearchParams(""))).toBeNull();
  });
});

describe("telling a link from a signed-in visit", () => {
  it.each([
    ["back from Supabase with a code", { search: "?code=abc", hash: "" }],
    ["back from Supabase with a session", { search: "", hash: "#access_token=a&refresh_token=b&type=recovery" }],
    ["a used-up link", { search: "", hash: "#error=access_denied&error_code=otp_expired&error_description=x" }],
    ["a used-up link, details in the query", { search: "?error=access_denied&error_code=otp_expired", hash: "" }],
    ["an emailed link that has lost its type", { search: "?token_hash=abc", hash: "" }],
  ])("%s counts as a link", (_what, url) => {
    expect(cameFromLink(url)).toBe(true);
  });

  it("a plain visit, such as from Settings, does not", () => {
    expect(cameFromLink({ search: "", hash: "" })).toBe(false);
    expect(cameFromLink({ search: "?from=settings", hash: "#main" })).toBe(false);
  });
});

describe("saving a new password", () => {
  it("spends the emailed code first, then sets the password", async () => {
    const { auth, calls } = signInService();
    expect(await saveNewPassword(auth, "a-long-enough-one", "abc")).toEqual({ status: "saved" });
    expect(calls).toEqual([
      'verify {"token_hash":"abc","type":"recovery"}',
      'update {"password":"a-long-enough-one"}',
    ]);
  });

  // The person signed in on a shared computer may not be the person the link
  // was for, so a code that fails must never reach the password.
  it.each([
    ["used or expired", expired, { status: "expired" }],
    ["refused for another reason", new AuthApiError("User is banned", 403, "user_banned"), { status: "failed", message: "User is banned", codeSpent: false }],
    ["not answered", offline, { status: "failed", message: "Couldn't reach the sign-in service — check your connection and try again.", codeSpent: false }],
  ])("leaves every password alone when the code is %s", async (_what, verify, outcome) => {
    const { auth, calls } = signInService({ verify });
    expect(await saveNewPassword(auth, "a-long-enough-one", "abc")).toEqual(outcome);
    expect(calls).toHaveLength(1);
    expect(auth.updateUser).not.toHaveBeenCalled();
  });

  it("says the code is spent when only the password was refused, so a second try can skip it", async () => {
    const { auth } = signInService({ update: samePassword });
    expect(await saveNewPassword(auth, "the-same-old-one", "abc")).toEqual({
      status: "failed", message: samePassword.message, codeSpent: true,
    });
  });

  it("changes a signed-in person's own password without a code", async () => {
    const { auth, calls } = signInService();
    expect(await saveNewPassword(auth, "a-long-enough-one", null)).toEqual({ status: "saved" });
    expect(calls).toEqual(['update {"password":"a-long-enough-one"}']);
  });
});
