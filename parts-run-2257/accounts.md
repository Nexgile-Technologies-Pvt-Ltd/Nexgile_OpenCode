# Accounts

## Responsibility

Accounts is the shop's record of customers: it makes and deletes accounts, signs customers in and out, resets forgotten passwords, writes every email of the shop as a row in `messages`, and tells each nursery what a paid order took of its plants #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L1-L16]]. It leaves orders and their states to [Orders](/.nexgile/steering/design-orders-part-2.md), card charges and refunds to [Payments](/.nexgile/steering/design-payments-part-2.md), and stock and waiting lists to [Catalogue](/.nexgile/steering/design-catalogue-part-2.md). Desk staff sign-in is not here; the [Desk](/.nexgile/steering/design-desk-part-2.md) checks its own cookie against `DESK_CODE` #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/colleague.ts#L10-L27]].

Feature pages: [Creating an account](/.nexgile/features/creating-an-account.md), [Signing in to a customer account](/.nexgile/features/signing-in-to-a-customer-account.md), [Resetting a forgotten password](/.nexgile/features/resetting-a-forgotten-password.md), [Deleting an account](/.nexgile/features/deleting-an-account.md), [Emails about orders](/.nexgile/features/emails-about-orders.md) and [Telling growers about plant sales](/.nexgile/features/telling-growers-about-plant-sales.md).

## Interfaces

### Routes

Shop calls these from its account pages #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/pages/account.ts#L18-L60]] and its visitor lookup #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L29-L31]]; the Desk from its messages page #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/pages/messages.ts#L4-L8]].

| What | Who uses it | Where |
| --- | --- | --- |
| `POST /accounts` – make an account; 400 `wrong_input` (bad address, empty name, password under 10 characters), 409 `known_email`; answers a new session token and the shown account | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L31]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L14-L24]] |
| `POST /sessions` – sign in; 401 `wrong_sign_in`, 429 `blocked`; answers a new session token and the shown account | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L32-L35]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L12-L25]] |
| `GET /me` – the signed-in customer; 404 `not_found` for `session` when `x-session` is missing, unknown or expired | Shop, every page | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L36]] |
| `DELETE /sessions` – sign out; removes the row of the token in `x-session`, always answers `{signedOut:true}` | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L37-L40]] |
| `PUT /me/address` – replace the saved home address as sent, no check of its fields; 404 `not_found` for `session` | Shop checkout | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L41-L44]] |
| `POST /me/delete` – delete the account with its password; 401 `wrong_password`, 409 `open_orders`, 503 `no_answer` when Orders is away; answers `{deleted:true}` | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L45-L48]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L11-L22]] |
| `POST /password/forgotten` – sends a reset link only when the address has an account, always answers `{sent:true}` | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L20-L27]] |
| `POST /password/new` – set a new password by token; 400 `wrong_input` under 10 characters, 409 `link_ended`; answers `{changed:true}` | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L29-L36]] |
| `GET /messages?to=` – every email written to one address, newest first; 404 `not_found` for `page` when `x-colleague` is absent | Desk | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L58-L61]] |

Only id, email, name and address of an account ever leave the service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L41-L42]]. Refusals leave as `{code, message}` with their status; any other error becomes 500 `broken` with "Something went wrong on our side. Please try again." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L31-L38]].

### Queue messages it consumes

Email texts are in one file #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L9-L23]]; who listens is fixed in the shared list #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/events.ts#L32-L48]]. Accounts sends nothing on the queue.

| Message | Sent by | What it leads to here | Where |
| --- | --- | --- | --- |
| `order.placed` | Orders | one `messages` row: the order confirmation | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L7]] |
| `order.cancelled` | Orders | one `messages` row: the cancellation with its reason | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L8]] |
| `order.refused` | Orders | one `messages` row: the refused card and how to pay again | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L9]] |
| `order.shipped` | Orders | one `messages` row: the parcel is on its way | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L10]] |
| `return.refunded` | Payments | one `messages` row: the money sent back to the card | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L11]] |
| `product.back` | Catalogue | one `messages` row: the product is back, with a link built from `SHOP_ADDRESS` | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L12]] |
| `order.paid` (listener `growers`) | Orders | for each nursery in `growers` with one of the paid lines: `POST` to its address with `{what:'paid', order, lines:[{productId, quantity}]}`; after three failed tries, one `messages` row to the desk address; no queue message goes out | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L27-L45]] |

