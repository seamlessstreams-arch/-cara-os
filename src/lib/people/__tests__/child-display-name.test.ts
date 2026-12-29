// ══════════════════════════════════════════════════════════════════════════════
// A CHILD IS NEVER NAMED BY THEIR DATABASE ID
//
// From the live Command Centre, on the safeguarding panel:
//   "No daily log on record for 7d3f1c52-8a4b-4c6e-9f10-2b5e6a7c8d90."
// That record holds a first and a last name. The caller was `preferred_name ?? c.id`.
//
// Oak House also held a record whose preferred_name was literally "." — which
// `??` passed through happily, because "." is neither null nor undefined.
// ══════════════════════════════════════════════════════════════════════════════

import { describe, it, expect } from "vitest";
import { childDisplayName } from "../child-display-name";

const UUID = "7d3f1c52-8a4b-4c6e-9f10-2b5e6a7c8d90";

describe("the name staff actually see", () => {
  it("uses the preferred name when there is one", () => {
    expect(childDisplayName({ preferred_name: "Mo", first_name: "MORGAN", last_name: "SAMPLE" })).toBe("Mo");
  });

  it("THE INCIDENT: falls back to first + last, never the id", () => {
    const name = childDisplayName({ preferred_name: null, first_name: "MORGAN", last_name: "SAMPLE" });
    expect(name).toBe("MORGAN SAMPLE");
    expect(name).not.toContain(UUID);
  });

  it("copes with only one of the two names", () => {
    expect(childDisplayName({ first_name: "MORGAN" })).toBe("MORGAN");
    expect(childDisplayName({ last_name: "SAMPLE" })).toBe("SAMPLE");
  });

  it("uses full_name when the parts are missing", () => {
    expect(childDisplayName({ full_name: "Morgan Sample" })).toBe("Morgan Sample");
  });
});

describe("blank and junk values are not names", () => {
  it('ignores a preferred_name of "." — a real record from a live home', () => {
    expect(childDisplayName({ preferred_name: ".", first_name: "morgan", last_name: "sample" })).toBe("morgan sample");
  });

  it("ignores empty and whitespace-only values, which ?? let through", () => {
    expect(childDisplayName({ preferred_name: "", first_name: "MORGAN" })).toBe("MORGAN");
    expect(childDisplayName({ preferred_name: "   ", first_name: "MORGAN" })).toBe("MORGAN");
  });

  it("ignores punctuation-only values at every level", () => {
    expect(childDisplayName({ preferred_name: "-", first_name: "..", last_name: "  " })).toBe("Unnamed child");
  });

  it("trims", () => {
    expect(childDisplayName({ first_name: "  MORGAN  ", last_name: " SAMPLE " })).toBe("MORGAN SAMPLE");
  });
});

describe("when there is no name at all", () => {
  it("says so, rather than showing an identifier", () => {
    expect(childDisplayName({})).toBe("Unnamed child");
    expect(childDisplayName(null)).toBe("Unnamed child");
    expect(childDisplayName(undefined)).toBe("Unnamed child");
  });

  it("never returns something that looks like a uuid", () => {
    const uuidish = /[0-9a-f]{8}-[0-9a-f]{4}-/i;
    for (const child of [{}, { preferred_name: "" }, { first_name: null, last_name: null }]) {
      expect(childDisplayName(child)).not.toMatch(uuidish);
    }
  });

  it("honours a caller's own fallback", () => {
    expect(childDisplayName({}, "This child")).toBe("This child");
  });
});
