// ══════════════════════════════════════════════════════════════════════════════
// PUT /api/cara/reports/[id] — does the section belong to the report in the URL?
//
// The route read the report id from the path (renaming it `reportId` for use)
// and then updated purely by the body's `sectionId`. Nothing tied the two
// together, so ANY report id accepted ANY section: a manager editing report A
// could rewrite a section of report B — a different child's report — and both
// the URL and the response would look entirely ordinary.
// ══════════════════════════════════════════════════════════════════════════════

import { beforeEach, describe, expect, it, vi } from "vitest";

vi.hoisted(() => {
  process.env.NEXT_PUBLIC_CARA_MODE = "live";
  process.env.SUPABASE_HOME_ID = "11111111-1111-4111-8111-111111111111";
});
vi.mock("@/lib/supabase/server", async () => (await import("@/lib/test-utils/strict-supabase")).strictSupabase());
vi.mock("@/lib/supabase/auth", async () => {
  const { signedIn } = await import("@/lib/test-utils/live-home");
  return { resolveStaffSession: async () => signedIn.current };
});

import { PUT } from "@/app/api/cara/reports/[id]/route";
import { CHILD, HOME, MANAGER, openHome, send, signIn } from "@/lib/test-utils/live-home";
import { storage } from "@/lib/test-utils/strict-supabase";

const edit = (reportId: string, content: string) =>
  send(PUT, "PUT", `/api/cara/reports/${reportId}`, { action: "update_section", sectionId: "section-of-b", content, updatedBy: "somebody_else" }, { id: reportId });

beforeEach(() => {
  openHome();
  signIn(MANAGER);
  for (const id of ["report-a", "report-b"]) {
    storage.add("child_reports", {
      id, home_id: HOME, child_id: CHILD, report_type: "weekly_child_report", audience: "internal_manager", title: id,
      status: "draft", requested_by: MANAGER,
    });
  }
  storage.add("child_report_sections", { id: "section-of-b", report_id: "report-b", section_key: "overview", title: "Overview", content: "As written." });
});

describe("report section ownership", () => {
  it("refuses a section that belongs to a different report", async () => {
    expect((await edit("report-a", "edited from the wrong report")).status).toBe(404);
    expect(storage.rows("child_report_sections")[0]).toMatchObject({ content: "As written." });
  });

  it("updates a section that does belong to the report, under the person signed in", async () => {
    const { status, body } = await edit("report-b", "edited from its own report");
    expect(status).toBe(200);
    expect(body.data).toMatchObject({ report_id: "report-b", content: "edited from its own report" });
    expect(storage.rows("child_report_sections")[0]).toMatchObject({ content: "edited from its own report", last_edited_by: MANAGER, manager_edited: true });
  });
});
