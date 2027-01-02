# Getting started with Specs

Specs is where a team plans features and fixes as written specs: requirements, design and tasks, reviewed and
approved together. This page shows how to start in the web app (SPC-16). Who may do what is in [roles](roles.md);
editing a document together is in [editing](editing.md).

## Open Specs

Sign in, choose the organisation in the switcher at the top, and press **Specs** in the header, beside **Cowork**
(`https://<your Nexgile address>/o/<organisation>/specs`). The header marks the product you are in; **Cowork** takes
you back to the organisation's workspaces. If your organisation has Specs turned off, the header shows no **Specs**.

The list shows every project you can see, with its key, how many specs it has, your role in it and when something
last changed there, most recent first. A project you were just added to appears without reloading: when you come back
to the tab, or within 30 seconds.

Switching organisation while you are in Specs takes you to the other organisation's Specs. The start page (`/`)
opens the product you last used in your organisation: Specs if you were last in Specs, otherwise Cowork. This is
remembered per browser.

## Create a project

You need to be an organisation owner, admin or editor. Organisation viewers can't create projects: ask an admin to
create one or to add you to one.

1. Select **New project**.
2. Type a **name**, up to 120 characters. Specs suggests a **key** from it, for example `NC` for "Nexgile Checkout".
   The key is the short name in the project's addresses and in work item keys (`NC-12`): 2 to 6 capital letters and
   digits, starting with a letter. If another project of the organisation already uses the key, you are told before
   you create the project; choose another one.
3. Add a **description** if you like (up to 2,000 characters).
4. Choose who can see it: **Private** (only the people you add, and the organisation's owners and admins) or
   **Organisation** (everyone in the organisation can view it; you still choose who may edit).
5. Select **Create project**. The project opens, and you are its **Owner**.

You can change the name, key, description and visibility later under **Settings**, **General** (owners and admins).
The key can't change once the project has work items, because their keys use it.

### Start from another project (Copy project)

When your team runs many similar projects, start the next one from a good one. Open the project, select **Copy
project** on its page **Requirements**, and give the copy a name and key (the dialog suggests the project's name with "(copy)"
and its key with a number, `NC2` for `NC`). You need to be an organisation owner, admin or editor, and able to see the
project; your role in the project doesn't matter.

Then tick what to copy; everything is ticked at first:

| Part | What the copy gets |
| --- | --- |
| Product documents | The product documents as they are now, without their history |
| Steering documents | The steering documents the agent follows, with their settings |
| Design documents | The design documents and their categories |
| Folders of the specification | The [folders](spec-folders.md) in their order, each with the line that says what belongs in it, and in them the product, steering and design documents that are copied too. A team gets the same structure for its next specification |
| Feature documents | What each feature of the product does today, in the same tree, without the specs that change it. Each [rule](features.md) keeps its number. Who confirmed it, where it comes from and which code does it stay behind: nobody has looked at that for the new product yet |
| Skills | The agent's skills, with any changes your team made to the writing rules |
| Templates | The templates new documents start from |
| Terms | The words this project agreed on, and the ones it does not use |
| Labels | The work item labels and their colours |
| Phases | The phases, with their dates moved so the first one starts today and the gaps between them kept |
| Settings | How the project works: its settings for pull requests, checks (with the days after which somebody is asked again), releases, the scope, new code, standards, Figma, requests of other projects and approvals, the word for its places, its variants, and the work item statuses. The person who answers requests of other projects comes along only when they may write in the copy; until you name somebody, its owners and admins are asked |
| Automations | Each automation, **turned off**; once you turn one on it runs as you. One that names something of the old project, such as one of its specs, or that your role can't set up, is left out, and the dialog says how many were |

**Links lead to the copy.** A link in a copied text with the whole address of a page, such as one that somebody pasted, and a mention of a component
(`#BillingService`), lead to the copy's own page when that page was copied too. A link to something that stays behind, such as a spec, a work item or a
comment, still leads to the old project.

A copied document gets files of its own: the pictures, prototypes and videos it shows are stored once more, so the copy
needs nothing of the old project. They count toward the organisation's [storage](../cloud/usage-and-quotas.md). When too
little is left for them, the dialog says so and nothing is made.

Never copied: specs, work items, tests, feedback, releases, members, repository connections, comments and document history (each copied
document starts with one version, "Copied from NC"), knowledge files, and what people found out and decided in the old project, such as its open points
and change requests. You are the copy's only member, as its owner;
add people as for any project. The copy isn't kept in step with the project it came from.

Select **Copy project** behind the three dots of the page **Requirements**. The new project opens when everything was copied. If a part can't be copied (for example
because the copy would pass a limit), the copy stops there: the dialog says which part and why, the parts before it are
in the new project, and **Open** takes you to it. You can copy 10 projects an hour.

**A copy that is not complete.** The copy also stops when the server goes away in the middle. The home of the new project then says
**This copy is not complete** to those who may archive it: at which part it stopped and why, what is missing and what is there.

- **Copy the rest** brings what is missing, from the old project as it is now. Each part is copied whole or not at all, so nothing
  comes twice. What was made in the new project meanwhile under the same name stays as it is, and the page says how many things that
  were. It needs what copying needs: you may make projects, and you can open all of the old project. While the old one is
  archived or closed to you, the notice says so.
- **Keep it as it is** ends the notice. What is missing can't be copied later.
- **Archive project** takes the new project away.

A copy that says nothing for three minutes counts as stopped. While it goes on, the page says how many parts are there, and follows by itself.

## Set up the agent

The agent (**Draft with agent**, **Refine with agent**, **Ask agent** and **Ask the agent**) works on the
organisation's shared AI connection, with the organisation's own key. Until an organisation owner or admin sets one
up, the tab **Agent** of a document and **Ask the agent** show a card that says so instead of the agent's controls.

- **Owners and admins:** open a document of the project, then the tab **Agent**, and select **Set up**. Choose the
  provider, paste a key of your account with it, and select **Connect**. The connection is shared with every workspace and
  becomes the organisation's default; the card goes away and the agent is ready, on the same page. The organisation's **AI**
  settings page (`/o/<organisation>/settings/ai`) does the same and more ([organisation-ai.md](../cloud/organisation-ai.md)).
  Every other page that asks the agent for something, such as **Suggest themes** in Feedback, says that
  none is connected and has **Connect an AI provider**, which opens the same form over that page.
- **Everyone else:** the card says that an organisation owner or admin sets it up, with a link to the AI settings page,
  which you may read. Ask one of them.

How the agent works and what it keeps is in [agent drafting](agent-jobs.md).

## Add people and choose their roles

