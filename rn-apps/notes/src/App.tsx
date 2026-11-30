import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, BackHandler, FlatList, Pressable, SafeAreaView, Share, StatusBar, Text, TextInput, View, useColorScheme } from "react-native";
import { Directory, File, Paths } from "expo-file-system";
import { Host } from "@expo/ui/jetpack-compose";

const PIN_MARKER = "<!-- matonos:pinned -->";
type Note = { id: string; title: string; body: string; pinned: boolean; editedAt: number; content: string };

function parseNote(id: string, content: string, editedAt: number): Note {
  const lines = content.replace(/\r/g, "").split("\n");
  const title = lines.shift()?.trim() || "Untitled";
  const pinned = lines[0] === PIN_MARKER;
  const bodyLines = pinned ? lines.slice(1) : lines;
  return { id, title, body: bodyLines.join("\n").trim(), pinned, editedAt, content };
}

function relativeDate(timestamp: number): string {
  const elapsed = Math.max(0, Date.now() - timestamp);
  const minute = 60_000;
  if (elapsed < minute) return "Just now";
  if (elapsed < 60 * minute) return `${Math.floor(elapsed / minute)}m ago`;
  if (elapsed < 24 * 60 * minute) return `${Math.floor(elapsed / (60 * minute))}h ago`;
  if (elapsed < 7 * 24 * 60 * minute) return `${Math.floor(elapsed / (24 * 60 * minute))}d ago`;
  return new Date(timestamp).toLocaleDateString();
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

export default function App(): React.JSX.Element {
  const scheme = useColorScheme() ?? "light";
  const dark = scheme === "dark";
  const colors = useMemo(() => ({
    background: dark ? "#111318" : "#f8f7fa",
    surface: dark ? "#1d1b20" : "#fff",
    raised: dark ? "#29272d" : "#f0eff4",
    text: dark ? "#e5e1e9" : "#1b1b1f",
    muted: dark ? "#c5c0cb" : "#62616a",
    accent: dark ? "#d0bcff" : "#6750a4",
    accentText: dark ? "#381e72" : "#fff",
    line: dark ? "#45434a" : "#e5e1e9",
  }), [dark]);
  const directory = useMemo(() => new Directory(Paths.document, "notes"), []);
  const [notes, setNotes] = useState<Note[]>([]);
  const [active, setActive] = useState<Note | null>(null);
  const [draft, setDraft] = useState("");
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const draftRef = useRef(draft);
  const activeRef = useRef(active);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => {
    draftRef.current = draft;
    activeRef.current = active;
  }, [active, draft]);

  const loadNotes = useCallback(async () => {
    try {
      if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
      const files = directory.list().filter((entry): entry is File => entry instanceof File && entry.name.endsWith(".md"));
      const loaded = files.map((file) => parseNote(file.name.slice(0, -3), file.textSync(), file.modificationTime ?? 0));
      loaded.sort((left, right) => Number(right.pinned) - Number(left.pinned) || right.editedAt - left.editedAt);
      setNotes(loaded);
      setError("");
    } catch (cause) {
      console.error("Notes: failed to load Markdown files", cause);
      setError(`Notes could not be loaded: ${messageOf(cause)}`);
    } finally {
      setReady(true);
    }
  }, [directory]);

  useEffect(() => { void Promise.resolve().then(loadNotes); }, [loadNotes]);

  const writeNote = useCallback(async (note: Note, content: string) => {
    try {
      if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
      const file = new File(directory, `${note.id}.md`);
      file.write(content);
      setError("");
      return true;
    } catch (cause) {
      console.error(`Notes: failed to save note ${note.id}`, cause);
      setError(`This note could not be saved: ${messageOf(cause)}`);
      return false;
    }
  }, [directory]);

  const contentFor = useCallback((text: string, pinned: boolean) => {
    const lines = text.replace(/\r/g, "").split("\n");
    const title = lines.shift()?.trim() || "Untitled";
    const body = lines.filter((line, index) => !(index === 0 && line === PIN_MARKER));
    return `${title}\n${pinned ? `${PIN_MARKER}\n` : ""}${body.join("\n")}`;
  }, []);

  const saveDraft = useCallback(async () => {
    const note = activeRef.current;
    if (!note) return;
    const content = contentFor(draftRef.current, note.pinned);
    await writeNote(note, content);
  }, [contentFor, writeNote]);

  useEffect(() => {
    if (!active) return;
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => { void saveDraft(); }, 450);
    return () => { if (timerRef.current) clearTimeout(timerRef.current); };
  }, [active, draft, saveDraft]);

  const leaveEditor = useCallback(async () => {
    if (timerRef.current) clearTimeout(timerRef.current);
    const note = activeRef.current;
    if (!note) return;
    const text = draftRef.current;
    const isEmpty = text.trim().length === 0 || text.trim() === "Untitled";
    if (isEmpty) {
      try {
        const file = new File(directory, `${note.id}.md`);
        if (file.exists) file.delete();
      } catch (cause) {
        console.error(`Notes: failed to delete empty note ${note.id}`, cause);
        setError(`The empty note could not be removed: ${messageOf(cause)}`);
      }
    } else {
      const ok = await writeNote(note, contentFor(text, note.pinned));
      if (!ok) return;
    }
    activeRef.current = null;
    setActive(null);
    await loadNotes();
  }, [contentFor, directory, loadNotes, writeNote]);

  useEffect(() => {
    if (!active) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      void leaveEditor();
      return true;
    });
    return () => subscription.remove();
  }, [active, leaveEditor]);

  function openNote(note: Note) {
    setError("");
    setActive(note);
    setDraft(note.content.replace(/\r/g, "").split("\n").filter((line, index) => !(index === 1 && line === PIN_MARKER)).join("\n"));
  }

  async function createNote() {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const note = parseNote(id, "Untitled\n", Date.now());
    setActive(note);
    setDraft("Untitled\n");
    setError("");
  }

  async function togglePin() {
    if (!active) return;
    const next = { ...active, pinned: !active.pinned };
    setActive(next);
    activeRef.current = next;
    const content = contentFor(draftRef.current, next.pinned);
    const ok = await writeNote(next, content);
    if (ok) {
      const updated = parseNote(next.id, content, Date.now());
      setActive(updated);
      activeRef.current = updated;
      await loadNotes();
    }
  }

  async function deleteNote(note: Note) {
    Alert.alert("Delete note?", `“${note.title}” will be removed.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => {
        try {
          const file = new File(directory, `${note.id}.md`);
          if (file.exists) file.delete();
          if (activeRef.current?.id === note.id) {
            activeRef.current = null;
            setActive(null);
          }
          void loadNotes();
        } catch (cause) {
          console.error(`Notes: failed to delete note ${note.id}`, cause);
          setError(`This note could not be deleted: ${messageOf(cause)}`);
        }
      } },
    ]);
  }

  async function shareNote() {
    const note = activeRef.current;
    if (!note) return;
    try {
      await Share.share({ title: note.title, message: contentFor(draftRef.current, note.pinned) });
    } catch (cause) {
      console.error(`Notes: failed to share note ${note.id}`, cause);
      setError(`This note could not be shared: ${messageOf(cause)}`);
    }
  }

  const query = search.trim().toLocaleLowerCase();
  const visibleNotes = notes.filter((note) => `${note.title}\n${note.body}`.toLocaleLowerCase().includes(query));
  const preview = (body: string) => body.split("\n").find((line) => line.trim().length > 0)?.trim() ?? "No additional text";
  const header = <View style={{ paddingHorizontal: 22, paddingTop: 18, paddingBottom: 14 }}>
    <Text style={{ color: colors.text, fontSize: 34, fontWeight: "700", letterSpacing: -0.5 }}>Notes</Text>
    <Text style={{ color: colors.muted, fontSize: 14, marginTop: 5 }}>Your thoughts, saved on this device</Text>
    <TextInput value={search} onChangeText={setSearch} placeholder="Search your notes" placeholderTextColor={colors.muted} style={{ marginTop: 20, height: 52, borderRadius: 18, paddingHorizontal: 18, backgroundColor: colors.raised, color: colors.text, fontSize: 16 }} />
    {error ? <Text accessibilityRole="alert" style={{ color: dark ? "#ffb4ab" : "#ba1a1a", marginTop: 12 }}>{error}</Text> : null}
  </View>;
  const empty = <View style={{ paddingHorizontal: 28, paddingVertical: 56, alignItems: "center" }}>
    <Text style={{ color: colors.text, fontSize: 20, fontWeight: "600", textAlign: "center" }}>{ready ? (query ? "No matching notes" : "No notes yet") : "Loading notes…"}</Text>
    <Text style={{ color: colors.muted, fontSize: 15, textAlign: "center", marginTop: 8 }}>{query ? "Try a different title or phrase." : "Tap the pencil to write your first note."}</Text>
  </View>;

  const editor = active ? <View style={{ flex: 1, backgroundColor: colors.background }}>
    <View style={{ paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
      <Pressable accessibilityLabel="Back to notes" onPress={() => { void leaveEditor(); }} style={{ paddingHorizontal: 12, paddingVertical: 10 }}><Text style={{ color: colors.accent, fontSize: 16 }}>‹  Notes</Text></Pressable>
      <View style={{ flexDirection: "row", gap: 6 }}>
        <Pressable accessibilityLabel={active.pinned ? "Unpin note" : "Pin note"} onPress={() => { void togglePin(); }} style={{ paddingHorizontal: 12, paddingVertical: 10 }}><Text style={{ color: colors.accent, fontSize: 17 }}>{active.pinned ? "📌" : "⌖"}</Text></Pressable>
        <Pressable accessibilityLabel="Share note" onPress={() => { void shareNote(); }} style={{ paddingHorizontal: 12, paddingVertical: 10 }}><Text style={{ color: colors.accent, fontSize: 17 }}>↗</Text></Pressable>
        <Pressable accessibilityLabel="Delete note" onPress={() => { void deleteNote(active); }} style={{ paddingHorizontal: 12, paddingVertical: 10 }}><Text style={{ color: colors.accent, fontSize: 17 }}>⌫</Text></Pressable>
      </View>
    </View>
    <TextInput autoFocus multiline value={draft} onChangeText={setDraft} placeholder="Start writing…" placeholderTextColor={colors.muted} textAlignVertical="top" style={{ flex: 1, color: colors.text, fontSize: 19, lineHeight: 29, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 30 }} />
    {error ? <Text accessibilityRole="alert" style={{ color: dark ? "#ffb4ab" : "#ba1a1a", paddingHorizontal: 24, paddingBottom: 12 }}>{error}</Text> : null}
  </View> : <View style={{ flex: 1 }}>
    <FlatList data={visibleNotes} keyExtractor={(note) => note.id} ListHeaderComponent={header} ListEmptyComponent={empty} contentContainerStyle={{ paddingBottom: 110 }} renderItem={({ item }) => <Pressable onPress={() => openNote(item)} onLongPress={() => { void deleteNote(item); }} style={{ backgroundColor: colors.surface, marginHorizontal: 16, marginBottom: 10, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 15 }}>
      <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontSize: 17, fontWeight: "600" }}>{item.title}</Text>{item.pinned ? <Text style={{ color: colors.accent }}>📌</Text> : null}</View>
      <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 14, lineHeight: 20, marginTop: 6 }}>{preview(item.body)}</Text>
      <Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>{relativeDate(item.editedAt)}</Text>
    </Pressable>} />
    <Pressable accessibilityLabel="Create note" onPress={() => { void createNote(); }} style={{ position: "absolute", right: 22, bottom: 24, width: 58, height: 58, borderRadius: 20, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", elevation: 5 }}><Text style={{ color: colors.accentText, fontSize: 29, lineHeight: 34 }}>＋</Text></Pressable>
  </View>;

  return <Host style={{ flex: 1, width: "100%", height: "100%" }} colorScheme={scheme} useViewportSizeMeasurement>
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}><StatusBar barStyle={dark ? "light-content" : "dark-content"} />{editor}</SafeAreaView>
  </Host>;
}
