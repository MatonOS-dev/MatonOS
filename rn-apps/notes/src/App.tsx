import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Alert, BackHandler, FlatList, Image, Pressable, SafeAreaView, Share, StatusBar, Text, TextInput, View, useColorScheme, useWindowDimensions } from "react-native";
import * as DocumentPicker from "expo-document-picker";
import { Directory, File, Paths } from "expo-file-system";
import { Host } from "@expo/ui/jetpack-compose";
import { MatonDocs, onSaveShortcut, type DocumentRead, type PdfInfo } from "../modules/matonos-docs/src";

const PIN_MARKER = "<!-- matonos:pinned -->";
type Note = { id: string; title: string; body: string; pinned: boolean; editedAt: number; content: string };
type ExternalText = DocumentRead & { uri: string; original: string };
type RecentFile = { uri: string; name: string; kind: "text" | "pdf"; openedAt: number };
type PdfDocument = PdfInfo & { uri: string };

function parseNote(id: string, content: string, editedAt: number): Note {
  const lines = content.replace(/\r/g, "").split("\n");
  const title = lines.shift()?.trim() || "Untitled";
  const pinned = lines[0] === PIN_MARKER;
  return { id, title, body: (pinned ? lines.slice(1) : lines).join("\n").trim(), pinned, editedAt, content };
}
function messageOf(error: unknown): string { return error instanceof Error ? error.message : String(error); }
function preserveLineEndings(value: string, ending: DocumentRead["lineEnding"]): string { return value.replace(/\r\n|\r|\n/g, "\n").replace(/\n/g, ending); }
function relativeDate(timestamp: number): string {
  const elapsed = Math.max(0, Date.now() - timestamp);
  if (elapsed < 60_000) return "Just now";
  if (elapsed < 3_600_000) return `${Math.floor(elapsed / 60_000)}m ago`;
  if (elapsed < 86_400_000) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  return new Date(timestamp).toLocaleDateString();
}

