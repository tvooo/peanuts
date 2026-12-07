import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { ChoiceGroup } from "@/components/Field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import type { Ledger } from "@/models/Ledger";
import type { Payee } from "@/models/Payee";
import { useLedger } from "@/utils/useLedger";

interface MergePayeesModalProps {
  payees: Payee[];
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onMerged: () => void;
}

function countTransactions(ledger: Ledger): Map<string, number> {
  const counts = new Map<string, number>();
  for (const transaction of ledger.transactions) {
    if (!transaction.payee) continue;
    counts.set(transaction.payee.id, (counts.get(transaction.payee.id) ?? 0) + 1);
  }
  return counts;
}

export const MergePayeesModal = observer(function MergePayeesModal({
  payees,
  open,
  onOpenChange,
  onMerged,
}: MergePayeesModalProps) {
  const { ledger } = useLedger();
  const [targetId, setTargetId] = useState<string | null>(null);

  // Default to keeping the most-used payee
  // biome-ignore lint/correctness/useExhaustiveDependencies: initialize the target once per dialog opening
  useEffect(() => {
    if (!open || !ledger) return;
    const counts = countTransactions(ledger);
    const best = [...payees].sort((a, b) => (counts.get(b.id) ?? 0) - (counts.get(a.id) ?? 0))[0];
    setTargetId(best?.id ?? null);
  }, [open]);

  if (!ledger) return null;

  const counts = countTransactions(ledger);
  const target = payees.find((p) => p.id === targetId);

  const confirm = () => {
    if (!target) return;
    ledger.mergePayees(
      target,
      payees.filter((p) => p.id !== target.id)
    );
    onOpenChange(false);
    onMerged();
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <DialogHeader>
          <DialogTitle>Merge payees</DialogTitle>
          <DialogDescription>
            Choose which payee to keep. The others&apos; transactions and import aliases move to it,
            and they are deleted.
          </DialogDescription>
        </DialogHeader>

        <DialogBody>
          <ChoiceGroup
            name="merge-target"
            value={targetId}
            onChange={setTargetId}
            choices={payees.map((payee) => {
              const count = counts.get(payee.id) ?? 0;
              return {
                value: payee.id,
                label: payee.name,
                aside: `${count} ${count === 1 ? "transaction" : "transactions"}`,
              };
            })}
          />
        </DialogBody>

        <DialogFooter>
          <DialogClose asChild>
            <Button>Cancel</Button>
          </DialogClose>
          <Button variant="primary" onClick={confirm} disabled={!target}>
            Merge into “{target?.name}”
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
});
