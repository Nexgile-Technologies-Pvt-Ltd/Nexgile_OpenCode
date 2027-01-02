# System design documents

The documents a project keeps about its system as a whole, one service or one module: what it is made of, what each
part owns and depends on, and diagrams of how they fit. They sit next to the project's specs and its
[product and steering documents](product-documents.md), are edited together like specs, and the repository export
(SPC-13) writes each one to a file of its own, where the desktop agent reads it as a steering file. The API is the
"System design documents" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#system-design-documents) (SPC-09); the web side is
`apps/web/src/specs/design-docs/`.

## Scopes and templates

A system design document has a scope, chosen when it is made, which picks the text it starts with:

| Scope | Sections |
|---|---|
| Overview | Context, Services (a table), Data stores, Outside systems, Diagram (a Mermaid flowchart), Decisions |
| Service | Responsibility, Interfaces (APIs and events), Data it owns, Depends on, Running it (deploy, scale, alerts), Diagram |
| Module | Responsibility, Public interface, Where it lives (code links), Used by, Tests |
| Decision | Context, Decision, Consequences, Status (`Proposed`), Date (the day it was made, `YYYY-MM-DD`) |
| Category | The project's own: the category's starting text after the title (see [Categories](#categories)) |
| Feature | How one feature works inside: How it works, Parts it uses, Data, When something fails, Decisions (see [features.md](features.md#how-a-feature-works-inside)) |

Every template starts with this front matter:

```markdown
---
inclusion: manual
kind: system-design
scope: service
---
```

A category's document also has `category: "<its name>"` in its front matter, so an import puts it back in the
category of that name, which it makes when the project has none (at 50 categories it becomes an Overview). The design of a feature has `feature: <its name>` in the
same way: an import makes it the design of the feature of that name, when that feature has none yet, and else an Overview.

A long run in full depth writes the Overview, a Service for each part that runs and a Module for each shared piece by itself, each as a
proposal: [the pages of the design](recovery-runs.md#the-pages-of-the-design). They have more sections than the templates above (their rules are in the
[writing rules](skills.md#the-writing-rules) of the design), and a template of the project for a scope is kept.

`inclusion: manual` keeps the exported file out of every chat: a chat reads it when it names it with `#name`, or by
`auto` once a description is set in the document's section **Front matter**. `kind` and `scope` tell an import that the file
is a system design document. The templates are `DESIGN_TEMPLATES` in `packages/spec-model/src/project-docs.ts`, so
the desktop can offer the same ones. A project can replace each scope's text with its own under **Settings**,
**Templates** ([templates](templates.md)); a Decision's template may hold `{{today}}` for the day it is made. A
category's document starts from the category's starting text instead. The scope can be changed later; the text stays
as it is.

## Components and data models

A design document names the parts of the system in fenced blocks, written in YAML inside the fence: components and data
models, and the [sheets of outside systems](#integrations) (DOC-3; `packages/spec-model/src/design-blocks.ts`):

````markdown
```component
name: BillingService
responsibility: Charges cards and keeps invoices
interfaces:
  - POST /charges
  - invoice.paid (event)
depends_on: [Ledger, PaymentGateway]
owner: Payments team
```

```model
name: Invoice
fields:
  - name: id
    type: uuid
  - name: total
    type: money
    note: In the invoice's currency
```
````

A name starts with a letter and has only letters (of any script), digits, `_`, `.` and `-`, at most 64 characters,
such as `BillingService` or `Größe_2.v1`. A component's keys are `name` (required), `responsibility`, `interfaces`,
`depends_on` and `owner`, and those that place it on [the map of the system](#the-map-of-the-system): `title`, `kind`,
`part_of`, `code` and `concluded_from`; a model's are `name` and `fields`, each field with a `name`, a `type` and an optional `note`.
A list may also be written on one line (`[a, b]`), and one value alone is a list of one. Any other key, a value of the
wrong kind, a field without a type, a field name given twice, a YAML alias or a text over the limits is an error.

**In the editor** each block shows as a card above its source: the kind, the name (a link to the component's page),
what the block says (a component's responsibility, interfaces, dependencies and owner, and its place on the map when it
says one; a model's fields as a table),
read again 150 ms after the last key. A block that does not read shows each error under the card, with its line in the
block ("Line 5: Field 2: The field has no type."). The source stays below the card, always shown and editable, and the
fence is stored exactly as typed, errors and all: the card only reads it.

A component's dependency shows as a link to its page once the project defines the name, and the card of a block that
components depend on says **Used by** and names them, each a link (DSI-3).

**The registry.** Each time a document is saved, the service records the valid blocks of every live document of the
project (the first 200 blocks of a document): name, kind, document and place (`spec_design_components`). It refuses
nothing: two blocks with the same name (in any case, `BillingService` and `billingservice`) are both kept, and both
cards, the Design page and the component's page warn that the name is defined twice. A block with an error is not in
the registry until it reads.

**`#Name` mentions.** Type `#` and a letter at the start of a line or after a space or an opening bracket, in a project
whose registry has names, and the picker opens on the project's components and data models, searching as you type
(names that start with what you typed first). Choosing one writes an ordinary Markdown link with `#` and the name as
its text: `[#BillingService](https://<host>/o/<org>/specs/NEX/design/components/BillingService)`. In the editor it
shows as a chip with the document that defines it and its kind ("Billing design · Component"), or **Not found** once
no live document defines it. `#` inside a word (`C#`), before a digit or in code is text. `@` does not offer
components; `#` is the way to mention one.

**The component's page** (`…/design/components/<Name>`) lists the blocks that define the name now (each with its
document, the line of its fence, what it says and the components that use it), warns when there are more than one, and lists under **Mentioned in**
the documents that mention it. The **Design page** lists every name of the registry once, with its kind and the
document that defines it.

## The map of the system

The design documents of a project say which parts its system has, what is in each and what depends on what. The map is
that, as boxes and arrows (MAP-1, `apps/platform-api/src/specs/design-map/`). It is made from the documents each time
somebody asks for it, so a name that is changed in a document is the name on the map, and there is nothing else to keep.

**Three levels:**

1. **The system**: the whole, and what stands around it. Its text is in the documents of the scope Overview.
2. **A part that runs**: an application, a service, a job in the background, a data store, a system of others, or the
   people who use it.
3. **A piece**: a module or a component inside a part, or one that several parts share.

| In the documents | On the map |
| --- | --- |
| a document of the scope Service | a part: a service, or the `kind` that its own component block says |
| a document of the scope Module | a piece |
| a `component` block with a `kind` | a part of that kind; with `part_of` too, or as `kind: piece`, a piece |
| a `component` block without one | a piece of the document's part; in an overview, a service |
| an `integration` sheet | a system of others |
| a document of the scope Service that has one `integration` sheet, nothing else, and a title such as "Cardway integration" | that system of others, called Cardway: such a page is about nothing that we run |
| a row of the Services table of an overview | a part |
| a name in `depends_on` that nobody describes | a box that says "not written yet" |

````markdown
```component
name: CheckoutService
title: Checkout service
kind: service
responsibility: Baskets, prices and orders
code: services/checkout
depends_on:
  - OrdersDb
  - PaymentGateway: takes the money
```
````

- **`title`** is the name that people use, with spaces, at most 80 characters. Two things with one name are one box,
  whatever signs and capitals they are written with: `CheckoutService` in an overview is the document "Checkout service".
- **`kind`** is one of `person`, `application`, `service`, `job`, `store`, `outside` and `piece`.
- **`part_of`** names the part that a piece is in. Without it, a piece is in the part whose document its block stands in,
  that its module document links or is linked from, whose folder holds its code, or that is the only one to use it. A
  piece that several parts use belongs to none, and is shown once.
- **`code`** is a folder or a file, or a list of them; in another repository of the project `owner/name//path`.
  Each is opened with one press in the box's tab **Code**: on its Git host, on the default branch (`url`), but for one that the
  last look did not find.
- **`concluded_from`** names the places in the code, each `path:line`, that made an agent conclude that there is such a part, although no
  build or start file says so (DGN-1). It stands there until somebody confirms the part, which takes the key away.
- **An arrow** is an entry of `depends_on`, which may say in a word or two what for (`PaymentGateway: takes the money`, at
  most 80 characters), or a link in the document's own section Depends on or Used by.

### What each box says

Nothing is worked out for the map a second time: it puts what other pages know on the box that it belongs to (MAP-3,
`design-map/around.ts` reads it, `design-map/known.ts` places it).

**The state.** Each box has one of six, and a part the worst of its own and those of its pieces, in this order:

| `state` | On the map | It means |
| --- | --- | --- |
| `differs` | **2 differences** | [Differences](drift-checks.md) between the text and the code that wait for an answer, and places that the text names and that are not in the code (`missing`), together. |
| `unknown` | **Not known** | The differences could not be read just now, so nothing is claimed. |
| `decided` | **Being put right** | Somebody said which side is right (`code_wrong`, `text_wrong`), and the sides do not agree yet. |
| `not_checked` | **Not checked**, or **Not checked lately** | Nobody looked at its code yet, or its text names none; or the last look (`checkedAt`) was more than 30 days ago. |
| `not_written` | **Not written yet** | No document describes it. |
| `matches` | **Matches the code** | All its places were found in the last 30 days, and no difference is known. |

- A difference is at the box of the page and heading that it quotes, and at the closest box of its code. One that touches two boxes
  of a part counts once in the part. One that a person called no difference, or that is gone, is not counted, and neither is one of a pull
  request that is not merged.
- A piece that has nothing to look at (no document, or no code named) does not make its part "not written" or "not checked".
- People, stores, systems of others and pieces whose text names no code have no words while nothing is known of them.

**The work** (`work`, `workCount`): the items that are in progress or in review, and those that an agent has. An item is at the boxes of
the pages that somebody put on it or of the difference that it puts right, else at those of its spec: the boxes that the design of the
spec names, or the lasting design of a feature that it changes, and the designs that its requirements or tasks link.

**The tests** (`?show=tests`): of the criteria of these specs, how many are proved and how many have a test that failed, as
[Connections](connections.md) says it of each. **What changed** (`?show=changes`): whether the text is new or says something else than
in the newest frozen release of the whole project, and how many of its items were finished since. These two are read only when they
are asked for.

**What cannot be read** is named in `failed`, and the map is there without it. `differences` lists the differences of the level by
their numbers alone: what they say is on their own page, for whoever may read it. A guest of the project is not told what agents do.

**What is beside it.** The decisions of the project's log, each at the parts that it links or that link to it; the designs
of features, at the parts they link; and [what must not be touched](oddities.md#do-not-touch), at the smallest piece whose code it is in, with why.

**The places are stable.** The service works out where each box stands: people at the top, what runs in the middle from
the left to the right as the arrows go, stores and systems of others at the bottom. The same documents give the same
places, and another name does not move a box.

**Who sees it:** everybody who can read the project's documents. A project's designs are open to all its members, so there
is no box that one of them may see and another may not. A guest of the project sees it too; somebody who was let in to
single documents only does not. Somebody with a role on a part of the project sees [the parts that their features live on](#the-features-on-the-map).

### Update from the code

`POST …/design-map/from-code` reads what the connected repositories start and suggests what the map does not have. No
model is asked: it goes by rules, and the same code gives the same parts.

- **It reads the newest commit** of the default branch at the moment of the press: a push of a second ago counts.
- **It reads** compose files, Kubernetes manifests (a Helm template is none yet), Procfiles, the manifests of packages
  and modules, the projects of Delphi, Lazarus and Visual Basic 6 (`.dpr`, `.lpr`, `.vbp`), and environment files that are written to be copied (`.env.example`). At most 300 files a repository, the ones
  nearest its root first, of at most 256 KB each, and at most 40 README files that stand beside them. Never an environment file with real values. Of the code itself it reads only
  the jobs and programs of a mainframe: at most 200 files of JCL and 300 of COBOL and PL/I more.
- **A part** is what starts: a service of a compose file or a manifest, or a folder with a framework for pages or a server.
  Stores and systems of others come from images, libraries and the names of settings. A package that two parts or more
  use is a piece. Tests, examples, migrations and tools for watching are left out: rather one part too few than one that is
  wrong.
- **On a mainframe** each job of JCL is a part, with the programs that its steps run and what only these call. Programs that
  put screens on a terminal are an application, and a main program that no job in the repository runs is a job whose line says
  that nothing in the repository starts it.
  A program that two parts call is a piece. Db2, IMS, IBM MQ, and a file that two parts name are stores. More than 15 jobs,
  or more than 15 programs without one, are one box for each area, which is the folder they stand in.
- **What a part is for** is said in words that somebody wrote: the description in the build file, else the first sentence of the
  README beside it. On a mainframe it is what the comment at the head of the job or the program says: `FUNCTION:`,
  `PURPOSE:`, the paragraph `REMARKS`, or the words after its own name; a job without any says what the programs that it
  runs are for. Who wrote it and when, a list of changes and code in a comment are left out. What says nothing of itself gets no line.
- **Java or Kotlin without its build file** is a part when a class that answers requests, or the folder of a web
  application, says that it runs.
- **Each part is a suggestion of its own**, in the overview's section for its kind, so that somebody takes one and leaves
  another. Its note names the files that show it. A part that is described already gets the arrows, the folder, the
  kind and the line that its block or document does not say, and what people wrote in the block stays as it is. Nothing is on the map
  before somebody accepts it, and nothing is removed.
- **What was answered stays answered.** A suggestion that waits is not made twice, and a part that somebody rejected does
  not come back.
- **A repository that cannot be read** is named in the answer, with why, and the parts of the others are suggested.
- A project without an overview gets an empty one from the template, if the person may create documents.
- It takes the right to suggest (`document.suggest`). At most 40 suggestions a request, then `more` is true; 6 requests a
  minute per person.

#### In full depth

The same press finds more (DGN-1), and still by rules alone:

- **Names as people say them.** A service that its files call `ordering-api` is "Ordering": the words that only say what it is for a machine
  (`api`, `service`, `svc`, `server`, `backend`) go, while the shorter name is still the name of one part alone. The block keeps the name of the files
  as its own (`name: OrderingApi`, `title: Ordering`), which stands below on the map.
- **What goes over an arrow,** when the code shows it: the first word of the paths that a part asks another one for ("orders, refunds"), the names of what it
  publishes and reads ("order placed"), the tables of its statements ("orders, order lines"), the beginnings of its keys in memory. At most three
  things. It reads at most 40 files of code for a part and 400 for a system, of at most 128 KB each, those first whose names say that they speak to others.
  Only words made of letters leave a file: no address, no user, no password, no value. An arrow that the code says nothing of has no words.
- **One system over several repositories.** A setting of one that holds the host of a service which another one starts is an arrow between the two.
  An address on the internet is none.
- **One block of settings that every service has** makes no arrow by itself. Where several parts have the same address, the one whose code names the setting has
  the arrow, also through what a file that they share makes of it (`queue: connect(setting('QUEUE_URL'))`). A part whose code names none of its settings
  keeps all arrows, since a framework may read them.
- **A setting whose address no file has,** because it is entered where the system runs, says by its name whom the code asks: a part that names `STOCK_URL` or
  `STOCK_SERVICE_HOST` has an arrow to the one service that is called "stock". When a file has the address, that counts, and when two are called so, there is no arrow.
- **What a container starts counts,** when all are made from one image: the folder of the program in its command is the part, pages in it make it an
  application, and a line for that folder in the README at the root is its line. A Redis that is called a queue is one.
- **Code that parts share without a build file of its own is a piece** (DGN-2, `design-map/from-code/shared.ts`): a folder outside every part that two or more parts that run import by
  its path (`../../../packages/common/src/clock.ts`). Its name is that of the outermost folder that holds no part: `packages/common`, not `packages` and not `packages/common/src`.
  JavaScript, TypeScript, Python, Ruby and PHP are read for it. An import counts when it leads to a file that is there. Tests, tools, scripts and migrations are none, and of one
  repository at most ten count, those that most parts use. One that is called like a part is "Shared orders".
- **A program that only plays a system of others** while one develops (`tools/fake-bank.ts`) is that system, when a part reaches it, and else nothing.
- **What may be missing is said:** `hidden` counts the connected repositories that the person may not open at the Git host (while
  "Agents read only repositories the person can open" is on), without their names; `broken` names build and start files that do not read as what they are.
- **A long run draws the same map by itself** before it writes, and its agent adds what no build file shows: [the map of the system](recovery-runs.md#the-map-of-the-system). The
  answer of the map has `run` then: which one drew it last, and what may be missing.
- **What an agent concluded says so.** The block of such a part has `concluded_from` with the files and lines, and its box `concludedFrom`. Once you know that there is such a part,
  confirm it on the map; the line leaves the block.

### The features on the map

The map knows on which boxes each feature of the product lives (DGN-4), and nobody has to say it.
`GET …/design-map/features` answers every feature that is not retired with its boxes; `design-map/feature-places.ts` works them out each time from
what is there now, so nothing of it is kept that could become old. A feature stands on every box that one of these names, and the answer says which it was (`by`):

1. **`person`**: somebody put it there (below). That goes before the rest.
2. **`code`**: the lines that its requirements name, where they are after the last push, and the code that its page and its designs link. A file belongs to the box whose own code it is
   (below), of several to the one that names it most closely; what is no box's own belongs to the box that is the whole repository, if there is only one. A line that turned out wrong
   or is gone counts no more. While a page names no line of its own, the folders that [a long run](recovery-runs.md) read for it count.
3. **`design`**: the boxes that its own design and the designs of its changes describe, name or link, and the designs and components that its page links.

**Which code is a box's own.** Whoever describes one part also links the code around it: what it calls, what calls it, and what all parts share. So not every file that the page of a part links is the part's:

- The places in `code` of its `component` block are its own, and then no others. Give every part one: `code: [services/basket]`.
- A box of which no block says a place has what its page links, without the files that lie in the places which the block of another box says. Where its page links folders, it has these, and no file in the folder that another such page links.
- A piece keeps what lies in its part; one that is in no part keeps everything that its page links.

A file that is nobody's own and that some pages only cite (`packages/common/src/money.ts`) puts a feature on their boxes only while no other code of the feature has a box. The marks and the differences of the map follow the same rule.

**What only designs name.** The requirements of a feature and its lasting design both say how it is now. So where its requirements or its page name code, the code that its lasting design links puts it on no further box: such a design
also says what the feature does not touch. The code that the design of a change links counts beside them, for it says what will be; but a box of which it names code less than a tenth as often as the most named box is named in passing.

![The map of a made-up shop with its features: "Cancelling or changing an order" is pressed, so Shop, Orders and the arrow between them stay strong and the other parts step back; the panel below says that it lives on Orders with 13 files of its code and on Shop with 2, and has the buttons Flags, Work, Tests, Design and Code](assets/features-on-the-map.webp)

So a feature moves with its code: after a push that takes a file to another part it stands there. One without boxes stands nowhere yet; a feature whose
sub-features stand somewhere needs no place of its own.

**Its flags, its work and its tests** are the numbers of its page and of the list of the features, from the same count (`featureNumbers`).

**A person's word** (`PUT …/documents/:id/map-places`, whoever may edit the page): the boxes to add and to take away. It is kept in `feature_map_places` and stays when the code moves and when
a run writes the map again: a box is known again by its document, by the name of its block, by its name, and last by its code. Taking away a box that the code or a design
names is a word too ("it does not live here"), and adding it again takes that back. A box that the map has no more is named in `lost`, and counts again when it is back. The request names
the `version` that the person saw; when somebody else said something since, it is refused (409 `changed_meanwhile`) and nothing is written. A copy of the project keeps the words when it takes the designs along.

**What stands behind a box or a feature** (`GET …/design-map/about?box=` or `?feature=`): the open flags with their first words, the work that is not done, the test cases with their last
result, the lines of code with an address that opens them, and the designs. A box has what is in its pieces too, and a feature what is below it.

**The way of a request** through the parts is read from the design of a feature, never guessed: the first numbered list of which two steps or more name a part (by its name, or as a link), or else a
`sequenceDiagram`. A step that names no part keeps its number and its words. At most 40 steps.

```markdown
## How a request goes

1. The Web shop sends the wish to cancel to Orders.
2. Orders asks Warehouse whether the parcel has left.
3. Orders tells Payment to give the money back.
```

**Somebody with a role on a part of the project** ([areas](areas.md)) cannot open the designs. They get their features, and in `part` the map as far as they may know it: the parts that their features live on by
name, and a box without a word for each other part, so that they see where theirs stand in the whole. What goes over an arrow is said only between two parts of theirs. Such a box has a number for an id; lines of
code, designs, the way of a request and who said where a feature lives are not answered. That a feature is built is.

### What is written on the map

`POST …/design-map/changes` (MAP-2) writes one thing that a person says of the map into the document it belongs to, so the
map stays what the documents say:

| Said on the map | Written |
| --- | --- |
| a new part | a `component` block in the overview's section for its kind; a project without an overview gets one |
| a new piece or job of a part | a block in the part's own document; in the overview, with `part_of`, when it has none |
| another name of a box with a document of its own | the document's title, and its first heading when that said the same |
| another name of another box | the `title` of its block |
| another line | the `responsibility` of its block, else the first sentence of its document (on the map without the lines of code that prove it) |
| a new arrow | an entry of `depends_on` in the block of the box it starts at |
| there is such a part (`confirm`) | its block without `concluded_from`: an agent concluded it, and now a person says it |

- **An edit or a suggestion.** Whoever may edit the document changes it at once (`result: changed`). Of somebody who may only
  suggest, and in an approved document, it waits as a suggestion (`suggested`) and is not on the map before somebody accepts it.
  Another title of a document cannot wait: it takes the right to edit.
- **What the map does not take** is a 409 with a `reason`: the name is there already (`there_already`) or waits as a suggestion (`waiting`), so is the arrow
  (`arrow_there_already`), one of the two boxes is inside the other (`inside`), nothing would change (`no_change`), the name comes from a
  list (`name_in_list`), the words are in the sheet of an outside system (`words_in_sheet`), or somebody changes that block just now
  (`being_changed`).
- A name has at most 80 characters, a line 160, the words of an arrow 80, each in one line.

## Integrations

A product works with systems of others: a payment provider, a mail service, a partner's API. Each gets one sheet
(DSI-3), an `integration` block in a system design document, that says how the team reaches it, its limits and what
happens when it fails:

````markdown
```integration
name: Cardway
purpose: Charge the card of an order
owner: Payments team
contact: Partner support
contract: https://docs.cardway.test/charges
sign_in: OAuth client credentials
test_system: https://sandbox.cardway.test
test_data: The cards of the provider's test guide
limits:
  - 100 calls a minute
personal_data: [name on the card]
when_slow: The charge fails after 10 seconds, and the customer can try again
when_wrong: The order is refused, and nothing is charged
when_down: The order waits and is charged later
costs: 1.4 % of each charge
contract_end: 2027-06-30
found:
  - date: 2026-11-02
    note: A refund shows after two minutes
```
````

Only `name` is required, with the same rule as a component's. Every other key answers a question, and what the sheet
does not answer yet shows as a question, never as an error:

| Key | The question |
|---|---|
| `purpose` | What do we use it for? |
| `owner` | Who looks after it on our side? |
| `contact` | Whom do we ask on their side? A role, such as partner support, never a person: an email address or a telephone number is an error |
| `contract` | Where is the contract or the description? |
| `sign_in` | How do we sign in? The kind, never a key (at most 200 characters) |
| `test_system`, `test_data` | Where is its test system, and which test data may we use? |
| `limits` | What are its limits? A list |
| `personal_data` | What personal data do we send? A list; write `none` when there is none |
| `when_slow`, `when_wrong`, `when_down` | What happens when it is slow, answers wrongly or is down? |
| `costs`, `contract_end` | What does it cost, and when does the contract end? |

`found` is not a question: it keeps what the team found out by trying, each with a real `date` (`YYYY-MM-DD`) and a
`note`, shown newest first. Any other key is an error with its line, as in the other blocks.

**A key never belongs in a sheet.** The service reads no sheet that holds what looks like a credential, or a password
next to its name (`password: …`): the card says so at once, with the line; the document's checks name its line (`SPEC_SECRET`), an export of it is refused (`secret_in_export`), and the sheet is not in the list
below until the value is gone. Say the kind of sign-in and where the key is kept, such as "a key in our secret store".

**In the editor** the sheet shows as a card like the others: what it answers, then **Not answered yet** with each open
question and the key that answers it. A contract that is nothing but an address is a link.

**The Integrations list** on the Design page names each sheet, its document, the components that use it, and the
questions it leaves open. A component uses a system when its `depends_on` names it, in any case; then the component's
card and page link to the sheet, and the sheet's to the component. The list has no sheet of another project.

The agent helps in two skills: **Review design** reports a design that calls an outside system when neither the design
nor its sheet says what happens when it is slow, wrong or down ([skills.md](skills.md#review-design)), and **Reverse
engineering** proposes a sheet for each outside system the code calls ([reverse-engineering.md](reverse-engineering.md#what-it-writes)).

An operator can turn the sheets off with the kill switch `specs.integration_sheets`
([kill-switches.md](../runbooks/kill-switches.md#specsintegration_sheets)): the list and the sheets' pages are gone,
and the blocks and their cards stay in the documents.

## Categories

Besides Overview, Service, Module and Decision, a project can have its own kinds of design document, such as
Security, Integrations or Data model: **Project settings → Design categories** (owners and admins). A category has a
name (at most 60 characters, unique in the project in any case) and an optional starting text (Markdown, at most
20,000 characters). **New design document** offers each category; a new document of a category starts with its title
and then the category's starting text, as the project wrote it then (a later change of the starting text does not
change documents already written). When two admins change the same category, a change of the name and one of the
starting text both stay; whoever changes the same field second reads the other one's words first, and saves again to
replace them. Renaming a category moves its documents with it. Deleting one keeps its documents: the Design page lists them under **No category**. A project has at most 50 categories.

## Decision log

A **Decision** document records one architecture decision: its context, the decision, its consequences, a status
(`Proposed`, `Accepted`, `Superseded by …`) and the day it was made. The Design page lists the project's decisions
as its **decision log**, oldest first by the date the `## Date` section says (a document whose date is not a real day
written `YYYY-MM-DD` is placed by the day it was made, and says **No date**), each with the first line of its
`## Status` section.

## Where it is exported

Each document belongs to one of the project's connected repositories (the first one connected, unless another is
picked; none while no repository is connected) and has an **export path**, the file the export writes:
`<steering folder>/design-<name>.md` unless another is given, such as `docs/architecture/overview.md`.

An export path must be a relative path of at most 400 characters naming a `.md` file, without `..`, `.` or empty
folders, a backslash, a control character or one that turns the text around, a `.git` folder, and not under `.github/`, the repository's specs folder
(that is where specs go) or the folders of the features and the skills. Any other path is refused when the document is
made or changed (`path_not_allowed`, naming the path and the reason), so an export never meets it.

Two documents cannot write the same file: an export path is unique among the system design documents of a repository
(a document of no repository is exported to every repository, so it clashes with all of them), and cannot be the file
of a product or steering document (`export_path_taken`). Capitals do not count, as Windows and macOS check out
`docs/API.md` and `docs/api.md` as one file. A deleted document keeps its path for 30 days, and can be
[restored](getting-started.md#rename-delete-and-restore-a-spec-or-a-document) so long: links to its file lead to it again. The design of a
feature that got another design meanwhile is restored once that one is deleted.

Once a document has been exported, its export path, repository and name are fixed: the repository has the file, and
a later import finds the document by it (`export_path_locked`, `name_locked`). Its title, scope and text can change.

An export to a repository writes the system design documents of that repository and those of none, each to its export
path only. An import reads each document of the project at its export path. A file that is new here and whose front matter says
`kind: system-design` becomes a system design document, when it is in the steering folder, in a folder below it or in one
that the person names (see [repository](repository.md#import)).

## Links

The links in any document of a project (spec documents included) are read after each change, so the project knows
what each document points at:

- **Code links**: a path to a file or folder of the repository. A Markdown link such as
  `[invoice.ts](../../src/billing/invoice.ts)` is read from the document's own file in the repository (its export path,
  or its spec's folder), or from the repository root when it starts with `/`; a steering reference such as
  `#[[file:src/billing/invoice.ts]]` or `#[[folder:src/billing]]` is a path from the repository root, as the desktop
  reads it. A line anchor (`#L10` or `#L10-L20`) at the end of either is kept with the link:
  `#[[file:src/billing/invoice.ts#L10-L20]]`.
- **Code links into another repository** (RPO-1): when the project is connected to several repositories, a reference
  names the one its path is in, with two slashes between the repository's full name and the path:
  `#[[file:acme/api//src/orders.ts]]`, `#[[folder:acme/platform/mobile//lib/pay]]` (a GitLab project's whole path), or
  with a line anchor `#[[file:acme/api//src/orders.ts#L10-L20]]`. Every other link points into the document's own
  repository: a system design document's, else the project's first connected one. A normal path never holds two
  slashes, so links written before keep their meaning. The repository must be connected to the project by one of its
  Admins; a link into one that is not stays readable and `unchecked`, and is checked by itself once it is connected.
- **Document links**: a relative path to the file of another document of the project (a spec's `design.md`, a
  steering document, a system design document). They are always `ok`, and the target lists them as backlinks. A link
  that names a repository is one only when the document's file is in that repository.
  The desktop app shows such a reference in a steering file as text ("file in the repository acme/api: …"), never as a
  missing file, unless the file is there: the project folder is a checkout of that repository (one of its Git remotes),
  or holds a checkout of it under its full name.
  **How a reference reads.** On the page, in the cards beside it and in the text beside the map a reference is its file and its lines,
  `cancel-order.ts:7-14`, a folder with a slash behind it. Two files of one name say as much of their folders as tells
  them apart (`desk/src/main.ts`, `shop-web/src/main.ts`), one path in two repositories the repository too. The title has
  the whole path. The document itself is not changed: copying, exporting and searching use the reference as it is
  written, and while you edit, a caret inside it shows it so.
- **Outside links**: an address with a scheme (`https://…`, `mailto:`) or starting `//`. They are listed but never
  opened by the service.
- A path that climbs above the repository root is `outside_repo`, and so is a reference that starts with `/`
  (`#[[file:/src/billing/invoice.ts]]`). The Design page says how many of a document's links lead outside.

Links inside code blocks, front matter and images are not read. A document's first 1,000 distinct links are kept.
Outside links to a work item, knowledge file, feedback item or theme of the same project are also mentions ([editing.md](editing.md#mentions)), listed under **Mentioned in** on the item.
When a document of any kind is made (by a person, an agent or an import), gets another name, is moved to another path, is deleted or brought
back, the links that point at its file change with it: they become document links, or code links again. So a page can link to a file
that comes later. A link to a name that a document had before stays with that document while it is there, also when another document is called so by now.

**Backlinks.** A document's backlinks are the documents of the project whose links point at it, by its id or by its
file's path, with each link as written.

**Dependants** (SYNC-3). The agent's `list_backlinks` ([mcp.md](mcp.md#list_backlinks)) goes further: the documents
that depend on a document are its backlinks, the documents that mention one of its components or models with `#`, and
those whose own components' `depends_on` names one of them (names compared as the registry compares them), each with
what ties it. With `get_document_changes` (what changed since a version, [versions.md](versions.md)) it is how the
skill and automation **Check design references** find the passages a change affects
([skills.md](skills.md#check-design-references)).

## Checking code links

Code links are checked against the default branch of the repository they point into: the one a link names, else a
system design document's own repository or the project's first connected one. The repository can be on GitHub or on
GitLab. The service reads the branch's file list (once per repository and commit) and gives each of a document's first
500 code links a status:

- **`ok`**: the file or folder is on the branch, and a line anchor is within the file's lines.
- **`missing`**: it is not ("Not on main at `<commit>`"; with a line anchor "File or lines not on main at `<commit>`"),
  the anchor is past the file's last line, or an anchor points at a folder.
- **`unchecked`**: not checked yet; the file list stopped early (over 300,000 files and folders) and does not list it; the
  anchor is on a file over 4 MB, or on one that is no text (its lines are not counted); the link is past the 500th; it names a repository that
  is not connected to this project; or it points into a submodule that is not read ([below](#links-into-submodules)).
- **`outside_repo`**: set when the link is stored, and never sent to the Git host. Outside links are never opened.

A line anchor reads the file once to count its lines; the file's text is never stored, logged or returned.

**The list of files.** GitHub gives a branch's whole list in one call; it is kept 10 minutes. It cuts a list at 100,000
files and folders or 7 MB, so the list of a larger repository is read folder by folder (RPO-6), some 20 calls for 90,000
files, and kept in the database like GitLab's; after a push only the folders that changed are read again. An earlier commit that
the documents are compared with is read in the same way: only its folders that differ from the last list. GitLab gives 100 entries a
call, so a list is read once and kept in the database (RPO-2.1): the first 2,000 entries at once, the rest of a larger
repository in the background, which takes about a second for every 100 files. Until the list is complete the document and
the code coverage say that it is being read, links keep their last status, and the links are checked as soon as it is
there. After a push, GitLab's comparison of the two commits says which files changed, so the next list takes one call;
when GitLab cuts a comparison short (more than 3,000 files on GitLab.com, 1,000 by default elsewhere), the whole list is
read again. A rate limit, a restart or a new release goes on where the reading stopped. Azure DevOps gives the whole list with
sizes in one call, up to 24 MB of it (about 60,000 files); a larger one is read folder by folder, as GitHub's cut lists are (RPO-3.2).
Bitbucket's list comes over Git in one request without the sizes, up to 24 MB of it (RPO-4).

**When.** A change to a document whose links changed and hold a code link queues a check for the end of that minute,
so a document is checked about once a minute, and what is written while that check is at work is checked after it. A
push to the default branch of a connected repository checks again, right away, every document of each project
connected to it whose code links point into that repository, so a file added, moved or deleted on the branch shows in
the statuses without an edit; a push to another branch, a tag or a deleted branch changes nothing, and the same push
delivered twice is checked once. A push to a GitLab repository without a webhook is noticed within 15 minutes
([pushes](../cloud/git-hosts.md#pushes)). **Check again** (`POST …/documents/:documentId/links/check`, anyone who can
read the document, Viewers included) queues one now and answers 202 with the last check; asking again before it begins
queues nothing more, and asking once it has begun queues another. The links route gives each link's commit and time,
and the document's last check: its commit, when it ran, an error when the last try failed, and when the next queued
check runs (`nextCheckAt`), so an open page reads the statuses again once it has run. A push's checks tell an open
page nothing, so a page that shows a document with code links its repository checks also reads them every 30 seconds
while its tab is visible: the statuses a push changed show within about half a minute, without a reload.

**Moved and deleted files.** When a push makes links `missing` that were found before, the check asks the Git host what
happened to their files between the commit they were last found at and the new one (its comparison of the two):

- **Renamed** (Git reports a rename, as for `src/billing/invoice.ts` to `src/billing/invoices.ts`, or a whole folder
  moved): the spec agent suggests the new path in each document that pointed at it, one suggestion per paragraph,
  list or table with such a link, with a note naming the old and new paths and the two commits. A relative link stays
  relative to the document's file, a line anchor (`#L10-L20`) is kept, and link text that spelled the old path or the
  file's name spells the new one. Accept it, and the next check finds the link.
- **Deleted**: the spec agent comments on the link, naming the path, the default branch, the commit where the link was
  last found and the commit where the file is gone, so someone links to what replaced it or removes the link.

Only the links into the repository that was pushed to are changed or commented on. One that names it keeps the name
(`#[[file:acme/api//new/path.ts]]`), and the note or comment names the repository.

The suggestions and comments are the spec agent's, for the person who connected the repository to the project (else
the project's creator), and only while that person may still suggest and comment and the agent is on
(`specs.agent_drafting`). A document gets them once per push. Anything Git does not report as a rename or a deletion
(more than 300 files changed, a file renamed into several folders, a force push) just stays `missing`.

**Missing here, found in another repository** (RPO-1). Links written before a project had a second repository point
into the document's own one, and connecting another changes none of them. While the project has more than one
repository, the Design page counts the links of its own documents (system designs, feature, product and steering
documents; not a spec's, whose design names files that are yet to be written) that are `missing` in the document's
repository, and people who may suggest get **Check links that are missing here in the other repositories**
(`POST …/spec-projects/:projectId/links/elsewhere`, 6 a minute per person). Each path is looked up on the default
branch of the other connected repositories:

- **in exactly one**: the spec agent suggests the link that names it, for the person who pressed. A reference becomes
  `#[[file:acme/api//src/orders.ts]]`; a relative link cannot name a repository, so it becomes such a reference too
  (in place of a text that spells its path, else in brackets after its text), with its line anchor;
- **in more than one, or in none**: only counted, for a person to settle.

A [fork of the product](product-forks.md) has the files of the product too, so it counts only for a file that the product
does not have.

A document whose suggestions of an earlier press wait for a review gets no second ones, at most 25 documents get
suggestions in one press (press again for the rest), and a repository that cannot be read is named.

**When the Git host fails.** The links keep their last status and the check records why: `github_unavailable`, or
`host_unavailable` for GitLab, Azure DevOps and Bitbucket (an error or timeout: tried again with backoff, 5 attempts), `rate_limited` (tried
again when the host takes calls again), `installation_suspended` or `installation_removed` (the GitHub App was suspended or
removed: no retry, nothing sent to GitHub), `access_refused` (GitLab, Azure DevOps or Bitbucket refuses the connection's credential, or it
has expired) or `missing_scope` (GitLab's token has neither `read_api` nor `api`, the application lacks **Read** in Azure
DevOps, or Bitbucket's token lacks `repository`), `repository_removed` (the repository or its default branch is gone), `reading_files` (see above), `not_supported` (a
repository on a host that is not read, such as a generic Git server), or `no_repository` (the project has none connected). A document's links into several repositories are checked one repository after another: one that cannot be
read is recorded beside the others' results, and they are checked all the same. The runbook is [specs-link-checks.md](../runbooks/specs-link-checks.md).

**Turned off.** While the `specs.repo_sync` kill switch is off for the organisation, Check again and the path search
answer 403 `feature_disabled`, a push queues no checks, a queued check does nothing, the links keep their last status, and the links route says
`paused`. The switch `specs.gitlab_code` does the same for GitLab repositories alone
([kill switches](../runbooks/kill-switches.md#specsgitlab_code)), `cloud.azure_devops` for those on Azure DevOps, and `cloud.bitbucket` for those on Bitbucket.

### Links into submodules

A path such as `libs/core/src/order.ts` can be in a submodule: a folder that holds a commit of another repository (RPO-11).
The check reads `.gitmodules` at the branch's head and looks the rest of the path up in that repository, at the pinned commit,
when the project is connected to it.

- **Connected**: the link is `ok` or `missing` as every other, with its line anchor. It counts for the repository that the file is in:
  in the code coverage, in what a pull request there leaves uncovered, in the evidence of a rule, and when somebody asks
  which documents link a file. The document keeps the link as it was written.
- **Not connected**, on another host, more than three levels down or not readable: `unchecked`. Nobody can say from here
  whether the file is there. Nothing is asked of a repository that the project is not connected to.
- **The folder itself** (`libs/core`) is `ok` either way, because the branch has it; when it is connected, the link covers the whole
  repository.

Connecting the repository checks these links again, as a push to the repository that has the submodule does: the push may
pin another commit. When a linked file moves inside the submodule's repository, nothing is suggested here.

### A document about a release

A document can describe the code of one of the project's [releases](releases.md) in the place of today's (RPO-10), such as the
notes of version 5 while version 6 is being built. Whoever may edit the document chooses it in the section **Code**, under **Code
this document is about**: every release of the project that names a branch, tag or commit of a repository is offered
(`PUT /api/v1/orgs/:orgId/documents/:documentId/release` `{ releaseId }`, null for the code as it is now). It is for a project's
own product, steering, system design and feature documents. A spec's documents describe what is being
built and cannot have one (409 `not_project_document`).

- **The links are checked at the release's commit**: the newest one of its branch, or the one its tag or commit names. A file that
  the default branch moved since is still found, and one that came later is not ("Not in Release 5 at `<commit>`"). A submodule
  is read at the commit the release has pinned.
- **A push to the default branch changes nothing for it.** No check is queued, no suggestion or comment says that a file moved, and
  the lists of documents to update after a change leave it out. A push to the release's branch, or a new place of its tag, checks it again. So does a change of what a
  planned release names.
- **The branch or tag is gone, or the release was deleted**: each link says **Release not found** in the place of its last status.
  The document is read and edited as before, and what was found last stays stored (`release_not_found`). When the branch is there again, the
  next check finds the links.
- **A repository the release does not name** is said by name (`release_without_code`); the links into the others are checked all
  the same.
- **Coverage** counts it for its release only ([below](#code-coverage)).
- **The evidence of its rules** ([rule-evidence.md](rule-evidence.md)) stays at the lines it was found in: a push to the default
  branch changes nothing in it, and [What changed?](feature-rechecks.md) leaves the feature out. Evidence that names no commit is
  looked for in the release's code. A feature that is about the code of today again is followed from where it stood.
- **Lists of files.** GitHub cuts the list of a large repository's commit (at 100,000 files and folders or 7 MB, which 20,000 files
  with long paths can reach). What the list does not have of a document's links is then asked for path by path, at most 200 of
  them for a check; a link beyond these stays `unchecked`. On GitLab, Azure DevOps and Bitbucket only the folders of the links are
  asked for.

A release that is set, changed or taken away is in the activity and the audit log (`specs.document.release_changed`). Kill switch:
`specs.code_releases` ([kill switches](../runbooks/kill-switches.md#specscode_releases)); while it is off nothing is asked of the
Git host for these documents, and what was found stays.

## Checking against the company's standards

The side panel's section **Standards** says which of the organisation's rules the document breaks, when the organisation
checks its designs ([standards.md](standards.md)).

## Linking a document to its code with the agent

The built-in skill **Link design to code** (BRN-3, [skills.md](skills.md#link-design-to-code)) links a spec's design, a
system design document or a feature document to the code that implements it, as suggestions a person accepts:

1. It reads the document and its links: the links people wrote are kept, and no path one of them points at is
   suggested again.
2. It checks the [code index](../cloud/code-index.md) with `get_code_index_status`, and stops with the reason when no
   repository is connected or none is indexed. When only some are, it goes on with those and names the others at the
   end, with the reason.
3. For each part the document names (a module, a service, a function of its interface, a module it is used by), it
   finds the folder and the main files that implement it in the repository's checkout: not every file of the folder
   (no helper the document does not name, no `index.ts` that only re-exports, no generated code), a test only from a
   Tests section, only paths it has seen, and at most 20 new links an answer.
4. It suggests `#[[folder:…]]` and `#[[file:…]]` references (in a project with several repositories, each with the name
   of the repository its file is in): in place of the line of guidance of the section for code
   (Where it lives in a module design, or a section named Code), or right after the words that name the part. It
   never suggests a delete, or a replace of a passage that holds a link someone wrote.
5. It ends with what it linked for each part, and what it found no code for.

A line of guidance replaced whole (a paragraph all in italics) gives way to plain text: the accepted line is the
section's text, not more guidance; text replaced inside a sentence keeps its formatting. Once accepted, each link is
checked like any other ([Checking code links](#checking-code-links)) and shows `ok` while its path is on the default
branch. The skill's rubric is `packages/spec-model/src/skills/rubrics/link-design-to-code.rubric.md`, on the fixture
project `brownfield-billing` and its repository `billing-demo`.

## Finding a path

`GET …/spec-projects/:projectId/repositories/:repositoryId/paths?q=…` searches the files and folders of one of the
project's connected repositories at its default branch head, for anyone who can view the project. It answers the 50
best matches, best first: a file or folder whose name starts with the last word of the query (`billing inv` finds
`src/billing/invoice.ts` first), then the shorter name, then the app's fuzzy match. A query is 1 to 200 characters.
The file list is the one the link checks read, and the branch head is asked at most every 30 seconds while someone
types. Another project's repository answers 404.

## Code coverage

How much of the code the documents already describe, counted from their code links only (BRN-2): never by reading the
code. `GET …/spec-projects/:projectId/code-coverage` answers it for anyone who can view the project, the Design page
shows it, and the agent reads the same answer with the MCP tool [`get_code_coverage`](mcp.md#get_code_coverage), so a
reverse engineering run can leave out what is covered and name what is not.

- **The files counted** are, for each connected repository, the files the [code index](../cloud/code-index.md) takes at
  its default branch head: text files of a known kind, at most 4 MB of source code and 512 KB of anything else, outside dependency, VCS and generated folders
  (`node_modules`, `.git`, `.nexgile` …), without lock files, and without the copied libraries and generated files
  someone committed ([which files are the repository's own code](../cloud/code-index.md#which-files-are-the-repositorys-own-code)).
  The index's own list is kept by each workspace, so the same rules are applied to the branch's file list, the one the
  link checks read, with the repository's `.gitattributes` and `.nexgileignore`. The
  project's own documents are not code: files under the repository's specs and steering folders, and the file of each
  system design document bound to it, are not counted.
- **The files not counted** (CIX-1) each have one reason: the code index's
  ([what is left out](../cloud/code-index.md#what-is-left-out)), or `project_document` for the project's own documents
  above, or `tests` for tests and what belongs to them (DBR-7): a test documents nothing by itself, and the rules it says are named
  as evidence of a feature ([rule-evidence.md](rule-evidence.md#a-test-as-evidence)). The answer has them as `leftOut`: how many, and rows of a `reason`, a `label` (an extension or a folder) and
  its `files`, at most 40; counted and left out together are the branch's files. Coverage
  reads no file's text: a file that only its first lines or its bytes rule out is left out once a cloud workspace of the
  repository has indexed it and its runner has said so. `manyUnknown` is true when
  more than 5 % of the repository's files are of an unknown type: the share then says less than it seems.
  Files that count but that the search reads as plain text only, because they are damaged (CIX-8, CIX-10), and assembler, of which only the names are read (CIX-6), are in `leftOut.asText` by
  their type.
  `GET …/code-coverage/left-out?repositoryId=&reason=&label=` names the files of one row, the first 200 by path, to
  whoever can view the project; it answers 403 `feature_disabled` while `specs.repo_sync` is off.
- **Submodules** (RPO-11) are other repositories, so their files count there and not here. Each repository of the answer that has some
  names them as `submodules`: the folder, the repository and whether it is read, else why not
  ([the states](../cloud/code-index.md#submodules)). The panel lists the ones that are not read, with **Connect** for an
  Admin of the project beside each one that is only not connected. A file kept in Git LFS is under `too_large`, with the label `Git LFS`.
- **What the project decides** (CIX-5). An Admin counts a folder the rules leave out, or leaves another one out, in
  the project's settings ([Folders that are not counted](repository.md#folders-that-are-not-counted)); the next read of
  the coverage has it.
- **Of a release** (RPO-10). `?release=<id>`, or **Code to count** in the panel, counts the documents
  [about that release](#a-document-about-a-release) against the files at the commit it names in each repository. The answer then has `release`, and for
  each repository what the release names there. Without it, these documents are not counted. On GitLab at most 100 calls read a
  release's list (10,000 files); a larger one says that only a part was listed. The agent's tool counts today's code only.
- **When a figure changes.** A repository that was connected before copied libraries and generated files were left out
  has a smaller number of files now. The panel says so once, "3 folders are no longer counted: …", with the address of
  the setting. **Got it** (Admins) or a choice in the setting puts the note away for everyone. The answer has it as
  `newlyLeftOut` (`folders`, `files`), null when there is nothing to say.
- **A file is covered** when a code link of a live document of the project (any kind; not deleted, not in a deleted
  spec) names it, or names a folder above it. A line anchor covers the whole file. A link to a path that is not on the
  branch covers nothing, and a document counts when its links cover at least one file. Each link counts
  for the repository it points into: the one it names, else a system design document's own or the project's first one.
- **Folders** are summarised two levels deep (`src`, then `src/billing`), each with its files and covered files, at
  most 500 rows a repository (the top-level folders first). **Not covered** names each top-level folder with no covered
  file, and each second-level folder with none inside a top-level folder that has some, at most 200.
- **When it cannot count.** While the `specs.repo_sync` kill switch is off for the organisation, coverage is paused
  (nothing is read from a Git host). A repository that cannot be read says why (its host not answering, its rate
  limit, the App suspended or uninstalled, a credential that is refused or may not read, the repository or branch
  gone, its list of files still being read for the first time) beside the others, which are still counted; a
  repository on a host that is not read, such as a generic Git server, is not counted. A project without a repository has nothing to cover.
- **On GitLab** the list of files does not tell how large a file is, so a file over the size limit counts until a workspace has indexed the repository, and **Show files**
  gives no sizes.
- The branch head is asked at most every 30 seconds and its file list is kept, so a push shows within a
  minute (while GitLab's list of a new commit is read, the figure is of the commit before, which it names); a new link shows as soon as its document is saved. 30 reads a minute per person, for each of the two routes.

## In the web app

**Designs** (`/o/<org>/specs/<KEY>/design`) opens with [the map of the system](#the-map-of-the-system)
(MAP-2, `apps/web/src/specs/design-map/`). At the left stands what there is: the whole system, the parts that run, the pieces that
several parts use, the designs of the features, the decisions, and what must not be touched. The pages about the whole
system, such as the overview, stand below **Whole system**.

- **Map, List, Text.** The picture and the list are made from the same answer, so they say the same: the same boxes in the
  same order, with their lines, what is known of the code, and their arrows. In a window of less than 768 pixels, and with
  text of twice the size, the list comes first. **Text** is the documents behind it: of the whole system the lists below, of an open part
  its own document.
- **Two of one name** are told apart by the short name of their document: "Checkout service" and "Checkout service (…-2)", on the
  map, in the list, at the left and where an arrow is drawn. The form that changes a box has its name as it is written.
- **At most 12 boxes** on a level. Of more, those with the fewest arrows are joined, each kind into one box with a number ("9 more
  services"), and a press shows them. What several parts share is joined first, so that what runs is seen without a press as long as
  there is room. A box that differs from the code, or that somebody works on, is joined last; a group says how many in it differ.
- **State, Work, Tests, Changes** (MAP-3): a switch under the picture and over the list says which of [the four](#what-each-box-says) the
  boxes show, one at a time, and under it what each word on the map means. Each state has a border of its own too, so that they are told
  apart without colour. It is in the address (`?show=work`), and on paper the meanings stand under the map. In a narrow window the list
  begins at the top: the switch stays at the lower end of the window, and the meanings stand after the list.
- **Features** (DGN-4) stands first in this switch and is what the map shows first where a feature is written. Each box has the
  [features that live on it](#the-features-on-the-map) as small marks, in at most three rows, those with something open first: orange with a dot for a flag or for work that is
  planned or being done, teal for one with nothing open. What has no room is one mark with a number ("6 more"), and a press on it lists all of them. A closed part has those of its
  pieces too, a group those of all that it joins. The boxes say then only that their text and the code differ. The bar says how many features are placed.
  - **A press on a mark** looks at the feature: its parts and the arrows between them stay strong, the others step back, and numbers at the boxes show the way of a request
    where its design says one. Under the picture a card says where it lives and what says so, with its flags, work, tests, design and lines of code, each one press away, and
    the way to its page. Of a design that nobody wrote yet it has [the place](features.md#how-a-feature-works-inside). None of its parts is joined with others while one looks. A second press, the cross or Escape shows all again.
  - **A press on a part** marks it, or opens it when it has pieces, and the card has its text, features, flags, work, tests and code with their numbers.
  - **Say where it lives**, for whoever may edit the page: carry the mark with the mouse to another part, or from the line under the picture that has the features that are not on the map yet; or tick
    the parts in a list, which is also the way with the keys and with a finger (a finger moves the map). A note says what changed, with **Undo**.
  - The list has the features under each row, the text a section "What lives where" (the documents below it wait for it a moment, so that nothing
    moves), and the picture that is saved or printed the same marks.
  - When the features cannot be read, the parts are there with a note and Retry; when they take longer than a moment, the parts are drawn before them.
- **On a phone** the bar has the name of the page and one menu, with Map, List and Text, what can be taken away, and **Update from the code**.
- **A sign on the corner of a box** says that somebody works on it: a press opens the item, or, of several, the page of the box with
  all of them. In the list the items stand under their row.
- **The line at the lower end** has what is most important on the level, with its button: a difference that waits, with what each side
  says ("The design: midnight · The code: 03:10") and **Decide the difference** for those who may (with **Read why** when something
  that must not be touched stands at the same box), else a place that is not in the code, else
  [what must not be touched](oddities.md#do-not-touch).
- **A press** on a part opens it in place with its pieces; on anything else it opens its page beside the map: its text, its code (each
  place with whether it is there), the work and the tests connected to it, and its arrows. The open part has the same on a card over
  the picture. The path in the bar ("Whole system / Checkout service") and Back lead out of it.
- **Moving and zooming:** drag, the wheel or two fingers move the map; Ctrl with the wheel, pinching, + and − change its size; **Fit** or 0
  shows all of it. Tab and the arrow keys go from box to box as the map is read, Enter opens. A box says its name, its line, what is
  known of it, its kind and its arrows to a screen reader.
- **The place is the address:** `?part=<box>&more=<groups>&at=<x>,<y>,<zoom>&show=work|tests|changes&view=map|list|text&sheet=box:<what>:<box>`. A link, a reload and
  a second tab show the same. With the features also `feature=<id>`, `on=<box>` for the card of a part, `show=state`, and `sheet=lives:<what>:<feature>`.
- **Changes** of somebody else, such as another name of a part, come by themselves; what is open stays open.
- **Forms:** whoever may suggest gets **+** (new part, piece, arrow) and **Change its words** on the page of a box. What they write is an
  edit or a suggestion, as [above](#what-is-written-on-the-map). A Viewer has none of them.
  The map has at most 160 characters of a long first sentence, and the form says so: another line takes the place of the whole sentence, so one that still
  ends with "…" is not taken.
- **Take it along:** as a picture (PNG), or printed on one page of A4. Both are on light paper.
- **No design yet:** read it from the code, start with a photo of a drawing on paper (it goes to the agent, with a request to
  suggest the parts), or write the first part down.

**The documents** (the view Text of the whole system) stand in lists: by
scope (Overview, Service, Module, **By feature** once there is one, then each category by name and **No category**), then the decision log and the
components and data models of the registry; each document with its title, how many of its code links were found,
missing or not checked yet, when they were last checked, and Show links (its links, each with its status). **New
design document** asks for the scope (which picks the template; each category is offered as one, and **Feature**, with a choice of the features that have no
design yet), a name, a title,
the repository (when one is connected) and the export path (the default is shown). A document opens at
`…/design/<name>`, in the same editor as specs.

**Documents and code in step.** While design documents link code and no automation compares the pushes with them, a line
above the documents says so to the people who may change that (Editors and up): **Turn on** shows what **Detect code
drift** does and costs, then turns it on; **Not now** hides the line for the project for 60 days
([drift-checks.md](drift-checks.md#the-offer-to-turn-it-on)).

**Diagrams.** A ```` ```mermaid ```` fence is drawn as wide as the text. **Show code** brings its text beside the drawing, or above it
on narrow screens, and the drawing follows as you type (300 ms after the last key). Flowcharts, sequence, class, state, entity-relationship and XY charts are drawn; any
other type (a gantt, a pie) says it has no preview. While the text has an error, the last drawing stays and the error
is shown under it. A line that could not be read is not in the drawing and is named under it. A fence over 50 KB is not
drawn, and one that takes more than 5 seconds is given up: the page goes on meanwhile, because a thread of its own draws.
The drawing is cleaned before it is shown (no script, `foreignObject`, event attribute, `javascript:` address or address
outside), and the fence is stored exactly as typed.

**Show large** opens the drawing over the page: **+** and **−** (also as keys, or Ctrl with the wheel) make it larger and
smaller, **Fit to the window** (0) shows all of it, **Copy as text** copies the text of the fence, and **Save as picture**
downloads it as a PNG on light paper. Escape closes it.

The text of a fence stands there by itself when the caret is in it, when nothing could be drawn and when somebody commented on it. It
stays until you press **Hide code**. A screen reader reads it in any case.

**Links in the editor.** **Ctrl+Alt+K** (Cmd+Option+K on a Mac), or **Link to code** in the document's menu (under **Add to the text**) or at selected text,
opens the path picker: it searches the repository's files and folders as you type, and the one chosen becomes a
relative link from the document's own file, as the repository and GitHub read it (from the repository root while the
document has no file). RPO-1: in a project with more than one repository it first asks **Repository**, the document's
own chosen; a path of another one goes in as a reference that names it (`#[[file:acme/api//src/orders.ts]]`), at the
cursor or in brackets after the selected text. Link to a design document picks a system design document the same way.
After a check, a code link found on the default branch gets a file mark, and a missing one "Not on main at
`<commit>`". In a spec's `design.md`, a missing link under **Modules and Files** says **New file** instead: that
section names the files the feature adds. A link into a repository the project does not connect says **Not connected
to this project**. While the document is only read, a press on a link opens what it leads to: the code on the page of its Git host, in a new
tab, at the commit the check found it at and at the lines the link names (before the first check, on the default
branch); another document on its own page, at the heading the link names. While you write, a press puts the cursor into the words, and
**Ctrl** (Cmd on a Mac) with a press opens the link in a new tab; the file mark beside a found link opens the file too. An earlier version and a
variant open their links the same way. A link that leads nowhere says why: the file was not found, the repository is not
connected, or the link was only just written. An address that is not safe to open (`javascript:`, `data:` …) stays text everywhere: in the
editor, the sections **Code** and **Linked from**, and the Design page; it is stored as written.

**The side panel** of every document has a section **Code** (the check's state, when it last ran, the state of each other
repository its links name, Check again, and each link, which opens its code or its document, with its repository when it names one and its status) and a
section **Linked from** (the documents whose links point here). A spec's `design.md` also has a section **Design level**: the
level the document is written at, read from its headings; **Add low-level sections** adds the `##` headings of the
low-level template it lacks, at its end in the template's order, as one change (one suggestion in Suggesting); **Add
to Affects** picks a system design document and links it at the end of the `## Affects` section, which is added when
there is none. The spec's own design level is still its setting.

**Code coverage.** Under the lists, the **Code coverage** panel has, for each connected repository, how many of its
files are covered and by how many documents (the percentage is rounded down, so 100% means every file), a bar, the
commit counted, what is not counted, a table of folders (the files at the root, each top-level folder and its folders, with covered, files
and share) and the folders nothing covers, by name. What is not counted stands under the bar (CIX-1): "412 files are not counted:",
then a line for each reason and extension or folder ("300 .xyz (unknown type)", "100 in node_modules (downloaded
libraries)"), the six largest until you press **Show more reasons**, each with **Show files**, which names the first 200.
When many files are of a type the search cannot read, a note beside the share says so. A repository with nothing the
search can read says "0 files counted, 40 of unknown type.", not a percentage. All files of a large repository are
counted, also those the code search has no room for (RPO-6): then the panel says "The code search has 42,000 of 90,000
files, chosen by area:" with the folders that come first, and links an Admin to
[the setting](repository.md#folders-to-index-first). **Refresh** reads it again; the page reads it when it opens.

**New code.** Between the documents and the components, **New code** lists by folder what came to the repositories and no
document links, with **Write its document**, **Link to a document** and **Leave out** (RPO-8): see
[new-code.md](new-code.md). What changed in code that is linked already is **What changed?** on the Features page:
[feature-rechecks.md](feature-rechecks.md).

**Link to code with agent.** In the menu of a spec's design, a system design document and a feature document, for
a person of the project who may suggest changes to it (Commenter and up; not on a document only shared with them),
while Ask the agent, the agent's writes and its skills are on (`specs.agent_chat`, `specs.agent_writes`,
`specs.agent_chat_skills`). It opens the agent on a new chat about the document with the request filled in ("Link this
document to the code that implements it: …") and the project's copy of **Link design to code** chosen; nothing is
sent until the person sends it, with what they add. A project without its copy gets the request alone (**Add built-in
skill** on the Skills page brings the copy back). Beside it, **Link to code** is the path picker for one link by hand.

**What is left to build.** Right after it, in the menu of a spec's design and of a feature document, for a person
of the project who may write work items (Editor and up), while the same three switches are on. It opens the agent on a
new chat about the document with the request filled in ("What is left to build of this document? …") and the
project's copy of **What is left to build** chosen ([skills.md](skills.md#what-is-left-to-build)): the agent lists the
parts the code already builds with their files and proposes work items only for the rest.

## Limits

- 1,000 system design documents a project, without the deleted ones. From 900 on the design map says how much room is left
  ([features.md](features.md#how-much-room-a-project-has)).
- 256 KB of Markdown each, like product and steering documents.
- 1,000 links a document; a link over 2,048 characters is not kept.
- 500 code links checked a document; the rest stay `unchecked`.
- 6 "Check again" requests, 60 path searches and 30 code coverage reads a minute per person (429 `rate_limited` with
  `Retry-After`).
- Code coverage: 50 repositories (with more of them it says how many it did not count), 500 folders and 200 uncovered folders
  a repository, 40 rows of files not counted, and the first 200 files of a row.
- A Mermaid fence over 50 KB is not drawn, and a drawing has 5 seconds, wherever it stands.
- A ```` ```component ````, ```` ```model ```` or ```` ```integration ```` block: 20,000 characters (a longer one is not read), a name of at most
  64 characters, a text of at most 2,000, 100 entries in a list and 200 fields in a model. The registry keeps the first
  200 blocks of each document and lists at most 5,000 blocks a project. A block names the first 20 components that use
  it.
- The map: 1,000 boxes and 5,000 arrows (then `truncated` is true), 500 decisions, marks and designs of features each, 500 differences, and the first 5 items
  of a box beside their number.
- 50 design categories a project; a name of at most 60 characters and a starting text of at most 20,000.
