"use client";

// ══════════════════════════════════════════════════════════════════════════════
// RECORD ACTIVITY FEED
//
// What has been recorded across the home and by whom, newest first, whichever
// form it came from (GET /api/v1/audit). What was changed afterwards is the
// Change History feed.
// ══════════════════════════════════════════════════════════════════════════════

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { Activity, FileText, Loader2 } from "lucide-react";
import type { RecordedEntry } from "@/app/api/v1/audit/route";
import { FeedError } from "@/components/audit/feed-error";
import { api } from "@/hooks/use-api";
import { cn, formatRelative } from "@/lib/utils";

const SEVERITY_DOT: Record<string, string> = {
  critical: "bg-red-500",
  high: "bg-orange-500",
  medium: "bg-amber-500",
  low: "bg-emerald-500",
};

export function RecordActivityFeed({ limit = 25, className }: { limit?: number; className?: string }) {
  const { data: entries, isLoading, error } = useQuery({
    queryKey: ["record-audit", limit],
    queryFn: () => api.get<{ data: RecordedEntry[] }>(`/audit?limit=${limit}`).then((r) => r.data),
    refetchInterval: 30_000,
  });

  return (
    <div className={cn("rounded-2xl border border-[var(--cs-border)] bg-white", className)}>
      <div className="flex items-center gap-2 px-5 py-4 border-b border-[var(--cs-border)]">
        <div className="h-7 w-7 rounded-lg bg-[var(--cs-cara-gold-bg)] flex items-center justify-center">
          <Activity className="h-4 w-4 text-[var(--cs-cara-gold)]" />
        </div>
        <div>
          <p className="text-sm font-bold text-[var(--cs-navy)]">Record Activity</p>
          <p className="text-[11px] text-[var(--cs-text-muted)]">The latest records entered across the home</p>
        </div>
      </div>

      {isLoading ? (
        <div className="flex items-center justify-center py-10 text-[var(--cs-text-muted)]">
          <Loader2 className="h-4 w-4 animate-spin mr-2" /> Loading activity…
        </div>
      ) : error ? (
        <FeedError error={error} />
      ) : !entries || entries.length === 0 ? (
        <div className="px-5 py-10 text-center">
          <Activity className="h-8 w-8 text-[var(--cs-text-gentle)] mx-auto mb-2" />
          <p className="text-sm text-[var(--cs-text-muted)]">Nothing here yet.</p>
          <p className="text-[11px] text-[var(--cs-text-gentle)] mt-1">
            New Care Events, incidents, daily logs, missing episodes, tasks, medicines and notes appear here as they are saved.
          </p>
        </div>
      ) : (
        <ul className="divide-y divide-[var(--cs-border-subtle)] max-h-[480px] overflow-y-auto">
          {entries.map((e) => (
            <li key={e.id} className="flex items-start gap-3 px-5 py-3 hover:bg-[var(--cs-bg)] transition-colors">
              <div className="mt-0.5 h-7 w-7 rounded-lg bg-[var(--cs-bg)] flex items-center justify-center shrink-0">
                <FileText className="h-3.5 w-3.5 text-[var(--cs-text-secondary)]" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-xs text-[var(--cs-text)] leading-snug first-letter:uppercase">
                  {e.href ? <Link href={e.href} className="hover:underline">{e.what}</Link> : e.what}
                </p>
                <p className="flex items-center gap-2 mt-1 text-[10px] text-[var(--cs-text-muted)]">
                  {e.severity && (
                    <span className="inline-flex items-center gap-1 capitalize">
                      <span className={cn("h-1.5 w-1.5 rounded-full", SEVERITY_DOT[e.severity] ?? "bg-slate-300")} /> {e.severity} ·
                    </span>
                  )}
                  <span>{e.recorded_by} · {formatRelative(e.at)}</span>
                </p>
              </div>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
