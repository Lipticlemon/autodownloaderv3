# Clip Downloader interface

Operate mode: a compact native Windows utility, using familiar controls and system typography. The primary task is pasting a link and downloading it. Update management stays in the footer.

## Tokens
- Typeface: Segoe UI, 10 pt body, 12 pt status, 22 pt title.
- Window background: #F6F7FA; input surface: #FFFFFF.
- Text: #1D2330; secondary: #5C6473; accent: #5941C1; error: #9F2C2C.
- Outer padding: 30 px horizontal, 24 px top. Input padding: 22 px. Group separation: 20 px.
- Primary action: solid violet, white label. Other actions: white with 1 px neutral border.

## States
Empty/link validation, lookup, download progress, final processing, completion, cancellation, download failure, update checking/current/available/failure. Errors expose optional details; raw console output is not the default interface. Window scaling follows Windows DPI and has a usable minimum size.

The footer has a version/update row and an Auto-update yt-dlp/Supported sites row. Keep these separate from the primary Download action. Supported sites opens a separate searchable window with the complete installed list, reload/loading/error/no-match states and clear limitations. Apply initial DPI scaling after controls are constructed so actual Windows display scaling sizes both controls and text.

The optional File name field sits directly below the video link, before quality options. Its visible helper explains that blank uses the video title; a tooltip explains automatic extensions and distinct names. Invalid names show an inline error and focus the field. Disable filename editing while a download is in progress.

The destination row offers Open folder and Change. Show the effective folder with ellipsis and a full-path tooltip. Disable destination changes during operations. Other computers begin with their own Downloads folder; the original installation retains its saved destination.
