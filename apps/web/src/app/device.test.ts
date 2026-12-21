import "fake-indexeddb/auto";
import { describe, expect, it } from "vitest";
import { Ledger } from "@/models/Ledger";
import { exportLedgerFile } from "@/models/ledgerFile";
import { importLedger, ledgersIn } from "@/models/session";
import { type Device, openDevice, saveSnapshotIfMany } from "./device";

// The samples (scripts/sample-ledgers.ts), and the anonymized ledger where it's checked out
const ledgerFiles: Record<string, string> = {
  ...import.meta.glob("../../../../samples/*.json", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
  ...import.meta.glob("../../../../anon-budget.json", {
    query: "?raw",
    import: "default",
    eager: true,
  }),
};

const exported = (device: Device, space: string) => {
  const ledger = new Ledger(device.client, space);
  const file = exportLedgerFile(ledger);
  ledger.dispose();
  return file;
};

describe("a device", () => {
  it.each(Object.entries(ledgerFiles))(
    "keeps an imported ledger file across launches: %s",
    async (_, json) => {
      const device = await openDevice(() => {});
      const space = await importLedger(device, JSON.parse(json));
      await device.client.generate();
      await saveSnapshotIfMany(device.client);
      const before = exported(device, space);
      device.close();

      const again = await openDevice(() => {});
      expect(ledgersIn(again.client.replica).map((l) => l.space)).toContain(space);
      expect([...again.client.replica.unreadable()]).toEqual([]);
      // From the snapshot, or from too few cells to need one
      expect(again.client.unsaved).toBeLessThan(5000);
      expect(exported(again, space)).toEqual(before);
      again.close();
    },
    300_000
  );
});
