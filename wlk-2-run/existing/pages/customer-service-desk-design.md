---
inclusion: manual
kind: system-design
scope: feature
feature: customer-service-desk
---

# Customer service desk design

This document designs the feature Customer service desk. It covers the shared frame of the desk application: how it starts, its menu, the check for a signed-in colleague, the message and error pages, and what it leaves to the pages of the desk. Those pages are designed separately: Signing in to the support desk, Looking up an order at the desk, Receiving a returned parcel at the desk and Reading messages sent to customers. The stock page of the desk is designed in Stock in the hall.

## Overview

The desk is a Bun web application in #[[folder:apps/desk/src]], started by #[[file:apps/desk/src/main.ts]] on its own port #[[file:compose.yaml#L51]]. The shared `serve` helper reads the port from the setting `PORT`, adds `GET /healthz` and answers every request through the router #[[file:packages/common/src/service.ts#L20-L25]]. The desk holds three HTTP neighbours for Orders, Catalogue and Accounts, whose addresses come from the settings `ORDERS_URL`, `CATALOGUE_URL` and `ACCOUNTS_URL` #[[file:apps/desk/src/main.ts#L7]]. A missing setting throws when the service starts #[[file:packages/common/src/settings.ts#L1-L6]]. The design meets REQ-HELP-001 (criteria 1 to 9) and the rules REQ-HELP-002 to REQ-HELP-005.

## Architecture

```mermaid
flowchart LR
  Browser[Browser of the colleague] --> Desk[Desk application]
  Desk --> Gate[Colleague cookie check]
  Desk --> Pages[Pages: find, order, stock, messages]
  Pages -->|HTTP| Orders[Orders service]
  Pages -->|HTTP| Catalogue[Catalogue service]
  Pages -->|HTTP| Accounts[Accounts service]
  Orders --> DB[(PostgreSQL)]
  Catalogue --> DB
  Accounts --> DB
```

The box Browser is the colleague's browser; Desk is the application started in #[[file:apps/desk/src/main.ts]] with its routes in #[[file:apps/desk/src/routes.ts]]; Gate is `colleagueOf` and `signedInCookie` of #[[file:apps/desk/src/colleague.ts]], designed in Signing in to the support desk; Pages are #[[file:apps/desk/src/pages/find.ts]], #[[file:apps/desk/src/pages/order.ts]], #[[file:apps/desk/src/pages/stock.ts]] and #[[file:apps/desk/src/pages/messages.ts]]; Orders, Catalogue and Accounts are the services of the shop, reached through the settings named in the Overview; DB is PostgreSQL, which the desk itself never connects to.

## Components and Interfaces

- **Routes and colleague gate** #[[file:apps/desk/src/routes.ts#L18-L48]]. `deskRoutes` builds one `Router` and registers each page through `on` (lines 20 to 33). Before a page runs, `on` checks `colleagueOf(request)`; a request without a valid colleague cookie gets the page "Customer service", status 401, no menu, the message from the query and the sign-in form (line 24). For a signed-in colleague it passes the name in the header `x-colleague` and a `show` function that renders the page with the menu (lines 25 to 27). A `Refused` thrown by a page becomes the page "That did not work" with the refusal's message, the link "To the first page" and the refusal's status (lines 28 to 31). The page routes are lines 34 to 39; `POST /sign-in` is the only route outside the check (lines 40 to 48).
- **Menu and page shell.** The menu has the three entries Find an order (`/`), Stock (`/stock`) and Messages (`/messages`) #[[file:apps/desk/src/routes.ts#L14]]. The shell in #[[file:packages/pages/src/layout.ts#L28-L35]] writes the html element with `lang="en"` (line 29), the title, the menu links in the header (line 32), the heading, the message in a paragraph with `role="status"` only when a message is present (line 33), then the page body. Page values are escaped by #[[file:packages/pages/src/html.ts#L6-L15]].
- **Forms and redirects.** Forms post their values and the desk answers a successful action with `goTo`: status 303, a `Location` header and any message as the `message` query parameter #[[file:packages/pages/src/forms.ts#L10-L14]]. The browser then opens the page again, so reloading does not send the form twice.
- **Asking another part of the shop.** `neighbour` sends the request to the service address with the colleague header and waits at most 10 seconds #[[file:packages/common/src/neighbour.ts#L8-L23]]. A missing answer or timeout becomes `Refused('no_answer', 'A part of the shop (<name>) does not answer at the moment. Please try again in a minute.', 503)` (line 18). A non-successful answer becomes a `Refused` with the status and message of the service (line 20).
- **Router answers.** The router turns a `Refused` into JSON with its code, message and status; an unexpected error is logged with `console.error` and answered with status 500 and the message "Something went wrong on our side. Please try again."; an unknown address is answered with status 404 and the message "There is nothing here." #[[file:packages/common/src/router.ts#L25-L41]].

