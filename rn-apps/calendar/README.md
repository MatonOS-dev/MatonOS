# MatonOS Calendar

Expo / React Native calendar app for `org.matonos.calendar` (display name
**Calendar**). It uses the Android calendar provider through `expo-calendar`
so synced account calendars remain the source of truth. When no writable
calendar is available, it creates a local **MatonOS** calendar. Calendar
permission is requested from an explicit empty state.

The month grid shows event dots, today and a selected day agenda. Users can
move between months, toggle calendars, choose the first weekday, and create,
edit or delete events with location, notes and one of five reminder choices.
The Compose host and Compose Material color scheme provide a Material You
palette. The event editor accepts local date/time in `YYYY-MM-DDTHH:mm`
format.

## Versions

Uses the Settings app's Expo baseline: Expo 57.0.25, React 19.2.3, React
Native 0.86.3, `@expo/ui` 57.0.20, Expo Router ~57.0.23 and TypeScript
6.0.3. The only app runtime dependency added beyond that baseline is
`expo-calendar` 57.0.7.

## Build and verify

From this directory:

```sh
npm install
npx tsc --noEmit
npx eslint src app --max-warnings=0
npx expo prebuild --platform android --no-install
```

The generated `android/` project is disposable and is not committed. The APK
is registered as `Calendar.apk` in `buildinfra/apps/apps.list`, imported as
`MatonCalendar`, and selected in `apps/apps.mk`.

On a fresh MatonOS image, launch Calendar and verify:

1. Deny calendar access and confirm the explanation and **Allow access**
   action remain available. Grant access and confirm synced calendars appear.
2. With no writable calendar, confirm a local **MatonOS** calendar is made.
   With a writable account calendar, create an event there and confirm it is
   visible in that account's calendar app/provider.
3. Navigate months with arrows and **Today**; confirm the grid dots, today
   highlight, day agenda, and configurable first weekday.
4. Create an all-day and a timed event, try each reminder, and confirm
   location/notes. Reopen to edit, then delete an event.
5. Toggle a calendar off and on and verify its events/dots disappear and
   return. Repeat with multiple synced calendars.

## Open issues

The editor uses an explicit local date/time text field rather than a native
picker; this keeps the dependency set to the requested single addition, but
is less convenient. Calendar provider integration and reminder delivery need
fresh-image validation on real hardware; no image build or device test was
run for this change.
