"use client";

// ══════════════════════════════════════════════════════════════════════════════
// RECORD ANYTHING — universal capture entry point
//
// A single button (drop into any page header) that opens the free-text "just write
// what happened" form. When a child is in context (a young-person page) it records
// straight against that child; otherwise it offers a quick child picker plus a
// general home note.
// ══════════════════════════════════════════════════════════════════════════════

import { useCallback, useMemo, useRef, useState } from "react";
import { Sparkles, Search, Home, User } from "lucide-react";
import { cn } from "@/lib/utils";
import {
  Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription,
} from "@/components/ui/dialog";
import { UniversalChildEntry } from "@/components/forms/universal-child-entry";
import { UniversalHomeEntry } from "@/components/forms/universal-home-entry";
import { initialsOf } from "@/components/forms/record-anything-form";
import { useChildren } from "@/components/young-people/child-select";
import { childDisplayName } from "@/lib/people/child-display-name";

interface RecordAnythingButtonProps {
  /** When provided (a young-person page), records straight against this child. */
  childId?: string;
  /** Visual style — "solid" for primary headers, "soft" for a lighter inline button. */
  variant?: "solid" | "soft";
  className?: string;
  label?: string;
  /** Wording to start from, for staff to check before they save it. */
  initialText?: string;
}

const HOME = "__home__";

export function RecordAnythingButton({ childId, variant = "soft", className, label = "Record anything", initialText }: RecordAnythingButtonProps) {
  const [open, setOpen] = useState(false);
  const dirtyRef = useRef(false);
  const handleDirty = useCallback((d: boolean) => { dirtyRef.current = d; }, []);
  // Explicit Cancel / save — close immediately, no prompt.
  const closeNow = useCallback(() => { dirtyRef.current = false; setOpen(false); }, []);
  // Guard accidental dismissal (overlay click / Escape / X) when there's unsaved text.
  const handleOpenChange = useCallback((next: boolean) => {
    if (!next && dirtyRef.current && typeof window !== "undefined"
        && !window.confirm("Discard this note? Your text hasn't been saved yet.")) {
      return; // keep the dialog open
    }
    dirtyRef.current = false;
    setOpen(next);
  }, []);

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        title="Record anything — write what happened and Cara files it"
        className={cn(
          "inline-flex items-center gap-1.5 rounded-xl px-3 min-h-[40px] text-sm font-medium transition-colors",
          variant === "solid"
            ? "bg-[var(--cs-navy)] text-white hover:bg-[var(--cs-navy-soft)]"
            : "border border-[var(--cs-cara-gold)] text-[var(--cs-navy)] bg-[var(--cs-cara-gold-bg)] hover:bg-[var(--cs-cara-gold-bg)]/70",
          className,
        )}
      >
        <Sparkles className="h-4 w-4 text-[var(--cs-cara-gold)]" />
        <span className="hidden sm:inline">{label}</span>
        <span className="sm:hidden">Record</span>
      </button>

      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent className="max-w-xl max-h-[90vh] overflow-y-auto">
          {open && <RecordAnythingBody childId={childId} initialText={initialText} onClose={closeNow} onDirty={handleDirty} />}
        </DialogContent>
      </Dialog>
    </>
  );
}

function RecordAnythingBody({ childId, initialText, onClose, onDirty }: { childId?: string; initialText?: string; onClose: () => void; onDirty: (dirty: boolean) => void }) {
  // null = show picker; a child id, or HOME, = show that entry. Pre-selected when childId is given.
  const [picked, setPicked] = useState<string | null>(childId ?? null);
  if (!picked) return <ChildPicker onPick={setPicked} />;

  const host = { initialText, onCancel: childId ? onClose : () => setPicked(null), onDone: onClose, onDirtyChange: onDirty };
  return (
    <>
      <Heading
        title={picked === HOME ? "Record a general note" : "Record anything"}
        description="Write what happened. Cara suggests what type of record it is, and you can change that before you save."
      />
      {picked === HOME ? <UniversalHomeEntry {...host} /> : <UniversalChildEntry childId={picked} {...host} />}
    </>
  );
}

function Heading({ title, description }: { title: string; description: string }) {
  return (
    <DialogHeader className="pr-8">
      <DialogTitle className="flex items-center gap-2"><Sparkles className="h-4 w-4 text-[var(--cs-cara-gold)]" /> {title}</DialogTitle>
      <DialogDescription>{description}</DialogDescription>
    </DialogHeader>
  );
}

function ChildPicker({ onPick }: { onPick: (id: string) => void }) {
  const [q, setQ] = useState("");
  const { children, isLoading } = useChildren();
  const matches = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return children.filter((c) =>
      [c.preferred_name, c.first_name, c.last_name].filter(Boolean).join(" ").toLowerCase().includes(needle));
  }, [children, q]);

  return (
    <>
      <Heading title="Record anything" description="Who is this about? Pick a young person, or record a general home note." />

      <button
        type="button"
        onClick={() => onPick(HOME)}
        className="flex w-full items-center gap-3 rounded-xl border border-[var(--cs-border)] bg-white p-3 text-left hover:bg-[var(--cs-surface)] transition-colors"
      >
        <div className="h-9 w-9 rounded-full bg-[var(--cs-teal-bg)] text-[var(--cs-teal)] flex items-center justify-center shrink-0"><Home className="h-4 w-4" /></div>
        <div>
          <p className="text-sm font-semibold text-[var(--cs-navy)]">General / home note</p>
          <p className="text-[11px] text-[var(--cs-text-muted)]">Not about a specific child</p>
        </div>
      </button>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-[var(--cs-text-muted)]" />
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Search young people…"
          className="w-full rounded-xl border border-[var(--cs-border)] bg-white py-2 pl-9 pr-3 text-sm focus:border-[var(--cs-cara-gold)] focus:outline-none"
          autoFocus
        />
      </div>

      <div className="max-h-[40vh] overflow-y-auto -mx-1 px-1 space-y-1">
        {isLoading ? (
          <p className="text-sm text-[var(--cs-text-muted)] py-4 text-center">Loading…</p>
        ) : matches.length === 0 ? (
          <p className="text-sm text-[var(--cs-text-muted)] py-4 text-center">No young people match.</p>
        ) : (
          matches.map((c) => {
            const name = childDisplayName(c);
            return (
              <button
                key={c.id}
                type="button"
                onClick={() => onPick(c.id)}
                className="flex w-full items-center gap-3 rounded-xl border border-transparent p-2.5 text-left hover:border-[var(--cs-border)] hover:bg-[var(--cs-surface)] transition-colors"
              >
                <div className="h-9 w-9 rounded-full bg-[var(--cs-navy)] text-white flex items-center justify-center text-xs font-bold shrink-0">
                  {initialsOf(name) || <User className="h-4 w-4" />}
                </div>
                <span className="text-sm font-medium text-[var(--cs-navy)]">{name}</span>
              </button>
            );
          })
        )}
      </div>
    </>
  );
}
