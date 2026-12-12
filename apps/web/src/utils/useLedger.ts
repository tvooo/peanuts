import { createContext, useContext } from "react";
import type { Device } from "@/app/device";
import type { Ledger } from "@/models/Ledger";

interface LedgerContextValue {
  /** The ledger this tab shows */
  ledger: Ledger | null;
  device: Device | null;
  /** Shows a ledger; a loading indicator shows while it builds */
  openLedger: (space: string) => Promise<void>;
  /** Runs `task` behind a loading indicator that says `what` */
  busy: <T>(what: string, task: () => Promise<T>) => Promise<T>;
}

const LedgerContext = createContext<LedgerContextValue>({
  ledger: null,
  device: null,
  openLedger: () => Promise.resolve(),
  busy: (_, task) => task(),
});

const useLedger = () => {
  return useContext(LedgerContext);
};

export { LedgerContext, useLedger };
