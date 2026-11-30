# Pending Release Notes

This file accumulates release notes for the next unreleased version. PRs that add user-visible behavior should append a bullet to the relevant section here. Versioned files (`X.Y.Z.md`) are owned by the release skill — never create them in feature commits. The in-app loader only reads `X.Y.Z.md` files, so this file is never shown to users.

## Features

## Improvements

- Nexgile Code now runs on Electron 45.5.0 (Chromium 156.0.8078.109, Node 24.22.3), up from Electron 39.2.7 (Chromium 142), which no longer gets security fixes.

## Bug Fixes

- The Session details panel, when it opens over the conversation (a narrow window, or the browser, an artifact or another pane open beside the chat), no longer covers the message box: Send, the permission level and attachments stay in reach.

## Breaking Changes

- macOS 12 Monterey is no longer supported: Nexgile Code needs macOS 13 Ventura or later (Electron 44 and later). 32-bit Windows and 32-bit ARM Linux builds are not offered.
- On Linux the app no longer shows a count on its launcher icon (Electron removed the Unity launcher badge).
