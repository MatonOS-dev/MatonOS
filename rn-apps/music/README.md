# MatonOS Music

A small local music player for MatonOS, which is based on AOSP. Expo SDK 57 / React Native 0.86.3, with Material You controls from `@expo/ui/jetpack-compose`, `expo-audio` for playback and media controls, and a local Expo MediaStore module for metadata and artwork. `expo-media-library` is retained only to request audio permission.

## Features

- Requests the Android audio media permission on first launch, with an explanation and an Allow access button after denial.
- Queries MediaStore once for every music row, including content URI, title, artist, album, album artist, track, year, duration, and date added. Search uses those real tags.
- Songs, Albums, and Artists views; albums group by MediaStore album ID and play in track-number order. Artist groups use the artist tag.
- Loads album thumbnails through `ContentResolver.loadThumbnail`, caches PNGs by album ID and size in the app cache, and displays art in song/group rows, the mini-player, and the full player.
- A debounced MediaStore `ContentObserver` refreshes the library when audio is added, changed, or removed.
- Playback queue follows the list that was tapped. Mini-player, full player, seeking, previous/next, shuffle, and repeat off/all/one.
- Background playback is enabled in the Expo Audio config plugin. Expo Audio publishes the current track to the Android media session/notification, supports play/pause and seek media controls, and retains playback while backgrounded.
- Saves queue asset IDs and current queue position in the app document directory using Expo FileSystem, which is already a transitive dependency of Expo SDK 57. The queue is restored paused on the next launch.

## Native MediaStore module

`modules/matonos-media` provides `listSongs()`, `albumArt(albumId, size)`, and the `onLibraryChanged` event. Each listing is a single `ContentResolver` query with `IS_MUSIC != 0`; it does not run a query per row. Thumbnail cache files live in the app cache and may be regenerated if evicted. Missing album art returns `null`; MediaStore and file failures reject and are logged by the app.

Expo Audio SDK 57 exposes lock-screen playback and seek controls, but its Android media-session callback removes previous/next track-navigation commands. Previous/next work in the app UI; system next/previous buttons are not available through the pinned SDK's player API.

## Build and checks

From this directory:

```sh
npm install
npx tsc --noEmit
npx eslint src app --max-warnings=0
npx expo prebuild --platform android --no-install
```

The prebuild check was run during development; its generated `android/` directory is intentionally not committed. The APK is staged as `Music.apk` through `buildinfra/apps/apps.list` and imported by the product image as `MatonMusic`.

## Manual device checks

1. Install the built Music APK on a device with audio files, launch it, and grant audio access at the first prompt.
2. Confirm tags appear for songs; search matches title, artist, and album.
3. Switch Songs / Albums / Artists. Confirm album artwork appears, albums group separately by album ID, and tracks play by track number.
4. Test play/pause, next/previous, seeking, shuffle, repeat off/all/one, and the mini-player.
5. Play a track and move Music to the background or lock the screen. Confirm playback and the media notification/session remain available and play/pause / seek controls work.
6. Force-stop and relaunch. Confirm the last queue and queue position are restored paused.
7. Deny audio access, relaunch or revoke it in Android app permissions, and confirm the explanation and Allow access flow.
8. Add, edit, and remove an audio file while the app is open; confirm the visible library refreshes. Test with no audio files and with Unicode metadata.

No device/QEMU playback test was run in this task.
