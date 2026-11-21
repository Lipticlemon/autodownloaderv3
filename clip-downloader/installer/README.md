# Distributable Windows installer

Build from the app directory with `./make-installer.ps1`. It builds the current app first and uses Inno Setup 6.7.4 or newer. Pass `-CompilerPath 'C:\path\to\ISCC.exe'` if needed. The verified local build compiler is installed at `E:\Apps\ClipDownloaderBuildTools\InnoSetup6\ISCC.exe`.

Share `dist/ClipDownloaderSetup-<version>.exe` and its adjacent `.sha256` file. `release-version.txt` supplies the app, helper, and installer version; the current bootstrap version is 1.4.0. It is a small online installer: a recipient needs internet during setup. The installer does not depend on a terminal, WinGet, Python, Node, or FFmpeg already being installed. It downloads fixed upstream artifacts over HTTPS and checks their SHA-256 values before extraction or installation. `dependencies.json` is the version/hash lock. The generated `.iss` include is produced from that lock by the build script.

The installer includes the application update helper. Recipients of version 1.0.0 need this bootstrap upgrade once; later application releases use the signed remote feed through the app. The application update package replaces only the GUI, helper, their configuration files, and icon. It retains private tools, preferences, and downloaded videos. See [release publishing](../../docs/RELEASING.md) for the signed-feed format, key handling, and deployment steps.

Supported computers: x64-compatible Windows 10 version 2004/build 19041 or later, or Windows 11, with .NET Framework 4.8. Installation is for the current user, does not require elevation, does not change PATH, and keeps the downloaded tools private. Installation-folder selection, a Start menu shortcut, an optional desktop shortcut, and a Windows uninstall entry are included. No current-user preferences, cookies, downloads, or machine-specific paths are packaged.

Private layout:

- `tools/yt-dlp/yt-dlp.exe`
- `tools/node/node.exe` and `LICENSE`
- `tools/ffmpeg/bin/ffmpeg.exe`, `ffprobe.exe`, and provider notices

The original archive directory names are deliberately flattened when `[Files]` copies just the required executables and notices. The full archives are extracted only inside Setup's temporary folder, which Setup removes.

For an isolated smoke test, run the generated installer with `/VERYSILENT /SUPPRESSMSGBOXES /NORESTART /NOICONS /TASKS="" /DIR="E:\path\to\isolated-test" /LOG="E:\path\to\setup.log"`. It will download the real tools, so allow internet access and about 1 GB free temporary space. `[Run]` never launches the app on a silent install. Verify tools and the app, then run that directory's `unins000.exe /VERYSILENT /SUPPRESSMSGBOXES /NORESTART`.

Uninstall deletes the files recorded by Setup. It does not recursively erase arbitrary folders and does not delete the separate preferences or download folder. The build is unsigned; it does not impersonate a signed publisher.

Build-tool verification: the Inno 6.7.4 installer came from the official GitHub release, matched the digest recorded in `dependencies.json`, and had a valid Authenticode signature for Pyrsys B.V. Compiler installation is a build-machine prerequisite, separate from the distributed app installer.
