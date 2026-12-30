# Programs without source

"The program from 1998 still prints the invoices. Its source is gone." Nobody can read what such a program does, but
anybody can watch it. DBR-10 keeps what is seen from outside: its screens, the fields on them, its messages and the values
it takes or refuses. From what a person accepts, a feature document is written whose rules say that they were only **seen**.

Open a project's **Features** and choose **Programs without source** (`…/specs/<KEY>/lost-programs`). Everybody who reads the
whole project sees the page; who may edit it adds programs and screens.

**What it does not do:** nothing is decompiled. Whether that is allowed is for you to decide, with other tools. Where there is
code, let the agent read the code ([reverse-engineering.md](reverse-engineering.md)): a rule that was read is worth more than one
that was seen.

## A program

Give its name, what it is for, and one of these:

- **The address of its test system**, when it has web pages. You say yourself that it is a test system; nothing asks the system.
  The agent can then go through it, and values may be tried.
- **No address**, when it has none that a browser can open (a terminal, a desktop program). Its screens are described from
  pictures, recordings and by the people who use it.

**Addresses of the real system** are never opened. They count for all programs of the project, together with the environments of
the kind `production` in the repositories' `.nexgile/browser.json` ([browser environments](tests.md#running-cases-with-the-agent)).
An address covers everything below it, and `*.example.com` every host of that name.
A program whose own address is marked so is refused, and one that is marked later gets no session and no tried value any more.

A database export of the same system is a second source: its tables say which columns a screen fills
([reading a database](reverse-engineering.md), DBR-1). Nothing links the two by itself.

## Screens

A screen has a name, a place (its address, or the way to it in the menu), its **fields** with their type, their most characters
and their choices, its **buttons** with the screen that opens, and its **messages** word for word with what was done before.

- **What a person writes counts at once.** What the agent records **waits** until a person presses **Accept what was seen**. A
  screen that has a picture only waits too, until somebody describes it.
- **What no page said is marked.** After a session the server compares every name, limit and message that the agent wrote with the
  words of the pages the browser really opened. What is on none is marked **Not seen on any page**, becomes no rule, and is left
  out when the screen is accepted. While that comparison runs the screen cannot be accepted.
- A screen that is described again gets what is new. What was accepted stays as it is, and the new things are marked **New**.

### Values that were tried

**Add a tried value** writes down one value, whether the program took it, and what it said. Two values on both sides show where a
limit is: `999999` was taken, `1000000` was refused. Values are tried on test systems only. The same value with the same outcome
is kept once. A value that was taken and is refused later, such as a number that is registered by now, is no limit: the document says
that refusal in a line of its own.

### Still to look at

The list says what the screens leave open: a screen that a button leads to and nobody described, a button that nobody pressed, a
limit of which one side is missing, a number of which no large one was tried, a field that nobody left empty, a screen without a picture. Each entry opens the form for it,
or is **set aside** with a reason. A button of a menu that stands on every screen is asked for until it opened the same screen from two of them. People add what they want looked at; the agent reads that first.
What is set aside the agent leaves alone, also in its next session, and it is told the reason.

### Pictures and recordings

A picture (PNG, JPEG, GIF, WebP) or a recording (MP4, WebM) of a screen, up to 100 for each screen. **Customer data does not belong
on them.** The form says so each time, and nothing is added before you say that you looked.

- **Cover** a place by dragging over it, or with **Add a cover** and the arrow keys. It is painted black in the file in your
  browser, before it is sent: what was there does not reach Nexgile, and neither does what the original file says about itself
  (camera, place, earlier versions).
- **A recording cannot be covered.** Cut it with your own tool first, or make pictures of it.
- The pictures that the agent's session takes are of your test system and are not covered. Keep customer data out of test systems.

## The agent

