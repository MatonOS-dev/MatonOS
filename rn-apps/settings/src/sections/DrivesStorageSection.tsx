import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Column, Text, useMaterialColors } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { MatonOS } from "../bridge/MatonOS";
import { ActionButton, SectionHeader, SettingsCard, StatusRow } from "../components/SettingsUI";

type Partition = { name: string; mountPoint: string | null; filesystem: string | null; used: number | null; free: number | null };
type Disk = { name: string; model: string; serialLast4: string; size: number; transport: string; rotational: boolean | null; removable: boolean | null; partitions: Partition[]; health: string; testStatus: string; smart: Record<string, string | number | boolean | null> };
type DriveState = { disks: Disk[]; storage: { total: number; used: number; free: number; categories: Record<string, number>; volumes: { id: string; description: string; mountPoint: string; total: number; used: number; free: number }[] }; lastRuns: Record<string, number> };
const formatBytes = (value: number) => {
  if (!Number.isFinite(value) || value < 0) return "—";
  const units = ["B", "KiB", "MiB", "GiB", "TiB"];
  let amount = value; let unit = 0;
  while (amount >= 1024 && unit < units.length - 1) { amount /= 1024; unit += 1; }
  return `${amount.toFixed(unit ? 1 : 0)} ${units[unit]}`;
};
const categoryNames: Record<string, string> = { apps: "Apps", linuxApps: "Linux apps", images: "Images", videos: "Videos", audio: "Audio", documents: "Documents & other", system: "System", free: "Free" };
const categoryGlyphs: Record<string, string> = { apps: "▰", linuxApps: "▰", images: "▱", videos: "▪", audio: "▫", documents: "◼", system: "◻", free: "·" };
const when = (time: number | undefined) => time ? new Date(time).toLocaleString() : "Never";
function categoryBar(categories: Record<string, number> | undefined) {
  const items = Object.entries(categories ?? {}).filter(([, size]) => size > 0);
  const sum = items.reduce((total, [, size]) => total + size, 0);
  if (sum <= 0) return "";
  let used = 0;
  return items.map(([key, size], index) => {
    const end = index === items.length - 1 ? 40 : Math.round((used + size) / sum * 40);
    const start = Math.round(used / sum * 40);
    used += size;
    return (categoryGlyphs[key] ?? "▰").repeat(Math.max(0, end - start));
  }).join("");
}

