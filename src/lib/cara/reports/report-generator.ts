// ══════════════════════════════════════════════════════════════════════════════
// Cara — REPORT GENERATION SERVICE
//
// Orchestrates the full report generation pipeline:
//   1. Validate request
//   2. Retrieve child profile + evidence
//   3. Build prompts (section templates + writing style + evidence context)
//   4. Call AI (structured JSON output)
//   5. Map AI output to ChildReportSection objects
//   6. Persist to database (or return demo objects)
//   7. Return ReportGenerationResult
//
// Also provides getReport, updateReportSection, and rewriteSection for
// downstream report editing and audience adaptation.
//
// Server-side only — never import in client components.
// ══════════════════════════════════════════════════════════════════════════════

import { InputError } from "@/lib/http/input-error";
import { logRecordingFailure } from "@/lib/supabase/recording";
import { createServerClient } from "@/lib/supabase/server";
import type {
  ReportGenerationRequest,
  ReportGenerationResult,
  ChildReport,
  ChildReportSection,
  ChildReportEvidence,
  ReportAudience,
  NormalisedEvidence,
  RiskTier,
} from "@/types/cara-reports";
import { REPORT_STATUS_LABELS, REPORT_TYPE_LABELS } from "@/types/cara-reports";
import { reportGenerationRequestSchema, reportOutputSchema } from "@/lib/cara/ai/schemas";
import type { ReportOutput } from "@/lib/cara/ai/schemas";
import { getAgent } from "@/lib/cara/agents/agent-registry";
import { classifyRisk } from "@/lib/cara/risk-tiers";
import {
  retrieveChildProfile,
  retrieveEvidence,
  groupEvidenceByType,
  summariseEvidence,
} from "@/lib/cara/evidence/evidence-retrieval";
import { getSectionsForReportType } from "@/lib/cara/reports/report-templates";
import type { SectionTemplate } from "@/lib/cara/reports/report-templates";
import { buildWritingPrompt, rewriteSection as buildRewritePrompt } from "@/lib/cara/writing/humanised-writing";
import { generateCaraJSON, generateCaraContent } from "@/lib/cara/ai/provider";
import { sanitiseOutput, validateOutputSafety } from "@/lib/cara/ai/safety";
import { writeCaraAudit } from "@/lib/cara/audit/cara-audit";
import { isDemoReportId } from "./demo-report-id";
import { demoReportList, keepDemoReport, keptDemoReport, type FullReport } from "./demo-reports";

import { seedDay } from "@/lib/seed-date";
// ── Helpers ───────────────────────────────────────────────────────────────

