# Terminal backend contract

Terminal discovers backend services with intent action
`org.matonos.terminal.BACKEND`. Each service must declare
`android:permission="org.matonos.permission.BIND_TERMINAL_BACKEND"`; the
Terminal app defines that permission as `signature|privileged`. Services expose
these AIDL interfaces from `app/src/main/aidl/org/matonos/terminal/backend/`:

- `ITerminalBackend.info()` returns a Bundle with `id`, `label`, `icon`,
  `capabilities`, `available`, and (when unavailable) `reason`.
- `ITerminalBackend.open(cols, rows, client)` returns an `ITerminalSession`.
- `ITerminalSession.write(byte[])`, `resize(cols, rows)`, and `close()` control
  the session. `ITerminalClient.output(byte[])` and `exited(code)` report output
  and termination.

Bytes travel over Binder AIDL for a small, simple contract. Backends should
send output in modest chunks and avoid Binder's transaction ceiling; a future
high-throughput backend can version this contract to use file descriptor pipes.
Preinstalled backends are enabled by default. Newly installed backends remain
disabled until enabled in Terminal's Backends screen. The bundled local shell
backend is the default and runs as Terminal's own app UID. The bundled ADB backend
uses the same service contract and remains selectable. A future Linux container
backend belongs in the subsystem APK and can implement this contract there;
no subsystem backend is included here.
