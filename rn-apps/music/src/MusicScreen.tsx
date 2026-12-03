import { useMemo, useState, type ReactNode } from "react";
import { FlatList, Image, Pressable, SafeAreaView, TextInput, View, useColorScheme } from "react-native";
import { Button, FilledTonalButton, Host, IconButton, Slider, Text, useMaterialColors } from "@expo/ui/jetpack-compose";
import { fillMaxWidth } from "@expo/ui/jetpack-compose/modifiers";
import { useMusic } from "./MusicContext";

type Tab = "Songs" | "Albums" | "Artists";
const tabs: Tab[] = ["Songs", "Albums", "Artists"];
const titleText = { fontSize: 27, fontWeight: "700" as const, marginBottom: 14 };
function groupKey(song: { artist: string; albumId: string }, tab: Tab) { return tab === "Albums" ? `album:${song.albumId}` : `artist:${song.artist}`; }
function groupTitle(song: { artist: string; album: string }, tab: Tab) { return tab === "Albums" ? song.album : song.artist; }
function formatTime(seconds: number) {
  if (!Number.isFinite(seconds)) return "0:00";
  const value = Math.max(0, Math.floor(seconds));
  return `${Math.floor(value / 60)}:${String(value % 60).padStart(2, "0")}`;
}
function MusicText({ children, style }: { children: ReactNode; style?: Record<string, string | number | undefined> }) {
  const colors = useMaterialColors();
  const { color, ...textStyle } = style ?? {};
  const resolvedColor = typeof color === "string" ? color : colors.onSurface;
  return <Host matchContents><Text color={resolvedColor} style={textStyle as Parameters<typeof Text>[0]["style"]}>{children}</Text></Host>;
}
export function MusicScreen() {
  const music = useMusic();
  const colors = useMaterialColors();
  const scheme = useColorScheme();
  const [tab, setTab] = useState<Tab>("Songs");
  const [search, setSearch] = useState("");
  const [group, setGroup] = useState<string | null>(null);
  const activeGroup = group ? music.songs.find((song) => groupKey(song, tab) === group) : null;
  const entries = useMemo(() => {
    const filtered = music.songs.filter((song) => {
      const match = `${song.title} ${song.artist} ${song.album}`.toLocaleLowerCase().includes(search.toLocaleLowerCase());
      const groupMatch = !group || groupKey(song, tab) === group;
      return match && groupMatch;
    });
    if (tab === "Songs" || group) {
      return tab === "Albums" && group
        ? [...filtered].sort((a, b) => (a.track % 1000) - (b.track % 1000) || a.title.localeCompare(b.title))
        : filtered;
    }
    return [...new Map(filtered.map((song) => [groupKey(song, tab), song])).values()];
  }, [music.songs, search, tab, group]);
  const background = scheme === "dark" ? "#141218" : "#fffbff";
  const rowBackground = scheme === "dark" ? "#211f26" : "#f4eff7";
  const groupRows = !group && tab !== "Songs";
  const tabButtons = tabs.map((item) => (
    <Pressable key={item} onPress={() => { setTab(item); setGroup(null); }} style={{ flex: 1, paddingVertical: 11, borderRadius: 22, backgroundColor: tab === item ? colors.secondaryContainer : rowBackground, alignItems: "center" }}>
      <MusicText style={{ color: tab === item ? colors.onSecondaryContainer : colors.onSurfaceVariant, fontWeight: "600" }}>{item}</MusicText>
    </Pressable>
  ));
  const header = (
    <View style={{ paddingHorizontal: 20, paddingTop: 16 }}>
      <MusicText style={titleText}>{activeGroup ? groupTitle(activeGroup, tab) : "Music"}</MusicText>
      {group ? <Host matchContents><Button onClick={() => setGroup(null)}><Text>Back to {tab.toLowerCase()}</Text></Button></Host> : null}
      <TextInput value={search} onChangeText={setSearch} placeholder="Search songs, artists, albums" placeholderTextColor={colors.onSurfaceVariant}
        style={{ backgroundColor: rowBackground, color: colors.onSurface, borderRadius: 28, paddingHorizontal: 18, paddingVertical: 13, marginBottom: 16 }} />
      {!group ? <View style={{ flexDirection: "row", gap: 8, marginBottom: 14 }}>{tabButtons}</View> : null}
      {music.permission === false ? <View style={{ alignItems: "center", padding: 28, gap: 12 }}>
        <MusicText style={{ fontSize: 18, fontWeight: "600" }}>Your music library is private</MusicText>
        <MusicText style={{ color: colors.onSurfaceVariant, textAlign: "center" }}>Allow access to find the songs stored on this device.</MusicText>
        <FilledTonalButton onClick={() => void music.requestAccess()}><Text>Allow access</Text></FilledTonalButton>
      </View> : null}
      {music.permission && entries.length === 0 && !music.loading ? <View style={{ alignItems: "center", padding: 28 }}>
        <MusicText style={{ fontSize: 18, fontWeight: "600" }}>{search ? "No matches" : "No music found"}</MusicText>
        <MusicText style={{ color: colors.onSurfaceVariant, marginTop: 8 }}>{search ? "Try another title, artist, or album." : "Audio files on this device will appear here."}</MusicText>
      </View> : null}
    </View>
  );
  const renderItem = ({ item }: { item: (typeof entries)[number] }) => {
    const primary = groupRows ? groupTitle(item, tab) : item.title;
    const secondary = groupRows ? (tab === "Albums" ? item.artist : item.album) : `${item.artist} · ${item.album}`;
    const tap = () => groupRows ? setGroup(groupKey(item, tab)) : music.playQueue(entries, entries.findIndex((song) => song.id === item.id));
    if (groupRows && tab === "Albums") {
      return <Pressable onPress={tap} style={{ width: "50%", paddingHorizontal: 12, paddingVertical: 10, gap: 8 }}>
        {item.artwork ? <Image source={{ uri: item.artwork }} style={{ width: "100%", aspectRatio: 1, borderRadius: 16 }} /> :
          <View style={{ width: "100%", aspectRatio: 1, borderRadius: 16, backgroundColor: rowBackground, alignItems: "center", justifyContent: "center" }}>
            <MusicText style={{ fontSize: 48 }}>◉</MusicText>
          </View>}
        <MusicText style={{ fontSize: 16, fontWeight: "500" }}>{primary}</MusicText>
        <MusicText style={{ color: colors.onSurfaceVariant }}>{secondary}</MusicText>
      </Pressable>;
    }
    return <Pressable onPress={tap} style={{ flexDirection: "row", alignItems: "center", paddingHorizontal: 20, paddingVertical: 11, gap: 14 }}>
      {item.artwork ? <Image source={{ uri: item.artwork }} style={{ width: 48, height: 48, borderRadius: 12 }} /> :
        <View style={{ width: 48, height: 48, borderRadius: 12, backgroundColor: rowBackground, alignItems: "center", justifyContent: "center" }}>
          <MusicText style={{ fontSize: 23 }}>{groupRows ? "◉" : "♫"}</MusicText>
        </View>}
      <View style={{ flex: 1, borderBottomWidth: 0.5, borderBottomColor: colors.outlineVariant, paddingBottom: 11 }}>
        <MusicText style={{ fontSize: 16, fontWeight: "500" }}>{primary}</MusicText>
        <MusicText style={{ color: colors.onSurfaceVariant, marginTop: 3 }}>{secondary}</MusicText>
      </View>
    </Pressable>;
  };
  const miniPlayer = music.current ? <Pressable onPress={() => music.setOpenPlayer(true)} style={{ position: "absolute", bottom: 8, left: 12, right: 12, backgroundColor: colors.surfaceContainerHigh, borderRadius: 20, paddingHorizontal: 16, paddingVertical: 10, flexDirection: "row", alignItems: "center", gap: 12 }}>
    {music.current.artwork ? <Image source={{ uri: music.current.artwork }} style={{ width: 44, height: 44, borderRadius: 10 }} /> : null}
    <View style={{ flex: 1 }}><MusicText style={{ fontWeight: "600" }}>{music.current.title}</MusicText><MusicText style={{ color: colors.onSurfaceVariant }}>{music.current.artist}</MusicText></View>
    <Host matchContents><IconButton onClick={music.toggle}><Text>{music.isPlaying ? "Ⅱ" : "▶"}</Text></IconButton></Host>
    <Host matchContents><IconButton onClick={music.next}><Text>⏭</Text></IconButton></Host>
  </Pressable> : null;
  const fullPlayer = music.openPlayer && music.current ? <View style={{ position: "absolute", top: 0, bottom: 0, left: 0, right: 0, backgroundColor: background, paddingHorizontal: 24, paddingTop: 22, paddingBottom: 22, justifyContent: "space-between" }}>
    <View style={{ flexDirection: "row", justifyContent: "space-between", alignItems: "center" }}>
      <Host matchContents><IconButton onClick={() => music.setOpenPlayer(false)}><Text>⌄</Text></IconButton></Host><MusicText style={{ fontWeight: "600" }}>NOW PLAYING</MusicText><View style={{ width: 40 }} />
    </View>
    <View style={{ alignItems: "center", gap: 20 }}>
      {music.current.artwork ? <Image source={{ uri: music.current.artwork }} style={{ width: 280, height: 280, borderRadius: 24 }} /> :
        <View style={{ width: 280, height: 280, borderRadius: 24, backgroundColor: colors.surfaceContainerHigh, justifyContent: "center", alignItems: "center" }}><MusicText style={{ fontSize: 76 }}>♫</MusicText></View>}
      <View style={{ alignItems: "center", gap: 6 }}><MusicText style={{ fontSize: 23, fontWeight: "700", textAlign: "center" }}>{music.current.title}</MusicText><MusicText style={{ fontSize: 17, color: colors.onSurfaceVariant }}>{music.current.artist}</MusicText></View>
    </View>
    <View style={{ gap: 10 }}>
      <Host matchContents><Slider value={music.duration ? music.currentTime / music.duration : 0} onValueChange={(value) => music.seek(value * music.duration)} modifiers={[fillMaxWidth()]} /></Host>
      <View style={{ flexDirection: "row", justifyContent: "space-between" }}><MusicText>{formatTime(music.currentTime)}</MusicText><MusicText>{formatTime(music.duration)}</MusicText></View>
      <View style={{ flexDirection: "row", alignItems: "center", justifyContent: "space-between", marginTop: 10 }}>
        <Host matchContents><IconButton onClick={() => music.setShuffle(!music.shuffle)}><Text>{music.shuffle ? "🔀" : "⇄"}</Text></IconButton></Host>
        <Host matchContents><IconButton onClick={music.previous}><Text>⏮</Text></IconButton></Host>
        <Host matchContents><FilledTonalButton onClick={music.toggle}><Text>{music.isPlaying ? "Ⅱ" : "▶"}</Text></FilledTonalButton></Host>
        <Host matchContents><IconButton onClick={music.next}><Text>⏭</Text></IconButton></Host>
        <Host matchContents><IconButton onClick={music.cycleRepeat}><Text>{music.repeat === "one" ? "↻¹" : "↻"}</Text></IconButton></Host>
      </View>
      <MusicText style={{ textAlign: "center", color: colors.onSurfaceVariant }}>Repeat: {music.repeat}</MusicText>
    </View>
  </View> : null;
  const content = music.permission === false ? null : <FlatList data={entries} key={groupRows && tab === "Albums" ? "album-grid" : "music-list"} numColumns={groupRows && tab === "Albums" ? 2 : 1} keyExtractor={(item) => item.id} renderItem={renderItem} ListHeaderComponent={header} contentContainerStyle={{ paddingBottom: music.current ? 98 : 18 }} />;
  return <SafeAreaView style={{ flex: 1, backgroundColor: background }}>
    {content}
    {music.permission === false ? header : null}
    {miniPlayer}
    {fullPlayer}
  </SafeAreaView>;
}