/** Ids starting "demo-" are only ever minted where there is no database. */
function newId(): string {
  return createServerClient() ? crypto.randomUUID() : `demo-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

function nowISO(): string {
  return new Date().toISOString();
}

function computeOverallConfidence(sections: ChildReportSection[]): number | null {
  const scores = sections.map((s) => s.confidence_score ?? 0);
  if (scores.length === 0) return null; // no sections → confidence unmeasured, not a fabricated 0%
  return Math.round(scores.reduce((a, b) => a + b, 0) / scores.length);
}

function computeRiskTier(evidence: NormalisedEvidence[]): RiskTier {
  const hasHighRisk = evidence.some((e) => e.riskLevel === "high");
  const hasMediumRisk = evidence.some((e) => e.riskLevel === "medium");
  if (hasHighRisk) return "high";
  if (hasMediumRisk) return "medium";
  return "low";
}

function hasChildVoice(evidence: NormalisedEvidence[]): boolean {
  return evidence.some(
    (e) => e.tags.includes("child_voice") || e.type === "keywork",
  );
}

function countEvidenceGaps(sections: ChildReportSection[]): number {
  return sections.filter(
    (s) =>
      s.evidence_status === "not_enough_evidence" ||
      s.evidence_status === "manager_input_required",
  ).length;
}

// ══════════════════════════════════════════════════════════════════════════════
// GENERATE CHILD REPORT
// ══════════════════════════════════════════════════════════════════════════════

export async function generateChildReport(
  request: ReportGenerationRequest,
): Promise<ReportGenerationResult> {
  const startTime = Date.now();

  // ── 1. Validate request ─────────────────────────────────────────────────
  const validation = reportGenerationRequestSchema.safeParse(request);
  if (!validation.success) {
    const issues = validation.error.issues
      .map((i) => `${i.path.join(".")}: ${i.message}`)
      .join("; ");
    throw new Error(`Invalid report generation request: ${issues}`);
  }

  // ── 2. Get the agent definition ─────────────────────────────────────────
  const agent = getAgent("report_generator_agent");

  // ── 3. Classify risk ────────────────────────────────────────────────────
  const riskClassification = classifyRisk("draft_report_analysis");

  // ── 4. Retrieve child profile ───────────────────────────────────────────
  const childProfile = await retrieveChildProfile(request.childId, request.homeId);
  if (!childProfile) {
    throw new InputError("That child isn't on this home's list. Please choose them again.");
  }

  // ── 5. Retrieve evidence ────────────────────────────────────────────────
  const evidence = await retrieveEvidence({
    homeId: request.homeId,
    childId: request.childId,
    dateRangeStart: request.dateRangeStart,
    dateRangeEnd: request.dateRangeEnd,
  });

  // ── 6. Group evidence by type ───────────────────────────────────────────
  const groupedEvidence = groupEvidenceByType(evidence);

  // ── 7. Build the prompt ─────────────────────────────────────────────────
  const sectionTemplates = getSectionsForReportType(request.reportType);
  const filteredTemplates = request.includeSections?.length
    ? sectionTemplates.filter((t) => request.includeSections!.includes(t.key))
    : sectionTemplates;

  // With their ids, which is how Cara says which records back a section.
  const evidenceSummary = evidence.length === 0
    ? summariseEvidence(evidence) : evidence.map((e) => `${e.id} ${summariseEvidence([e])}`).join("\n");
  const writingInstructions = buildWritingPrompt(request.audience);

  const childContext = [
    `Child: ${childProfile.firstName} ${childProfile.lastName}`,
    childProfile.dateOfBirth ? `Date of birth: ${childProfile.dateOfBirth}` : null,
    `Status: ${childProfile.status}`,
    childProfile.placementStart ? `Placement start: ${childProfile.placementStart}` : null,
    childProfile.keyWorker ? `Key worker: ${childProfile.keyWorker}` : null,
  ]
    .filter(Boolean)
    .join("\n");

  const sectionInstructions = filteredTemplates
    .map(
      (t) =>
        `- Section key: "${t.key}", title: "${t.title}", order: ${t.order}, ` +
        `required: ${t.required}, needsChildVoice: ${t.needsChildVoice}, needsEvidence: ${t.needsEvidence}`,
    )
    .join("\n");

  const evidenceTypeBreakdown = Object.entries(groupedEvidence)
    .map(([type, items]) => `${type}: ${items.length} record(s)`)
    .join(", ");

  const systemPrompt = `You are generating a structured report for a child in a UK children's residential home.

${writingInstructions}

AGENT IDENTITY: ${agent.name} — ${agent.description}

RISK CLASSIFICATION: ${riskClassification.tier} risk. Requires evidence: ${riskClassification.requiresEvidence}. Requires confidence score: ${riskClassification.requiresConfidenceScore}.`;

  const userPrompt = `CHILD PROFILE:
${childContext}

REPORT TYPE: ${request.reportType}
DATE RANGE: ${request.dateRangeStart} to ${request.dateRangeEnd}
AUDIENCE: ${request.audience}

SECTIONS TO GENERATE:
${sectionInstructions}

AVAILABLE EVIDENCE (${evidence.length} records — ${evidenceTypeBreakdown}):
${evidenceSummary}

INSTRUCTIONS:
Generate the report as a JSON object with this structure:
{
  "summary": "A brief overall summary paragraph for the report.",
  "sections": [
    {
      "sectionKey": "the section key from the list above",
      "sectionTitle": "the section title",
      "content": "the section content — detailed, evidence-based, professional",
      "confidenceScore": 0-100,
      "evidenceStatus": "evidence_supported" | "partial_evidence" | "manager_input_required" | "not_enough_evidence",
      "needsManagerReview": true/false,
      "evidenceIds": ["source_table::source_record_id", ...]
    }
  ]
}

Rules:
- Generate one section object for each section listed above.
- Set evidenceStatus honestly — "evidence_supported" only when there are clear source records backing the content.
- Set confidenceScore based on evidence quality and coverage (0 = no evidence, 100 = fully evidenced with direct quotes).
- Reference evidence by their IDs in the evidenceIds array.
- If evidence is missing for a section, set evidenceStatus to "not_enough_evidence" and say so in the content.
- For sections marked needsChildVoice=true, include child voice if evidence contains it — otherwise flag evidenceStatus as "partial_evidence" or "not_enough_evidence".
- Use ${childProfile.firstName}'s name naturally in the text.
- Return ONLY valid JSON — no markdown fences, no explanation.`;

  // ── 8. Call AI ──────────────────────────────────────────────────────────
  const aiResult = await generateCaraJSON<ReportOutput>(
    { systemPrompt, userPrompt, temperature: 0.4 },
    reportOutputSchema,
  );

  // ── 9/10. Map AI output to sections (or create fallback) ───────────────
  let sections: ChildReportSection[];
  let evidenceLinks: ChildReportEvidence[];
  let overallSummary: string;
  const reportId = newId();
  const now = nowISO();

  if (aiResult.data) {
    overallSummary = aiResult.data.summary;
    const aiSections = aiResult.data.sections;

    sections = filteredTemplates.map((template) => {
      const aiSection = aiSections.find((s) => s.sectionKey === template.key);

      if (aiSection) {
        return {
          id: newId(),
          report_id: reportId,
          section_key: template.key,
          title: aiSection.sectionTitle || template.title,
          order: template.order,
          content: aiSection.content,
          structured_content: null,
          evidence_status: aiSection.evidenceStatus,
          confidence_score: aiSection.confidenceScore,
          evidence_count: aiSection.evidenceIds.length,
          child_voice_present:
            template.needsChildVoice &&
            aiSection.evidenceStatus !== "not_enough_evidence",
          manager_note: null,
          manager_edited: false,
          last_edited_by: null,
          last_edited_at: null,
          created_at: now,
          updated_at: now,
        };
      }

      // AI did not generate this section — fallback
      return buildFallbackSection(reportId, template, now);
    });

    // Build evidence links from AI output
    evidenceLinks = [];
    for (const aiSection of aiSections) {
      const matchingSection = sections.find(
        (s) => s.section_key === aiSection.sectionKey,
      );
      if (!matchingSection) continue;

      for (const evidenceId of aiSection.evidenceIds) {
        const parts = evidenceId.split("::");
        if (parts.length !== 2) continue;

        // Only records it was given: one it made up is not evidence.
        const sourceEvidence = evidence.find(
          (e) => e.sourceTable === parts[0] && e.sourceRecordId === parts[1],
        );
        if (!sourceEvidence) continue;

        evidenceLinks.push({
          id: newId(),
          section_id: matchingSection.id,
          report_id: reportId,
          source_table: parts[0],
          source_record_id: parts[1],
          source_date: sourceEvidence.date,
          excerpt: sourceEvidence.summary.slice(0, 200) || null,
          reasoning: null,
          relevance_score: 0.8,
          is_child_voice: sourceEvidence.tags.includes("child_voice"),
          is_primary: false,
          created_at: now,
        });
      }
    }
    for (const section of sections) section.evidence_count = evidenceLinks.filter((l) => l.section_id === section.id).length;
  } else {
    // AI failed — create fallback sections for all templates
    overallSummary =
      "Cara couldn't write this report, so each section needs to be written by hand. " +
      `${evidence.length === 0 ? "No records were" : `${evidence.length} record${evidence.length === 1 ? " was" : "s were"}`} found for these dates.`;

    sections = filteredTemplates.map((template) => ({
      ...buildFallbackSection(reportId, template, now),
      content: "Cara couldn't write this section. Please write it by hand.",
      evidence_status: "manager_input_required",
      confidence_score: null,
    }));
    evidenceLinks = [];
  }

  // ── 11. Create the ChildReport object ───────────────────────────────────
  const riskTier = computeRiskTier(evidence);
  const overallConfidence = aiResult.data ? computeOverallConfidence(sections) : null;
  const evidenceGapCount = countEvidenceGaps(sections);
  const childVoiceIncluded = hasChildVoice(evidence);

  const report: ChildReport = {
    id: reportId,
    organisation_id: request.organisationId,
    home_id: request.homeId,
    child_id: request.childId,
    report_type: request.reportType,
    audience: request.audience,
    title: `${childProfile.firstName} ${childProfile.lastName} — ${REPORT_TYPE_LABELS[request.reportType]}`,
    status: "draft",
    version: 1,
    parent_report_id: null,
    date_range_start: request.dateRangeStart,
    date_range_end: request.dateRangeEnd,
    overall_summary: overallSummary,
    overall_confidence_score: overallConfidence,
    risk_tier: riskTier,
    child_voice_included: childVoiceIncluded,
    evidence_gap_count: evidenceGapCount,
    agent_run_id: null,
    requested_by: request.requestedBy,
    generated_at: now,
    reviewed_by: null,
    reviewed_at: null,
    review_notes: null,
    approved_by: null,
    approved_at: null,
    rejection_reason: null,
    locked_by: null,
    locked_at: null,
    created_at: now,
    updated_at: now,
  };

  // ── 12. Keep it ─────────────────────────────────────────────────────────
  // If it can't be kept this throws: a report on screen that isn't stored is lost
  // the moment the page closes.
  const sb = createServerClient();
  if (!sb) {
    keepDemoReport({ report, sections, evidence: evidenceLinks });
  } else {
    report.agent_run_id = await logRun(sb, report, {
      error: aiResult.error ?? null,
      durationMs: Date.now() - startTime,
      requiresApproval: riskClassification.requiresApproval,
      made: { sectionCount: sections.length, evidenceLinkCount: evidenceLinks.length },
    });
    await storeReport(sb, { report, sections, evidence: evidenceLinks });
    await writeCaraAudit({
      organisationId: report.organisation_id,
      homeId: report.home_id,
      childId: report.child_id,
      actorId: report.requested_by,
      eventType: "report_generated",
      entityType: "report",
      entityId: report.id,
      summary: `Generated ${report.report_type} for ${childProfile.firstName} ${childProfile.lastName} (${report.date_range_start} to ${report.date_range_end})`,
      metadata: {
        reportType: report.report_type,
        audience: report.audience,
        sectionCount: sections.length,
        evidenceLinkCount: evidenceLinks.length,
        overallConfidence,
        riskTier,
        aiError: aiResult.error ?? null,
      },
    });
  }

  // ── 13/14. Return result ────────────────────────────────────────────────
  return {
    report,
    sections,
    evidence: evidenceLinks,
    suggestedActions: [], // populated by challenge mode
    challenges: [],       // populated by challenge mode
  };
}

// ── Storing a report ──────────────────────────────────────────────────────

type Client = NonNullable<ReturnType<typeof createServerClient>>;

/** What a query answered, or the database's refusal thrown. */
async function answered<T>(query: PromiseLike<{ data: T | null; error: unknown }>): Promise<T> {
  const { data, error } = await query;
  if (error) throw error;
  if (data === null) throw new Error("The database answered without the saved record.");
  return data;
}

/** Keeps a note of what Cara was asked for. The report doesn't depend on it. */
async function logRun(
  sb: Client, report: ChildReport,
  run: { error: string | null; durationMs: number; requiresApproval: boolean; made: Record<string, number> },
): Promise<string | null> {
  const { data, error } = await sb.from("cara_agent_runs").insert({
    organisation_id: report.organisation_id, home_id: report.home_id, agent_id: "report_generator_agent",
    status: "completed", triggered_by: report.requested_by, trigger_type: "manual",
    input_params: {
      reportType: report.report_type, audience: report.audience, childId: report.child_id,
      dateRangeStart: report.date_range_start, dateRangeEnd: report.date_range_end,
    },
    output_summary: report.overall_summary?.slice(0, 500) ?? null, output_data: run.made, error_message: run.error,
    tokens_used: null, duration_ms: run.durationMs, parent_run_id: null, child_id: report.child_id, report_id: report.id,
    risk_tier: report.risk_tier, requires_approval: run.requiresApproval, approved_by: null, approved_at: null,
  }).select("id").single();
  if (error) logRecordingFailure("Cara's log of a report", error);
  return data?.id ?? null;
}

/** All of it or none: a report missing some of its sections is taken out again, so
 *  nobody approves one without knowing. */
async function storeReport(sb: Client, { report, sections, evidence }: FullReport): Promise<void> {
  const { created_at: _created, updated_at: _updated, ...row } = report;
  try {
    Object.assign(report, await answered(sb.from("child_reports").insert(row).select("created_at, updated_at").single()));
    if (sections.length > 0) {
      await answered(sb.from("child_report_sections")
        .insert(sections.map(({ created_at: _c, updated_at: _u, ...section }) => section)).select("id"));
    }
    if (evidence.length > 0) {
      await answered(sb.from("child_report_evidence")
        .insert(evidence.map(({ created_at: _c, ...link }) => link)).select("id"));
    }
  } catch (err) {
    await sb.from("child_report_evidence").delete().eq("report_id", report.id);
    await sb.from("child_report_sections").delete().eq("report_id", report.id);
    await sb.from("child_reports").delete().eq("id", report.id);
    throw err;
  }
}

// ── Fallback Section Builder ──────────────────────────────────────────────

function buildFallbackSection(
  reportId: string,
  template: SectionTemplate,
  now: string,
): ChildReportSection {
  return {
    id: newId(),
    report_id: reportId,
    section_key: template.key,
    title: template.title,
    order: template.order,
    content:
      "There is not enough recorded evidence to generate this section automatically. " +
      "Manager review required.",
    structured_content: null,
    evidence_status: "not_enough_evidence",
    confidence_score: 0,
    evidence_count: 0,
    child_voice_present: false,
    manager_note: null,
    manager_edited: false,
    last_edited_by: null,
    last_edited_at: null,
    created_at: now,
    updated_at: now,
  };
}

// ══════════════════════════════════════════════════════════════════════════════
// GET REPORT
// ══════════════════════════════════════════════════════════════════════════════

export async function getReport(reportId: string): Promise<FullReport | null> {
  const sb = createServerClient();

  if (!sb) {
    const kept = keptDemoReport(reportId);
    if (kept) return kept;
    // Only ids the demo generator actually minted. Anything else is a report
    // that does not exist, and the caller must be told so — see demo-report-id.
    if (!isDemoReportId(reportId)) return null;
    const full = getDemoReportData(reportId);
    Object.assign(full.report, demoReportList().find((r) => r.id === reportId));
    keepDemoReport(full);
    return full;
  }

  // A refused read is thrown. "Not found" is a claim that there is no such report.
  const { data: report, error } = await sb.from("child_reports").select("*").eq("id", reportId).maybeSingle();
  if (error) throw error;
  if (!report) return null;

  const [sections, evidence] = await Promise.all([
    answered(sb.from("child_report_sections").select("*").eq("report_id", reportId).order("order", { ascending: true })),
    answered(sb.from("child_report_evidence").select("*").eq("report_id", reportId)),
  ]);
  return { report: report as ChildReport, sections: sections as ChildReportSection[], evidence: evidence as ChildReportEvidence[] };
}

// ══════════════════════════════════════════════════════════════════════════════
// CHANGING THE WORDING
// ══════════════════════════════════════════════════════════════════════════════

/** Approved, locked and archived reports are finished: their wording can't change. */
function requireOpen(report: ChildReport): void {
  if (report.status === "approved" || report.status === "locked" || report.status === "archived") {
    throw new InputError(`This report is ${REPORT_STATUS_LABELS[report.status].toLowerCase()}, so its wording can't be changed.`);
  }
}

