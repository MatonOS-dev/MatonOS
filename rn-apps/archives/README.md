# Archives

`org.matonos.archives` is a desktop-first archive browser and creator. The Expo app uses the same Expo SDK and React Native versions as Settings. Its local `matonos-archive` module streams content URIs through Android's `ContentResolver`; ZIP and 7z are copied to cache for random access and deleted when each operation finishes. Folder selection and output creation use Android's Storage Access Framework.

Read formats: ZIP, 7z, TAR, TAR.GZ/TGZ, TAR.BZ2, TAR.XZ, and standalone GZ/BZ2/XZ files. Create formats: ZIP and TAR.GZ. TAR.ZST is reported unsupported because Commons Compress' Zstandard JNI dependency lacks an Android x86_64 binary. RAR is unsupported. Encrypted ZIP entries are reported as unsupported; ZIP AES/password support is not included.

Every archive path is checked before writing. Absolute paths and `..` components fail the operation with the entry name in the error. Native exceptions are logged with operation and file context and reject the JS promise. Archive work is exposed as asynchronous Expo module functions. Cancel is available through the module API.

## Build and verify

From this directory:

1. `npm install`
2. `npx tsc --noEmit`
3. `npx eslint src app --max-warnings=0`
4. `npx expo prebuild --platform android --no-install`
5. From `android/`, `./gradlew :app:assembleRelease`

Delete the generated `android/` directory after local checks; it is ignored by Git. The image build imports `Archives.apk` as an unprivileged product app.

## Real-device checks

1. Install a build on a fresh based-on-AOSP image and open Archives from the launcher. Confirm the window resizes and keyboard/mouse selection remains usable.
2. Open ZIP, 7z, TAR, TGZ, BZ2 and XZ samples through Open and from the file manager's Open with action. Verify names, sizes and dates.
3. Extract all, then select a directory and selected files; confirm output in a SAF-picked folder. Include a malicious test archive containing `../escape` and an absolute path; extraction must fail and must not write outside the selected folder.
4. Try an encrypted ZIP and confirm the unsupported message. Try standalone `.gz`, `.bz2` and `.xz` files and confirm decompressed output names/content.
5. Pick multiple files and create ZIP and TAR.GZ through the save dialog; open each result in Archives and compare contents.
6. Cancel a long operation and confirm the UI recovers. Test with a large file to confirm the app stays responsive.

## Open issues

- The screen reports the current entry and its copied byte count; Cancel interrupts streaming operations between 256 KiB reads.
- Password input is present as a UI affordance, but encrypted ZIP is intentionally rejected because AES support is outside this first implementation.
- ZIP/7z selected folders are expanded by path prefix; other compressed tar formats support the same streamed extraction path.
