// ══════════════════════════════════════════════════════════════════════════════
// CARA — Cara STUDIO TYPES
// Complete TypeScript types for the Cara Studio generative intelligence
// workspace. Every AI-generated output is a draft until a human approves it.
// ══════════════════════════════════════════════════════════════════════════════

// ── Enumerations ──────────────────────────────────────────────────────────────

export type CaraArtifactType =
  | "keywork_session"
  | "direct_work_session"
  | "child_friendly_worksheet"
  | "child_friendly_explanation"
  | "staff_training"
  | "quiz"
  | "flashcards"
  | "reflective_practice_prompt"
  | "management_oversight"
  | "incident_learning_review"
  | "risk_review"
  | "safeguarding_review"
  | "child_plan"
  | "placement_plan_update"
  | "care_plan_update"
  | "reg45_summary"
  | "annex_a_update"
  | "ofsted_readiness_summary"
  | "ri_briefing"
  | "social_worker_update"
  | "parent_professional_letter"
  | "team_meeting_discussion"
  | "supervision_prompt"
  | "audio_briefing_script"
  | "video_briefing_script"
  | "slide_deck_outline"
  | "mind_map"
  | "timeline"
  | "visual_formulation"
  | "action_plan"
  | "reflective_workbook"
  | "scenario_simulation";

export const CARA_ARTIFACT_TYPE_LABELS: Record<CaraArtifactType, string> = {
  keywork_session: "Keywork Session",
  direct_work_session: "Direct Work Session",
  child_friendly_worksheet: "Child-Friendly Worksheet",
  child_friendly_explanation: "Child-Friendly Explanation",
  staff_training: "Staff Training",
  quiz: "Quiz",
  flashcards: "Flashcards",
  reflective_practice_prompt: "Reflective Practice Prompt",
  management_oversight: "Management Oversight",
  incident_learning_review: "Incident Learning Review",
  risk_review: "Risk Review",
  safeguarding_review: "Safeguarding Review",
  child_plan: "Child Plan",
  placement_plan_update: "Placement Plan Update",
  care_plan_update: "Care Plan Update",
  reg45_summary: "Regulation 45 Evidence Summary",
  annex_a_update: "Annex A Update",
  ofsted_readiness_summary: "Ofsted Readiness Summary",
  ri_briefing: "RI Briefing Pack",
  social_worker_update: "Social Worker Update",
  parent_professional_letter: "Parent / Professional Letter",
  team_meeting_discussion: "Team Meeting Discussion",
  supervision_prompt: "Supervision Prompt",
  audio_briefing_script: "Audio Briefing Script",
  video_briefing_script: "Video Briefing Script",
  slide_deck_outline: "Slide Deck Outline",
  mind_map: "Mind Map",
  timeline: "Timeline",
  visual_formulation: "Visual Formulation",
  action_plan: "Action Plan",
  reflective_workbook: "Reflective Workbook",
  scenario_simulation: "Scenario Simulation",
};

export type CaraArtifactStatus =
  | "draft"
  | "in_review"
  | "changes_requested"
  | "approved"
  | "rejected"
  | "committed"
  | "archived"
  | "deleted_recoverable";

export const CARA_STATUS_LABELS: Record<CaraArtifactStatus, string> = {
  draft: "Draft",
  in_review: "In Review",
  changes_requested: "Changes Requested",
  approved: "Approved",
  rejected: "Rejected",
  committed: "Committed to Record",
  archived: "Archived",
  deleted_recoverable: "Deleted (Recoverable)",
};

export type CaraSourceType =
  | "daily_log"
  | "incident"
  | "keywork"
  | "direct_work"
  | "risk_assessment"
  | "placement_plan"
  | "care_plan"
  | "missing_from_care"
  | "education"
  | "health"
  | "medication"
  | "complaint"
  | "supervision"
  | "team_meeting"
  | "staff_training"
  | "reg45"
  | "annex_a"
  | "ofsted_evidence"
  | "policy"
  | "uploaded_document"
  | "task"
  | "rota"
  | "handover"
  | "safeguarding"
  | "management_oversight";

export const CARA_SOURCE_TYPE_LABELS: Record<CaraSourceType, string> = {
  daily_log: "Daily Log",
  incident: "Incident Record",
  keywork: "Keywork Session",
  direct_work: "Direct Work",
  risk_assessment: "Risk Assessment",
  placement_plan: "Placement Plan",
  care_plan: "Care Plan",
  missing_from_care: "Missing from Care",
  education: "Education Record",
  health: "Health Record",
  medication: "Medication Record",
  complaint: "Complaint",
  supervision: "Supervision",
  team_meeting: "Team Meeting",
  staff_training: "Staff Training",
  reg45: "Regulation 45",
  annex_a: "Annex A",
  ofsted_evidence: "Ofsted Evidence",
  policy: "Policy",
  uploaded_document: "Uploaded Document",
  task: "Task",
  rota: "Rota",
  handover: "Handover",
  safeguarding: "Safeguarding",
  management_oversight: "Management Oversight",
};

export type CaraFramework =
  | "pace"
  | "ddp"
  | "arc"
  | "trauma_informed"
  | "therapeutic_parenting"
  | "restorative_practice"
  | "youth_work"
  | "psychologically_informed"
  | "relationship_based"
  | "safeguarding_led"
  | "strengths_based"
  | "attachment_informed"
  | "signs_of_safety"
  | "none";

