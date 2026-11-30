# MatonOS Notes

Notes is a local Markdown editor, text-file editor, and PDF reader. It uses
the same Expo SDK 57 versions and Material You Compose host as MatonOS
Settings. Markdown notes remain UTF-8 files in the app document directory;
text documents are edited through their original Android content URI.

## Text files

VIEW accepts `text/*`, JSON, XML, and shell-script MIME types. EDIT accepts
`text/*` and common JSON, XML, and shell MIME types. The Open file action uses
Android's document picker for text and PDF documents. The file's display name
is shown in the editor; UTF-8, UTF-8 BOM, UTF-16LE BOM, and UTF-16BE BOM are
preserved, as are CRLF, LF, and CR line endings. Files whose provider does not
grant write access stay editable in memory and are clearly marked read-only.
Ctrl+S (or Meta+S) saves a writable document. Leaving a dirty document asks
whether to save or discard. The Notes list keeps a separate Recent files
section; URI grants are persisted where the document provider permits it.

## PDF files

VIEW accepts `application/pdf`; Open file also lists PDFs. The local
`matonos-docs` Expo module uses `PdfRenderer` to report the page count and
render pages into the app cache. A virtualized vertical list renders visible
pages, with a current-page indicator, page jump, fit-width, zoom buttons,
Ctrl/Meta plus and minus shortcuts, and two-finger pinch zoom. Ctrl/Meta+0
returns to fit width. Password errors from `PdfRenderer` are surfaced in the
app. Android 17 `PdfRenderer` text selection and search are not exposed by this
reader; text selection/search are omitted.

## Development

```sh
npm install
npx tsc --noEmit
npx eslint src app --max-warnings=0
npx expo prebuild --platform android --no-install
cd android && ANDROID_HOME="${ANDROID_HOME:-$HOME/Android/Sdk}" ./gradlew :app:assembleRelease
```

Remove the generated `android/` directory after checking it. The APK is
staged as `Notes.apk` by `buildinfra/apps/apps.list`; the existing Notes
product-app registration remains in `apps/apps.mk`.

## Test checklist

1. Create, edit, pin, search, share, and delete Markdown notes; confirm blank
   new notes are removed when left and that existing behavior remains intact.
2. Open UTF-8, UTF-8 BOM, UTF-16LE, and UTF-16BE documents with LF, CRLF, and
   CR endings. Edit and save; verify bytes, BOM, line endings, and content.
3. Open a provider-backed read-only file and confirm the UI says it cannot be
   saved. Open a writable document, save with the button and Ctrl+S, and test
   Save, Discard, and Cancel on the unsaved prompt.
4. Open text and PDF files from the file picker and via Android VIEW/EDIT
   intents. Reopen entries from Recent files, including after restarting the
   app where the provider supports persistable URI grants.
5. Open a multipage PDF; scroll through pages, use the page jump, fit and zoom
   controls, and pinch zoom. Try an encrypted PDF and confirm a clear error.
6. Resize the app window and use mouse and keyboard input at desktop widths.

## Verification and open issues

- `npm install`, strict TypeScript, ESLint, and Expo Android prebuild are the
  required source checks.
- No third-party PDF library is used. Search and text selection are omitted
  because this reader uses only the `PdfRenderer` bitmap API.
- Runtime file-provider permission behavior and interactive PDF rendering
  still need a fresh MatonOS image/device check.

## Real hardware checks

After the rebuilt image boots on the Ryzen 5800X/RX 6600 PC or HP ProDesk 600
G1, open Notes and repeat the text, intent, and PDF checks above using files
in local storage. Verify mouse selection, hardware Ctrl+S, resizable window
layout, and that opening through VIEW and EDIT returns to the correct file.
Use a Surface Pro 3 for touch pinch zoom and confirm page navigation still
scrolls vertically. Repeat with a read-only provider and an encrypted PDF;
neither should crash or block app startup.
