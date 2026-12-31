# The specification in folders, with an index

The specification of a product is more than one spec. A project holds many specs, and the product documents, the steering documents and
the system design beside them. This page is about how they become **one specification in parts**: folders in an order that the team
chooses, numbers, and one index of everything.

The web side is `apps/web/src/specs/contents/`; the API is the section "The specification in folders" of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md); why it is built this way is in
[ADR 0035](../adr/0035-specification-in-folders.md) (DOC-7).

## What is in it

- **A folder** has a name and, if you like, a line that says what belongs in it. A folder can hold folders, five levels deep. A project
  has 300 folders at most.
- **A spec** is in one folder, or in none. So is each **product**, **steering** and **system design** document. Features keep the tree of
  their own ([features.md](features.md#the-feature-tree)), because a feature says what the product does today and a spec says what changes.
- **The order** is yours. Folders, specs and documents stand beside each other in the order in which the specification is read.
- **The numbers** (1, 1.1, 1.2.3) follow from the order and are never stored. Move a part and everything after it has its new number. Do not
  write such a number into a text: link the spec instead.
- **The index** lists all of it, down to the headings inside each document. It is made from the documents each time, so it cannot be out of date.

A folder is a place and nothing else. It gives nobody a right, it changes no approval, no branch and no spec's path in a repository, and a spec that
moves keeps its address, its history, its work items and its links.

## The Contents view

The page **Requirements** of a project shows its specs in two ways. **Contents** is the specification in its parts; **Latest changes** is the list of
specs by their last change. A project with folders opens with its contents. What you choose, and which folders you closed, is kept in this
browser.

The choice between the two stands in the line of the page's tabs. The search is in the same line and the other choices are behind **Filters**, so
that the list begins at the top of the page. **New change** is
the button of the page; **Urgent fix**, **New folder**, **Set up folders**, **Download as one file**, the export and import of the project and
**Copy project** are behind its three dots. How many folders and specs there are, the full index and the downloads stand at the end of the list.

- **New folder** makes one at the top. **New folder here** and **New change here** are in the menu (⋯) of a folder. The card of the
  agent then has that folder already, and the form of a new spec too ([getting-started.md](getting-started.md#say-what-you-want-to-build)).
- **Move something** by dragging its row: on a folder to put it in, on the upper or lower edge of a row to put it before or after. Or use
  **Move to…** in its menu, which shows every folder and works on a phone. A closed folder opens when you hold something over it.
- **Move several at once**: tick them (Shift takes all between two), then **Move to…**, **New folder with these** or **Take out of its folder**.
- **Find** a folder, spec or document by its words, its type or its state. The folders on the way to what is found stay.
- A folder shows how many of its specs are finished and how many work items are done, with those of the folders in it.
- What is in no folder stands at the end, under **Not in a folder**.

With the keyboard: the arrow keys go through the rows and open or close a folder, Enter opens a spec, Space ticks a row, Tab goes to its menu, and
Alt with an arrow key moves it: up and down past its neighbour, right into the folder before it, left out of its folder. Each move is said
above the rows, and one that cannot be made says why.

When two people change the folders at once, each sees the other's change within a second or two. The later one is not lost: it is made on the
folders as they are then, or refused with the reason.

## Set up folders

**Set up folders**, beside a project's specs (behind the three dots of the page), makes the first folders in one step. You choose a structure, see on the right what will be made
and what goes into each folder, take out what you do not want, and press **Create**. All of it is made, or nothing.

| Structure | What it makes |
|---|---|
| **By part of the product** | *Foundations* (roles and rights, data, quality), a folder for each part that you type, one on each line, then *Interfaces to other systems* and *Operation* |
| **As a requirements document** | The order of ISO/IEC/IEEE 29148: introduction and scope, constraints, functions with a folder for each part, interfaces, data, quality, architecture, verification |
| **By release** | *Foundations* and a folder for each release |
| **Along the features** | The folders of the [feature tree](features.md#the-feature-tree) that specs change, with those specs in them. A spec that changes several goes to the first |
| **By repository** | A folder for each connected repository, with the specs that belong to it |
| **Replace a system step by step** | The system of today, the new one, a folder for each step, and switch-over and clean-up |

- Product, steering and system design documents go into *Foundations*, or where a requirements document has them.
- **Along the features** and **By repository** are offered when the project has specs for them. A project with five specs or more sees the structures
  for a product that exists first, and starts with one of these two when it can.
- **Start a spec in each new folder that would be empty** makes the first specs too, at most 50, each under the name of its folder.
- A folder that is there already under its name is used. What is in a folder moves only if you ask for that; what no folder is made for stays
  where it is, and the dialog says how much that is.
- One step makes 100 folders at most. When more lines were typed, the dialog says how many do not fit; set up folders again for the rest.
- **Ask the agent for a proposal** opens the chat instead: the agent reads the specs and proposes folders that follow what they say.

In the menu of a spec, **Divide with the agent** asks for smaller specs in place of a large one. In the menu of a folder, **Look through with the agent**
asks what is missing in it, written twice, or contradicts another part. Both fill in the question, and you send it.

## The full index

**Full index** above the contents opens the index of everything (`/o/<org>/specs/<KEY>/contents`): folders, specs with their state, the documents of
each spec, and the headings in them. A heading opens its document at that place. **Show** says how much of it you see, the search finds words in
titles and headings, and **Print** puts the index on paper or into a PDF. **Open as an index** in a folder's menu, or a click on a folder in the index,
shows that part alone, with the numbers it has in the whole.

## Take it with you

**Complete specification**, under the filters, saves everything as one file in the order of the index: a heading for each folder with its number
and its line, the project's documents, every spec with its documents, and at the end the project's features. It is Markdown, or [Word or PDF](word-and-pdf.md) through **Download as
Word or PDF** beside it. The menu (⋯) of a folder, and **Download** on the page of the index, do the same for one folder, such as the part that a
supplier or a review gets. What each file holds is in [Download as one file](repository.md#download-as-one-file).

The structure goes along wherever the specification goes:

- **Into a repository** and into the zip of the whole project: `contents.md`, an index with links that people read on the Git server, and
  `contents.json` for programs, beside the spec folders. An import into another project makes the same folders there. It only adds, and
  what has a place keeps it ([Folders](repository.md#folders)).
- **With Copy project**: the folders in their order, with the documents that are copied. The specs stay behind, so a team starts its next
  specification with the structure that worked ([Copy project](getting-started.md#start-from-another-project-copy-project)).

## On the page of a spec or document

Above the title stand its place and its neighbours: **Full index**, the folders above it (each opens the index there), its number, and the part
before and after it in the order of the index, so that the whole specification can be read from the first page to the last. What is in no folder
says so. A project without folders shows none of this, and somebody with a part of the project sees no numbers.

## The tree beside a document

One tree stands at the left of every document of a spec. It has the same folders, in the same
order, and goes further down: each document opens to its **requirements**, with their number and their name. A document without requirements opens
to its headings. The product overview stands first, unless somebody put it into a folder, and the [features](features.md#the-feature-tree) come
last, below one another.

- **A feature and its changes.** With the switch `specs.full_depth` each name stands in the tree once: the page of a feature, and below it, under **Changes**, the
  specs that change it. The page of a feature says what it does. A change says what will be different. While a feature has [a second
  page](features.md#features-with-a-second-page) with the same name, that one is marked **second page**, below the feature too.
- **To a requirement.** A press on it moves the text there and marks the place for two seconds. The page is not loaded again, and the address then
  names the requirement (`…/requirements#REQ-SAV-002`; `#AC-SAV-002.1` is a single criterion): whoever gets the link sees that place. When
  it was taken out of the text since, the page says so: "Requirement REQ-SAV-002 is not on this page any more."
- **A name that goes on where another one ends** ("Returns" and "Returns on one page") is cut off before what tells the two apart.
- **Two documents of one name** differ in their short name, the last part of the address. The row shows what it has more than the name says,
  "Basket" and "Basket (…-2)"; all of it stands in the hint of the row and is read out by a screen reader.
- **The open document** is marked, and always in sight, with the folders above it open. What you close stays closed, in this browser.
- **Search and filter** (the sign beside the name of the tree). The search finds folders, documents and requirements by their name or number, and
  requirements by the words in their text, in any case and with or without accents. It stays while you go from one result to the next. The filter
  shows everything, only what has something open, only what waits for you, or only what is not agreed yet.
- **To change the order.** The menu of a row (⋯, or a right click) renames it, moves it, makes a new spec or a new folder in it, or takes it out of
  its folder. Rows can be dragged too: onto the middle of a folder to go into it, onto the edge of a row to stand before or after it. **Alt** with
  an arrow does the same with the keyboard. What cannot be says why, and nothing moves.
- **Keys.** The tree is one stop of the Tab key. The arrows go through the rows, open and close them; Home and End go to the first and the last
  one, a letter to the next row that begins with it, and Enter opens the document or the requirement.

A number beside a document or a folder says how much is **open** there, and a dot marks the requirement it is on:

- comments of a [kind](comments.md#the-kind-of-a-comment) that nobody settled: something contradicts, is missing, is unclear, stands twice or differs from the code,
- [differences](drift-checks.md#differences) that wait for a decision,
- [open points](open-points.md) without an answer,
- questions about a source that nobody answered.

A **pencil with a number** says how many [suggestions](suggestions.md) wait there for somebody to accept or reject them. A folder
shows the sum of what is in it.

The designs have a tree of their own, **Designs**, beside every design. What is open only on the design of a spec is counted there.

It is orange when one of them waits for you, or for somebody you [stand in for](deputies.md), and grey when all of them wait for others. A thing
that is open at two places of a spec counts once there. What you may not open is not in the tree and in none of its numbers. When something
cannot be counted, the tree is there without numbers.

## The agent writes in an organised way

**[Ask the agent](ask-the-agent.md)** is the chat on the right of the project's pages. On a screen of 1,440 px and wider it stands open beside the
page **Requirements** from the start, until you close it; then it is as you left it. It reads the specs, the documents, the knowledge files and the
connected code, and it knows the folders with what belongs in each, and the index. Asked to write or change something, it

1. looks first whether a spec or document covers the matter already, and suggests the change **there**, and in every other place that the change
   makes wrong; it does not write the same rule in a second spec;
2. proposes a new spec only when none covers it, **in the folder it belongs in**. The card names the folder, and **Create** makes it if it is new;
3. proposes a **structure** first when a request needs three or more new specs, or a new order of those that are there: one card with the folders,
   what belongs in each, the specs and documents that go into them, and the new specs with what each covers. One press of **Create** makes all of
   it, or, if something is refused, nothing. Nothing is deleted, and what the card does not name stays where it is;
4. then writes the new specs one or two an answer, those first that others build on: **Write the new specs** under the created card asks for that.

Asked for the texts at once, it writes the documents and specs first and then one structure that puts them in their folders. That card stands
first in the answer and names what goes where; each new spec is on one card, so none is made twice. **Create all** creates everything
together, in the order of the folders. The text of a new spec always arrives as [suggestions](suggestions.md) that a person accepts.

**Create** refuses a new spec when the project has got one of the same name since the answer was written: open that one, and ask the agent to
add what it lacks there.

The skill **Get started** (a new product) and the skill **Reverse engineering** (a product whose code exists) put what they write in folders
too: what holds everywhere in one, and a folder for each part of the product as its users see it. A project has its own copy of these
skills, so one made before 27 December 2026 gets this with **Update** in the notice on its copy ([A newer version](skills.md)).

A new chat on the Specs, Product and Design pages offers four starts to people who may write. Each fills the question box, where you add what
you know, and sends nothing:

| Start | For |
|---|---|
| **A new product** | Nothing is written yet. The agent asks what it needs to know, then proposes the folders and the first specs |
| **What the existing code does** | The product exists and its specification does not. It reads the code, documents and tickets, divides them by what the product's users do, and says what it read and what it did not. With the switch `specs.full_depth` this one is **Write down what the product does** and opens [the page of that name](recovery-runs.md#the-start) in place of the question box |
| **Put the specs in order** | Many specs in one list, or one that has grown too large |
| **A change or an addition** | It finds every spec that the change touches, and suggests the new text in each |

An agent outside the app reads the same index with the tool `read_spec_index` of the [MCP server](mcp.md#read_spec_index).

## Who may do what

| | Owner, Admin, Editor | Commenter, Viewer |
|---|---|---|
| See the folders and the index | yes | yes |
| Make, rename and delete folders, and move things | yes | no |

Somebody with [a role on a part of the project](areas.md) sees the folders on the way to what is theirs, without the numbers, because numbers
would tell how much there is that they do not see. A [guest](guests.md) with a role on the project sees what is theirs in the same way.

**Deleting a folder deletes nothing in it.** What it holds moves up to where the folder was. A spec that comes back from the bin comes back
into its folder, if that is still there.

The activity of the project and the [audit log](../cloud/audit-log.md) say who changed the folders. An entry holds ids and counts, and never a name.

## Which cases it is made for

### A new product (greenfield)

| Case | What it takes |
|---|---|
| Nothing is written yet | A starting structure: folders with a line each, and the first specs in them |
| The product is known in outline | Folders by module, with a spec for each piece of work that can be approved alone |
| A customer or a regulator asks for one document | Folders in the order of a requirements specification (ISO/IEC/IEEE 29148), read and downloaded as one |
| Releases are planned | Folders by release or phase, and a spec moves when its release does |
| Several teams write at once | A folder for each team's part; a change of one is seen by the others at once |

### A product that exists (brownfield)

| Case | What it takes |
|---|---|
| Many specs in one long list | Several specs chosen and moved at once, or a structure proposed from what is there |
| One spec has grown too large | It is divided into several, and the first says where the rest is |
| Only the code exists | [Reverse engineering](reverse-engineering.md) writes features and documents; folders follow the parts of the system |
| Old specs come from another tool | [Old specs](old-specs.md) are read, sorted and put into folders |
| A change touches a part that has a spec | The spec that is there is updated, and no second one is made |
| Several repositories make one product | A folder for each system or service, and one for what they share |
| A monolith is replaced step by step | A folder for each step, beside the documents of the old and the new system |

### Every kind of spec

A folder holds specs of every type (a feature, a fix, a requirements-only spec and so on), in every state, and documents of the
project beside them, such as an architecture page next to the specs that follow it. Nothing has to be converted: a project without folders
works as before, and its specs are listed by their last change.

## Limits

Five levels, 300 folders in a project, 120 characters for a name, 1,000 for its line, 500 things moved at once
([limits](../cloud/limits.md)). One card of the agent plans 50 new specs at most. Two folders beside each other cannot have the same name, in any case.

The kill switch `specs.folders` ([runbook](../runbooks/kill-switches.md)) stops every change. The folders and the index stay
readable while it is off, and the agent is told nothing of them.
