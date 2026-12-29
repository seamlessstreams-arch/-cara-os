"use client";

import { useState } from "react";
import { useChildren } from "@/components/young-people/child-select";
import { isLiveTenant } from "@/lib/db/live-mode";
import { childDisplayName } from "@/lib/people/child-display-name";

/** The demo's progress and voice records are about these three, who aren't on its own list of children. */
const SAMPLE = [{ id: "child-a", name: "Child A" }, { id: "child-b", name: "Child B" }, { id: "child-c", name: "Child C" }];

/** Which child a page of records is about: this home's children, starting with the first. */
export function useRecordChildren(sample: { id: string; name: string }[] = SAMPLE) {
  const { children: onRoll } = useChildren();
  const [picked, setChildId] = useState("");
  const children = isLiveTenant() ? onRoll.map((c) => ({ id: c.id, name: childDisplayName(c) })) : sample;
  const child = children.find((c) => c.id === picked) ?? children[0];
  return { children, childId: child?.id ?? "", childName: child?.name ?? "", setChildId };
}
