# MatonOS Clock

Package: `org.matonos.clock`; display name: Clock. The Expo app has Alarms,
World clock, Timer, and Stopwatch tabs and uses Material You Compose controls
from `@expo/ui/jetpack-compose`. Alarm and timer scheduling is implemented by
the local `matonos-alarm` Expo module.

Alarms and timers use `AlarmManager.setAlarmClock`, so they are scheduled by
the system while the app is closed. Alarm definitions are JSON in native
SharedPreferences. A receiver restores schedules after boot and clock/timezone
changes. On firing, it posts a high-importance alarm notification with a full
screen intent; the alarm activity plays the system alarm ringtone with alarm
usage until dismissed or snoozed for ten minutes. Timer expiration uses this
same receiver and activity path. No third-party Java libraries are used.

## Verification

- `npm install`
- `npx tsc --noEmit`
- `npx eslint src app --max-warnings=0`
- `npx expo prebuild --platform android --no-install`
- `cd android && ./gradlew :app:assembleRelease` (not completed here: no Android SDK location is configured; Gradle stops with “SDK location not found”).

The Expo-generated `android/` directory is gitignored and was removed after
prebuild/Gradle verification. Fresh-image runtime
verification is still required for reliable alarm delivery, full-screen intent
behavior, notification permission handling, boot restoration, timezone changes,
and timer expiration while the app is closed.

## Manual checks

1. Add an alarm for a minute ahead, leave the Clock app, and verify the full
   screen alarm appears and sounds; test Dismiss and Snooze 10 min.
2. Create a daily/selected-day alarm and an enabled-off alarm, force stop the
   app, reboot, and verify the receiver restores the enabled alarm.
3. Change system time/timezone and confirm upcoming alarms follow local time.
4. Start a short timer, close Clock, and verify it rings at expiration; cancel
   a timer and confirm it does not fire.
5. Add/remove several IANA zones and verify their time and offset update.
6. Start, lap, stop, resume, and reset the stopwatch with keyboard and mouse.
