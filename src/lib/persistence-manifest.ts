// ══════════════════════════════════════════════════════════════════════════════
// CARA — PERSISTENCE MANIFEST
//
// The honest, single source of truth for "what survives a redeploy?".
// Rendered on /data-persistence and returned by /api/v1/system/persistence.
// Two modes:
//   • Demo (Supabase off): everything runs on the seeded in-memory store —
//     fast, safe, resets on redeploy/instance recycle.
//   • Durable (Supabase on): entities marked `write_through: true` are stored
//     before anybody is told they are saved, and read back from there.
//
// Keep this list TRUTHFUL — a wrong "true" here is worse than a gap. Tables are
// separated by " / ", and the test checks that a migration creates each of them.
//
// AND KEEP IT COMPLETE. This manifest was the selection rule for the July lean
// baseline ("the tables a live tenant persists to"). The intelligence layer was
// built in May to write to Supabase directly — bypassing the dal — but was never
// added here, so the baseline dropped its 14 tables and every one of its routes
// answered 503 on the first live tenant. A route that calls
// createServerClient().from(...) persists, whether or not it goes through the
// dal, and belongs in this list. scripts/check-storage-migrations.js is the
// ratchet that catches a table with no migration; nothing catches a table with
// no manifest entry except a reader of this file.
// ══════════════════════════════════════════════════════════════════════════════

export interface PersistenceEntry {
  entity: string;
  area: "Care records" | "Safeguarding & incidents" | "Workforce & comms" | "Home & compliance" | "Cara Studio & AI" | "Intelligence layer" | "Recruitment" | "System";
  write_through: boolean;
  table: string | null;
  audit_trail: string;
  note?: string;
}

