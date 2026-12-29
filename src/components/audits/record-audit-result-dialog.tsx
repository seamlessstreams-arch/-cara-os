"use client";

import { useId, useState } from "react";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Loader2 } from "lucide-react";
import { toast } from "sonner";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { api } from "@/hooks/use-api";
import { toastSuccess } from "@/lib/toast";
import type { Audit } from "@/types/extended";

/** Finishing an audit: what it scored and what it found. Nothing is filled in for
 *  the person, and an audit nobody scores is kept as "not scored", never as 0%. */
export function RecordAuditResultDialog({ audit, onClose }: { audit: Audit; onClose: () => void }) {
  const id = useId();
  const qc = useQueryClient();
  const [score, setScore] = useState("");
  const [outOf, setOutOf] = useState(String(audit.max_score || 100));
  const [findings, setFindings] = useState("");
  const [actions, setActions] = useState("");

  const save = useMutation({
    mutationFn: () =>
      api.patch(`/audits/${audit.id}`, { status: "completed", score, max_score: outOf, findings, actions }),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["audits"] });
      qc.invalidateQueries({ queryKey: ["audit", audit.id] });
      toastSuccess("Audit completed", audit.title);
      onClose();
    },
  });

  function submit() {
    if (!findings || !actions) {
      toast.error("Please say how many findings and actions there were. Enter 0 if there were none.");
      return;
    }
    save.mutate();
  }

  const field = (label: string, name: string, value: string, onChange: (value: string) => void) => (
    <div>
      <label htmlFor={`${id}-${name}`} className="mb-1 block text-sm font-medium">{label}</label>
      <Input
        id={`${id}-${name}`}
        type="number"
        min={0}
        value={value}
        onChange={(e) => onChange(e.target.value)}
      />
    </div>
  );

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>Record result: {audit.title}</DialogTitle>
        </DialogHeader>
        <div className="grid grid-cols-2 gap-4">
          {field("Score", "score", score, setScore)}
          {field("Out of", "out-of", outOf, setOutOf)}
        </div>
        <p className="-mt-2 text-xs text-[var(--cs-text-muted)]">Leave the score blank if this audit isn&apos;t scored.</p>
        <div className="grid grid-cols-2 gap-4">
          {field("Number of findings *", "findings", findings, setFindings)}
          {field("Number of actions *", "actions", actions, setActions)}
        </div>
        <p className="text-xs text-[var(--cs-text-muted)]">
          Saved in your name with today&apos;s date. It can&apos;t be changed afterwards.
        </p>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>Cancel</Button>
          <Button onClick={submit} disabled={save.isPending} className="gap-1.5">
            {save.isPending && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            {save.isPending ? "Saving…" : "Complete audit"}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