Open the project, then **Settings**, **Members**. To add someone, start typing their name or email, pick them, choose
a role and select **Add**. They get a notification and an email that say who added them, what they can do and how to get
there. Only people who are already in the organisation can be added; organisation owners and admins also see a link to
invite someone new to the organisation.

| Role | Can |
|---|---|
| Owner | everything, including making someone else an owner and archiving the project |
| Admin | everything an editor can, plus approving phases, deleting specs, managing members, connecting repositories and changing the project's settings |
| Editor | create and edit specs, accept or reject suggestions, resolve comments and work on tasks |
| Commenter | read specs, comment and suggest changes, but not edit |
| Viewer | read specs and their history |

**About roles** under **Members** explains the same in the app. A few rules:

- A project always has at least one owner. To step down as the last owner, make someone else an owner first; until
  then the row of the only owner says so, without another role and without **Remove**.
- Organisation owners and admins act as at least Admin on every project, and may also archive and restore it;
  organisation viewers are at most Viewer.
- Only an owner can make someone an owner or change an owner's role.

## The menu of a project

A menu stands at the left side of each project (SHL-1). It has eight places in four groups, in the order of the work, with
**Home** above them.

| Group | Place | What is there | Key |
| --- | --- | --- | --- |
| | **Home** | What waits for you, and how far the project is | `G`, then `H` |
| **Plan** | **Requirements** | Specs, features and product documents | `G`, then `R` |
| | **Designs** | The designs of the system | `G`, then `D` |
| **Build** | **Work** | The work items | `G`, then `W` |
| | **Tests** | Test cases, runs and bugs | `G`, then `T` |
| **Learn** | **Feedback** | What people say about the product | `G`, then `F` |
| | **Knowledge** | Files and notes for people and for the agent | `G`, then `K` |
| **Agents** | **Automations** | What runs by itself | `G`, then `A` |
| | **Skills** | What the agent can do | `G`, then `S` |

Below the line stand **All tools**, **Settings** and **Get started**. You see only the places that you have a right to and that
your organisation has not switched off. Somebody with access to a part of the project, and a guest, have their
few places directly in the menu.

- **Another project.** Press the name at the top of the menu, and type a part of the name or the key.
- **The numbers.** Beside Requirements: the comments that wait for you, beside Work: your items that are in progress, beside
  Feedback: what nobody has sorted yet. They change by themselves. A menu without them works as well: when they cannot be
  counted, they are left out.
- **All tools** holds what you need now and then, one line for each tool with what it is for. The search finds a tool by its
  name and by the name that it had before. The pin at the end of a line puts the tool into your menu, up to three of them. The pins
  are yours, for this project, in this browser.
- **Fold the menu** with the button in it: then it shows only the symbols, and the name when you point at one. It stays as you
  left it, in this browser. In a window under 1,280 pixels it folds by itself while the agent's panel is open.
- **On a phone** the menu is behind the button with its name, at the top of the page.
- **With the keyboard:** the first press of Tab on a page shows **Skip to main content**. Enter goes past the header and this menu, to the
  page itself.
- **The keys** work wherever you are not writing. Press `?` for the list of all keys. There you can switch the keys of one letter
  or sign off, for example when you speak to your computer.

**Names of before.** Until the end of 2026 the parts of a project were tabs in one line, and some had other names. Every address of
then still opens its page.

| It was the tab | Now |
| --- | --- |
| Specs | **Home**, and the list of the specs under **Requirements** |
| Features, Product | **Requirements**, beside Specs |
| Work items | **Work** |
| Design | **Designs** |
| Tests, Feedback, Knowledge, Automations, Skills, Settings | The same names in the menu |
| Agent | **All tools**, All conversations. The agent itself is on every page: **Ask the agent**, or `Alt+J` |
| Security findings, Open points, Questions for people, Topics, Sources to check | **All tools**, Quality and proof (Questions for people is now Question sets) |
| Releases, Demands, Scope, Changes | **All tools**, Planning (Demands is now Demand lists, Changes is now Change requests) |
| History | **All tools**, What happened |

Three tools had no tab, and are in All tools as well: Code and documents (the drift checks of the settings), What the old system
does (the long recovery runs), and Old and new compared (parity).