## Data it owns

Six tables of the shared PostgreSQL database, each a JSON document under an `id` #[[file:quillfern-dev18-jdkql/quillfern-shop//db/001-tables.sql#L13-L18]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L4-L24]].

| Table | One row holds | Written by | How long it stays |
| --- | --- | --- | --- |
| `accounts` | id, lower-cased email, name, password hash, last address or none, `madeAt`, `wrongTries`, `blockedUntil` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L10-L21]] | registration, address change, sign-in counters, password reset, deletion | until `POST /me/delete` removes it #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L19-L21]] |
| `emails` | id = lower-cased address, `accountId`: one account per address #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L23-L34]] | registration, insert-once #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L21]] | until the account is deleted |
| `sessions` | token id, `accountId`, `endsAt` 21 days after opening #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L5-L19]] | sign-in, registration | valid 21 days; row removed on sign-out, new password, deletion; expired rows never swept #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L27]] |
| `reset_links` | token id, `accountId`, `endsAt` 1 hour after asking #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L11-L18]] | `POST /password/forgotten` | removed by the first reset attempt, even when already expired #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L32-L33]] |
| `messages` | id, `to`, `at`, subject and text of one email #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L6-L10]] | every email path here | never removed here; read by the mail server from this table #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L22]] |
| `growers` | id, name, postal address, nursery HTTP address, product ids #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L7-L13]] | the seed tool #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L53]] | no route writes or removes a row |

Concluded: the email record is written before the account, so a failure between the two leaves the address taken with no account #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L21-L22]].

## Depends on

- **PostgreSQL.** All state above. While it is away a route answers 500 `broken` with "Something went wrong on our side. Please try again." #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L38]], and queue work throws, so the message stays in the `:doing` list and is tried again after a wait starting at 1 second and doubling up to 60 seconds #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L38]].
- **Queue (Valkey).** Only listened to: one list per topic and listener, a 5-second wait; a message leaves `:doing` only after its work returned, and unfinished ones are retried first at start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L5-L10]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L19-L27]]. While the queue is away, no email comes from events and no nursery is told; senders keep messages in Valkey until Accounts reads them. Concluded: each work must stand being done twice; a repeated `order.paid` tells a nursery that already answered again, and a repeated event writes a second email row, because every `send` makes a new id #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L20]].
- **Orders.** Asked only while deleting an account, to read the customer's orders page by page #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L14-L18]]. While Orders is slow beyond 10 seconds or away, the caller gets 503 `no_answer` ("A part of the shop (orders) does not answer at the moment. Please try again in a minute.") and the account and sessions stay; a refusal from Orders is passed on with its code, message and status #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L21]]. Concluded: nothing blocks an order placed between the last page read and the removal.
- **Growers (outside system).** Each HTTP address comes from the nursery's row. A call times out after 10 seconds; Accounts waits 5 seconds between tries and tries three times #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L15]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L15-L32]]. A slow or absent nursery holds up the next, because nurseries are walked one after another; after the third failure one `messages` row goes to the desk address asking to call the nursery, and the queue message is acknowledged #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L16]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L34-L42]]. If writing that email fails the whole `order.paid` work throws and runs again.
- **Mail server (outside system).** It reads the `messages` table; Accounts never calls it and holds no delivery state #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L22]]. While it is away, messages stay in the table.
- **Common** ([Common](/.nexgile/steering/design-common-piece.md)): the `Table` contract — insert-once `add`, row-locked `change`, take-once `remove` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L8-L16]] — the PostgreSQL adapter, the queue, tokens for sessions and links, and the router.

## Settings

A missing setting stops the start with "`NAME` is not set" #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L1-L6]].

| Name | What it changes | When nobody sets it | Read at |
| --- | --- | --- | --- |
| `DATABASE_URL`, `QUEUE_URL` | the PostgreSQL the six tables live in; the Valkey queue it listens on | service does not start | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L15-L18]] |
| `PORT` | TCP port of the HTTP server; compose gives 3000 | service does not start | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L25]] |
| `ORDERS_URL` | base address of Orders for the deletion check | service does not start | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L16]] |
| `SHOP_ADDRESS` | base URL in the reset-password email and the back-in-stock email | no default; read when such a message is built, so it fails that call with 500 (the reset link row is already stored) | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L19-L21]] |

