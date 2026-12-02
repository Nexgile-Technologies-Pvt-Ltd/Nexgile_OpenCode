# WEB-08 (#399) screenshots

Screenshots from the end-to-end tests of the Browser panel and the terminal in the web app (`apps/web/e2e/browser-panel.e2e.ts`, `apps/web/e2e/terminal.e2e.ts`). The tests ran in Chromium at 1280 px on OPS-01's local stack, with runner containers. This branch holds only these pictures, for the issue's closing comment. It is not code and is not meant to be merged.

| File | What it shows |
|---|---|
| `1-watching.png` | The agent's browser, watched (no input until Take over) |
| `2-taken-over.png` | After Take over: "You have control" and the test page |
| `3-view-only-second-member.png` | A second member while another member has the browser: view only, with the holder's name |
| `4-viewer.png` | A workspace viewer: watch-only, the address as text |
| `5-signing-in.png` | Another member signing in after the agent's request: no picture |
| `6-terminal.png` | The terminal after a dropped connection: each line once |
| `7-terminal-viewer.png` | A viewer's terminal: View only |
| `8-browser-panel-390.png` | The Browser panel at 390 px |
| `9-panel-menu.png` | The panel's own menu in the web app |
| `10-settings-browser.png` | Settings > Browser without the desktop-only settings |
| `11-select-element.png` | Select element: the picked button in the chat's composer |
| `12-annotate.png` | Annotate: a box and its note |
| `13-gif-preview.png` | A recorded GIF in the app's picture preview |
| `14-step-rail.png` | The step rail with the recording |
| `15-page-card.png` | A page's `confirm()` as a card in the panel |
| `16-terminal-switched-off.png` | `cloud.terminal` off: "The terminal is turned off for now" |
| `17-browser-switched-off.png` | `cloud.browser_tool` off: "The browser is turned off for now" |