The pages that you reached by the tiles below the list of the features are in All tools too, each
with a line that says what it is for. The ones that you opened in the last month, three at most, also stand above that list
([What there is and what is open](features.md#what-there-is-and-what-is-open)).

## The ten words

Ten words come back on every page of a project. The pages explain them where you need them: the small (i) beside the name of a
page, and beside the heading of a dialog, opens a card with what the word means, when to make a new one, and when not. "See a
good example" in the card leads to [Good examples](good-examples.md). Beside the name of a page the (i) comes when you point at that
line or reach it with the Tab key; on a phone or a tablet it is always there.

| Word | What it is |
| --- | --- |
| **Requirement page** | What one part of the product does, in words everybody understands |
| **Criterion** | One sentence that is true when the product does what it should |
| **Design** | How a part of the system works inside: its parts, its data, and how they talk |
| **Work item** | Work for a few days, with a list of what must be true at the end |
| **Phase** | A time with a goal, and the work items that lead there |
| **Test** | Steps that show whether one thing works, and what should happen |
| **Feedback theme** | One problem that several people have, each in their own words |
| **Knowledge** | Files and notes that people and the agent read for this project |
| **Automation** | Work that the agent does by itself, at a set time or when something happens |
| **Skill** | Instructions that tell the agent how your team does one kind of work |

A feature has [one page](features.md#one-page-for-each-feature), so the card of the requirement page says: "The page of a feature says what it does. A
change says what will be different."

- **The card opens by itself** where the first one is made: on a page that is still empty, in the dialog for a new criterion, and
  in the dialog of the phases while there is none. Somebody who may only read finds it behind the (i).
- **It stays closed** once you closed it, in every project. That is kept in this browser, for you alone. On another computer it
  shows once more.
- **An empty page says what it is for**, with the way that is best for most people first. Who may not make anything there reads
  who can.
- **Designs, work items and tests are drafted from a requirement.** While a project has no requirement page, their empty pages offer
  **Begin with a requirement** first. Then one press asks the agent at once: **Draft from a requirement** opens the design of the only
  page that has none yet and drafts it there, and with several pages the agent asks you which one to take.
- **A search or a filter that finds nothing** is something else than an empty page. It says what was looked for, and one button shows
  everything again.

## Get started, in six steps

**Get started** at the lower end of the project's menu shows how far you are, for example "2 of 6", and
opens the six steps beside the page (HLP-1). They stay there on every page of the project, until the first change is built or you
close them. Whoever makes a project meets them at once. They are for people who may write in the whole project: a viewer, a commenter, a
guest and somebody with a part of the project do not see them.

| Step | It is ticked when | Where its button leads |
| --- | --- | --- |
| **Give it something to read** | | |
| Add documents ("or a recording", where the organisation takes [recordings](knowledge.md)) | the project has a file or a note that is being read or is ready | the button that chooses files, under [Knowledge](knowledge.md) |
| Connect your code | a repository is connected. The step then says [how much of it is read](../cloud/connect-a-repository.md) | the choice of the repository in the project's settings. Whoever may not connect one reads who can |
| **Build one change** | | |
| Write a requirement | a spec has requirements or a bug report of its own, or approved ones. A feature with requirements counts too | [**New change**](#say-what-you-want-to-build), with the cursor in "Say what you want to build". A spec that is begun opens, with a first sentence in the agent's box |
| Agree on the design | the design of a spec is approved, or a written design document belongs to a spec | the design of that spec, with a first sentence in the agent's box |
| Make the work items | the project has a work item that is not canceled | the button that makes work items from the plan, or the plan and a first sentence in the agent's box |
| Let Cowork build one | a run of Cowork is finished or has made a pull request, or a pull request is linked to a work item | **Run in cloud** of the first work item that can be built |

- **The project decides, not the button.** A step that a colleague, the agent or a program does through the API is ticked for
  everybody within five seconds. A step that is undone, for example because the only file was deleted, opens again.
- **Go on** stands beside the next step, which is the first one that is open. You may do the steps in another order. While the agent can
  [plan a product with you](#start-with-the-agent) that is new, **Connect your code** is next only before the first build, and **Write a requirement** leads to
  **Start planning** on the home (WLK-1). When somebody begins the first page without that plan, the order is the usual one again, at once and in every window.
- **The first sentence in the agent's box** is yours to change. Nothing is sent before you press Send.
- **The code and the agent's AI model belong to the organisation**, so two ways lead through its settings: **Connect GitHub or another Git
  server**, and the AI connection. **Back to the project** above those pages leads back to the page you came from, also after the trip
  to GitHub. It goes with the first page that is no setting.
- **Close them** with the button in the corner or with `Escape`. They stay closed on every page until you open them again. That is
  kept for you and this project in this browser; your colleagues have their own.
- **When there is little room,** in a window under 1,680 pixels, a document keeps its panel with the agent, the comments and the connections: the
  steps wait in the menu until you open them there. Then they take the panel's place, and a press on one of its tabs gives it back. On
  **Knowledge**, the drawings and a design they stay until you open one of the panel's tabs. They also make place for the agent's panel and for a
  side sheet as long as those need their room, and come back when they close. Under 1,280 pixels they lie over the page, and close when a button
  of theirs leads you on.
- **After the sixth step** you read "Your first change is built", with three ways on. Then the steps leave the menu. **Help**,
  **Get started with this project** opens them again.
- **Whoever comes later** does not find Get started in the menu: when the first work item was done before you got your role, the project's first change is not yours to
  build. [Where to begin](#go-on-where-you-were) on the home is for you, and **Help** opens the six steps for you too.
- **Have an old system instead?** opens [What the old system does](old-systems.md).

## The project's home

A project opens on its home (ACC-3). Its bar greets you by the time of day, has **New change**, and leads whoever may add knowledge to
it (**Add knowledge**, in the menu with the three dots). The home answers three questions, from the top down: how far is the project
([the five numbers](#the-five-numbers)), what waits for you ([Waits for you](#waits-for-you)), and what the agents do
([Agents at work](#agents-at-work)), with [Go on where you were](#go-on-where-you-were) beside it. The specs are on the page
**Requirements**. Below these the home shows, when there is something to show:

- **Plan the whole product with the agent** (GRN-1), with its button **Start planning**, while the project is new: see
  [Start with the agent](#start-with-the-agent).
- **Next steps for each area** (RPL-4), once the agent asked about the areas of a product that is partly built,
  partly new: see [Partly built, partly new](#partly-built-partly-new).
- **Ask the agent.** Type a question about the project and press Enter. A new chat with the project's agent starts with
  your question, and the agent panel opens on it. Shift+Enter starts a new line. The question is not sent at once in
  two cases: the panel already holds items or a skill for the next question, or the question is longer than 4,000
  characters. Then the panel opens with the question in its box, so you see what would go with it, and you send it from
  there. The agent needs an AI connection of the organisation's ([Set up the agent](#set-up-the-agent)).

  For a new product, press **Start planning** ([Start with the agent](#start-with-the-agent)), or choose the **Get
  started** skill (type "/" in the agent's box) and ask "Get started".
- **Nothing says yet what this product does.** While the project has code or documents of its own and no feature has a page,
  Editors and above see here **Write down what the product does**, the [one start](recovery-runs.md#the-start) for the whole product. In a project with
  code it stands in the place of **Start planning**. With documents only, **Start planning** stands before it: that way asks you first what the documents
  leave open.
- **Suggested next steps.** Up to six buttons for what the project needs next. Each one shows only to people with the
  right to act on it.

  | Button | Shows when | For |
  | --- | --- | --- |
  | **Write the product overview** | No product or steering document has text of its own yet: each still holds only its starter text. | Editors and above |
  | **Write the first spec** | The project has no spec and no feature. | Editors and above |
  | **Connect a repository** | No repository is connected. It opens **Settings**, **Repositories**. | Owners and admins |
  | **Plan the work items with no phase** | The project has phases, and an open work item has none. | Editors and above |
  | **Design the approved requirements** | Among the 20 newest specs, one has its requirements (or bugfix) approved and a design that is still starter text. | Editors and above |
  | **Cover the open acceptance criteria** | Among the 5 newest specs with tasks, one has an acceptance criterion that no task covers ([checks](checks.md)). | Editors and above |

  A button other than **Connect a repository** opens the agent panel with a new chat and a prompt in its box. Nothing
  is sent until you send it, so you can change the prompt first.
- **Rules of the features.** How many rules of the project's feature documents were read in the code, concluded by the
  agent, and confirmed by a person ([rule-evidence.md](rule-evidence.md#read-concluded-or-confirmed)). It is there once
  somebody or the agent said so of a rule.
- **Recent activity**, at the end, says who did what, newest first. Entries that follow each other and say the same
  are one line with their number. More than three things that somebody added or changed in one go, such as
  the files of a folder, are one line too: it names the newest and says how many more there are.

The home is read again when something changes in the project, when you come back to the tab, and every minute.

### The five numbers

The home begins with five numbers (SHL-2): how far the project is, from what is written to what
people say about it. Each one opens the list that it counts, and the list has as many lines as the number says. The
numbers count only what you may see: with access to a part of the project, they are of that part.

| Number | Counts | Is done | The grey line | Opens |
| --- | --- | --- | --- | --- |
| **Requirements** | The specs of the project, each by its requirements or its bug report, and the features of its feature tree. Deleted specs and retired features are left out. | It is **written**: it has text of its own, and nothing of the starter text is left to fill in, such as `<trigger>`. A title alone is not a text. | How many have an open flag: a comment that says what is wrong with the text ([its kind](comments.md#the-kind-of-a-comment)) and that nobody resolved yet. A normal comment is no flag. | The list of the requirements |
| **Designs** | The designs that somebody began: of a spec, and [of the system](design-documents.md). A spec whose design is still the starter text does not count. | It is **agreed**: the phase Design of its spec is approved. A design of the system needs no approval. A design no longer matches when it names a file that is no longer in the code ([linked files](drift-checks.md)), or when it and the code, or it and another document, say different things and nobody has decided which is right ([differences](drift-checks.md#differences)). It is then not agreed any more. After the decision its line says "Decided, the change is still to come" until both sides agree; it is agreed again at once when it was right, and with its new text when it is the one to change. | How many no longer match the code; when there are none, how many were decided and wait for the change. | The list of the designs |
| **Work** | The work items that are not canceled. Those of a deleted spec are left out. | Its status is **Done**. | How many are in progress and how many are blocked. | The work items |
| **Tests** | The acceptance criteria of the requirements and bug reports. Those of a requirement that is "not now" are left out, and of a bug report what it says happens today. | An **active** test case checks it ([test cases](tests.md)). A draft does not count. | How many criteria have no test. | The list of the criteria |
| **Feedback** | What came in during the last seven days ([feedback](feedback.md)). | Somebody looked at it: its status is not **New** any more. | How many themes that are open or planned grew in these days. | The inbox, with the last seven days |

A part that the project does not use says **Not used yet** and what it is for, with a link to begin. When one number cannot
be counted, that one says so, with **Try again**; the others are there. Somebody with access to a part of the project, and
a guest, do not see the number of the feedback, because feedback belongs to the whole project.

### Waits for you

Below the numbers stands one list of everything that waits for you in this project (SHL-3): each thing is one line with one button,
the heaviest first. You see the first five, and **Show all** opens the rest.

The order is always the same, for everybody and for the agent:

1. **Urgent, or its last day is over**: an urgent fix whose spec is owed; your own work items that are late, together as one line
   ("3 of your work items are late") that opens the list of just these; a blocked work item that has the priority Urgent or is
   overdue; a clause of a contract, a set of questions or an open point whose last day is over; a call of an automation that is
   dropped within a day.
2. **Somebody cannot go on without you**: an approval that you were asked for, a comment that asks you something, a blocked work item
   of yours, a call of an automation that waits, questions, [pages of the agent](ask-the-agent.md#take-over-what-the-agent-wrote) that somebody sent you to read and accept, rules to confirm, a [sample of rules](rule-checks.md#how-sure-can-we-be) that
   you are to grade, as long as it has a rule for you, texts from restricted sources, a clause that is due within 14 days, an [open point](open-points.md) that you are to decide (who may only comment writes there what they know, and
   it does not wait for them after that), an application whose people [cannot send feedback](feedback.md#connect) because its address is not
   allowed, if you may allow it, decisions of a meeting that somebody asked you to put into pages.
3. **Two things say something different**: a [difference](drift-checks.md#differences) that waits for you, code of which somebody
   [decided that it is wrong](drift-checks.md#what-follows-from-an-answer), as long as nobody has begun its bug, a comment in which the
   agent says what is wrong with a text, and a work item that you build whose
   [requirement says something else](work-items.md#when-a-requirement-changes) than when the work began. The bug waits for the person who has it. One that nobody has waits for the Owner and the Admins of
   the project, and for the person who decided.
4. **Something of yours is not finished**: a [run that writes the whole product](recovery-runs.md) which you started: its tree waits for your
   approval, it is paused and goes on only when you say so, it is over and pages of it are not in the project yet, or they are and flags on them are still open: **Decide** leads
   to its [report](recovery-runs.md#the-report), which says what to decide first (for five weeks); after it a chat in which the agent asked you something and goes on once you answered, for five
   weeks and unless you archive it; then a page that you look after ([alerts beside a page](checks.md#alerts-beside-a-page)): criteria
   without a test, a source that changed, a design that is out of date, work that was begun with other words, a page that is ready for approval; in this order. After
   them an [old system](old-systems.md) whose next step waits for a person, for everybody who may edit the project's documents. It
   is not there while an agent works on it and when its steps go on by themselves; experts who still answer do not hide it. Where the code
   and the old handbook differ, the line says how many differences wait. Once its rules are published, only what is to be decided waits. So does the
   reading of [the work already done](work-items.md#the-page) that you started, while it is paused and goes on only when you say so.
5. **Only a proposal**: [pages that the agent wrote](ask-the-agent.md#take-over-what-the-agent-wrote) in a chat of yours and that are
   not in the project yet, one line for each chat, for five weeks and unless you archive it; suggestions of other people and of the agent, what **Check against code** proposes, and what
   [the agents learned](skills.md#deciding-about-a-proposal) and propose for a skill or an automation, if you may accept it, the open
   points that the agent added while it worked for you and nobody accepted or dismissed yet, as one line,
   and [what a meeting decided](knowledge.md#what-a-meeting-decided) that you had an agent read, as long as it is on no page;
   and the finished items of [the work already done](work-items.md#the-page) that you had read, until somebody took them over or out, for five weeks.

Of the same weight, the one that waits longest is first. Among those that say something different, code that is wrong and whose bug has the priority High is first,
then the code against a document and the other code that is wrong; they come before two documents, and those before a flag. What somebody hid on a page with **Not now** does not wait here either.

| The button says | It leads to |
| --- | --- |
| **Decide** | the tree of the whole product that waits for your approval, the report of the run with what it left open, the difference, the open point, the address that people cannot send feedback from, the call of the automation in its run, or the texts that wait for your word |
| **Answer** | the comment in its document, your questions, the rules that you were asked about, the sample of rules that you are to grade, the questions of the agent in its chat, or an open point on which you may only comment |
| **Review** | the document that waits for your approval, the first suggestion in its document, the decisions of a meeting beside its text, the open points that the agent added, or the proposal for a status |
| **Settle** | two documents that say different things, a flag of the agent, or an urgent fix whose spec is owed |
| **Read** | the finished items of the work already done, the pages that the agent wrote for you in a chat or in a run, or that somebody sent you, a clause of a contract, what was made of your answers, a proposal of what the agents learned, a page whose source or requirements changed, your work item whose requirement changed, or why your work item is blocked when your role lets you change none |
| **Unblock** | your blocked work item |
| **Finish** | your work item that is late, or the list of them when there are several: finish it, or give it another day |
| **Assign** | the bug about wrong code that nobody has, with the choice of the **Person** ready: choose who does it, or take it yourself |
| **Begin** | your bug about wrong code: read it, and have the agent build it or say that you are at it |
| **Draft the tests** | the page whose criteria have no test, with that alert first; there the button opens the agent |
| **Go on** | the run or the reading of the work already done that is paused, or the old system, with its next step open |
| **Ask for approval** | the page that is ready, with that alert first; there the button asks whom |

- What a line is about leads to the same place as its button.
- **Not today** puts a line off until your next day begins, where you are: at 23:59 that is a minute, at 00:01 the whole day. It is
  gone on all of your devices and for nobody else, and what it is about does not change. **Put off** on the page of the whole
  list shows what you put off, and brings it back.
- A line goes when its thing is done, without a reload. If somebody else was faster, the page that opens says who did it.
- **Let the agent go through all five with me** opens the agent with a question in its box, which you send. The agent then shows you one line
  after the other and asks what you want to do. It decides nothing by itself, and you can stop after any of them: the others stay in the list.
- When one kind of these cannot be read, the list says which one, and shows the others.
- You only see what you may see and may do. If you stand in for somebody who is away, what waits for them is in your list, with their name.

### Agents at work

On the right stands what agents do in this project now, and what ended in the last day (SHL-4): building a work item in the cloud,
runs of automations, runs that write the whole product or recover the specs from the code, jobs on a document that somebody asked for, and answers of the agent in your own chats. A line says
what it works on, at which step it is, since when, and what it waits for; press it to open the run.

- What waits for a person is first, then what runs, then what waits by itself (for a place, for another item, for the next day), then what ended. You
  see five, and a button such as **7 more** opens the rest in its place.
- What ended says its result: the pull request, the recording, the suggestions, or in one sentence why it stopped, with **Try again** if you may start it.
  Work on a document that left nothing behind is no longer told once somebody began it anew, or once the document is approved.
- The box follows by itself, without a reload.
- **Your chats are yours.** An answer of the agent in a chat is in the box of the person who asked and in nobody else's, not even as a number.
  Somebody with access to a part of the project, and a guest, have no such box: runs belong to the whole project.
- When nothing runs and the project has automations that are on, the box is one line: when the next one starts. Without automations there is no box.

### Go on where you were

Below it stand the last four documents, work items and files of [Knowledge](knowledge.md) that you opened in this project, each with why it matters now (SHL-4). The first reason that holds is
shown: it waits for your approval, somebody wrote to you in it, there are suggestions that you may decide, the work item is blocked and by what, or an agent
builds it. Without a reason the line says what it is and when you opened it.

Which things you opened is kept in your browser only, never on the server: another browser or computer starts with an empty list, and so does this one after you sign
out. The server is asked only what these things are now. What is gone, or what you may not see any more, is left out.

**Where to begin** stands there for somebody who opened fewer than three things so far, for example because they are new in a project that has run for a
year:

- the documents that say **what the project is about**: Product, Problem and Users before the others, and only those with a text of their own;
- the two specs that **changed last**;
- **how many work items nobody has** in Backlog and Ready, with the way to their list. Only people who may be given a work item read it;
- **who runs the project**: its own Owners, or its Admins when you are the Owner;
- **Let the agent show me around** puts a question into the agent's box. You can change it, and nothing is sent before you press Send.

What you opened leaves the list. Somebody with a part of the project reads what is in their part, and a guest reads no names. A project with nothing written has no such
list: its empty pages say what to do first.

## Start with the agent

A new project's home shows **Plan the whole product with the agent** with the button **Start planning** (GRN-1.3). The agent then walks
the team from what the project already knows to the first work items, one step at a time
([the Get started skill](skills.md#get-started)):

1. It reads the project's knowledge notes and the files attached to the question, names each note it read, and asks
   whether this is a new product, an existing one with code, or partly built, partly new. An existing product is
   pointed to [the one start](recovery-runs.md#the-start) of the whole product; for the third answer see
   [Partly built, partly new](#partly-built-partly-new).
2. It interviews you for the five product documents (Product, Problem and goals, Users and journeys, Measures of
   success, Constraints and non-goals) and suggests the text of each section.
3. It proposes the features of the first release and asks whether to write one feature first (recommended) or all
   of them. Where the whole product can be written [in one go](#all-features-in-one-go), it offers that first.
4. For each chosen feature it proposes one page, with all its requirements in it ([one page for each
   feature](features.md#one-page-for-each-feature)). The page of a feature says what it does. A change says what will be different, and comes later, when
   something of the feature is built.
5. Then it asks what kind of app it is and the stack, and suggests the design: the
   Technology document, the system design documents and a design for each feature.
6. Then it asks which phases the work goes in and who takes the items of each, and proposes the
   work items, one proposal per phase, each item with the requirements it is for. **Create** makes them in their phase (a phase that does not exist yet is made
   too), assigned to the people you chose.

The way on stands where you are. **Start planning** is also on **Knowledge**, once the first files of a project without code are read. While a plan is under
way the button stays, until the first feature is written, and reads **Go on with the plan**; it also stands on **Take over** once every page that the agent
wrote for the plan is in the project. When a chat of yours waits for your answer, it opens that chat, and the agent does not ask again.

It asks with a question card before each step, and writes nothing before you answer. Everything it writes is a
suggestion you accept or reject in the document, or a proposal you **Create**: nothing changes before a person
decides, and it never approves a phase or accepts a suggestion for you.

- **Who sees the button.** Commenters and above (anyone who may suggest), while the project has no spec, no feature, and none of
  its product or steering documents holds text of its own (each holds only its starter text, or the project has
  none). Viewers do not see it. Once a spec exists, or a product document has text of its own, the button no longer
  shows; a spec deleted later brings it back. A run that finished takes it away for good. A Commenter answers the
  questions and gets suggestions in the product documents. The feature documents, the specs and the work items take an
  Editor or above, who goes on with "Get started" in a chat of their own: the agent says so when it comes to them (#1343).
- **What it does.** It opens the agent panel on a new chat, chooses the project's copy of the **Get started** skill
  and sends "Get started", so the agent starts at once. When the panel's box already holds something that would go
  with it (items added from a page, or words you typed), or the project has no copy of the skill (the team deleted it:
  **Add built-in skill** on the page **Skills** brings it back), the panel opens with "Get started" in its box and sends
  nothing, so you see what goes and send it yourself. Pressing it twice quickly starts one chat.
- **Its progress.** The agent saves where the workflow stands for the whole project after each step you confirm.
  While a run is under way, the agent panel shows a strip under its title: "Product overview › Features ›
  Requirements › Design › Work items", with the step the project is at marked as the current one and the steps before
  it ticked. The strip is read again each time an answer ends, for everyone in the project who opens the panel.
- **Carry on later.** Close the chat whenever you like. In any new chat, say "continue Get started": the agent reads
  the saved progress, says where it stands and carries on at that step without redoing the ones before. While the
  button still shows, pressing it does the same.
- **Switched off.** The button and the strip need guided workflows (`specs.agent_workflows`) and Ask the agent with
  its skills and writes (`specs.agent_chat`, `specs.agent_chat_skills`, `specs.agent_writes`) on for the
  organisation. With guided workflows off, neither shows, and a saved run is kept for when they are on again.

### One question at a time

The agent asks one question, waits for your answer, and builds the next question on it (EAS-2). It reads first what you gave
the project, and asks only what is not written there. A long file that it did not read to its end, and files that it did not open, are searched
before the first question: what page 150 of a handbook says is not asked. So a project with a full brief gets one or two questions, and an
empty one six to ten. The same holds wherever the agent asks in its chat: for a new change, for requirements, for a design.

One question of a project whose brief and whose meeting do not agree:

> Question 3, about 4 more
>
> *Who approves what*
> **Who approves an invoice above 5,000 euros?**
> Your brief says "the manager", the meeting of 12 December says "two people". The audit note asks for two.
>
> 1. **Two different people, always** · *Recommended* · Meeting, 14:05
>    \+ Closes the audit finding · − Slower when somebody is away
> 2. **The manager alone**
>    \+ Fast · − The finding stays open
>
> *Or say it in your own words*
>
> **Take it** · I do not know: ask somebody · Decide for me · Skip · Enough, write now

A whole course, as a quick model asked it for a product with five papers in **Knowledge** (a brief, a meeting, a table of limits, a letter of the
auditor, a sketch). Before the first question it said what it took from them, and where they disagree:

| Question | What the agent said to it |
| --- | --- |
| Which approval limits hold for the first version? | The brief and the meeting of 10 December say 10,000 and 50,000, the table says 5,000 and 40,000. |
| How long are invoices and their record kept? | The brief says 7 years, the auditor's letter 10. |
| Does approving an invoice pay it? | The brief says no, the sketch has a button "Approve and pay". |
| Does the head of research also approve every Research invoice, whatever its amount? | Only the table names them. |
| What makes an invoice urgent? | The brief says that urgent invoices are approved quickly, and not what makes one urgent. |
| What target should the share of invoices paid late have? | One in ten is late today; no paper names a target. |

Then it said that this was all it needed to know, proposed the five product documents, and ended with what it took for itself where nobody had
decided. A project with nothing in it begins with one open question, what the product is to do and for whom, and the answer may be a long story.

- **The answer.** The recommended one is chosen. Choose another with a press or its number, or write in the field: your own words go before the
  chosen answer. Enter takes it. Your answer stands in the chat as you gave it, and the agent quotes it in the documents: beside a requirement you
  read the question, your words, your name and the day ([sources.md](sources.md)).
- **I do not know: ask somebody.** The question goes to a person of the project as an open point
  ([open-points.md](open-points.md#asked-in-a-chat)). The agent goes on without it and says in the document what is open.
- **Decide for me.** The agent takes what it recommends and marks it as its own assumption, not as your decision.
- **Skip** leaves the question open. **Enough, write now** ends the questions: the agent writes with what it has, and marks what nobody decided.
  It asks at most ten questions one after the other in any case.
- **Where you are.** "Question 3, about 4 more" counts what was asked in this chat since the agent last wrote something. How many come is what the
  agent expects, and it can change with an answer. Where it does not say, only your question's number stands there.
- **Already decided** below the chat lists each question with what holds. Press one to answer it differently. The agent reads what you said
  before and what you say now, names what changes by it in what it wrote, and asks again only what depends on it. From then on it
  cannot quote the first answer.
- **Later.** Close the page whenever you like. The open question waits in the chat and on your home under
  [Waits for you](#waits-for-you), and what you chose or typed is still there in the same browser. It is removed when you sign out.
- **Several questions on one card** come one after the other as well. You can go **Back**, and the agent reads all answers after the last one.
- With the keyboard: 1 to 6 choose, Enter takes, Tab goes through the buttons. After an answer the focus is on the next question.

### All features in one go

In step 3 the agent can offer a shorter way for a new product with more than one feature: **All features in one go**. One tree of the whole
product is approved once, and several agents write every page at the same time, each as deep as if it were the only one.

![The page of a planned product: on the left what was read and the steps still to do; in the middle a question that is answered and the tree of the features, with who asks for each one and where two documents differ; on the right how many pages it will be, how long it takes and what it costs, and above it the button Approve and write everything](assets/new-product-tree.webp)

1. **Choose it on the card.** The agent gives you the link to the page. (Without the agent: while there is no feature yet, the page **Features** has the
   button **Write down what the product does** for whoever may plan it.) Accept what it suggested in the product documents first: the tree is
   made of what stands there.
2. **Look at what will be read:** the description of the project, the product documents with text of their own, your answers, and
   [Knowledge](knowledge.md). What cannot be read is named with the reason. It also says in which language all of it is written, which is
   [that of the project's documents](templates.md) and not that of the sources. Press **Start reading**.
3. **Look at the tree.** Each feature says which document asks for it. An **idea** is one that nobody asked for and that people may expect: keep it,
   leave it out, or leave out all of them with one press. A feature marked **Later** comes after the first release. Move, rename, add and leave
   out what you like, or say in words what should change. Up to five questions stand above the tree, only such whose answer would change it. They have
   a recommended answer already, so you may leave them.
4. **Say what it may cost, and approve once.** With **Write only a part first** you tick the features that come first; the rest is written with one more press. You can close the page. The pages of the product come first (the problem, the people, the measures, the
   limits), so that every agent uses the same words. Then the features are written, several at the same time. You can read each page as soon as it is there.
5. **Take the pages over** when you have read them. A feature for later has a page that says what it is for, and no requirement, so
   that nobody builds it by mistake. What two documents say differently, and what nobody wrote, is marked at its place.
   Each feature of the first release also has a [proposed design](recovery-runs.md#the-designs-of-the-features): what nobody decided yet stands first, and where there is a choice it
   says what speaks for and against each way, and which one it recommends.
6. Say "continue Get started" to go on with the design: decide what the proposals leave open.

Nothing here needs code. When there is some, connect the repository and plan a run: the same tree is held against it, and it
[says what is built](recovery-runs.md#when-the-code-comes-later). How a run works, what it costs and what you can do while it writes is in
[recovery-runs.md](recovery-runs.md#a-product-without-code).

### Partly built, partly new

Many products are neither new nor finished: a part was rewritten two years ago, a part is from 2009, and a part does
not exist yet. Answer **Partly built, partly new** when Get started asks what you have (RPL-4), and it asks what happens
with each area of the product instead of one question for all of it.

1. **The areas.** With a repository connected, the agent lists the areas it finds in the code, each with its folders
   and the day its code was last changed. Without one it asks you for the areas in words, one on each line.
2. **What happens with each.** One question for each area: **It stays**, **It is being replaced**, **It is new** or **I
   do not know yet**, and at the end whether there is an area that has no code yet. A product has at most 15 areas; with
   more than one card's questions, the second card comes in the next answer.
3. **What it writes.** It proposes a folder in the feature tree for each area (a feature document; press **Create**),
   and suggests a table **Where we stand** at the end of the Product document: every area, what happens with it, when it
   last changed and what comes next.
4. **What comes next** shows on the project's home as **Next steps for each area**:

| You said | The next step | Its button | It leaves the list when |
| --- | --- | --- | --- |
| It stays | Write its documents from its code | **Write its documents** opens the agent panel with the Reverse engineering skill chosen and the area, its folders and its place in the feature tree named | A feature is under the area's folder, its design document (`<folder>-design`) exists, or a Reverse engineering run of that area finished |
| It is being replaced | List what the old one does, to decide what the new one keeps, changes or drops | **List what it does** opens the agent panel with that request. Once the area's folder holds features, the button is **Compare old and new** and leads to the [parity plans](parity.md) | A parity plan has the area on its old side: its folder, a folder above it, or the whole old project |
| It is new | Write its first spec | **Write its first spec** opens the agent panel with that request | A spec is linked to the area's folder or a feature under it, or has the area's name |
| I do not know yet | None | The home names the area as not decided yet | You answer |

- **Nothing is sent.** Each button puts the request in the agent panel's box. Read it, add to it, and send it.
- **Dismiss** takes a step off the list for everyone in the project, for example because it is done elsewhere. **Undo**
  in its place brings it back until you leave the page. Dismissing needs the right to edit documents (Editors and
  above), and the project's activity says who did it, without the area's name.
- **Change the answers**, or say "change the areas" in any chat: the agent asks again with your last answers chosen, so
  you change only what is different. An area with a new answer gets a new next step, also when the old one was
  dismissed. Areas that have a folder keep it: none is made twice.
- **Who sees the list.** Commenters and above, as the button **Start planning**. It shows while an area has a step or is not
  decided, in place of **Plan the whole product with the agent**, and needs guided workflows (`specs.agent_workflows`) on.

## Connect a repository

Specs can be exported to and imported from a GitHub repository. Open **Settings**, **Repositories** (owners and
admins), choose one of the organisation's repositories, check the folders for specs (`.nexgile/specs`) and steering
documents (`.nexgile/steering`), and select **Connect**. The list only offers repositories of your organisation's
GitHub installation; if there is none yet, the page links to the organisation's **Git** settings, where an
organisation admin installs the GitHub App first.

## Say what you want to build

There is one door for a new change: **New change**, on the project's home, over the tree of a document, in the
menu of a folder and on **Requirements** (editors and above). It opens `/o/<short name>/specs/<KEY>/new` (HLP-2):

1. Say in one field what you want. Two sentences are enough; a pasted text of 5,000 words fits too. Add notes, pictures or documents, and
   recordings where the organisation takes them, with the paperclip, by dropping them or by pasting them: they go into the project's [Knowledge](knowledge.md), where everybody of the
   project can read them, and are read before the agent answers.
2. Press **Draft it with me**. The agent answers with one card, such as "I would make a requirement page Saved basket under Basket, for a
   feature", and says why. **Change** lets you give it another name, kind, folder or template. When the project has a page about it, the
   card offers to change that one instead of making a second. A new feature gets [one page](features.md#one-page-for-each-feature) with everything
   it does, and words about a feature that is built or approved get a change below it.
3. Press **Yes, make it**. The page is made now, and not before. It opens with the agent beside it, which asks three questions at most
   and writes the first draft as suggestions that you accept.

| Your words | The agent makes |
| --- | --- |
| say that something is wrong, broken or shows an error, or is so since an update | a bug page |
| change a small thing: rename, hide, another text, a typo | a small change (Quick Spec) |
| say anything else | a feature, requirements first |

What you began and left stays in your browser for 60 days, with the card of the agent. While the project has no requirement page, **Requirements** says
**You began a change**, with your first words, and **Go on with it** leads back to it.

The rules stand in the section "A new change" of the project's skill [Get started](skills.md#get-started), so a project can change them.

Three quiet ways stand below the field:

- **Write it myself** opens a page at once, with your words in it. The page takes its name from the first of them, and you change it on
  the page. When there is a page about it, you are asked first. What you write this way is a change; you begin the page of a new feature under
  **Features**, **New feature**.
- **Read it from existing code** lets the agent read a repository of the project, or one folder of it, and write down what it does today.
- **Bring documents** takes files; the agent reads them and proposes the pages they need, one card for each.

**More choices** opens the form of [the next section](#create-a-spec). Your words stay in this browser until the page is made, for 60 days
at most. The address holds the chat, so a reload and a second tab show the same card. When you leave without an answer to the card, it is
there again the next time you open **New change**, and the page where you connect the code leads back to it; **Say another change** under it gives you an empty field.

Without an AI provider, or when an administrator switched the agent off, **Write it myself** is the main button, and one line says who can
change that. A commenter who opens the page reads who can give them the role Editor.

## Create a spec

The form with every choice is behind **More choices** on [**New change**](#say-what-you-want-to-build) (editors and above):

1. Name it, for example "Dark mode toggle". The name becomes the spec's address (`dark-mode-toggle`). A name in a
   script without Latin letters, such as "登录" or "כניסה", is kept as the title and gets the address `spec`, `spec-2`
   and so on; a name with no letter or digit at all is refused.
2. Choose **Feature** or **Bug**. For a feature, choose how to start: **Requirements-First** (requirements, then
   design, then tasks), **Design-First** (with a high-level or low-level design) or **Quick Spec**. A bug always starts
   from a description of the bug (the Bugfix flow).
3. Optionally describe it, and pick the connected repository it belongs to.
4. Select **Create spec**. Its page opens with its documents.

In the requirements, **Choose quality targets** asks how fast, how available and how secure the feature has to be and
writes the answers as criteria with a number ([quality-targets.md](quality-targets.md)).

Does an AI answer in it? **AI behaviour** in the same menu says how it has to behave and when a person takes over, and a test
set under **Tests** shows whether it is right often enough ([ai-features.md](ai-features.md)).

Does the new system replace one that runs today? **What was measured** under **Features** takes a file with how long it takes
and how much it works through, and makes targets of it with a margin you choose ([measurements.md](measurements.md)). When its source
is lost, **Programs without source** keeps its screens, limits and messages, and writes rules from them
([lost-programs.md](lost-programs.md)).

Does another project have a requirement that holds here too, such as one of the security team? **Insert a shared requirement**
puts its text into the requirements, and you hear of it when it changes ([shared-requirements.md](shared-requirements.md)).

Is it built on SAP or Salesforce? **SAP and Salesforce** under **Features** lists what your team made there, and says which of it
the vendor's notes about an upgrade speak of ([platform-upgrades.md](platform-upgrades.md)).

The page **Topics** (under **All tools**) goes through what a product of this kind needs an answer to, such as undo, export or support,
and says which questions no document answers yet ([missing-topics.md](missing-topics.md)).

The page **Question sets** (under **All tools**) asks those who know, in the team and outside it, and puts their answers side by
side ([question-sets.md](question-sets.md)).

One text can serve several countries, customers or editions: the project's **Settings**, **Variants**, lists them, and a rule
says for which it is or what its value is there ([variants.md](variants.md)).

The page **Scope** (under **All tools**) is where the team says how important each requirement is and what it takes, and sees what fits
before the date ([scope.md](scope.md)).

Give each goal in a product document an ID, such as `GOAL-3`. Then requirements can say which goal they serve, and when a goal
changes or goes, you see which ones to keep, change or drop ([goals.md](goals.md)).

The project's list shows each spec's type, flow and where it stands, for example "Waiting for Requirements
approval", and you can filter it by type and by phase.

Does an auditor want to know who signed? An approval can ask for a [signature](signatures.md): the approver says what it means and
signs in again.

Each new document starts from the project's template of its kind. A project's Owners and Admins change them under
**Settings**, **Templates**, and an organisation's Owners and Admins set the ones new projects start with
([templates](templates.md)).

## Rename, delete and restore a spec or a document

At the top of a spec's page, **Rename** changes its title in lists, links and search (editors and above); the spec's folder in
a repository and the headings of its documents stay as they are. **Delete** (admins and owners) closes the spec and its documents
for everyone. For 30 days it is then listed under **Deleted specs and documents**, at the end of the page **Requirements**, where you
land after deleting and where an admin or owner can **Restore** it with its documents, comments and versions. After that it is deleted for
good, and so are the notifications about it. When a newer spec has the same folder name, the restore says so:
delete that one first.

A feature, a product, steering or system design document and a skill also have a short name, which stands in the address of their
page. After another one, an address that somebody kept (a mail, a bookmark, a chat) still leads to the page, until another document
is called so. The same goes for the key of a project, which can change while the project has no work items.

Product, steering and system design documents have the same two buttons at the top of their page, and features and skills are
renamed and deleted on their own pages, an [API contract](api-contracts.md) in its spec. A deleted one is in the same list, and **Restore** brings it back the same way. A feature stands in
the tree where it was, with the sub-features below it that moved up, unless somebody put them elsewhere since. The name of a deleted
document stays taken for the 30 days, so nothing new can be in its place; only the name of an API contract is free at once, and Restore says so
when another one has it.

What is brought back is as it was: links of other pages to it lead to it again, also those to a name that it had before, and **Linked from** shows
them; search finds it and its comments within seconds; and what somebody typed in the last moments before it was deleted is there, for the agents
and in an export too.

Everything else that you delete is gone at once, and nobody can bring it back: a [work item](work-items.md), a [run of tests](tests.md), a
draft of [questions](question-sets.md) or of a [change request](change-requests.md), a [list of demands](demands.md), a
[drawing](clickable-designs.md), [test data](test-data.md), a [parity plan](parity.md), a [switch-over](switch-over.md), a
[place](places.md), a [program without its code](lost-programs.md), a release or a week of a [programme](programmes.md), and the
like. Others may be at work in it while you are asked. So **Delete** looks at it once more first. When somebody put something in,
or changed it, since you opened the question, nothing is deleted. The question stays open and says what is other now, such as
"Comments: 3 now, 1 before", and your next press deletes it. What only says "Something in it was changed" has as much in it as before: close the question and read it on the page.

## Archive a project, and restore it

A project you no longer need can be archived: open it, then **Settings**, **General**, and select **Archive project**
(project owners, and organisation owners and admins). The confirmation names the project and the date it will be
deleted, 30 days later. An archived project leaves the Specs home for everyone; nobody can open it, and its key stays
taken. A page of it that somebody has open closes and says why. It opens again by itself, within half a minute, when the project is restored.
What Cowork builds in it at that moment is stopped, because nobody could stop it there any more; its work stays on its branch.
Its [automations](automations.md#limits-and-switches) start nothing until it is restored, and then go on.

Until that date, the people who may archive it find it under **Archived** at the bottom of the Specs home, with the date
it will be deleted, and **Restore** brings it back as it was: its specs, documents, work items, members, settings and
connected repositories. After that date it is deleted for good and can't be restored, and its key is free again. The notifications about
it and the workspace of its agents, with the checkouts and the passwords of test accounts in it, are deleted with it. A restore counts against the
organisation's limit of projects like a new one.

A spec, an API contract or a project in which somebody [signed](signatures.md) can be restored for the same 30 days. After them it can no
longer be opened or restored, but it stays stored with its signatures, and a project keeps its key. The dialog and both lists say so.

## When something goes wrong

- **"Specs are not available right now"**: the service is busy or down for a moment. Select **Retry**; what you typed
  is kept, and retrying never creates the project or spec twice.
- **"This key is already used in this organisation"**: choose another key.
- **"Page not found"** for a project's address: the project doesn't exist in this organisation, or you are not in it
  and it is private. Ask one of its owners to add you. The page opens by itself once they did.
