---
inclusion: manual
kind: system-design
scope: service
---

# Accounts

## Responsibility

Accounts says who a customer is: it makes accounts, signs customers in and out, keeps the last delivery address, resets a forgotten password and deletes an account. It is also where every email of the shop is composed and kept #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12-L16]]. The rules stand on the feature pages: [Creating an account](/.nexgile/features/creating-an-account.md), [Signing in to a customer account](/.nexgile/features/signing-in-to-a-customer-account.md), [Managing a customer account](/.nexgile/features/managing-a-customer-account.md), [Resetting a forgotten password](/.nexgile/features/resetting-a-forgotten-password.md), [Deleting an account](/.nexgile/features/deleting-an-account.md), [Emails about orders](/.nexgile/features/emails-about-orders.md) and [Telling growers about plant sales](/.nexgile/features/telling-growers-about-plant-sales.md).

It does not decide whether an order blocks deletion: it asks Orders and takes its answer #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L14-L18]]. It does not deliver emails: the remark says the mail server of the company takes them from the outbox #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12]], and each one is written into one table record #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L21]]. It does not check who at the desk may read a customer's messages: the desk sends the name of its signed-in colleague, and Accounts only checks that the header `x-colleague` is present #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L58-L61]].

## Interfaces

| What | Who uses it | Where |
| --- | --- | --- |
| `POST /accounts` — makes the account and opens a session; answers token and the account | Shop, register page | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L31]] |
| `POST /sessions` — signs in; answers token and the account | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L32-L35]] |
| `GET /me` — the account of the session token in `x-session` | Shop, on every page | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L36]] |
| `DELETE /sessions` — signs out: removes that one session | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L37-L40]] |
| `PUT /me/address` — stores the last delivery address; answers the account | Shop, checkout | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L41-L44]] |
| `POST /me/delete` — deletes the account after checking the password | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L45-L48]] |
| `POST /password/forgotten` — asks for a reset link; answers `{sent: true}` in both cases | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L49-L52]] |
| `POST /password/new` — sets a new password from the token | Shop | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L53-L57]] |
| `GET /messages?to=` — the messages to an address, newest first; 404 without `x-colleague` | Desk | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L58-L61]] |
| `GET /healthz` — answers `{service: "accounts", ok: true}` | Compose, operator | #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]] |
| Event `order.placed`, `order.cancelled`, `order.refused`, `order.shipped` (from Orders) and `return.refunded` (from Payments) — one email each to the address in the event | Queue | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/on-events.ts#L6-L11]] |
| Event `order.paid` (from Orders) — a POST to each grower that grows a product in the order | Queue | #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L38-L44]] |

Requests with a session carry the token in `x-session`; a missing or ended session is answered 404 `not_found` (`session`) #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L24-L28]], and the Shop then treats the person as a visitor who is not signed in #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L30]]. Refusals are `{code, message}` with their status (`wrong_input` 400, `wrong_sign_in` 401, `wrong_password` 401, `blocked` 429, `known_email` 409, `open_orders` 409, `link_ended` 409, `not_found` 404, `no_answer` 503); anything else is 500 `broken` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L38]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L21]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L33]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L13-L16]].

Concluded: Accounts consumes events and sends none on the queue; the only producers wired in `main.ts` are listeners #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L11-L16]].

## Data it owns

| Table | What it holds | How long it stays |
| --- | --- | --- |
| `accounts` | id, email, name, password hash, last address, `madeAt`, wrong-password count, `blockedUntil` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L10-L21]] | until `POST /me/delete` removes it #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L20]] |
| `emails` | one record per normalised address (id is the address, trimmed and lower-cased), pointing at the account #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L23-L27]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L34-L35]] | with the account; the address is free again afterwards #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L21]] |
| `sessions` | token, account, end time 21 days after opening #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L6-L19]] | removed on sign-out #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L38]], on a password reset #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L26-L28]] and at deletion #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L19]]; an ended session is refused but not removed #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L21-L24]] |
| `reset_links` | token, account, end time one hour #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L11-L18]] | taken out when presented #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L32]]; nothing removes the others |
| `messages` | one record per email: id, `to`, `at` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L6-L10]] and its subject and text #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L4-L7]] | nothing in this repository deletes them; indexed by values #[[file:quillfern-dev18-jdkql/quillfern-shop//db/002-indexes.sql#L3]] |
| `growers` | nursery, its address, the product ids it grows #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L7-L13]] | read here; written only by the seed #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L53]] |

