---
inclusion: manual
kind: system-design
scope: feature
feature: reading-messages-sent-to-customers
---

# Reading messages sent to customers design

This document designs the feature Reading messages sent to customers. It covers the page **Messages** of the desk and the route of the Accounts service that answers it.

## Overview

The page **Messages** #[[file:apps/desk/src/pages/messages.ts#L6-L13]] reads one email address from the query parameter `to` and trims it. Without an address it prints the form alone. With an address it asks the Accounts service for the messages written to that address, with the colleague header #[[file:apps/desk/src/pages/messages.ts#L8]], and prints the form, either the sentence that nothing was written or each message as heading, time and text (lines 10 to 12). The Accounts service checks the colleague header #[[file:services/accounts/src/routes.ts#L58-L61]] and reads the outbox #[[file:services/accounts/src/messages/outbox.ts#L18-L22]]. The design meets REQ-HELP-MSG-001 (criteria 1 to 15) and the rules REQ-HELP-MSG-002 and REQ-HELP-MSG-003.

## Architecture

```mermaid
flowchart LR
  Browser[Desk browser] -->|GET /messages| Messages[messages.ts]
  Messages -->|GET /messages| Accounts[Accounts: GET /messages]
  Accounts --> Outbox[outbox.to]
  Outbox --> MessagesTable[(messages table)]
  Events[Orders events] -->|outbox.send| MessagesTable
  Reset[Password reset] -->|outbox.send| MessagesTable
  Growers[Grower alerts] -->|outbox.send| MessagesTable
```

Messages is #[[file:apps/desk/src/pages/messages.ts]], reached through `GET /messages` #[[file:apps/desk/src/routes.ts#L39]]; Accounts is the route #[[file:services/accounts/src/routes.ts#L58-L61]]; Outbox is `outboxIn` #[[file:services/accounts/src/messages/outbox.ts#L18-L22]]; MessagesTable is the table `messages` #[[file:db/001-tables.sql#L16]]; Events is the listeners that write about orders #[[file:services/accounts/src/messages/on-events.ts#L6-L12]]; Reset is the password reset link #[[file:services/accounts/src/reset-password.ts#L21-L27]]; Growers is the alert to the desk when a nursery cannot be reached #[[file:services/accounts/src/messages/growers.ts#L34]].

## Components and Interfaces

- **Page Messages** #[[file:apps/desk/src/pages/messages.ts#L6-L13]]. It trims `to` (line 7). When `to` is not empty it calls `accounts.ask('GET', '/messages?to=<encoded>', undefined, asColleague)` (line 8); otherwise the list is empty and no call is made. The page shows the title "Messages", the form with the field **Email** and the button **Show** (lines 9 to 10), the sentence `We wrote nothing to <to>.` when an address was entered and the list is empty (line 11), and for every message its subject as a level-two heading, its time as the first 16 characters with `T` replaced by a space, and its text (line 12). All messages are printed on the one page; there is no paging.
- **Route of Accounts** `GET /messages` #[[file:services/accounts/src/routes.ts#L58-L61]]. It requires the header `x-colleague`; without it, it throws `notFound('page')`, status 404 and "We do not know this page." #[[file:packages/common/src/refused.ts#L8]] (line 59). It then returns `outbox.to(url.searchParams.get('to') ?? '')` (line 60). The desk sends the header because every page under its colleague gate passes `asColleague: { 'x-colleague': colleague }` #[[file:apps/desk/src/routes.ts#L27]].
- **Outbox** `outboxIn(messages, clock)` #[[file:services/accounts/src/messages/outbox.ts#L18-L22]]. `send(to, text)` stores one record with a new id, the address as given, the current time in ISO form, the subject and the text (line 20). `to(email)` reads the records whose `to` equals `email.trim().toLowerCase()` and reverses the list (line 21). The table returns records oldest first #[[file:packages/common/src/table.ts#L8]] #[[file:packages/common/src/postgres-table.ts#L11]], so the reversed list is newest first.
- **Message record** #[[file:services/accounts/src/messages/outbox.ts#L6-L10]]: `id`, `to`, `at`, `subject`, `text`.
- **Who writes messages.** `writeToCustomers` writes about `order.placed`, `order.cancelled`, `order.refused`, `order.shipped` and `return.refunded` #[[file:services/accounts/src/messages/on-events.ts#L6-L12]]. `askForReset` writes the message with the new password link #[[file:services/accounts/src/reset-password.ts#L21-L27]]. `tell` writes the alert to the desk address when a nursery did not answer three times #[[file:services/accounts/src/messages/growers.ts#L27-L35]]. All use the one outbox built in #[[file:services/accounts/src/main.ts#L12-L15]]. The contents and rules of these messages belong to Emails about orders, Resetting a forgotten password and Telling growers about plant sales.
- **Desk shell** #[[file:apps/desk/src/routes.ts#L20-L31]] and #[[file:packages/pages/src/layout.ts#L28-L35]] shows the page, the menu, the message and escapes values #[[file:packages/pages/src/html.ts#L6-L15]]; the desk gate and error page stand in Customer service desk design.

