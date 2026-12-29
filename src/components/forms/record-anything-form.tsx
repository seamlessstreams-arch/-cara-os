"use client";

// ══════════════════════════════════════════════════════════════════════════════
// RECORD ANYTHING — THE FORM
//
// One text box. Staff write what happened, Cara suggests what type of record it
// is, and staff can change that. The same form is used for a child, a colleague
// and the home; universal-child-entry, -staff-entry and -home-entry say what
// differs.
//
// Who wrote it is whoever is signed in: the server decides that, so nothing here
// sends a name.
// ══════════════════════════════════════════════════════════════════════════════

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { AlertTriangle, Check, ChevronDown, Clock, Info, Loader2, Send } from "lucide-react";
import { EnterOnceSuccess } from "@/components/forms/enter-once-indicator";
import { EntryAssist } from "@/components/forms/entry-assist";
import { api } from "@/hooks/use-api";
import { useUnsavedGuard } from "@/hooks/use-unsaved-guard";
import type { RecordedAnything } from "@/lib/recording/anything-types";
import { cn, londonDisplay } from "@/lib/utils";

const SHORTEST_NOTE = 10;
/** Too few words to suggest a type from. */
const SHORTEST_READING = 15;

export interface RecordKind {
  label: string;
  icon: React.ElementType;
  color: string;
  bg: string;
}

/** What Cara reads from the wording, for the type it detected or the one chosen. */
interface Reading {
  primary_type: string;
  confidence: "high" | "medium" | "low";
  tags: string[];
  flags: { message: string; urgency: "immediate" | "today" | "routine" }[];
  requires_immediate_action: boolean;
}

/** What the page or dialog around the form can listen for. */
export interface RecordAnythingHostProps {
  /** Wording to start from, for staff to check and change before they save it. */
  initialText?: string;
  onSuccess?: (saved: RecordedAnything) => void;
  onCancel?: () => void;
  /** "Done", after saving. Without it the form clears for the next note. */
  onDone?: () => void;
  /** Reports whether there's unsaved text, so a host dialog can guard accidental close. */
  onDirtyChange?: (dirty: boolean) => void;
  className?: string;
}

interface RecordAnythingFormProps<R extends Reading> extends RecordAnythingHostProps {
  name: string;
  badge: React.ReactNode;
  placeholder: string;
  kinds: Record<string, RecordKind>;
  /** Defined outside the component, so it is the same function on every render. */
  read: (text: string, chosenType: string | null) => R;
  /** What saving will do, shown before Save is pressed. */
  whatHappens: (type: string, text: string, reading: R) => React.ReactNode;
  /** Who it is about. Neither, for the home. */
  about: { child_id?: string; subject_staff_id?: string };
  /** Said beside the Save button. */
  inYourName: string;
  sourceModule: string;
}

