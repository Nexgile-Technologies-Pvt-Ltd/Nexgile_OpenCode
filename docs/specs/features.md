# Features

**The page of a feature says what it does. A change says what will be different.**

A change (a **spec**) says what to build or fix, it is approved, its work items are done, and then it is
finished. The page of a feature (a **feature document**) stays: it is written so
that someone who was not in the room could build the feature from that page alone. A project keeps both. Each spec
names the features it changes, and when the spec is finished the agent suggests the edits that bring each of those
features up to date. Nothing changes in a feature until a person accepts the suggestions, so the features stay what
the team agreed, and the specs stay the record of how they got there.

The web side is `apps/web/src/specs/features/`; the API is the "Feature documents" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#feature-documents) (DOC-1, issues #693 to #696).

## The Features page

A project's **Features** page (`/o/<org>/specs/<KEY>/features`) shows its feature documents as a tree (see
[The feature tree](#the-feature-tree)), each with the file it becomes in a repository (`.nexgile/features/<name>.md`)
and when it last changed. Everyone in the project sees it. People who may create specs (Editors and above) see **New
feature**, and **Rename** and the move buttons in the bar above the tree; Admins and Owners also see **Delete**. These
act on the selected feature: the one you last clicked or reached with the arrow keys. A project holds at most 1,000
features ([How much room a project has](#how-much-room-a-project-has)). The tree follows changes made by others
(another tab, another person) without a reload: a new, renamed, moved or deleted feature shows within a second or two.

**What changed?** above the tree compares the code of every feature with the code its rules were read from, and has the
agent read only what does something else now: [feature-rechecks.md](feature-rechecks.md). **Second look** in a feature's
section **Rules** has its code read once more and compares the rules: [second-look.md](second-look.md). **Compare with another system**
finds the same capability in other projects, and where its rules differ: [compare-systems.md](compare-systems.md). **Forks** says
what the copies of the product for single customers do differently: [product-forks.md](product-forks.md).

**New feature** asks for a title and a name. The name follows the title (lower-case letters, digits and dashes) until
you change it, and the dialog shows the file it becomes. A title in a script without Latin letters, such as "支払い",
gives no name: type one. A name that Windows keeps for a device (`con`, `prn`, `aux`, `nul`, `com1`, `lpt1`) is refused, for a
repository with such a file cannot be checked out there. A name another feature of the project has, or had until it was deleted in the last 30 days,
is refused under the name. Create opens the new feature in the editor. A double click creates one feature.

A new feature starts with five sections, each with a line of guidance in italics to replace:

| Section | What goes in it |
|---|---|
| Overview | What the feature is for, who uses it and where it starts |
| Terminology | The words the feature uses, and what each one means here |
| Requirements | What the feature does today, one requirement a line |
| Behaviour and rules | How it behaves in each case: limits, errors, who may do what, and what happens at the edges |
| Out of scope | What it does not do, so nobody assumes it |

In a project that writes its documents in German or French ([Language of documents](templates.md)), the sections and
their lines are in that language: Überblick, Begriffe, Anforderungen, Verhalten und Regeln, Nicht im Umfang; Vue
d'ensemble, Terminologie, Exigences, Comportement et règles, Hors périmètre. The lines under **Requirements** and
**Behaviour and rules** are rules in all three languages, whatever the project's setting is. The agent that brings a
feature up to date keeps the sections and the language the feature has, also when the spec is in another one.

Who may write makes a new feature here also when nothing of it is built yet. With the switch `specs.full_depth`, a new feature starts with the project's own template instead, which its Owners and Admins change under
**Settings**, **Templates**, **Feature**: [The page of a feature](templates.md#the-page-of-a-feature).

Select a line of guidance and write over it, or press Enter at its end: what you write is
[plain text](editing.md#lines-of-guidance), not in italics. A line that is all in italics counts as guidance and is no rule.

### What there is and what is open

With the switch `specs.full_depth` the Features page is a calm list (EAS-1, `apps/web/src/specs/features/in-depth/`). Without it, the page is as described above.

![The Features page of a made-up shop: the sentence "26 features, 20 complete, 7 flags to decide", the views, the button Only with something open and the menus Filter and Show; below them one line for each feature with its letters, name, sentence, requirements and criteria, how far the work is, its flags, how complete it is and when it changed last](assets/features-in-depth.webp)

- **One line for each feature:** the letters of its numbers, its name, what it is about (the first sentence of its page), how many requirements and
  criteria, how far the work is, its flags, how complete it is ([How complete a page is](#how-complete-a-page-is)) and when it changed last. A feature
  with others below it stands for all of them, so a closed branch says what is in it. Its work is **being built** as soon as one of them is, **built**
  when all are, and **partly built** in between; a page without a requirement that only holds others together has no work of its own.
- **The sentence above the list** says how many features there are, how many are complete and how many flags wait for a decision. Each part is a filter.
- **Only with something open**, there as soon as a page has a case without an answer, shows these pages. **Filter** has: with flags to decide, not complete, not built yet,
  without a test, mine (the ones you look after). "Something open", "flags", "built" and "test" ask the page itself, "complete" what its row says. A
  feature that only stands above a hit stays in sight, grey. **Find a feature** also takes the letters of its numbers (`BAS`, `REQ-BAS`).
- **Views:** Tree, A to Z, Last changed, and **Open first**, the tree with the most open cases and flags first. View, words and filters are in the address.
- **Details** of a feature (its button at the end of the line, or **Space**) opens beside the list: how complete its own page is and how complete it is
  with its sub-features, flags, work, whether a test checks it, its places in the code, its file in the repository, the changes of it, and the
  buttons to rename, move and delete it. J and K go to the next and the previous one.
- **Show** adds to the list what somebody wants to see there: when it changed last (at first the only one), the places in the code, the file in the
  repository, the changes below each feature. It is kept in the browser for each person, for all of their projects.
- **The tools** that stood as tiles below the list are in **All tools**, each with a line that says what it is for. The ones that you opened in the
  last month, three at most, stand above the list as well.
- **The numbers come on their own.** While they are read, and when they cannot be read, the list is there without them, with one sentence and **Try again**.
- **On a phone** a line has the name, the flags and how complete it is; the rest is under Details.
- **The page of a feature begins with its text.** What stood in the line under its name (where it is live, the changes, the releases, who looks after
  it, its code, its rules) stands open at the top of **Connections** beside the text. Only that a feature leaves the product is still said above it.

## A feature's page

A feature's page (`/o/<org>/specs/<KEY>/features/<name>`) is the editor every project document has: editing together,
Suggesting, comments, the tab History with named versions, and the section **Checks**. The panel beside it has a section **Changes** too, under History,
which lists the specs that change the feature, newest link first. Each one shows:

- the spec's title, linked to the spec, and its type;
- where it stands: **Open** with how many of its work items are still to do, or **Finished on** its date;
- what its latest finish did to the feature: queued, the agent at work, **The agent suggested 3 changes: see the
  section Suggestions**, **The agent found nothing in this feature to change**, or **Not updated automatically** with the
  reason (the table below).

The section reads the list again when something in the project changes, and every 15 seconds while an update is queued or
running. Viewers and Commenters see the section as everyone else does; it changes nothing.

The section **Rules** says which rules hold today, which will change and which are gone:
[Live, planned or retired](#live-planned-or-retired).

## One page for each feature

With the switch [`specs.full_depth`](../runbooks/kill-switches.md#specsfull_depth) a feature has one page from its first day (DPH-7). As long as
nothing of a feature is built and nobody approved its page, the feature is a **draft**: everything that somebody says about it goes straight into that page, and no
spec stands beside it. Finished work from the past does not end that: the feature is shown as built, and its page can still be written. Without the switch, [Get started](getting-started.md#start-with-the-agent) makes a feature document and a spec of the same
name for each feature, as before.

| What you want | Where it is written |
|---|---|
| A new feature, or something else in one of which nothing is built yet | on its page: you write it, or the agent suggests it there |
| Something else in a feature that is being built, is built, or has an approved page | in a change of its own, with a name that says what will be different ("Basket for guests"). It stands below the feature in the [tree](spec-folders.md#the-tree-beside-a-document) |

- **Get started and New change follow this.** The first makes one page for each feature of a new product, with all its requirements. The second offers the page
  of the feature when your words are about one that is a draft, and a change when it is built or approved ([New change](getting-started.md#say-what-you-want-to-build)).
- **The agent makes no second page.** A spec with the name of a draft is refused before anybody sees a card, and the answer names the page where it belongs. The agent
  puts requirements only under **Requirements** or **Rules** of the page, because only there they count.
- **You may make both by hand.** Nobody is stopped from making a spec with the name of a feature. The two are then offered to be joined ([below](#features-with-a-second-page)).

### From the page to the work

The design, the work items and the tests of a draft come from its page:

- **The card at the top of the panel** says what comes next. While there is no work item: **Make the work items**, and **Write the design first** while nobody wrote
  how the feature works inside. The agent proposes the items, each with the criteria of the page that it is for, and you say which ones stay. When there are items:
  the first one that can be built, with a button to it, where **Run in cloud** lets Cowork build it. **Not now** closes the card for this step, for you, in this browser.
- **While the agent writes the design** the card says so, also after a reload, and leads to the design, where you read along. Whoever asked for it, and an Admin, can
  **Stop** it there: nothing of it is written then. What the agent wrote waits as suggestions in the design, and the card leads there first; the work items come after it.
- **Without an AI connection** the card stays and says who can set one up. Where the organisation switched the agent off, you write the first work item yourself.
- **A work item has the criteria of the page.** They are ticked at the item, and the page says of each whether it is done. When the page says something else by now,
  the item [says so](work-items.md#when-a-requirement-changes).
- **Work** among the facts of the page says how many work items it has and how many are done.
- The card is for people who may make work items: Editors and above.

### Features with a second page

A project from before has pairs: a feature that says almost nothing, and a spec of the same name with its requirements. The names count as the same when they differ
only in capital letters and spaces. Nothing changes in such a project until a person presses. The page **Requirements**, and the list of the features, then show
a card such as **6 features have a second page with the same name**.

1. Press **Join the pages**. The window lists every pair, with how many requirements, comments, work items and tests go to the page of the feature.
2. Press **Join all 6 features**, or **Join this one** in a row. They are joined one after the other. **Stop** ends it after the one at hand, and when
   something goes wrong the ones that are done stay joined. Press again to go on.

| | What happens with it |
|---|---|
| The requirements and the other text | They go to the page of the feature, after a [version](versions.md) of the page as it was. A requirement gets a new number only when the feature has that number already |
| Comments, suggestions that were decided, sources, answered [cases](templates.md#the-cases), files, the history of the spec | They go along |
| Links from other pages, and the old address | They lead to the same requirement on the page of the feature |
| Work items and tests | They belong to the page of the feature. A task that is only a line in the task list keeps the two apart until it is a work item or deleted |
| The design | It becomes the design of the feature |
| An approval | It does not go along: somebody approves the page of the feature |

**What keeps two pages apart** stands in the row, with what helps: a suggestion that waits for an answer, a work item that is being built, an agent at work, a
page of the feature that is approved, a signature, a design on both, different readers, or something outside that rests on the spec, such as a release or a published
page. The other pairs can still be joined.

**Take it back** within 30 days, one or all: in the same window, which the menu of **Requirements** and of the features opens under **Features with a second page**. Both pages are then as they
were before. What was written on the page of the feature since then stays in its history.

Who may edit the documents of the whole project (Editors and above) may join and take back. Others see no card. Somebody with a role on
[a part of the project](areas.md) does not either, because the other page may lie outside their part. No agent and no automation joins two pages.

## Everything connected to a feature

A feature's page has a section **Everything of this feature** beside Changes: one place for what is spread over other pages. It lists, in
groups:

- **Specs** linked to the feature, open ones first, each with its type and how many of its work items are done;
- **Designs**: those specs' design documents;
- **System design documents** the feature links to in its text, or that link to the feature's page (an address such
  as `https://…/o/<org>/specs/<KEY>/features/checkout`), each saying which way;
- **Work items** of those specs, each with its status (the project's own status name when it has one);
- **Code links** in the feature's text, with the status of their last check (**Found on the default branch**,
  **Not found on the default branch**, **Outside the repository** or **Not checked yet**);
- **Test cases** that cover a criterion of those specs, or that a person linked to a rule of the feature
  ([tests.md](tests.md#cases-and-rules));
- **Feedback themes** set to the feature (a theme's **Feature** field, FB-2: "set to this feature"), the feature
  mentions, or that are linked to one of its specs or their work items ([Feedback](feedback.md#a-themes-details-fb-2)).

Each row opens its item. Only the groups with something in them are shown; a group longer than the section lists says
**Showing 200 of 205.** The section reads everything again when something in the project changes.

What a person may not read is left out: test cases while the organisation's Tests module is turned off, and nothing at
all for someone who has only a share of the feature (the section is not offered on a shared feature: everything it lists
is the project's).

**Show as a graph** opens the same items as a drawing (a Mermaid flowchart): the feature in the middle, its specs with
their designs and work items, arrows the way the links go, and dotted lines to code, test cases and feedback. Each
group shows at most 12 items and then how many more. The list stays on the page, so the drawing is never the only way
to an item. Escape or **Close** closes it.

## Linking a spec to its features

- **New spec** lists the project's features under **Features** once the project has one. Tick the ones the spec
  changes.
- A spec's header has a **Features** field: the features it changes, each linked to its page, or "None". People who
  may edit the spec's documents (Editors and above) see **Edit**, which opens the same list and saves the whole set.
  When two people change it at the same moment, what each of them added and took out is kept.
- A spec that the agent proposes and you create in the chat is linked to the feature document of the same name by itself,
  whichever of the two you create first. When two features have that name, it is linked to the one of the same answer, else to
  none: tick the right one under **Features** on the page of the spec.
- Two features can have the same title, also below the same feature. Lists, the tree and the agent's cards then show the short name
  beside it, which stands in the address and which the agent uses: "Basket (basket)" and "Basket (basket-2)".

A spec changes at most 20 features; past 20 the other boxes are off. A feature that is deleted drops out of every
spec's list; the specs themselves are kept.

## When a spec is finished

A spec is **finished** when every phase of its flow is approved and every one of its work items is Done or Canceled,
with one Done at least. A Quick spec has no phases, so its work items decide. When a spec turns finished, the agent
runs once for each feature it changes: it reads the feature and the spec's documents (its requirements or bug analysis,
then its design) and answers with the feature brought up to date. The answer becomes **suggestions** on the feature,
from the agent and labelled with the run, which a person accepts or rejects in the section **Suggestions** like any other. A
feature the spec did not change gets no suggestion.

- The agent writes the feature as it works now, in the present tense, and keeps everything the spec did not touch. A
  requirement the spec removes is not just dropped: a line in italics says why.
- A bugfix spec changes the feature only where its expected behaviour changes. A fix that restores what the feature
  already describes changes nothing.
- It runs once per finish. Reopen a phase or a work item and finish the spec again, and it runs again; finishing it
  the same way twice does not. What an earlier run for this spec suggested and nobody decided yet is then withdrawn: the
  newest run has read the spec as it is now. Suggestions of other specs, of people and of chats stay.
- The update runs as the person whose change finished the spec (else the spec's author), on the organisation's shared
  AI connection, and counts toward the organisation's daily agent cost and job limits. More in
  [agent-jobs.md](agent-jobs.md#feature-updates-when-a-spec-is-finished).

#### Its requirements come word for word

With the switch [`specs.full_depth`](../runbooks/kill-switches.md#specsfull_depth) the requirements of a finished spec go into the feature as they
are written, each with its title, its story and every criterion with its number, and not as one line that an agent made of them. No AI model writes them,
so they come also without an AI connection.

- Each requirement is a suggestion of its own, from **the finished spec** with its name, that a person accepts or rejects. Changes says how many
  still wait. The agent suggests only the other edits: the overview, the behaviour, the limits, and the rules that the spec changes or removes.
- **Its number.** A requirement with a lasting id (`REQ-RET-004`) keeps it if no other requirement of the project ever had it; the others get the next
  one of the feature. Its criteria keep theirs.
- **What the feature has already** does not come again. A requirement that it has, by its number or its title, gets only the criteria that
  are missing, and a criterion with other words is changed where it stands. A criterion that people
  [linked with a rule](#which-criterion-changes-which-rule) changes that rule; it is not repeated.
- **Finishing the spec twice adds nothing.** When its words changed in between, the new words take the place of the suggestion that still waits, with
  the same number. What a person rejected comes again only with other words; what a person took out of the feature stays out.
- **A spec for several features** puts each requirement into one of them: where it was before, where its criteria are linked with a rule, where its
  number, its title or the letters of its number are, else where most of its words are. Only then the suggestion says that it may belong to another feature.
- Below **Not live** nothing is put, a page in another language than the spec is left to the agent, which translates, and a page
  that is approved and locked gets nothing.

Once a person accepted them, each criterion of the feature is connected with the one of the spec that brought it (**Connections**), and says since when it is live.

An [urgent fix](urgent-fixes.md) has no spec to finish. Once its pull request is merged, the agent suggests the changes
of the features from the merged code.

### Not updated automatically

When the agent did not update a feature, the section **Changes** says **Not updated automatically** and why. The finish is
still recorded, so the spec shows as finished with its date either way.

| What the section **Changes** says | Why | What to do |
|---|---|---|
| Automatic feature updates are turned off. | The `specs.feature_updates` switch is off. | Update the feature by hand. |
| Agent suggestions are turned off for this organisation. | The `specs.agent_drafting` switch is off. | Update the feature by hand. |
| The agent had no AI connection it could use, and the other messages of an agent job | The agent job was refused or failed ([when the agent cannot start](agent-jobs.md#when-the-agent-cannot-start)). | Fix the cause (an owner or admin sets up the organisation's AI connection), then update by hand or ask the agent. |
| The organisation's agent cost limit was reached. | Its daily agent cost limit. | Wait for the next day, or update by hand. |
| The organisation's limit of agent jobs was reached. | Its limit of agent jobs. | Wait until the limit resets, or update by hand. |
| The person the update ran as may no longer edit this feature. | Their role changed or they left. | Update by hand. |
| The feature is approved: reopen it to let the agent suggest changes. | An approved document takes no suggestions. | Reopen it, then update by hand. |
| The feature is too large for the agent to read. | Past the agent's limit for one document. | Split the feature, or update by hand. |
| The spec was reopened before the update ran. | A phase or a work item was reopened. | Finish the spec again: that runs a new update. |
| The spec was deleted before the update ran. | | Nothing, or restore the spec and finish it again. |
| The feature was deleted before the update ran. | | Nothing. |
| The feature or the spec changed before the update ran. | The link between them was gone when the agent job was made. | Nothing, or link the spec again and update by hand. |
| Another agent job on this feature was still running after ten minutes. | The update waited two minutes at a time, six times. | Update by hand once that job ends. |
| Nobody could be named to run the update. | The person and the spec's author have both left. | Update by hand. |
| The agent job could not start. | Anything else. | Update by hand. |

## A requirement in full depth

A rule can stand on the page as one line. It can also stand there in full depth, in the same form as in the requirements document of a
spec: a title with its number, a user story, and numbered criteria. (DPH-1; `packages/spec-model/src/requirement-form.ts`
knows the words of the form, `feature-rules.ts` reads the page.)

```markdown
## Requirements

### REQ-ORD-002: A paid order cannot be cancelled

**User Story:** As a customer, I want to know at once whether my order can still be stopped, so that I do not wait for nothing.

#### Acceptance Criteria

1. WHEN the customer cancels an order that is submitted, THEN the shop SHALL set it to Cancelled.
2. IF the order is paid or shipped, THEN the shop SHALL refuse and say why.

### REQ-ORD-003: The reason is kept

- AC-ORD-003.1: WHEN an order is cancelled, THEN the shop SHALL ask why.

## Behaviour and rules

- REQ-ORD-001: A cancelled order stays in the list for 90 days.
```

| Part | How it is written | What it is |
|---|---|---|
| Title | a heading that begins with the number, `### REQ-ORD-002: …`, or with `Requirement 3: …` while it has none | the requirement. While it has no criteria, the title is what holds |
| User story | a paragraph that begins with **User Story:** | says for whom and why. It is no rule, and nothing hangs on it |
| Criteria | the list below **Acceptance Criteria**, as a heading or as a bold line | one rule each, with the number of the requirement and its own: the second one is `AC-ORD-002.2` |
| Criterion with its number written | a list item that begins with `AC-ORD-003.1:` | keeps this number, wherever it stands in the list |

- The words of the form may be English, German (**Nutzergeschichte**, **Akzeptanzkriterien**) or French, as on the page of a spec.
- A criterion can have a table, a picture, code or a list of its own below it. They belong to it, and are no rules.
- A requirement without a story is a requirement. A criterion without a requirement above it is a rule of one line.
- Rules of one line stay valid, on the same page too. A page from before is read as before, and reading a page never changes it.
- **Numbers stay.** `REQ-ORD-002` belongs to the title and `AC-ORD-002.2` to the criterion, so moving the requirement, or deleting the one
  before it, changes no number. Numbers are given once in a project ([Rules with an id](rule-evidence.md)).
- **What hangs on a criterion** is what can hang on any rule: lines of code, the reason for a conclusion, a confirmation, a check by an expert, a
  test case, a difference, a link, a comment. The title of a requirement that has criteria takes none of these and is not counted among the
  rules, because its criteria say what holds. A page with five requirements and 40 criteria has 40 rules.
- **In a work item** a whole requirement (`REQ-ORD-002`) is said with all its criteria, and its brief lists them below it. An item can also
  name one criterion.

### Numbers come by themselves

With the switch [`specs.full_depth`](../runbooks/kill-switches.md#specsfull_depth) nobody has to write a number.

- **Insert requirement** (in the menu of the page, and with `/`) writes the parts of a requirement at the end of **Requirements**, in the language of
  the page. Its title gets the number a few seconds after the first words. The same happens to a heading that somebody types, with
  **Acceptance Criteria** below it.
- A new criterion gets the next number that its requirement has never had. One that is taken out leaves a gap: `1`, `3`, `4`. A list of
  bullets that begins below **Acceptance Criteria** becomes a numbered one.
- A copy of a requirement gets a number of its own, on the same page and on the page of another feature. The first one keeps its number, with all that hangs on it.
- A number that was given once is not given again, also after its requirement was deleted.
- Nothing older than a day is numbered by itself: for the rules of an old page there is **Number the rules**. An approved page is left as it is.
- In the history the number counts as the change of the person who wrote last. Ctrl+Z takes back what a person typed, and never a number alone.

How it works: after each stored revision of a feature `apps/platform-api/src/specs/rule-numbers.ts` asks `numbersToGive`
(`packages/spec-model/src/feature-numbers.ts`) what lacks a number. It takes the numbers from the project's counters and changes the live text,
one change of a page at a time, so two people on two servers never get the same one.

### Bring a page to the new form

A page from before the switch has rules of one line. **Bring this page to the new form** in the menu of the page, under **Agent**, asks the agent to
write each of them as a requirement: a title, a user story where the page says for whom and why, and criteria in the words of the rule. It is there
for people who may edit the feature, while the page has a rule of one line.

- **Nothing changes by itself.** Each rule becomes a suggestion of its own beside the text: the line is taken out, and the requirement stands at the end
  of the same section. Accept or reject one after the other. A rejected rule stays letter for letter as it was.
- **Each rule keeps its number.** `REQ-ORD-001` is the number of the requirement now. What hung on the rule (lines of code, a confirmation, a check, a
  source, a test case) follows to the criterion that says the same, also when the title is worded in another way.
- **The rule's words win.** Where the agent's text lost a number, a link, a piece of code or a "not", the rule's own words are written in its place. A rule that
  cannot stand in the new form, such as one with a table below it, stays as it is; the card says how many.
- A rule on which a suggestion waits already, or that somebody changes while the agent works, is left alone.
- One time takes 60 rules. **Go on with the next rules** on the card takes the next ones. Rules whose new form was rejected come last.
- While the agent works, who asked can cancel. The page can be left; the home of the project says when it is done.

Over the API it is the [agent job](agent-jobs.md#the-new-form-of-a-page) `requirement_form`.

**In a file.** The text above is what an export writes and an import reads: the page's own Markdown, byte for byte
([In a repository](#in-a-repository)). A file from before has rules of one line and is imported as before.

## How complete a page is

With the switch `specs.full_depth`, each requirement goes through a [list of cases](templates.md#the-cases). From what was said about them follows how
complete a page is (EAS-1, DPH-6). The same numbers stand everywhere: on the page, in the tree beside it, in the list of features, on the home of the project, over the API and for the agent.

| Word | What it means |
|---|---|
| Complete | It has a requirement, and each of the cases that are on has an answer in a criterion or is not needed, with a reason |
| 3 open | Three times somebody or an agent looked for the answer to a case and found none, or the case is a question |
| Not checked yet | None is known to be open, and some cases were not looked at by anybody. This is said, never counted as open |
| Nothing written | It has no requirement yet |
| Not complete | What is there is complete, and a sub-feature has nothing written yet |

- **A feature with sub-features** stands for all of them together: most such pages have no requirement of their own.
- **A case that is switched off** in the project's list counts nowhere from that moment, an own case that is added counts everywhere. No page is read
  again for it.
- **Open** is not the same as a **flag**. A flag is an open comment that says what is wrong with a text: it contradicts another one, something is missing or
  unclear, it is written twice, or the code differs. An agent or a person sets it, and a person decides it.
- **How far the work is** follows from the feature's changes: *being built* while an open change has a work item that began, *planned* while it has an open one,
  *built* when it has a finished one, code is named for it, or [finished work from the past](work-items.md#the-work-that-is-already-done) made it, else
  *not built*. Somebody with a role on a part of the project reads the same, although the lines of code themselves are not shown to them.
- **Tests** says whether a test case checks one of its rules, or a criterion of a change of it. Somebody who may not read the project's test cases is not
  told.

### On the page

![A page of requirements of a made-up shop with the panel Depth beside the text: the bar over the text says how many requirements and criteria the page has and how many cases are open, and the panel lists the cases of the requirement in which the cursor is, each with the criterion that answers it, "not needed" with the reason, or "no answer yet"](assets/page-depth.webp)

The [bar over the text](editing.md) of a requirements document and of a feature says **4 requirements, 14 criteria** and what is open: **3 open**, **cases not
checked yet**, or **complete**. It follows the text within two seconds, also when a suggestion is accepted, rejected or undone, or when somebody
else types. A press opens the panel **Depth** beside the text; a press on the open ones shows these alone. In a design, a product page, a page
of the design map or a work item there is no such line.

- **The panel** (`apps/web/src/specs/depth/`) shows the requirement in which the cursor is, else the one that you read, with its cases in the order of the project's list. An answered one
  names its criteria, and a press goes there; one that is not needed says why and who said so. In a page without a requirement it says how to begin.
  Before the first requirement it lists those of the page, and a press on one shows its cases; on a phone the panel stays open for them, and the text stands
  at the requirement once you close it. In a page from before, whose rules have no numbers, it says so and has [**Number the rules**](#numbers-come-by-themselves).
- **An open case has three answers.** **Let the agent fill it** asks the agent in the chat for the missing criterion, which comes as a suggestion into
  the text. **Not needed** takes one sentence that says why; the agent does not ask again, and **Take back** opens the case again. **Ask somebody**
  writes a comment at the requirement and tells the person whose name is in it; the case stays open until it is answered.
- **Show all open** lists the open cases of the whole page by requirement, and **Let the agent fill the gaps** gives them to the agent in one request.
  Cases that nobody looked at yet have **Let the agent check the cases**.
- **In the tree** beside the page each feature and folder says **complete** or how many cases are open, with everything below it. The home of the project has one
  line for all features.
- **Approving** a page names the open cases, up to five requirements, and lets you approve anyway.
- Whoever may not edit the page reads the panel without the three answers. A [guest](guests.md) who was given the page sees how each case stands, and not
  who said so, why, or in which comment.

**The agent** reads the same numbers and the open cases with each page, and writes down what it finds with
[`record_requirement_cases`](mcp.md#record_requirement_cases): which criterion answers which case. An answer that stands only in a suggestion counts once
a person accepts it, and what a person said is never overwritten.

### Where the numbers are

The numbers are kept beside the page (`requirement_count`, `criterion_count`, `case_counts` of `spec_documents`) and worked out after each new revision and
after each answer to a case; whoever asks first after a failure works them out. So the list of 1,000 features reads no text.
`GET /api/v1/orgs/:orgId/spec-projects/:projectId/features/numbers` answers with them, also for an API token with `specs:read`: one row for each feature
that the caller may read, and the sums of these. Somebody with a part of the project gets that part and its sums only.

## How a feature works inside

The feature document says what a feature does for people. How it is done (what it is made of, what happens in which order, what it
stores, what was decided and why) stands in a second lasting document: the **design of the feature**, a
[system design document](design-documents.md) of the scope Feature. The design of a spec tells of one change and stays with that spec;
the design of the feature says how the feature works after all of them. A feature has one at most, and it is a document like every
other: edited together, commented, with a history and an export. (MAP-4, `apps/platform-api/src/specs/feature-designs/`,
`apps/web/src/specs/feature-designs/`.)

**Where it is.** The [line under the name](editing.md#what-there-is-to-know-of-a-document-in-one-line) of a feature says how it stands with
its design; a press opens **How it works inside** with the way to it, and the design names its feature there. With `specs.full_depth` both have **Where it lives on the map** there, which opens the map with [the parts of this feature](design-documents.md#the-features-on-the-map). In the tree beside a design, on the map of the system and in the lists of the Design page the designs of the features
stand together under **By feature**. The map also names the designs of specs there, but no more once a spec is finished and what it decided stands
in the design of each feature that it changed. **How features work inside**, in the menu (**…**) of the Features page, lists every feature with how new its design is.

**The first time.** On the page of a feature without one, **Let the agent write it** makes the document and has the agent propose its
text; **Write it myself** opens the form for a new design with the feature chosen, or, where it has a place already, that place. In the list, a mark in front of features chooses up to 20
at once; those with finished specs and without a text are chosen already. The agent reads the designs of the feature's finished specs, the
newest 20 in the order in which they were finished, and the code of the project's repositories. Without a finished spec that has a
design and without a repository there is nothing to write from: the page says so, and no document is made.

With `specs.full_depth` (DGN-3) this text says more, and what is not settled first:

- It begins with **Not settled yet**: each open [flag](comments.md#flags) of the feature with its question, what the code does today and what changes when it is decided the other way. A point that the answer
  says nothing about stands there too, with the words that nobody has looked at it yet. An update after a finished spec adds the points that came since then, and leaves the paragraphs that are there.
  A value that was changed in the design ("10 seconds" for "5 seconds") makes no new question of a paragraph, and a decision still finds it.
- Its sections are those of [the designs that a long run writes](recovery-runs.md#the-designs-of-the-features).
- The agent reads which feature stands above this one and which are parts of it. The design of a feature with parts says what they share, links each, and tells the way of none.
- **Without any code**, a feature that somebody has written gets a proposal: each choice with two or three ways, what speaks for and against each, and one that is recommended. Without a word in the
  feature there is still nothing to write from.
- When a flag is decided, the design gets a suggestion at its paragraph, also when the decision was made before somebody accepted the text.

**A place from the start.** With the switch `specs.full_depth` every feature has its design in the tree of the designs at once, under the same feature as in the
tree of the requirements: a page that nobody has written yet is an empty place, which says what belongs there and has **Write it myself** and, once
somebody wrote something on the page of the feature, **Let the agent draft it**. The page itself is made with the first word, so an empty place
counts nowhere: not in the 1,000 designs, not in the export, not in the search. (DGN-5, `feature-designs/places.ts`.)

- What is typed stays in its field while the page is made, and goes into the text when its editor is open. Without a connection it waits in the browser's
  tab, also over a reload. Two people who begin at the same moment write in one page, one after the other's words.
- A feature that only holds others together (it has features below it and nobody wrote in it) has no design and no place, until somebody writes in it.
- What is done with the feature is done with its design: it is renamed with it while the design has the feature's name, moves with it in the tree,
  is retired, deleted and restored with it, and is copied and merged with it.

[Reverse engineering](reverse-engineering.md) writes a design for each feature that it finds in the code. That document is the design of
the feature from the start: one that is proposed for a piece of the system and called `<feature>-design` or "<feature> design" gets the
scope Feature when it is created, or when its feature is, and the feature has no other. (QAL-2, `featureOfProposedDesign` in
`agent-chat/proposals.ts`.)

**When a spec is finished** and has a design that somebody wrote, the agent brings these up to date, each in one run beside the one for
the feature's own document:

- the design of each feature that the spec changes. A feature without a design gets none by itself;
- the design of a part or a piece of the system (scope Service or Module), only when the design of the spec links to it, names one of its
  components with `#`, or describes a component of the same name. At most 10 for one spec.

A spec without a design, or whose design still holds only its lines of guidance, suggests nothing here.

What the agent writes is a **suggestion** on the design, and each says where it is from: the spec and the day it was finished, why, and
what stood there until then. When a spec decided something else than the design says, or than an earlier spec, the later one holds, and
the suggestion says so. The design tells what is, not what changes: a passage such as "we will add a table" is left out, and the run
counts it as skipped. When two specs are finished one after the other, the second run reads both, and its suggestions take the place of those
that wait. What a person rejected is not proposed again. The design names the parts and pieces that the feature uses, so that the map can show
[who uses a part](design-documents.md#the-map-of-the-system).

**How new it is.** The line and the list say one of these:

| What it says | When |
|---|---|
| Nobody has written it yet | The feature has no design; with how many finished specs have one to start from |
| The document is there, but it has no text yet | Nobody wrote in it, and no suggestion waits |
| The agent is working on it | A run is queued or at work |
| 2 finished specs are not in it yet | A spec with a design was finished, no run read it, and nobody changed the design since |
| The requirements of the feature were changed after it was written | With `specs.full_depth`, while nothing of the feature is built: its page has a new rule, or one that says something else. A value that alone changed has [a way of its own](value-changes.md) |
| 3 suggestions of the agent wait in it | They wait for a person |
| It is up to date | None of these |

A design that is out of date has a card, **The design is out of date**, which names the newest of those specs and why the agent did not read it
(the reasons are [those of a feature](#not-updated-automatically)). **Bring it up to date** starts a run for all of them. A person who changes
the text of the design after the finish has brought it up to date by hand.

While nothing of the feature is built, the card names the day on which the requirements were changed. **Bring it up to date** gives the agent
the lines that are new, that say something else and that are gone, with the design and the page as they are; it reads no code. What it
suggests stands on the design, and the rest of the design keeps its words. Once the agent has read the page, or somebody has written in the
design, the card is gone, also when every suggestion was rejected, until the page changes again. Whoever may not start the agent gets
**Read what changed**, with the page then and now beside each other.

The switches are those of the feature updates: `specs.feature_updates` for the runs after a finish, `specs.agent_drafting` for every run. A
retired feature keeps its design, and no run changes it. With the switch `specs.full_depth` the design is retired, deleted and restored with its feature;
without it, the design of a feature that is deleted stays as a document of the scope Feature without a feature.

## Live, planned or retired

Every list item and every paragraph under **Requirements** and under **Behaviour and rules** is a rule of the feature
(table rows, code, quotes, pictures and lines of guidance in italics are not), and so is each criterion of a
[requirement in full depth](#a-requirement-in-full-depth). While specs are in work, a
feature document says what holds today, and some of its rules are about to change. A rule can have an id
(`REQ-BIL-014`), name the lines of code it comes from, and say whether it was read in the code, concluded by the agent or
confirmed by a person: [rule-evidence.md](rule-evidence.md). A rule keeps today's words until the
spec that changes it is finished and a person accepted the feature's update, and it says that it will change.

### Which criterion changes which rule

A spec's requirements document (a bugfix spec's bug analysis) has a section **Rule changes** in its side bar. Under **Link a
criterion to a rule**, Editors and above pick an acceptance criterion, a rule of a feature the spec changes, and what the
criterion does to it:

- **Changes it**: the same rule gets other words or another value;
- **Replaces it**: another rule takes its place;
- **Removes it**: nothing takes its place. A reason is needed.

When the agent drafts or refines the requirements of a spec that names features, it reads their rules and proposes such
links. They are listed as **Proposed by the agent** and count for nothing until someone presses **Accept**; **Dismiss**
takes one away. You may accept a link before the suggestion with its criterion: it shows the words of the draft and
"(not in the document yet)" until the criterion is in the text. A link stays with its criterion when the document is renumbered or reworded. When the criterion is
deleted, the link says that it is no longer in the document, and it decides nothing once the spec is finished. When a
feature is taken off the spec, its links go with it, and they do not come back when it is chosen again: the dialog
**Features this spec changes** says how many before you save.

Linking is optional. A project that links nothing sees no marks, and its features are updated as described
[above](#when-a-spec-is-finished).

### What a feature shows

- In the text, a rule that an open spec changes has a mark at the end of its line, such as "Will change with Raise the
  card limit". The mark is not part of the text: it is in no export, version or copy. Press it to see the
  new wording in the section **Rules**; **Show in the text** there goes back to the line.
- The section **Rules** lists every rule. A rule in the text says since when it is live and through which spec, when a spec
  gave it its words. A rule that will change shows today's words, then each open spec with the wording of its criterion.
  **Retired rules** are those that left the text with a finished spec, each with its date, its reason, that spec and
  the rule in its place.
- A [requirement in full depth](#a-requirement-in-full-depth) stands there as a title with its criteria below it. The numbers of the section, of
  its filters, of the tests and of the check of the code count the criteria. Where a filter leaves out the title, it is still
  named above the criteria that are listed.
- **Show** at the top filters the list: **All rules**, **What is live today** (the rules as they hold now, without
  anything that is only planned), **Changing** and **Retired**.

### Where a spec stands

Nobody sets a state. It is worked out from the spec each time it is read:

| State | When | What the features show |
|---|---|---|
| Planned | No work item of the spec has started. | The mark, and the new wording as planned |
| In work | A work item is in progress, in review or done, and the spec is not finished. A spec that was finished and opened again is in work. | The mark, and the new wording as in work |
| Finished | The spec is [finished](#when-a-spec-is-finished). | Until a person accepts the feature's update: "Changed by …, not updated here yet". After it: the new words, live since the day the spec was finished |
| Canceled | Every work item of the spec is Canceled, or the spec was deleted. | Nothing: the rule is live as before. A restored spec has its marks back |

- When people linked criteria to rules, the finished spec's update changes only those rules and adds the new ones: a line
  of the two sections that nobody linked keeps its words, whatever the agent answered.
- A rule that stays keeps its id, and with it the code it rests on, whatever the agent made of the line. A rule that the
  spec replaces makes room for one with a new id.
- A rejected suggestion leaves today's words and the mark. Someone who writes the new words by hand later makes them live
  just the same.
- Two specs can change one rule. Both are shown; the first to finish gives the rule its words, and the other still
  changes it.
- Reopening a finished spec takes its dates back: its rules are in work again.
- A line that someone deletes by hand is gone without a mark. When it comes back within 30 days (an undo, a restored
  version), it is the same rule.

### What agents are told

The agent in the chat and coding agents get the state with the text. `read_spec_document` answers a feature document with
`ruleStates`: the rules that will change, with today's words and the planned ones; and a document of a spec that is not
finished says which of its criteria are only planned. `search_specs` marks a result of such a spec (`specState`), and a
work item's brief lists the rules its spec changes. Asked for today's limit, an agent answers the one that holds today.

The kill switch `specs.rule_states` turns all of this off; the links are kept.

A whole feature can be retired too, with everything in it: [Retiring a feature](#retiring-a-feature).

## In a repository

The repository export ([repository.md](repository.md)) writes each feature to `.nexgile/features/<name>.md`, the
document's text byte for byte, whatever the repository's specs and steering folders are. The export includes them
with the product, steering and design documents and the skills.

The import reads them back. Each `.nexgile/features/<name>.md` goes to the feature last synced from that path, else to
the feature of that name, and is planned like any document (unchanged, the repository's side, merged, or a conflict to
resolve). A file with no feature of its name becomes a new feature, titled by its first `# ` heading (its name when it
has none). Files in a folder under `.nexgile/features/`, and files that are not `.md`, are left alone. A file name the
name rule refuses is `invalid_name`, a file over 256 KB is `too_large`, and a new feature whose name a feature deleted
in the last 30 days still holds is `name_reserved`.

What the rules rest on goes into `.nexgile/features/sources.json` beside them ([repository.md](repository.md#sources)).

Once a feature has been exported, its name is its file name in the repository: Rename then changes its title only, and
a new name is refused.

## The feature tree

Features can sit under other features: "Saved cards" under "Checkout", "Card token" under "Saved cards", and so on,
five levels at most. Each feature keeps its place among the features beside it, for everyone in the project, until
someone moves it.

- A new feature goes last at the top level.
- A feature cannot go under itself or under one of its own sub-features, and a move that would take it or its
  sub-features past five levels is refused. The answer says why: "The feature cannot go there."
- When a feature is deleted, its sub-features move up to where it was: under its parent (or at the top level), in
  its place among the features there, in their order. They go back below it when it is [restored](#renaming-and-deleting).
- Moving a feature changes neither its text nor when it was last edited.
- Under each feature are the specs that change it, open ones first, and each feature and spec says how many comment
  threads hold a comment you have not read yet. A thread counts until you open it, and again when someone else
  answers.
- A pencil with a number says how many [suggestions](suggestions.md) wait in the feature's document for somebody to accept or reject them.
- The agent can propose a move in the chat ("put Saved cards under Checkout"). Nothing moves until you confirm it, and
  it is refused, with a sentence saying why, if the tree changed since in a way that no longer allows it. A rename
  applied first is followed: the move then names the feature by its new title
  ([Applying a reorganisation](skills.md#applying-a-reorganisation)).
- The agent knows the tree: its chat lists the project's features in the tree's order, each with the feature it sits
  under. The built-in skill **Organise features** ([skills.md](skills.md#organise-features)) uses it to propose a
  clearer tree: merges, nesting, splits and renames.
- **Copy project** keeps the tree of the features it copies.
- A feature that [will be retired](#retiring-a-feature) says its day on its row. Those that are retired stand below the tree, in
  the group **Retired**.

The features a project had before the tree came were put in the order of their titles.

### On the page

The Features page and the left side of a feature's page show the same tree (DOC-2.2). This is how it is without the switch `specs.full_depth`. With it,
the page has the [views, the search and the filters of its own](#what-there-is-and-what-is-open): **A to Z**, **Last changed**, **Open first** and **Find a
feature**; the specs of a feature stand below it once **Changes below each feature** is chosen under **Show**; and the buttons that move a feature, its unread
comments and its waiting suggestions are under **Details**. Dragging and the keys are the same, and **Space** opens the details.

- **Views.** **Tree** shows the features under their parents. **A-Z** lists every feature at one level by title, and
  **Recently edited** lists them with the last edited first. Each feature keeps its specs under it in every view.
- **Filter by title** narrows all three views to the features whose title holds the text, in any case and in any
  script ("ｗａｌｌｅｔ" finds "Wallet"). In Tree, the features above a match stay so that you can see where it is.
  The view and the filter are kept in the page's address, so a reload, Back or a shared link keeps them.
- **Unread comments.** A feature or spec with a comment thread you have not read shows a dot with the number of such
  threads. It is yours alone: the others see their own. Opening the thread clears it.
- **Moving a feature** (Editors and above, in the Tree view):
  - drag the feature onto another one: onto its middle to put it under it, onto its top or bottom edge to put it
    before or after it;
  - or select it and press **Alt** with an arrow: Up and Down move it before or after the feature beside it, Right
    puts it last under the feature above it, Left takes it out to just after its parent;
  - or use the **Up**, **Down**, **In** and **Out** buttons above the tree, which do the same.
  With a filter on, Up and Down pass over the features the filter hides. Each move shows at once and says where the
  feature went ("Saved cards moved under Checkout: level 2, 1 of 1."). A move that cannot be made says why under the
  view and filter, for example "A feature cannot go under itself or one of its own sub-features." If the server
  refuses a move (someone else changed the tree meanwhile), the feature goes back and the sentence says so.
- **Keys.** The tree is one stop of the Tab key. Up and Down go through the rows, Home and End to the first and last,
  Right opens a closed feature and then goes to its first row, Left closes an open one and then goes to its parent,
  and Enter opens the feature or spec. A screen reader announces each row's level and position ("level 2, 1 of 3").
- **Beside a feature or a spec.** One tree stands at the left of every document, with the folders, the specs and the features with
  their rules ([The tree beside a document](spec-folders.md#the-tree-beside-a-document)). A feature moves there in the same ways.

## Renaming and deleting

**Rename** changes the title, and the name while the feature has never been exported. **Delete** (Admins and Owners)
asks first. The specs that changed the feature are kept, the feature drops out of their lists, its sub-features move up, and its name
stays reserved for 30 days.

The first line of the page follows a new name while it still says the old one, and so does the first line of the feature's design. A first line
that says something else stays as it is, and so does the text of an approved page.

So long, Admins and Owners can **Restore** it, under **Deleted specs and documents** at the end of the page Requirements: with its text, rules,
confirmations, sources, comments and versions, and in the lists of its specs. It stands where it was, under its parent while that is there and
has room below it, else last at the top. The sub-features that moved up are below it again, but not one that somebody put elsewhere since,
nor one that would go too deep now. Demands that its rules answered are answered again.

A feature that the product had and no longer has is better [retired](#retiring-a-feature) than deleted: its text, its rules and
the reason stay to be read.

## Retiring a feature

**Retire this feature** on a feature's page makes a plan: the reason, the day, the feature that takes its place (or nothing), who is
touched and how they are told, and who approves it. Nothing is deleted at any step, and nothing is switched off by it: the plan says
what becomes of the feature, and people do the work.

1. **Asking.** The plan goes to the approver, somebody else who may approve in the project (Admins and Owners). Whoever asks can
   approve it only when nobody else may. The approver is told in the app and by email, and so is whoever stands in for them while they
   are away ([deputies.md](deputies.md)). The plan makes a Quick spec, "Retire Till", which holds the work, and asks for its
   [impact report](impact.md): **What still uses it** opens that report.
2. **The answer.** A refusal needs a reason, and the plan is kept under **Earlier plans**. After an approval the feature says **Will
   be retired on** its day, on its page and in the feature tree. Until then it holds as before, and its text can be edited. Another
   reason, day, replacement or approver asks again; who is touched and how they are told can be changed at any time. **Withdraw the
   plan** ends it.
3. **The day.** Days are counted in UTC, and an hourly job retires the feature on its day. A plan for today, or one
   whose day passed while it waited, is carried out as soon as it is approved. Whoever asked and whoever approved are told.

### What a retired feature is

- It stands in the group **Retired** below the feature tree, and does not count towards the 1,000 features of the project. Its
  sub-features move up to where it was, as when a feature is deleted.
- Its page opens as before and says since when it is retired, why, and what took its place. Its text can be read and not changed;
  comments stay.
- It is no part of what the product does today. Its rules are left out of the project's lists and counts of rules, demands that only
  its rules answered are open again, and no new spec, test case or demand can be linked to it. The repository export no longer writes
  its file, and an import does not make it anew from a file of its name.
- The agent does not count it to the product. The chat's list of features leaves it out, and a chat that was opened on its page is told
  since when it is retired. `read_spec_document` and `search_specs` still find it and say **retired** with the day (`retirement`), and
  for a feature whose end is approved, the day until which it holds.

### What is left of it

The panel on the feature's page lists, before the day and after it:

- **Open work on this feature**: the open specs that change it, with their open work items. Editors say for each whether it **goes on** or
  **stops**, with a note. A work item without an answer of its own follows its spec. This records the decision and closes nothing. When two people
  answer at the same time, the second one sees the first answer before it is replaced.
- **What it leaves behind**: code, switches, data, documentation, tests and API contracts. Tick what the feature has, and **Make work
  items** makes one for each, under the plan's spec.
- **Test cases that check only this feature**. Once it is retired they no longer count as missing a rule, and **Set 3 test
  cases to Deprecated** takes the proposal for all that are listed. A test case that also checks a rule of another live feature is not among them.
- **Leftover code**: the places that the feature's text links to or that its rules were read in
  ([rule-evidence.md](rule-evidence.md)), as long as they are there. Each push to the default branch is looked at after the day too, and a
  place that is gone leaves the list. Code that nobody linked or named is not known here.

### Bringing it back

**Bring it back** asks for a reason and makes the feature part of the product again at once, with its text, rules, comments and
versions. It goes back to its place in the tree when its parent is still there and has room below it, and to the top otherwise;
sub-features that moved up stay where they are. It needs room:
with 1,000 features in the project it is refused until there is one less. The plan stays under **Earlier plans**, with who brought the
feature back, when and why. Work items that were made, and test cases that were set to Deprecated, stay as they are.

The kill switch `specs.feature_retirement` stops new plans, answers and the day itself. Features that are retired stay retired, and can
still be brought back.

## Who can do what

| | Owner, Admin | Editor | Commenter | Viewer |
|---|---|---|---|---|
| See the Features page, a feature and what changes it, what it is connected with and its rules, and a spec's rule changes | yes | yes | yes | yes |
| Comment and suggest on a feature | yes | yes | yes | |
| Edit a feature, accept its suggestions | yes | yes | | |
| New feature; link a spec to features (New spec, Edit in the header) | yes | yes | | |
| See how a feature works inside, and how new its design is | yes | yes | yes | yes |
| Let the agent write or update the design of a feature, or write it | yes | yes | | |
| Link a criterion to a rule, change or remove a link, accept or dismiss a proposed one | yes | yes | | |
| Rename a feature; move it in the feature tree | yes | yes | | |
| Delete a feature | yes | | | |
| Read a feature's plan to be retired, and what is left of it | yes | yes | yes | yes |
| Plan it, change or withdraw the plan, decide about open work, make its work items, bring the feature back | yes | yes | | |
| Approve or refuse the plan | who is named as its approver, or stands in for them | | | |

The server checks each of these; the page only hides what a person may not do. Another organisation's people never see
the project's features.

## How much room a project has

A project holds 1,000 features and 1,000 designs. Retired and deleted ones take no room. One more than that is refused wherever it
comes from: made by hand, created from an answer of the agent, brought back, restored, copied or imported from a repository. What is
there is never changed or cut for it, and can be edited as before.

**From 900 on** the pages Features, Requirements and (for designs) Designs say how much room is used, and in how many weeks the rest
is used up when the project goes on growing as in the last four weeks. One large import does not count as growth. Somebody who sees
only a part of the project is told nothing, for the number says how many others there are. A run that writes features from code says
before you approve it when what it proposes does not all fit ([recovery-runs.md](recovery-runs.md)).

Two buttons stand beside it:

- **Show what can go** lists features, or designs, that may not be needed any more, each with the reason: nobody wrote a word of their own in them, their
  feature was retired or deleted (designs), the code that they name is gone, another one has the same title, or nobody changed them for
  a year. Nothing is done there. Open each one and decide.
- **Divide the project**, for those who may make a project: choose the parts of the product that get a project of their own. Each is
  copied with everything below it and with its designs, as [Copy project](getting-started.md) copies them. Then those who may delete
  features can press **Delete them here**. What was deleted can be restored for 30 days. With `specs.full_depth` the one design of a
  feature is deleted and restored with it; the dialog says so when the designs were not copied. Specs, work items and their history
  stay in the first project. Whoever closes the dialog in between has both, and loses nothing. If the copy stops in the middle, nothing
  can be deleted here: the home of the new project offers **Copy the rest**, and once everything is there the dialog offers **Delete
  them here** too.

In a project with more than 200 features the tree opens with its first level only, each row says how many features stand below it, and
the search stands above the tree from the start.

## Limits

| What | Limit |
|---|---|
| Features in a project | 1,000, without the retired ones |
| Features deleted by one request | 50 |
| Features a spec changes | 20 |
| A feature's text | 256 KB |
| A name | 64 characters: lower-case letters, digits and dashes, starting with a letter or digit |
| A title | 200 characters |
| Levels of the feature tree | 5 |
| Designs of one feature | 1 |
| Features whose designs the agent is asked for at once | 20 |
| Finished specs that one run reads for a design | the newest 20, 300,000 characters together |
| Parts and pieces that one finished spec brings up to date | 10 |
| Specs listed under a feature in the tree | 50 (with the whole number) |
| Specs listed in a feature's section **Changes** | 1,000 |
| Rules read from a feature | 2,000 lines, 4,000 characters of each |
| Criteria of one spec linked to rules | 200 |
| Retired rules listed in the section **Rules** | 500, newest first |
| Retired features listed below the tree | 500, newest first |
| A plan to retire a feature | a day at most 10 years away; a reason of 1,000 characters; who is touched and how they are told, 2,000 each |
| What the panel of a plan lists | 100 open specs with 200 work items, 200 places in the code, 100 test cases (each with the whole number), 20 earlier plans |
| Rows of each group of the section **Everything of this feature** | 100 specs, designs and system design documents; 500 work items; 200 code links and test cases; 100 themes (each with the whole number) |
| Items of each group in the Connected graph | 12 (then how many more) |
