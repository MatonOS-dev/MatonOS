import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useHardwareState } from "../hardware/useHardwareState";
import { SectionHeader } from "../components/SettingsUI";
import { DisplayCards } from "./DisplaySection";
import { copy } from "../strings";

export function DisplayPageSection() {
  const [hardware] = useHardwareState();
  const graphicsStatus =
    !hardware || hardware.gpu.present === null
      ? copy.unknown
      : hardware.gpu.present
        ? hardware.gpu.software
          ? copy.software
          : copy.hardwareRenderer
        : copy.notDetected;
  return (
    <>
      <SectionHeader title={copy.display} summary={copy.displaySummary} />
      <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 16 }} horizontalAlignment="start">
        <DisplayCards renderer={graphicsStatus} />
      </Column>
    </>
  );
}