export function DrivesStorageSection() {
  const colors = useMaterialColors();
  const [state, setState] = useState<DriveState | null>(null);
  const [lastRun, setLastRun] = useState<Record<string, number>>({});
  const [message, setMessage] = useState("");
  const refresh = useCallback(async () => {
    try {
      const result = await MatonOS.call("system", "drives");
      if (!result.available) throw new Error(`drive inventory unavailable: ${result.reason}`);
      setState(JSON.parse(result.value) as DriveState);
    } catch (error) { console.error("drive inventory read failed", error); }
  }, []);
  useFocusEffect(useCallback(() => {
    void refresh();
    const subscription = MatonOS.subscribe("system", "drives", () => void refresh());
    const maintenance = MatonOS.subscribe("system", "maintenance", (event) => {
      try {
        const result = JSON.parse(event.json) as { command: string; succeeded: boolean; freedBytes?: number };
        if (result.command === "clear_caches") {
          setMessage(result.succeeded ? `App caches cleared: ${formatBytes(result.freedBytes ?? 0)} freed.` : "App cache cleanup failed. See system logs.");
        } else {
          setMessage(result.succeeded ? "Storage optimisation completed." : "Storage optimisation failed. See system logs.");
        }
        void refresh();
      } catch (error) { console.error("maintenance event JSON invalid", error); }
    });
    return () => { subscription.remove(); maintenance.remove(); };
  }, [refresh]));
  const run = async (command: string, label: string, disk?: string) => {
    try {
      const result = await MatonOS.call("system", command, disk ? { disk } : {});
      if (!result.available) throw new Error(`${command} unavailable: ${result.reason}`);
      const parsed = JSON.parse(result.value) as { message?: string; freedBytes?: number };
      setMessage(parsed.freedBytes === undefined ? (parsed.message ?? `${label} started.`) : `${label}: ${formatBytes(parsed.freedBytes)} freed.`);
      setLastRun((previous) => ({ ...previous, [command + (disk ?? "")]: Date.now() }));
      if (command === "quick_self_test") await refresh();
    } catch (error) { console.error(`${command} failed${disk ? ` disk=${disk}` : ""}`, error); setMessage(`${label} failed. See system logs.`); }
  };
  const diskCards = (state?.disks ?? []).map((disk) => {
    const partitionRows = disk.partitions.map((partition) => <StatusRow key={partition.name} label={partition.name} value={partition.mountPoint ?? "Not mounted"} supporting={partition.mountPoint ? `${partition.filesystem ?? "Unknown filesystem"} · ${formatBytes(partition.used ?? -1)} used · ${formatBytes(partition.free ?? -1)} free` : ""} />);
    const smartRows = Object.entries(disk.smart).map(([key, value]) => <StatusRow key={`${disk.name}-${key}`} label={key} value={value === null ? "Not available" : String(value)} />);
    return <SettingsCard key={disk.name} title={disk.model || disk.name}>
      <StatusRow label="Capacity" value={formatBytes(disk.size)} supporting={`${disk.transport} · ${disk.rotational === null ? "Rotation not reported" : disk.rotational ? "Rotational" : "Solid state"}${disk.removable === true ? " · Removable" : ""}`} />
      <StatusRow label="Serial number" value={disk.serialLast4 ? `••••${disk.serialLast4}` : "Not reported"} />
      <StatusRow label="Health" value={disk.health} />
      <StatusRow label="Self-test status" value={disk.testStatus} />
      {smartRows}
      {partitionRows}
      <ActionButton label="Run quick drive self-test" variant="text" onClick={() => void run("quick_self_test", "Self-test", disk.name)} />
      <Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>Last run: {when(state?.lastRuns?.[`quick_self_test_${disk.name}`] ?? lastRun[`quick_self_test${disk.name}`])}</Text>
    </SettingsCard>;
  });
  const categoryRows = Object.entries(state?.storage.categories ?? {}).map(([key, value]) => <StatusRow key={key} label={categoryNames[key] ?? key} value={formatBytes(value)} />);
  const volumeRows = (state?.storage.volumes ?? []).map((volume) => <StatusRow key={volume.id} label={volume.description || volume.id} value={`${formatBytes(volume.used)} used · ${formatBytes(volume.free)} free`} supporting={`${volume.mountPoint} · ${formatBytes(volume.total)} total`} />);
  return <>
    <SectionHeader title="Drives & storage" summary="Physical drives, health and used space" />
    <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 16 }} horizontalAlignment="start">
      <SettingsCard title="Drives">
        {diskCards.length ? diskCards : <StatusRow label="Drives" value={state ? "No physical drives found" : "Loading…"} />}
      </SettingsCard>
      <SettingsCard title="Storage breakdown">
        {volumeRows}
        <StatusRow label="Total" value={state ? formatBytes(state.storage.total) : "Loading…"} />
        <StatusRow label="Used" value={state ? formatBytes(state.storage.used) : "—"} />
        <StatusRow label="Free" value={state ? formatBytes(state.storage.free) : "—"} />
        <Text style={{ typography: "bodyMedium" }} color={colors.primary}>{categoryBar(state?.storage.categories)}</Text>
        {categoryRows}
      </SettingsCard>
      <SettingsCard title="Maintenance">
        <ActionButton label="Optimise storage now" onClick={() => void run("optimise_storage", "Optimise storage")} />
        <Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>Last run: {when(state?.lastRuns?.optimise_storage ?? lastRun.optimise_storage)}</Text>
        <ActionButton label="Clear app caches" variant="text" onClick={() => void run("clear_caches", "Clear app caches")} />
        <Text style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>Last run: {when(state?.lastRuns?.clear_caches ?? lastRun.clear_caches)}</Text>
        {message ? <Text style={{ typography: "bodyMedium" }} color={colors.onSurfaceVariant}>{message}</Text> : null}
      </SettingsCard>
    </Column>
  </>;
}