export const CARA_FRAMEWORK_LABELS: Record<CaraFramework, string> = {
  pace: "PACE (Playfulness, Acceptance, Curiosity, Empathy)",
  ddp: "DDP (Dyadic Developmental Psychotherapy)",
  arc: "ARC (Attachment, Regulation, Competency)",
  trauma_informed: "Trauma-Informed Practice",
  therapeutic_parenting: "Therapeutic Parenting",
  restorative_practice: "Restorative Practice",
  youth_work: "Youth Work Approach",
  psychologically_informed: "Psychologically Informed Practice",
  relationship_based: "Relationship-Based Practice",
  safeguarding_led: "Safeguarding-Led Practice",
  strengths_based: "Strengths-Based Practice",
  attachment_informed: "Attachment-Informed Practice",
  signs_of_safety: "Signs of Safety",
  none: "No specific framework",
};

export type CaraTone =
  | "professional"
  | "warm"
  | "child_friendly"
  | "formal"
  | "therapeutic"
  | "plain_english"
  | "legal_careful";

export const CARA_TONE_LABELS: Record<CaraTone, string> = {
  professional: "Professional",
  warm: "Warm and supportive",
  child_friendly: "Child-friendly",
  formal: "Formal",
  therapeutic: "Therapeutic",
  plain_english: "Plain English",
  legal_careful: "Legal / careful",
};

export type CaraCreativeMode =
  | "conservative"
  | "balanced"
  | "creative"
  | "therapeutic"
  | "child_friendly"
  | "training_focused"
  | "inspection_ready"
  | "reflective"
  | "plain_english"
  | "professional_legal";

export const CARA_CREATIVE_MODE_LABELS: Record<CaraCreativeMode, string> = {
  conservative: "Conservative",
  balanced: "Balanced",
  creative: "Creative",
  therapeutic: "Therapeutic",
  child_friendly: "Child-Friendly",
  training_focused: "Training-Focused",
  inspection_ready: "Inspection-Ready",
  reflective: "Reflective",
  plain_english: "Plain English",
  professional_legal: "Professional / Legal",
};

export type CaraEvidenceLevel = "high" | "medium" | "low" | "unverified" | "contradicted" | "missing";

export const CARA_EVIDENCE_LEVEL_LABELS: Record<CaraEvidenceLevel, string> = {
  high: "High Confidence",
  medium: "Medium Confidence",
  low: "Low Confidence",
  unverified: "Unverified",
  contradicted: "Contradiction Found",
  missing: "Missing Evidence",
};

export type CaraGapType =
  | "missing_child_voice"
  | "outdated_risk_assessment"
  | "missing_management_oversight"
  | "missing_return_home_conversation"
  | "missing_debrief"
  | "missing_plan_update"
  | "overdue_action"
  | "weak_reg45_evidence"
  | "weak_annex_a_evidence"
  | "missing_supervision_follow_up"
  | "missing_training_response"
  | "missing_safeguarding_follow_up"
  | "missing_review_date"
  | "incomplete_recording";

export const CARA_GAP_TYPE_LABELS: Record<CaraGapType, string> = {
  missing_child_voice: "Missing Child Voice",
  outdated_risk_assessment: "Outdated Risk Assessment",
  missing_management_oversight: "Missing Management Oversight",
  missing_return_home_conversation: "Missing Return-Home Conversation",
  missing_debrief: "Missing Debrief",
  missing_plan_update: "Missing Plan Update",
  overdue_action: "Overdue Action",
  weak_reg45_evidence: "Weak Regulation 45 Evidence",
  weak_annex_a_evidence: "Weak Annex A Evidence",
  missing_supervision_follow_up: "Missing Supervision Follow-Up",
  missing_training_response: "Missing Training Response",
  missing_safeguarding_follow_up: "Missing Safeguarding Follow-Up",
  missing_review_date: "Missing Review Date",
  incomplete_recording: "Incomplete Recording",
};

export type CaraAuditAction =
  | "source_indexed"
  | "artifact_generated"
  | "artifact_edited"
  | "artifact_submitted"
  | "artifact_reviewed"
  | "changes_requested"
  | "artifact_approved"
  | "artifact_rejected"
  | "artifact_committed"
  | "artifact_archived"
  | "artifact_deleted"
  | "artifact_recovered"
  | "task_created"
  | "quality_check_completed"
  | "safeguarding_alert_created"
  | "evidence_gap_detected"
  | "contradiction_detected";

// ── Core interfaces ───────────────────────────────────────────────────────────

export interface CaraStructuredSection {
  id: string;
  title: string;
  content: string;
  evidence_notes?: string;
  confidence?: CaraEvidenceLevel;
  requires_human_review?: boolean;
  is_ai_generated: boolean;
}

export interface CaraStructuredContent {
  sections: CaraStructuredSection[];
  known_evidence: string;
  analysis: string;
  professional_hypothesis: string;
  suggested_actions: string[];
  human_review_required: string[];
  framework_used: CaraFramework;
  framework_rationale: string;
  child_voice_notes: string | null;
  safeguarding_considerations: string | null;
  regulation_mapping: Record<string, string>;
  confidence_overall: CaraEvidenceLevel;
  confidence_rationale: string;
  generated_at: string;
  model_used: string;
  is_stub: boolean;
}

export interface CaraArtifact {
  id: string;
  artifact_type: CaraArtifactType;
  title: string;
  status: CaraArtifactStatus;
  child_id: string | null;
  home_id: string;
  staff_id: string | null;
  incident_id: string | null;
  linked_record_id: string | null;
  linked_record_type: string | null;
  framework: CaraFramework;
  tone: CaraTone;
  creative_mode: CaraCreativeMode;
  generated_content: string;
  structured_content: CaraStructuredContent | null;
  plain_text_content: string | null;
  quality_score: number | null;
  evidence_confidence_score: number | null;
  safeguarding_level: "none" | "low" | "medium" | "high";
  regulation_relevance: string[];
  source_ids: string[];
  created_by: string;
  reviewed_by: string | null;
  approved_by: string | null;
  committed_by: string | null;
  rejected_by: string | null;
  created_at: string;
  submitted_for_review_at: string | null;
  reviewed_at: string | null;
  approved_at: string | null;
  committed_at: string | null;
  rejected_at: string | null;
  archived_at: string | null;
  version_number: number;
  filing_cabinet_path: string | null;
  official_record_id: string | null;
  child_voice_present: boolean;
  quality_checks_passed: boolean;
  amendment_reason: string | null;
}

