import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { File, Paths } from "expo-file-system";
import { Linking } from "react-native";
import { useAudioPlayer, useAudioPlayerStatus, setAudioModeAsync, type AudioPlayer } from "expo-audio";
import { requestPermissionsAsync, getPermissionsAsync } from "expo-media-library";
import { addLibraryChangedListener, albumArt, listSongs, type Song as MediaSong } from "../modules/matonos-media/src";

type Song = MediaSong & { uri: string; artwork?: string };
type MusicContextValue = {
  songs: Song[]; permission: boolean | null; loading: boolean; requestAccess: () => Promise<void>;
  queue: Song[]; index: number; current: Song | null; isPlaying: boolean; duration: number; currentTime: number;
  playQueue: (songs: Song[], index: number) => void; toggle: () => void; next: () => void; previous: () => void;
  seek: (seconds: number) => void; shuffle: boolean; setShuffle: (value: boolean) => void;
  repeat: "off" | "all" | "one"; cycleRepeat: () => void; player: AudioPlayer; openPlayer: boolean; setOpenPlayer: (value: boolean) => void;
};
const Context = createContext<MusicContextValue | null>(null);
function logError(context: string, error: unknown) { console.error(`[Music] ${context}`, error); }
export function MusicProvider({ children }: { children: ReactNode }) {
  const [songs, setSongs] = useState<Song[]>([]);
  const [permission, setPermission] = useState<boolean | null>(null);
  const [loading, setLoading] = useState(true);
  const [queue, setQueue] = useState<Song[]>([]);
  const [index, setIndex] = useState(-1);
  const [shuffle, setShuffle] = useState(false);
  const [repeat, setRepeat] = useState<"off" | "all" | "one">("off");
  const [openPlayer, setOpenPlayer] = useState(false);
  const restored = useRef(false);
  const playbackFile = useMemo(() => new File(Paths.document, "playback-state.json"), []);
  const player = useAudioPlayer(null);
  const status = useAudioPlayerStatus(player);
  const current = queue[index] ?? null;
  const loadSongs = async (askForPermission = false) => {
    setLoading(true);
    try {
      const response = askForPermission
        ? await requestPermissionsAsync(false, ["audio"])
        : await getPermissionsAsync(false, ["audio"]);
      const granted = response.granted;
      setPermission(granted);
      if (!granted) { setSongs([]); return; }
      const rows = await listSongs();
      const artworkByAlbum = new Map<string, Promise<string | null>>();
      const loaded = await Promise.all(rows.map(async (song) => {
        if (!artworkByAlbum.has(song.albumId)) artworkByAlbum.set(song.albumId, albumArt(song.albumId, 256));
        const artwork = await artworkByAlbum.get(song.albumId);
        return { ...song, uri: song.contentUri, title: song.title || song.contentUri, artist: song.artist || "Unknown artist", album: song.album || "Unknown album", artwork: artwork ?? undefined };
      }));
      loaded.sort((a, b) => a.title.localeCompare(b.title, undefined, { sensitivity: "base" }));
      setSongs(loaded);
    } catch (error) { logError("loading device music library failed", error); }
    finally { setLoading(false); }
  };
  useEffect(() => {
    void setAudioModeAsync({ playsInSilentMode: true, shouldPlayInBackground: true, interruptionMode: "doNotMix" })
      .catch((error: unknown) => logError("configuring background audio failed", error));
    const timer = setTimeout(() => void loadSongs(true), 0);
    const subscription = addLibraryChangedListener(() => { void loadSongs(false); });
    return () => { clearTimeout(timer); subscription.remove(); };
  }, []);
  useEffect(() => {
    const playUri = (uri: string) => {
      try {
        player.replace(uri);
        player.play();
        setOpenPlayer(true);
      } catch (error) { logError("playing incoming audio URI failed", error); }
    };
    void Linking.getInitialURL().then((uri) => { if (uri) playUri(uri); }).catch((error: unknown) => logError("reading initial audio URI failed", error));
    const subscription = Linking.addEventListener("url", ({ url }) => playUri(url));
    return () => subscription.remove();
  }, [player]);
  useEffect(() => {
    if (loading || permission !== true || restored.current) return;
    const timer = setTimeout(() => {
      void (async () => {
        try {
          restored.current = true;
          if (!playbackFile.exists) return;
          const saved = JSON.parse(await playbackFile.text()) as { ids?: unknown; index?: unknown };
          if (!Array.isArray(saved.ids) || typeof saved.index !== "number") return;
          const restoredQueue = saved.ids.map((id) => songs.find((song) => song.id === id)).filter((song): song is Song => Boolean(song));
          if (!restoredQueue.length) return;
          const restoredIndex = Math.max(0, Math.min(restoredQueue.length - 1, Math.floor(saved.index)));
          setQueue(restoredQueue);
          setIndex(restoredIndex);
          player.replace(restoredQueue[restoredIndex].uri);
        } catch (error) { logError("restoring the previous queue failed", error); }
      })();
    }, 0);
    return () => clearTimeout(timer);
  }, [loading, permission, songs, player, playbackFile]);
  useEffect(() => {
    if (!queue.length || index < 0) return;
    const timer = setTimeout(() => {
      try { playbackFile.write(JSON.stringify({ ids: queue.map((song) => song.id), index })); }
      catch (error) { logError("saving the current queue failed", error); }
    }, 0);
    return () => clearTimeout(timer);
  }, [queue, index, playbackFile]);
  const requestAccess = async () => {
    try { await loadSongs(true); }
    catch (error) { logError("requesting audio library access failed", error); }
  };
  const activateLockScreen = useCallback((song: Song) => {
    try {
      player.setActiveForLockScreen(true, { title: song.title, artist: song.artist, albumTitle: song.album, artworkUrl: song.artwork });
    } catch (error) { logError("activating system media controls failed", error); }
  }, [player]);
  const startAt = useCallback((list: Song[], nextIndex: number) => {
    const song = list[nextIndex];
    if (!song) return;
    setQueue(list); setIndex(nextIndex); setOpenPlayer(true);
    player.replace(song.uri); player.play(); activateLockScreen(song);
  }, [player, activateLockScreen]);
  const playQueue = useCallback((list: Song[], selectedIndex: number) => startAt(list, selectedIndex), [startAt]);
  const next = useCallback(() => {
    if (!queue.length) return;
    if (repeat === "one") { void player.seekTo(0).catch((error: unknown) => logError("restarting track failed", error)); player.play(); return; }
    let target = shuffle ? Math.floor(Math.random() * queue.length) : index + 1;
    if (target >= queue.length) { if (repeat === "all") target = 0; else { player.pause(); return; } }
    startAt(queue, target);
  }, [queue, repeat, shuffle, index, player, startAt]);
  const previous = () => {
    if (!queue.length) return;
    if (status.currentTime > 3) { void player.seekTo(0).catch((error: unknown) => logError("restarting track failed", error)); return; }
    const target = index <= 0 ? (repeat === "all" ? queue.length - 1 : 0) : index - 1;
    startAt(queue, target);
  };
  useEffect(() => {
    if (!status.didJustFinish) return;
    const timer = setTimeout(next, 0);
    return () => clearTimeout(timer);
  }, [status.didJustFinish, next, repeat]);
  useEffect(() => {
    if (current && status.isLoaded) activateLockScreen(current);
  }, [current, status.isLoaded, activateLockScreen]);
  const toggle = () => { if (status.playing) player.pause(); else if (current) player.play(); };
  const seek = (seconds: number) => { void player.seekTo(seconds).catch((error: unknown) => logError("seeking failed", error)); };
  const cycleRepeat = () => setRepeat((value) => value === "off" ? "all" : value === "all" ? "one" : "off");
  const value: MusicContextValue = { songs, permission, loading, requestAccess, queue, index, current,
    isPlaying: status.playing, duration: status.duration, currentTime: status.currentTime, playQueue, toggle, next, previous, seek,
    shuffle, setShuffle, repeat, cycleRepeat, player, openPlayer, setOpenPlayer };
  return <Context.Provider value={value}>{children}</Context.Provider>;
}
export function useMusic() {
  const value = useContext(Context);
  if (!value) throw new Error("Music context is missing");
  return value;
}
