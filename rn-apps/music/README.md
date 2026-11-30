# MatonOS Music

A small local music player for MatonOS, which is based on AOSP. Expo SDK 57 / React Native 0.86.3, with Material You controls from `@expo/ui/jetpack-compose`, `expo-audio` for playback and media controls, and `expo-media-library` for device audio access.

## Features

- Requests the Android audio media permission on first launch, with an explanation and an Allow access button after denial.
- Loads all audio assets from MediaStore, sorts by filename, and provides title/artist/album search fields.
- Songs, Albums, and Artists views; album and artist views group the available library metadata and open the selected group's songs.
- Playback queue follows the list that was tapped. Mini-player, full player, seeking, previous/next, shuffle, and repeat off/all/one.
- Background playback is enabled in the Expo Audio config plugin. Expo Audio publishes the current track to the Android media session/notification, supports play/pause and seek media controls, and retains playback while backgrounded.
- Saves queue asset IDs and current queue position in the app document directory using Expo FileSystem, which is already a transitive dependency of Expo SDK 57. The queue is restored paused on the next launch.

## Metadata limitation

Expo MediaLibrary SDK 57 exposes audio asset URI, filename, duration, and basic media-store fields, but does not expose embedded audio tags (title, artist, album) or artwork. The app therefore uses the filename (without extension) as the title and displays `Unknown artist` / `Unknown album`; consequently the grouping tabs currently collapse metadata-less tracks together. Artwork uses a music symbol. Reading ID3 tags and artwork needs a native MediaStore metadata API or another native module, outside the requested dependency scope.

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
2. Confirm songs appear in filename order, and search matches titles and the artist/album fields when metadata becomes available.
3. Switch Songs / Albums / Artists; tap a group and then a track. Confirm the queue follows the visible list.
4. Test play/pause, next/previous, seeking, shuffle, repeat off/all/one, and the mini-player.
5. Play a track and move Music to the background or lock the screen. Confirm playback and the media notification/session remain available and play/pause / seek controls work.
6. Force-stop and relaunch. Confirm the last queue and queue position are restored paused.
7. Deny audio access, relaunch or revoke it in Android app permissions, and confirm the explanation and Allow access flow.
8. Test with no audio files and with audio files whose names contain Unicode and punctuation.

No device/QEMU playback test was run in this task.
