# Qrono Sales (Android)

The phone app for the sales team: Field Sales Agents, City Leads and the Head of Sales
(PRD §12.8). It talks to the same CRM as crm.qrono.co.uk, with the same logins.

What it does:

- **Home**: your agent code (with a Share button), your pipeline counts, follow-ups due,
  trials ending in the next 3 days, and churches whose contact hasn't set a password yet.
- **Prospects**: your churches, searchable and filtered by stage. Open one to call,
  WhatsApp or email the contact, log a visit, call, note or follow-up, start a 7-day
  trial, or mark it lost.
- **Claims**: claim a church that signed up without your code, and see how your claims went.
- **Me**: your details, a link to the CRM website, and log out.

## Works without signal

New leads and history entries (visits, calls, notes, follow-ups) are saved on the phone
when there's no connection and sent when the phone is back online. They show as
"Not sent yet" until then. Each one carries an ID made on the phone, so sending it twice
never adds it twice.

These need a connection, because Qrono has to check something first: starting a trial,
claiming a church, marking a lead lost or reopening it, and marking a follow-up done.

Screens show the last copy the phone saw, so the app opens and reads fine offline.

## Getting the app onto phones

For now the team installs it from a download link. Google Play comes later.

**Make a build** (from the browser, no terminal):

1. On GitHub, open **Actions → Sales app build → Run workflow**.
2. Leave **Kind of build** on **preview** and press **Run workflow**.
3. When the job finishes (a minute or two), open it. The summary has a link to the build on
   expo.dev. The build itself takes about 10 to 20 minutes.
4. On expo.dev, the finished build has an **Install** button with a link and a QR code.
   Send that link to the team.

The first run also creates the **qrono-sales** project on expo.dev.

**Installing on a phone**: open the link on the Android phone, download the APK and open
it. Android asks to allow installs from the browser the first time ("Install unknown
apps"); allow it, then install. To update, install a newer build the same way; the phone
keeps the person logged in.

## Updates over the air

Most changes reach installed apps without reinstalling. Every merge to main that touches
`apps/sales` runs **Sales app update**, which sends the new version to both download-link
and Play builds. The app checks when it opens, downloads in the background, and switches to
the new version the next time it's opened. The **Me** tab shows the update it's running.

A change to native code (a new native library, or app settings such as the icon, name or
permissions) can't go over the air. Older builds simply don't take those updates, so
nothing breaks; run **Sales app build** and share the new link instead.

## Google Play, later

1. Run **Sales app build** with **production**. That makes an app bundle (.aab).
2. In Google Play Console, create the app **Qrono Sales** with the package name
   `uk.co.qrono.sales`.
3. Under **Testing → Closed testing**, create a release and upload the .aab from expo.dev.
   Add the sales team's Google accounts as testers.

Expo signs the app with a key it keeps for this project, and the preview and production
builds use the same key, so phones that installed the APK can later move to the Play
version after uninstalling once (Play adds its own signing on top).

## For developers

This is its own npm project, like `apps/mobile`. It uses Expo SDK 58 and expo-router.
`EXPO_PUBLIC_CRM_URL` (set in `eas.json`) is the CRM address; the app calls
`/api/crm/*` there with a bearer token (`X-Qrono-Client: mobile`).

- `src/lib/sync.ts`: the outbox for changes made offline.
- `src/lib/cache.ts` and `src/lib/useCached.ts`: the saved copies screens show first.
- `src/lib/types.ts`: copied from `apps/crm/src/api.ts`. Keep the two in step.