export interface CaraSource {
  id: string;
  home_id: string;
  child_id: string | null;
  staff_id: string | null;
  linked_record_id: string | null;
  linked_record_type: string | null;
  source_type: CaraSourceType;
  title: string;
  summary: string | null;
  content: string;
  extracted_text: string | null;
  source_date: string;
  category: string | null;
  tags: string[];
  confidentiality_level: "standard" | "sensitive" | "restricted";
  approval_status: "approved" | "pending" | "unverified";
  is_sensitive: boolean;
  created_by: string;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

export interface CaraArtifactVersion {
  id: string;
  artifact_id: string;
  version_number: number;
  title: string;
  content: string;
  structured_content: CaraStructuredContent | null;
  change_summary: string;
  changed_by: string;
  changed_at: string;
  previous_version_id: string | null;
}

export interface CaraArtifactReview {
  id: string;
  artifact_id: string;
  reviewer_id: string;
  review_status: "approved" | "rejected" | "changes_requested";
  review_comment: string | null;
  requested_changes: string | null;
  created_at: string;
}

export interface CaraArtifactAction {
  id: string;
  artifact_id: string;
  task_id: string | null;
  action_title: string;
  action_description: string | null;
  assigned_to: string | null;
  due_date: string | null;
  priority: "low" | "medium" | "high" | "urgent";
  status: "pending" | "in_progress" | "completed" | "overdue";
  escalation_level: number;
  created_by: string;
  created_at: string;
  completed_at: string | null;
  reviewed_at: string | null;
}

export interface CaraQualityCheck {
  id: string;
  artifact_id: string;
  evidence_cited: boolean;
  child_voice_considered: boolean;
  risk_considered: boolean;
  safeguarding_considered: boolean;
  regulation_considered: boolean;
  actions_clear: boolean;
  owner_assigned: boolean;
  review_date_set: boolean;
  human_approval_complete: boolean;
  sensitive_language_reviewed: boolean;
  no_unsupported_claims: boolean;
  no_ai_style_filler: boolean;
  dignity_language_passed: boolean;
  overall_passed: boolean;
  issues: string[];
  created_at: string;
}

export interface CaraGap {
  id: string;
  home_id: string;
  child_id: string | null;
  staff_id: string | null;
  gap_type: CaraGapType;
  severity: "low" | "medium" | "high" | "critical";
  title: string;
  description: string;
  recommended_action: string;
  linked_record_id: string | null;
  linked_record_type: string | null;
  status: "open" | "in_progress" | "resolved" | "acknowledged";
  assigned_to: string | null;
  due_date: string | null;
  created_at: string;
  resolved_at: string | null;
}

export interface CaraStudioAuditLog {
  id: string;
  home_id: string;
  actor_id: string;
  action_type: CaraAuditAction;
  artifact_id: string | null;
  source_ids: string[];
  prompt_summary: string | null;
  model_provider: string | null;
  model_name: string | null;
  request_metadata?: Record<string, unknown> | null;
  response_metadata?: Record<string, unknown> | null;
  before_state: Record<string, unknown> | null;
  after_state: Record<string, unknown> | null;
  ip_address: string | null;
  user_agent?: string | null;
  created_at: string;
}

// ── Safeguarding patterns + early warnings ───────────────────────────────────

export type CaraSafeguardingPatternType =
  | "repeat_missing"
  | "repeat_restraint"
  | "escalating_severity"
  | "night_time_cluster"
  | "contextual_safeguarding"
  | "cross_child_trend"
  | "oversight_gap"
  | "unexplained_injury_cluster";

export type CaraPatternSeverity = "low" | "medium" | "high" | "critical";

export interface CaraSafeguardingEvidenceRef {
  source_table: string;
  source_id: string;
  date: string;
  excerpt: string;
}

export interface CaraSafeguardingPattern {
  id: string;
  home_id: string;
  child_id: string | null;
  pattern_type: CaraSafeguardingPatternType;
  title: string;
  description: string;
  severity: CaraPatternSeverity;
  window_start: string;
  window_end: string;
  evidence_refs: CaraSafeguardingEvidenceRef[];
  reflective_prompt: string;
  status: "open" | "acknowledged" | "actioned" | "dismissed";
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  resolution_note: string | null;
  is_ai_draft: boolean;
  detected_at: string;
}

export interface CaraEarlyWarning {
  id: string;
  home_id: string;
  child_id: string | null;
  source_pattern_id: string | null;
  warning_type: CaraSafeguardingPatternType;
  title: string;
  rationale: string;
  severity: CaraPatternSeverity;
  recommended_action: string;
  status: "active" | "acknowledged" | "escalated" | "closed";
  acknowledged_by: string | null;
  acknowledged_at: string | null;
  closed_by: string | null;
  closed_at: string | null;
  closure_note: string | null;
  is_ai_draft: boolean;
  created_at: string;
}

// ── Care Graph ────────────────────────────────────────────────────────────────

export type CaraCareGraphNodeType =
  | "child"
  | "incident"
  | "missing_episode"
  | "restraint"
  | "risk"
  | "behaviour_plan"
  | "care_plan"
  | "professional"
  | "family_member"
  | "key_worker"
  | "placement"
  | "safeguarding_pattern"
  | "early_warning"
  | "trigger"
  | "protective_factor"
  | "incident_cluster";

export type CaraCareGraphEdgeType =
  | "involves"
  | "caused_by"
  | "escalated_from"
  | "mitigates"
  | "relates_to"
  | "witnessed"
  | "triggered_by"
  | "protects"
  | "managed_by"
  | "evidences"
  | "follows"
  | "preceded_by"
  | "linked_to";

export interface CaraCareGraphNode {
  id: string;
  home_id: string;
  child_id: string | null;
  node_type: CaraCareGraphNodeType;
  label: string;
  description: string | null;
  source_table: string | null;
  source_id: string | null;
  metadata: Record<string, unknown> | null;
  severity: CaraPatternSeverity | null;
  occurred_at: string | null;
  is_ai_draft: boolean;
  created_at: string;
}

export interface CaraCareGraphEdge {
  id: string;
  home_id: string;
  from_node_id: string;
  to_node_id: string;
  edge_type: CaraCareGraphEdgeType;
  weight: number;
  rationale: string | null;
  is_ai_draft: boolean;
  created_at: string;
}

export interface CaraCareGraphSnapshot {
  home_id: string;
  child_id: string | null;
  generated_at: string;
  nodes: CaraCareGraphNode[];
  edges: CaraCareGraphEdge[];
  summary: {
    node_counts: Record<string, number>;
    edge_counts: Record<string, number>;
    total_nodes: number;
    total_edges: number;
  };
}

// ── Formulations & Decision Support ───────────────────────────────────────────

export type CaraFormulationFactorType =
  | "predisposing"
  | "precipitating"
  | "perpetuating"
  | "protective";

export interface CaraFormulationFactor {
  factor_type: CaraFormulationFactorType;
  label: string;
  detail: string;
  evidence_refs: CaraSafeguardingEvidenceRef[];
  confidence: number; // 0..1
}

export type CaraFormulationStatus =
  | "ai_draft"
  | "in_review"
  | "approved"
  | "superseded"
  | "rejected";

export interface CaraFormulation {
  id: string;
  home_id: string;
  child_id: string;
  title: string;
  narrative: string;
  factors: CaraFormulationFactor[];
  hypotheses: string[];
  recommended_focus: string[];
  source_pattern_ids: string[];
  source_warning_ids: string[];
  source_risk_ids: string[];
  status: CaraFormulationStatus;
  is_ai_draft: boolean;
  generated_at: string;
  approved_by: string | null;
  approved_at: string | null;
  reviewer_note: string | null;
  superseded_by: string | null;
}

export type CaraDecisionPriority = "p1" | "p2" | "p3" | "p4";
export type CaraDecisionStatus =
  | "ai_draft"
  | "accepted"
  | "modified"
  | "deferred"
  | "rejected"
  | "completed";

export type CaraDecisionAction =
  | "convene_strategy_meeting"
  | "trigger_reg40_notification"
  | "request_la_review"
  | "review_risk_assessment"
  | "review_behaviour_plan"
  | "schedule_keywork_session"
  | "increase_supervision"
  | "request_clinical_input"
  | "convene_team_around_child"
  | "review_placement_plan"
  | "audit_oversight_gap"
  | "trigger_lessons_learned"
  | "schedule_management_oversight"
  | "request_advocate"
  | "review_contextual_safeguarding";

export interface CaraDecisionRecommendation {
  id: string;
  home_id: string;
  child_id: string | null;
  formulation_id: string | null;
  source_pattern_ids: string[];
  source_warning_ids: string[];
  action: CaraDecisionAction;
  title: string;
  rationale: string;
  expected_impact: string;
  priority: CaraDecisionPriority;
  confidence: number;
  status: CaraDecisionStatus;
  is_ai_draft: boolean;
  generated_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  due_date: string | null;
}

export interface CaraDecisionSupportSnapshot {
  home_id: string;
  child_id: string | null;
  generated_at: string;
  formulations: CaraFormulation[];
  recommendations: CaraDecisionRecommendation[];
  summary: {
    formulations: number;
    recommendations: number;
    p1: number;
    p2: number;
    p3: number;
    p4: number;
    high_confidence: number;
  };
}

// ── Regulation 45 Live Evidence Bank ──────────────────────────────────────────

export type CaraReg45Theme =
  | "quality_of_care"
  | "safeguarding"
  | "leadership_management"
  | "education"
  | "health"
  | "contact_with_family"
  | "complaints_voice"
  | "workforce"
  | "accommodation"
  | "outcomes";

export const CARA_REG45_THEME_LABELS: Record<CaraReg45Theme, string> = {
  quality_of_care: "Quality of Care",
  safeguarding: "Safeguarding",
  leadership_management: "Leadership & Management",
  education: "Education",
  health: "Health & Wellbeing",
  contact_with_family: "Contact with Family",
  complaints_voice: "Complaints & Children's Voice",
  workforce: "Workforce",
  accommodation: "Accommodation",
  outcomes: "Outcomes for Children",
};

export type CaraReg45EvidenceSentiment = "concern" | "positive" | "neutral";

export type CaraReg45EvidenceStatus =
  | "ai_draft"
  | "accepted"
  | "deferred"
  | "rejected"
  | "included_in_report";

export interface CaraReg45EvidenceItem {
  id: string;
  home_id: string;
  child_id: string | null;
  theme: CaraReg45Theme;
  title: string;
  summary: string;
  severity: CaraPatternSeverity | "positive";
  sentiment: CaraReg45EvidenceSentiment;
  source_type: CaraSourceType;
  source_table: string;
  source_id: string;
  occurred_at: string;
  period_start: string;
  period_end: string;
  status: CaraReg45EvidenceStatus;
  is_ai_draft: boolean;
  generated_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  included_in_report_id: string | null;
}

export interface CaraReg45Snapshot {
  home_id: string;
  period_start: string;
  period_end: string;
  generated_at: string;
  themes: Record<CaraReg45Theme, CaraReg45EvidenceItem[]>;
  summary: {
    total: number;
    ai_draft: number;
    accepted: number;
    deferred: number;
    rejected: number;
    included_in_report: number;
    by_theme: Record<CaraReg45Theme, number>;
    concerns: number;
    positives: number;
  };
}

// ── Annex A Live Snapshot ─────────────────────────────────────────────────────

export type CaraAnnexASectionKey =
  | "section_1"
  | "section_2"
  | "section_3"
  | "section_4"
  | "section_5"
  | "section_6"
  | "section_7"
  | "section_8"
  | "section_9";

export const CARA_ANNEX_A_SECTIONS: { key: CaraAnnexASectionKey; label: string; weight: number }[] = [
  { key: "section_1", label: "Section 1 — Details of the home", weight: 5 },
  { key: "section_2", label: "Section 2 — Children and young people", weight: 20 },
  { key: "section_3", label: "Section 3 — Staffing", weight: 15 },
  { key: "section_4", label: "Section 4 — Incidents and notifications", weight: 15 },
  { key: "section_5", label: "Section 5 — Complaints and representations", weight: 10 },
  { key: "section_6", label: "Section 6 — Missing episodes", weight: 10 },
  { key: "section_7", label: "Section 7 — Physical interventions / restraints", weight: 10 },
  { key: "section_8", label: "Section 8 — Regulation 44 visits", weight: 10 },
  { key: "section_9", label: "Section 9 — Regulation 45 reports", weight: 5 },
];

export type CaraAnnexAReadiness = "green" | "amber" | "red";

export interface CaraAnnexASectionReading {
  key: CaraAnnexASectionKey;
  label: string;
  weight: number;
  record_count: number;
  gap_count: number;
  stale_count: number;
  readiness: CaraAnnexAReadiness;
  issues: string[];
  notes: string;
}

export type CaraAnnexASnapshotStatus = "draft" | "locked";

export interface CaraAnnexASnapshot {
  id: string;
  home_id: string;
  period_start: string;
  period_end: string;
  generated_at: string;
  status: CaraAnnexASnapshotStatus;
  readiness_score: number | null;
  overall_readiness: CaraAnnexAReadiness;
  sections: CaraAnnexASectionReading[];
  total_gaps: number;
  total_stale: number;
  locked_by: string | null;
  locked_at: string | null;
  lock_note: string | null;
}

// ── Regulation 45 Report Builder ──────────────────────────────────────────────

export type CaraReg45ReportStatus = "draft" | "in_review" | "approved" | "locked";

export interface CaraReg45ReportSection {
  theme: CaraReg45Theme;
  label: string;
  narrative: string;
  evidence_item_ids: string[];
  themes_covered: string[];
  concerns: number;
  positives: number;
}

export interface CaraReg45Report {
  id: string;
  home_id: string;
  period_start: string;
  period_end: string;
  status: CaraReg45ReportStatus;
  generated_at: string;
  generated_by: string;
  title: string;
  executive_summary: string;
  sections: CaraReg45ReportSection[];
  evidence_item_ids: string[];
  total_evidence: number;
  total_concerns: number;
  total_positives: number;
  reviewed_by: string | null;
  reviewed_at: string | null;
  review_note: string | null;
  approved_by: string | null;
  approved_at: string | null;
  locked_by: string | null;
  locked_at: string | null;
  lock_note: string | null;
}

// ── Suggested Records (commit queue) ──────────────────────────────────────────
//
// Cara proposes a record. A human edits if needed, and an authorised human
// commits it to the official record. Until commit, the suggestion has no
// statutory weight. Once committed, an immutable CaraCommittedRecord row
// is the record of truth in this in-memory backend (in production this
// writes to the appropriate domain table).

export type CaraSuggestedRecordType =
  | "daily_log_summary"
  | "reflection"
  | "keywork_summary"
  | "behaviour_note"
  | "risk_update"
  | "care_plan_update"
  | "incident_summary"
  | "exploitation_screening";

export type CaraSuggestedRecordStatus =
  | "pending"
  | "committed"
  | "rejected"
  | "superseded";

export const CARA_SUGGESTED_RECORD_LABELS: Record<CaraSuggestedRecordType, string> = {
  daily_log_summary: "Daily log summary",
  reflection: "Reflection",
  keywork_summary: "Keywork summary",
  behaviour_note: "Behaviour note",
  risk_update: "Risk assessment update",
  care_plan_update: "Care plan update",
  incident_summary: "Incident summary",
  exploitation_screening: "Exploitation screening prompt",
};

export interface CaraSuggestedSourceRef {
  type: string;
  id: string;
  label: string;
}

export interface CaraSuggestedRecord {
  id: string;
  home_id: string;
  child_id: string | null;
  record_type: CaraSuggestedRecordType;
  target_label: string;
  suggested_title: string;
  suggested_body: string;
  suggested_fields: Record<string, string | number | boolean | null>;
  source_evidence: CaraSuggestedSourceRef[];
  status: CaraSuggestedRecordStatus;
  generated_at: string;
  generated_by: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  committed_record_id: string | null;
  committed_at: string | null;
  edits_count: number;
}

export interface CaraCommittedRecord {
  id: string;
  suggested_record_id: string;
  home_id: string;
  child_id: string | null;
  record_type: CaraSuggestedRecordType;
  target_label: string;
  title: string;
  body: string;
  fields: Record<string, string | number | boolean | null>;
  committed_by: string;
  committed_at: string;
  commit_note: string | null;
  // Versioning (Milestone 13). Original commits have version 1,
  // previous_version_id null and is_current_version true.
  version: number;
  previous_version_id: string | null;
  is_current_version: boolean;
  amended_by: string | null;
  amended_at: string | null;
  amendment_reason: string | null;
  amendment_requires_manager_review: boolean;
  amendment_acknowledged_by: string | null;
  amendment_acknowledged_at: string | null;
}

// ── Management Oversight Queue (Milestone 14) ─────────────────────────────────

export type ManagerOversightItemKind =
  | "pending_suggestion"
  | "amendment_review"
  | "returned_record";

export type ManagerOversightSeverity = "high" | "medium" | "low";

export interface ManagerOversightItem {
  id: string;
  kind: ManagerOversightItemKind;
  home_id: string;
  child_id: string | null;
  title: string;
  summary: string;
  severity: ManagerOversightSeverity;
  is_safeguarding_sensitive: boolean;
  created_at: string;
  source_id: string;
  source_label: string;
  link_href: string;
  age_hours: number;
}

export interface ManagerOversightQueue {
  home_id: string;
  generated_at: string;
  total: number;
  high: number;
  medium: number;
  low: number;
  items: ManagerOversightItem[];
}

// ── Reg 40 Triage (Milestone 15) ──────────────────────────────────────────────
//
// Regulation 40 of the Children's Homes (England) Regulations 2015 sets out
// notifiable events the registered person must report to Ofsted. The triage
// queue surfaces care events that may require a Reg 40 notification so that
// an authorised human can decide whether to notify, dismiss or escalate.

export type Reg40TriageStatus =
  | "pending"
  | "notified"
  | "dismissed"
  | "escalated";

export type Reg40SuggestedCategory =
  | "child_protection_concern"
  | "serious_illness_or_accident"
  | "death_of_child"
  | "child_missing"
  | "police_involvement"
  | "serious_incident"
  | "allegation_against_staff"
  | "other";

export interface CaraReg40Triage {
  id: string;
  home_id: string;
  child_id: string | null;
  source_event_id: string;
  source_category: string;
  source_title: string;
  source_event_date: string;
  suggested_category: Reg40SuggestedCategory;
  reasoning: string;
  status: Reg40TriageStatus;
  created_at: string;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
  notification_ref: string | null;
}

// ── Home Dynamics ─────────────────────────────────────────────────────────────

export type CaraIndicatorStatus = "green" | "amber" | "red";

export interface CaraHomeDynamicsIndicator {
  key: string;
  label: string;
  value: number | string;
  status: CaraIndicatorStatus;
  detail: string;
}

export interface CaraHomeDynamicsSnapshot {
  id: string;
  home_id: string;
  snapshot_date: string;
  window_days: number;
  window_start: string;
  window_end: string;