The password is stored only as a hash #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/passwords.ts#L5-L8]], and answers to pages carry only id, email, name and address #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L41-L42]]. The Shop keeps its session cookie for the same 21 days #[[file:quillfern-dev18-jdkql/quillfern-shop//apps/shop-web/src/visitor.ts#L25]].

## Depends on

- **PostgreSQL**: every table above, through `connected()` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L11-L16]]. While it is away, requests fail with 500 `broken` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L38]]; a queue listener that fails waits and tries the same message again with a growing wait #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L29-L39]]. `change` holds the row while it writes #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L16-L22]].
- **Queue**: it listens to the six topics above and sends none #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L14-L15]]. A message is taken from the list only after the work succeeded, so every listener must stand being done twice #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/valkey-queue.ts#L7-L10]]: after a failure, a paid order can be sent to a grower again.
- **Orders**: asked only when an account is deleted, page by page, with the customer id #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L14-L18]]. If Orders does not answer within ten seconds, the deletion is refused with 503 `no_answer` #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L8-L18]]; a refusal from Orders is passed on unchanged #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/neighbour.ts#L19-L20]]. The statuses counted as open (`submitted`, `checking`, `confirmed`, `refused`, `paid`) are copied into this service #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8]].
- **Growers' own addresses** (outside system): the POST of `order.paid`, with product id and quantity only, no customer data #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L28]]. Each try waits up to ten seconds; after three tries, five seconds apart #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L15]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L29-L33]], the desk gets an email about it in `messages` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L34]]. While a grower is slow, the listener works through growers of that order one after another and later `order.paid` messages wait #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L39-L44]].

## Settings

| Name | What it changes | Without it |
| --- | --- | --- |
| `DATABASE_URL` | the PostgreSQL of the service | it does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L2-L6]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L15-L18]] |
| `QUEUE_URL` | the Valkey queue it listens on | it does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L17]] |
| `PORT` | the port it listens on | it does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L20-L24]] |
| `ORDERS_URL` | the Orders service it asks before deleting | it does not start #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/main.ts#L16]] |
| `SHOP_ADDRESS` | the start of the link in the reset email #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/texts.ts#L19]] | read when that email is written; the forgotten-password request fails with 500 `broken` (Concluded from `setting()` throwing and the router's catch #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/settings.ts#L2-L6]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/router.ts#L34-L38]]) |

## Running it

The part is one Bun program, `services/accounts/src/main.ts`, run as the compose service `accounts` #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L49]]; compose waits for the seed to finish and the queue to be healthy before it starts #[[file:quillfern-dev18-jdkql/quillfern-shop//compose.yaml#L24-L26]]. `docker compose up` starts the whole shop #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L21]]. It shows that it works when `GET /healthz` answers #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/service.ts#L22]]; there is no other check in its container.

`bun test` runs without the database and the queue #[[file:quillfern-dev18-jdkql/quillfern-shop//README.md#L22]], #[[file:quillfern-dev18-jdkql/quillfern-shop//package.json#L8]]. The tests mount the real account routes on tables and a queue in memory #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shop-in-memory.ts#L68]], #[[file:quillfern-dev18-jdkql/quillfern-shop//test/shop-in-memory.ts#L75]]: one test each for one account per address, the block after five wrong passwords, the reset link (once, one hour, signs out every device), the answer that hides whether an address exists, and deletion that frees the address #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L15-L62]]; and for growers, only their own products and the email to the desk after three failed tries #[[file:quillfern-dev18-jdkql/quillfern-shop//test/growers.test.ts#L23-L37]]. The grower listener is tested with its own setup, not through the shop in memory #[[file:quillfern-dev18-jdkql/quillfern-shop//test/growers.test.ts#L5-L20]].

