-- ══════════════════════════════════════════════════════════════════════════════
-- Cara — LIVE RECORDING SAVES
--
-- On a live home a submitted Care Event kept its words but lost everything else:
-- when it happened, the mood score, the "significant" tick, the answers to the
-- evidence questions and the staff signature had no column to go in, and none of
-- the records it is supposed to create (daily log, incident, missing episode,
-- tasks, daily summary, Reg 45 / Annex A suggestions) could be stored, because
-- the code wrote columns that did not exist and relied on duplicate-prevention
-- rules ("on conflict") that had never been created.
--
-- This migration gives those facts somewhere to live and creates those rules.
--
-- It only ADDS: new nullable columns, one new enum value, and indexes. No row is
-- changed or removed, no column is altered, no policy or grant is touched.
--
-- Choices worth knowing:
--   • Every new column that holds something a person observed or decided is
--     NULLABLE WITH NO DEFAULT. Blank means "not recorded" — never "no", "none"
--     or "fine".
--   • missing_risk_level gains 'not_assessed'. A Care Event does not ask for a
--     risk level, and the column is required, so without this the system would
--     have to make one up for a missing child.
--   • The unique indexes are plain, not partial: PostgREST cannot target a
--     partial index in an upsert. Postgres treats NULLs as distinct, so records
--     that did not come from a Care Event are unaffected.
--   • care_event_id is a real foreign key, so a linked record can always be
--     traced back to the entry it came from.
--
-- Applied BY HAND in the Supabase SQL editor; idempotent, one statement per line.
-- Run it BEFORE deploying the code that uses it. If a unique index cannot be
-- built because duplicates already exist, the whole script rolls back and names
-- the duplicate.
--
-- ROLLBACK (loses only what was recorded in the new columns):
--   drop the indexes created below, then
--   alter table <table> drop column <column> for each column added below.
--   The enum value cannot be dropped; it is harmless if unused.
-- ══════════════════════════════════════════════════════════════════════════════

-- ── What staff recorded on the Care Event itself ──────────────────────────────
alter table public.care_events add column if not exists event_date date;
alter table public.care_events add column if not exists event_time time;
alter table public.care_events add column if not exists mood_score integer check (mood_score between 1 and 10);
alter table public.care_events add column if not exists is_significant boolean;
alter table public.care_events add column if not exists evidence_prompts jsonb;
alter table public.care_events add column if not exists staff_signature boolean;
alter table public.care_events add column if not exists staff_signed_at timestamptz;
alter table public.care_events add column if not exists submitted_by text;
alter table public.care_events add column if not exists manager_signature boolean;
alter table public.care_events add column if not exists manager_notes text;

-- ── Regulation 40: what the manager decided, who decided it and why ───────────
-- Deciding used to clear the flag that put the entry on the queue, so the entry
-- and the decision about telling Ofsted both disappeared from it.
alter table public.care_events add column if not exists reg40_decision text check (reg40_decision in ('notify_ofsted', 'no_notification_required'));
alter table public.care_events add column if not exists reg40_decision_note text;
alter table public.care_events add column if not exists reg40_decided_by text;
alter table public.care_events add column if not exists reg40_decided_at timestamptz;

-- ── What happened to each route ───────────────────────────────────────────────
alter table public.care_event_routes add column if not exists processing_notes text;
alter table public.care_event_routes add column if not exists time_saved_minutes integer;
alter table public.care_event_routes add column if not exists updated_at timestamptz default now();

-- ── Link every created record back to the Care Event it came from ─────────────
alter table public.daily_log_entries add column if not exists care_event_id text references public.care_events (id);
alter table public.incidents add column if not exists care_event_id text references public.care_events (id);
alter table public.missing_episodes add column if not exists care_event_id text references public.care_events (id);
alter table public.chronology_entries add column if not exists care_event_id text references public.care_events (id);
alter table public.tasks add column if not exists care_event_id text references public.care_events (id);
alter table public.tasks add column if not exists care_event_task_type text;

-- ── Catch-all records: a stable key so the same source is never filed twice ───
alter table public.generic_records add column if not exists source_key text;

-- ── Child daily summary: the counts the screen shows ──────────────────────────
alter table public.child_daily_summaries add column if not exists event_count integer;
alter table public.child_daily_summaries add column if not exists significant_count integer;
alter table public.child_daily_summaries add column if not exists avg_mood_score numeric;
alter table public.child_daily_summaries add column if not exists categories jsonb;

