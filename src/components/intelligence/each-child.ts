"use client";

// One list per child who lives here, however many children that is.
//
// The intelligence screens read the first three children and stopped, so a
// fourth child's words and support never reached the page, or Cara.

import { useQueries } from "@tanstack/react-query";
import { api } from "@/hooks/use-api";
import { useChildren } from "@/components/young-people/child-select";

type Child = ReturnType<typeof useChildren>["children"][number];

export interface EachChild<T> {
  byChild: { child: Child; records: T[] }[];
  /** Every child's records in one list. */
  all: T[];
  isLoading: boolean;
  isError: boolean;
}

export function useEachChild<T>(list: "voice" | "interventions"): EachChild<T> {
  const { children, isLoading } = useChildren();
  return useQueries({
    queries: children.map((child) => ({
      // The same keys the one-child hooks use, so a save refreshes both.
      queryKey: list === "voice"
        ? ["intelligence", "voice", child.id, undefined]
        : ["intelligence", "interventions", child.id],
      queryFn: () => list === "voice"
        ? api.get<{ data: T[] }>(`/intelligence/voice?child_id=${encodeURIComponent(child.id)}`)
        : api.get<{ data: T[] }>(`/intelligence/interventions?child_id=${encodeURIComponent(child.id)}`),
    })),
    combine: (results) => {
      const byChild = children.map((child, i) => ({ child, records: results[i]?.data?.data ?? [] }));
      return {
        byChild,
        all: byChild.flatMap((c) => c.records),
        isLoading: isLoading || results.some((r) => r.isLoading),
        isError: results.some((r) => r.isError),
      };
    },
  });
}
