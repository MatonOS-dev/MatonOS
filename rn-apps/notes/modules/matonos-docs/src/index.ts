import { requireNativeModule } from "expo-modules-core";

export type DocumentRead = { content: string; encoding: "utf-8" | "utf-16le" | "utf-16be"; bom: boolean; lineEnding: "\n" | "\r\n" | "\r"; writable: boolean; name: string };
export type PdfInfo = { pageCount: number; name: string };
export type IncomingDocument = { uri: string; action: string; type: string | null };
const nativeModule = requireNativeModule<{
  readText(uri: string): Promise<DocumentRead>;
  writeText(uri: string, content: string, encoding: DocumentRead["encoding"], bom: boolean): Promise<void>;
  getIncomingDocument(): Promise<IncomingDocument | null>;
  persistPermission(uri: string): Promise<boolean>;
  getPdfInfo(uri: string): Promise<PdfInfo>;
  renderPdfPage(uri: string, page: number, width: number): Promise<string>;
  addListener(event: "saveShortcut" | "pdfZoomIn" | "pdfZoomOut" | "pdfFitWidth", listener: () => void): { remove(): void };
}>("MatonDocs");
export const MatonDocs = nativeModule;
export const onSaveShortcut = (listener: () => void) => nativeModule.addListener("saveShortcut", listener);