/** Puts new wording into a section and keeps what it said before in the audit
 *  trail. Null when there is no such section on this report. */
async function reword(
  reportId: string, sectionId: string, changedBy: string, content: string, how: "report_section_edited" | "report_section_rewritten",
  also: { manager_edited?: boolean } = {},
): Promise<ChildReportSection | null> {
  const full = await getReport(reportId);
  const section = full?.sections.find((s) => s.id === sectionId);
  if (!full || !section) return null;
  requireOpen(full.report);

  const now = nowISO();
  const changes = { content, last_edited_by: changedBy, last_edited_at: now, updated_at: now, ...also };
  const before = section.content;
  const sb = createServerClient();
  if (!sb) return Object.assign(section, changes);

  // Scoped by the report too: a section id alone would let one report's address
  // edit another report's section.
  const { data, error } = await sb.from("child_report_sections").update(changes)
    .eq("id", sectionId).eq("report_id", reportId).select("*").maybeSingle();
  if (error) throw error;
  if (!data) return null;

  await writeCaraAudit({
    organisationId: full.report.organisation_id, homeId: full.report.home_id, childId: full.report.child_id,
    actorId: changedBy, eventType: how, entityType: "report", entityId: reportId,
    summary: `"${section.title}" reworded in "${full.report.title}"`,
    metadata: { sectionId, before, after: content },
  });
  return data as ChildReportSection;
}

