import { Plus } from "lucide-react";
import { runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { Field } from "@/components/Field";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogBody,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { Payee } from "@/models/Payee";
import { useLedger } from "@/utils/useLedger";

interface PayeeModalProps {
  /** Existing payee to rename; null creates a new one */
  payee: Payee | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
}

export const PayeeModal = observer(function PayeeModal({
  payee,
  open,
  onOpenChange,
}: PayeeModalProps) {
  const { ledger } = useLedger();
  const [name, setName] = useState("");

  useEffect(() => {
    if (open) setName(payee?.name ?? "");
  }, [open, payee]);

  const confirm = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!trimmed) return;
    if (payee) {
      payee.setName(trimmed);
    } else {
      runInAction(() => {
        const newPayee = new Payee({ ledger: ledger!, id: null });
        newPayee.name = trimmed;
        ledger!.payees.push(newPayee);
      });
    }
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={confirm} className="contents">
          <DialogHeader>
            <DialogTitle>{payee ? "Rename payee" : "New payee"}</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Field label="Name">
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                onFocus={(e) => e.currentTarget.select()}
                placeholder="Grocery store"
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            <Button variant="primary" type="submit" disabled={!name.trim()}>
              {payee ? "Rename" : "Create payee"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
});

export const AddPayeeModal = observer(function AddPayeeModal() {
  const [open, setOpen] = useState(false);
  return (
    <>
      <PayeeModal payee={null} open={open} onOpenChange={setOpen} />
      <Button onClick={() => setOpen(true)}>
        <Plus />
        New payee
      </Button>
    </>
  );
});
