# MatonOS F-Droid repository (design note, 2026-12-03)

Goal: update the apps baked into the image (Notes, Music, Calendar, Store, …) between
OTAs through the store's existing F-Droid source, instead of waiting for a full image.

## Shape

- **Hosting:** static files on maton.hanro50.net.za under `/fdroid/<channel>/repo`
  (nginx, same host as OTA). One repo per OTA channel, because image apps call bridge
  APIs of their image; a beta app must not reach stable devices.
- **Index:** stock `fdroid update` (fdroidserver) on build-server produces the signed
  index-v2 + entry.jar. Server-side tool only, never in an image, so its AGPL licence
  does not touch the locked areas. No own index generator.
- **Repo signing key:** new keystore, server `~/.matonos-build/fdroid-repo-key/`, host
  backup `~/.config/matonos/fdroid-repo-key/`. Never in a repo, never printed. Separate
  from the app keys: the repo key signs the index, the app keys (keys-old) sign the APKs.
- **APKs:** the same release-signed APKs the image build installs. Android accepts them
  as updates of the system packages because the signer matches.
- **versionCode:** already build time in Unix seconds (tools/build-apps.sh), so it is
  monotonic across builds; no new scheme. The store's "higher versionCode + same
  signer" rule applies unchanged.
- **Store default:** store-source-fdroid gets a second built-in repo next to
  f-droid.org: URL by device channel (`ro.matonos.ota.channel` or whatever the updater
  reads), fingerprint pinned in the image, enabled, not removable.

## Publish flow

1. Image build finishes (APKs exist in out/).
2. Publish step (`tools/publish-fdroid-repo.sh <channel>`): copy the image app APKs
   into `repo/`, run `fdroid update --create-metadata` with the repo key, then
   `rsync -a` to the server's `/fdroid/<channel>/`.
3. Runs only when an image is published to that OTA channel, so the repo never holds
   an app newer than that channel's image.

## Not in scope

- Third-party apps (F-Droid main repo covers those).
- Deltas: F-Droid has none; APKs are small.
- Stats/ratings: the existing /api/fdroid + /api/ratings endpoints key by package
  name and work for this repo unchanged.

## Open points (checked at build time)

- Which property holds the OTA channel on device (read from the updater code).
- Whether privileged system apps (Store, Settings) may update from /data (priv-app
  allowlist covers the package, so yes; verify on VM).