-- ── Safer recruitment: what the screens ask for but had no column ─────────────
alter table public.candidate_profiles add column if not exists role_applied text;
alter table public.candidate_checks add column if not exists risk_mitigation text;
alter table public.candidate_checks add column if not exists notes text;
alter table public.candidate_references add column if not exists secure_token_hash text;
alter table public.candidate_references add column if not exists token_expires_at text;
alter table public.candidate_references add column if not exists token_used_at text;
alter table public.candidate_references add column if not exists submission_meta jsonb;

-- ── Key work: "Mark Done" on a follow-up had no column to go in ───────────────
alter table public.cs_key_work_sessions add column if not exists follow_up_completed boolean;

-- ── Development plans: the form asks for a review date ────────────────────────
alter table public.development_plans add column if not exists review_date text;

-- ── Chronology: entries brought in from an earlier placement say so ───────────
alter table public.chronology_entries add column if not exists imported boolean;
alter table public.chronology_entries add column if not exists source_label text;

-- What a manager decided about something Cara raised, and which alert it was.
alter table public.manager_attention_items add column if not exists oversight_note text;
alter table public.manager_attention_items add column if not exists oversight_by uuid;
alter table public.manager_attention_items add column if not exists oversight_at timestamptz;
alter table public.manager_attention_items add column if not exists source_key text;

-- ── An honest "nobody has assessed this yet" for a missing child ──────────────
alter type public.missing_risk_level add value if not exists 'not_assessed';

-- ── Duplicate prevention: one of each per Care Event ──────────────────────────
create unique index if not exists uq_care_event_routes_event_route on public.care_event_routes (care_event_id, route_type);
create unique index if not exists uq_care_event_jobs_event_job on public.care_event_jobs (care_event_id, job_type);
create unique index if not exists uq_daily_log_entries_care_event on public.daily_log_entries (care_event_id);
create unique index if not exists uq_incidents_care_event on public.incidents (care_event_id);
create unique index if not exists uq_missing_episodes_care_event on public.missing_episodes (care_event_id);
create unique index if not exists uq_chronology_entries_care_event on public.chronology_entries (care_event_id);
create unique index if not exists uq_tasks_care_event_task_type on public.tasks (care_event_id, care_event_task_type);
create unique index if not exists uq_cs_education_events_care_event on public.cs_education_events (care_event_id);
create unique index if not exists uq_child_daily_summaries_child_day on public.child_daily_summaries (home_id, child_id, summary_date);
create unique index if not exists uq_reg45_evidence_queue_care_event on public.reg45_evidence_queue (care_event_id);
create unique index if not exists uq_annex_a_evidence_queue_event_section on public.annex_a_evidence_queue (care_event_id, annex_a_section);
create unique index if not exists uq_generic_records_type_source on public.generic_records (record_type, source_key);

-- ── Read-and-sign: one signature per person per document ──────────────────────
-- Signing relied on this rule and it was never created, so every signature was refused.
create unique index if not exists uq_document_read_receipts_document_staff on public.document_read_receipts (document_id, staff_id);
create unique index if not exists uq_manager_attention_items_source on public.manager_attention_items (home_id, source_key);

-- ── Speed: the lists and queues staff open every shift ────────────────────────
create index if not exists idx_care_events_created on public.care_events (created_at desc);
create index if not exists idx_care_events_event_date on public.care_events (event_date desc);
create index if not exists idx_care_events_status on public.care_events (status);
create index if not exists idx_care_events_child_ids on public.care_events using gin (child_ids);
create index if not exists idx_care_events_previous_version on public.care_events (previous_version_id);
create index if not exists idx_care_event_routes_status on public.care_event_routes (status);
create index if not exists idx_care_event_jobs_status on public.care_event_jobs (status);
create index if not exists idx_care_event_audit_log_event on public.care_event_audit_log (care_event_id);
create index if not exists idx_chronology_entries_child on public.chronology_entries (child_id, date desc);
create index if not exists idx_generic_records_home_type on public.generic_records (home_id, record_type);

-- ── Tell the API about the new columns straight away ──────────────────────────
notify pgrst, 'reload schema';
