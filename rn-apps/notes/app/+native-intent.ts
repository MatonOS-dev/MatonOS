// Files opened via VIEW intents arrive as deep links (e.g. matonos-notes://sdcard/x.pdf).
// They are not routes: the app reads the document itself, so always land on the index.
export function redirectSystemPath(): string {
  return "/";
}
