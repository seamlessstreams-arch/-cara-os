"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CaraReg45Evidence
//
// Regulation 45 requires Registered Managers to produce a monthly report
// covering safeguarding, complaints, significant events, medication errors,
// staffing, education, and quality of care. This widget links to Cara's
// automatic Reg 45 evidence collection.
//
// On a live home it counts the evidence taken from the home's approved reports,
// for people who may decide on it. It never shows sample evidence: an earlier
// version did, and it read as evidence about children who don't live here.
//
// Usage:
//   <CaraReg45Evidence />
// ══════════════════════════════════════════════════════════════════════════════

import { useQuery } from "@tanstack/react-query";
import { FeedError } from "@/components/audit/feed-error";
import { api } from "@/hooks/use-api";
import { usePermissions } from "@/hooks/use-permissions";
import { isLiveTenant } from "@/lib/db/live-mode";
import { PERMISSIONS } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import type { Regulation45EvidenceItem } from "@/types/cara-reports";
import Link from "next/link";
import { Scale, ChevronRight, Sparkles } from "lucide-react";

// ── Types ──────────────────────────────────────────────────────────────────

type EvidenceStatus = "complete" | "partial" | "missing" | "not_applicable";

// ── Config ─────────────────────────────────────────────────────────────────

const STATUS_CONFIG: Record<EvidenceStatus, { label: string; colour: string; bg: string; dot: string }> = {
  complete:       { label: "Complete",       colour: "text-emerald-700", bg: "bg-emerald-50", dot: "bg-emerald-500" },
  partial:        { label: "Partial",        colour: "text-amber-700",   bg: "bg-amber-50",   dot: "bg-amber-500" },
  missing:        { label: "Missing",        colour: "text-red-700",     bg: "bg-red-50",     dot: "bg-red-500" },
  not_applicable: { label: "N/A",            colour: "text-slate-500",   bg: "bg-slate-50",   dot: "bg-slate-400" },
};

// ── Component ──────────────────────────────────────────────────────────────

interface CaraReg45EvidenceProps {
  className?: string;
}

export function CaraReg45Evidence({
  className,
}: CaraReg45EvidenceProps) {
  const mayRead = usePermissions().can(PERMISSIONS.MANAGE_INSPECTION);
  const live = isLiveTenant();
  const { data: evidence, error } = useQuery({
    queryKey: ["cara-reg45-evidence"], enabled: live && mayRead,
    queryFn: async () => (await api.get<{ data: Regulation45EvidenceItem[] }>("/api/cara/reg45-evidence")).data,
  });
  if (live && !mayRead) return null;
  const count = (status: Regulation45EvidenceItem["status"]) => (evidence ?? []).filter((item) => item.status === status).length;

  return (
    <div className={cn("rounded-2xl border border-[var(--cs-border)] bg-white overflow-hidden", className)}>
      {/* Header */}
      <div className="px-5 pt-5 pb-3 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <Scale className="h-4 w-4 text-violet-600" />
          <h3 className="text-sm font-bold text-[var(--cs-navy)]">
            Reg 45 Evidence
          </h3>
        </div>
        <Link
          href="/cara/reg45"
          className="text-[10px] font-medium text-[var(--cs-cara-gold)] hover:text-[var(--cs-navy)] transition-colors flex items-center gap-0.5"
        >
          Full report <ChevronRight className="h-3 w-3" />
        </Link>
      </div>

      {/* Never sample evidence: what the home has, or an honest empty state */}
      <div className="px-5 pb-5">
        {error ? <FeedError error={error} /> : live && !evidence ? (
          <p className="text-sm text-[var(--cs-text-muted)]">Loading…</p>
        ) : evidence?.length ? (
          <p className="text-sm text-[var(--cs-text-secondary)]">
            {count("suggested")} waiting for a decision · {count("accepted")} accepted · {count("rejected")} rejected
          </p>
        ) : (
        <div className="rounded-lg border border-dashed border-[var(--cs-border)] bg-slate-50 p-6 text-center">
          <Scale className="h-5 w-5 text-[var(--cs-text-muted)] mx-auto mb-2" />
          <p className="text-sm font-medium text-[var(--cs-text-secondary)]">
            No Reg 45 evidence recorded yet
          </p>
          <p className="text-[11px] text-[var(--cs-text-muted)] mt-1">
            As records are logged across the home, Cara collects Regulation 45
            evidence here. Open the full report to review and build this
            month&apos;s evidence.
          </p>
        </div>
        )}
      </div>

      {/* Cara note */}
      <div className="px-5 py-2 bg-[var(--cs-cara-gold-bg)] text-[9px] text-[var(--cs-text-muted)] flex items-center gap-1">
        <Sparkles className="h-2.5 w-2.5 text-[var(--cs-cara-gold)]" />
        Cara automatically collects evidence from daily operations as records are logged.
      </div>
    </div>
  );
}

// ── Testing exports ──────────────────────────────────────────────────────────
// Config-only — no demo/sample data is exported.

export const _testing = { STATUS_CONFIG };
