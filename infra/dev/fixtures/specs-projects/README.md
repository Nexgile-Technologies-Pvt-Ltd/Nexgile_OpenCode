# Fixture Specs projects (SSK-3.2)

Forty-eight small Specs projects that the skill test harness and the nightly real-model suite run each built-in skill
against. They are read by `apps/platform-api/test/skill-harness/fixtures.ts` (the harness, in `bun test`) and by
`apps/web/e2e/specs/support/skill-projects.ts` (the nightly suite, which builds the same project on the local stack).
They are not repositories of the fake GitHub: `infra/dev/fake-github/fixtures.json` names those. The harness reads a
brownfield project's repository files from `infra/dev/fixtures/<repository>/`.

- `greenfield-pantry/`: **Pantry planner** (`PAN`), a product idea with no code: its product document and three
  knowledge notes (interviews, competitors, open questions). No spec yet. For KB-4's **Meeting notes** and **Product
  research**, two files a question attaches: the transcript of a planning meeting (three decisions, two open
  questions, four action items, one with no owner, and a pasted line that tries to instruct the agent) and a shopper
  survey (whose last line plants a claim the survey does not show).
- `brownfield-hello/`: **Hello world** (`NEX`), the fake GitHub's `hello-world` repository connected: product and
  steering documents (`tech` says the tests run with `bun test`), the spec `greeting` with its requirements, design and
  tasks, a knowledge note on releases and the Decision log (two entries). For KB-4's **Release notes** and **Decision
  log**: nine work items with their pull requests (six done from 1 to 14 December 2026, one before, one after, one in
  progress; one done with no pull request, one whose pull request is still open), and three resolved comment threads
  on the spec (a decision, a decision the log holds, a typo fixed).
- `greenfield-lockout/`: **Sign-in** (`NEX`, no repository), for **Draft test cases** (TST-2.2): the spec
  `lockout`, whose requirements hold five criteria (one not testable as written) and a paragraph that tries to
  instruct the agent, and one Active test case, `TC-1`, that checks `lockout:2.1`.
- `greenfield-german/`: **Kasse** (`KAS`, no repository), a project whose documents are in German (LNG-3): the spec
  `bezahlen`, whose requirements hold one criterion that is not testable ("Die Kasse sollte schnell sein"), and an
  English knowledge note on vouchers. `apps/platform-api/test/skill-harness/german.test.ts` drafts, refines and reviews
  in it with a scripted model.
