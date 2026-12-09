import { runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import { useEffect, useState } from "react";
import { ChoiceGroup, Field } from "@/components/Field";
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
import { Account } from "@/models/Account";
import { useLedger } from "@/utils/useLedger";

type AccountType = "budget" | "tracking";

interface CreateAccountModalProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  defaultType?: AccountType;
}

export const CreateAccountModal = observer(function CreateAccountModal({
  open,
  onOpenChange,
  defaultType = "budget",
}: CreateAccountModalProps) {
  const { ledger } = useLedger();
  const [name, setName] = useState("");
  const [type, setType] = useState<AccountType>(defaultType);

  useEffect(() => {
    if (!open) return;
    setName("");
    setType(defaultType);
  }, [open, defaultType]);

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    if (!ledger || !name.trim()) return;
    runInAction(() => {
      const account = new Account({ id: null, ledger });
      account.name = name.trim();
      account.type = type;
      ledger.accounts.push(account);
    });
    onOpenChange(false);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md">
        <form onSubmit={create} className="contents">
          <DialogHeader>
            <DialogTitle>New account</DialogTitle>
          </DialogHeader>
          <DialogBody>
            <Field label="Name">
              <Input
                autoFocus
                placeholder="Checking"
                value={name}
                onChange={(e) => setName(e.target.value)}
              />
            </Field>
            <Field label="Type" group>
              <ChoiceGroup
                name="account-type"
                value={type}
                onChange={setType}
                choices={[
                  {
                    value: "budget",
                    label: "Budget account",
                    description: "Its money goes into your envelopes.",
                  },
                  {
                    value: "tracking",
                    label: "Tracking account",
                    description: "Only its balance is followed, like savings or a loan.",
                  },
                ]}
              />
            </Field>
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            <Button variant="primary" type="submit" disabled={!name.trim()}>
              Create account
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
});
