# Signing

The signing key is **not** in this repository, on purpose: whoever holds it can
publish updates that every installed copy will accept. Git history is forever,
so a key committed once is a key leaked.

## Where it lives

The builds shipped so far are signed with the Android **debug** keystore:

```
C:\Users\Administrator\.android\debug.keystore   (alias androiddebugkey, password android)
C:\Users\Administrator\Desktop\Esmeringhoy-signing\   (backup copy, keep this)
```

`android/keystore.properties` is read by `app/build.gradle.kts` when a build is
started without injected signing settings; it currently points at
`C:/dev/esmeringhoy-release.jks`, a release key that has **not** been created yet.

## Restore

Copy `debug.keystore` back to `C:\Users\Administrator\.android\` and build:

```
cd android && ./gradlew :app:assembleRelease
```

## If the key is lost

The next build signs with a new key, Android refuses to install it over the old
app (`INSTALL_FAILED_UPDATE_INCOMPATIBLE`), and every user has to uninstall
first. Back the keystore up somewhere that is not this repository: a password
manager, an encrypted archive, or your own cloud drive.

## Moving to a real release key

Generate one, keep it outside the repo, and expect one reinstall on every device
that already has the debug-signed build:

```
keytool -genkeypair -v -keystore esmeringhoy-release.jks -alias esmeringhoy \
  -keyalg RSA -keysize 4096 -validity 10000
```
