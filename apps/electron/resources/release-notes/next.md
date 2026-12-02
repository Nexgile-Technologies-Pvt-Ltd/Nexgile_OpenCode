# Pending Release Notes

This file accumulates release notes for the next unreleased version. PRs that add user-visible behavior should append a bullet to the relevant section here. Versioned files (`X.Y.Z.md`) are owned by the release skill — never create them in feature commits. The in-app loader only reads `X.Y.Z.md` files, so this file is never shown to users.

## Features

- **Help > Get Help** opens a page that says how to report a problem (with **Help > Export Logs**), what the log zip holds, where the logs are if the app does not start, and where to report a security concern.
- **Settings > App > About** has an **Install and download** row: **Install guide** opens the guide to supported systems, installing, updates and removing the app, and **Download page** opens https://code.nexgile.com/download/.

## Improvements

- New versions reach a share of installs first and then everyone, so a bad version can be stopped before it reaches you. Update checks send a random identifier that decides your place in that share (see the privacy policy's "Updates"), and with crash reports on, a failed update is reported so the team sees it.
- Nexgile Code now runs on Electron 45.5.0 (Chromium 156.0.8078.109, Node 24.22.3), up from Electron 39.2.7 (Chromium 142), which no longer gets security fixes.

- Updates are checked before they are installed: the app downloads the release's signed list of files and installs an update only when its signature is Nexgile's and the download matches it. On Linux, where the package manager installs updates as root, an update that fails the check is deleted and never installed; Settings > App > About says so. Update and site addresses set through environment variables are now used only over HTTPS.

## Bug Fixes

- The Session details panel, when it opens over the conversation (a narrow window, or the browser, an artifact or another pane open beside the chat), no longer covers the message box: Send, the permission level and attachments stay in reach.
- A new file in a working folder reached through a link (on macOS, any folder under `/tmp` or `/var`) no longer asks "Writes outside the connected folders", in every permission mode.
- Editor extensions installed in a folder reached through a link get their own API again: their completion, hover and formatting providers and their prompts work.
- **Run journeys** shows each journey's row when the project folder is reached through a link.
- Windows: MCP servers and other programs the app starts through a batch file (such as `npx`) get their arguments escaped for `cmd.exe` correctly, so an argument can no longer run another command (cross-spawn 7.1.2, CVE-2026-137199).
- macOS: the agent sandbox's rules now also name the real path of each folder (`/private/var/…` for `/var/…`), so a working folder under the temp folder stays writable and a hidden folder there stays hidden.
- Source control: the diff of a new file that is not in the last commit no longer shows that commit's message and changes as the file's earlier text (seen with Git 2.55, and with older Git for some names that hold `[`, `*` or `?`).

## Breaking Changes

- macOS 12 Monterey is no longer supported: Nexgile Code needs macOS 13 Ventura or later (Electron 44 and later). 32-bit Windows and 32-bit ARM Linux builds are not offered.
- On Linux the app no longer shows a count on its launcher icon (Electron removed the Unity launcher badge).
