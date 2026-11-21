# Clip Downloader 1.1.0

Released 16 November 2026. This release adds signed remote application updates through Cloudflare, separate app/downloader update controls, and a scrollable layout for smaller screens.

The stable feed is https://autodownloader-updates.digital-world-9896a4.workers.dev/latest.json. Version 1.0.0 recipients need the 1.1.0 installer once. Subsequent published application versions can be applied without Setup. Publishing still requires building, signing, and deploying a new version; a source push alone does not publish it. See [publishing instructions](RELEASING.md).

## Public artifacts

- Bootstrap: `downloads/ClipDownloaderSetup-1.1.0.exe`, 2,193,355 bytes, SHA-256 `8e297ff52e1834dc93498f94bccbe560b52b923369b485680d484bbf997644f0`.
- Update ZIP: `downloads/updates/1.1.0/1.1.0.zip`, 76,435 bytes, SHA-256 `4f852d8619b1b2e4042baf847777d7ab3af3c1898ea756036c6430ee5b485be1`.
- Signed envelope, decoded manifest, and generated public Worker are archived beside the ZIP. The signing key is excluded.

## Verification

The engine, loopback download/cancellation/custom-name, settings/path, 35 GUI behavior, eight secure app-update groups, publisher, and Worker contract checks passed. The live Cloudflare channel was also tested with an isolated 1.0.9.0 parent: it fetched and verified the package, applied 1.1.0.0, and restarted the GUI. Settings, tools, and media sentinels survived.

The new installer installed successfully into an isolated folder. All five app/helper files matched the frozen release, and its private yt-dlp, Node, FFmpeg, and ffprobe ran successfully. Test uninstall preserved a user file and left existing preferences and shortcuts unchanged.

The bootstrap installer has no Windows Authenticode signature. The separate RSA release signature authenticates in-app updates. The existing concurrent-custom-name collision remains unresolved; avoid simultaneous app instances downloading to the same custom filename. See [audit status](AUDIT-STATUS.md).
