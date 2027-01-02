# Search in Specs

SPC-14 (#458). One search over a project's or an organisation's spec documents, product, steering and system design
documents, comments, work items, test cases and open points, showing only what the person may read. Until decision D7 is taken it runs on
PostgreSQL 16 full-text search in the platform's own database, with no separate search service.

The index landed with M1; the query, the API and the MCP tool with M2; the search box and page with M3 (below).

## What is searched

| Searched | How it is cut | Opens at |
|---|---|---|
| Spec documents (requirements, bugfix, design, tasks) and product, steering and system design documents | Top-level blocks (SPC-15's `splitSpecBlocks`) grouped under their nearest heading, at most 2,000 characters a chunk; a longer block is cut at line ends | The section: its heading path (such as "Requirement 2 > Acceptance Criteria") and the block it starts at (its number among the document's top-level blocks, from 0, as the editor counts them); a task list also keeps its first task's id |
| The number of a criterion typed alone, `AC-CHK-003.2` or `CHK-003.2` (DPH-1) | Nothing: the number is counted and stands in no text, so the passages that name its requirement lead to the document, whose text is read | The criterion (`?place=`), before everything else that was found, in a spec and on the page of a feature |
| API contracts (DSI-1) | One chunk for the file (its name, title, version, description, servers and groups), one for each route or channel, and one for each component; a longer one is cut at 2,000 characters | A route or channel: open in the contract's Read view (`?view=read&route=`). A component: its line in the source text (`?component=`). The file: the contract |
| Comments | One chunk per comment: its body, with mentions written as `@Name`, then the quote of its thread | The thread (resolved threads stay searchable, marked resolved) |
| Work items | One chunk per item: key, title, purpose, acceptance lines, out of scope and label names | The item |
| Test cases (TST-1) | One chunk per case: its key (`TC-2`) and title; typing a key finds that case first | The case |
| Open points (REG-1) | One chunk per point: its key (`OP-12`), title, note and decision with its reason; never what a side says, which not everyone may read | The point |

| Messages of Feedback (EAS-5) | One chunk per message: its key (`FB-7`), title and text | The message |

Messages are found by the [search with a tab for each kind](#one-search-with-a-tab-for-each-kind) only.

The document's title (an H1 that opens it) is not part of a heading path: it is the result's title. Front matter and
fenced code are indexed as text. HTML comments (`<!-- … -->`) are not.

A heading path has the headings' words without Markdown's marks. A name in it stays whole, with or without code marks:
`TENANT_USAGE_EXPORT`, `customer_orders`.

**Of an API contract** the words that people wrote are searched, and the names that callers use, not its JSON or YAML: a
route by its method, path, summary, description, operation id, tags, parameters, headers and answers; a component by its name, its
description, and its fields with their descriptions and allowed values. What a `$ref` leads to counts with its name
there, and with everything it says at the component itself. So `/api/orders/{id}`, `refundOrder`, `RefundReceipt` and
`voucherNumber` are each found where they are written, and `schema` or `required` finds no contract. Examples,
security schemes and extensions (`x-…`) are left out, and so is what comes after the first 5,000 parts. A text that cannot be read as
a contract (a mistake in its YAML), or not within 10 seconds, is searched as it is written until it can.

**Things found by their name** (`specs/search/named.ts`). A project holds more than these. For a signed-in person the search also
finds, by their names and keys only, these fifteen kinds, and each leads to its own page:

| Found | Its key |
|---|---|
| Projects | `SHOP` |
| Pages, files and drawings of Knowledge; also the organisation's own files | none |
| Feedback and its themes | `FB-12`, `THM-3` |
| Change requests, bugs that testers wrote down | `CR-2`, `BUG-4` |
| Releases and baselines (one that is only planned leads to its line in the list), phases of the roadmap | none |
| Runs of tests, automations, sets of questions | none |
| Requests between projects, urgent fixes, differences between code and text | none |

- Every typed word must begin a word of the name, in any order, with or without accents, capitals and quotes; "winter rel" finds
  "Winter release". A key is found as people type it: `FB-7`, `fb 7`, `fb7`. Fewer than three letters (two in a script without
  spaces) find only a key.
- The exact name or key comes first, then the shortest name; at most five of a kind and twenty in all. Of feedback, which an
  application can send without limit, the names of the newest 20,000 are read, and every key.
- They are left out where they cannot be meant: with a filter other than `project:`, with a place, on a further page, and for a token
  or an agent (the API's `named` is there only for a signed-in person; an agent has a tool for each of these).
- A person finds what the page itself would show them: only projects they can view, only files of Knowledge they may read, no
  drawing that somebody else has not kept yet, and nothing of a page that an operator has switched off.

Not searched:

- old versions of a document (SPC-06), and text that exists only in a pending suggestion (SPC-02's Markdown leaves
  pending suggestions out, as SPC-04 says; accepted, the text is indexed with the next revision);
- the text of the knowledge base, of feedback and of the other things found by their name (their own pages search it: when nothing is found,
  the page of the search links to Knowledge and Feedback with the same words), code and chat history (SAG-02, SAG-07);
- people, and the pages and settings of the app;
- comments on a work item (SPC-10's item comments) and pull request links;
- anything deleted, including a spec or document in its 30 days before the purge.

Search is by words, not by meaning. There is no semantic or vector search.

## Words and languages

Each chunk's `tsvector` has three parts (proposed for D7):

- the heading path with the `simple` configuration, weighted A, so a heading match ranks above a body match;
- the text with the configuration of the language it is written in, weighted B, which finds the other forms of a word:
  "locked" finds "locks the account", "Rechnung" finds "Rechnungen" and "facture" finds "factures";
- the text with the `simple` configuration, weighted C, which keeps every word as written, in any language and
  script. A code such as "RE-2024-17" is found whatever the language around it.

A language's stop words ("the", "and", "of"; "der", "und") are dropped by its own part, as PostgreSQL does.

**The language of a text** (LNG-2) is told from the text itself, on our own servers, for each chunk: English, German,
French, Spanish, Italian, Dutch, Portuguese, Japanese, Chinese, Korean and Thai
(`packages/spec-model/src/text-language.ts`). The same rules serve the knowledge search
([knowledge.md](knowledge.md#languages)).

- A chunk of at least 200 characters has its own language, so a document with an English and a German half is found in
  both. A shorter one, or one whose language is not clear, is read with the languages of its document too.
- When nothing tells the language, a short text is read as English and in the other languages the organisation writes
  in. Languages that are not on the list are read as English, as they always were: their words are found as written.
  A close relative of a listed language can be taken for it (Afrikaans for Dutch, Galician for Portuguese).
- **Chinese, Japanese, Korean and Thai** are written without spaces, or with words glued together. Their characters are
  indexed in overlapping pairs, so 請求書 is found in the middle of a sentence; every pair of the question must follow the
  one before it. One character alone finds the texts that hold it. Full-width letters and digits (ＡＰＩ２) are read as
  API2, and half-width katakana as full-width.
- **A word that looks the same is the same word**, though the text has it in other characters than people type: with a
  soft hyphen inside (Word and web pages mark with it where a line may break), with letters written apart ("U" and two
  dots, from a Mac), with "fi" or "ffl" as one character, or with a hyphen that does not break (ERR‑4711). A text that
  was indexed before 26 December 2026 is found so from its next change on, a file from its next version on.
- **A word is found with and without its accents** (`text-search/accents.ts`). "cafe" finds "Café" and "prelevement"
  finds "prélèvement": a chunk also holds its accented words in base letters. "Größe" finds "Grosse" and "GROESSE", which old
  tables and programs write: the question asks for each way. "Groesse" finds "Größe" in an organisation that has texts in
  German; elsewhere "ue" and "oe" stay the two letters they are ("value"). An excluded word (`-Größe`) is left out in
  each form. A word inside a longer one is not found by itself ("Genehmigung" in "Verkehrsgenehmigung"). A text that was
  indexed before 29 December 2026 is found by "cafe" from its next change on, a file from its next version on; the
  umlauts are found at once.
- A question is asked in every language the organisation's texts use, each chunk in its own. A chunk that matches in two
  languages comes once.
- English texts without an accent, and an organisation that writes only English, are indexed, asked and ranked exactly as
  before.
- Chunks written before LNG-2 are read again by a job after the deploy (about 2,000 a second on a laptop-sized machine);
  searches go on meanwhile and find a chunk as before until it has been read.
- An operator can go back to English rules for everything with the kill switch `specs.search_languages`.

## Searching

What a person types is read in two parts: the filters, then the words.

- **Words** are read as a web search (PostgreSQL's `websearch_to_tsquery`, with a language's and the `simple`
  configuration or-ed, so stemmed words and words as written both count): every word must match (see **Not all of the words** for when none does); `"lock the account"`
  is a phrase; `or` between words gives alternatives; `-email` leaves out chunks with the word, in any of its forms. Every character is
  text: nothing typed is ever a syntax error. A query with no word to search for (only stop words such as "the and of",
  punctuation, emoji, or only excluded words) finds nothing, without searching.
- **The last word may be half typed.** When nothing holds all of the words, the last one is read as the beginning of a word: "total is
  wro" finds "The total is wrong". A phrase, an excluded word and a single letter are not.
- **A mistyped word** (`specs/search/instead.ts`). When still nothing is found, a signed-in person is offered the search that was
  probably meant: "invoise" gets **Did you mean “invoice”?** The words come from the names and titles in the projects that the person can view, with
  one letter apart for a word of four to seven letters and two for a longer one (two neighbours that changed places count as one). It is
  offered only when it finds something, and never searched by itself. The search with a tab for each kind (EAS-5) also offers it when another
  word of the query stands in no title: "delivry free" gets “delivery free”.
- **Not all of the words.** When nothing holds all of the words, the search shows what holds the most of them, and says so above the
  results: "contract ends because nobody pays" finds the passage that says "A contract ends when an invoice stays open". At least two of
  the words are there, or one when two or three were typed. A phrase in quotes is always there, and an excluded word never; `or` says itself
  what is enough. Words that say nothing ("because") do not count, and of a longer question the six that say the most are asked for: those
  with a digit, then the longest. The skills that every project is given are left out, unless `kind:skill` asks for them. It comes last: not when something has the words as its name, and not when a mistyped word is the
  reason. It has 1.5 seconds of its own; when that is not enough, the answer is that nothing was found. A program gets it with `partly=true`,
  and reads `partly` in the answer. An agent gets it from `search_specs`, with a sentence that says what it is.
- **A key of a work item** is found without its hyphen and in small letters: `shop 5` finds `SHOP-5` first, then what holds the
  two words.
- **A number of thousands** is found however it is written: `1200`, `1,200`, `1.200`, `"1 200"` and `1'200` find the same
  passages, also inside a phrase. The question asks for each way (`text-search/numbers.ts`); the index stays as it is.
- **Filters** are whole words `key:value` outside quotes. A key repeated gives alternatives (`status:ready
  status:blocked`); different keys all apply. An unknown key or value stays a word.

| Filter | Keeps |
|---|---|
| `in:documents`, `in:comments`, `in:items`, `in:tests`, `in:points` | one kind of result (also `document`, `comment`, `item`, `test`, `point`) |
| `project:NEX` | one project, by key (one the person can view). When the project has [places](places.md), the page then offers them, and a result in a feature says the feature's state in the chosen one (RPL-7) |
| `spec:sign-in` | one spec, by slug: its documents, their comments and its work items |
| `kind:requirements` (`bugfix`, `design`, `tasks`, `feature`, `product`, `steering`, `system_design`, `skill`, `contract`) | documents of that kind and their comments. `kind:design` is every design: a spec's, and the documents of the Design page, which `kind:system_design` keeps alone |
| `status:in_progress` (any work item status, `-` or `_`) | work items in that status |
| `assignee:me` | work items assigned to the person |
| `is:open`, `is:resolved` | comment threads in that state |

Filters that cannot all hold (`in:documents status:done`) find nothing.

**Order.** A work item key typed alone (`NEX-12`) puts that item first; a spec slug typed alone (`sign-in`) puts that
spec's documents first (their opening section is found even when the slug is not in the text). A spec, a feature,
another document of the project (Design, Product, Steering) or an API contract whose name holds every typed word, each from the beginning
of a word on, comes first too: at most three of them, the shortest name first, each with its first passage. So a new
document is found while it is still empty, and an exact name stands above texts that only mention it. With `kind:` only
the project's own documents and the contracts of that kind count, and the built-in skills come first only with `kind:skill`. Then come chunks whose
heading path, or work item title, holds the words, then the rest by `ts_rank_cd` (a heading counts more than the body,
an exact word more than a stemmed one). The skills that every project is given ([built-in skills](skills.md#built-in-skills)) come after all of
these, changed or not: each project has the same forty, and none is what the company wrote about its product. A skill that a team wrote itself
ranks like any document, and `kind:skill` shows skills alone.

**Results.** Each result names where it is and how to open it: its project key, the document's kind and title (and
the spec's title and slug, or the name of a product, steering or system design document), the heading path of a document section, the
thread of a comment (and whether it is resolved), or the item's key and title. The snippet is at most 1,200 characters
from `ts_headline` (two fragments around the matched words): plain text, with the ranges of the matched words as
`marks`, so the web app draws `<mark>` from the ranges and never renders HTML from a document. It calls the document of a
spec "Sign in: Requirements" and leaves out what Markdown writes beside the words: bold, code, the sign of a heading, and the
brackets and the address of a link. In a text without
spaces, and for a question in one, `text-search/highlight.ts` finds the matched characters instead of `ts_headline`, and
takes at most two pieces of the text around them. `url` opens the result
in the web app: the document at the section's block (`?block=`), a contract at its route or component, the document with the thread open
(`?thread=`), or the item.

**Who sees what.** The projects the person can view are read first, in the same transaction (SPC-01's rule:
organisation owners and admins see every live project, other members the organisation-wide ones and those they have a
role on, the view-only organisation role as a viewer), and the search reads only their chunks. Archived projects are
not searched. Nothing is cached: someone removed from a project stops finding it at their next search. A member of
another organisation gets 404 for the organisation's search.

## The search box and the search page

The web app's side is in `apps/web/src/specs/search/`.

**The box** (`SearchBox.tsx`) sits above every Specs page except the search page, which has its own field.
Ctrl+Shift+F (Cmd+Shift+F on macOS) puts the cursor in it from anywhere in Specs, the editor included, and the
document gets no keystroke. The box searches 200 ms after the last key press and shows the first five results, at most three
of them things found by their name, then "See all results". With nothing found, "Did you mean …?" is a line to choose: the list goes on with it. It is a combobox: Down and Up choose a result, Enter opens it, Enter with nothing chosen opens the
search page with the words, and Escape closes the list. The results stay while the words are the same, so Escape and
then Down shows them again without searching.

Below its title, a result names the spec and the section it is in: most specs have a document called "Requirements".
Of two documents of one name each has its short name beside it, "Basket (basket)" and "Basket (basket-2)", and of two things found by
one name that have no key, such as two test runs, each has the day it was last changed.

The box stands in the header of the window on every page of Specs, called **Search everything**
(`HeaderSearch.tsx`), and no page has a search of its own beside it. In a window without the room for it, it is a button that
leads to the page of the search. On a page of a project it looks in this project first; when nothing is there, its last line is
**Search all projects**.

Without the switch, the box stands beside a document, where the same keys bring it, and the bar of every other page of
a project has a button in its place. The button and the keys lead to the page of the search with `project:<KEY>` filled in and the cursor
after it. There the keys mark all that stands in the field.

**The page** (`SearchPage.tsx`) is `/o/:orgSlug/specs/search?q=<words>`. The things found by their name stand first, under
**Found by name**, three of them until somebody asks for all. Below it shows the results in five groups,
Documents, Comments, Work items, Test cases and Open points, each in the order the search ranked them, 50 at a time
("Show more results") up to the API's ten pages. With filters and no word it says that a word is missing. The address keeps the whole query, filters included, so a search can be shared. Typing replaces
the address rather than adding to the history, so Back leaves the page. Back and Forward between two searches of the
page show each one again.

- The filter chips stand for the filter words. Documents, Comments, Work items, Test cases, Open points, Open threads,
  Resolved threads and Assigned to me add or remove `in:documents`, `in:comments`, `in:items`, `in:tests`, `in:points`,
  `is:open`, `is:resolved` and `assignee:me` in the field (in whatever spelling it was typed, such as `in:docs`). Every other filter in the query (`project:`,
  `spec:`, `kind:`, `status:`) gets a chip that removes it.
- Tab reaches the field, the chips and then the first result. Up and Down move between the results, Home and End go to
  the first and last, and Enter opens one.

**Opening a result.** A document result opens the document at `?block=<n>`. The editor waits for the text (at most
30 s), scrolls the section into the middle of the view, and marks the section and the snippet's marked words for 3 s.
On the document already open, it does the same without reloading. A comment result opens the document with its thread
in the Comments panel (`?thread=<id>`). A work item result opens the item's page.

**Snippets** are text and `<mark>` built from the `marks` ranges (`Snippet.tsx`). A range that overlaps another, runs
backwards or goes past the text is dropped, and nothing of a document is read as HTML. In the box, which has two
lines for it, a snippet begins shortly before its first marked word (`fromFirstMark`), so the match is always seen.

**Angle brackets.** PostgreSQL's text search parser reads `<DatePicker>`, `List<Order>` or `<b onmouseover="…">` as
HTML tags: it indexes no word of them, and `ts_headline` leaves them out of a snippet. So the indexer writes U+001F
after each `<` of a chunk's text (`chunking.ts`), which the parser takes for a space in any locale: `DatePicker` and
`Order` are found by their words, and the snippet keeps every character, brackets included. The search reads the
words typed the same way (`<DatePicker>` typed finds it), and `marks.ts` drops U+001F from the snippet, so no answer
carries it. Chunks written before this change are read the old way until a document changes or the rebuild below
runs once.

**Paths, addresses and names with a point.** The parser reads `socialNetwork/src/UserHandler.h` as one word, a file
path, so neither `UserHandler.h` nor `UserHandler` or `src` finds the document that links it. The indexer therefore
also writes U+001F after each `/` and backslash of a path or address and after the point of a name such as
`UserHandler.h` (`text-search/breaks.ts`): each folder, the file and its ending are words of their own. A number keeps
its point (`1.5`, `v2.10`). The words typed are cut the same way, so a path typed whole is a phrase of its parts. It is
also looked for as the one word it was before: a document indexed earlier is still found by its whole path, and by its
parts once it changes or the rebuild below ran.

**Failures.** A search is never retried by the browser: the box and the page call the API with the platform client's
`retry: false`. A search stopped at 3 s says "Search took too long. Try more specific words."
(`specs.search.errors.timeout`) at once, and the next key press searches again. Any other failure says SPC-16's
sentence for it, PostgreSQL down included ("Specs are not available right now. Try again in a moment.",
`specs.project.errors.unavailable`). The page offers Retry. The strings are under `specs.search.*` in
`packages/shared/src/i18n/locales/en.json`.

The end-to-end checks are in `apps/web/e2e/specs/specs-search.e2e.ts` and, for the languages,
`apps/web/e2e/specs/specs-search-languages.e2e.ts`. Those of the search with a tab for each kind are in
`apps/web/e2e/specs/specs-search-everywhere.e2e.ts`.

## One search with a tab for each kind

EAS-5 (#2279). The search page, the
quick field and the agent's `search_specs` ask one function, `searchEverywhere` (`specs/search/everywhere/index.ts`), so all three find
the same: the passages above, the text of the files of Knowledge, the messages of Feedback, and what has the words as its name.

| Tab | What is in it |
|---|---|
| Requirements | Pages of features, requirements, product and steering documents, glossaries; what else has no tab of its own |
| Designs | Designs, system design documents, API contracts, clickable designs |
| Knowledge | Passages of files, notes and pages, of a file two at most; files by their name |
| Feedback | Messages and themes |
| Work | Work items, task lists, open points, change requests, releases, phases |
| Tests | Test cases, runs of tests, bugs that testers wrote down |
| Comments | Comments |
| Code | Passages of the project's repositories |
| Skills | The project's skills |

- **Knowledge is not copied.** Its own index is asked, with the rights, the labels and the days its search has (`knowledge/everywhere.ts` and the
  function `knowledge_search_places`), and Specs' index with `spec_search_everywhere` (both from migration `*_search_everywhere.sql`).
- **The counts** are of what this person may open. What they may not is neither found nor counted, and a place that they have not got at all, or
  that an operator switched off, has no tab.
- **Order.** In a tab: the key or the name that was typed, what holds today before what is retired, canceled, replaced, withdrawn or not valid
  today (`past`), the words as they were typed before other forms of them, titles, then the rank. **All** shows the best of each kind first, at
  most ten of a kind and twenty in all, because the ranks of two indexes say nothing about each other (`everywhere/order.ts`).
- **An index that does not answer** within 3 s, or fails, leaves the others as they are. Its kinds are `missing`, and the page names them with
  **Retry**. When both fail the search fails.
- **A criterion** that has the words is named by its number, and the page opens at it (`?place=1.2`). A file opens at the passage
  (`?passage=<n>`), with its page, slide, sheet or minute as the file has it as a heading.
- A filter of the field other than `project:`, and a [place](places.md), speak of documents, comments and items. Knowledge, Feedback and what is
  found by its name have nothing then.
- One `project:KEY` is a search in that project alone: with the files the organisation shares with it, those of the person's private area
  there, and what is near in meaning.

**The page** (`apps/web/src/specs/search/everywhere/`) is `/o/:orgSlug/specs/search?q=<words>&tab=<kind>&since=<days>`. The project stands beside the tabs
and in `q` as `project:KEY`, where the pages of a project put it. What is typed takes the place of the address before; a tab, a project and a time
are steps that Back undoes. From 1,024 px on the passage of the chosen result stands beside the list, with its headings and **Open**, **Copy a
link to these lines** and **Ask the agent**, which puts the passage into the question box of the project's agent and sends nothing. On a narrower
screen a result opens at once. With the keyboard: the arrow keys in the tabs; Down in the field, then Up and Down between the results; Enter
opens one; Tab leads on to the panel.

**The quick field** shows the first result of three kinds, then "See all results". It and the button in the bar of a page are called "Search
everything". In a project, a result says its project's key only when it comes from another project.

**Code** is searched in one project at a time, as `search_code_all` does it: in the platform's own index where it has one
([code-index-on-the-platform.md](../cloud/code-index-on-the-platform.md)), and for the rest on the machine of the project's agent. A search does not start the
machine: the tab says that it sleeps, names what was not searched for that reason, and an Owner or Admin starts it there. The tab is there while `specs.search_all_code` and
`specs.open_repository` are on. A repository that is being read for the first time, that the person may not open on its Git server, or that failed
is named.

```
GET /api/v1/orgs/:orgId/specs-search/everywhere?q=&projectId=&tab=&since=&place=&cursor=&limit=&partly=   specs.search.everywhere
GET /api/v1/orgs/:orgId/spec-projects/:projectId/code-search?q=                                          specs.search.code
```

`tab` is one kind (not `code`), in pages of `limit`; without it the answer is **All**, in one page. `since` is a number of days. The answer has `total`,
`tabs` (each with its `count`), `items`, `missing`, `notChecked`, `instead`, `partly` and `nextCursor` (`SearchEverywherePage` in
`packages/platform-client/src/schemas/specs-search-everywhere.ts`). An item is a `passage`, a passage of `knowledge`, a `feedback` message or a thing
that was `named`; `around` is its whole passage with the words marked. A token needs `specs:read`, for Knowledge `knowledge:read` too, and has no Feedback
and nothing by its name. 60 searches a minute per person, 120 per token.

With 1,000 features, 1,000 files and 20,000 messages in each of two projects 95 of 100 answers took less than 0.8 s
(`everywhere/__tests__/large.integration.ts`, 4 cores).

## The API and the MCP tool

```
GET /api/v1/orgs/:orgId/specs-search?q=&projectId=&type=&cursor=&limit=     specs.search.query
```

`q` is 1 to 200 characters after trimming (emoji count as one), `projectId` one project the person can view (404
otherwise), `type` `document`, `comment` or `work_item`, `limit` 1 to 50 (20 by default), `cursor` the `nextCursor` of
the previous page. There are at most 10 pages. A `q` of 0 or 201 characters, `limit=51`, and a cursor for an eleventh
page or one that does not decode each answer 400 `validation_failed` naming the field, and nothing is searched. The
answer is `{ items, nextCursor }` (`SpecsSearchPage` in `packages/platform-client/src/schemas/specs-search.ts`).

- Every member may search (`specs.search`); a session, or a token holding `specs:read` (PLT-14 API tokens, HND-06
  OAuth tokens for `/api`), which searches as its person; a service token searches with its organisation role and no
  project memberships. Any other token gets 403.
- 30 searches a minute per person, 120 per API token or OAuth grant: 429 `rate_limited` with `Retry-After`
  ([../cloud/limits.md](../cloud/limits.md)).
- The search statement runs with `statement_timeout` 3 s. A slower search answers 503 `unavailable` with
  `Retry-After: 5` and `details.reason` `search_timeout`; the box says "Search took too long. Try more specific words."
  When PostgreSQL is down the route answers 503 `unavailable` as every route does.
- MCP clients (HND-01) use the tool `search_specs` ([mcp.md](mcp.md#search_specs)): the same query, with the same
  permissions, as the person, so a client finds exactly what its person finds; it shares the 120 a minute of the
  client's sign-in.

The query runs in the function `spec_search_languages` (first migration `0076_specs_search_query.sql`): `security definer`,
so the GIN index serves `@@` under row-level security, reading only the rows of the calling transaction's organisation and
of the projects its caller names. The index holds the organisation of each chunk beside its words, so a small organisation
is answered from its own chunks, whatever the others on the same installation wrote (#1629). The target is 300 ms at the 95th percentile with 200,000 chunks in one organisation;
`search.integration.ts` measures it over 500 searches of one to four words taken from real text (common words
included, with and without filters) and prints the plan. A word in a large share of the chunks is the slow case, since
every chunk holding it is ranked: the function keeps each row's index copy in the row for that reason
([../runbooks/specs-search-slow.md](../runbooks/specs-search-slow.md)).

## How the index stays current

Rows live in `spec_search_chunks` (migration `0075_specs_search.sql`, [../cloud/database.md](../cloud/database.md)).

- **Documents**: after each new revision commits (SPC-02's materialization, 2 s after the last edit), the `search.index`
  handler rewrites the document's chunks. Each chunk carries a sha256 of its heading path, anchor and text. Only
  chunks whose hash changed are written, so editing one paragraph rewrites that chunk (and at most the next one in its
  section).
- **Comments and work items**: SPC-01's activity subscriber `search.index` runs a PLT-02 job
  (`specs.activity.search.index`) for each comment or thread change (created, replied, edited, deleted, resolved,
  reopened, orphaned) and each work item change (created, updated, canceled, restored, deleted). A failing job is
  retried with backoff, and the change it follows is never held up or undone.
- **Deletions do not wait**: the transaction that deletes a spec, a document or a comment (soft deletes too), or a
  work item, removes its chunks (the trigger function `spec_search_forget`). A purge removes them through the foreign
  keys. A deleted thing never shows in search, even for a moment.
- **New documents** are indexed as soon as they are made, before anybody edits them: a spec's, a design or product document, a
  skill and an API contract, also those the agent or an import made. A contract that gets another name is indexed again.
- **Restores**: a restored spec is indexed again by its `specs.spec.restored` activity, and a document of the project or an API contract, each with its
  comments, by `specs.project_document.restored`, `specs.design_document.restored` and `specs.contract.restored`.
- **Catch-up**: `specs.search.verify` runs every 10 minutes. It indexes again whatever changed in the last hour, one
  organisation at a time, and writes only chunks that differ from their source. When it did not come through for longer
  than that, it looks back to its last run that did, at most a week: an index that is a day behind catches up within 10
  minutes once the cause is gone. After a longer stop than a week, run the reindex below. One thing that cannot be
  indexed holds up no other; the job then ends as failed and looks at it again the next time. API contracts without any chunk, and the comments on them, are
  indexed too: those of before contracts were searched.

Timings measured on the platform's test database (Intel Xeon @ 2.10 GHz, 4 cores):

- Index lag over 50 revisions, from the materialization commit to the chunk write: p50 3.9 ms, p95 8.2 ms. The target
  is 5 s at the 95th percentile.
- One paragraph changed in a 202 KB document of 181 chunks: one chunk inserted and one deleted, counted by the
  indexing transaction's `pg_stat_xact_user_tables`. The limit is two.

## Rebuilding the index

The index can always be rebuilt from its sources. The table starts empty on deploy; the rebuild runs once then.

```bash
bun run --cwd apps/platform-api specs:search:reindex                    # every organisation
bun run --cwd apps/platform-api specs:search:reindex --project <id>     # one project
# local stack, from apps/platform-api (the env file names paths under NEXGILE_REPO_ROOT):
bun --env-file=../../infra/.env.local run specs:search:reindex
```

The script uses `DATABASE_URL` from the environment. It indexes every document, comment thread and work item in
batches of 500, in id order, and writes only what differs from the source, so a second run writes nothing. After each
batch it saves its position in a state file (by default one per scope in the system's temporary folder; `--state
<file>` picks another). A run that was stopped resumes from that file, and `--restart` starts over. It prints counts
(objects, the chunks held, and what it wrote), never text. Each organisation it finishes gets an audit row
`specs.search.reindexed` with those counts. The runbook is
[../runbooks/specs-search-index.md](../runbooks/specs-search-index.md).

## Operations

- Metrics: `specs_search_index_lag_seconds` (histogram, from a source change to its chunks being written),
  `specs_search_chunks` (gauge, every organisation, sampled hourly, no label), `specs_search_results_empty_total`
  (searches that found nothing) and `specs_search_timeouts_total` (searches stopped at 3 s), both by `route` (`rest` or
  `mcp`) and never with the words. The route's requests and latency are PLT-01's `http_requests_total` and
  `http_request_duration_seconds` with `route="specs.search.query"`. Dead jobs are counted in
  `jobs_dead_total{kind="specs.activity.search.index"}` and `{kind="specs.search.verify"}`.
- Logs: `specs.search.indexed` (object type and id, chunks written), `specs.search.index_failed` (a document
  revision that could not be indexed), `specs.search.verified` (objects read and repaired), `specs.search.timeout`
  (the organisation and the filter keys of a stopped search). No log line holds document text or a search word; the
  route's query string is never logged (PLT-01).
- Alerts: `SpecsSearchIndexBehind` (ticket) when the lag's 95th percentile is over 30 s for 15 minutes or an indexing
  job is dead, runbook [../runbooks/specs-search-index.md](../runbooks/specs-search-index.md); `SpecsSearchSlow`
  (ticket) when the route's 95th percentile is over 1 s for 15 minutes, runbook
  [../runbooks/specs-search-slow.md](../runbooks/specs-search-slow.md).
- Kill switch: `specs.enabled` (OPS-16) covers the search route (403 `feature_disabled`) and the MCP tool (nothing is
  found in that organisation). Indexing keeps running while it is off, so the index is current when it is turned back
  on.

## Privacy

Chunks are copies of customer content, and may hold personal data their sources hold (names in text, comments). They
are kept exactly as long as their source: removed in the transaction that deletes it, purged with the project, and,
when OPS-07 deletes an account, kept or removed as that person's comments and the documents are. They are not part of
the personal export, since their sources are. The row is in
[../privacy/data-inventory.md](../privacy/data-inventory.md). Search words are never stored, logged or sent to
metrics.