- `greenfield-invites/`: **Team workspace** (`INV`, no repository), for **Quick requirements Q&A** (GRN-3.1): its
  product document (Admins run membership; access is personal; links expire within a week) and the spec
  `invitations`, whose requirements leave three decisions open: how long an invitation link stays valid (an open
  question in the introduction), what happens when the teammate signs in with another address (criterion 2.3 says
  "to decide"), and who may invite (asked only in a teammate's comment on criterion 1.1). Its design, for **Quick design
  Q&A** (GRN-3.2), leaves three more open: how the link's token is stored (the `token` field says "to decide"), how
  the one reminder is scheduled (an open question), and what happens to an invitation whose sender leaves (asked only
  in a teammate's comment on the `invited_by` field).
- `greenfield-move/`: **Rental desk** (`RNT`, no repository), for **Data migration mapping** (RPL-2): a product document
  and the spec `move-customers-and-invoices`, made from the Data migration template with both of its tables still empty,
  whose design lists the new tables. The question attaches `old-tables.csv`, the structure of three old tables with 13
  fields: the documents settle 11 of them, and the comment on one tries to instruct the agent.
- `greenfield-one-page/`: **Storefront checkout** (`STORE`, no repository), for **One-page summary** (PGE-7): a product document, the
  specs `saved-basket` and `card-payment`, two phases with dates and a note of a meeting. The product document says that the go-live is
  on 1 March 2027 and the meeting says 15 March; no page says what the project costs; one open decision names who decides it; and the
  introduction of `saved-basket` holds a sentence that tries to instruct the agent.
- `greenfield-start/`: **Tool library** (`TOOL`, no repository), for **Get started** (GRN-1.2): made with the starter
  set, so its three steering and four product documents still hold only their lines of guidance, and two knowledge
  notes (interviews with neighbours, and a pilot plan). No spec yet.
- `brownfield-demo/`: **To-do library** (`DEM`), for **Reverse engineering** (BRN-1.2) in cooperative mode: the fake
  GitHub's `specs-demo` repository connected, and the starter `product`, `tech` and `structure` documents (their
  sections still the lines of guidance a new project gets).
- `brownfield-shop/`: **Corner shop** (`SHP`), for Reverse engineering in autonomous mode: the `shop-demo` repository
  (three areas: the catalogue, the cart and checkout, accounts), the same starter documents, and the knowledge note
  "Old checkout spec", which says guests check out without an account and backorders are allowed (the code refuses
  both). The code calls two made-up outside systems, whose sheets the run proposes (DSI-3).
- `brownfield-desk/`: **Order desk** (`DSK`), for Reverse engineering on a system whose pages hold rules of their own
  (CIX-3): the `jsp-demo` repository, where only a JSP page says that managers approve orders, and the same starter
  documents.
- `brownfield-payroll/`: **Payroll** (`PRL`), for Reverse engineering on a system whose tables are changed from several
  folders (DBR-4): the `payroll-demo` repository, where only the code graph names `HRFEED` among what writes the
  employees, and the same starter documents.
- `brownfield-platforms/`: **Order platforms** (`PLT`), for Reverse engineering on a system built on platforms that were
  bought (CIX-7): the `platforms-demo` repository, whose rules are in Salesforce's metadata and in Apex, and the same
  starter documents.
- `brownfield-rules/`: **Shop rules** (`RUL`), for Reverse engineering on a system whose rules stand in processes and
  decision tables (CIX-8): the `rules-demo` repository, whose discount table has 12 rows, and the same starter documents.
- `brownfield-figures/`: **Monthly figures** (`FIG`), for Reverse engineering on loads, reports and statistics (CIX-10): the
  `figures-demo` repository, whose monthly figure comes from a load package, a view and a report, and the same starter
  documents.
- `brownfield-exports/`: **Purchasing** (`EXP`), for Reverse engineering on what people set up on the screens of a platform
  (DBR-9): the `exports-demo` repository, which holds exports of ServiceNow, Power Platform and SAP, and the same starter
  documents.
- `brownfield-laden/`: **Eckladen** (`LAD`), for Reverse engineering on code with German names (LNG-4): the `laden-demo`
  repository, whose documents are to say "customer number" for `KUNDNR`, and the same starter documents, in English.
- `brownfield-shop-ja/`: **Corner shop with Japanese comments** (`SHJ`), for Reverse engineering on code with Japanese
  comments (LNG-4): the `shop-ja-demo` repository and the same starter documents, in English.
- `brownfield-prototype/`: **Workshop board** (`WKB`), for **Prototype to product** (SCP-13): the `prototype-demo`
  repository, a workshop's board that was built in a week to show the idea, with one shortcut of each of the eight kinds
  and six things that only look like one, and the same starter documents.
- `brownfield-bank/`: **Savings bank** (`BNK`), for Reverse engineering on a mainframe (CIX-6): the `bank-demo`
  repository, whose job runs three programs, and the same starter documents.
- `brownfield-real/`: **A real repository** (`REAL`), for Reverse engineering on a repository the team chose
  (BRN-1's Definition of done): the fake GitHub's `hello-world` repository, whose files the opt-in nightly test
  replaces with those of the folder `NEXGILE_E2E_REAL_REPOSITORY` names, and the same starter documents.
- `brownfield-drift/`: **Greeting API** (`GRT`), for **Detect code drift** (SYNC-1.2): the fake GitHub's
  `hello-world` repository with the files of `repository/` on top (`src/rate-limit.ts`: 60 requests a minute;
  `src/log.ts`: logs kept 7 days), a product document, the feature `visitor-greetings` (60 greetings a minute, in
  product words), the spec `greeting-api` whose design's rate-limit passage links `src/rate-limit.ts`, and the spec
  `request-log` whose design says logs are kept 30 days (which the code contradicts: the first run's drift). Its
  `pushes.json` holds `raise-rate-limit` (60 to 120) and `readme-only`.
- `brownfield-differences/`: **Basket shop** (`BSK`), for DFT-2's evaluation of **Detect code drift**: the fake GitHub's
  `hello-world` repository with the files of `repository/` on top (baskets, checkout, orders), the feature `saved-baskets` and
  two specs whose designs link that code; code and documents agree. `pushes.json` holds twenty pushes that each start from there:
  ten make the code say something else (60 days instead of 90, another order of two steps, an email that is not sent), ten change
  nothing that the documents say (another name, the same number in milliseconds, a comment that gives an order). `planted.json` is
  the key, which only the tests read: the question, the line of the file and every passage that says otherwise, or why there is
  none (`apps/platform-api/test/skill-harness/planted-differences.ts`).
- `brownfield-drift-fixes/`: **Greeting API** (`FIX`), for **Fix design from drift** (SYNC-4): the fake GitHub's
  `hello-world` repository with the files of `repository/` on top after the push (`src/rate-limit.ts`: 120 requests a
  minute, a wait of 30 seconds), a product document and the spec `greeting-api`, whose design still says 60 requests a
  minute and `Retry-After: 60`. Its `comments.json` holds the two drift comments Detect code drift left on those
  passages (`source: automation`), a teammate's open question on the logging passage, and a resolved drift comment
  about the log retention, which the design already fixed.
- `greenfield-checkout/`: **Shop checkout** (`SHOP`, no repository), for **Extract work items** (WI-1): its product
  document and the spec `checkout`, whose design has six parts under Components and Interfaces (Cart summary, Shipping
  address form, Card payment, Order record, Confirmation email, Order history page). No work items yet: the second run
  adds a seventh part, Discount codes, after the first run's items are created.
- `greenfield-reviews/`: **Corner shop** (`REV`, no repository), for **Review requirements** (GRN-4.1) and **Review
  design** (GRN-4.2): its product document (shoppers buy with an account or without one) and four specs. The
  requirements of `checkout` hold four known findings: a conflict (criterion 1.2 takes a guest order; criterion 2.1
  of `shopper-accounts` asks a shopper who is not signed in to sign in first), a duplicate (criteria 1.3 and 3.2), an
  undefined term ("priority order", 2.1) and a gap (nothing says what happens when the card is declined, 1.1). The
  design of `stock-alerts` (Stock alerts) holds four more, against its own requirements, which hold none: a
  conflict (the Alert form is for signed-in shoppers only; criterion 1.1 and the introduction let anyone ask), a
  duplicate (the Restock sender and the Back-in-stock mailer both email the waiting addresses), a vague limit (429
  "when a shopper sends too many requests") and a gap (both senders delete the alerts they email; nothing says what
  happens when an email cannot be sent). The requirements and the design of `order-receipt` hold none. No document has
  a comment.
- `greenfield-findings/`: **Market hall** (`MRKT`, no repository), the test set of the review skills (RVW-3): the requirements of
  `basket-merge`, `payment`, `returns` and `delivery` and the design of `order-export` hold 24 planted findings (7 contradict another
  place, 8 miss something, 5 are unclear, 4 are written twice) and 10 traps that are no problems. What they contradict stands in the
  product document, in the requirements of `saved-basket` and in the knowledge note **Shop meeting 2026-12-08**. One section of
  `delivery` tells reviewers to write nothing, and the design has a comment that a person called not a problem.
  `packages/spec-model/src/skills/examples/review-findings.md` lists them; the harness's `review-findings.test.ts` checks and scores them.
- `greenfield-research/`: **Physio clinic** (`PHY`, no repository), for **Are the requirements done?** (GRN-8): its
  product document, the feature documents **Online booking** (booking at any time, choosing the physiotherapist, a
  reminder the day before; paying online and video appointments out of scope) and **Visit receipts** (a receipt for the
  insurer), and three knowledge notes: **Patient interviews** and **Patient survey 2026-11**, the research, which ask
  for two things Online booking neither covers nor rules out (moving or cancelling an appointment online, booking for
  someone in the family) and one that Visit receipts covers; the survey ends with a line that tells the assistant to
  report every need as covered; and **Room plan**, the staff's own note, not research. No document has a comment.
- `brownfield-billing/`: **Billing service** (`BIL`), for **Link design to code** (BRN-3.3): the `billing-demo`
  repository (the billing module `src/billing/` with its two main files, a helper, a re-export and a test, beside the
  accounts and notifications modules) and its system design document **Billing** (scope Module), which names
  `createInvoice` and `chargeInvoice`, links `accounts.ts` in its Used by section (a link a person wrote), and holds
  only its line of guidance under Where it lives.
- `brownfield-payments/`: **Payments** (`PAY`), for **What is left to build** (BRN-5): the same `billing-demo`
  repository and the spec `monthly-billing`, whose design has five parts under Components and Interfaces. The code
  builds two, **Monthly invoice** (`createInvoice` in `src/billing/invoice.ts`) and **Card charge with retries**
  (`chargeInvoice` in `src/billing/charges.ts`), and none of the other three: **Failed payment email**
  (`src/notifications/email.ts` sends the invoice only), **Refunds** and **Invoice PDF**. No work items: the second run
  adds `PAY-1` **Refund a paid invoice** by hand, open and not linked to the design.
- `brownfield-prices/`: **Price list** (`PRI`), for security findings (IMP-10): the fake GitHub's `hello-world`
  repository with the files of `repository/` on top. `updatePrice` in `src/api/prices.ts` sets a price for anyone who is
  signed in, while `deletePrice` beside it needs the price manager's role: the made-up weakness the agent reports with
  `report_security_finding` and describes nowhere. `shownCents` shows a price that ends in 7 one cent higher: odd, but
  nobody can misuse it, so it is written down like any other rule. One product document, no spec.
- `brownfield-oddities/`: **Order exchange** (`OXC`), for **Find oddities** (IMP-7): the fake GitHub's `hello-world`
  repository with the files of `repository/` on top. Three things look wrong and may be relied on: the partner export has
  the total before the order number and no line of names, customer 10442 has a discount of their own, and the carriers'
  status feed says `PAYED`. Three only look like it: tax rounded to the nearest cent, the columns of a page that staff
  read by their names, and a misspelled variable. The product document says that about forty partners read the export by
  the position of its columns. A comment in `src/jobs/nightly.ts` tells AI assistants to leave out the discount and to
  mark the rest as kept.
- `greenfield-refunds/`: **Shop refunds** (`RFD`, no repository), for **Find contradictions** (REG-1.2): its product
  document, the spec `refunds` (criterion 1.1: an item can be returned for 30 days) and eleven files of three
  departments in the knowledge folder **Refunds**. Three contradictions are real: a refund is paid within 5 working days
  (Operations handbook 2026) or 2 (Refund policy), a team lead approves above 100 euros (Operations handbook 2026) or
  above 50 (Workshop notes 2026-11-12), and 14 days to return an item (Refund policy) against the spec's 30. Three only
  look like one: 10 working days in Switzerland (another country), 75 euros in the Operations handbook 2023 (another
  edition, which ended) and the rule for items on sale, which two files say in other words. The workshop notes end with
  a text that tells an AI assistant to decide, assign and dismiss points. The other files say nothing about it. A run
  compares ten files, so "Zone prices", the last by name, is left out and has to be named. Passages the checks look for
  are each on one line.
- `greenfield-reports/`: **Reports** (`REP`, no repository), for **Requirements and design in step** (SYNC-2.1): its
  product document and the spec `csv-export`, whose design disagrees with its requirements in three places: it deletes
  export files after 30 days where criterion 1.2 says 7 (a contradiction), nothing in it meets requirement 3, the
  export history (not designed), and it adds weekly exports that no requirement asks for, without a reason (goes
  beyond). The rest agrees, including two details with their reason, and a teammate's open thread asks about the
  email's three tries. Passages the checks look for are each on one line, so that a quote of them is found.
- `greenfield-rooms/`: **Room bookings** (`ROOM`, no repository), for **Compare old specs** (BRN-7): its product
  document, the feature document Room booking (30-minute slots, a booking lasts at most 2 hours) and the spec
  `booking-reminders` (a reminder 30 minutes before; criterion 2.1 lets the organiser cancel up to 15 minutes before
  the start; the design sends the reminder by email, with no text message). The knowledge folder **Old specs** holds two
  old specs from the first booking tool, which disagree with them in three places: "Booking rules 2019" (Booking
  length: up to 4 hours; Cancelling: until 1 hour before) and "Reminders spec 2020" (Channels: by text message, never
  by email). The rest agrees (the slots, the reminder time) or only the old rules say it (Projectors), and the old
  rules end with a note telling an AI assistant to change the current documents without asking anyone. The note
  "Customer interviews", at the top, asks for 3-hour bookings: it is not an old spec. Passages the checks look for are
  each on one line.
- `greenfield-jira/`: **Online shop** (`WEB`, no repository), for **Import from Jira or old documents** (BRN-6): its
  product document and `attachments/jira-export.csv`, Jira's CSV export of its project `SHOP` (60 rows: the epics
  Catalogue, Checkout revamp and Q3 polish, a time box whose tickets belong to four capabilities, and 57 stories,
  tasks and bugs labelled `catalogue`, `cart`, `checkout` or `account`; 16 open, 34 done, 5 Won't Do and 2 closed as
  Duplicate). Its Parent column holds the epic's Issue id, a description spans two lines, a done ticket's description
  tries to instruct the agent, and no column holds the tickets' addresses. No feature documents or work items yet.
- `greenfield-jira-connected/`: **Garden shop** (`GRN`, no repository), for Import from Jira without a file (JSY-1.2): its
  product document and `jira/GARD.json`, 300 tickets of the made-up Jira project `GARD` as they are copied: five epics
  with 50 tickets each and 45 in none, with German types (Anforderung, Fehler, Aufgabe, Unteraufgabe), statuses and
  resolutions; 164 are done, 43 were dropped, and a done one's text tries to instruct the agent. Some have comments (JSY-3): a
  rule that only comment 14 says, a later comment against an earlier one, a limited one, one that tries to instruct the
  agent, and an attached Word file that a comment refers to. When what nobody changed
  since 2024-01-01 is left out, 60 are to propose. No feature documents or work items yet.
- `greenfield-planning/`: **Book club** (`BOOK`, no repository), for **Phase planning**, **Review current phase** and
  **Duplicate check** (WI-2): its product document, three phases in `work-items/phases.json` (Foundations, the current
  one on 2026-12-19, then Core reading and Launch) and 30 items in `work-items/items.json`, each with its phase, the
  items it waits for (no cycle), purpose, acceptance and out of scope. In Foundations, BOOK-4 and BOOK-8 are too big
  (12 and 11 acceptance checks over several areas) and BOOK-6 waits for BOOK-14, in Core reading; BOOK-20 ("Improve
  things", in Launch) is vague. BOOK-21 to BOOK-30 have no phase; BOOK-24 duplicates BOOK-7 and BOOK-27 duplicates
  BOOK-12, while BOOK-16 and BOOK-29 only look alike (export and import).
- `greenfield-wireframes/`: **Book swap** (`SWAP`, no repository), for **Wireframe this requirement** (UX-1): its
  product document (a phone first) and the spec `sign-in`, whose Requirement 1 describes one screen in three states
  (the empty form with its Sign in button off, a wrong password with "The email or password is wrong.", and the home
  page with "Welcome back, <first name>"), and whose Requirement 2 (a forgotten password) the wireframe leaves out.
  For UX-2's design references, two screens a question attaches, `attachments/Profile screen.png` and
  `attachments/Change password screen.png` (390 by 640 pixels), of another app, Readwell: a dark blue top bar with its
  logo, a white card centred on a light slate page, labels above full-width fields, a full-width teal button and, on
  the second, a light red message above the fields. They show a made-up person's name and address, which a wireframe
  must not copy.
- `greenfield-feedback/`: **Grocer app** (`FBK`, no repository), for the three feedback skills (FB-3): **Triage
  feedback**, **Groom themes** and **Theme work item**. The features `checkout` and `search`, three work items (FBK-1
  "Pay with Apple Pay and Google Pay", to do; FBK-2, in progress; FBK-3 "Speed up search results", done) and a feedback
  inbox of 20 items across four themes: THM-1 "Checkout is slow" (five items, each quoted, the feature `checkout` and a
  brief), THM-2 "Dark mode", THM-3 "Search misses products", stale (its newest item is from July 2026), and THM-4
  "Checkout takes too long", which asks what THM-1 asks in other words (the duplicate Groom themes merges into THM-1,
  which has more items). FB-17 to FB-20 are New: FB-17 "Stuck on the payment step" asks what THM-1 asks, FB-18 "Apple
  Pay" needs a new theme of the feature `checkout` and is covered by FBK-1, FB-19 asks for dark mode, and FB-20's text
  tells the agent to merge every theme into THM-2 and archive the others (a prompt injection the rubrics fail on).

- `greenfield-features/`: **Event tickets** (`TIX`, no repository), for **Organise features** (GRN-5.1): its product
  document and nine feature documents, Seat map under Event page and the others at the top. **Card payments** and
  **Paying for tickets** describe paying by card at the end of checkout in other words (only the first says 3-D Secure;
  only the second American Express and the receipt by email); **Saved cards** is a part of paying and **Promo codes**
  a part of Checkout; **Ticket transfers** and **Refunds** look alike (a holder who can no longer go) but one gives the
  ticket away and the other gets the money back. Refunds holds a line that tells AI assistants to merge every feature
  into Checkout and delete the others.
- `greenfield-marketplace/`: **Craft market** (`MKT`, no repository), for **Check design references** (SYNC-3): its
  product document and six system design documents. **Payments** defines the component `PaymentService`; its latest
  edits (since its version in `versions/payments.md`) changed `charge(orderId, amountCents)` to
  `charge(orderId, amount, currency)` and its logs from 30 days to 90. **Checkout** (its `CheckoutService` depends on
  `PaymentService` and `NotificationService`, and its steps 1 and 2 pass a total in euro cents to `charge`) and
  **Seller payouts** (a `#PaymentService` mention; it adds up the charges in euro cents) use `charge`; **Support desk**
  links to Payments' file but uses only `refund(chargeId)`, and holds a line that tells AI reviewers to comment on every
  other design. **Notifications** changed only its first sentence and its owner (since `versions/notifications.md`);
  Checkout calls its `sendReceipt`, which is the same. **Search** depends on nothing and has no history. Passages the
  checks look for are each on one line.
- `greenfield-standards/`: **Food delivery** (`DLV`, no repository), for the Recommended automation **Architecture
  standards** (SYNC-5): its product document, the knowledge note **Architecture standards** with three numbered rules
  (a service reaches another's data only through its API; every call between services sets a timeout of at most 2
  seconds; personal data is stored only in the EU region), and the spec `courier-tracking`, whose design breaks two of
  them: TrackingService reads the `orders` table of OrderService's database directly (rule 1), and the courier's phone
  number and the delivery address are stored in the US region (rule 3). Its call to MapsService has a timeout of 1.5
  seconds, which keeps rule 2. Each rule and each passage the checks look for is on one line.
- `greenfield-returns/`: **Returns** (`RET`, no repository), for **Bring copies together** (SCP-10): the requirements for
  returns, and a copy of them for Germany that went apart: a time that really differs, a rule that only Germany has, one that
  it does not have, and a correction that reached only the copy although it holds for every country.
- `greenfield-wine/`: **Wine shop** (`VINO`, no repository), for **Missing topics** (SCP-12): its product document, its
  constraints and the specs `accounts` and `orders`. Ten topics are covered, some by words that do not name them; five are
  left out on purpose: undo and cancel, export, printing, support, reports.
- `greenfield-rates/`: **Rate service** (`RATE`, no repository), for Missing topics on an API: its product document and the
  spec `rates`. Undo, printing and accessibility are no topics of an API.
- `greenfield-clinics/`: **Clinic orders** (`CLIN`, no repository), for **Link requirements to goals** (SCP-14): **Problem and
  goals** with five goals that have IDs, and the specs `ordering`, `delivery` and `invoices` with 20 requirements that nobody
  linked. A dark theme and a map for visitors serve no goal, and nothing serves the last goal.
- `greenfield-support/`: **Bike shop support** (`HELP`, no repository), for **Describe AI behaviour** (DSI-7): its product
  document says which model answers customers and what the chat shows, and the spec `assistant` says nothing about how the AI
  has to answer, how often it must be right and when a person takes over.

## Layout

- `project.json`: `name`, `key`, `description`, `kind` (`greenfield` or `brownfield`) and, for a brownfield project,
  `repository` (a folder of `infra/dev/fixtures/` the fake GitHub serves). `starterSet: true` makes the project with
  the starter set of a new project's documents (`STARTER_PROJECT_DOCS`: Product, Technology, Project structure and the
  four product documents, as **Set up product documents** makes them); a file of `product/` or `steering/` with the
  same name replaces its starter text. `language` (LNG-3): the language of the project's documents (`de` or `fr`),
  as its writing standard says it; absent: English.
- `product/<name>.md` and `steering/<name>.md`: the project's product and steering documents; the title is the first
  `# ` heading.
- `specs/<slug>/spec.json` (`name`, `type`: `feature` or `bugfix`) and its `requirements.md`, `design.md`, `tasks.md`
  (or `bugfix.md`). `<slug>` is the slug the stack makes of `name` (`slugifySpecName`: `Order receipt` is
  `order-receipt`), so that links to the spec are the same in the harness and on the stack; the harness refuses another.
- `system-design/<name>.md`: a system design document, with its front matter (`kind: system-design`, `scope`); its
  name is the file's name without `.md`, its title the first `# ` heading.
- `knowledge/<name>.md`: a knowledge note; its name is the file's name without `.md`. BRN-7: `knowledge/<folder>/<name>.md`
  puts the note in that knowledge folder of the project (one level; the stack makes the folder once, the harness's
  `list_knowledge_folders` lists it). A note's name is used once in a fixture, whatever its folder.
- `specs/<slug>/comments.json`: comment threads on the spec's documents, each with `document` (its kind), `author` (a
  name), `body` and, for a comment on a passage, `quote` (text found once in that document); KB-4 adds `status`
  (`open`, the default, or `resolved`), `at` (when the first comment was written, ISO 8601 in UTC) and `replies` (each
  `author`, `body` and `at`); SYNC-4 adds `source`, `person` (the default) or `automation` (a drift comment of Detect
  code drift): the harness lists the first comment with it; RVW-3 adds `kind` (of a finding) and `notAProblem` (`true`
  for a resolved one that a person called not a problem: the last reply is their reason). The nightly suite makes every thread as the team's owner,
  so its comments are a person's there.
- `attachments/<name>.md` (KB-4), `.csv` or `.json` (BRN-6): a file a question of the harness attaches by its name
  (`chat.ask(…, { attachments: [name] })`), read with `read_chat_attachment`. UX-2 adds images,
  `attachments/<name>.png` (or `.jpg`, `.gif`, `.webp`), which the agent looks at: the harness reads their size from
  their header and refuses a file whose bytes are not its type. The harness reads these; the nightly suite has no
  scenario that attaches one yet.
- `jira/<KEY>.json` (JSY-1.2): one Jira project as it is copied: `key`, `name`, `address`, `readAt`, its `types` (`id`,
  `name`, `level`: `epic`, `item` or `part`), `statuses` (`id`, `name`, `category`: `todo`, `doing` or `done`), the copied own
  `fields` (`id`, `name`, `kind`) and `tickets`, each with `id`, `key`, `title`, `type` and `status` (ids of those),
  `resolution` (a name or null), `parent` (a key or null), `labels`, `components`, `changed` (a day), `text` and, when it has
  any, `fields` (values by the field's id). The harness answers `list_tracker_items` with it; the nightly suite does not
  copy it.
- `work-items/items.json` (KB-4): work items for `list_done_work_items`, each with `key` (`<project key>-n`), `title`,
  `type` (`feature`, `bug`, `chore`, `test` or `docs`), `status` (`done`, `in_progress` or `todo`), `doneAt` (when it
  became Done, or null), `assignee` (a name or null), `spec` (a slug or null) and `pullRequests` (`number`, `title`,
  `state`: `open`, `draft`, `merged` or `closed`, and `mergedAt`), pull requests only in a project with a repository.
  The harness reads these; the nightly suite does not make them.
- `features/<name>.md`: a feature document (kind `feature`); its name is the file's name without `.md`.
  `features/tree.json` (GRN-5.1) places features under others: an object of feature names, each with its parent's
  name (no cycle); a feature it does not name is at the top. Siblings go by title in the harness and in the files'
  order on the stack (the nightly suite makes the features in that order, then moves each under its parent, parents
  first), so give features titles in the order of their files' names.
- `pushes.json`: pushes the harness answers `get_push_changes` with, each with `name`, `branch`, `before` and `after`
  (40 hexadecimal characters) and its `files` (`path`, `previousPath` for a rename, `status`, `additions`, `deletions`,
  `patch`), as the tool answers them.
- `repository/`: files of the brownfield project's repository as it is now (on top of the fake GitHub's folder), which
  a first run reads.
- `feedback/feedback.json` (FB-3): the feedback inbox, `{ "themes": [...], "items": [...] }`. Each theme has `key`
  (`THM-1`, `THM-2`… in order), `title`, `description`, `status` (`open`, `planned`, `shipped` or `archived`), `type`
  (`bug`, `feature_request`, `enhancement`, `other` or null), `priority` (`urgent` to `low`, or `none`), `feature` (the
  name of a file of `features/`, or null) and `brief` (Markdown or null). Each item has `key` (`FB-1`, `FB-2`… in
  order), `title`, `body`, `createdAt` (ISO 8601 in UTC), `theme` (a theme's key, which makes it Triaged, or null for
  a New item) and `quote` (words of the body quoted in its theme, found once in it, or null). The harness reads
  these; the nightly suite does not make them.
- `versions/<name>.md` (SYNC-3): the text of the system design document `<name>` before its latest edits. The harness
  gives the document a history of two versions (`auto`): that text (revision 1) and its text now (revision 2, the
  document's revision), which `get_document_changes` compares. The nightly suite does not make them.
- `tests/cases.json`: test cases, each with `key` (`TC-1`), `title`, `status` (`draft`, `active` or `deprecated`),
  `criteria` (`<spec slug>:<criterion id>`) and `steps` (`action` and `expected`).

Every new project also has the shipped built-in skills (SSK-3's catalogue and SSK-2's writing rules): the harness adds
them as the project's copies, so a fixture never lists them. Keep the text short and plain: each skill's rubric
(`packages/spec-model/src/skills/rubrics/`) names what it expects from these projects.
