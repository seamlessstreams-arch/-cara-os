// ══════════════════════════════════════════════════════════════════════════════
// ADMISSIONS — ADMIT A CHILD (deterministic intake, no AI)
//
// POST /api/v1/admissions/admit — the single admit action behind the
// "Admit a child" page. One request routes the admission's information where
// it needs to go:
//   1. creates the young person (dual-mode dal → durable on live);
//   2. files the initial referral, when supplied, through the smart-documents
//      pipeline (#823) linked to the child — durable documents row + full
//      deterministic analysis;
//   3. seeds draft risk assessments from the referral's extracted risk
//      factors, one per recognised domain, carrying the referral's wording;
//   4. instantiates the New Placement Admission workflow as dated,
//      role-annotated tasks anchored to the placement date.
// Once the child is stored the admission has happened, so a later step that
// can't be done is named in the reply (not_updated) and the rest still run:
// failing the request would have staff admit the same child twice.
// Everything is deterministic — same referral text, same intake — and none of
// it needs AI credits.
// ══════════════════════════════════════════════════════════════════════════════

import { NextRequest, NextResponse } from "next/server";
import { getRequestIdentity } from "@/lib/auth-guard";
import { tenantHomeId } from "@/lib/supabase/tenant";
import { dal } from "@/lib/db/dal";
import { readJsonBody } from "@/lib/http/read-json";
import { saving } from "@/lib/http/storage-error";
import { writeTask } from "@/lib/recording/write";
import { logRecordingFailure, recordingFailureReason, saveGenericRecord } from "@/lib/supabase/recording";
import { isSupabaseEnabled } from "@/lib/supabase/server";
import { db } from "@/lib/db/store";
import { todayStr } from "@/lib/utils";
import { performSmartUpload } from "@/lib/compliance/smart-upload";
import { extractReferralDocument } from "@/lib/referral-extraction/referral-extraction-engine";
import {
  buildAdmissionTaskPlan,
  buildDraftRiskAssessments,
} from "@/lib/admissions/admission-intake";

export const dynamic = "force-dynamic";

type RiskAssessmentDraft = ReturnType<typeof buildDraftRiskAssessments>[number];

async function saveRiskAssessment(draft: RiskAssessmentDraft, author: string): Promise<string> {
  if (!isSupabaseEnabled()) return db.riskAssessments.create(draft).id;
  // Where the /risk-assessments page keeps them.
  const { row } = await saveGenericRecord({
    recordType: "riskAssessments", data: JSON.parse(JSON.stringify(draft)), childId: draft.child_id, createdBy: author,
  });
  return row.id;
}

export const POST = saving("This admission", async (req: NextRequest) => {
  const parsed = await readJsonBody(req);
  if (!parsed.ok) return parsed.response;
  const b = parsed.data as Record<string, unknown>;

  const firstName = ((b.first_name as string) || "").trim();
  const lastName = ((b.last_name as string) || "").trim();
  const dob = (b.date_of_birth as string) || "";
  const placementStart = (b.placement_start as string) || "";
  const localAuthority = ((b.local_authority as string) || "").trim();
  // legal_status is NOT NULL on young_people with no default, and a child's
  // legal basis must never be guessed — so require it (a clear 400) rather than
  // default it or let the insert fail with an opaque 500. The admit form always
  // sends it; only a malformed caller hits this.
  const legalStatus = ((b.legal_status as string) || "").trim();
  if (!firstName || !lastName || !dob || !placementStart || !localAuthority || !legalStatus) {
    return NextResponse.json(
      { error: "first_name, last_name, date_of_birth, placement_start, local_authority and legal_status are required." },
      { status: 400 },
    );
  }

  // Admitting a child is a formal action — the actor is the authenticated caller.
  const __identity = await getRequestIdentity(req);
  if (__identity instanceof NextResponse) return __identity;
  const actorId = __identity.userId;
  const referralText = ((b.referral_text as string) || "").trim();
  const today = todayStr();
  const not_updated: string[] = [];
  const missed = (what: string, err: unknown) => {
    logRecordingFailure(`admission, ${what}`, err);
    not_updated.push(`${what}: ${recordingFailureReason(err)}`);
  };

  // ── 1. The young person (same create path the manual form has always used) ─
  const yp = await dal.youngPeople.create(({
    first_name: firstName,
    last_name: lastName,
    preferred_name: ((b.preferred_name as string) || "").trim() || undefined,
    date_of_birth: dob,
    gender: ((b.gender as string) || "").trim() || undefined,
    placement_start: placementStart,
    local_authority: localAuthority,
    legal_status: legalStatus,
    status: "current",
    // Who admitted the child — the authenticated caller resolved above. Records
    // the admission in the child's own audit trail (the column existed but no
    // create path set it, so every admitted child read created_by null).
    created_by: actorId,
  }));
  const child = (yp);
  if (!child?.id) {
    return NextResponse.json({ error: "Could not create the young person record." }, { status: 500 });
  }
  const childName = `${firstName} ${lastName}`;
  const homeId = (child.home_id as string) || tenantHomeId();

  // ── 2. File the initial referral through the smart-documents pipeline ──────
  let documentSummary: { id: string; category: string; status: string; suggested_tasks: number } | null = null;
  const riskAssessments: { id: string; domain: string }[] = [];
  if (referralText.length >= 20) {
    const fileName = (b.referral_file_name as string) || `Initial referral — ${childName}`;
    try {
      const uploaded = await performSmartUpload({
        fileName,
        text: referralText,
        fileType: (b.referral_file_type as string) || "text/plain",
        uploadContext: "Initial referral — admission",
        actorId,
        linkedChildId: child.id,
      });
      documentSummary = {
        id: uploaded.id,
        category: uploaded.document_category ?? "other",
        status: uploaded.document_status,
        suggested_tasks: uploaded.ai_result?.suggested_tasks.length ?? 0,
      };
    } catch (err) {
      missed("The referral document", err);
    }

    // ── 3. Referral risks → draft risk assessments on the child ─────────────
    const { fields } = extractReferralDocument({ text: referralText, fileName, today });
    const drafts = buildDraftRiskAssessments({
      extraction: fields,
      childId: child.id,
      homeId,
      actorId,
      today,
    });
    for (const draft of drafts) {
      try {
        riskAssessments.push({ id: await saveRiskAssessment(draft, actorId), domain: draft.domain });
      } catch (err) {
        missed(`Draft risk assessment (${draft.domain.replace(/_/g, " ")})`, err);
      }
    }
  }

  // ── 4. The admission workflow as dated tasks ───────────────────────────────
  const tasksCreated: { id: string; title: string; due_date: string; priority: string }[] = [];
  for (const t of buildAdmissionTaskPlan({ placementStart, today, childName })) {
    try {
      const task = await writeTask({
        title: t.title,
        description: t.description,
        priority: t.priority,
        category: t.category,
        dueDate: t.due_date,
        linkedChildId: child.id,
        linkedDocumentId: documentSummary?.id ?? null,
        createdBy: actorId,
        autoGenerated: true,
      });
      tasksCreated.push({ id: task.id, title: t.title, due_date: t.due_date, priority: t.priority });
    } catch (err) {
      missed(`Task "${t.title}"`, err);
    }
  }

  return NextResponse.json({
    data: {
      young_person: child,
      tasks_created: tasksCreated,
      document: documentSummary,
      risk_assessments: riskAssessments,
    },
    not_updated,
  });
});
