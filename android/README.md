# Clip Downloader — Android Edition

Native Android application (Kotlin + Jetpack Compose Material 3 + Media3 ExoPlayer & Transformer) with 100% feature parity with Clip Downloader Windows v2.

## Included Features
- **Licensing & Refer & Earn**: Connects directly to the live Cloudflare Licensing Worker with Ed25519 proof/policy/referral-v3 verification, Android Keystore AES-256-GCM encrypted key storage, 12-minute session heartbeats, offline-queued `/api/download-event` sync, device reset requests, and cloud preference sync.
- **Downloader**: Platform filter tabs (`All`, `Instagram`, `YouTube`, `TikTok`) with per-tab drafts, batch URLs, **Auto-download on paste**, Android Share Sheet (`ACTION_SEND`) support, `Best` / `1080p` / `720p` / `MP3 Audio`, Playlist toggle, Editor-Ready H.264, custom filename, pre-download Trim Start/End, 5 cloud-synced Folder Slots, Foreground Service background downloads, Queue / History / sanitized Engine Details, and E5 → B5 completion chime SFX.
- **Floating Quick-Paste Window**: Native Android `SYSTEM_ALERT_WINDOW` draggable overlay floating over YouTube, TikTok, Instagram, X, and Twitch with collapsed bubble mode, Paste & Go, Slot & Format switchers, auto-download toggle, and live progress bar.
- **Media Library & Automatic Sync**: Overview metrics, search/slot/format/sort controls, automatic storage reconciliation, thumbnails with duration badges, Share, and inline Delete confirmation.
- **Built-in Media Player & Instant Trimmer**: Hardware-accelerated Media3 ExoPlayer playback (0.5x–2x speed, loop, mute, prev/next) with interactive visual range trimming (Replace Original or Save as Copy) powered by Media3 Transformer.
- **Settings, Auto-Startup & Signed Updates**: Auto-start on device boot, all 8 workspace visibility toggles, Dark/Light themes, SFX toggle & test sound, Ed25519-verified `/android/latest.json` updates with SHA-256 APK verification, and automatic old APK/temp cleanup.

## Building Locally or via GitHub Actions
- **GitHub Actions**: Push to `main` (or trigger **Build and Release Clip Downloader Android** manually with `deploy=true`) to run `testDebugUnitTest`, assemble the release APK, upload the APK artifact, and optionally publish the signed APK + `android/latest.json` to Cloudflare R2.
- **Optional Release Signing Secrets**: `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS`, `ANDROID_KEY_PASSWORD`.
- **Local Gradle Build**: Requires JDK 17 and Android SDK 35 (`cd android && gradle testDebugUnitTest assembleRelease`).
