import { requireNativeModule } from "expo-modules-core";
export type ArchiveEntry = { name: string; size: number; modified: number; directory: boolean };
type ProgressEvent = { entry: string; bytes: number };
const native = requireNativeModule<{ inspect(uri: string, password?: string): Promise<ArchiveEntry[]>; pickFolder(): Promise<string>; pickSave(format: "zip"|"tar.gz"): Promise<string>; extract(uri: string, folderUri: string, entries: string[], password?: string): Promise<void>; create(files: string[], outputUri: string, format: "zip"|"tar.gz"): Promise<void>; cancel(): void; addListener(event: "progress", listener: (event: ProgressEvent) => void): { remove(): void } }>("MatonosArchive");
export const archiveEvents = { addListener: (event: "progress", listener: (payload: ProgressEvent) => void) => native.addListener(event, listener) };
export default native;
