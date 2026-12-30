# 0042. The Runtime fetches for the browser that reads a website

- Status: Accepted
- Date: 2026-12-30
- Decision: D42
- Decided by: dev172, in KNW-3, as the plan #2112 of the owner asks for this way to read; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2157

## Context

A knowledge base reads websites (`packages/agent-runtime/src/knowledge-sources`). Until now a page that shows its text only after its scripts have run was reported and not read. KNW-3 (#2157) opens such pages in a browser, in the sealed box that agents already use for the web ([web.md](../agents/web.md#a-page-in-a-browser)). A browser asks for much more than a page: its scripts, its data, its pictures. The rules of a source (robots.txt, the pause between two answers, the sign-in of a connection, the hosts that may be asked) have to hold for all of it, and a script must reach nothing of the company's network but the website itself.

The box of an agent has a door: the service of the boxes opens a line to the hosts on a list. It knows no robots.txt, no pace and no sign-in, and it lets nothing through into the own network that its operator has not named in a second place.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. The box gets a door to the hosts of the source, as for an agent | Little | The browser fetches as every browser does | Robots, pace and sign-in would have to be built a second time in the service. The secret of a connection would have to go into the box. A website in the own network needs a setting at two places |
| B. The service of the boxes holds the rules | The service would need the settings and secrets of the areas | One place for the browser | The service knows neither areas nor cases today, on purpose. Two programs would keep the pace of one site and not know of each other |
| C. The box has no line at all. It says what it wants, and the Runtime fetches it | A way for bytes in both directions, and a page is slower by the way through the Runtime | The same class (`Site`) fetches a page, a script and a piece of data, so each rule holds for all of them, also one that is added later | The Runtime carries the bytes of every script |

## Recommendation

C. A rule that stands at one place cannot be left out at another one.

## Decision

Accepted on 2026-12-30.

- **The box that reads has no way out**, not even to the website. Its door leads nowhere.
- **The program in the box** (`infra/agent-runtime/browser/read.ts`) stays open for many pages of one source. Each line of its input is one thing to do for one page, and each answer names what the page wants. The service passes both on and understands neither.
- **The Runtime fetches** (`packages/agent-runtime/src/knowledge-sources/in-browser.ts` with `Site.part`), only `GET` and questions in GraphQL, from the hosts of the source and the `places` that its owner has named. A name that leads into the own network counts only for the website itself.
- **The text is made by the same reader** as that of every page (`packages/file-readers/src/web-page.ts`), out of what the browser shows. So the marks, the anchors and what is left out are the same.
- **`plain` stays the way for every source** until its owner chooses another one. `auto` asks the browser only for what comes back empty.
- **Two browsers in one box**, one for each page that is read at the same time. A page that breaks its browser does not end the other one.

## Consequences

- A page in a browser takes seconds, and a reading of thousands of them hours. `auto` keeps that to the pages that need it.
- The service of the boxes has a third kind of box with the image of the browser (`browser.readers`), beside those for one call and the computers that stay open.
- A website that needs a line which stays open (WebSocket) shows only what it has without it.
- When a program of the Runtime is killed, its browser is ended by the service after 90 seconds without an ask, and another program reads the same pages again.

## Issues this unblocks

KNW-3. TOL-1 (#2150) and the sources of KNW-8 (#2162) find such pages like every other document.

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When a website that matters needs a line which stays open, or when the way through the Runtime costs more than the opening of a page itself.
