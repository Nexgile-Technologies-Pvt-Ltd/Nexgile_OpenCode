# Everything connected

A requirement is asked for by somebody, decided in a meeting, designed, built and proved. Each of these is written in another place.
**Connection map** shows them together, beside the text: the decision, the theme, the design, the work items, the pull requests, the code
and the tests that belong to the open page, or to one criterion of it.

![The page of a spec on the left, narrower than before, with a criterion marked in the text; on the right the sheet with the map: the meeting and the criterion on top, below them the design, the work and the tests, joined by lines; one test that failed has an orange border and a dashed line](assets/connections-map.webp)

The button **Connection map** stands at the top of a spec, a feature, a design, a work item, a theme, a test and a knowledge file. A page that
**only you** see has none: the map shows what the project knows ([private-area.md](private-area.md)).

## The map

- **From top to bottom in the order of the work:** what was decided and asked for, the feature and the spec, the requirement, the
  design, the work, the pull requests, the code. Tests stand at the side. A kind is always in the same column, so nothing jumps.
- **A box** has the symbol of its kind, the kind with one fact ("Test, passed today", "Spec, 1 of 4 done"), and the title. The text of
  the page stands in a green box. Two pages of one title have their short name behind it, "Basket (basket-2)".
- **What is not proved** says so in words, has an orange border, and a dashed line leads to it: a test that failed or never ran, one
  that passed before the last change of the text, code that is no longer in the repository or that a push changed, and code that was
  **named for an earlier wording**: the rule says something else since somebody read its lines.
- **A line** says that two things are connected. The words for it ("Decided in", "Built by") are in the list and in the box that you
  open. A line that others say already is left out: a spec whose design is built by an item has no line of its own to that item.
- **Many of a kind** are one box: "Tests, 14 (2 failed)". It opens in its place, and closes again. Up to six stand by themselves.
- **A file that was deleted** stays one box with its name, "Knowledge, deleted", however many of its sentences are quoted.

**Whole page** shows what is connected to the page. Press a requirement in the text, and **Only 1.3** shows what is connected to that one
alone; it is marked in the text. While it is on, a press on another requirement of the text changes the map, and
you go on writing in the text.

## The line of one criterion

Each acceptance criterion has its number in the margin of the text (`1.3`, `001.3`), and so has a rule of a feature. The number is a
button: a press opens the map for that criterion alone, three steps to each side, from the sentence that was said to the test that passed.
The criterion stays marked in the text while its map is open. The numbers are drawn beside the text and are not part of it.

