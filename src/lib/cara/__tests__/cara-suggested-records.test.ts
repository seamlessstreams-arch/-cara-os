// ══════════════════════════════════════════════════════════════════════════════
// Cara Suggested Records (commit queue) — engine tests
//
// These run without Supabase configured, so the lib functions take their
// in-memory-store branch; the assertions below exercise that path.
// ══════════════════════════════════════════════════════════════════════════════

import { describe, it, expect, beforeEach } from "vitest";
import { db } from "@/lib/db/store";
import {
  proposeSuggestedRecord,
  editSuggestedRecord,
  rejectSuggestedRecord,
  commitSuggestedRecord,
  loadSuggestedRecords,
  loadCommittedRecords,
  loadAllCommittedRecords,
  isSafeguardingSensitiveRecordType,
} from "@/lib/cara/cara-suggested-records";

const HOME_ID = "home_oak";
const CHILD_ID = "yp_alex";

function basePropose(extras: Partial<Parameters<typeof proposeSuggestedRecord>[0]> = {}) {
  return proposeSuggestedRecord({
    homeId: HOME_ID,
    childId: CHILD_ID,
    recordType: "daily_log_summary",
    suggestedTitle: "Quiet evening shift",
    suggestedBody: "Alex completed homework and went to bed at 9.30pm.",
    sourceEvidence: [{ type: "daily_log", id: "dl_1", label: "Daily log – evening" }],
    generatedBy: "u_cara",
    ...extras,
  });
}

function clearAll() {
  // Mark any remaining pending suggestions as superseded so each test
  // starts from a clean "pending" set. We snapshot the list first to
  // avoid an infinite loop (status mutations don't shrink findAll).
  const pendings = db.caraSuggestedRecords
    .findAll(HOME_ID)
    .filter((r) => r.status === "pending");
  for (const r of pendings) {
    db.caraSuggestedRecords.patch(r.id, { status: "superseded" });
  }
}

describe("Cara Suggested Records", () => {
  beforeEach(() => {
    clearAll();
  });

  it("propose creates a pending suggestion with defaults", async () => {
    const rec = await basePropose();
    expect(rec.status).toBe("pending");
    expect(rec.edits_count).toBe(0);
    expect(rec.committed_record_id).toBeNull();
    expect(rec.target_label).toBe("Daily log summary");
    expect(rec.source_evidence).toHaveLength(1);
  });

  it("edit updates payload and bumps edits_count", async () => {
    const rec = await basePropose();
    const edited = await editSuggestedRecord(rec.id, {
      suggestedTitle: "Updated title",
      suggestedBody: "Manager-rewritten body.",
    });
    expect(edited?.suggested_title).toBe("Updated title");
    expect(edited?.suggested_body).toBe("Manager-rewritten body.");
    expect(edited?.edits_count).toBe(1);
  });

  it("reject sets status=rejected with decision metadata", async () => {
    const rec = await basePropose();
    const rejected = await rejectSuggestedRecord(rec.id, "u_manager", "not accurate");
    expect(rejected?.status).toBe("rejected");
    expect(rejected?.decided_by).toBe("u_manager");
    expect(rejected?.decision_note).toBe("not accurate");
  });

  it("commit creates an immutable committed record and links the suggestion", async () => {
    const rec = await basePropose();
    const result = await commitSuggestedRecord(rec.id, "u_manager", "approved");
    expect(result).not.toBeNull();
    expect(result!.suggestion.status).toBe("committed");
    expect(result!.suggestion.committed_record_id).toBe(result!.committed.id);
    expect(result!.committed.body).toContain("homework");
    expect(result!.committed.committed_by).toBe("u_manager");

    // Committed record visible via loader
    const list = await loadCommittedRecords(HOME_ID);
    expect(list.find((c) => c.id === result!.committed.id)).toBeTruthy();
  });

  it("non-pending suggestions refuse further edits, rejects and commits", async () => {
    const rec = await basePropose();
    await rejectSuggestedRecord(rec.id, "u_manager", "no");
    const editAttempt = await editSuggestedRecord(rec.id, { suggestedTitle: "tampered" });
    expect(editAttempt?.suggested_title).not.toBe("tampered");
    const rejectAgain = await rejectSuggestedRecord(rec.id, "u_manager", "noo");
    expect(rejectAgain?.status).toBe("rejected");
    expect(rejectAgain?.decision_note).not.toBe("noo");
    const commitAttempt = await commitSuggestedRecord(rec.id, "u_manager", null);
    expect(commitAttempt).toBeNull();
  });

  it("loadSuggestedRecords filters by status and returns newest first", async () => {
    const a = await basePropose({ suggestedTitle: "First" });
    const b = await basePropose({ suggestedTitle: "Second" });
    await rejectSuggestedRecord(a.id, "u_manager", null);
    const pending = await loadSuggestedRecords(HOME_ID, "pending");
    expect(pending.every((r) => r.status === "pending")).toBe(true);
    expect(pending.find((r) => r.id === b.id)).toBeTruthy();
    expect(pending.find((r) => r.id === a.id)).toBeFalsy();
  });

  it("isSafeguardingSensitiveRecordType flags risk/incident/behaviour types", () => {
    expect(isSafeguardingSensitiveRecordType("risk_update")).toBe(true);
    expect(isSafeguardingSensitiveRecordType("incident_summary")).toBe(true);
    expect(isSafeguardingSensitiveRecordType("behaviour_note")).toBe(true);
    expect(isSafeguardingSensitiveRecordType("daily_log_summary")).toBe(false);
    expect(isSafeguardingSensitiveRecordType("reflection")).toBe(false);
  });
});

describe("Cara Suggested Records — empty home id guard", () => {
  // Regression guard: on a live tenant home_id is a uuid column, so a query with
  // an empty string is a cast error that throws and surfaces as a 503. The
  // pre-home-context render fires home_id="", so the list loaders must return an
  // empty list for a missing home id rather than query at all. (Vitest runs the
  // in-memory branch, so this locks the lib contract both paths honour; the live
  // 503 it prevents is not reproducible without Supabase.)
  it("list loaders return empty for a missing home id and never throw", async () => {
    await expect(loadSuggestedRecords("")).resolves.toEqual([]);
    await expect(loadSuggestedRecords("", "pending")).resolves.toEqual([]);
    await expect(loadCommittedRecords("")).resolves.toEqual([]);
    await expect(loadAllCommittedRecords("")).resolves.toEqual([]);
  });
});
