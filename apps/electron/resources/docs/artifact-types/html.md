# HTML artifacts (`html`)

An `html` artifact is a page: a report, a comparison, an explainer, a small tool, a tracker, a dashboard drawn by hand. It runs in a sandboxed frame with no network, follows the reader's light or dark theme, and must work at phone width. It is the richest type and the one the artifacts guide is mostly about: read the guide's page contract, design guide, process and kit sections before every new page.

## Content format

One complete, standalone HTML document with its CSS and JavaScript inline. Libraries and fonts come from the bundled kit (`kit:` addresses); images are `data:` URIs. At most 5 MB.

A page that needs data that changes (a live dashboard, a tracker fed by a schedule) reads it from the page's data store through the data bridge described in `~/.nexgile/docs/pages.md`.

## Rules

- Keep the page contract: tokens in light and dark, an explicit body background, a 16 px side gutter, nothing wider than 390 px except in its own scrolling box, nothing from the network, no dialogs, no printing.
- Start from the closest starter template (report, one-pager, dashboard, comparison, tracker) and re-design it for the subject: its own palette, its own type pairing, its own real content.
- Write the design plan as the `:root` block first, then build everything from it.
- Complete at rest: everything meant to be read shows once loaded, without a click, a hover or a scroll.
- A page without scripts is static. Add JavaScript only when the reader does something with the page (filters, inputs, a chart drawn by a kit library).
- After the app's one look, fix every finding in one update. No second look.

## Examples

### 1. A comparison that recommends

"Compare three CI providers for a 40-person team" → the comparison template: a one-sentence recommendation at the top, one column per provider with price per month at the team's real usage, build minutes, macOS runners and self-hosted support, a "Why we picked it" note under the winner, and a table of the raw figures with the date the prices were read.

### 2. A post-mortem report

"Write up yesterday's checkout outage for the team" → the report template: a summary band (duration 47 minutes, 3,120 failed orders, root cause in one line), a timeline as an ordered list with real times, a diagram of the request path with the failing hop marked, and actions with owners in a table.

### 3. A small tool

"A calculator for how many seats we need at each tier" → an interactive page: inputs with labels and stable ids on the left, the result and its breakdown on the right, opened with a realistic example already filled in and marked as an example, recalculating as the inputs change.