  incidents_total: number;
  incidents_high_severity: number;
  incidents_open: number;
  incidents_oversight_outstanding: number;

  restraints_total: number;
  missing_episodes_total: number;
  missing_episodes_active: number;

  shifts_scheduled: number;
  shifts_completed: number;
  shifts_no_show: number;
  shifts_cancelled: number;
  staffing_stability_pct: number;

  tasks_overdue: number;

  overall_status: CaraIndicatorStatus;
  indicators: CaraHomeDynamicsIndicator[];
  narrative_summary: string;

  generated_by: string;
  generated_at: string;
  is_ai_draft: boolean;
}

// ── Request / response types ──────────────────────────────────────────────────

export interface CaraGenerationRequest {
  artifact_type: CaraArtifactType;
  title: string;
  child_id: string | null;
  /** Optional: when omitted the server assigns the session tenant home (tenantHomeId()). */
  home_id?: string;
  staff_id: string | null;
  incident_id: string | null;
  linked_record_id: string | null;
  linked_record_type: string | null;
  framework: CaraFramework;
  tone: CaraTone;
  creative_mode: CaraCreativeMode;
  source_ids: string[];
  additional_context: string;
  requested_by: string;
  date_range_from: string | null;
  date_range_to: string | null;
}

export interface CaraGenerationResult {
  artifact: CaraArtifact;
  sources_used: CaraSource[];
  gaps_detected: CaraGap[];
  model_used: string;
  is_stub: boolean;
}

export interface CaraQuickActionContext {
  record_type: CaraSourceType;
  /** The record this action is about. Omitted when the action is about the
   *  home itself rather than one record — the button then uses the session's
   *  home. Call sites used to pass the seed id "home_oak" for both. */
  record_id?: string;
  child_id?: string;
  home_id?: string;
  title?: string;
  summary?: string;
}

// ── API response wrappers ─────────────────────────────────────────────────────

export interface CaraArtifactListResponse {
  data: CaraArtifact[];
  meta: {
    total: number;
    draft: number;
    in_review: number;
    approved: number;
    committed: number;
  };
}

export interface CaraSourceListResponse {
  data: CaraSource[];
  meta: { total: number };
}

export interface CaraGapListResponse {
  data: CaraGap[];
  meta: {
    total: number;
    critical: number;
    high: number;
    open: number;
  };
}

// ── Backward-compatible aliases ──────────────────────────────────────────────
// Pages under /cara-studio use the older naming convention.
// These aliases keep them compiling without touching every import.

/** @deprecated Use CaraArtifactType */
export type CaraStudioArtifactType = CaraArtifactType;
/** @deprecated Use CaraFramework */
export type CaraStudioFramework = CaraFramework;
/** @deprecated Use CaraTone */
export type CaraStudioTone = CaraTone;
/** @deprecated Use CaraArtifact */
export type CaraStudioArtifact = CaraArtifact;
/** @deprecated Use CaraQualityCheck */
export type CaraStudioQualityCheck = CaraQualityCheck;
/** @deprecated Use CaraGap */
export type CaraStudioGap = CaraGap;
/** @deprecated Use CaraSourceType */
export type CaraStudioSourceType = CaraSourceType;
/** @deprecated Use CaraGapType */
export type CaraStudioGapType = CaraGapType;

/** @deprecated Use CARA_ARTIFACT_TYPE_LABELS */
export const ARTIFACT_TYPE_LABELS = CARA_ARTIFACT_TYPE_LABELS;
/** @deprecated Use CARA_STATUS_LABELS */
export const STATUS_LABELS = CARA_STATUS_LABELS;
/** @deprecated Use CARA_FRAMEWORK_LABELS */
export const FRAMEWORK_LABELS = CARA_FRAMEWORK_LABELS;
/** @deprecated Use CARA_TONE_LABELS */
export const TONE_LABELS = CARA_TONE_LABELS;
/** @deprecated Use CARA_SOURCE_TYPE_LABELS */
export const SOURCE_TYPE_LABELS = CARA_SOURCE_TYPE_LABELS;

/** @deprecated Derive from Object.keys(CARA_ARTIFACT_TYPE_LABELS) */
export const CARA_STUDIO_ARTIFACT_TYPES = Object.keys(
  CARA_ARTIFACT_TYPE_LABELS,
) as CaraArtifactType[];
/** @deprecated Derive from Object.keys(CARA_FRAMEWORK_LABELS) */
export const CARA_STUDIO_FRAMEWORKS = Object.keys(
  CARA_FRAMEWORK_LABELS,
) as CaraFramework[];
/** @deprecated Derive from Object.keys(CARA_TONE_LABELS) */
export const CARA_STUDIO_TONES = Object.keys(
  CARA_TONE_LABELS,
) as CaraTone[];
/** @deprecated Derive from Object.keys(CARA_SOURCE_TYPE_LABELS) */
export const CARA_STUDIO_SOURCE_TYPES = Object.keys(
  CARA_SOURCE_TYPE_LABELS,
) as CaraSourceType[];

// ── Cara Studio service-layer row types ──────────────────────────────────────
// These mirror the `aria_studio_*` tables (see migration 019) and are the live
// shapes produced by `src/lib/cara-studio/*.service.ts` and served by the
// `/api/cara-studio/*` routes. They are a separate, flat DB-row family — NOT the
// same as the structured `Cara*` intelligence-engine snapshots above (e.g.
// `CaraEarlyWarning`, `CaraSafeguardingPattern`, `CaraHomeDynamicsSnapshot`),
// which carry different fields. Do not collapse the two.

/** Source row as stored in `aria_studio_sources` (content/created_by nullable). */
export interface CaraStudioSource {
  id: string;
  home_id: string;
  child_id: string | null;
  staff_id: string | null;
  linked_record_id: string | null;
  linked_record_type: string | null;
  source_type: CaraSourceType;
  title: string | null;
  summary: string | null;
  content: string | null;
  extracted_text: string | null;
  source_date: string | null;
  category: string | null;
  tags: string[];
  confidentiality_level: "standard" | "sensitive" | "restricted";
  approval_status: "approved" | "pending" | "unverified";
  is_sensitive: boolean;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  archived_at: string | null;
}

/** Evidence-quality confidence band (subset of `CaraEvidenceLevel`). */
export type CaraStudioConfidenceLevel =
  | "high"
  | "medium"
  | "low"
  | "unverified"
  | "missing";

/** Row as stored in `aria_studio_evidence_assessments`. */
export interface CaraStudioEvidenceAssessment {
  id: string;
  source_id: string;
  relevance_score: number;
  recency_score: number;
  reliability_score: number;
  approval_score: number;
  corroboration_score: number;
  child_voice_score: number;
  contradiction_score: number;
  overall_confidence_score: number;
  evidence_level: CaraStudioConfidenceLevel;
  assessment_notes: string;
  created_at: string;
}

/** Contradiction categories surfaced by the contradiction service. */
export type CaraStudioContradictionType =
  | "risk_level_mismatch"
  | "behaviour_description_conflict"
  | "date_inconsistency"
  | "fact_conflict";

/** Row as stored in `aria_studio_contradictions`. */
export interface CaraStudioContradiction {
  id: string;
  home_id: string;
  child_id: string | null;
  source_a_id: string | null;
  source_b_id: string | null;
  contradiction_type: CaraStudioContradictionType | string;
  description: string | null;
  severity: CaraPatternSeverity;
  recommended_review_action: string | null;
  status: "open" | "resolved" | "dismissed";
  reviewed_by: string | null;
  reviewed_at: string | null;
  created_at: string;
}

/** Early-warning categories produced by the early-warning service. */
export type CaraStudioWarningType =
  | "child_risk"
  | "home_risk"
  | "staffing_risk"
  | "compliance_risk"
  | "safeguarding_risk"
  | "placement_stability_risk"
  | "education_risk"
  | "recording_quality_risk";

/** Row as stored in `aria_studio_early_warnings` (distinct from `CaraEarlyWarning`). */
export interface CaraStudioEarlyWarning {
  id: string;
  home_id: string;
  child_id: string | null;
  staff_id: string | null;
  warning_type: CaraStudioWarningType;
  risk_level: string;
  title: string;
  description: string | null;
  indicators: unknown[];
  confidence_score: number | null;
  recommended_action: string | null;
  status: string;
  created_at: string;
  reviewed_at: string | null;
  resolved_at: string | null;
}

/** Safeguarding-pattern categories produced by the safeguarding-pattern service. */
export type CaraStudioSafeguardingPatternType =
  | "missing_episode_escalation"
  | "exploitation_indicator"
  | "online_safety_risk"
  | "peer_on_peer_concern"
  | "self_harm_escalation"
  | "substance_misuse_pattern"
  | "concerning_contact"
  | "isolation_increase"
  | "emotional_deterioration"
  | "allegation_pattern"
  | "staff_practice_drift"
  | "education_refusal_escalation";

/** Row as stored in `aria_studio_safeguarding_patterns` (distinct from `CaraSafeguardingPattern`). */
export interface CaraStudioSafeguardingPattern {
  id: string;
  home_id: string;
  child_id: string | null;
  pattern_type: CaraStudioSafeguardingPatternType;
  risk_level: string;
  title: string;
  description: string | null;
  indicators: unknown[];
  evidence_source_ids: string[];
  recommended_actions: unknown[];
  status: string;
  created_at: string;
  reviewed_at: string | null;
  resolved_at: string | null;
}

/** Row as stored in `aria_studio_home_dynamics`. */
export interface CaraStudioHomeDynamics {
  id?: string;
  home_id: string;
  snapshot_date: string;
  summary: string;
  emotional_climate: string;
  incident_count: number;
  missing_episode_count: number;
  restraint_count: number;
  complaint_count: number;
  staff_absence_count: number;
  agency_staff_count: number;
  education_concerns_count: number;
  safeguarding_alerts_count: number;
  overdue_actions_count: number;
  risk_level: string;
  recommended_manager_focus: string;
  data: Record<string, unknown>;
  created_at?: string;
}

/** Node types used by the Cara Studio care-graph service. */
export type CaraStudioNodeType =
  | "child"
  | "incident"
  | "risk"
  | "plan"
  | "safeguarding_concern"
  | "training_need"
  | "management_decision"
  | "review"
  | "protective_factor"
  | "evidence";

/** Edge relationship types used by the Cara Studio care-graph service. */
export type CaraStudioEdgeRelationshipType =
  | "relates_to"
  | "caused_by"
  | "reduces_risk_of"
  | "evidenced_by"
  | "linked_to"
  | string;

/** Node row as stored in `aria_studio_care_graph_nodes`. */
export interface CaraStudioCareGraphNode {
  id: string;
  home_id: string;
  node_type: CaraStudioNodeType;
  linked_record_id: string | null;
  linked_record_type: string | null;
  label: string;
  summary: string | null;
  metadata: Record<string, unknown>;
  created_at: string;
  updated_at: string;
}

/** Edge row as stored in `aria_studio_care_graph_edges`. */
export interface CaraStudioCareGraphEdge {
  id: string;
  from_node_id: string;
  to_node_id: string;
  relationship_type: CaraStudioEdgeRelationshipType;
  strength: number;
  evidence_source_id: string | null;
  confidence_score: number;
  created_at: string;
  updated_at: string;
}

/** Row as stored in `aria_studio_formulations`. */
export interface CaraStudioFormulation {
  id: string;
  home_id: string;
  child_id: string;
  title: string;
  presenting_behaviour: string | null;
  possible_unmet_need: string | null;
  trauma_link: string | null;
  attachment_considerations: string | null;
  triggers: unknown[];
  protective_factors: unknown[];
  relational_strengths: unknown[];
  staff_response_patterns: unknown[];
  what_helps: string | null;
  what_escalates: string | null;
  therapeutic_hypothesis: string | null;
  recommended_intervention: string | null;
  review_date: string | null;
  evidence_source_ids: string[];
  created_by: string;
  approved_by: string | null;
  created_at: string;
  approved_at: string | null;
}

/** Row as stored in `aria_studio_decision_support` (distinct from `CaraDecisionSupportSnapshot`). */
export interface CaraStudioDecisionSupport {
  id: string;
  home_id: string;
  decision_context: string;
  child_id: string | null;
  staff_id: string | null;
  known_facts: unknown[];
  unknowns: unknown[];
  risks: unknown[];
  options: unknown[];
  pros_cons: unknown[];
  child_impact: string | null;
  staff_impact: string | null;
  compliance_impact: string | null;
  recommended_next_steps: unknown[];
  evidence_needed: unknown[];
  decision_made_by: string | null;
  decision_recorded_at: string | null;
  created_at: string;
}

/** Review decision applied to a Cara Studio artifact via the approval workflow. */
export type CaraStudioReviewStatus =
  | "approved"
  | "rejected"
  | "changes_requested";

/** Generation request accepted by the Cara Studio generation service. */
export interface CaraStudioGenerateRequest {
  artifact_type: CaraArtifactType;
  child_id?: string | null;
  home_id?: string | null;
  staff_id?: string | null;
  incident_id?: string | null;
  framework?: CaraFramework;
  tone?: CaraTone;
  creative_mode?: CaraCreativeMode;
  source_ids?: string[];
  additional_context?: string;
}

/** Artifact-to-source provenance row as stored in `aria_studio_artifact_sources`. */
export interface CaraStudioArtifactSource {
  id: string;
  artifact_id: string;
  source_id: string;
  relevance_reason: string | null;
  confidence_level: CaraStudioConfidenceLevel | string;
  confidence_score: number | null;
  source_strength: string | null;
  is_primary_evidence: boolean;
  is_child_voice: boolean;
  is_contradicted: boolean;
  created_at: string;
}

/** Response returned by the Cara Studio generation service (distinct from `CaraGenerationResult`). */
export interface CaraStudioGenerateResponse {
  artifact: CaraStudioArtifact;
  sources_used: CaraStudioArtifactSource[];
  quality_check: CaraStudioQualityCheck | null;
  gaps_found: CaraStudioGap[];
  contradictions_found: CaraStudioContradiction[];
  safeguarding_alerts: CaraStudioSafeguardingPattern[];
}