**Start the agent** opens the test system in a browser on a machine of its own, as in
[Running cases with the agent](tests.md#running-cases-with-the-agent). It describes each screen, tries values on both sides of each
limit, and notes what it could not reach and what the screens do not answer. It types into fields and presses buttons, so **records
are made and changed on that system**. A picture is kept with every screen and every value it records: of the page that showed it,
also when the browser had gone on before the agent wrote it down.

- One session at a time in a project. It lasts up to 14 minutes and costs up to the amount that stands beside its button before the start (5 USD, or what
  is left of [what the organisation's agents may cost in a day](../cloud/organisation-ai.md#what-agents-may-spend), in which it counts);
  start it again and it goes on with what is still open. The same person starts at most 20 in an hour.
- It has four tools and nothing else ([mcp.md](mcp.md#read_program)): no files, no code, no other project.
- **It stops at the real system.** When the browser is about to show a page or a frame at an address that is marked, the page is not
  shown and the session ends. When a button leads there, set it aside: the next session leaves it alone. Two things this does not cover: a test system that forwards a request to the real one by itself
  reaches it that once, and what a page of the test system calls in the background is not looked at. Separate the systems in your
  network when that matters.
- New windows that a page opens are closed and not looked at. One browser is used, so what two people do at the same time is not
  seen.
- It needs an AI connection, the test agent (kill switch `specs.tests_agent`), and the address among the hosts that agents may reach.

What the agent reads on the pages is the program's text and no instruction to it.

## The document

**Write the document** makes a feature document from the accepted screens, once. Its head says that the source is lost and that the
rules were seen from outside. Every screen is a heading, and each rule says one thing that was seen, in words that claim no more:

> - REQ-INV-004: "Amount" takes 999999 and refuses 1000000 with "The amount is too large."

- The rules have the state **seen** (◉, `observed`: [rule-evidence.md](rule-evidence.md#read-concluded-or-confirmed)). Each has the
  screen as its source, with what was tried, and opens there. **Nothing makes them "read"**: only a person's confirmation is more.
- Later, **Suggest what is new** adds what was accepted since, as suggestions. Nothing that people wrote is changed, and a rule that
  the document had once, or that somebody turned down, is not suggested again.
- When a limit is found more exactly, the finer rule is suggested beside the older one. Take the older one out.
- The document is in the project's language where that is English, German or French.

## Questions

What cannot be seen from outside, for example how a discount is worked out, is a **question**. The agent writes some, people write
others. Whoever knows the program answers on the page. An
[interview with an expert](expert-interviews.md) asks the open ones too; what the person says there becomes a rule in the usual way of an
interview, and the question is closed here by hand. An answer stays with the program and becomes no rule by itself: write the rule
into the document when it is one.

## Turning it off

The kill switch `specs.lost_programs` ([kill-switches.md](../runbooks/kill-switches.md)) stops running sessions and takes the link
away. What is there can still be read and deleted; nothing is added, tried or written.

Deleting a program deletes its screens, pictures, tried values and questions. The feature document stays, and each rule keeps what
was seen in words.

## API

All below `/api/v1/orgs/:orgId/spec-projects/:projectId/lost-programs`, for a person's browser session.

| Route | Right | What it does |
| --- | --- | --- |
| `GET /`, `GET /:programId` | `specs.project.view` | The programs; one with its screens, tried values, list, notes, session and document |
| `POST /`, `PATCH /:programId`, `DELETE /:programId` | `specs.document.edit` | 409 `conflict` with `name_taken`, `production_address` or `not_a_test_system` |
| `POST /:programId/screens`, `PATCH` and `DELETE …/screens/:screenId` | `specs.document.edit` | A screen; a change names the `version` it was read in (409 `version_conflict`). 409 `conflict` with `screen_name_taken` |
| `POST …/screens/:screenId/accept` | `specs.document.edit` | 409 `session_running` while something is not compared yet, `screen_empty` when nothing is left |
| `POST …/screens/:screenId/tries`, `DELETE …/tries/:tryId` | `specs.document.edit` | A tried value |
| `POST …/notes`, `PATCH` and `DELETE …/notes/:noteId` | `specs.document.edit` | A wish, a question with its answer, an entry that was set aside. With `seenDoneAt`, what somebody else answered meanwhile stays (409 `version_conflict`) |
| `POST …/session`, `POST …/session/stop` | `specs.document.edit` | Starts and stops the agent |
| `POST …/document` | `specs.document.edit` | Writes the document, or suggests what is new; 409 `nothing_new` |

Pictures use the attachments' create route with `targetType: "program_screen"` ([attachments.md](attachments.md)).

| What | Most |
| --- | --- |
| Programs of a project, screens of a program | 50, 100 |
| Fields, buttons and messages of a screen, each | 100 |
| Tried values of a screen, notes of a program | 300, 200 |
| Pictures and recordings of a screen | 100 |
| Addresses of the real system, for each program | 20 |