export async function updateReportSection(
  sectionId: string,
  reportId: string,
  content: string,
  updatedBy: string,
): Promise<ChildReportSection | null> {
  return reword(reportId, sectionId, updatedBy, content, "report_section_edited", { manager_edited: true });
}

// ══════════════════════════════════════════════════════════════════════════════
// REWRITE SECTION (AUDIENCE ADAPTATION)
// ══════════════════════════════════════════════════════════════════════════════

export async function rewriteSection(
  sectionId: string,
  reportId: string,
  audience: ReportAudience,
  requestedBy: string,
): Promise<{ content: string; wasSanitised: boolean } | null> {
  const full = await getReport(reportId);
  const section = full?.sections.find((s) => s.id === sectionId);
  if (!full || !section?.content) return null;
  requireOpen(full.report);

  const aiResponse = await generateCaraContent({
    systemPrompt:
      "You are rewriting a section of a UK children's home report for a different audience. " +
      "Preserve all facts and evidence. Adapt only the voice, tone, and style.",
    userPrompt: buildRewritePrompt(section.content, audience, section.section_key),
    temperature: 0.3,
  });
  // Without an AI service the answer is a sample or an apology. Neither belongs in
  // a child's report in place of what it says now.
  if (createServerClient() && (aiResponse.provider === "stub" || aiResponse.provider === "error")) {
    throw new InputError("Cara couldn't rewrite this section just now. Nothing has been changed.");
  }

  const sanitisedContent = sanitiseOutput(aiResponse.content);
  const wasSanitised = sanitisedContent !== aiResponse.content || aiResponse.wasSanitised;
  const safetyResult = validateOutputSafety(sanitisedContent);
  if (!safetyResult.safe) {
    console.warn("[cara-report-generator] Rewrite safety warnings:", safetyResult.warnings);
  }

  const updated = await reword(reportId, sectionId, requestedBy, sanitisedContent, "report_section_rewritten");
  return updated ? { content: sanitisedContent, wasSanitised } : null;
}