## Data Models

| Record | Fields | Table |
| --- | --- | --- |
| `Message` #[[file:services/accounts/src/messages/outbox.ts#L6-L10]] | `id: string` (new id); `to: string` (recipient address); `at: string` (ISO time in UTC); `subject: string`; `text: string` | `messages` #[[file:db/001-tables.sql#L16]], indexed on its JSON values #[[file:db/002-indexes.sql#L3]] |

The page reads messages only; it writes none.

### What else changes this data

The code graph was asked for the callers of the table `messages`; it names only the index variable in #[[file:db/002-indexes.sql#L3]], not the readers or writers, because the code reaches the table by its name through `table('messages')`. Read from the code, the only writer is `outbox.send` through `messages.put` #[[file:services/accounts/src/messages/outbox.ts#L20]], called by the three writers named above. No code changes or removes a message; a message stays in the outbox for good. Sending a message stores the `to` value as given, and the senders pass the email address of the customer account, the desk address `desk@quillfern.test` for grower alerts #[[file:services/accounts/src/messages/growers.ts#L16]], or `account.email`, which Accounts keeps trimmed and in small letters #[[file:services/accounts/src/account.ts#L34]]. That is why `outbox.to` lowers the address searched.

## Error Handling

- **Empty field:** a missing, empty or blank `to` gives the form alone with no list and no "We wrote nothing" sentence; the desk does not ask Accounts #[[file:apps/desk/src/pages/messages.ts#L7-L8]] #[[file:apps/desk/src/pages/messages.ts#L11]] (AC-HELP-MSG-001.12).
- **No message:** an address with no message prints `We wrote nothing to <address>.` with the address as entered #[[file:apps/desk/src/pages/messages.ts#L11]] (AC-HELP-MSG-001.10).
- **Spaces and capitals:** the desk trims the address and Accounts trims and lower-cases it before matching #[[file:apps/desk/src/pages/messages.ts#L7]] #[[file:services/accounts/src/messages/outbox.ts#L21]] (AC-HELP-MSG-001.11). A part of an address matches nothing because the filter compares the whole `to` field #[[file:packages/common/src/table.ts#L25]] (REQ-HELP-MSG-003).
- **Accounts service away or slower than 10 seconds:** `neighbour` turns it into a 503 refusal with the sentence naming accounts; the desk shows the page "That did not work" #[[file:packages/common/src/neighbour.ts#L8-L18]] #[[file:apps/desk/src/routes.ts#L30]] (AC-HELP-MSG-001.14).
- **Request without a colleague header:** the Accounts route throws `notFound('page')`, status 404 with "We do not know this page." #[[file:services/accounts/src/routes.ts#L58-L59]] #[[file:packages/common/src/refused.ts#L8]] (AC-HELP-MSG-001.15).
- **Values in the page:** every subject and text is escaped by the desk's HTML helper #[[file:packages/pages/src/html.ts#L6-L15]]; the message page prints them as text.

## Testing Strategy

- #[[file:test/returns.test.ts#L55]] proves that a refund message is stored in the outbox with its text; through the listener of `return.refunded`, not the messages page.
- #[[file:test/accounts.test.ts#L50-L51]] proves that an address with no message has an empty list from the outbox.
- No automatic test covers the page **Messages** itself: the field, the prefilled address from `to`, the sentence "We wrote nothing", the order newest first, the time shown, the empty field, the timeout or the 404 without a colleague header. These were read from the code only and have to be checked by hand or given a test.

## Decisions and Known Gaps

- The page shows every message of the one outbox of the shop for the address, whatever part wrote it (REQ-HELP-MSG-002). It shows no sender, no recipient within each message and no id.
- There is no paging and no search other than the whole email address (AC-HELP-MSG-001.13, REQ-HELP-MSG-003).
- Messages are never changed or deleted by any code; the page has no button to do so.
- The one outbox is also the address the mail server takes the shop's emails from #[[file:services/accounts/src/messages/outbox.ts#L12]]; the page reads the same records that are sent.