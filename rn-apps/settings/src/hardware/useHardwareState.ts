import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Hardware, type HardwareState } from "./Hardware";

/** Hardware summary, re-read whenever the page gains focus; null = unknown. */
export function useHardwareState(): [HardwareState | null, () => Promise<void>] {
  const [hardware, setHardware] = useState<HardwareState | null>(null);
  const refresh = useCallback(async () => {
    try {
      setHardware(await Hardware.getState());
    } catch (error) {
      console.error("hardware state read failed", error);
      setHardware(null);
    }
  }, []);
  useFocusEffect(
    useCallback(() => {
      void refresh();
    }, [refresh]),
  );
  return [hardware, refresh];
}
