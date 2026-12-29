"use client";

// The notes staff have written in Record anything about the home, or about one
// colleague. Records about a child are with that child's other records instead.

import Link from "next/link";
import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, FileText, Info, Loader2 } from "lucide-react";
import { useStaffName } from "@/components/staff/staff-select";
import { api } from "@/hooks/use-api";
import { FORMAL_RECORD } from "@/lib/recording/anything-types";
import { formatDateTime } from "@/lib/utils";
import type { RecordedNote } from "@/types/extended";

export function RecordedNotes({ staffId }: { staffId?: string }) {
  const nameOf = useStaffName();
  const { data: notes, isLoading, error } = useQuery({
    queryKey: ["recorded-notes", staffId ?? "home"],
    queryFn: () =>
      api.get<{ data: RecordedNote[] }>(`/records${staffId ? `?staff_id=${encodeURIComponent(staffId)}` : ""}`).then((r) => r.data),
  });

  return (
    <section className="mt-8">
      <h2 className="text-sm font-bold text-[var(--cs-navy)]">{staffId ? "Staff notes" : "Home notes"}</h2>
      <p className="text-xs text-[var(--cs-text-muted)] mb-3">
        {staffId ? "The notes you wrote. People who manage staff also see everyone else's." : "What staff have recorded about the home here."}
      </p>
      {isLoading ? (
        <p className="flex items-center gap-2 text-sm text-[var(--cs-text-muted)]"><Loader2 className="h-4 w-4 animate-spin" /> Loading…</p>
      ) : error ? (
        <p role="alert" className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800">
          <AlertTriangle className="h-4 w-4 shrink-0" /> {error.message}
        </p>
      ) : !notes || notes.length === 0 ? (
        <p className="text-sm text-[var(--cs-text-muted)]">{staffId ? "No notes here that you can see." : "No home notes yet."}</p>
      ) : (
        <ul className="space-y-2">
          {notes.map((note) => (
            <li key={note.id} className="rounded-xl border border-[var(--cs-border)] bg-white p-4">
              <p className="flex items-center gap-2 text-sm font-semibold text-[var(--cs-navy)]">
                <FileText className="h-4 w-4 text-[var(--cs-text-gentle)] shrink-0" /> {note.title}
              </p>
              <p className="text-[11px] text-[var(--cs-text-muted)] mt-0.5">{formatDateTime(note.created_at)} · {nameOf(note.created_by)}</p>
              <p className="text-sm text-[var(--cs-text)] whitespace-pre-wrap mt-2">{note.text}</p>
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

/** Said on the form before a note is saved. */
export function NoteInfo({ kind, urgent, children }: { kind: string; urgent: boolean; children: React.ReactNode }) {
  const formal = FORMAL_RECORD[kind];
  return (
    <div className="flex items-start gap-2 rounded-xl border border-blue-100 bg-blue-50/50 p-3 text-xs text-blue-800">
      <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />
      <p>
        {children}
        {formal && <> It does not replace the <Link href={formal.href} className="underline">{formal.name}</Link>.</>}
        {urgent && " Cara will alert a manager as soon as you save."}
      </p>
    </div>
  );
}
