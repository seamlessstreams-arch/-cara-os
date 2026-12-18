-- ══════════════════════════════════════════════════════════════════════════════
-- Cara — SAFEGUARDING PATTERNS + EARLY WARNINGS (the live scanner's output)
--
-- The structured safeguarding scan (runSafeguardingScan) detects repeat-missing,
-- escalating-severity, repeat-restraint, night-time-cluster and oversight-gap
-- patterns across incidents / missing episodes / restraints, and raises an early
-- warning for the high/critical ones. Its output previously lived ONLY in the
-- in-memory store, which is emptied on a live tenant (NEXT_PUBLIC_CARA_MODE=live)
-- and never rehydrated — so the Early Warnings + Safeguarding Patterns page, which
-- reads /api/v1/cara-studio/{safeguarding-patterns,early-warnings}, was blank on
-- the live home. These two tables persist the scanner's output so the page,
-- the manager acknowledge/dismiss workflow and the warning history survive.
--
-- These are the System A tables (CaraSafeguardingPattern / CaraEarlyWarning) — a
-- DIFFERENT shape from cara_studio_{safeguarding_patterns,early_warnings}, which
-- belong to the separate keyword/source-based studio engine. Keeping them apart
-- means the two engines never write into each other's rows.
--
-- Shape follows cara_suggested_records / cara_studio_annex_a_snapshots:
--   • home_id is uuid (matching every live table and the get_my_home_id() RLS
--     helper, which returns uuid).
--   • child_id and the actor ids originate in the in-memory layer and are text,
--     never uuid — the same deliberate choice as cara_suggested_records and
--     intelligence_audit_log. A non-uuid child identifier must be stored, never
--     rejected.
--   • window_start / window_end are the scan's 'YYYY-MM-DD' date strings, stored
--     as text so they round-trip byte-for-byte (the API sorts them as strings).
--   • DB-internal keys (id, source_pattern_id) are uuid.
--
-- RLS scopes every row to the caller's home; only the service role (which the app
-- uses) holds table grants. No FKs — feature tables omit them (same choice as
-- cara_suggested_records) so they apply cleanly to an empty tenant.
--
-- Idempotency is DB-enforced so repeated scans — and the new auto-run on every
-- incident/missing/restraint save — never pile up duplicates:
--   • cara_safeguarding_patterns — at most one OPEN pattern per
--     (home, pattern_type, child). child_id is nullable (home-level patterns such
--     as night_time_cluster / oversight_gap carry no child), and NULLs are
--     distinct in a unique index, so the index keys on coalesce(child_id, '') to
--     collapse those too. A second scan of the same open pattern updates the
--     existing row instead of inserting.
--   • cara_early_warnings — at most one ACTIVE warning per (home, warning_type,
--     child), same coalesce treatment.
--
-- Applied BY HAND in the Supabase SQL editor; idempotent. Restart the project
-- afterwards (Settings → General → Restart) so PostgREST reloads the schema cache,
-- otherwise the new tables answer PGRST205 "not found in the schema cache".
-- ══════════════════════════════════════════════════════════════════════════════

-- ── Safeguarding patterns (the detected pattern + its evidence) ───────────────
create table if not exists cara_safeguarding_patterns (
  id                uuid primary key default gen_random_uuid(),
  home_id           uuid not null,
  child_id          text,
  pattern_type      text not null,
  title             text not null,
  description       text not null,
  severity          text not null
                      check (severity in ('low', 'medium', 'high', 'critical')),
  window_start      text not null,
  window_end        text not null,
  evidence_refs     jsonb not null default '[]'::jsonb,
  reflective_prompt text not null,
  status            text not null default 'open'
                      check (status in ('open', 'acknowledged', 'actioned', 'dismissed')),
  acknowledged_by   text,
  acknowledged_at   timestamptz,
  resolution_note   text,
  -- NOT NULL without a default: is_ai_draft is a judgement (AI draft vs
  -- human-approved), so every insert must state it rather than inherit a
  -- flattering default below the app's checks. The engine always writes it.
  is_ai_draft       boolean not null,
  detected_at       timestamptz not null default now(),
  created_at        timestamptz not null default now()
);

alter table cara_safeguarding_patterns enable row level security;

drop policy if exists "Tenant isolation" on cara_safeguarding_patterns;
create policy "Tenant isolation" on cara_safeguarding_patterns
  for all
  using (home_id = (select get_my_home_id()))
  with check (home_id = (select get_my_home_id()));

grant select, insert, update, delete on cara_safeguarding_patterns to service_role;

-- List newest-first for a home; filter open; dedupe an open pattern per (type, child).
create index if not exists idx_cara_sgp_home_detected
  on cara_safeguarding_patterns (home_id, detected_at desc);
create index if not exists idx_cara_sgp_home_status
  on cara_safeguarding_patterns (home_id, status);
create unique index if not exists uq_cara_sgp_open
  on cara_safeguarding_patterns (home_id, pattern_type, coalesce(child_id, ''))
  where status = 'open';

-- ── Early warnings (raised for high/critical patterns) ────────────────────────
create table if not exists cara_early_warnings (
  id                 uuid primary key default gen_random_uuid(),
  home_id            uuid not null,
  child_id           text,
  source_pattern_id  uuid,
  warning_type       text not null,
  title              text not null,
  rationale          text not null,
  severity           text not null
                       check (severity in ('low', 'medium', 'high', 'critical')),
  recommended_action text not null,
  status             text not null default 'active'
                       check (status in ('active', 'acknowledged', 'escalated', 'closed')),
  acknowledged_by    text,
  acknowledged_at    timestamptz,
  closed_by          text,
  closed_at          timestamptz,
  closure_note       text,
  -- NOT NULL without a default (see cara_safeguarding_patterns.is_ai_draft).
  is_ai_draft        boolean not null,
  created_at         timestamptz not null default now()
);

alter table cara_early_warnings enable row level security;

drop policy if exists "Tenant isolation" on cara_early_warnings;
create policy "Tenant isolation" on cara_early_warnings
  for all
  using (home_id = (select get_my_home_id()))
  with check (home_id = (select get_my_home_id()));

grant select, insert, update, delete on cara_early_warnings to service_role;

-- List newest-first for a home; filter active; dedupe an active warning per (type, child).
create index if not exists idx_cara_ewn_home_created
  on cara_early_warnings (home_id, created_at desc);
create index if not exists idx_cara_ewn_home_status
  on cara_early_warnings (home_id, status);
create unique index if not exists uq_cara_ewn_active
  on cara_early_warnings (home_id, warning_type, coalesce(child_id, ''))
  where status = 'active';
