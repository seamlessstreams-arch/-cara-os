"use client";

// ══════════════════════════════════════════════════════════════════════════════
// CARA — QUESTIONS THAT START UNANSWERED
//
// For anything a form records as checked, agreed or done. Nothing here starts
// ticked, so a record never says a check was made because nobody touched the box.
// ══════════════════════════════════════════════════════════════════════════════

import type { ReactNode } from "react";
import { useStaff, useStaffName } from "@/components/staff/staff-select";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { useChildren } from "@/components/young-people/child-select";
import { childDisplayName } from "@/lib/people/child-display-name";

/** How a yes/no answer reads on a page. Nobody having answered isn't a "no". */
export function yesNo(answer: boolean | null | undefined): "Yes" | "No" | "Not recorded" {
  return answer == null ? "Not recorded" : answer ? "Yes" : "No";
}

/** A yes/no question that can be left unanswered, which is null. */
export function YesNoSelect({ id, value, onChange }: {
  id?: string;
  value: boolean | null;
  onChange: (answer: boolean | null) => void;
}) {
  return (
    <Select
      value={value === null ? "" : value ? "yes" : "no"}
      onValueChange={(picked) => onChange(picked === "yes" ? true : picked === "no" ? false : null)}
    >
      <SelectTrigger id={id}><SelectValue placeholder="Not recorded" /></SelectTrigger>
      <SelectContent>
        <SelectItem value="yes">Yes</SelectItem>
        <SelectItem value="no">No</SelectItem>
        <SelectItem value="blank">Not recorded</SelectItem>
      </SelectContent>
    </Select>
  );
}

/** One thing to confirm. */
export function Tick({ checked, onChange, children }: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
}) {
  return (
    <label className="flex items-center gap-2 text-sm">
      <input type="checkbox" className="rounded border" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      {children}
    </label>
  );
}

interface TicksProps {
  label: string;
  ticked: string[];
  onChange: (ids: string[]) => void;
}

/** Tick as many as apply. */
export function TickList({ label, options, ticked, onChange }: TicksProps & { options: { id: string; name: string }[] }) {
  return (
    <fieldset>
      <legend className="mb-1 text-sm font-medium">{label}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">
        {options.map((option) => (
          <Tick
            key={option.id}
            checked={ticked.includes(option.id)}
            onChange={(on) => onChange(on ? [...ticked, option.id] : ticked.filter((id) => id !== option.id))}
          >
            {option.name}
          </Tick>
        ))}
      </div>
    </fieldset>
  );
}

export function ChildTicks(props: TicksProps) {
  const { children } = useChildren();
  return <TickList {...props} options={children.map((c) => ({ id: c.id, name: childDisplayName(c) }))} />;
}

export function StaffTicks(props: TicksProps) {
  const { staff } = useStaff();
  const name = useStaffName();
  return <TickList {...props} options={staff.map((m) => ({ id: m.id, name: name(m.id) }))} />;
}
