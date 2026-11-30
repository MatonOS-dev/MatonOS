import { useCallback, useState } from "react";
import { useFocusEffect } from "expo-router";
import { Column, RadioButton, Row, Slider, Text, useMaterialColors } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, weight } from "@expo/ui/jetpack-compose/modifiers";
import { useHardwareState } from "../hardware/useHardwareState";
import { MatonOS } from "../bridge/MatonOS";
import { ActionButton, SectionHeader, SettingsCard, SliderLabel, StatusRow } from "../components/SettingsUI";
import { copy } from "../strings";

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

export function AudioSection() {
  const colors = useMaterialColors();
  const [hardware] = useHardwareState();
  const [defaultOutput, setDefaultOutput] = useState("");
  const [defaultInput, setDefaultInput] = useState("");
  const [audioDevices, setAudioDevices] = useState<AudioDevice[]>([]);
  const [micDevices, setMicDevices] = useState<AudioDevice[]>([]);
  const [remoteSpeakers, setRemoteSpeakers] = useState<RemoteSpeaker[]>([]);
  const refresh = useCallback(async () => {
    try {
      const result = await MatonOS.call("hardware", "get_audio_defaults");
      if (!result.available) throw new Error(`audio defaults unavailable: ${result.reason}`);
      const defaults = JSON.parse(result.value) as { output: string; input: string };
      setDefaultOutput(defaults.output);
      setDefaultInput(defaults.input);
    } catch (error) {
      console.error("default audio device read failed", error);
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
  }, []);
  useFocusEffect(
    useCallback(() => {
      void refresh();
      // Outputs/mics coming and going, and speakers appearing on the network.
      const subscriptions = [
        MatonOS.subscribe("audio", "devices", () => void refresh()),
        MatonOS.subscribe("hardware", "speakers", () => void refresh()),
      ];
      return () => subscriptions.forEach((subscription) => subscription.remove());
    }, [refresh]),
  );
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
  const saveDefault = (command: "set_default_output" | "set_default_input", address: string) => {
    MatonOS.call("hardware", command, { address })
      .then((result) => {
        if (!result.available) console.error(`${command} unavailable: ${result.reason}`);
      })
      .catch((error) => console.error(`${command} failed address=${address}`, error));
  };
  const chooseOutput = (id: string) => {
    setDefaultOutput(id);
    saveDefault("set_default_output", id);
  };
  const chooseInput = (id: string) => {
    setDefaultInput(id);
    saveDefault("set_default_input", id);
  };
  // Stops remembering a set-up speaker; the bridge removes its sink (audio/devices refreshes us).
  const forgetSpeaker = (id: string) => {
    MatonOS.call("hardware", "network_speaker_forget", { id })
      .then((result) => {
        if (!result.available) console.error(`network speaker forget unavailable: ${result.reason}`);
      })
      .catch((error) => console.error(`network speaker forget failed id=${id}`, error));
  };
  const setUpSpeakerIds = new Set(remoteSpeakers.filter((speaker) => speaker.setUp).map((speaker) => speaker.id));
  const forgetButton = (id: string) =>
    setUpSpeakerIds.has(id) ? <ActionButton label={copy.forgetSpeaker} variant="text" onClick={() => forgetSpeaker(id)} /> : null;
  // Setup remembers the speaker and connects it; tapping a set-up one that isn't connected tries again.
  // The sink shows up in the output list (audio/devices event) once the speaker accepts the connection.
  const setUpSpeaker = (id: string) => {
    MatonOS.call("hardware", "network_speaker_setup", { id })
      .then((result) => {
        if (!result.available) console.error(`network speaker setup unavailable: ${result.reason}`);
      })
      .catch((error) => console.error(`network speaker setup failed id=${id}`, error));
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
        {forgetButton(device.id)}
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
  const audioStatus =
    !hardware || hardware.audio.present === null
      ? copy.unknown
      : hardware.audio.present
        ? copy.available
        : copy.notDetected;
  return (
    <>
      <SectionHeader title={copy.audio} summary={copy.audioSummary} />
      <Column modifiers={[fillMaxWidth()]} verticalArrangement={{ spacedBy: 16 }} horizontalAlignment="start">
        <SettingsCard title={copy.outputs}>
          <StatusRow label={copy.audioOutput} value={audioStatus} />
          {audioDeviceRows}
        </SettingsCard>
        <SettingsCard title={copy.microphones}>
          {micRows}
        </SettingsCard>
        <SettingsCard title={copy.remoteSpeakers}>
          {remoteSpeakerRows}
        </SettingsCard>
        <SettingsCard title={copy.airPlay}>
          <ActionButton
            label={copy.receiveAirPlayAudio}
            variant="text"
            onClick={() => {
              MatonOS.openAirPlayReceiver().catch((error) =>
                console.error("could not open AirPlay receiver settings", error),
              );
            }}
          />
        </SettingsCard>
      </Column>
    </>
  );
}