Fixed numbers in code, not settings: password at least 10 characters #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L3]], session 21 days #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L6]], reset link 1 hour #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L11]], 5 wrong passwords then 10 minutes blocked #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L6-L7]].

## Running it

Compose service `accounts` #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L49]] runs `bun services/accounts/src/main.ts` after the seed job and a healthy queue #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L24-L26]]. On start it opens database and queue, starts listeners and routes, logs `accounts listens on <port>`, and answers `GET /healthz` with `{service:'accounts', ok:true}` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L11-L16]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L25]]. Tables come from `db/001-tables.sql`; the seed fills two made-up customers through `register` and one nursery #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L53-L58]].

`bun test` runs the tests without database or queue #[[file:quillfern-dev18-jdkql/quillfern-shop//package.json#L7-L8]], wiring the real routes and rules to in-memory tables, queue and clock #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shop-in-memory.ts#L69-L76]]: account rules in `test/accounts.test.ts`, nursery retries in `test/growers.test.ts`. What shows it works: `/healthz` answers, a new account can sign in and read `GET /me`, and a placed order puts a row in `messages`.

## Do not clean this up

- Sign-in answers the same words for an unknown address and a wrong password #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L9-L10]]. Do not split them, because the remark in the code says the same words are deliberate.
- The nursery payload carries only product ids and quantities, never the order's email or name #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L28]]. Do not add customer data, because ticket SHP-37 says "Nothing about the customer".
- In password reset the new password is checked and hashed before the link is removed #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L30-L33]]. Do not clean this up, because a password that is too short would otherwise use up the single-use link. No remark or commit gives a reason for the order.
- `outbox.to` reverses the table result #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L21]]. Do not clean this up, because `all` returns the oldest first #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L11]] and the desk page shows what it gets as the newest first #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/desk/src/pages/messages.ts#L4]].
- The wrong-password counter is changed inside `accounts.change`, which locks the row #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L20-L23]] #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]]. Do not replace it with read-then-write, because two wrong attempts at the same moment would lose one count; the table contract says "Changes one record while nobody else can" #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L13-L14]].

## Decisions

- After five wrong passwords in a row an account is blocked for 10 minutes (ticket SHP-33); the tries were 10 at first, changed to 5 on 2026-01-28 (commit "Five wrong passwords close an account for 10 minutes (SHP-33)").
- A session lasts 21 days on the device #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L5-L6]], changed from 14 to 21 days on 2026-03-05 in the commit "People stay signed in for three weeks, not two"; no further reason is given.
- A reset link works once for one hour and the answer says nothing about whether the address has an account (ticket SHP-32). That a new password signs out every device #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L29]] has no reason stated ("reason not known").
- An account is deleted only with its password and not while an order is open (ticket SHP-34); the orders stay in Orders because "The orders have to stay for the tax office" (comment on SHP-34, 2026-01-20) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L10]].
- Nurseries hear only about their own plants and nothing about the customer (ticket SHP-37); the three tries and the report to the desk came with "Nurseries hear what is sold (SHP-37)", the reason for three is not stated #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L15-L34]].
- Every email of the shop is a row in `messages` that the mail server takes from there #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L22]] #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L5-L13]]. Reason not known.

## Not known

- Why expired `sessions` and `reset_links` rows stay in their tables: nothing reads them as valid once past, and no cleanup exists #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L24]]. The team owning Accounts or the database operator can say whether this is intended.
- How the mail server takes messages from `messages` (how often, whether it deletes or marks them, what it retries) is not in this repository; the mail server's operators know.
- Whether `x-colleague` is meant to be checked beyond being present #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L58-L59]], and whether the deployment keeps this service off other networks: the Desk and deployment owners know.
- Why the desk fallback address for a nursery that was not told is a fixed value in the code #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L16]] rather than a setting, and what a nursery does when the same paid order reaches it twice: the team and the nursery owners know.

