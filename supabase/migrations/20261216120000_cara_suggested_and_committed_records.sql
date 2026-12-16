-- ══════════════════════════════════════════════════════════════════════════════
-- Cara STUDIO — SUGGESTED RECORDS (commit queue) + COMMITTED RECORDS (statutory)
--
-- The in-memory store is emptied on a live tenant (NEXT_PUBLIC_CARA_MODE=live) and
-- nothing rehydrates it, so Cara's suggested-record queue — and the immutable
-- committed records it writes on commit — previously vanished on every restart.
-- These two tables persist them so the queue, the committed statutory records and
-- their amendment history survive.
--
-- Shape follows cara_studio_annex_a_snapshots:
--   • home_id is uuid (matching every live table and the get_my_home_id() RLS
--     helper, which returns uuid).
--   • Loosely-typed identifiers that originate in the in-memory layer — child_id,
--     the actor ids, and the denormalised source care-event id — are text, never
--     uuid, the same deliberate choice as intelligence_audit_log. care_events has
--     no scalar uuid child column (it stores child_ids jsonb), so a non-uuid id
--     must be stored, never rejected. The honest-absence rule is about a READ
--     failure surfacing, not about refusing a child identifier.
--   • DB-internal keys (id and the cross-row links) are uuid.
--
-- RLS scopes every row to the caller's home; only the service role (which the app
-- uses) holds table grants. No FKs — these feature tables omit them (same choice
-- as annex_a) so they apply cleanly to an empty tenant with no insert ordering.
--
-- Idempotency is DB-enforced, matching the spec rule that the same Care Event must
-- not create duplicate records:
--   • cara_suggested_records — one suggestion per (home, source care event, record
--     type), as a PARTIAL unique index: suggestions with no care-event source have
--     a null source_care_event_id and are not constrained (nulls are distinct).
--   • cara_committed_records — at most one CURRENT version per suggestion, as a
--     partial unique index on (suggested_record_id) where is_current_version. This
--     also makes commit idempotent without a client-side transaction: a second
--     commit's insert collides with the index and is caught, returning the
--     existing record. An amendment flips the old version's flag before inserting
--     the new one, so the invariant holds across versions.
--
-- Applied BY HAND in the Supabase SQL editor; idempotent. Restart the project
-- afterwards (Settings → General → Restart) so PostgREST reloads the schema cache,
-- otherwise the new tables answer PGRST205 "not found in the schema cache".
-- ══════════════════════════════════════════════════════════════════════════════

-- ── Suggested records (the commit queue) ──────────────────────────────────────
create table if not exists cara_suggested_records (
  id                    uuid primary key default gen_random_uuid(),
  home_id               uuid not null,
  child_id              text,
  record_type           text not null,
  target_label          text not null,
  suggested_title       text not null,
  suggested_body        text not null,
  suggested_fields      jsonb not null default '{}'::jsonb,
  source_evidence       jsonb not null default '[]'::jsonb,
  source_care_event_id  text,
  status                text not null default 'pending'
                          check (status in ('pending', 'committed', 'rejected', 'superseded')),
  generated_at          timestamptz not null default now(),
  generated_by          text not null,
  decided_by            text,
  decided_at            timestamptz,
  decision_note         text,
  committed_record_id   uuid,
  committed_at          timestamptz,
  edits_count           integer not null default 0,
  created_at            timestamptz not null default now()
);

alter table cara_suggested_records enable row level security;

drop policy if exists "Tenant isolation" on cara_suggested_records;
create policy "Tenant isolation" on cara_suggested_records
  for all
  using (home_id = (select get_my_home_id()))
  with check (home_id = (select get_my_home_id()));

grant select, insert, update, delete on cara_suggested_records to service_role;

-- List newest-first for a home; filter by status; dedupe care-event sources.
create index if not exists idx_cara_suggested_home_generated
  on cara_suggested_records (home_id, generated_at desc);
create index if not exists idx_cara_suggested_home_status
  on cara_suggested_records (home_id, status);
create unique index if not exists uq_cara_suggested_care_event
  on cara_suggested_records (home_id, source_care_event_id, record_type)
  where source_care_event_id is not null;

-- ── Committed records (immutable statutory output + amendment versions) ───────
create table if not exists cara_committed_records (
  id                                 uuid primary key default gen_random_uuid(),
  suggested_record_id                uuid not null,
  home_id                            uuid not null,
  child_id                           text,
  record_type                        text not null,
  target_label                       text not null,
  title                              text not null,
  body                               text not null,
  fields                             jsonb not null default '{}'::jsonb,
  committed_by                       text not null,
  committed_at                       timestamptz not null default now(),
  commit_note                        text,
  version                            integer not null default 1,
  previous_version_id                uuid,
  is_current_version                 boolean not null,
  amended_by                         text,
  amended_at                         timestamptz,
  amendment_reason                   text,
  amendment_requires_manager_review  boolean not null,
  amendment_acknowledged_by          text,
  amendment_acknowledged_at          timestamptz,
  created_at                         timestamptz not null default now()
);

alter table cara_committed_records enable row level security;

drop policy if exists "Tenant isolation" on cara_committed_records;
create policy "Tenant isolation" on cara_committed_records
  for all
  using (home_id = (select get_my_home_id()))
  with check (home_id = (select get_my_home_id()));

grant select, insert, update, delete on cara_committed_records to service_role;

-- List current committed records newest-first; walk a version chain by suggestion;
-- enforce exactly one current version per suggestion (also the commit-idempotency
-- guard).
create index if not exists idx_cara_committed_home_committed
  on cara_committed_records (home_id, committed_at desc);
create index if not exists idx_cara_committed_suggested
  on cara_committed_records (suggested_record_id);
create unique index if not exists uq_cara_committed_current
  on cara_committed_records (suggested_record_id)
  where is_current_version;
