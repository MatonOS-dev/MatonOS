import { useCallback, useEffect, useState } from "react";
import { Column, Row, Text, useMaterialColors } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, weight } from "@expo/ui/jetpack-compose/modifiers";
import { MatonOS } from "../bridge/MatonOS";
import { SectionHeader, SettingsCard, StatusRow } from "../components/SettingsUI";

type Usage = {
  memory: { total: number; available: number; used: number; cached: number; swapTotal: number; swapUsed: number };
  cpu: { model: string; cores: number; totalPercent: number; perCorePercent: number[]; freqMHz: (number | null)[] };
  gpus: { name: string; driver: string; vendorId: string; deviceId: string; busyPercent: number | null; vramUsed: number | null; vramTotal: number | null }[];
};
const bytes = (value: number) => {
  if (!Number.isFinite(value) || value < 0) return "Not reported";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let size = value;
  let index = 0;
  while (size >= 1024 && index < units.length - 1) { size /= 1024; index += 1; }
  return `${size.toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
};

export function SystemUsageSection() {
  const colors = useMaterialColors();
  const [usage, setUsage] = useState<Usage | null>(null);
  const read = useCallback((json: string) => {
    try { setUsage(JSON.parse(json) as Usage); }
    catch (error) { console.error("system usage event JSON invalid", error); }
  }, []);
  useEffect(() => {
    let active = true;
    void MatonOS.call("system", "usage").then((result) => {
      if (!active) return;
      if (!result.available) { console.error(`system usage unavailable: ${result.reason}`); return; }
      read(result.value);
    }).catch((error) => console.error("system usage read failed", error));
    const subscription = MatonOS.subscribe("system", "usage", (event) => read(event.json));
    return () => { active = false; subscription.remove(); };
  }, [read]);
  const coreRows = (usage?.cpu.perCorePercent ?? []).map((value, index) => (
    <StatusRow key={`cpu-${index}`} label={`Core ${index}`} value={`${value.toFixed(0)}%`} supporting={`${usage?.cpu.freqMHz[index]?.toFixed(0) ?? "—"} MHz  ${"▰".repeat(Math.max(0, Math.min(10, Math.round(value / 10))))}${"▱".repeat(10 - Math.max(0, Math.min(10, Math.round(value / 10))))}`} />
  ));
  const gpuRows = (usage?.gpus ?? []).map((gpu, index) => (
    <Column key={`gpu-${index}`} modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 2 }}>
      <StatusRow label={gpu.name || `GPU ${index}`} value={gpu.busyPercent === null ? "Not reported by the driver" : `${gpu.busyPercent}% busy`} supporting={`PCI ${gpu.vendorId}:${gpu.deviceId} · Driver: ${gpu.driver || "Unknown"}`} />
      <StatusRow label="Video memory" value={gpu.vramUsed === null || gpu.vramTotal === null ? "Not reported by the driver" : `${bytes(gpu.vramUsed)} / ${bytes(gpu.vramTotal)}`} />
    </Column>
  ));
  return <>
    <SectionHeader title="System usage" summary="Live memory, processor and graphics activity" />
    <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 16 }} horizontalAlignment="start">
      <SettingsCard title="Memory">
        <StatusRow label="Used" value={usage ? `${bytes(usage.memory.used)} / ${bytes(usage.memory.total)}` : "Loading…"} />
        <Text style={{ typography: "bodyMedium" }} color={colors.primary}>{usage ? `${"▰".repeat(Math.round((usage.memory.used / Math.max(1, usage.memory.total)) * 30))}${"▱".repeat(30 - Math.round((usage.memory.used / Math.max(1, usage.memory.total)) * 30))}` : ""}</Text>
        <StatusRow label="Available" value={usage ? bytes(usage.memory.available) : "—"} />
        <StatusRow label="Cached" value={usage ? bytes(usage.memory.cached) : "—"} />
        <StatusRow label="Swap" value={usage ? `${bytes(usage.memory.swapUsed)} / ${bytes(usage.memory.swapTotal)}` : "—"} />
      </SettingsCard>
      <SettingsCard title="Processor">
        <StatusRow label={usage?.cpu.model || "Processor"} value={usage ? `${usage.cpu.totalPercent.toFixed(0)}% · ${usage.cpu.cores} cores` : "Loading…"} />
        {coreRows}
      </SettingsCard>
      <SettingsCard title="Graphics">
        {gpuRows.length ? gpuRows : <Row modifiers={[weight(1)]}><Text style={{ typography: "bodyMedium" }} color={colors.onSurfaceVariant}>No graphics cards reported.</Text></Row>}
      </SettingsCard>
    </Column>
  </>;
}