export default function App(): React.JSX.Element {
  const scheme = useColorScheme() ?? "light";
  const { width: viewportWidth } = useWindowDimensions();
  const dark = scheme === "dark";
  const colors = useMemo(() => ({
    background: dark ? "#111318" : "#f8f7fa", surface: dark ? "#1d1b20" : "#fff", raised: dark ? "#29272d" : "#f0eff4",
    text: dark ? "#e5e1e9" : "#1b1b1f", muted: dark ? "#c5c0cb" : "#62616a", accent: dark ? "#d0bcff" : "#6750a4",
    accentText: dark ? "#381e72" : "#fff", danger: dark ? "#ffb4ab" : "#ba1a1a",
  }), [dark]);
  const directory = useMemo(() => new Directory(Paths.document, "notes"), []);
  const recentsFile = useMemo(() => new File(Paths.document, "recent-files.json"), []);
  const [notes, setNotes] = useState<Note[]>([]);
  const [recents, setRecents] = useState<RecentFile[]>([]);
  const [active, setActive] = useState<Note | null>(null);
  const [savedNoteContent, setSavedNoteContent] = useState("");
  const [draft, setDraft] = useState("");
  const [externalText, setExternalText] = useState<ExternalText | null>(null);
  const [externalDraft, setExternalDraft] = useState("");
  const [pdf, setPdf] = useState<PdfDocument | null>(null);
  const [pdfPage, setPdfPage] = useState(1);
  const [pdfInput, setPdfInput] = useState("1");
  const [pdfScale, setPdfScale] = useState(1);
  const [renderedPages, setRenderedPages] = useState<Record<number, string>>({});
  const [search, setSearch] = useState("");
  const [error, setError] = useState("");
  const [ready, setReady] = useState(false);
  const draftRef = useRef(draft);
  const externalDraftRef = useRef(externalDraft);
  const activeRef = useRef(active);
  const savedNoteContentRef = useRef("");
  const externalRef = useRef(externalText);
  const saveTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pinchDistance = useRef<number | null>(null);
  const pinchScale = useRef(1);
  const pdfList = useRef<FlatList<number>>(null);
  useEffect(() => { draftRef.current = draft; activeRef.current = active; externalDraftRef.current = externalDraft; externalRef.current = externalText; }, [active, draft, externalDraft, externalText]);

  const showError = useCallback((context: string, cause: unknown) => {
    console.error(`Notes: ${context}`, cause);
    setError(`${context}: ${messageOf(cause)}`);
  }, []);
  const loadNotes = useCallback(async () => {
    try {
      if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
      const files = directory.list().filter((entry): entry is File => entry instanceof File && entry.name.endsWith(".md"));
      const loaded = files.map((file) => parseNote(file.name.slice(0, -3), file.textSync(), file.modificationTime ?? 0));
      loaded.sort((a, b) => Number(b.pinned) - Number(a.pinned) || b.editedAt - a.editedAt);
      setNotes(loaded);
      setError("");
    } catch (cause) { showError("Could not load notes", cause); }
    finally { setReady(true); }
  }, [directory, showError]);
  const loadRecents = useCallback(async () => {
    try {
      if (recentsFile.exists) {
        const parsed = JSON.parse(recentsFile.textSync()) as RecentFile[];
        setRecents(parsed);
      }
    } catch (cause) { showError("Could not load recent files", cause); }
  }, [recentsFile, showError]);
  useEffect(() => { void Promise.resolve().then(loadNotes); void Promise.resolve().then(loadRecents); }, [loadNotes, loadRecents]);

  const recordRecent = useCallback((item: RecentFile) => {
    setRecents((current) => {
      const next = [item, ...current.filter((recent) => recent.uri !== item.uri)];
      try { recentsFile.write(JSON.stringify(next)); }
      catch (cause) { showError("Could not update recent files", cause); }
      return next;
    });
  }, [recentsFile, showError]);
  const saveNote = useCallback(async (note: Note, content: string) => {
    try {
      if (!directory.exists) directory.create({ intermediates: true, idempotent: true });
      new File(directory, `${note.id}.md`).write(content);
      if (activeRef.current?.id === note.id) { savedNoteContentRef.current = content; setSavedNoteContent(content); }
      await loadNotes();
      return true;
    } catch (cause) { showError(`Could not save note ${note.title}`, cause); return false; }
  }, [directory, loadNotes, showError]);
  const contentFor = useCallback((text: string, pinned: boolean) => {
    const lines = text.replace(/\r/g, "").split("\n");
    const title = lines.shift()?.trim() || "Untitled";
    const body = lines.filter((line, index) => !(index === 0 && line === PIN_MARKER));
    return `${title}\n${pinned ? `${PIN_MARKER}\n` : ""}${body.join("\n")}`;
  }, []);
  const closeEditor = useCallback((discard = false) => {
    const note = activeRef.current;
    const file = externalRef.current;
    const noteDirty = note && contentFor(draftRef.current, note.pinned) !== savedNoteContentRef.current;
    const textDirty = file && externalDraftRef.current !== file.original;
    const finish = async (save: boolean) => {
      const emptyNote = Boolean(note && (draftRef.current.trim().length === 0 || draftRef.current.trim() === "Untitled"));
      if (note && emptyNote) {
        try { const noteFile = new File(directory, `${note.id}.md`); if (noteFile.exists) noteFile.delete(); }
        catch (cause) { showError(`Could not remove empty note ${note.title}`, cause); return; }
      } else if (note && noteDirty && save) {
        const ok = await saveNote(note, contentFor(draftRef.current, note.pinned));
        if (!ok) return;
      }
      if (file && textDirty && save) {
        try { await MatonDocs.writeText(file.uri, preserveLineEndings(externalDraftRef.current, file.lineEnding), file.encoding, file.bom); }
        catch (cause) { showError("Could not save file", cause); return; }
      }
      setActive(null); activeRef.current = null; setExternalText(null); externalRef.current = null; setPdf(null); setRenderedPages({});
      await loadNotes();
    };
    if (discard) { void finish(false); return; }
    if (noteDirty || textDirty) {
      const choices: Array<{ text: string; style?: "cancel" | "destructive"; onPress?: () => void }> = [
        { text: "Cancel", style: "cancel" as const },
        { text: "Discard", style: "destructive" as const, onPress: () => { void finish(false); } },
      ];
      if (!file || file.writable) choices.push({ text: "Save", onPress: () => { void finish(true); } });
      Alert.alert("Unsaved changes", "Save your changes before leaving?", choices);
    } else void finish(true);
  }, [contentFor, directory, loadNotes, saveNote, showError]);
  useEffect(() => {
    if (!active && !externalText) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => { closeEditor(); return true; });
    return () => subscription.remove();
  }, [active, closeEditor, externalText]);
  useEffect(() => onSaveShortcut(() => {
    const file = externalRef.current;
    const note = activeRef.current;
    if (file) {
      if (!file.writable) { setError("This file is read-only and cannot be saved."); return; }
      void MatonDocs.writeText(file.uri, preserveLineEndings(externalDraftRef.current, file.lineEnding), file.encoding, file.bom).then(() => {
        const updated = { ...file, original: externalDraftRef.current };
        externalRef.current = updated; setExternalText(updated); setError("");
      }).catch((cause: unknown) => showError("Could not save file", cause));
    } else if (note) void saveNote(note, contentFor(draftRef.current, note.pinned));
  }).remove, [contentFor, saveNote, showError]);
  useEffect(() => {
    const inListener = MatonDocs.addListener("pdfZoomIn", () => { if (pdf) setPdfScale((scale) => scale * 1.2); });
    const outListener = MatonDocs.addListener("pdfZoomOut", () => { if (pdf) setPdfScale((scale) => Math.max(0.5, scale / 1.2)); });
    const fitListener = MatonDocs.addListener("pdfFitWidth", () => { if (pdf) setPdfScale(1); });
    return () => { inListener.remove(); outListener.remove(); fitListener.remove(); };
  }, [pdf]);
  useEffect(() => {
    if (!active) return;
    if (saveTimer.current) clearTimeout(saveTimer.current);
    saveTimer.current = setTimeout(() => { const current = activeRef.current; if (current) void saveNote(current, contentFor(draftRef.current, current.pinned)); }, 450);
    return () => { if (saveTimer.current) clearTimeout(saveTimer.current); };
  }, [active, contentFor, draft, saveNote]);

  const openText = useCallback(async (uri: string) => {
    try {
      const result = await MatonDocs.readText(uri);
      const file = { ...result, uri, original: result.content };
      setExternalText(file); externalRef.current = file;
      setExternalDraft(result.content); externalDraftRef.current = result.content;
      setActive(null); setPdf(null); setError("");
      recordRecent({ uri, name: result.name, kind: "text", openedAt: Date.now() });
    } catch (cause) { showError("Could not open text file", cause); }
  }, [recordRecent, showError]);
  const openPdf = useCallback(async (uri: string) => {
    try {
      const info = await MatonDocs.getPdfInfo(uri);
      setPdf({ ...info, uri }); setPdfPage(1); setPdfInput("1"); setPdfScale(1); setRenderedPages({});
      setActive(null); setExternalText(null); setError("");
      recordRecent({ uri, name: info.name, kind: "pdf", openedAt: Date.now() });
    } catch (cause) { showError("Could not open PDF", cause); }
  }, [recordRecent, showError]);
  const openFile = useCallback(async () => {
    try {
      const result = await DocumentPicker.getDocumentAsync({ type: ["text/*", "application/pdf", "application/json", "application/xml", "text/xml", "application/x-sh"], copyToCacheDirectory: false, multiple: false });
      if (result.canceled) return;
      const asset = result.assets[0];
      await MatonDocs.persistPermission(asset.uri);
      if (asset.mimeType === "application/pdf" || asset.name.toLocaleLowerCase().endsWith(".pdf")) await openPdf(asset.uri);
      else await openText(asset.uri);
    } catch (cause) { showError("File picker failed", cause); }
  }, [openPdf, openText, showError]);
  const incomingHandled = useRef(false);
  useEffect(() => {
    if (incomingHandled.current) return;
    incomingHandled.current = true;
    void MatonDocs.getIncomingDocument().then((incoming) => {
      if (!incoming) return;
      if (incoming.action === "android.intent.action.EDIT" || incoming.action.endsWith("EDIT")) void openText(incoming.uri);
      else if (incoming.type === "application/pdf") void openPdf(incoming.uri);
      else void openText(incoming.uri);
    }).catch((cause: unknown) => showError("Could not inspect incoming file", cause));
  }, [openPdf, openText, showError]);

  const createNote = () => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2)}`;
    const note = parseNote(id, "Untitled\n", Date.now());
    setActive(note); activeRef.current = note; setDraft("Untitled\n"); draftRef.current = "Untitled\n"; setError("");
    savedNoteContentRef.current = note.content; setSavedNoteContent(note.content);
  };
  const openNote = (note: Note) => {
    setError(""); setActive(note); activeRef.current = note;
    savedNoteContentRef.current = note.content; setSavedNoteContent(note.content);
    const text = note.content.replace(/\r/g, "").split("\n").filter((line, index) => !(index === 1 && line === PIN_MARKER)).join("\n");
    setDraft(text); draftRef.current = text;
  };
  const togglePin = async () => {
    if (!active) return;
    const next = { ...active, pinned: !active.pinned };
    const ok = await saveNote(next, contentFor(draftRef.current, next.pinned));
    if (ok) { const updated = parseNote(next.id, contentFor(draftRef.current, next.pinned), Date.now()); setActive(updated); activeRef.current = updated; }
  };
  const shareNote = async () => {
    if (!active) return;
    try { await Share.share({ title: active.title, message: contentFor(draftRef.current, active.pinned) }); }
    catch (cause) { showError("Could not share note", cause); }
  };
  const removeNote = (note: Note) => Alert.alert("Delete note?", `“${note.title}” will be removed.`, [
    { text: "Cancel", style: "cancel" }, { text: "Delete", style: "destructive", onPress: () => {
      try {
        const file = new File(directory, `${note.id}.md`);
        if (file.exists) file.delete();
        if (activeRef.current?.id === note.id) { activeRef.current = null; setActive(null); }
        void loadNotes();
      }
      catch (cause) { showError("Could not delete note", cause); }
    } },
  ]);
  const saveExternal = async () => {
    if (!externalText?.writable) return;
    try { await MatonDocs.writeText(externalText.uri, preserveLineEndings(externalDraft, externalText.lineEnding), externalText.encoding, externalText.bom); const next = { ...externalText, original: externalDraft }; setExternalText(next); externalRef.current = next; }
    catch (cause) { showError("Could not save file", cause); }
  };
  const renderPage = useCallback(async (pageNumber: number) => {
    if (!pdf || renderedPages[pageNumber]) return;
    try { const uri = await MatonDocs.renderPdfPage(pdf.uri, pageNumber - 1, Math.round((viewportWidth - 36) * pdfScale)); setRenderedPages((current) => ({ ...current, [pageNumber]: uri })); }
    catch (cause) { showError(`Could not render PDF page ${pageNumber}`, cause); }
  }, [pdf, pdfScale, renderedPages, showError, viewportWidth]);
  const pageViewability = useCallback(({ viewableItems }: { viewableItems: Array<{ item: number }> }) => { viewableItems.forEach(({ item }) => { void renderPage(item); }); }, [renderPage]);
  const handlePdfTouchStart = (event: { nativeEvent: { touches: Array<{ pageX: number; pageY: number }> } }) => {
    const touches = event.nativeEvent.touches;
    if (touches.length === 2) {
      const dx = touches[0].pageX - touches[1].pageX;
      const dy = touches[0].pageY - touches[1].pageY;
      pinchDistance.current = Math.hypot(dx, dy);
      pinchScale.current = pdfScale;
    }
  };
  const handlePdfTouchMove = (event: { nativeEvent: { touches: Array<{ pageX: number; pageY: number }> } }) => {
    const touches = event.nativeEvent.touches;
    if (touches.length === 2 && pinchDistance.current && pdf) {
      const dx = touches[0].pageX - touches[1].pageX;
      const dy = touches[0].pageY - touches[1].pageY;
      setPdfScale(Math.max(0.5, pinchScale.current * Math.hypot(dx, dy) / pinchDistance.current));
    }
  };
  const pages = useMemo(() => pdf ? Array.from({ length: pdf.pageCount }, (_, index) => index + 1) : [], [pdf]);
  const pageViewabilityConfig = useMemo(() => ({ itemVisiblePercentThreshold: 1 }), []);
  const query = search.trim().toLocaleLowerCase();
  const visibleNotes = notes.filter((note) => `${note.title}\n${note.body}`.toLocaleLowerCase().includes(query));
  const filteredRecents = recents.filter((recent) => recent.name.toLocaleLowerCase().includes(query));
  const preview = (body: string) => body.split("\n").find((line) => line.trim().length > 0)?.trim() ?? "No additional text";
  const fileButton = (item: RecentFile) => <Pressable key={item.uri} onPress={() => { if (item.kind === "pdf") void openPdf(item.uri); else void openText(item.uri); }} style={{ backgroundColor: colors.surface, marginHorizontal: 16, marginBottom: 8, borderRadius: 16, padding: 16 }}>
    <Text numberOfLines={1} style={{ color: colors.text, fontSize: 16, fontWeight: "600" }}>{item.kind === "pdf" ? "PDF  ·  " : "FILE  ·  "}{item.name}</Text>
    <Text style={{ color: colors.muted, marginTop: 5, fontSize: 12 }}>Opened {relativeDate(item.openedAt)}</Text>
  </Pressable>;
  const recentRows = filteredRecents.map((file) => fileButton(file));
  const header = <View style={{ paddingHorizontal: 22, paddingTop: 18, paddingBottom: 14 }}>
    <Text style={{ color: colors.text, fontSize: 34, fontWeight: "700", letterSpacing: -0.5 }}>Notes</Text>
    <Text style={{ color: colors.muted, fontSize: 14, marginTop: 5 }}>Notes, text files, and PDFs on this device</Text>
    <TextInput value={search} onChangeText={setSearch} placeholder="Search your notes and files" placeholderTextColor={colors.muted} style={{ marginTop: 20, height: 52, borderRadius: 18, paddingHorizontal: 18, backgroundColor: colors.raised, color: colors.text, fontSize: 16 }} />
    <Pressable onPress={() => { void openFile(); }} style={{ marginTop: 12, paddingVertical: 13, paddingHorizontal: 16, borderRadius: 16, backgroundColor: colors.raised }}><Text style={{ color: colors.accent, fontWeight: "600" }}>Open file…</Text></Pressable>
    {error ? <Text accessibilityRole="alert" style={{ color: colors.danger, marginTop: 12 }}>{error}</Text> : null}
    {filteredRecents.length ? <><Text style={{ color: colors.text, marginHorizontal: 3, marginTop: 22, marginBottom: 10, fontSize: 18, fontWeight: "600" }}>Recent files</Text>{recentRows}</> : null}
    {visibleNotes.length || !ready ? <Text style={{ color: colors.text, marginHorizontal: 3, marginTop: 20, marginBottom: 10, fontSize: 18, fontWeight: "600" }}>Your notes</Text> : null}
  </View>;
  const empty = <View style={{ paddingHorizontal: 28, paddingVertical: 45, alignItems: "center" }}><Text style={{ color: colors.text, fontSize: 20, fontWeight: "600", textAlign: "center" }}>{ready ? (query ? "No matching notes or files" : "No notes yet") : "Loading notes…"}</Text><Text style={{ color: colors.muted, fontSize: 15, textAlign: "center", marginTop: 8 }}>Create a note or open a text file or PDF.</Text></View>;

  let body: React.ReactNode;
  if (pdf) {
    body = <View style={{ flex: 1 }}>
      <View style={{ paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", gap: 8 }}>
        <Pressable onPress={() => { setPdf(null); setRenderedPages({}); }} style={{ padding: 10 }}><Text style={{ color: colors.accent }}>‹  Back</Text></Pressable>
        <Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontWeight: "600" }}>{pdf.name}</Text>
        <Pressable onPress={() => setPdfScale((scale) => Math.max(0.5, scale / 1.2))} style={{ padding: 8 }}><Text style={{ color: colors.accent }}>−</Text></Pressable>
        <Pressable onPress={() => setPdfScale(1)} style={{ padding: 8 }}><Text style={{ color: colors.accent }}>Fit</Text></Pressable>
        <Pressable onPress={() => setPdfScale((scale) => scale * 1.2)} style={{ padding: 8 }}><Text style={{ color: colors.accent }}>＋</Text></Pressable>
      </View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "center", padding: 8, gap: 8 }}>
        <Text style={{ color: colors.text }}>Page</Text>
        <TextInput value={pdfInput} onChangeText={setPdfInput} keyboardType="number-pad" onSubmitEditing={() => { const next = Math.max(1, Math.min(pdf.pageCount, Number(pdfInput) || 1)); setPdfPage(next); setPdfInput(String(next)); pdfList.current?.scrollToIndex({ index: next - 1, animated: true }); }} style={{ width: 64, textAlign: "center", padding: 6, backgroundColor: colors.raised, color: colors.text, borderRadius: 8 }} />
        <Text style={{ color: colors.muted }}>of {pdf.pageCount}</Text>
      </View>
      <FlatList ref={pdfList} data={pages} keyExtractor={(page) => String(page)} initialScrollIndex={pdfPage - 1} getItemLayout={(_, index) => ({ length: viewportWidth * 1.3 + 12, offset: (viewportWidth * 1.3 + 12) * index, index })} onViewableItemsChanged={pageViewability} viewabilityConfig={pageViewabilityConfig} onTouchStart={handlePdfTouchStart} onTouchMove={handlePdfTouchMove} onTouchEnd={() => { pinchDistance.current = null; }} onMomentumScrollEnd={(event) => { const page = Math.max(1, Math.min(pdf.pageCount, Math.round(event.nativeEvent.contentOffset.y / (viewportWidth * 1.3)) + 1)); setPdfPage(page); setPdfInput(String(page)); }} renderItem={({ item }) => <View style={{ minHeight: viewportWidth * 1.3, marginHorizontal: 12, marginBottom: 12, backgroundColor: colors.surface, alignItems: "center", justifyContent: "center" }}>{renderedPages[item] ? <Image source={{ uri: renderedPages[item] }} resizeMode="contain" style={{ width: (viewportWidth - 36) * pdfScale, height: viewportWidth * 1.3 * pdfScale }} /> : <Text style={{ color: colors.muted }}>Loading page {item}…</Text>}</View>} />
    </View>;
  } else if (active || externalText) {
    const title = externalText?.name ?? active?.title ?? "Note";
    const isFile = Boolean(externalText);
    const currentText = isFile ? externalDraft : draft;
    const dirty = isFile ? externalDraft !== externalText?.original : Boolean(active && contentFor(draft, active.pinned) !== savedNoteContent);
    body = <View style={{ flex: 1, backgroundColor: colors.background }}>
      <View style={{ paddingHorizontal: 14, paddingVertical: 8, flexDirection: "row", alignItems: "center", justifyContent: "space-between" }}>
        <Pressable accessibilityLabel="Back" onPress={() => closeEditor()} style={{ paddingHorizontal: 12, paddingVertical: 10 }}><Text style={{ color: colors.accent, fontSize: 16 }}>‹  Notes</Text></Pressable>
        <Text numberOfLines={1} style={{ flex: 1, textAlign: "center", color: colors.text, fontSize: 15, fontWeight: "600" }}>{title}{dirty ? "  •" : ""}</Text>
        <View style={{ flexDirection: "row", gap: 4 }}>
          {externalText ? <Pressable accessibilityLabel="Save file" disabled={!externalText.writable} onPress={() => { void saveExternal(); }} style={{ padding: 10, opacity: externalText.writable ? 1 : 0.45 }}><Text style={{ color: colors.accent }}>Save</Text></Pressable> : null}
          {active ? <Pressable accessibilityLabel={active.pinned ? "Unpin note" : "Pin note"} onPress={() => { void togglePin(); }} style={{ padding: 10 }}><Text style={{ color: colors.accent }}>{active.pinned ? "📌" : "⌖"}</Text></Pressable> : null}
          {active ? <Pressable accessibilityLabel="Share note" onPress={() => { void shareNote(); }} style={{ padding: 10 }}><Text style={{ color: colors.accent }}>↗</Text></Pressable> : null}
          {active ? <Pressable accessibilityLabel="Delete note" onPress={() => removeNote(active)} style={{ padding: 10 }}><Text style={{ color: colors.accent }}>⌫</Text></Pressable> : null}
        </View>
      </View>
      {externalText && !externalText.writable ? <Text style={{ color: colors.muted, paddingHorizontal: 24, paddingBottom: 8 }}>Read-only file · edits cannot be saved to this location.</Text> : null}
      <TextInput autoFocus multiline value={currentText} onChangeText={isFile ? setExternalDraft : setDraft} placeholder="Start writing…" placeholderTextColor={colors.muted} textAlignVertical="top" style={{ flex: 1, color: colors.text, fontSize: 19, lineHeight: 29, paddingHorizontal: 24, paddingTop: 12, paddingBottom: 30 }} />
      {error ? <Text accessibilityRole="alert" style={{ color: colors.danger, paddingHorizontal: 24, paddingBottom: 12 }}>{error}</Text> : null}
    </View>;
  } else {
    body = <View style={{ flex: 1 }}>
      <FlatList data={visibleNotes} keyExtractor={(note) => note.id} ListHeaderComponent={header} ListEmptyComponent={empty} contentContainerStyle={{ paddingBottom: 110 }} renderItem={({ item }) => <Pressable onPress={() => openNote(item)} onLongPress={() => removeNote(item)} style={{ backgroundColor: colors.surface, marginHorizontal: 16, marginBottom: 10, borderRadius: 20, paddingHorizontal: 18, paddingVertical: 15 }}>
        <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}><Text numberOfLines={1} style={{ flex: 1, color: colors.text, fontSize: 17, fontWeight: "600" }}>{item.title}</Text>{item.pinned ? <Text style={{ color: colors.accent }}>📌</Text> : null}</View>
        <Text numberOfLines={2} style={{ color: colors.muted, fontSize: 14, lineHeight: 20, marginTop: 6 }}>{preview(item.body)}</Text><Text style={{ color: colors.muted, fontSize: 12, marginTop: 10 }}>{relativeDate(item.editedAt)}</Text>
      </Pressable>} />
      <View style={{ position: "absolute", right: 22, bottom: 24, flexDirection: "row", gap: 10 }}>
        <Pressable accessibilityLabel="Open file" onPress={() => { void openFile(); }} style={{ height: 54, borderRadius: 18, paddingHorizontal: 18, backgroundColor: colors.raised, alignItems: "center", justifyContent: "center", elevation: 4 }}><Text style={{ color: colors.accent, fontSize: 16 }}>Open file</Text></Pressable>
        <Pressable accessibilityLabel="Create note" onPress={createNote} style={{ width: 58, height: 58, borderRadius: 20, backgroundColor: colors.accent, alignItems: "center", justifyContent: "center", elevation: 5 }}><Text style={{ color: colors.accentText, fontSize: 29, lineHeight: 34 }}>＋</Text></Pressable>
      </View>
    </View>;
  }
  return <Host style={{ flex: 1, width: "100%", height: "100%" }} colorScheme={scheme} useViewportSizeMeasurement><SafeAreaView style={{ flex: 1, backgroundColor: colors.background }}><StatusBar barStyle={dark ? "light-content" : "dark-content"} />{body}</SafeAreaView></Host>;
}
