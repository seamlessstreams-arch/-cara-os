"use client";

// ══════════════════════════════════════════════════════════════════════════════
// ENTER ONCE
//
// Before saving: where the record will go, worked out from the same rules the
// server files it by. After saving: what the server says was stored, what was
// not, and what somebody still has to do. Neither panel says anything of its own.
// ══════════════════════════════════════════════════════════════════════════════

import { useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { AlertTriangle, Check, ChevronDown, ChevronUp, ClipboardList, FileText, Sparkles } from "lucide-react";
import type { RecordedAnything } from "@/lib/recording/anything-types";
import { cn } from "@/lib/utils";

const SHOWN_AT_FIRST = 4;

export function EnterOnceIndicator({ destinations, className }: { destinations: string[]; className?: string }) {
  const [expanded, setExpanded] = useState(false);
  const hidden = destinations.length - SHOWN_AT_FIRST;

  return (
    <div className={cn("rounded-xl border border-blue-100 bg-blue-50/50 p-4", className)}>
      <p className="flex items-center gap-2 text-xs font-semibold text-blue-800 mb-2">
        <Sparkles className="h-3.5 w-3.5 text-blue-600" /> When you save, Cara will add this to:
      </p>
      <ul className="space-y-1.5">
        {(expanded ? destinations : destinations.slice(0, SHOWN_AT_FIRST)).map((place) => (
          <li key={place} className="flex items-start gap-2 text-[11px] font-medium text-blue-800">
            <FileText className="h-3.5 w-3.5 text-blue-500 shrink-0" /> {place}
          </li>
        ))}
      </ul>
      {hidden > 0 && (
        <button
          type="button"
          onClick={() => setExpanded(!expanded)}
          className="flex items-center gap-1 mt-2 text-[10px] font-medium text-blue-600 hover:text-blue-800 transition-colors"
        >
          {expanded ? <>Show less <ChevronUp className="h-3 w-3" /></> : <>+{hidden} more <ChevronDown className="h-3 w-3" /></>}
        </button>
      )}
    </div>
  );
}

// ─── After saving ────────────────────────────────────────────────────────────

export function EnterOnceSuccess({ saved, onDone, onAnother }: { saved: RecordedAnything; onDone: () => void; onAnother: () => void }) {
  const { data, linked_updates, not_updated, still_to_do } = saved;
  const alreadyHere = usePathname() === data.href;

  return (
    <div className="rounded-2xl border border-emerald-200 bg-emerald-50 p-6 space-y-4 animate-in fade-in duration-300" role="status">
      <div className="text-center">
        <div className="h-14 w-14 rounded-full bg-emerald-100 flex items-center justify-center mx-auto mb-3">
          <Check className="h-7 w-7 text-emerald-600" strokeWidth={2.5} />
        </div>
        <h3 className="text-base font-bold text-emerald-800">Saved{data.reference ? ` as ${data.reference}` : ""}</h3>
        <p className="text-sm text-emerald-700 mt-1">{data.title}</p>
      </div>

      {not_updated.length > 0 && (
        <Panel heading="Saved, but Cara couldn't do these" tone="border-amber-300 bg-amber-50" items={not_updated}
          icon={<AlertTriangle className="h-3.5 w-3.5 text-amber-600 mt-0.5 shrink-0" />} />
      )}
      {still_to_do && (
        <Panel heading={still_to_do.heading} tone="border-blue-200 bg-white" items={still_to_do.items}
          icon={<ClipboardList className="h-3.5 w-3.5 text-blue-500 mt-0.5 shrink-0" />} />
      )}
      {linked_updates.length > 0 && (
        <Panel heading="What Cara did" tone="border-emerald-200 bg-white" items={linked_updates}
          icon={<Check className="h-3.5 w-3.5 text-emerald-500 mt-0.5 shrink-0" strokeWidth={2.5} />} />
      )}

      <div className="flex flex-wrap gap-3 pt-1">
        {!alreadyHere && (
          <Link
            href={data.href}
            onClick={onDone}
            className="flex-1 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-sm font-medium text-center py-2.5 px-3 transition-colors"
          >
            Open it
          </Link>
        )}
        <button type="button" onClick={onAnother} className={SECONDARY}>Record another</button>
        <button type="button" onClick={onDone} className={SECONDARY}>Done</button>
      </div>
    </div>
  );
}

const SECONDARY = "flex-1 rounded-xl border border-emerald-300 text-emerald-700 hover:bg-emerald-100 text-sm font-medium py-2.5 px-3 transition-colors";

function Panel({ heading, items, icon, tone }: { heading: string; items: string[]; icon: React.ReactNode; tone: string }) {
  return (
    <div className={cn("rounded-xl border p-4", tone)}>
      <p className="text-xs font-semibold text-slate-600 mb-2">{heading}</p>
      <ul className="space-y-1.5">
        {items.map((item) => (
          <li key={item} className="flex items-start gap-2 text-xs text-slate-700">{icon}<span>{item}</span></li>
        ))}
      </ul>
    </div>
  );
}

// ─── Provenance Badge (shows where a record came from) ───────────────────────

interface ProvenanceBadgeProps {
  sourceType: string;
  sourceRef?: string;
  sourceId?: string;
  className?: string;
}

export function ProvenanceBadge({ sourceType, sourceRef, sourceId, className }: ProvenanceBadgeProps) {
  const label = sourceRef || sourceType.replace(/_/g, " ");

  return (
    <span className={cn(
      "inline-flex items-center gap-1 rounded-md bg-slate-50 border border-slate-200 px-2 py-0.5 text-[10px] text-slate-500",
      className,
    )}>
      <FileText className="h-2.5 w-2.5" />
      Created from {label}
      {sourceId && (
        <a href={`/${sourceType.replace(/_/g, "-")}s/${sourceId}`} className="text-blue-500 hover:text-blue-700 underline">
          view
        </a>
      )}
    </span>
  );
}
