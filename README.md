# Esmeringhoy Mobile

An Android client for the Esmeringhoy player: React Native shell, a Kotlin
playback engine on top of Media3/ExoPlayer, and the original C++ engine kept for
cache, import and lyrics.

The catalogue, accounts, playlists and queue live in the Esmeringhoy backend
(`https://esmeringhoy.pages.dev`); this repository is the app only.

## Layout

```
src/                    React Native UI
  screens/              Home, Search, Library, Profile, Player, Queue, Lyrics,
                        Artist, Album, Playlist, Import
  components/           TrackRow, TrackMenu, SeekBar, Sheet, Primitives, Artwork
  services/api.ts       typed wrappers over the backend routes
  services/engine.ts    bridge to the native engine (events included)
android/app/src/main/java/dev/esmeringhoy/mobile/
  EsmEngineModule.kt    React Native module, one thread for engine calls
  ExoEngine.kt          playback: resolve a stream URL on the device, download
                        it in 1 MiB chunks with resume, play from disk
  PlaybackService.kt    foreground service, MediaSession and the media panel
  EsmHttp.kt            OkHttp client shared by the engine
core/                   C++ engine (cache, import, lyrics) and its tests
```

## Playback

The backend proxies audio through Cloudflare, and googlevideo refuses Cloudflare
egress after the first megabyte of a track. The app therefore asks YouTube
directly for a signed URL from the phone's own connection and downloads chunks
from the CDN; the server keeps login, catalogue and queue. A refused URL is
refreshed (with a fresh visitor identity) before a track is called dead.

## Build

Requires Node 20+, JDK 17 and the Android SDK (compileSdk 35, NDK for `core/`).

```
npm install
cd android && ./gradlew :app:assembleRelease
```

Signing material is not in the repository: `android/keystore.properties` and
`android/local.properties` are local files, both ignored by git.