export const PERSISTENCE_MANIFEST: PersistenceEntry[] = [
  // ── Care records ──
  { entity: "Care Events, and the records each one creates", area: "Care records", write_through: true, table: "care_events / care_event_routes / care_event_jobs", audit_trail: "care_event_audit_log: every step, with who and when", note: "A verified entry is locked; a correction is a new version and the original stays. Each record it creates is stored once, however often it is retried" },
  { entity: "Daily logs", area: "Care records", write_through: true, table: "daily_log_entries", audit_trail: "Author and time on every entry, plus the audit log" },
  { entity: "Child daily summaries", area: "Care records", write_through: true, table: "child_daily_summaries", audit_trail: "Made from the day's Care Events" },
  { entity: "Young people profiles", area: "Care records", write_through: true, table: "young_people", audit_trail: "Audit log: what changed, who and when" },
  { entity: "Chronologies", area: "Care records", write_through: true, table: "chronology_entries", audit_trail: "Author and time on every entry" },
  { entity: "Medications (MAR)", area: "Care records", write_through: true, table: "medications / medication_administrations", audit_trail: "Who gave it, who checked it, and when" },
  { entity: "Key work sessions", area: "Care records", write_through: true, table: "cs_key_work_sessions", audit_trail: "Author and time on every entry" },
  { entity: "Education records", area: "Care records", write_through: true, table: "cs_education_events", audit_trail: "Author and time on every entry" },
  { entity: "Care forms", area: "Care records", write_through: true, table: "care_forms", audit_trail: "Submitted, returned and approved by whom, and when" },
  { entity: "Handovers", area: "Care records", write_through: true, table: "handovers", audit_trail: "Author, and who has acknowledged it" },
  { entity: "Night welfare checks", area: "Care records", write_through: true, table: "welfare_check_rounds", audit_trail: "Who did the round and when" },
  { entity: "Tasks & actions", area: "Care records", write_through: true, table: "tasks", audit_trail: "Status changes with actor + completion sign-off" },
  { entity: "Calendar events (meetings/appointments)", area: "Care records", write_through: true, table: "calendar_events", audit_trail: "Create/reschedule/cancel + attendees + linked tasks on the row", note: "Only the calendar's own events persist here; all other calendar items are projected live from their source tables (capture once)" },
  { entity: "Every other form (complaints, care plans, family contact, outcomes, activities, visitors and the rest)", area: "Care records", write_through: true, table: "generic_records", audit_trail: "Author and time on every record; changes in the audit log", note: "One table, each record filed under its form's name and, where it is about a child, under that child" },

  // ── Safeguarding & incidents ──
  { entity: "Incidents", area: "Safeguarding & incidents", write_through: true, table: "incidents", audit_trail: "Manager oversight fields + linked records" },
  { entity: "Missing from care episodes", area: "Safeguarding & incidents", write_through: true, table: "missing_episodes", audit_trail: "Author and time, plus the audit log" },
  { entity: "Events Ofsted may need to know about (Regulation 40)", area: "Safeguarding & incidents", write_through: true, table: "cs_notifiable_events", audit_trail: "Who decided, when, and the reason", note: "Cara records that Ofsted was told. It never contacts Ofsted itself" },
  { entity: "Incident Mode sessions & timelines", area: "Safeguarding & incidents", write_through: true, table: "incident_sessions / incident_timeline_entries", audit_trail: "What was said, what Cara made of it and the final wording are all kept" },
  { entity: "Recording reviews, restorative & reflections", area: "Safeguarding & incidents", write_through: true, table: "cara_recording_reviews / restorative_conversations / post_incident_reflections", audit_trail: "Manager-review fields on each row" },

  // ── Workforce & comms ──
  { entity: "Staff records", area: "Workforce & comms", write_through: true, table: "staff_members", audit_trail: "Audit log: what changed, who and when" },
  { entity: "Rota, clocking in and out, and shift swaps", area: "Workforce & comms", write_through: true, table: "shifts / shift_swaps / sign_in_verifications", audit_trail: "Who, where, how and when" },
  { entity: "Leave", area: "Workforce & comms", write_through: true, table: "leave_requests", audit_trail: "Who asked, who decided, and when" },
  { entity: "Supervision and training", area: "Workforce & comms", write_through: true, table: "supervisions / training_records", audit_trail: "Author and time, plus the audit log" },
  { entity: "Expenses", area: "Workforce & comms", write_through: true, table: "expenses", audit_trail: "Who claimed, who decided, and when" },
  { entity: "HR letters, process checks, vetting and cases", area: "Workforce & comms", write_through: true, table: "hr_letters / hr_process_guardian_reviews / hr_safer_recruitment / hr_staff_profiles / hr_cases / hr_case_chronology", audit_trail: "hr_audit_log: every step, with who and when" },
  { entity: "Comms Centre (channels, messages, receipts)", area: "Workforce & comms", write_through: true, table: "comms_channels / comms_messages / comms_message_receipts", audit_trail: "Message governance + receipt trail" },
  { entity: "Emergency alerts", area: "Workforce & comms", write_through: true, table: "emergency_alerts", audit_trail: "Trigger + acknowledgement trail" },
  { entity: "Reflective supervision records", area: "Workforce & comms", write_through: true, table: "reflective_supervisions", audit_trail: "Wellbeing, themes and sign-off fields on the row" },

  // ── Home & compliance ──
  { entity: "Documents, and who has read or signed them", area: "Home & compliance", write_through: true, table: "documents / document_read_receipts", audit_trail: "Who uploaded, read and signed, and when" },
  { entity: "Repairs, buildings and vehicles, and their checks", area: "Home & compliance", write_through: true, table: "maintenance_items / buildings / building_checks / vehicles / vehicle_checks", audit_trail: "Who checked what, and when" },
  { entity: "Audits", area: "Home & compliance", write_through: true, table: "qa_audits", audit_trail: "Who recorded the result, and when" },
  { entity: "Evidence suggested for Regulation 45 and Annex A", area: "Home & compliance", write_through: true, table: "reg45_evidence_queue / annex_a_evidence_queue", audit_trail: "Suggested by Cara, decided by a manager: both are kept" },
  { entity: "Filing cabinet", area: "Home & compliance", write_through: true, table: "generic_records", audit_trail: "What was filed, from which record" },
  { entity: "Inspection history", area: "Home & compliance", write_through: true, table: "inspection_history", audit_trail: "Author and time on every entry" },
  { entity: "Home details, branding, alert choices, roles and leave entitlement", area: "Home & compliance", write_through: false, table: null, audit_trail: "Nothing is changed here", note: "The screens show these. They can't be changed in Cara yet" },

  // ── Cara Studio & AI ──
  { entity: "Cara Studio outputs and what managers decided about them", area: "Cara Studio & AI", write_through: true, table: "cara_studio_outputs", audit_trail: "Guardrail flags, reviewed_by / reviewed_at / note on the row; no self-approval (DB constraint)" },
  { entity: "Child learning profiles and the resource library", area: "Cara Studio & AI", write_through: true, table: "generic_records", audit_trail: "Author and approver on the record; changes in the audit log" },
  { entity: "Cara AI run log", area: "Cara Studio & AI", write_through: true, table: "cara_ai_runs", audit_trail: "Every generation: who, child, module, flags, model" },
  { entity: "Cara guardrail events", area: "Cara Studio & AI", write_through: true, table: "cara_guardrail_events", audit_trail: "Each flag with severity and action taken" },
  { entity: "Drafts Cara writes for approval, and transcriptions", area: "Cara Studio & AI", write_through: true, table: "cara_requests / cara_outputs / cara_transcriptions", audit_trail: "status + timestamps on the row" },
  { entity: "Questions asked of Cara Intelligence, and its answers", area: "Cara Studio & AI", write_through: false, table: null, audit_trail: "Nothing is kept", note: "An answer is only on screen until somebody checks it and saves it as a record" },
  { entity: "The suspension decision tool and Investigation Builder", area: "Workforce & comms", write_through: false, table: null, audit_trail: "Nothing is kept", note: "They help somebody think. What was decided belongs in the HR case" },

  // ── Recruitment ──
  { entity: "Safer-recruitment candidates & checks", area: "Recruitment", write_through: true, table: "candidate_profiles / candidate_checks", audit_trail: "Recruitment audit entries on every action" },
  { entity: "Referee submissions & secure links", area: "Recruitment", write_through: true, table: "candidate_references", audit_trail: "Token lifecycle (hash only), IP + user-agent + timestamp on submission, verification outcome" },
  { entity: "Conditional offers and the recruitment audit trail", area: "Recruitment", write_through: true, table: "generic_records", audit_trail: "Every link issued, reference received, check verified, reminder synced and decision recorded" },

  // ── System ──
  { entity: "Sensitive-action audit log", area: "System", write_through: true, table: "cs_audit_log / audit_log", audit_trail: "Added to, never changed: what was done, to which record, by whom, and when" },
  { entity: "Platform customers (Cara HQ)", area: "System", write_through: true, table: "organisations", audit_trail: "Provisioning + status changes logged as usage events", note: "Metadata only — HQ never touches children's records" },
  { entity: "Usage metering (Cara HQ)", area: "System", write_through: true, table: "usage_events", audit_trail: "Append-only activity ledger", note: "HQ actions log automatically; app-wide activity wiring is incremental" },
  { entity: "AI usage & cost (Cara HQ)", area: "System", write_through: true, table: "ai_usage", audit_trail: "Per-call feature/model/tokens with estimated cost", note: "Metered at the provider seam — fills whenever AI runs" },
  { entity: "Break-glass grants (Cara HQ)", area: "System", write_through: true, table: "break_glass_grants", audit_trail: "Reason, time-box and revocation on the row", note: "Records intent only — does not open children's records" },

  // ── Intelligence layer (direct Supabase writes, not via the dal) ──
  // Restored to the live schema by 20260918120000_restore_direct_query_tables.
  { entity: "Manager attention items", area: "Intelligence layer", write_through: true, table: "manager_attention_items", audit_trail: "intelligence_audit_log via writeIntelligenceAudit()" },
  { entity: "Smart record links", area: "Intelligence layer", write_through: true, table: "smart_record_links", audit_trail: "suggested_by / approved_by / created_by on the row + intelligence audit" },
  { entity: "Reg 44 independent visitor reports (sections A–Q)", area: "Intelligence layer", write_through: true, table: "reg44_reports / reg44_report_audit", audit_trail: "Append-only reg44_report_audit: created, edited, validated, signed, addendum, edit_refused — with actor and time", note: "Signed reports are locked; the signed snapshot and rendered sections are frozen on the row and later changes go in as addenda" },
  { entity: "Reg 44 visit tracker & actions", area: "Intelligence layer", write_through: true, table: "reg44_reports / reg44_actions", audit_trail: "Responses audited on reg44_report_audit ('responded'); actions carry created_by + timestamps; intelligence audit", note: "A visit IS its A–Q report since the tracker fold; reg44_visits retired (20260918160000)" },
  { entity: "Reg 45 reviews", area: "Intelligence layer", write_through: true, table: "reg45_reviews", audit_trail: "created_by + timestamps; intelligence audit" },
  { entity: "Child progress goals, entries & outcome snapshots", area: "Intelligence layer", write_through: true, table: "child_progress_goals / child_progress_entries / child_outcome_snapshots", audit_trail: "created_by + timestamps; intelligence audit" },
  { entity: "Voice of the child entries & summaries", area: "Intelligence layer", write_through: true, table: "child_voice_entries / voice_summaries / voice_summary_audit_log", audit_trail: "Dedicated voice_summary_audit_log" },
  { entity: "Staff competence records", area: "Intelligence layer", write_through: true, table: "staff_competence_records", audit_trail: "created_by + timestamps; intelligence audit" },
  { entity: "Inspection evidence items", area: "Intelligence layer", write_through: true, table: "inspection_evidence_items", audit_trail: "created_by + timestamps; intelligence audit" },
  { entity: "Incident learning reviews", area: "Intelligence layer", write_through: true, table: "incident_learning_reviews", audit_trail: "created_by + timestamps; intelligence audit" },
  { entity: "The responsible individual's oversight notes", area: "Intelligence layer", write_through: true, table: "ri_oversight_notes", audit_trail: "Author and time on every note + intelligence audit" },
  { entity: "Management oversight reviews, actions & audit", area: "Intelligence layer", write_through: true, table: "oversight_reviews / oversight_actions / oversight_audit_log", audit_trail: "Dedicated oversight_audit_log" },
  { entity: "Quality-ecology scheduled occurrences", area: "Intelligence layer", write_through: true, table: "scheduled_occurrences", audit_trail: "Timestamps on the row", note: "RLS enabled, no policies: service-role reads only" },
  { entity: "Early-access requests", area: "System", write_through: true, table: "early_access_requests", audit_trail: "Timestamps on the row", note: "RLS enabled, no policies: service-role only" },
];

export function persistenceSummary() {
  const total = PERSISTENCE_MANIFEST.length;
  const durable = PERSISTENCE_MANIFEST.filter((e) => e.write_through).length;
  return { total, durable, pending: total - durable };
}
