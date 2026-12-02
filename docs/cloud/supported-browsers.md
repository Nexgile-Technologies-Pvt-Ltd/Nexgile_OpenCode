# Supported browsers

The web app (`apps/web`) runs in current desktop and phone browsers. This page is the policy (WEB-12), what happens in a
browser outside it, and how to report a problem. The table is Proposed until the repository owner confirms it in #482; a
change of policy is an edit of this table and of `apps/web/src/browser-support/policy.ts` (`SUPPORTED_BROWSERS`), which the
unsupported-browser page lists. A unit test (`apps/web/src/browser-support/__tests__/unsupported-page.test.tsx`) keeps the
two the same.

## The policy

| Browser | Versions | How it is tested |
|---|---|---|
| Chrome on Windows, macOS, Linux and Android | The latest two stable major versions | Playwright Chromium on every pull request (WEB-11); `channel: 'chrome'` nightly |
| Microsoft Edge | The latest two major versions | The nightly project `edge` (`channel: 'msedge'`, Proposed) |
| Firefox | The latest two stable versions. Extended Support Release (ESR): best effort, not tested. | Playwright Firefox on every pull request |
| Safari on macOS | The latest two major versions | Playwright WebKit on every pull request, and the manual check on real Safari before each release |
| Safari on iOS and iPadOS | The latest two major versions | `mobile-webkit` on every pull request, and the manual check on a real iPhone before each release |

Playwright's WebKit is not Safari, so the manual check on real Safari and a real iPhone before each release is part of the
policy.

## What "not supported" means

A browser outside the table may work, but nobody tests it, and a problem that shows only there is not fixed ahead of other
work. Two checks tell the person before something breaks:

- **The feature check.** When the app starts, `apps/web/src/browser-support/check.ts` checks the browser features the screens
  cannot work without: `WebSocket`, `ResizeObserver`, `IntersectionObserver`, `crypto.randomUUID`, `Array.prototype.at`,
  `Array.prototype.findLast`, `Object.hasOwn`, and the CSS features `:has()`, container queries, `color-mix()` and
  `oklch()`. When one is missing the tab shows "This browser is not supported" instead of the app: the table above, the
  missing features under "Details", and **Continue anyway**, which opens the app for that tab only (a new tab asks again).
  The crash reporter gets a `browser_unsupported` breadcrumb, and `browser_continue_anyway` when the person continues, each
  with the missing feature ids and the browser's family ("Firefox") and nothing else; they leave the browser only with the
  person's consent to crash reports.
- **The fallback notice.** A browser too old to run the app's code (ES2022) never gets to the feature check. For it the page
  itself holds a short English notice, shown after 15 seconds by CSS alone, that names the supported browsers. The app
  removes it as soon as it starts.

Two features are optional, with a fallback, so they never stop the app:

- `field-sizing: content` (Chromium 123, Firefox 152, Safari 26.2) makes a message box grow as the person types. Without it
  `useFieldSizingFallback` sets the box's height from its content after each change, up to the same maximum.
- The CSS Custom Highlight API marks search matches in a chat. Without it the matches are not highlighted.

## Reporting a problem

Send the browser's name and version, the operating system, the page's address, what you did and what happened. On the
"This browser is not supported" page, add the list under "Details". In the app, **Help > Send feedback** in the header
sends a note when your deployment has a feedback address; otherwise tell your organisation's admin, who reports it to the
team that runs Nexgile Cloud.
