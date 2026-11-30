import { useCallback, useRef, useState } from "react";
import { useFocusEffect, useRouter } from "expo-router";
import { Column, RadioButton, Row, Slider, Text, useMaterialColors } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, weight } from "@expo/ui/jetpack-compose/modifiers";
import { Hardware, type HardwareState } from "../hardware/Hardware";
import { MatonOS } from "../bridge/MatonOS";
import {
  ActionButton,
  ModeRow,
  SectionHeader,
  SettingsCard,
  SliderLabel,
  StatusRow,
} from "../components/SettingsUI";
import { DisplayCards } from "./DisplaySection";
import { SleepCard } from "./SleepSection";
import { copy, numberFormat } from "../strings";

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
type AudioDevice = { id: string; name: string; multiplier: number };
type RemoteSpeaker = { id: string; name: string; setUp: boolean; connected: boolean };
function speakerStatus(speaker: RemoteSpeaker) {
  if (speaker.connected) return copy.speakerConnected;
  if (speaker.setUp) return copy.speakerReconnect;
  return copy.speakerSetUp;
}
async function readAudioDevices(command: "get_devices" | "get_input_devices"): Promise<AudioDevice[]> {
  try {
    const result = await MatonOS.call("audio", command);
    if (!result.available) {
      console.error(`audio ${command} unavailable: ${result.reason}`);
      return [];
    }
    return (JSON.parse(result.value) as { devices?: AudioDevice[] }).devices ?? [];
  } catch (error) {
    console.error(`audio ${command} read failed`, error);
    return [];
  }
}
export function HardwareSection() {
  const colors = useMaterialColors();
  const [hardware, setHardware] = useState<HardwareState | null>(null);
  const [defaultOutput, setDefaultOutput] = useState("");
  const [audioDevices, setAudioDevices] = useState<AudioDevice[]>([]);
  const [defaultInput, setDefaultInput] = useState("");
  const [micDevices, setMicDevices] = useState<AudioDevice[]>([]);
  const [remoteSpeakers, setRemoteSpeakers] = useState<RemoteSpeaker[]>([]);
  const [wifiDevices, setWifiDevices] = useState<RadioDevice[] | null>(null);
  const [bluetoothDevices, setBluetoothDevices] = useState<RadioDevice[] | null>(null);
  const router = useRouter();
  const refreshHardware = useCallback(async () => {
    try {
      setHardware(await Hardware.getState());
    } catch {
      setHardware(null);
    }
    try {
      setDefaultOutput(await Hardware.getDefaultAudioOutput());
    } catch (error) {
      console.error("default audio output read failed", error);
    }
    try {
      setDefaultInput(await Hardware.getDefaultAudioInput());
    } catch (error) {
      console.error("default audio input read failed", error);
    }
    const devices = await readAudioDevices("get_devices");
    setAudioDevices(devices);
    setMicDevices(await readAudioDevices("get_input_devices"));
    // Every speaker discovered nearby; set-up ones that connected are also in the output list.
    try {
      const result = await MatonOS.call("hardware", "network_speakers");
      const speakers = result.available ? (JSON.parse(result.value) as Array<{ id: string; name: string; setUp: boolean }>) : [];
      const usable = new Set(devices.map((device) => device.id));
      setRemoteSpeakers(speakers.map((speaker) => ({ ...speaker, connected: usable.has(speaker.id) })));
    } catch (error) {
      console.error("network speaker list read failed", error);
      setRemoteSpeakers([]);
    }
    for (const [target, setDevices] of [
      ["wifi", setWifiDevices],
      ["bluetooth", setBluetoothDevices],
    ] as const) {
      try {
        const result = await MatonOS.call(target, "list_devices");
        if (!result.available) {
          console.error(`${target} device list unavailable: ${result.reason}`);
          setDevices(null);
          continue;
        }
        const state = JSON.parse(result.value) as { devices?: RadioDevice[] };
        setDevices(state.devices ?? []);
      } catch (error) {
        console.error(`${target} device list read failed`, error);
        setDevices(null);
      }
    }
  }, []);
  // One switch at a time: each one cycles the radio and can take up to 30 s.
  const switching = useRef(false);
  const selectRadioDevice = useCallback(async (target: "wifi" | "bluetooth", device: RadioDevice, active: boolean) => {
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
      await refreshHardware();
    } catch (error) {
      console.error(`${target} selection failed for ${identity}`, error);
    } finally {
      switching.current = false;
    }
  }, [refreshHardware]);
  // Output boost and microphone level share the HAL's per-device multiplier.
  const updateDeviceBoost = useCallback((id: string, value: number) => {
    const multiplier = Math.max(0.5, Math.min(1.5, Math.round(value * 100) / 100));
    const apply = (devices: AudioDevice[]) => devices.map((device) => device.id === id ? { ...device, multiplier } : device);
    setAudioDevices(apply);
    setMicDevices(apply);
    void MatonOS.call("audio", "set_boost", { id, multiplier }).then((result) => {
      if (!result.available) console.error(`audio boost update unavailable: ${result.reason}`);
    }).catch((error) => console.error(`audio boost update failed id=${id}`, error));
  }, []);
  useFocusEffect(
    useCallback(() => {
      void refreshHardware();
      // Hotplug and bridge renames/binds arrive as devices_changed.
      const subscriptions = [
        MatonOS.subscribe("wifi", "devices_changed", () => void refreshHardware()),
        MatonOS.subscribe("bluetooth", "devices_changed", () => void refreshHardware()),
      ];
      return () => subscriptions.forEach((subscription) => subscription.remove());
    }, [refreshHardware]),
  );
  const batteryStatus = !hardware
    ? copy.unknown
    : hardware.battery.present
      ? `${hardware.battery.level}%${hardware.battery.charging ? " · charging" : ""}`
      : copy.notDetected;
  const chooseOutput = (id: string) => {
    setDefaultOutput(id);
    Hardware.setDefaultAudioOutput(id).catch((error) => console.error(`default audio output save failed id=${id}`, error));
  };
  // Setup remembers the speaker and connects it; tapping a set-up one that isn't connected tries again.
  // The sink shows up in the output list once the speaker accepts the connection.
  const setUpSpeaker = (id: string) => {
    MatonOS.call("hardware", "network_speaker_setup", { id })
      .then((result) => {
        if (!result.available) console.error(`network speaker setup unavailable: ${result.reason}`);
      })
      .catch((error) => console.error(`network speaker setup failed id=${id}`, error))
      .finally(() => setTimeout(() => void refreshHardware(), 3000));
  };
  const chooseInput = (id: string) => {
    setDefaultInput(id);
    Hardware.setDefaultAudioInput(id).catch((error) => console.error(`default audio input save failed id=${id}`, error));
  };
  // One radio row with a level slider per device; the empty text when there are none.
  const deviceRows = (devices: AudioDevice[], selectedId: string, choose: (id: string) => void, emptyText: string) => {
    const rows = devices.map((device) => (
      <Row key={device.id} modifiers={[fillMaxWidth()]} verticalAlignment="center">
        <RadioButton
          selected={device.id === selectedId}
          onClick={() => choose(device.id)}
          colors={{ selectedColor: colors.primary, unselectedColor: colors.outline }}
        />
        <Column modifiers={[weight(1)]} verticalArrangement={{ spacedBy: 6 }}>
          <SliderLabel text={`${device.name}: ${device.multiplier.toFixed(2)}×`} />
          <Slider
            value={Math.round(device.multiplier * 100)}
            min={50}
            max={150}
            steps={99}
            onValueChange={(value) => updateDeviceBoost(device.id, value / 100)}
          />
        </Column>
      </Row>
    ));
    if (rows.length === 0) {
      rows.push(
        <Text key="none" style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>
          {emptyText}
        </Text>,
      );
    }
    return rows;
  };
  const audioDeviceRows = deviceRows(audioDevices, defaultOutput, chooseOutput, copy.noAudioDevices);
  const micRows = deviceRows(micDevices, defaultInput, chooseInput, copy.noMicrophones);
  const remoteSpeakerRows = remoteSpeakers.map((speaker) => (
    <StatusRow
      key={speaker.id}
      label={speaker.name}
      value={speakerStatus(speaker)}
      onClick={() => setUpSpeaker(speaker.id)}
    />
  ));
  if (remoteSpeakerRows.length === 0) {
    remoteSpeakerRows.push(
      <Text key="none" style={{ typography: "bodySmall" }} color={colors.onSurfaceVariant}>
        {copy.noRemoteSpeakers}
      </Text>,
    );
  }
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
  const powerStatus = hardware?.battery.pluggedIn
    ? copy.connectedToPower
    : copy.batteryOrDesktop;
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
  const audioStatus =
    !hardware || hardware.audio.present === null
      ? copy.unknown
      : hardware.audio.present
        ? copy.available
        : copy.notDetected;
  const graphicsStatus =
    !hardware || hardware.gpu.present === null
      ? copy.unknown
      : hardware.gpu.present
        ? hardware.gpu.software
          ? copy.software
          : copy.hardwareRenderer
        : copy.notDetected;
  const cameraCount = hardware
    ? numberFormat.format(hardware.camera.count)
    : copy.unknown;
  return (
    <>
      <SectionHeader title={copy.hardware} summary={copy.hardwareSummary} />
      <Column
        modifiers={[fillMaxWidth()]}
        verticalArrangement={{ spacedBy: 16 }}
        horizontalAlignment="start"
      >
        <DisplayCards renderer={graphicsStatus} />
        <SettingsCard title={copy.battery}>
          <StatusRow label={copy.status} value={batteryStatus} />
          <StatusRow label={copy.power} value={powerStatus} />
        </SettingsCard>
        <SettingsCard title={copy.wireless}>
          <StatusRow label={copy.wifi} value={wifiStatus} />
          {wifiDeviceRows}
          <StatusRow label={copy.bluetooth} value={bluetoothStatus} />
          {bluetoothDeviceRows}
        </SettingsCard>
        <SettingsCard title={copy.audio}>
          <StatusRow label={copy.audioOutput} value={audioStatus} />
          {audioDeviceRows}
        </SettingsCard>
        <SettingsCard title={copy.microphones}>
          {micRows}
        </SettingsCard>
        <SettingsCard title={copy.remoteSpeakers}>
          {remoteSpeakerRows}
        </SettingsCard>
        <SettingsCard title={copy.camera}>
          <StatusRow label={copy.connectedCameras} value={cameraCount} />
          <ActionButton label="Configure cameras" variant="text" onClick={() => router.push("/cameras")} />
        </SettingsCard>
        <SleepCard />
        <ActionButton
          label={copy.refreshHardware}
          variant="text"
          onClick={() => void refreshHardware()}
        />
      </Column>
    </>
  );
}