## Do not clean this up

- In `resetPassword` the password is checked, and hashed, before the link is taken out of the table #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L31-L32]]: do not clean this up, because a password that is too short must not use up the one-time link.
- The link is removed before its end time is tested #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L32-L33]]: do not clean this up, because removing it is what makes it work only once, also when it has already ended #[[file:quillfern-dev18-jdkql/quillfern-shop//test/accounts.test.ts#L41-L45]].
- In `signIn` the block is tested before the password #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L15]], and the fifth wrong password sets the counter back to 0 while it sets the block #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L20-L23]]: do not clean this up, because the right password is refused while the block runs, and the next wrong password after the block must count from 1 again and not block at once.
- The messages are read with `toReversed()` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L21]]: do not clean this up, because `all` returns the oldest first #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/table.ts#L9]] and the desk shows the newest first.

## Decisions

- One account for each email address, keyed by the lower-cased address, with `add` deciding between two who register at once #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/account.ts#L23-L27]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/register.ts#L21]], #[[file:quillfern-dev18-jdkql/quillfern-shop//packages/common/src/postgres-table.ts#L15]]: the handbook says there is one account for each address (Handbook, 16. Accounts).
- An unknown address and a wrong password get the same refusal, and a forgotten password is always answered with `{sent: true}` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L9-L10]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L20-L23]]: SHP-32 says the page must not say whether the address is known.
- Five wrong passwords in a row block sign-in for ten minutes #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sign-in.ts#L6-L7]]: the rule is SHP-33; a reason for the numbers is not given.
- A session lasts 21 days #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/sessions.ts#L6]]: raised from 14 on 2026-03-05 in commit `7fae0e5` ("People stay signed in for three weeks, not two"); no other reason is given.
- A reset link works once, for one hour, and ends every session #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/reset-password.ts#L29-L35]]: SHP-32 and the handbook (16. Accounts).
- Deletion is refused while an order is open, and the orders themselves stay in Orders #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/delete-account.ts#L8-L18]]: the comment on SHP-34 says the orders have to stay for the tax office.
- Every email is kept in the `messages` table through the outbox, which the desk reads through `GET /messages` #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L18-L21]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L58-L61]]: the remark at #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/outbox.ts#L12]] says the company's mail server takes them from there; the desk page [Reading messages sent to customers](/.nexgile/features/reading-messages-sent-to-customers.md) uses the route.
- Growers hear only about their own plants and nothing about the customer; three failed tries leave an email to the desk #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L15-L16]], #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/messages/growers.ts#L37-L42]]: SHP-37 asks for the sales figures and "nothing about the customer"; a reason for three tries is not given.
- `GET /messages` answers 404 when `x-colleague` is missing rather than 401 or 403 #[[file:quillfern-dev18-jdkql/quillfern-shop//services/accounts/src/routes.ts#L59]]: reason not known.

## Not known

- Which program takes the messages out of `messages` and sends them: it is not in this repository, so how and when emails leave the table is not visible. Operations, who run the mail server, may know.
- Whether anything ever deletes old messages, ended sessions and expired reset links: no code here does; whether a job outside does is not known. Operations may know.
- How growers are added or changed: only the seed writes the `growers` table, with no route in this service #[[file:quillfern-dev18-jdkql/quillfern-shop//tools/seed.ts#L53]]. Operations or the team who built SHP-37 may know.
- Why a grower is tried three times, ten seconds each, five seconds apart: nothing says. The team of SHP-37 may know.
- Why sign-in sessions were raised to 21 days beyond the commit's words, and why the messages route hides itself with 404: nothing says. The product owner may know.