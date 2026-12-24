# Releasing an Android update

The app reads its updates straight from GitHub Releases on this repository:
the newest published release's tag is the version, its `.apk` asset is the
download, and its body is the release notes shown in the app. Drafts and
prereleases are ignored. There is no separate version file.

## 1. Bump the version

In `android/app/build.gradle.kts` raise both numbers:

- `versionName` — what the app shows and compares (`"1.0.4"`).
- `versionCode` — what Android uses to accept an install over the old one; it
  must always go up by at least one.

## 2. Build the signed release APK

From `android/`:

    ./gradlew.bat :app:assembleRelease -Pandroid.injected.signing.store.file=<keystore> -Pandroid.injected.signing.store.password=<store password> -Pandroid.injected.signing.key.alias=<alias> -Pandroid.injected.signing.key.password=<key password>

The APK lands at `android/app/build/outputs/apk/release/app-release.apk`.
It must be signed with the same key as the installed app: the app verifies
the package name, the signing certificate, the version code and the SHA-256
before it opens Android's installer.

## 3. Publish the release

    cp android/app/build/outputs/apk/release/app-release.apk Esmeringhoy.apk
    sha256sum Esmeringhoy.apk > Esmeringhoy.apk.sha256
    gh release create v1.0.4 Esmeringhoy.apk Esmeringhoy.apk.sha256 \
      --repo yekigarcia79-arch/Esmeringhoy-Mobile \
      --title "Esmeringhoy 1.0.4" --notes-file notes.md

The tag must be `v<versionName>`. Attach the `.sha256` file next to the APK:
the app checks the downloaded file against it. Keep the release published
(not draft, not prerelease) — the app only looks at published releases.

## 4. Check it on a phone

Install the previous version, launch it, and the update sheet should offer
the new one. "Update Now" downloads with progress, verifies the file and
opens Android's installer.
