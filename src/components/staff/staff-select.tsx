"use client";

import { useMemo } from "react";
import { useQuery } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { worksHere } from "@/lib/staffing/works-here";

/**
 * id -> the staff member's name, from the API.
 *
 * Pages resolve a stored staff id through getStaffName() in @/lib/seed-data,
 * which reads the demo seed's array. On a live tenant every real staff id
 * misses and renders "Unknown", so a record shows who wrote it only on the
 * demo.
 */

export interface StaffOption {
  id: string;
  full_name?: string | null;
  first_name?: string | null;
  last_name?: string | null;
  role?: string | null;
  is_active?: boolean | null;
  employment_status?: string | null;
}

/** Everybody the home has a record of: people who have left are still named on
 *  what they wrote. */
const EVERYBODY = {
  queryKey: ["staff", "everybody"],
  queryFn: () => api.get<{ data: StaffOption[] }>("/staff?status=all"),
  staleTime: 5 * 60_000,
};

export function useStaffName() {
  const { data } = useQuery(EVERYBODY);
  return useMemo(() => {
    const byId = new Map((data?.data ?? []).map((m) => [m.id, m]));
    return (id: string | null | undefined): string => {
      if (!id) return "Not recorded";
      const m = byId.get(id);
      if (!m) return "Unknown staff member";
      const full = m.full_name?.trim();
      if (full) return full;
      const parts = [m.first_name, m.last_name].filter(Boolean).join(" ").trim();
      return parts || "Unnamed staff member";
    };
  }, [data]);
}

/** The home's staff, from the API. Pages hardcode this list as the demo seed's
 *  eight people, so on a live tenant the picker offers staff who do not work
 *  there and omits everyone who does. */
export function useStaff(opts?: { includeFormer?: boolean }) {
  const q = useQuery(EVERYBODY);
  const staff = useMemo(() => {
    const all = q.data?.data ?? [];
    return opts?.includeFormer ? all : all.filter(worksHere);
  }, [q.data, opts?.includeFormer]);
  return { staff, isLoading: q.isLoading };
}

/** The name of whoever holds a post, from the home's own staff list. Blank when nobody does. */
export function usePostHolder(role: string): string {
  const { staff } = useStaff();
  const nameOf = useStaffName();
  const holder = staff.find((person) => person.role === role);
  return holder ? nameOf(holder.id) : "";
}

export function StaffSelect({
  value, onChange, id, placeholder = "Select staff member", includeFormer = false, disabled,
}: {
  value: string;
  onChange: (id: string) => void;
  id?: string;
  placeholder?: string;
  /** Also offers people who are suspended or have left, and says so. */
  includeFormer?: boolean;
  disabled?: boolean;
}) {
  const { staff, isLoading } = useStaff({ includeFormer });
  const name = useStaffName();
  return (
    <Select value={value} onValueChange={onChange} disabled={disabled || isLoading}>
      <SelectTrigger id={id}>
        <SelectValue
          placeholder={
            isLoading ? "Loading staff\u2026"
            : staff.length === 0 ? "No staff on record"
            : placeholder
          }
        />
      </SelectTrigger>
      <SelectContent>
        {staff.map((m) => (
          <SelectItem key={m.id} value={m.id}>
            {name(m.id)}{worksHere(m) ? "" : m.employment_status === "suspended" ? " (suspended)" : " (no longer working here)"}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
