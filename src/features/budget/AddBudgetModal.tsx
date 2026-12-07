import { Plus } from "lucide-react";
import { runInAction } from "mobx";
import { observer } from "mobx-react-lite";
import { useState } from "react";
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

export const AddBudgetModal = observer(function AddBudgetModal() {
  const { ledger } = useLedger();
  const [dialog, setDialog] = useState<"envelope" | "group" | null>(null);
  const [name, setName] = useState("");
  const [group, setGroup] = useState<BudgetCategory | null>(null);

  const open = (kind: "envelope" | "group") => {
    setName("");
    setGroup(ledger?.budgetCategories[0] ?? null);
    setDialog(kind);
  };

  const create = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = name.trim();
    if (!ledger || !trimmed) return;
    runInAction(() => {
      if (dialog === "envelope") {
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
    setDialog(null);
  };

  return (
    <>
      <Dialog open={dialog !== null} onOpenChange={(isOpen) => !isOpen && setDialog(null)}>
        <DialogContent className="max-w-md">
          <form onSubmit={create} className="contents">
            <DialogHeader>
              <DialogTitle>{dialog === "envelope" ? "New envelope" : "New group"}</DialogTitle>
              <DialogDescription>
                {dialog === "envelope"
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
                  placeholder={dialog === "envelope" ? "Car repair" : "Bills"}
                />
              </Field>
              {dialog === "envelope" && (
                <Field label="Group">
                  <NativeSelect
                    value={group?.id ?? ""}
                    onChange={(e) =>
                      setGroup(ledger?.getBudgetCategoryByID(e.target.value) ?? null)
                    }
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
                Create {dialog === "envelope" ? "envelope" : "group"}
              </Button>
            </DialogFooter>
          </form>
        </DialogContent>
      </Dialog>

      <Button onClick={() => open("group")}>
        <Plus />
        New group
      </Button>
      <Button onClick={() => open("envelope")}>
        <Plus />
        New envelope
      </Button>
    </>
  );
});
