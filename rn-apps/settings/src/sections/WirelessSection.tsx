import { useCallback, useRef, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Column } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { MatonOS } from "../bridge/MatonOS";
import { ModeRow, SectionHeader, SettingsCard, StatusRow } from "../components/SettingsUI";
import { copy } from "../strings";

type RadioDevice = {
  interface: string;
  driver: string;
  perm_mac: string;
  mac?: string;
  address?: string;
  simulated?: boolean;
  selected?: boolean;
  bound?: boolean;
  name?: string;
  bus?: string;
};
type RadioTarget = "wifi" | "bluetooth";

async function readRadioDevices(target: RadioTarget): Promise<RadioDevice[] | null> {
  try {
    const result = await MatonOS.call(target, "list_devices");
    if (!result.available) {
      console.error(`${target} device list unavailable: ${result.reason}`);
      return null;
    }
    return (JSON.parse(result.value) as { devices?: RadioDevice[] }).devices ?? [];
  } catch (error) {
    console.error(`${target} device list read failed`, error);
    return null;
  }
}

export function WirelessSection() {
  const [wifiDevices, setWifiDevices] = useState<RadioDevice[] | null>(null);
  const [bluetoothDevices, setBluetoothDevices] = useState<RadioDevice[] | null>(null);
  const refresh = useCallback(async () => {
    setWifiDevices(await readRadioDevices("wifi"));
    setBluetoothDevices(await readRadioDevices("bluetooth"));
  }, []);
  // One switch at a time: each one cycles the radio and can take up to 30 s.
  const switching = useRef(false);
  const selectRadioDevice = useCallback(async (target: RadioTarget, device: RadioDevice, active: boolean) => {
    // The hwsim radio is only a stand-in (wifid refuses it), and re-selecting the
    // active device would drop every connection for nothing.
    if (device.simulated || active || switching.current) return;
    // wifid also accepts the interface name; btd needs the controller address.
    const identity = device.perm_mac || device.address || (target === "wifi" ? device.interface : "");
    if (!identity) {
      console.error(`${target} device has no selectable permanent address: ${device.interface}`);
      return;
    }
    switching.current = true;
    try {
      const result = await MatonOS.call(target, "select_device", { device: identity, persist: true });
      if (!result.available) {
        console.error(`${target} selection unavailable for ${identity}: ${result.reason}`);
        return;
      }
      await refresh();
    } catch (error) {
      console.error(`${target} selection failed for ${identity}`, error);
    } finally {
      switching.current = false;
    }
  }, [refresh]);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      // Hotplug and bridge renames/binds arrive as devices_changed.
      const subscriptions = [
        MatonOS.subscribe("wifi", "devices_changed", () => void refresh()),
        MatonOS.subscribe("bluetooth", "devices_changed", () => void refresh()),
      ];
      return () => subscriptions.forEach((subscription) => subscription.remove());
    }, [refresh]),
  );
  const wifiDeviceRows = (wifiDevices ?? []).map((device) => {
    const active = device.interface === "wlan0";
    const identifier = device.perm_mac || device.mac || copy.unknown;
    const driver = device.driver || copy.unknown;
    const details = `${driver} · ${identifier}${device.simulated ? ` · ${copy.virtualRadio}` : ""}${active ? ` · ${copy.active}` : ""}`;
    return (
      <ModeRow
        key={`wifi-${device.interface}-${identifier}`}
        title={device.interface}
        description={details}
        selected={active}
        onSelect={() => void selectRadioDevice("wifi", device, active)}
      />
    );
  });
  const bluetoothDeviceRows = (bluetoothDevices ?? []).map((device) => {
    const identifier = device.perm_mac || device.address || copy.unknown;
    // bound = in use by Android; selected is only the saved preference.
    const active = device.bound === true;
    const driver = device.driver || copy.unknown;
    const details = `${device.name || device.interface} · ${driver} · ${identifier}${device.bus ? ` · ${device.bus}` : ""}${active ? ` · ${copy.active}` : ""}`;
    return (
      <ModeRow
        key={`bluetooth-${device.interface}-${identifier}`}
        title={device.interface || device.name || copy.unknown}
        description={details}
        selected={active}
        onSelect={() => void selectRadioDevice("bluetooth", device, active)}
      />
    );
  });
  // The daemon lists are the source of truth; null means the list could not be read.
  const wifiStatus =
    wifiDevices === null
      ? copy.unknown
      : wifiDevices.some((device) => !device.simulated)
        ? copy.physicalAdapter
        : wifiDevices.length > 0
          ? copy.virtualRadio
          : copy.notDetected;
  const bluetoothStatus =
    bluetoothDevices === null
      ? copy.unknown
      : bluetoothDevices.some((device) => device.bound)
        ? copy.physicalController
        : copy.notDetected;
  return (
    <>
      <SectionHeader title={copy.wireless} summary={copy.wirelessSummary} />
      <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 16 }} horizontalAlignment="start">
        <SettingsCard title={copy.wifi}>
          <StatusRow label={copy.wifi} value={wifiStatus} />
          {wifiDeviceRows}
        </SettingsCard>
        <SettingsCard title={copy.bluetooth}>
          <StatusRow label={copy.bluetooth} value={bluetoothStatus} />
          {bluetoothDeviceRows}
        </SettingsCard>
      </Column>
    </>
  );
}
