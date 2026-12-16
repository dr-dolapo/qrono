# Releases and versions

Qrono has **one version number** for everything: the web app, the API, the Console, and the
iPhone and Android apps. Qrono 1.2.3 is the same code wherever someone uses it, so when a
customer says "I'm on 1.2.3", that names exactly what they have, on any device.

## What the numbers mean

`MAJOR.MINOR.PATCH`, from the pull request titles since the last release:

| Pull request title starts with | Example | Next version |
|---|---|---|
| `fix:` | `fix: inbox count after dismissing` | 1.2.3 → 1.2.**4** |
| `feat:` | `feat: inbox notes go out of date` | 1.2.3 → 1.**3**.0 |
| `feat!:` (or `BREAKING CHANGE:` in the description) | a change old apps can't work with | 1.2.3 → **2**.0.0 |
| `docs:`, `chore:`, `ci:`, `refactor:`, `test:` | | no release on its own |

So **pull request titles need one of those words at the start**. Claude writes them that way.
If you merge with "Squash and merge", GitHub uses the title as the commit; with "Create a merge
commit", the commits inside are used, and those are written the same way.

## How a release happens

1. Pull requests are merged to `main` as usual. Nothing reaches customers yet:
   - the phone **test** builds (Android APK, Expo Go) get each change straight away;
   - the web app, API and customers' phones stay on the last release.
2. GitHub keeps a pull request called **"Release Qrono x.y.z"** up to date. It lists everything
   since the last release (the changelog) and the next version number.
3. **Merging that pull request is the release.** GitHub then, on its own (Actions → Release):
   - tags it `vx.y.z` and publishes the release notes;
   - deploys the web app, API, Console, CRM and website (Deploy);
   - sends the phone apps' update to customers, **iPhone and Android in one go**, labelled x.y.z;
   - checks whether the release changes the app's native code. If it does, the run's summary
     (Actions → Release) says so: phones on the current store builds stay on the last update
     they can run until new store builds are installed.

**Store builds are always your call.** Nothing builds for the stores on its own. When you're
ready, run **Actions → Mobile build → Run workflow** with **all** phones and **production**:
iPhone and Android together, so both stores carry the same version. iPhone goes on to
TestFlight (submit it for App Store review when ready); Android goes straight to Google Play's
production track and out to customers once Google's review passes. Preview (test) builds are run the same
way, with **preview**.

To release sooner, merge the release pull request whenever you like. To hold a release, don't.

## Where people see the version

- **Phone app**: Profile → Version shows "Qrono 1.2.3", then "iPhone build 45 · update
  1a2b3c4d" (the store build and the over-the-air update). **Contact support** there writes
  an email with all of that filled in.
- **Web app**: the **?** menu shows "Qrono 1.2.3 · Contact support". A tab left open across a
  release says "Qrono 1.2.4 is out" with a Reload button.
- **Console**: a person's page shows the app and version of each sign-in ("iPhone app 1.2.3
  (build 45)", "Web 1.2.3").
- **The API** answers every request with an `X-Qrono-Version` header, and `/api/health` shows
  it. Apps tell it which they are with `X-Qrono-Client` ("ios 1.2.3 (45)", "web 1.2.3"), and each
  session keeps the latest.

## Where the number lives

`package.json` at the top of the repository, copied by each release pull request into
`apps/mobile/app.json` (the store version) and `src/version.ts` in the API, web app and Console.
Don't change them by hand.

The store **build number** (iPhone build 45, Android 38) is separate: Expo counts it up for each
store build, per store. It's there for the stores; the version is what people quote.

## One-time setup

GitHub → the repository's **Settings → Actions → General → Workflow permissions**: turn on
**"Allow GitHub Actions to create and approve pull requests"**, then **Save**. Without it the
release pull request can't be opened.
