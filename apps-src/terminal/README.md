# MatonOS Terminal

The app package is `org.matonos.terminal` and supports API 37 (Android 17)
only. On launch it opens a local `/system/bin/sh -l` PTY as Terminal's own
app UID, with its files directory as `HOME` and cache directory as `TMPDIR`.
Local shell is the default backend. ADB remains available in Backends and
opens its setup screen only when selected. It pairs this device's local ADB
client identity with its own Wireless debugging pairing endpoint and opens
the TLS connection endpoint on localhost. When NSD discovery does not find
the service, the UI accepts the pairing and connection ports displayed by
Developer options. It refuses NSD results and entered addresses that are not
loopback or assigned to this device. It never changes Developer options.

The ADB RSA identity is stored in an app-private PKCS#12 file and reused after
app restarts. Clearing the app's storage creates a new identity and requires
pairing again. A successful connection opens an ADB shell-v2 stream with a
shell-v1 fallback. The Termux terminal-emulator parses VT sequences and the
Termux renderer draws the terminal. The app supports multiple shell sessions,
interactive keyboard/IME input, Ctrl/Alt/Esc and arrow keys, resize updates
over shell-v2, mouse and touch text selection, clipboard shortcuts, and
font-size shortcuts. Left mouse drag selects; double-click selects a word;
triple-click selects a line. Touch long-press starts selection and the visible
endpoint handles can be dragged. Dragging past the view edges scrolls through
scrollback. Ctrl+Shift+C and Meta+C copy only a selection, and do nothing
without one; Ctrl+C still reaches the shell. Middle-click pastes and
right-click opens Copy/Paste/Select all. When the shell requests xterm mouse
reporting, mouse input is sent to it; holding Shift restores local selection
and scrolling. Android 17's
local-network runtime permission is requested before NSD or local TCP access.

Terminal backends use the exported AIDL contract documented in
[`BACKENDS.md`](BACKENDS.md). The bundled local ADB service uses that same
contract. The Backends screen discovers services and defaults preinstalled
services to enabled; users can enable other installed services. `New tab
with…` offers enabled services. The current default is Local shell.
Shortcuts include Ctrl+Shift+C/V and Meta+C/V/A/T/W/+/−/0. The Backends screen
calls each service's `info()`, displays its availability reason, and disables
unavailable entries.

## Build

```sh
./gradlew :app:assembleRelease
```

The APK output is `app/build/outputs/apk/release/app-release-unsigned.apk`
without signing variables and `app-release.apk` when signed. The image
pipeline stages it as `apps-built/Terminal.apk`. If the `MATON_SIGNING_*`
environment variables are set, Gradle signs the release with the app's own
key.

## Device test

1. Install the image containing Terminal and open it. Confirm a shell appears
   without setup, then run `id`, `echo "$HOME"`, `echo "$TMPDIR"`,
   `stty size`, and `exit`.
2. Open Backends, confirm Local shell is available, then select ADB setup.
3. Open Developer options, enable Wireless debugging, choose **Pair device
   with pairing code**, and keep that dialog open.
4. In Terminal, discover the pairing port or enter the port and six-digit
   code shown by the dialog, then choose **Pair this device**.
5. Return to the Wireless debugging page. Discover the connection endpoint
   or enter its separate port in Terminal, then choose **Connect and open
   shell**.
6. Type `id` then Enter. Open a second shell with **＋**, switch tabs, run
   `top` or `vi` to exercise terminal control sequences and resizing, and try
   Ctrl+Shift+C/V and Ctrl+Plus/Minus.
7. Turn Wireless debugging off and try connecting. The app should report the
   unavailable connection and offer Developer options; it must not enable the
   setting.
8. Test the Meta shortcuts with a hardware keyboard. Meta+C without a
   selection must not send Ctrl+C; Meta+T opens the backend picker and Meta+W
   closes the active tab.

## Open issues

- LibADB 3.1.1 has reported same-device TLS pairing and wireless stream issues
  on newer Android releases. The ADB lifecycle and pairing flow need testing
  on a freshly booted MatonOS device; compile success alone does not validate
  pairing against its own adbd.
- If the shell-v2 service cannot be opened, shell-v1 is used. Shell-v1 cannot
  receive PTY window-size packets, though the terminal display still resizes.
- External backend discovery, authorization and runtime behavior have not
  been exercised on-device. The AIDL byte-array transport is intended for
  output chunks; high-throughput backends may need a versioned pipe transport.
- No device/QEMU verification has been performed yet.
