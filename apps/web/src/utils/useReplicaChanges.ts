import { useEffect, useReducer } from "react";
import type { Device } from "@/app/device";

/** Renders again after each change of the device's cells */
export function useReplicaChanges(device: Device | null) {
  const [, changed] = useReducer((n: number) => n + 1, 0);
  useEffect(() => device?.client.replica.subscribe(() => changed()), [device]);
}
