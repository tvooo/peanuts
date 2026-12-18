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
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { NativeSelect } from "@/components/ui/native-select";
import { Budget, BudgetCategory } from "@/models/Budget";
import { useLedger } from "@/utils/useLedger";

/** What to create: an envelope, in a group unless it's given as null, or a group */
export type NewBudget = { kind: "envelope"; group?: BudgetCategory | null } | { kind: "group" };

export const NewBudgetDialog = observer(function NewBudgetDialog({
  request,
  onClose,
}: {
  request: NewBudget | null;
  onClose: () => void;
}) {
  const { ledger } = useLedger();
  // Kept while the dialog closes
  const [kind, setKind] = useState<NewBudget["kind"]>("envelope");
  const [name, setName] = useState("");
  const [group, setGroup] = useState<BudgetCategory | null>(null);

  useEffect(() => {
    if (!request) return;
    setKind(request.kind);
    setName("");
    setGroup(
      request.kind === "envelope" && request.group !== undefined
        ? request.group
        : (ledger?.budgetCategories[0] ?? null)
    );
  }, [request, ledger]);

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!ledger || !trimmed) return;
    runInAction(() => {
      if (kind === "envelope") {
        const budget = new Budget({ ledger, id: null });
        budget.name = trimmed;
        budget.budgetCategory = group;
        ledger.addBudget(budget);
      } else {
        const category = new BudgetCategory({ ledger, id: null });
        category.name = trimmed;
        ledger.addBudgetCategory(category);
      }
    });
    onClose();
  };

  return (
    <Dialog open={request !== null} onOpenChange={(isOpen) => !isOpen && onClose()}>
      <DialogContent className="max-w-md">
        <form onSubmit={create} className="contents">
          <DialogHeader>
            <DialogTitle>{kind === "envelope" ? "New envelope" : "New group"}</DialogTitle>
            <DialogDescription>
              {kind === "envelope"
                ? "An envelope holds money for one purpose."
                : "Groups keep related envelopes together."}
            </DialogDescription>
          </DialogHeader>
          <DialogBody>
            <Field label="Name">
              <Input
                autoFocus
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={kind === "envelope" ? "Car repair" : "Bills"}
              />
            </Field>
            {kind === "envelope" && (
              <Field label="Group">
                <NativeSelect
                  value={group?.id ?? ""}
                  onChange={(e) => setGroup(ledger?.getBudgetCategoryByID(e.target.value) ?? null)}
                >
                  <option value="">No group</option>
                  {ledger?.budgetCategories.map((category) => (
                    <option key={category.id} value={category.id}>
                      {category.name}
                    </option>
                  ))}
                </NativeSelect>
              </Field>
            )}
          </DialogBody>
          <DialogFooter>
            <DialogClose asChild>
              <Button type="button">Cancel</Button>
            </DialogClose>
            <Button variant="primary" type="submit" disabled={!name.trim()}>
              Create {kind === "envelope" ? "envelope" : "group"}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  );
});
