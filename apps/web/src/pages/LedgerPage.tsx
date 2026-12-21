import { useMemo } from "react";
import { PageHeader } from "@/components/Page";
import { Textarea } from "@/components/ui/textarea";
import { exportLedgerFile } from "@/models/ledgerFile";
import { PageLayout } from "@/PageLayout";
import { useLedger } from "@/utils/useLedger";

export const LedgerPage = () => {
  const { ledger } = useLedger();
  const source = useMemo(
    () => (ledger ? JSON.stringify(exportLedgerFile(ledger), null, 2) : ""),
    [ledger]
  );
  return (
    <PageLayout>
      <PageHeader title="Ledger source" />
      <Textarea
        className="min-h-0 flex-1 rounded-none border-0 px-8 py-4 font-mono text-xs focus-visible:ring-0"
        defaultValue={source}
      />
    </PageLayout>
  );
};