// ── Demo Data ─────────────────────────────────────────────────────────────

function getDemoReportData(reportId: string): FullReport {
  const now = nowISO();

  const report: ChildReport = {
    id: reportId,
    organisation_id: "demo-org",
    home_id: "demo-home",
    child_id: "demo-child",
    report_type: "weekly_child_report",
    audience: "internal_manager",
    title: "Jayden Mitchell — Weekly Child Report",
    status: "draft",
    version: 1,
    parent_report_id: null,
    date_range_start: seedDay(-34),
    date_range_end: seedDay(-28),
    overall_summary:
      "Jayden has had a broadly positive week with a number of achievements and areas of progress. " +
      "There was one low-level incident which was managed well. Evidence is generally strong " +
      "across key areas with some gaps in health recording.",
    overall_confidence_score: 72,
    risk_tier: "low",
    child_voice_included: true,
    evidence_gap_count: 2,
    agent_run_id: null,
    requested_by: "demo-user",
    generated_at: now,
    reviewed_by: null,
    reviewed_at: null,
    review_notes: null,
    approved_by: null,
    approved_at: null,
    rejection_reason: null,
    locked_by: null,
    locked_at: null,
    created_at: now,
    updated_at: now,
  };

  const sections: ChildReportSection[] = [
    {
      id: "demo-section-overview",
      report_id: reportId,
      section_key: "overview",
      title: "Overview",
      order: 1,
      content:
        "Jayden has had a settled and generally positive week. He has engaged well with his daily routines, " +
        "achieved a merit certificate at school for his artwork, and participated in a swimming session at the local leisure centre. " +
        "There was one low-level verbal altercation with a peer which was resolved quickly with de-escalation support from staff.",
      structured_content: null,
      evidence_status: "evidence_supported",
      confidence_score: 82,
      evidence_count: 6,
      child_voice_present: false,
      manager_note: null,
      manager_edited: false,
      last_edited_by: null,
      last_edited_at: null,
      created_at: now,
      updated_at: now,
    },
    {
      id: "demo-section-childs-voice",
      report_id: reportId,
      section_key: "childs_voice",
      title: "Child's Voice",
      order: 4,
      content:
        "Jayden shared during his keywork session that he felt left out at school at lunchtime. " +
        "He also said he is looking forward to seeing his mum but feels nervous about the contact visit. " +
        "After his LAC review, Jayden said he feels safe and mostly happy at the home.",
      structured_content: null,
      evidence_status: "evidence_supported",
      confidence_score: 78,
      evidence_count: 3,
      child_voice_present: true,
      manager_note: null,
      manager_edited: false,
      last_edited_by: null,
      last_edited_at: null,
      created_at: now,
      updated_at: now,
    },
  ];

  const evidence: ChildReportEvidence[] = [
    {
      id: "demo-ev-1",
      section_id: "demo-section-overview",
      report_id: reportId,
      source_table: "daily_log_entries",
      source_record_id: "demo-dl-5",
      source_date: seedDay(-30),
      excerpt: "Jayden received a merit certificate at school for his artwork.",
      reasoning: null,
      relevance_score: 0.9,
      is_child_voice: false,
      is_primary: true,
      created_at: now,
    },
  ];

  return { report, sections, evidence };
}
