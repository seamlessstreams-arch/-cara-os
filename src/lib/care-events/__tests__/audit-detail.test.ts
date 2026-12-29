import { describe, expect, it } from "vitest";
import { auditDetailInWords } from "../audit-detail";

describe("auditDetailInWords", () => {
  it("counts the records made, and leaves out an empty list of errors", () => {
    const routed = { errors: [], status: "manager_review_required", records: [{ id: "a", table: "tasks" }, { id: "b", table: "filing_cabinet" }] };
    expect(auditDetailInWords(routed)).toEqual(["status: manager review required", "records: 2"]);
  });

  it("names the child and says yes or no", () => {
    expect(auditDetailInWords({ child_id: "yp_alex", staff_signature: true, locked: false })).toEqual(["child: Alex", "staff signature: yes", "locked: no"]);
  });

  it("lists errors in their own words", () => {
    expect(auditDetailInWords({ errors: ["Tasks could not be saved", "Filing failed"] })).toEqual(["errors: Tasks could not be saved, Filing failed"]);
  });

  it("leaves out blanks, record numbers and anything it can't put in words", () => {
    expect(auditDetailInWords({ manager_notes: null, reason: " ", evidence_id: "e37123ee", before: { a: 1 }, child_id: null, evidence_approved: 0 })).toEqual(["evidence approved: 0"]);
  });
});
