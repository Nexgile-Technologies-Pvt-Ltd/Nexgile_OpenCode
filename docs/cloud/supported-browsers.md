# Supported browsers

The web app (`apps/web`) runs in current desktop and phone browsers. This page is the policy (WEB-12), what happens in a
browser outside it, and how to report a problem. The Console of the Runtime has a rule of its own, because people outside
of the company use a page of it: [Browsers](../agents/console.md#browsers). The table is Proposed until the repository owner confirms it in #482; a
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
  `Array.prototype.findLast`, `Object.hasOwn`, `Map.groupBy`, `Promise.withResolvers`, `AbortSignal.any`, `URL.parse`,
  `Intl.Segmenter`, `Element.checkVisibility`, and the CSS features `:has()`, container queries, `color-mix()` and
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

## Larger text

Zoom and the browser's own text size both work: the type scale, the spaces and the breakpoints are in rem, so a person who
asks the browser for a text of 24 px gets every letter half as large again and the layout of a window that is narrower by
as much. That holds for the Specs pages and for the screens of a workspace. The file editor and the terminal have a size of their
own (Settings > Editor), and the small pictures of a document on a card keep the size of the card.
`apps/web/src/__tests__/text-size.test.ts` keeps every size in rem.

## The browser's translation

Nexgile is in English. Chrome's and Edge's own "Translate to …" can be used on every page of the web app: what changes on
the page is translated again, and the page goes on working (`packages/ui/src/lib/translated-page.ts`). Documents and code in an
editor are left as they were written, so a translation never becomes part of them. So is everything that a page shows in letters of
one width (a command, a path, a key, the name of a field) and the name that somebody types before something is deleted.

## Japanese, Chinese, Korean

A name, a comment or a message can be written with an input method, on the web and in the desktop app. While it is open,
Enter, the arrow keys and Escape are its own: Enter picks the word and saves or sends nothing. The next Enter does what
the field does (`packages/ui/src/lib/input-method.ts`).

Digits in full width, and those of Arabic, Persian, Hindi, Bengali and Thai keyboards, are the usual ones in a field for a
number or a code. An email or web address that is written in full-width letters is the plain address
(`packages/ui/src/lib/usual-digits.ts`). A name or a text stays as it was written.

## Numbers

A number can be typed with a comma or a point: "2,50" and "2.50" are the same amount, and "1 000" and "1'000" are a
thousand. "1,500" is a thousand and a half in one language and one and a half in another, so an amount asks which one is
meant. What is typed stays as it is until it is saved, also what
is no number. So no form uses the browser's own field for a number (`type="number"`), which in an English Chrome makes 250
of "2,50" and elsewhere hands on nothing: `packages/ui/src/lib/typed-number.ts` reads the text, and
`scripts/__tests__/number-fields.test.ts` is red for a new one.

## Keyboards that are not American

A shortcut of a letter goes by the letter on the key: on a French keyboard Ctrl+A is where "A" is printed. On a keyboard of
another script, such as Russian, Greek, Hebrew or Arabic, it goes by the key where that letter is on an English keyboard
(`packages/ui/src/lib/letter-key.ts`). Ctrl with "+" and "-" stays the browser's zoom on every keyboard.

Some shortcuts are letters, digits and signs without Ctrl, such as `G`, then `H`. They work where nobody writes. When the page takes a
text away from somebody in the middle of a word (its document was approved, its system switched off, a colleague answered first), what
they type on does nothing until they pause for a second and a half, or click, or press Escape, Tab or Enter
(`apps/web/src/stray-letters.ts`). It is the same when they were thinking as it went, or had just begun a new line of a document,
pasted something or clicked into the text. Nothing else on the page hears these keys, so a new shortcut of a letter needs nothing for it.

## A computer whose clock is wrong

"5 minutes ago", "until 14:00" and the seconds of an answer are counted with the server's clock, which every answer of the
platform names (`packages/ui/src/lib/server-clock.ts`). So is what a page works out and sends, such as the last day of a
token. A computer that is some minutes, or a day, off shows the same as every other one. Dates and times are shown in the
time zone that the computer is set to. The Console of the Runtime does the same with the clock of the Runtime.

## A page that is left open

A page reads what others have changed again by itself, as often as people at work need it: an open project of Studio
every three seconds. Once nobody has moved the mouse, touched the screen or pressed a key for ten minutes, it does so
every 30 seconds at most, and at once with the first sign of somebody (`packages/ui/src/lib/last-use.ts`,
`usePeriodicRefresh`). A tab behind another one reads nothing until somebody looks at it. The Console of the Runtime does
the same.

## Printing

Ctrl+P (⌘P), or "Save as PDF" in the browser's print window, puts a page of Studio, of Specs or of the settings on paper
as a whole: the main part at its full length, black on white also from the dark theme, without the header, the menus, the
tabs and the agent's panel. A long list has each of its loaded rows on paper, not only those in view. The columns of a wide
table come closer together, so that the letters stay as large as those of the other pages; a decision table with more than
about twelve columns is easier to read on a sheet in landscape. The steps of the transition and a plan for a switch-over
have a sheet of their own ([transition](../specs/transition.md), [switch-over](../specs/switch-over.md)). For a document of
a spec, the Word or PDF file is the better copy: it has contents with page numbers and says which version it is
([Word and PDF](../specs/word-and-pdf.md)).

## Reporting a problem

Send the browser's name and version, the operating system, the page's address, what you did and what happened. On the
"This browser is not supported" page, add the list under "Details". In the app, **Help > Send feedback** in the header
sends a note when your deployment has a feedback address; otherwise tell your organisation's admin, who reports it to the
team that runs Nexgile Cloud.

## Keyboard shortcuts the browser keeps

A browser keeps some shortcuts for itself: a page never sees ⌘N or Ctrl+N (new window), ⌘T, ⌘W, ⌘Q or Ctrl+Tab. The web
app's shortcuts avoid them (`apps/web/src/host/hotkey-defaults.ts`, Proposed until the manual check below confirms it):

| Action | Desktop app | Web app |
|---|---|---|
| New chat | ⌘N / Ctrl+N | ⌥N / Alt+N |
| New chat in a new panel | ⌘T / Ctrl+T | ⌥⇧N / Alt+Shift+N |
| New window | ⌘⇧N / Ctrl+Shift+N | none (the command palette still offers it) |
| Quit | ⌘Q / Ctrl+Q | none (a tab is closed by the browser) |

Every other action keeps the desktop's shortcut. A person's own shortcut (Settings > Shortcuts) wins over both tables. The
labels follow the person's computer (⌘ on a Mac, Ctrl elsewhere); the paths and shell commands the app shows follow the
runner, a Linux container, whatever the browser runs on. A unit test (`apps/web/src/host/__tests__/hotkey-defaults.test.ts`)
keeps every web default out of the browser's list, and two actions on one key only where the desktop already has them.

Whoever presses New chat can write at once, in the web app and the desktop app: the words wait until the new chat is made
and then stand in its box, with a picture or a text that was pasted meanwhile. The chat before gets none of them and keeps
its own draft. Enter sends nothing before the new chat is on the screen, so press it once more there. On a touch screen
nothing is kept, because that would open the keyboard. When no chat could be made, the words go back to where the focus
was (`packages/app-ui/src/renderer/components/app-shell/input/typed-ahead.ts`; `apps/web/e2e/typed-ahead.e2e.ts` tests it).

Specs has one shortcut of its own, in the web app only: **Alt+J** (**⌥J** on a Mac) opens the agent beside any page of a
project, with the focus in its question box, and closes it again when the focus is in it (AGT-1,
`apps/web/src/specs/agent/chat/drawer-state.ts`). Ctrl+L, 8090's key for the agent, focuses the address bar in every
browser, so it was not used; no browser of the policy table keeps Alt+J (Firefox's menu keys are Alt+F, E, V, S, B, T and
H), and ⌥J, which types ∆ on a Mac, is taken before the editor sees it. `apps/web/e2e/shortcuts.e2e.ts` tests it.

The spec editor's review bar (EDT-2, [docs/specs/suggestions.md](../specs/suggestions.md#keys)) steps through a
document's suggestions with **Alt+]** and **Alt+[** (next and previous), **Alt+Enter** (accept) and **Alt+Backspace**
(reject); on a Mac **⌥]**, **⌥[**, **⌥↩** and **⌥⌫**. They work while the focus is in the bar or the document
(`apps/web/src/specs/suggestions/review-model.ts`, `reviewKeyOf`). Firefox's menu keys are Alt with a letter, and in
Chrome and Edge Alt+Enter acts only in the address bar; whether a browser keeps any of the four on the page is for the
manual check below, which they were added to (only Chromium ran them so far). Two keys already mean something in a text, so
in the document the bar takes them only where that meaning would not be wanted: Accept and Reject act only with the
caret in the suggestion shown (elsewhere ⌥⌫ still deletes a word), and on a Mac, where ⌥] and ⌥[ type ‘ and “, those two
move only from inside the suggestion shown while the document can be typed in. The brackets are matched by the physical
key (`code`), so other layouts work, and AltGr (Ctrl+Alt) is not taken. `apps/web/e2e/specs/specs-review-bar.e2e.ts`
tests them.

### Manual check, once per browser in the policy table

Playwright sends keys straight to the page, so it cannot see what the browser keeps. Before each release, open a workspace,
put the focus on the page (not the address bar), press each web default and write down whether the app or the browser acted.
When the browser takes a key, change `WEB_HOTKEY_DEFAULTS` and this table.

| Shortcut | Chrome | Edge | Firefox | Safari |
|---|---|---|---|---|
| Alt+N / ⌥N (New chat) | not yet checked | not yet checked | not yet checked | not yet checked |
| Alt+Shift+N / ⌥⇧N (New chat in a new panel) | not yet checked | not yet checked | not yet checked | not yet checked |
| Ctrl+K / ⌘K (search) | not yet checked | not yet checked | not yet checked | not yet checked |
| Ctrl+, / ⌘, (Settings) | not yet checked | not yet checked | not yet checked | not yet checked |
| Alt+J / ⌥J (the agent, on a Specs project's page and in the spec editor) | not yet checked | not yet checked | not yet checked | not yet checked |
| Alt+] / ⌥] (next suggestion, in the spec editor's review bar) | not yet checked | not yet checked | not yet checked | not yet checked |
| Alt+[ / ⌥[ (previous suggestion) | not yet checked | not yet checked | not yet checked | not yet checked |
| Alt+Enter / ⌥↩ (accept the suggestion shown) | not yet checked | not yet checked | not yet checked | not yet checked |
| Alt+Backspace / ⌥⌫ (reject the suggestion shown) | not yet checked | not yet checked | not yet checked | not yet checked |

## Contrast themes

A person can give the whole system a few colours of their own: the contrast themes of Windows, or colours that Firefox sets
for every page. The browser then draws words, edges and buttons with these colours and leaves out every background and
shadow. In the web app and in the Console:

- **What is chosen** (the open page, file or tab, the entry of a menu under the pointer) is filled with the system's colour
  for it. A cell or a card that is chosen has a line around it.
- **The focus** has a line at every stop of the Tab key.
- **The first button of a page** is filled and has an edge, and a button that cannot be pressed is grey.
- **Pictures** that the app draws, such as the steps of a workflow, take the person's colours too.

`packages/ui/src/styles/forced-colors.css` does this for every app, so a component needs nothing of its own as long as it says
what is chosen with `aria-current`, `aria-selected` or `aria-pressed`, which a screen reader needs as well. What only a tint
says elsewhere needs a line there: give it a `forced-colors:` class.

## Manual checks before each release

Automated tests cannot hear a screen reader, feel a phone's keyboard or judge a custom theme. Before each release, someone
runs these checks and pastes the filled-in table into the release issue. Write "pass", or what went wrong and the issue
opened for it.

**Screen readers.** With each pair below: sign in, create a workspace, send a message and hear the reply, then open Settings.

| Screen reader | Browser and system | Result |
|---|---|---|
| VoiceOver | Safari on macOS | not yet checked |
| VoiceOver | Safari on iOS | not yet checked |
| NVDA | Firefox on Windows | not yet checked |

**Real phones.** On an iPhone and an Android phone, type into the composer with the on-screen keyboard: the box stays
above the keyboard and the page does not zoom. Then rotate the phone: the composer and Send stay visible.

| Phone | Typing | Rotation |
|---|---|---|
| iPhone (Safari) | not yet checked | not yet checked |
| Android (Chrome) | not yet checked | not yet checked |

**Keyboard and visual checks.**
- The shortcut table above, in each browser of the policy.
- A contrast theme of Windows (Settings > Accessibility > Contrast themes): open the shell pages, Studio and the Console. The
  automated tests ask Chromium and Firefox to draw as if there was one.
- Text spacing: apply the text spacing bookmarklet's rules (line height 1.5, paragraph spacing 2, letter spacing 0.12,
  word spacing 0.16) on the shell pages. No text is cut off or overlaps. For Studio and the Console
  a test does it on every page (`packages/ui/src/lib/wide-text.ts`).

**Contrast.** In light and in dark mode, open the custom themes (Settings > Appearance) and check text, icons and focus
rings against their backgrounds. axe judges colours as they are drawn, but not every theme a person can pick.

The automated part (`accessibility.e2e.ts`, `keyboard.e2e.ts`, `touch.e2e.ts`, `responsive.e2e.ts`, `cowork-phone.e2e.ts`,
`browsers.e2e.ts`) runs on every change; `docs/quality.md` ("Web app") lists what it covers.
