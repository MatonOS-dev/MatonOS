import { requireNativeModule, type EventSubscription } from "expo-modules-core";

export type Song = {
  id: string;
  contentUri: string;
  title: string;
  artist: string;
  album: string;
  albumId: string;
  albumArtist: string;
  track: number;
  year: number;
  duration: number;
  dateAdded: number;
};

type MatonosMediaModuleType = {
  listSongs(): Promise<Song[]>;
  albumArt(albumId: string, size: number): Promise<string | null>;
  addListener(eventName: "onLibraryChanged", listener: () => void): EventSubscription;
};

const nativeModule = requireNativeModule<MatonosMediaModuleType>("MatonosMedia");

export const listSongs = () => nativeModule.listSongs();
export const albumArt = (albumId: string, size: number) => nativeModule.albumArt(albumId, size);
export const addLibraryChangedListener = (listener: () => void) =>
  nativeModule.addListener("onLibraryChanged", listener);
