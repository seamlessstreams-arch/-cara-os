import { describe, expect, it, vi } from "vitest";
import { AuthApiError, AuthRetryableFetchError } from "@supabase/supabase-js";
import { readClaims } from "../claims";

const signedIn = { data: { claims: { sub: "u1" } }, error: null };
const dropped = { data: null, error: new AuthRetryableFetchError("fetch failed", 0) };
const refused = { data: null, error: new AuthApiError("invalid JWT", 401, "bad_jwt") };
const client = (...answers: object[]) => {
  const getClaims = vi.fn();
  for (const answer of answers) getClaims.mockResolvedValueOnce(answer);
  return { getClaims, auth: { getClaims } as never };
};

describe("readClaims", () => {
  it("asks once more when the connection dropped", async () => {
    const c = client(dropped, signedIn);
    expect(await readClaims(c)).toEqual({ sub: "u1" });
    expect(c.getClaims).toHaveBeenCalledTimes(2);
  });

  it("lets nobody in when it still can't check", async () => {
    const c = client(dropped, dropped, signedIn);
    expect(await readClaims(c)).toBeNull();
    expect(c.getClaims).toHaveBeenCalledTimes(2);
  });

  it.each([["a refusal", refused], ["no session", { data: null, error: null }]])("takes %s as the answer", async (_what, answer) => {
    const c = client(answer, signedIn);
    expect(await readClaims(c)).toBeNull();
    expect(c.getClaims).toHaveBeenCalledTimes(1);
  });
});
