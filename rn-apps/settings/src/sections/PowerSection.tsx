import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useHardwareState } from "../hardware/useHardwareState";
import { SectionHeader, SettingsCard, StatusRow } from "../components/SettingsUI";
import { SleepCard } from "./SleepSection";
import { copy } from "../strings";

export function PowerSection() {
  const [hardware] = useHardwareState();
  const batteryStatus = !hardware
    ? copy.unknown
    : hardware.battery.present
      ? `${hardware.battery.level}%${hardware.battery.charging ? " · charging" : ""}`
      : copy.notDetected;
  const powerStatus = hardware?.battery.pluggedIn ? copy.connectedToPower : copy.batteryOrDesktop;
  return (
    <>
      <SectionHeader title={copy.powerPage} summary={copy.powerSummary} />
      <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 16 }} horizontalAlignment="start">
        <SettingsCard title={copy.battery}>
          <StatusRow label={copy.status} value={batteryStatus} />
          <StatusRow label={copy.power} value={powerStatus} />
        </SettingsCard>
        <SleepCard />
      </Column>
    </>
  );
}
