import { useEffect, useState } from "react";
import { FlatList, Linking, Pressable, TextInput, View } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { StatusBar } from "expo-status-bar";
import { Host, Column, FilledTonalButton, Text, useMaterialColors } from "@expo/ui/jetpack-compose";
import { fillMaxWidth, paddingAll } from "@expo/ui/jetpack-compose/modifiers";
import Archive, { archiveEvents, type ArchiveEntry } from "../modules/matonos-archive";

export default function App(): React.JSX.Element {
  const colors = useMaterialColors();
  const [uri, setUri] = useState("");
  const [entries, setEntries] = useState<ArchiveEntry[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
  const [message, setMessage] = useState("Open an archive to browse its contents.");
  const [busy, setBusy] = useState(false);
  const [password, setPassword] = useState("");

  useEffect(() => {
    const progress = archiveEvents.addListener("progress", (event: { entry: string; bytes: number }) => setMessage(`Working on ${event.entry} · ${event.bytes.toLocaleString()} bytes in this entry`));
    const openUri = async (rawUri: string): Promise<void> => {
      try {
        setUri(rawUri); setBusy(true); setMessage("Reading archive…");
        const rows = await Archive.inspect(rawUri);
        setEntries(rows); setSelected([]); setMessage(`${rows.length} entries`);
      } catch (error) { console.error("Archives VIEW intent failed", error); setMessage(`Could not open archive: ${String(error)}`); }
      finally { setBusy(false); }
    };
    void Linking.getInitialURL().then((url) => { if (url) void openUri(url); }).catch((error: unknown) => console.error("Archives getInitialURL failed", error));
    const link = Linking.addEventListener("url", ({ url }) => void openUri(url));
    return () => { progress.remove(); link.remove(); };
  }, []);
  useEffect(() => () => Archive.cancel(), []);

  async function openArchive(): Promise<void> {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "*/*", copyToCacheDirectory: true });
      if (result.canceled) return;
      const item = result.assets[0];
      setUri(item.uri); setMessage(`Reading ${item.name}…`); setBusy(true);
      const rows = await Archive.inspect(item.uri, password || undefined);
      setEntries(rows); setSelected([]); setMessage(`${item.name} · ${rows.length} entries`);
    } catch (error) { console.error("Archives open failed", error); setMessage(`Could not open archive: ${String(error)}`); }
    finally { setBusy(false); }
  }

  async function extract(): Promise<void> {
    if (!uri) return;
    try {
      const folder = await Archive.pickFolder();
      setBusy(true); setMessage("Extracting…");
      await Archive.extract(uri, folder, selected, password || undefined);
      setMessage("Extraction complete.");
    } catch (error) {
      if (String(error).toLowerCase().includes("cancel")) setMessage("Extraction cancelled.");
      else { console.error("Archives extraction failed", error); setMessage(`Extraction failed: ${String(error)}`); }
    }
    finally { setBusy(false); }
  }

  async function createArchive(format: "zip" | "tar.gz"): Promise<void> {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: "*/*", multiple: true, copyToCacheDirectory: false });
      if (result.canceled) return;
      const output = await Archive.pickSave(format);
      setBusy(true); setMessage(`Creating ${format} archive…`);
      await Archive.create(result.assets.map((asset) => asset.uri), output, format);
      setMessage("Archive created.");
    } catch (error) {
      if (String(error).toLowerCase().includes("cancel")) setMessage("Archive creation cancelled.");
      else { console.error("Archives creation failed", error); setMessage(`Could not create archive: ${String(error)}`); }
    }
    finally { setBusy(false); }
  }

  const buttons = [
    <FilledTonalButton key="open" onClick={() => void openArchive()} enabled={!busy} modifiers={[paddingAll(6)]}><Text>Open</Text></FilledTonalButton>,
    <FilledTonalButton key="all" onClick={() => void extract()} enabled={!busy && Boolean(uri)} modifiers={[paddingAll(6)]}><Text>{selected.length ? `Extract selected (${selected.length})` : "Extract all"}</Text></FilledTonalButton>,
    <FilledTonalButton key="zip" onClick={() => void createArchive("zip")} enabled={!busy} modifiers={[paddingAll(6)]}><Text>Create ZIP</Text></FilledTonalButton>,
    <FilledTonalButton key="tgz" onClick={() => void createArchive("tar.gz")} enabled={!busy} modifiers={[paddingAll(6)]}><Text>Create TAR.GZ</Text></FilledTonalButton>,
    ...(busy ? [<FilledTonalButton key="cancel" onClick={() => { Archive.cancel(); setMessage("Cancelling…"); }} modifiers={[paddingAll(6)]}><Text>Cancel</Text></FilledTonalButton>] : []),
  ];
  return <Host style={{ flex: 1, width: "100%", height: "100%" }}>
    <StatusBar style="auto" />
    <Column modifiers={[fillMaxWidth(), paddingAll(20)]}>
      <Text>Archives</Text>
      <Text>{message}</Text>
      <View style={{ flexDirection: "row", flexWrap: "wrap", gap: 8 }}>{buttons}</View>
      <TextInput value={password} onChangeText={setPassword} placeholder="Password for encrypted archives" secureTextEntry accessibilityLabel="Archive password" style={{ minWidth: 280, padding: 10, color: colors.onSurface }} />
      <FlatList data={entries} keyExtractor={(item) => item.name} renderItem={({ item }) => {
        const active = selected.includes(item.name);
        const detail = item.directory ? "Folder" : `${item.size.toLocaleString()} bytes`;
        return <Pressable style={{ padding: 8, paddingLeft: 8 + Math.max(0, item.name.split("/").length - 1) * 18, flexDirection: "row", justifyContent: "space-between", backgroundColor: active ? colors.secondaryContainer : "transparent" }} accessibilityRole="button" accessibilityState={{ selected: active }} onPress={() => setSelected((old) => active ? old.filter((name) => name !== item.name) : [...old, item.name])}>
          <Text>{item.directory ? "▸ " : "　"}{item.name.split("/").pop()}</Text><Text>{detail}{item.modified ? ` · ${new Date(item.modified).toLocaleDateString()}` : ""}</Text>
        </Pressable>;
      }} />
    </Column>
  </Host>;
}