## Data Models

The desk keeps no table of its own: #[[file:apps/desk/src/main.ts]] opens no database and no queue. Its only stored state is the `colleague` cookie on the browser (Signing in to the support desk design). The settings it reads are `PORT`, `DESK_CODE`, `ORDERS_URL`, `CATALOGUE_URL` and `ACCOUNTS_URL`; their names stand in #[[file:compose.yaml#L8-L19]].

The pages read the models of the services through HTTP:

| Record | Kept by | Read by the desk in |
| --- | --- | --- |
| `Order` (table `orders`, #[[file:db/001-tables.sql#L6]]) | Orders service | Looking up an order at the desk; Receiving a returned parcel at the desk |
| `Return` (table `returns`, #[[file:db/001-tables.sql#L7]]) | Orders service | Receiving a returned parcel at the desk |
| `Message` (table `messages`, #[[file:db/001-tables.sql#L16]]) | Accounts service | Reading messages sent to customers |
| `Product` and `Stock` (tables `products`, `stock`, #[[file:db/001-tables.sql#L2-L3]]) | Catalogue service | Stock in the hall |

## Error Handling

- **Refusal by another part of the shop:** shown as the page "That did not work" with the refusal's message, the link "To the first page" and the refusal's HTTP status (AC-HELP-001.5), from #[[file:apps/desk/src/routes.ts#L28-L31]].
- **No answer within 10 seconds or a failed request:** `neighbour` turns it into a 503 refusal with the sentence "A part of the shop (<part>) does not answer at the moment. Please try again in a minute.", naming orders, catalogue or accounts; the desk shows it on the same error page (AC-HELP-001.6), from #[[file:packages/common/src/neighbour.ts#L8-L18]].
- **Unexpected failure inside the desk:** logged with `console.error` and answered with status 500 and "Something went wrong on our side. Please try again." (AC-HELP-001.9), from #[[file:packages/common/src/router.ts#L34-L37]].
- **Unknown address:** status 404 and "There is nothing here." as JSON from the router, not the HTML shell (AC-HELP-001.8), #[[file:packages/common/src/router.ts#L40]].
- **Values from the shop:** every value goes through the escaping of #[[file:packages/pages/src/html.ts#L6-L15]] before it stands in the page (AC-HELP-001.7).
- **Not signed in:** each page under the gate shows the sign-in page with status 401; this behaviour is stated on the page of Signing in to the support desk, from #[[file:apps/desk/src/routes.ts#L22-L24]].

## Testing Strategy

- #[[file:test/pages.test.ts#L23-L24]] proves that the HTML helper escapes values and keeps its own HTML (AC-HELP-001.7).
- #[[file:test/pages.test.ts#L45-L50]] proves that the desk answers status 401 without sign-in and shows the wrong-code message after a failed sign-in (through the sign-in design), and that a signed-in colleague reaches the find page and the order page.
- #[[file:test/pages.test.ts#L75-L79]] proves the desk order page and the list pages of a customer through the desk.
- No automatic test covers the page "That did not work" for a refusal, the 10-second timeout, the 404 or 500 answers, the message banner or the menu. These were read from the code only and have to be checked by hand or given a test.

## Decisions and Known Gaps

- The desk shows the stored status words (`checking`, `announced` and so on) while the shop shows sentences. The difference is recorded as a flag on the pages Looking up an order at the desk and Receiving a returned parcel at the desk.
- The unknown-address answer is JSON from the router, not the desk shell. A colleague who mistypes an address sees the JSON message "There is nothing here.", not an HTML page.
- The desk logs unexpected errors with `console.error`; it keeps no other record of which colleague used which page.
- The menu link Stock and the stock page #[[file:apps/desk/src/pages/stock.ts]] belong to Stock in the hall; they are reached through the same frame and colleague gate.