# MatonOS Notes

Notes is a small local Markdown editor for MatonOS. It uses the Settings app's
Expo SDK 57 setup and Material You colors, and stores notes in the app's
document directory without an account, database, or sync service.

Each note is a UTF-8 `<id>.md` file. The first line is its title. Pinned notes
store `<!-- matonos:pinned -->` immediately after that line; this remains a
Markdown comment and keeps pin metadata alongside its note. List order is
pinned first and then newest file modification time. Search checks title and
body. The editor saves after typing pauses and again when leaving; a blank
note is removed when it is left. Delete asks for confirmation. Sharing sends
the Markdown text through the system share sheet.

## Development

```sh
npm install
npx tsc --noEmit
npx eslint src app --max-warnings=0
npx expo prebuild --platform android --no-install
```

The generated `android/` directory is disposable and ignored by git. The APK
is staged as `Notes.apk` by `buildinfra/apps/apps.list` and imported as the
unprivileged product app `MatonNotes`.

## Test checklist

1. Launch Notes and create a note with a title and several body lines.
2. Return to the list, verify title, first non-empty body line, and relative
   edit time, then reopen and confirm the text persisted.
3. Pin and unpin notes; confirm pinned notes appear before unpinned notes.
4. Search a title and a body phrase, and confirm unrelated notes disappear.
5. Share a note and confirm the system chooser contains its Markdown text.
6. Delete a note and cancel once, then confirm deletion; leave a new blank
   note and verify it does not remain in the list.
7. Force-stop and relaunch Notes; confirm saved notes remain available.

## Open issues

- No QEMU or device run is included with this app source change; image staging
  and interactive device checks remain for the image coordinator.