export function RecordAnythingForm<R extends Reading>({
  name, badge, placeholder, kinds, read, whatHappens, about, inYourName, sourceModule,
  initialText = "", onSuccess, onCancel, onDone, onDirtyChange, className,
}: RecordAnythingFormProps<R>) {
  const queryClient = useQueryClient();
  const [text, setText] = useState(initialText);
  /** The text once typing has paused, so the suggestion doesn't flicker. */
  const [settled, setSettled] = useState("");
  const [chosen, setChosen] = useState<string | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saved, setSaved] = useState<RecordedAnything | null>(null);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    const pause = setTimeout(() => setSettled(text.trim()), 500);
    return () => clearTimeout(pause);
  }, [text]);

  const reading = useMemo(
    () => (settled.length >= SHORTEST_READING ? read(settled, chosen) : null),
    [settled, chosen, read],
  );

  // Grow the box with the text.
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.max(120, Math.min(el.scrollHeight, 400))}px`;
  }, [text]);

  const dirty = text.trim().length > 0 && !saved;
  useUnsavedGuard(dirty);
  useEffect(() => {
    onDirtyChange?.(dirty);
    return () => onDirtyChange?.(false);
  }, [dirty, onDirtyChange]);

  const save = useCallback(async () => {
    const note = text.trim();
    if (note.length < SHORTEST_NOTE || saving) return;
    setSaving(true);
    setError(null);
    try {
      const outcome = await api.post<RecordedAnything>("/records", {
        ...about,
        record_type: read(note, chosen).primary_type,
        description: note,
      });
      setSaved(outcome);
      // One note can change almost any page, so everything open is refreshed.
      void queryClient.invalidateQueries();
      onSuccess?.(outcome);
    } catch (err) {
      // fetch throws a TypeError when no reply came back at all. The note may or
      // may not have reached Cara, and saying either would be a guess.
      setError(err instanceof TypeError
        ? "Cara didn't reply, so we can't tell whether this was saved. Your note is still here. Check your connection, then look for the record before you save it again."
        : `${err instanceof Error ? err.message : "This has not been saved."} Your note is still here.`);
    } finally {
      setSaving(false);
    }
  }, [text, saving, about, read, chosen, queryClient, onSuccess]);

  const clear = () => {
    setSaved(null);
    setText("");
    setSettled("");
    setChosen(null);
  };

  if (saved) return <EnterOnceSuccess saved={saved} onDone={onDone ?? clear} onAnother={clear} />;

  const kind = reading ? kinds[reading.primary_type] : undefined;
  const longEnough = text.trim().length >= SHORTEST_NOTE;
  const urgent = reading?.requires_immediate_action ?? false;

  return (
    <div className={cn("space-y-4", className)}>
      <div className="flex items-center gap-3">
        <div className="h-10 w-10 rounded-full bg-[var(--cs-navy)] text-white flex items-center justify-center text-sm font-bold shrink-0">
          {badge}
        </div>
        <div>
          <p className="text-sm font-bold text-[var(--cs-navy)]">{name}</p>
          <p className="text-[11px] text-[var(--cs-text-muted)]">Recording for {londonDisplay({ weekday: "long", day: "numeric", month: "long" })}</p>
        </div>
      </div>

      <div className="relative">
        <textarea
          ref={box}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={placeholder}
          aria-label="What happened"
          className="w-full rounded-2xl border-2 border-[var(--cs-border)] bg-white p-4 pr-12 text-sm text-[var(--cs-text)] placeholder:text-[var(--cs-text-gentle)] resize-none focus:border-[var(--cs-cara-gold)] focus:ring-0 focus:outline-none transition-colors min-h-[120px]"
          autoFocus
        />
        <div className="absolute bottom-3 right-3 text-[10px] text-[var(--cs-text-gentle)] tabular-nums">{text.length} chars</div>
      </div>

      <EntryAssist value={text} onChange={setText} sourceModule={sourceModule} sourceField="content" childId={about.child_id} />

      {reading && kind && (
        <div className="rounded-xl border border-[var(--cs-border)] bg-white p-3 space-y-3 animate-in fade-in duration-200">
          <div className="flex items-center justify-between">
            <div className="flex items-center gap-2">
              <div className={cn("h-7 w-7 rounded-lg flex items-center justify-center", kind.bg)}>
                <kind.icon className={cn("h-4 w-4", kind.color)} />
              </div>
              <div>
                <p className="text-xs font-semibold text-[var(--cs-text)]">{chosen ? "You chose" : "Cara suggests"}: {kind.label}</p>
                {!chosen && <p className="text-[10px] text-[var(--cs-text-muted)]">Confidence: {reading.confidence}</p>}
              </div>
            </div>
            <button
              type="button"
              onClick={() => setChoosing(!choosing)}
              aria-expanded={choosing}
              className="text-[10px] text-[var(--cs-cara-gold)] hover:underline flex items-center gap-0.5"
            >
              Change <ChevronDown className="h-3 w-3" />
            </button>
          </div>

          {choosing && (
            <div className="grid grid-cols-2 gap-1.5">
              {Object.entries(kinds).map(([type, option]) => {
                const selected = reading.primary_type === type;
                return (
                  <button
                    key={type}
                    type="button"
                    onClick={() => { setChosen(type); setChoosing(false); }}
                    className={cn(
                      "flex items-center gap-2 rounded-lg border px-2.5 py-2 text-xs transition-all text-left",
                      selected
                        ? "border-[var(--cs-cara-gold)] bg-[var(--cs-cara-gold-bg)] font-medium"
                        : "border-[var(--cs-border-subtle)] hover:border-[var(--cs-border)] hover:bg-[var(--cs-bg)]",
                    )}
                  >
                    <option.icon className={cn("h-3.5 w-3.5 shrink-0", selected ? option.color : "text-[var(--cs-text-gentle)]")} />
                    <span className="truncate">{option.label}</span>
                    {selected && <Check className="h-3 w-3 text-[var(--cs-cara-gold)] ml-auto shrink-0" />}
                  </button>
                );
              })}
            </div>
          )}

          {reading.flags.length > 0 && (
            <div className="space-y-1">
              {reading.flags.map((flag) => (
                <div
                  key={flag.message}
                  className={cn(
                    "flex items-start gap-2 rounded-lg border p-2 text-xs",
                    flag.urgency === "immediate" ? "border-red-200 bg-red-50 text-red-800"
                      : flag.urgency === "today" ? "border-amber-200 bg-amber-50 text-amber-800"
                      : "border-green-200 bg-green-50 text-green-800",
                  )}
                >
                  {flag.urgency === "immediate" ? <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    : flag.urgency === "today" ? <Clock className="h-3.5 w-3.5 shrink-0 mt-0.5" />
                    : <Info className="h-3.5 w-3.5 shrink-0 mt-0.5" />}
                  <span>{flag.message}</span>
                </div>
              ))}
            </div>
          )}

          {reading.tags.length > 0 && (
            <div className="flex flex-wrap gap-1">
              {reading.tags.map((tag) => (
                <span key={tag} className="inline-flex items-center rounded-full bg-[var(--cs-bg)] border border-[var(--cs-border-subtle)] px-2 py-0.5 text-[10px] text-[var(--cs-text-muted)]">{tag}</span>
              ))}
            </div>
          )}

          {whatHappens(reading.primary_type, settled, reading)}
        </div>
      )}

      {error && (
        <div className="flex items-start gap-2 rounded-xl border border-red-200 bg-red-50 p-3 text-xs text-red-800" role="alert">
          <AlertTriangle className="h-4 w-4 shrink-0 mt-0.5" />
          <span>{error}</span>
        </div>
      )}

      <div className="flex items-center gap-3">
        {onCancel && (
          <button type="button" onClick={onCancel} className="text-sm text-[var(--cs-text-muted)] hover:text-[var(--cs-text)] transition-colors min-h-[48px] px-4">
            Cancel
          </button>
        )}
        <button
          type="button"
          onClick={save}
          disabled={!longEnough || saving}
          className={cn(
            "flex-1 flex items-center justify-center gap-2 rounded-xl text-sm font-medium min-h-[48px] transition-all",
            !longEnough ? "bg-[var(--cs-border)] text-[var(--cs-text-gentle)] cursor-not-allowed"
              : urgent ? "bg-red-600 hover:bg-red-700 text-white"
              : "bg-[var(--cs-navy)] hover:bg-[var(--cs-navy-soft)] text-white",
          )}
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" aria-label="Saving" /> : (
            <>
              <Send className="h-4 w-4" />
              {urgent ? "Save — needs attention now" : "Save record"}
            </>
          )}
        </button>
      </div>
      <p className="text-[11px] text-[var(--cs-text-muted)] text-center">{inYourName}</p>
    </div>
  );
}

export const initialsOf = (name: string) => name.split(/\s+/).map((word) => word[0] ?? "").slice(0, 2).join("").toUpperCase();
