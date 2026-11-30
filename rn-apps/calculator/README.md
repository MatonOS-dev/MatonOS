# MatonOS Calculator

Expo / React Native calculator for `org.matonos.calculator`, styled with the
Material 3 components provided by `@expo/ui/jetpack-compose`.

## Implementation

- Expo 57.0.25, React Native 0.86.3, React 19.2.3, and `@expo/ui` 57.0.20,
  matching the Settings app. Clipboard uses Expo Clipboard `~57.0.2`.
- Standard arithmetic is parsed locally; it does not use `eval()`. Basic
  addition, subtraction, multiplication, division, percent, and powers use a
  BigInt decimal representation to avoid binary floating point artifacts.
- Scientific functions use JavaScript's standard math functions; their
  irrational results are displayed to 15 significant digits. Trig uses the
  selected DEG/RAD mode.
- History is held for the current app session. Tap an entry to reuse its
  expression. Copy copies the live result.
- The scientific keys appear by default at 760 dp wide and follow window
  resizing until the user explicitly toggles them.

## Build and run

From this directory, run `npm install`, then `npx expo start`. Use the
repository's `tools/build-apps.sh` pipeline to produce the signed
`Calculator.apk`; the image pipeline stages it as `apps-built/Calculator.apk`
and imports it as `MatonCalculator`.

## Checks

- `npx tsc --noEmit`
- `npx eslint src app --max-warnings=0`
- `npx expo prebuild --platform android --no-install` (generated `android/`
  is disposable and ignored by git)

## Known limitations

Irrational scientific results are floating point approximations. Factorial
uses exact integers. Session history is not saved across app restarts.
