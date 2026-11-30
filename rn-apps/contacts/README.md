# Contacts

A small Material You styled contacts app for MatonOS. It reads and writes
contacts through the Android contacts provider using `expo-contacts`; it does
not keep a separate contact database.

## Included

- Requests contacts access with an explanatory empty state and an **Allow
  access** action.
- Lists contacts alphabetically, groups them under letter headings, puts
  favourites first, and searches names, phone numbers and email addresses.
- Shows contact photos when supplied by the provider, otherwise initials;
  detail pages show phone, email, address, birthday and notes.
- Creates, edits, deletes and favourites contacts. Phone and email actions open
  the system dialer, SMS app or mail app.

Photo picking is omitted because `expo-image-picker` is not part of the
Settings base dependency set. Import/export is omitted because neither
`expo-sharing` nor `expo-document-picker` is included. Contact photos already
provided by the contacts provider are displayed.

## Development

```sh
npm install
npx tsc --noEmit
npx eslint src app --max-warnings=0
npx expo prebuild --platform android --no-install
```

The generated `android/` directory is temporary and ignored by git. The app is
staged as `Contacts.apk` by `buildinfra/apps/apps.list` and imported as the
`MatonContacts` product app.

## Device check

Install the release APK on a fresh MatonOS image. Open Contacts and verify the
permission explanation and denial path, grant access, search by name/number/
email, star and unstar a contact, open the detail page and launch phone/SMS/
email actions. Create, edit and delete a contact and confirm each change in
another contacts app or the system contact provider. Also test with no saved
contacts and with permission denied.