- **The meeting** opens at the words that were said, with who said them and at what time. **Play from 12:36** plays the recording from
  there, for whoever may hear it. When the recording is no longer kept, the words stay and the sheet says so
  ([knowledge.md](knowledge.md#recorded-meetings)).
- **The theme** says what people wrote, up to three messages in their own words, each with the way to the message.
- **The code** opens at its lines, with what stands there now when a push changed them.
- **The test** shows its last run: the result, who recorded it, what was found and the evidence. **Open the run** leads there.
- **What is missing** is a box with a dashed border and one button, for whoever may do it:

| Box | Button | What it opens |
| --- | --- | --- |
| No source | **Who said it?** | **Add source** at this criterion ([sources.md](sources.md#on-the-page)) |
| Not built | **Make an item** | **New work item** with the spec and the criterion chosen. The map stays and shows the new item |
| No test | **Draft one** | the agent with a request for test cases of this criterion, which you send. Without an agent, **New test case** with the criterion chosen |

A wish of a customer for the whole page is not the source of one criterion, and work on its design counts as work on it. A work item that rests
on a feature counts as work on the rules that its title, its purpose or its **Done when** names by their number (`REQ-DUE-002`), not on
those under **Not part of this**. One without a spec counts as work on the rules whose IDs are among its requirements; where two features have the ID, the one in the item's Context. The design of a feature belongs to the rules that its text names, one by one or from the first to the last
("REQ-DUE-005 to REQ-DUE-009"). A part that could not be read, or
that you cannot see, is never called missing.

A press on a box opens the thing in the sheet: what it is, its words, its steps, how it is connected and in which places. **Open its
page** goes there, a line of a meeting opens the file at that line, and **Show its connections** goes on from there. **Back** at the top
leads to the map again, step by step.

The text beside the map can be read, scrolled and written. The page gets narrower for it, so the tree and the panel with the agent
fold to their edges where the window is small, and come back when the map is closed. When somebody links something meanwhile, the map
changes by itself.

## Save it as evidence

An auditor asks why something is as it is, and who agreed to it. At the lower end of the map, and of the list, one sentence answers that:
"Decided in “Weekly”, wished by 2 people, built in pull request 219, one test still to run." Code that is there already stays in it while
somebody changes it: "Built in PRMDUE02.cbl (changed since), PA-6 not done yet." **Download as evidence** beside it makes a
PDF of the same, which can be read without the app. Of a feature, and of the requirements of a spec, the sentence says too when no test is
connected to any of it; when some of its requirements have a test and others do not, the first page of the PDF names those without.

- **For one criterion** it has one or two pages, for a page of requirements a part for each criterion. One file holds up to 30; with more,
  the app says how many there are. Press one requirement in the text then, and download its file.
- **It says** the words and their version; who agreed, when and to which version, and who accepted a decision of a meeting into the text; where it comes from, with the words that were said; who
  asked for it; the design; the work items and the pull requests with their commit; each test with its last result, its date and its
  version; and what is missing. It never says that something is built in code that was read before the text changed: that stands among
  what is missing, until somebody says that the lines do what the text says now ([rule-evidence.md](rule-evidence.md)).
- **Not what was only compared**: the map shows a ticket that fits a rule with its number, "94 of 100", before anybody looked at it
  ([Why the rules are as they are](rule-evidence.md#why-the-rules-are-as-they-are)). The file names it once a person kept it as the reason.
- **For a rule that an old handbook was compared with** ([old-specs.md](old-specs.md#where-code-and-handbook-differ)) it has the words of the handbook
  with their file and place, whether they say the same, and, where they do not, what a person decided: which of the two is right, who said so, when, and
  why. A difference that nobody decided yet stands among what is missing. A handbook that the person may not open is written without its name.
- **For a rule where the code, or another page, says something else** ([drift-checks.md](drift-checks.md)) it has what was decided about it, there or
  at an [open point](open-points.md): which side is right, who said so, when and why, what the other side says with its lines and commit, and the
  bug with its state. Of lines that a commit or a pull request changed it says who changed them, when and with which words, as far as that is known.
  Whoever decided that this text is right agreed to it. As long as the code was not changed, it stands among what is missing. Once the two
  say the same, the decision stays, with the day since when.
- **Where the code does something else today**, the first page says what it does, what was decided about it and with which bug or card it is to be
  changed: "The code does something else today: “more than 45 days late”. A person decided that the code is wrong (difference 4 of “Code and
  documents”)." Of several requirements it names each. It says so too when nobody has decided yet, when the check of a rule beside its code found new words that
  nobody accepted, and when the lines were changed and nobody compared the two since.
- **An [open point](open-points.md) that is a source** says how it ended, or that it is not decided yet. One that waits beside a decision about the
  same text is another question, and the file says that. So it does of a question that somebody asked about the rule and that its text does not
  name; one that only the agent proposed is left out there.
- **Of a meeting** it has the quoted words, and what somebody else said right after them ("Agreed."), unless the project keeps no names.
- **A test that nobody took over yet** is called a draft.
- **When a push changed the lines of the code** it has both places: what was read, and what stands there now, each with its commit.
- **When the text was changed since its code was read** it says both: what the text said then, with the place of those lines, and which rules
  and designs still say the old value. The questions about it that nobody decided yet are named too.
- **At its end** stand who made it, when, and from which versions of which texts, and a **number** that is also in the head of each page.
  The file is not kept by the app, so it does not change with the text. A new one names the new versions.
- **Is it still as it was made?** Press the three dots beside the button, then **Check a file…**, and choose the file. The app says who made
  it and when, or that something in it was changed. The file stays in your browser: only its SHA-256 is compared.
  Somebody from outside who has the file, such as an auditor, does the same at the end of **Shared with you**, as a
  [guest](guests.md#for-guests) of the project.
- **Under the three dots** you choose the paper too, A4 or US Letter, and whether the file has the **lines of code**. Without them it names the
  file, the lines and the commit, and says that the lines are not in it: the file is made for people outside, who may not have a right to
  your code. The browser remembers both.

It holds what the person who makes it may read. A source that is not for them is written as "a source that the person who made this file
may not open", without its name. Where a [restricted source](restricted-sources.md) is part of it, the app asks first. Everybody who can
read the page can make a file, and the [audit log](../cloud/audit-log.md) has a line for each. When a part cannot be read just
now, no file is made, because it must not leave out what is there. It is not signed: for that, see [signatures.md](signatures.md).

## The list

**List** shows the same things, with headings and in the order of the map. It is what a screen reader reads and what is printed, and in
a narrow window or on a phone it comes first. Map and list have the same number of things.

**By keyboard:** the arrow keys go from box to box along the lines, Enter opens one, Escape closes the sheet. When it opens its name has the focus: the first arrow key leads into the map.

## When something is not there

| The sheet says | It means |
| --- | --- |
| Nothing is connected yet. | **Link something** opens the form of the page for it; **Let the agent look** asks the agent to look for what belongs to the page. It asks before it links anything. |
| 3 things you cannot open | There are more, which you may not read, such as a [restricted source](restricted-sources.md). Nothing is said about them. |
| Could not be read just now: tests. | The rest is shown. **Try again** reads them once more. |
| You cannot see here: feedback. | Your role or your organisation's settings leave it out. |

A [guest](guests.md) of the project, and somebody with a role on a part of it, do not have the button. Over the API a guest reads the
same as a member, without what was read from the code.

## What it shows, and how much

The map goes three steps from the page: a criterion, its work item, the pull request of that. It has at most 200 things; a group
that is opened reads the rest of its kind. What a connection is, and from where it is known, is the same for the web app, the API
(`specs.connections.get`, [REST API](../cloud/rest-api.md)) and agents ([`get_connections`](mcp.md)). A page that was written just now is indexed within a few seconds.

The address has what is open (`?sheet=links:…`), so a copied link, a reload and a second tab show the same.

For developers: `apps/web/src/specs/connections/` (`openConnections(of)` opens it from any page of a project; `map-layout.ts` says
where a box stands, `gapsOf` in `connections-model.ts` what is missing), `apps/platform-api/src/specs/connections/` (the answer) and its
folder `evidence/` (the file: `facts.ts` reads, `document.ts` writes; `packages/shared/src/specs/connections-summary.ts` is the sentence).
