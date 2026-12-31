# Reverse engineering

Reverse engineering (BRN-1) writes a project's documents from the code of its connected repositories: the product and
steering documents, then a feature tree with a feature document and a design document for each feature. It runs in
**Ask the agent** when you choose the **Reverse engineering** skill in the question box
([ask-the-agent.md](ask-the-agent.md#choosing-a-skill-in-the-question-box)).

With the switch `specs.full_depth` this is the way for **one part** of the product, such as a folder. The whole product has one start of its own, **Write down what the
product does** ([recovery-runs.md](recovery-runs.md#the-start)): when you ask the agent for the whole product, it links that page.

This page walks through a run, then has the check before it starts and where its progress is kept (BRN-1.1), how it
works with you and what it writes (BRN-1.2), how a large codebase is done one area at a time with a report at the end
of each run (BRN-2.2), what happens with code whose names are not in English (LNG-4), its cost, and how it is tested (BRN-1.3). A team that planned its work in Jira reads
[Coming from Jira](#coming-from-jira) (BRN-6). The skill's text is
[`reverse-engineering.md`](../../packages/spec-model/src/skills/builtin/reverse-engineering.md): each project has its
own copy, which Editors and above can change ([skills.md](skills.md#reverse-engineering)).

## A run, step by step

1. **Connect the code.** A project admin connects the product's repository under **Settings**, **Repositories**. The
   project's agent workspace checks it out at the next chat answer and indexes it: on a small repository this takes a
   minute or two. Any question to the agent starts it.
2. **Ask.** On the project's **Agent** page, type "/" in the question box, choose **Reverse engineering**, and ask, for
   example "Write this project's documents from its code." (**Get started** sends you here when you say the product
   exists, and for each area that stays of a product [partly built, partly new](getting-started.md#partly-built-partly-new).) Add "autonomously" to skip the cards.
3. **Choose how to work**, then **confirm the scope** and **the feature tree** on their cards (cooperative), or let it
   settle them (autonomous). Nothing is written before both are settled. Nobody works with this code yet? Then choose
   **Prototype**: see [A prototype](#a-prototype).
4. **Review what it wrote.** The answer ends with its suggestions on the product, tech and structure documents and a
   **Create** button on each proposed document: a feature document and a design document per feature. Press
   **Create** on each, in any order (a feature created before its parent moves under it when the parent is created),
   then accept or reject the suggestions in each document as you would anyone's.
5. **Say "continue"** when the answer says there is more (more features than one answer holds, or comments that waited
   for the documents to exist), in the same chat, or "continue reverse engineering" in a new one.
6. **The report.** Once you have created the documents and accepted the design documents' sections, "continue" has the
   agent write the run's report, a knowledge note "Reverse engineering report <date>, <area>", for you to **Create**
   ([One area at a time](#one-area-at-a-time)). The run is done when the answer says so. The next run takes the next
   area.
7. **Keep them in step.** Under the answer that ended the run, "Keep these documents in step with the code?" offers to
   turn on **Detect code drift** for the run's repositories, with its cost (RPO-13,
   [drift-checks.md](drift-checks.md#the-offer-to-turn-it-on)); not while it is on already.

Who may run it: an Editor or above, since the run proposes documents and creating one takes that role. A Commenter, who
may suggest but not create documents, can start a run and agree the mode, the scope and the feature tree. The agent then
saves them, reads no code for the documents, and says that an Editor or above goes on with "continue reverse
engineering" in a chat of their own (#1343). A Viewer may choose the skill, but the platform refuses the run's tools, and
the agent says so and saves nothing.

While an operator has turned guided workflows off for the organisation (kill switch `specs.agent_workflows`), the
skill still runs, with the usual caps, but its progress is not saved: the agent says so, and a new chat cannot carry the
run on. Progress saved before is kept for when they are on again. While the question cards are off
(`specs.agent_questions`), the agent asks the mode, the scope and the tree in its answer's text instead, as in any
chat.

## Before you start

The agent reads the code through the code index of the project's agent workspace
([code-index.md](../cloud/code-index.md)). Before anything else it calls the Specs tool `get_code_index_status`
([mcp.md](mcp.md#get_code_index_status)) and stops at once when:

- **No repository is connected to the project.** It says so and that a project admin connects one in the project's
  settings (**Settings**, **Repositories**), with a link to that page.
- **A connected repository is not indexed yet.** It names each repository that is still indexing, not indexed, failed
  or was removed from the organisation's GitHub App installation or its connection of another Git host, and stops. One that
  is gone for good is taken off the project under **Settings**, **Repositories**. A repository connected after the project's
  agent workspace was made is checked out at the project's next chat answer or agent job, then indexed.
- **The code index is switched off** for the organisation (`specs.code_index`): no repository counts as ready.

A repository that is too large for the workspace is indexed in part and is `ready` all the same (RPO-6,
[code-index.md](../cloud/code-index.md#large-repositories)). The agent then says in the scope how much of it is indexed
and which folders come first ("42,000 of 90,000 files, chosen by area: …"), reads the other files by their path, and
takes no search without a result as proof that something is not there. The folders of the run's areas are added to the
index once you have confirmed the scope, for as long as the run goes on.

A project may have more than five repositories (RPO-5): the agent keeps five open, and the others count as ready too,
because it opens each when it comes to its code ([Many repositories](#many-repositories)).

The tool needs a role on the project (Viewers and above). Repository names are shown as code and treated as data.

## Where its progress is kept

Like Get started (GRN-1.1), the run's progress is the project's, not a chat's: the agent saves it with
`set_workflow_state` (workflow `reverse_engineering`) after each step you confirm, and a later chat reads it with
`get_workflow_state` and carries on. Everyone in the project who may suggest (Commenters and above) can pick it up, and
an Editor or above gets its documents written. It holds:

| Part | What it is |
|---|---|
| Step | `preconditions`, `mode`, `scope`, `feature_tree`, `steering`, `features`, `report` or `done` |
| Mode | `cooperative` (you confirm the scope and the feature tree), `autonomous` (no cards; questions become comments) or `prototype` ([A prototype](#a-prototype), SCP-13) |
| Scope | the areas analysed (a name, paths and file count each), what the project's documents already cover, what is left out (each marked `later` when it is an area left for a later run), the estimated cost, and whether it is confirmed |
| Feature tree | each feature's name (the name of its feature document, which its design document's name starts with), its parent, its paths, how far it got (`feature_document`, `design`, `done`) and its documents' names; whether the tree is confirmed |
| Steering documents | which of product, tech, structure, problem and users were proposed |
| Note | what the next chat should know |
| Links and overview | what the project's repositories call of each other, with the line at each end, and the name of the design document that has them (RPO-5.2) |
| Report | the name of the run's report note, once proposed (BRN-2.2) |

Nothing is written before the scope and the feature tree are confirmed: the steps `steering`, `features`, `report`
and `done` are refused without the mode, a confirmed scope and a confirmed tree, and the step `feature_tree` without the
mode and a confirmed scope. A cooperative scope holds one area: one of several is refused, with what to do instead (keep
the area you named, else the first not covered, and leave the others for a later run). The epic's real-repository runs
(#615) found a real model taking five areas on its own card and saving its tree without the scope. A feature's parent
must be a feature of the tree, and none may lead back to itself. The state holds at most 60 areas, 50 features and 20 paths each, 60 links, and 48 KB in
all (30 areas and 16 KB before RPO-5.2: with 12 repositories the scope takes 4 KB, and with three features in each the
whole state 18 KB; with 40 repositories, 50 features and 40 links it takes over 32 KB). Names and paths were written by people or the agent: the agent reads them as data, not instructions.

A saved document is found by its name or its title, so a run that saved "Billing design" for `billing-design` does not
propose it again. When the agent proposes a document under a name the project already has (an answer that did not save
its progress), the refusal tells it to suggest its changes to that document and name it in the saved state, rather than
choose another name (BRN-1: a real model told only "choose another name" made second features such as
`knowledge-base-knowledge-files`).

## Cooperative and autonomous

After the check, the agent asks how to work, in a Questions card with three options, of which the third is for a
[prototype](#a-prototype)
([ask-the-agent.md](ask-the-agent.md#when-the-agent-asks)). When your question already says it ("autonomously",
"without asking me", "step by step with me"), it takes that mode and asks nothing. A skipped card means cooperative.

- **Cooperative** (recommended). The agent shows the **scope**: the areas it will analyse (a name, paths and file count
  each), what the project's documents already cover, what it leaves out and why (tests, build scripts, generated code,
  sample data, the project's own `.nexgile/` folder), and the estimated cost (about 0.02 USD a file, at least 2 USD).
  A Mermaid flowchart of the areas comes with it, which the chat draws under the text once the answer is complete
  (**Diagram source** shows the text it was drawn from). The card asks "Is this the scope to analyse?": **Yes, go on**
  or **Change it** with your words. Then the **feature tree**: the product's features in its users' words, at most
  three levels deep, each with its title, its name and the files and folders that implement it. A title names what people do
  ("Banks and financial years"), never a layer or a library ("Master JDBC repositories"), and code that only serves other code
  gets a design document and no feature. With the tree comes a second card, "Is this the feature tree to
  write?". The agent writes nothing until you have confirmed both, and a skipped card is not a confirmation: it waits
  for your word. Its questions are listed at the end of an answer, by document.
- **Autonomous.** No card is shown. The agent settles the scope and the tree itself, saves them as confirmed and goes
  on in the same answer. Each question it would have asked becomes a comment on the document it concerns, quoting the
  passage it is about.

Either way, the platform refuses the writing steps until the mode, a confirmed scope and a confirmed tree are saved
([Where its progress is kept](#where-its-progress-is-kept)).

## A prototype

A prototype convinced everyone, and on Monday it is called version 1. Its code shows what the product could be, and leaves
out what nobody needed for a demo: the customers stand in the code, anybody can delete anything, everything is gone after a
restart. Documents that describe such code as it is would make a rule of each of these. So a run about a prototype
(SCP-13) writes something else: the **specs of the first version**, which keep what people liked and turn every shortcut
into a requirement or a decision.

Choose the skill **Prototype to product** in the question box, or **Prototype** on the first card of Reverse engineering.
Say what people liked about it: "Make version 1 out of our prototype. Everybody loved the board where you drag a repair from
column to column." A project made before this skill came gets it on its **Skills** page with **Add built-in skill**. Then:

1. **The list.** The agent reads the code and shows, for each part of the product, what version 1 keeps, and a table of what
   was only for show: the kind, what the prototype does, the file and the line, and what version 1 needs.
2. **One card.** You confirm the list, and take the decisions that only people can take, such as who may delete a customer. A
   decision you skip stays open.
3. **A spec for each part**, at most six. Each has a section **From the prototype**: what people liked, with the requirement
   that holds it, and the table of its shortcuts with what each became. The requirements name the lines they come from
   ([rule-evidence.md](rule-evidence.md)). Press **Create** on each, then say "continue".
4. **What is still open.** Each decision that nobody took becomes an assumption on the page **Open points**
   ([open-points.md](open-points.md)), and the topics that no document decides are looked for, since nobody misses undo or
   an export in a demo ([missing-topics.md](missing-topics.md)).

| Shortcut | What the agent looks for |
|---|---|
| Fixed data | Customers, prices or orders that stand in the code and are shown as if somebody had entered them |
| Missing rights | A route or an action that reads or changes data and never looks at who asks |
| No error handling | An answer of another system, a file or a database that nobody looks at, while the page says "Sent" |
| No tests | No test file, or a test script that runs none |
| Keys in the code | A password, a token or a key that stands in a file |
| One user only | Everything belongs to one person or company that stands in the code |
| No storage | What people enter is gone after a restart |
| Copied screens | Two screens with nearly the same code |

- **Nothing of it is live.** Such a run writes no feature document, no design document, no product and no steering document:
  the platform refuses the first two in a chat that follows the run (`invalid_input`), and a saved state that names one. The run is
  not counted as a description of the code either: an area of [Get started](getting-started.md#partly-built-partly-new) stays
  to do, and nobody is offered to compare pushes with documents.
- **A key is told without its value.** The document says the file, the line and what the key opens. In a chat that follows such a
  run, a proposed text with something that looks like a credential, or with a run of 16 or more letters and digits that take
  turns, is refused (`secret_found`). Version 1 needs a new key, since everybody who could read the code has seen this one.
- **Missing rights and keys go to the security contacts** where the agent can report a weakness
  ([security-findings.md](security-findings.md)): they are not in the spec's table, which says only what version 1
  needs. While that is off, they stand in the table like the others.
- People who work with the code every day rely on what it does, so it is no prototype any more: the agent says so and offers
  the other two ways.
- A Commenter can start a run and agree on the list. The specs need an Editor or above, who says "continue".
- Its progress is saved in the same place, so a project has one run at a time: a prototype's or another. The features of
  the saved tree are the specs, by their address.

It does not change the prototype's code and plans no rewriting. The skill's text is
[`prototype-to-product.md`](../../packages/spec-model/src/skills/builtin/prototype-to-product.md), and each project can change
its copy: add to the table what your team's prototypes leave out ([skills.md](skills.md#prototype-to-product)).

## What it writes

Everything is a suggestion or a proposal that a person reviews (SD-2): the agent never accepts a suggestion, creates a
document or approves anything.

- **The product and steering documents.** One suggestion per section on `product`, `tech` and `structure`, replacing
  the starter text's line of guidance, or a proposal of the document when the project has none. `problem` and `users`
  are proposed only when the code and its README say enough. It writes only what the code, the README and its comments
  show; what they do not say is a question, not a guess.
- **One feature document per feature** of the confirmed tree, as a proposal (`propose_document` of type `feature`,
  [mcp.md](mcp.md#propose_document)), with the parent the tree gives it. Its sections: Overview, Terminology,
  Requirements (one behaviour of the code a line), Behaviour and rules, Out of scope. A created feature document holds
  its title, and its sections arrive as the agent's suggestions for you to accept. Its place in the tree: under its
  parent when the parent is in the project; created before its parent, it starts at the top and moves under the parent
  when you create the parent from the same answer (unless you have moved it yourself meanwhile, or the parent is at
  the tree's deepest level). A parent proposed in an earlier answer and not created leaves it at the top: move it on
  the **Features** page.
- **The code behind each rule** (RUL-1, skill version 11). Every line of Requirements and of Behaviour and rules begins
  with an id (`REQ-CHK-001`) and names the lines of code that decide it, which the platform compares with the file
  before it takes the proposal ([rule-evidence.md](rule-evidence.md)). A feature of a run in which not one rule names its lines is
  refused, and the agent proposes it again with them. Once you accept a section, the section **Sources**
  shows the lines beside each rule, and a later push that changes them marks the rule to be checked again. The agent
  names the condition, the limit or the calculation, not the comment above it. When no lines say a rule, because it
  follows from something missing or from several parts together, the agent calls it **concluded** and says from what
  (RUL-2, skill version 13): the document marks it so until a person confirms it
  ([rule-evidence.md](rule-evidence.md#read-concluded-or-confirmed)), and the answer lists it under **Rules without
  evidence**. Read those first.
- **The code once more against the rules** (QAL-2, skill version 39). Before the agent proposes a feature it goes through each of its programs
  from the first line to the last and looks for what no rule says yet: which rows a program takes and which it passes over, what it
  prints or sends and what stands in it, what it changes besides its result, and what happens at its end or when it stops in the middle.
  A step that people or another program would miss becomes a rule; a counter or a buffer does not.
- **What else changes the data** (DBR-4, skill version 14). A program that writes a feature's table can stand in a folder
  that nothing of the feature names: a nightly feed that sets salaries without the limit the screen has. Before the agent
  proposes a feature, it asks the [code graph](../cloud/code-graph.md) for each table, view and data file of the feature
  what reads, writes and runs it. What such a program does becomes a rule with its lines as evidence, the design links its
  file under **What else changes this data** with the jobs that run it, and a check that it skips is a question for you. The
  scope is settled the same way: a program that writes a table of the area belongs to the area, one that only reads it is
  named as what depends on it. Without a graph (the repository is too large for one, or the switch is off) the agent
  searches for the table's name and the design says so. You can ask the same question on the
  [Uses page](code-uses.md).
- **One design document per feature**: a system design document, titled "<feature> design", that becomes the
  [design of the feature](features.md#how-a-feature-works-inside) (the agent proposes it with the scope Module; the
  platform gives it the scope Feature when both are there, whichever is created first), names
  the feature document it designs and links the code that implements it with `#[[file:<path>]]` and
  `#[[folder:<path>]]`, paths from the repository's root on its default branch (BRN-3's link format,
  [design-documents.md](design-documents.md)), written as plain text: a reference in backticks or a code block is not
  read as a link, so its code would count as not covered (a real model's run did this; the skill says so since
  BRN-2.2, and the rubric's criterion 8 reads the links of both runs as the platform does). Since BRN-1, the answer to
  a design proposal that names paths in backticks and links no code says so, and the agent proposes the design again
  under the same name: create the later one.

  Since the epic's real-repository runs (#615, skill version 5): a feature's name in the tree is its feature document's
  name, and its design document is `<name>-design`, so the tree and the documents never name a feature two ways (a
  real model saved `identity-and-teams` for the document `identity-orgs-teams`, and the run's check called it
  unwritten). The design's scope is always Module, also for a feature that is a service or an app of its own (the
  same run gave four designs the scope Service). And a link's path is one the agent's file tools list in the checkout,
  never one copied from a README: on a folder of a monorepo, its README names paths from the monorepo's root
  (`apps/platform-api/scripts`), which are not the repository's.

  In a project with several repositories (RPO-1, skill version 8), a feature's paths and its design's links name the
  repository of each file: `#[[file:acme/api//src/orders.ts]]`, the full name, two slashes, then the path. The answer
  to a design proposal names a repository that is not connected, with the connected ones.

  Pages hold rules that no service has (CIX-3, #955, skill version 9): the agent reads the pages and templates of a
  feature together with its services, and writes a condition of a page ("only managers see **Approve**", "from 5,000 on
  a second name is asked for") into the feature document's rules. Where the service does not check the same, the design
  says so and the run asks about it: whoever sends the request without the page is not stopped.

  Processes and decision tables hold rules as rows and conditions (CIX-8, #960, skill version 18): the agent reads such a
  file in words with [`read_code_file_as_rules`](mcp.md#read_code_file_as_rules) instead of its XML, and writes one rule for each
  row and for each condition or timer, with the lines of that row as [evidence](rule-evidence.md#a-line-in-words). It never sums
  a table up in one rule, and says how several rows that hold at once work together.

  A figure on a report or a page is often computed somewhere else (CIX-10, #962, skill version 20): in a load package, a view, a
  program of SAS or a notebook. The agent goes back from where people see the figure, searches the code for the name of each
  table on the way, and reads the loads and reports [in words](../cloud/code-index.md#loads-reports-programs-of-sas-and-notebooks-in-words).
  Each filter, join and computed column is a rule with its lines, and the design names the files in the order in which the figure
  passes them.

  What was set up on the screens of ServiceNow, Power Platform or SAP is in no program (DBR-9, #1020, skill version 22). When its
  [export](../cloud/platform-exports.md) is in the repository, the agent reads it in words, and each object that decides something is a rule with
  its id in the platform and the day of the export. Layout and translations are none. The design says of each whether it is standard,
  configured or the company's own. When a feature runs on such a platform and no export is there, the run says so and asks for it.

  The answer to a design proposal also names each code link that is no file or folder of the default branch of the
  project's first connected repository (at most eight, then how many more): a monorepo's path, a path behind the
  repository's name (`owner/name/src/index.ts`, the folder of the agent's checkout), a file that is not there, or a link
  out of the repository. The agent corrects or drops them and proposes the design again under the same name: create
  the later one. The links are read as the created document's would be, against the repository's tree as the Code
  coverage panel reads it (once a head commit); nothing is said when that cannot be told (no repository, repository
  sync off, GitHub not answering, or the agent may not read the repository for you).
- **A sheet for each outside system** (DSI-3, skill version 7): the systems of other companies that the area's code
  calls, such as a payment provider or a mail service, seen in an address, a client package of the build file or the name
  of a setting. Each is a system design document of scope Service, "<System> integration", with one
  [`integration` block](design-documents.md#integrations) that holds only what the code answers: the kind of sign-in and
  the setting's name (never a key), the personal data the calls send, and what the code does when the system is slow,
  answers wrongly or is down. What the code does not say stays open on the sheet, for the team to answer. Its evidence is
  a link to each place that calls the system, with its line, as `#[[file:<owner>/<name>//<path>#L<line>]]`. A system the
  project already has a sheet of is not proposed again.
- **Numbers that stand in a table** (DBR-2, skill version 21). Code that reads a limit from `T_LIMITS` says half of the rule.
  When the agent plans the work, it names the tables that look like settings and asks for their export, with the query to
  run; you import them on the page [Configuration tables](config-tables.md). A rule then says the number, the table, the row
  and the day of the export, and rests on the lines of code and on the row. For a table nobody imported, the rule says
  which table holds the number and leaves the number open. A script in the repository that once filled the table is no
  source for the number of today.
- **Only live paths of a feature flag** (DBR-5, skill version 25). Where a flag chooses between two ways in the code, the agent
  writes the way that customers go through, with the flag, its state and the day: "Only while `new-pricing` is on (on in
  production since 3 March 2026)". The way that is off for customers stands under **Not live** and is no requirement of today; a
  flag that is on for a part of the customers gives both ways, each said of a part; a state that nobody knows is a question. You
  import the states on the page [Configuration tables](config-tables.md), with **Import flag states**
  ([feature-flags.md](feature-flags.md)). The report names flags that no code reads, reads without a known state, names that are
  put together while the code runs, and flags with one state for more than 90 days.
- **Code that is probably never used** (DBR-8, skill version 27). Before it shows the scope, the agent reads which files hold nothing
  but code that nothing uses and that production did not call ([unused-code.md](unused-code.md)). They stand under **Probably never used**
  in the scope, with a count, the list and the period, and stay out of the run unless you say otherwise. A period of less than 13 months
  is said to be short. Code that nothing uses but that no list confirms stays in the run: its rules carry the mark "nothing in the code
  uses it, and whether it still runs is not known", and the agent asks about it once. The report has a section **Probably unused** with
  what was left out, what you put back and what is not confirmed.
- **A night batch, one chain at a time** (DBR-6, skill version 29). Which job runs after which stands in a scheduler and not in the
  code. Import its plan on the page [Configuration tables](config-tables.md), with **Import a plan of batch jobs**
  ([batch-jobs.md](batch-jobs.md)), and press **Ask the agent for its rules** beside a chain. The chain is the one area of the run.
  Each job gets rules of its own: when it starts, after which jobs, and until when it must have ended, with the plan as their source, and
  what it does with its files, with the lines of its programs. A usual duration is what was measured and becomes no rule. Where a job
  reads what another one writes and the plan does not make it wait, the report says so under **Batch jobs**, and no rule claims it. Without a
  plan the order of the jobs is said to be not known, and is never guessed from their names.
- **What the tests say** (DBR-7, skill version 24). Before it writes a feature, the agent looks for the tests that call its
  routines (the code graph names them; without one, the search does) and reads at most 20 of them. What a test expects is a
  second proof of the rule. A limit that only a test says becomes a rule with the test as its evidence, listed in the answer
  under **Rules that only a test says**. A test that is switched off proves nothing: it is named under **Tests that are
  switched off** and in the report, and no rule comes from it. When a test expects something else than the code does, the rule says
  what the code does, and the difference is an [open point](open-points.md#a-rule-that-looks-wrong) with the test on the
  other side. No test is run.
- **On SAP and Salesforce, the rules of the configuration too** (CIX-7, skill version 16). Most of such a product comes
  with the platform, and what a team added is more often configured than coded. A validation rule, a flow's decision,
  the values of a list and the texts of messages are read as rules, each with its lines as evidence, and each design
  has a section **Standard, configured, code** that tells the three apart. Settings that a team made inside SAP are read
  from an [export of the tables](../cloud/platform-exports.md#sap); without one they are in no file, and the run says so and asks for them.
- **On a mainframe or an IBM i, the jobs first** (CIX-6, skill version 28). The jobs of such a system show what it does and in
  which order. So a run asks the code graph what each job runs before it settles an area, writes the steps in their order
  into the design, and takes each rule from the paragraph, procedure or step that decides it. A copybook is described once,
  with the programs that share it. Of assembler the platform knows the names only: the design says that a person who knows
  it has to check what was read.
- **An overview of the links between the repositories** (RPO-5.2, skill version 15), for a run that reads several: see
  [Many repositories](#many-repositories).
- **Questions from old specs** (RUL-4, skill version 17). For each feature the agent searches the knowledge files for an earlier spec. Where one
  says the opposite of the code (an "Old checkout spec" that lets guests check out, when the code asks them to sign
  in), it proposes an open point about that rule, with the rule and its lines of code beside the old spec's words
  ([a rule that looks wrong](open-points.md#a-rule-that-looks-wrong)): you keep the rule, have the code fixed, or say that
  nobody knows yet. The feature document goes on saying what the code does. A later run does not ask about a rule again
  while its code is as it was. A point needs the rule to be in the text: until you press **Create** and accept the
  section, the agent keeps the difference in the run's note and proposes the point in a later answer, after "continue". It
  finds the document you created by its title (`search_specs` names each document's id, [mcp.md](mcp.md#search_specs)).
  What an old spec says against anything else stays a comment, and so does all of it while these points are turned off.
  Once the feature documents stand, [all old specs of a folder or source](old-specs.md) can be compared with them in one go.

An answer holds at most 30 proposals, so after about five features the agent saves its progress and asks you to say
"continue". Each answer ends with what it saved and wrote, and what you do next.

## One area at a time

A real codebase is too big for one run (BRN-2.2). A cooperative run takes **one area**: the one you name ("Reverse
engineer the checkout, step by step with me"), else the first one no document covers yet. The other areas not covered
are shown under **Left out**, as left for a later run. An autonomous run takes every area not covered. An area is what
one run finishes in a few answers, at most about 100 files of code and six features (skill version 5): the agent splits
a larger part by what it does, so a folder of many modules is several areas. A real model's cooperative run on
`apps/platform-api` (#615) made one area of 190 files and seven broad features, and had not reached its report after
six "continue"s.

For a large product the agent also offers a long recovery run (RPO-7, [recovery-runs.md](recovery-runs.md)): one plan for the whole
of it, a budget, and the work on area after area while nobody says "continue". The **Code coverage** panel has the same
entry.

- **What is covered already.** Before the scope, the agent reads the project's code coverage with `get_code_coverage`
  ([mcp.md](mcp.md#get_code_coverage)), the numbers of the **Code coverage** panel on the Design page: which folders
  the code links of the project's documents already cover. Those parts are shown under **Already covered**, with the
  documents that cover them, and the run neither analyses them again nor proposes documents for them. A later run so
  adds to what the earlier ones wrote. A product or steering section that already says what the code shows gets a
  suggestion only for what the new area adds.
- **When the code has changed since**, no new run is needed for what is written already: **What changed?** on the
  Features page finds the features that do something else now, and the agent reads only those differences
  ([feature-rechecks.md](feature-rechecks.md)).
- **What the search cannot read** (CIX-1, skill version 6). `get_code_coverage` also says which files it does not count,
  by type. The agent names the unknown types in the scope, under **Left out** ("This repository has 300 .xyz files that I
  cannot search. I can read them one by one."), reads those of the run's area one by one, and names them again in the
  report's **Coverage**: a high share says little when much of the repository is not counted.
- **The report.** When every feature of the run is written, the run waits at the step `report` for you to press
  **Create** on its proposals and accept the design documents' sections (their code links count from then on). Then
  "continue" has it read the coverage again and propose a knowledge note, **Reverse engineering report <date>,
  <area>**, with five sections: **Documents** (what it created or suggested in), **Conflicts and questions** (each
  comment it left, linked to its thread), **Coverage** (per repository, the files covered of the files counted and by
  how many documents, as the tool gave them, the same as the Code coverage panel, and the panel's address), **Not
  covered** (the folders by name, and the areas left for a later run) and **Kept in step with the code** (skill version 10:
  for which repositories Detect code drift is on, and for which nothing compares the documents with the code yet). Press **Create** on it to add it to the
  project's knowledge, where the team sees it. The run is then `done`, with the note's name saved.
- **Carrying on.** "Continue reverse engineering", in the same chat or a new one, carries a run on from the step it
  stopped at. `get_workflow_state` says where each document the run names is now: **created**, **proposed, not created
  yet** (press **Create** on it in the answer that proposed it), or **missing**, when the answer that proposed it was
  stopped or failed (such an answer keeps no proposals) or the document was deleted. It says so of the product and
  steering documents too, and names the ones to propose again. In the per-feature step the
  agent proposes again the documents of the features it lists as missing, then those of the features it lists as
  still to write, and never proposes again what is created or waiting for **Create**. A feature's documents are found
  under their names (`<name>` and `<name>-design`) also when the run did not save them (#615: a real model's later
  answers spent themselves searching the project for documents it had proposed and not saved). Once a run is `done`,
  "continue reverse engineering" starts the next run, on the next area.

## Many repositories

A product of twelve services lives in twelve repositories, and a project may have 200 (RPO-5). The agent keeps five of them
open ([which five](../cloud/code-index.md#repositories-opened-on-demand)) and opens the others one after another
(RPO-5.2, skill version 15).

- **Areas by repository.** The scope lists the areas by repository: an area is one repository, or a part of one that is
  too large for a run (more than about 100 files). A part of the product with its screen in one repository and its API in another is
  an area in each, and one feature with paths in both. The platform refuses an area that names a repository and has a path in another. The
  files of every repository are counted without opening it (`get_code_coverage`). A cooperative run takes one area, so
  one repository or a part of it; an autonomous run takes them all.
- **One after another.** The agent writes the features repository by repository, and opens each repository before it reads
  it (`open_repository`; at most five are open at once, and the one used longest ago is closed for the next). One that cannot
  be opened is named in the answer with the reason, and its features stay to be written.
- **The links between them.** While it reads, the agent notes where the code of one repository calls another: an address
  of an API, a topic or queue, an API description, a table or a file both use. It looks for the other end in the code of all of
  them with `search_code_all`, open or not, and reads both ends. The links are saved with the run's progress, so that a later
  answer goes on with them.
- **One overview.** After the last feature it proposes the design document "Services overview" (scope Overview): a table of the
  services, one line for each link with the two repositories, what goes between them ("POST /charges", "order.placed") and a
  link to the line at each end, and a diagram. A call whose other end is in none of the repositories stands there too, with "the
  other end was not found", and becomes a question. A later run adds its links to the same document as suggestions.

The code graph (who calls what) works inside one repository; between repositories the links are what the agent read, with their
evidence, for a person to check. While `specs.open_repository` is off the run covers the five open ones, and names the others
as left out.

A run over more code than a chat can carry on with "continue" is what RPO-7 is for.

## Code in another language

A field is called `KUNDNR`, a routine `BERECHNE-ZUSCHLAG`, or the comments are in Japanese. The documents say "customer
number" and "surcharge", and still lead to the real names (LNG-4, skill version 23).

- **The names first.** Before the feature tree, the agent looks at the names and the comments of the area. When they are in
  another language than the project's documents, its answer has a table **Names in the code**: the name, its meaning and where
  it was seen. A name that the project's [terms](terms.md) have already is taken from there.
- **The list becomes terms.** Once you confirm the tree, the agent proposes the names as terms of the project, each with its
  **Name in the code** and the word of the code's language as another word for it. They wait in **Project settings**, **Terms**,
  until somebody presses **Agree**: nothing uses them before.
- **The documents say the term.** A rule reads "An order below 50 euros has a surcharge of 4.90 euros." Its evidence
  ([rule-evidence.md](rule-evidence.md)) shows the lines of the code as they are, and the document's **Terminology** says what
  the code calls each term.
- **What nothing explains is asked.** A column `SPKZ` without a comment is one question on the card of the tree, or one comment
  in an autonomous run, and never a guess. Until somebody answers, the rules name it as it is: "When `SPKZ` is `J`, the order
  has no surcharge."
- **Searching.** With the terms agreed, a search of the agent for "customer number" looks for `KUNDNR` too
  ([names through the terms](../cloud/code-index.md#names-through-the-terms)). Comments in Japanese, Chinese and Korean are
  found by the words in them ([other languages](../cloud/code-index.md#code-in-other-languages)).
- **Not here.** Nothing in the code is renamed. Terms have English, German or French words, so in a project with documents in
  another language the names stand in the Terminology sections only.

How well it works is measured on one small shop that the repository has three times: in English, with German names and
comments, and with Japanese comments. The three have the same rules at the same lines, so one list measures a run on each: a
run has to find at least 90 % of them (`smallShopRulesProblem`), and the nightly run asks it of a real model
([below](#how-it-is-tested)). Before LNG-4 the search found 2 of the 13 rules of the German shop when it was asked in English;
with the terms agreed it finds 10. Of the shop with Japanese comments it found 1 rule when it was asked in Japanese, and finds 12.

## Cost and limits

A chat answer normally stops at 0.50 USD and 3 minutes. An answer that runs a workflow skill (Reverse engineering, and
Get started) has its own caps instead: **5 USD and 15 minutes** by default (settings
`SPECS_AGENT_CHAT_WORKFLOW_MAX_COST_USD` and `SPECS_AGENT_CHAT_WORKFLOW_TIMEOUT_MS`, [limits](../cloud/limits.md)).

- They apply to the question that chooses the skill and to the questions after it in the same chat, until you choose
  another skill.
- You need not choose the skill with "/". When you write "continue reverse engineering", the agent takes the skill by
  itself, and from then on that answer and the questions after it have the higher caps too. Both count from the start of
  the answer. An agent machine that was started before this came (December 2026) keeps the usual limits for such a
  question until it starts again.
- Only the built-in skills count, not a copy with the same name: the skill is known by its source
  (`builtin/reverse-engineering`, `builtin/get-started`).
- Only for people who may suggest in the project (Commenters and above), and only while both kill switches
  `specs.agent_chat_skills` and `specs.agent_workflows` are on.
- Only while the organisation's agent cost for the day has room for the higher cap. When it has room for the usual cap
  only, the answer has the usual limits; when it has none, asking waits until tomorrow, as for any answer.

An answer that reaches its cap ends with the usual message ("The answer stopped at its cost limit." or "The answer
took too long and was stopped."), and the saved progress keeps the last step that finished, so you can carry on in a
new question. Operators see the caps an answer had in the log line `specs.agent_chat.turn_started` (`max_cost_usd`,
`workflow_caps`) and in the runbook [specs-agent-chat.md](../runbooks/specs-agent-chat.md).

What a run costs depends on the model and the code. The scope's estimate (0.02 USD a file, at least 2 USD) is a
ceiling for the budget, not a price. Measured on 19 December 2026 with DeepSeek (`deepseek-chat`), the nightly test's
two runs together (cooperative on the one-file `specs-demo`, then autonomous on the six-file shop with "continue") took
about 80 to 170 model requests, 6.5 to 15 million prompt tokens of which 97% were read from the provider's cache, and
35,000 to 60,000 tokens of reply: about 0.14 to 0.23 USD at DeepSeek's peak list price, in 4 to 8 minutes. Each turn
rereads the conversation, so most of the prompt is cached; a model or provider without a prompt cache costs many
times more.

Evidence (version 11) makes the skill's text 8 % longer and adds an id and about 1.4 pieces of evidence to a rule, some
70 tokens. Set against the runs above that is 3 to 10 % of the cost, for 40 to 100 rules: an estimate from the scripted
runs, not measured with a real model yet. The nightly test prints the numbers of a run with it.

## How alike two runs are

The same agent on the same code does not write the same rules twice. `scripts/rule-runs.ts` measures by how much: it runs
the nightly test with a real model several times over the same repository, pairs the rules of the runs, and counts those that
every run has, those that only some have, and those where two runs say something else (RUL-6):

```sh
NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=<key> bun scripts/rule-runs.ts run --runs 3 [--repository <folder>]
bun scripts/rule-runs.ts compare <run.json> <run.json> <run.json>
```

It prints a table in Markdown for this place, and below it every rule that is not in all runs or not the same, to be read
by hand. Without `--repository` it takes the test's own fixture projects. Three runs cost three times what one does ([above](#cost-and-limits)).

**Not measured yet**: this needs a model key and the local stack with runner containers. Until then, count on it that a run
misses rules, and use the two ways to find them: [**Second look**](second-look.md) for one feature, and the people who
know the software ([rule-checks.md](rule-checks.md), and [questions to one of them](expert-interviews.md) for what stands in no code).

A rule that a person confirmed is not touched by any run: it is changed by a person, or by a suggestion that a person
accepts.

## How it is tested

- **The skill and its rubric**, with a scripted model in `bun test` on three fixture projects: `brownfield-demo` (the
  `specs-demo` repository), `brownfield-shop` (`shop-demo`, three areas and the knowledge file "Old checkout spec") and
  `brownfield-desk` (`jsp-demo`, whose rule about who approves an order is found by the code index in a page). A fourth,
  `brownfield-platforms` (`platforms-demo`), has a rule in a validation rule, one in a flow and one in Apex, and a run
  that reads only the code loses two of them; `brownfield-bank` (`bank-demo`) has a job of three steps, of whose programs
  one has no extension and one stands behind a procedure, and a run that starts with the job writes a rule of each;
  `brownfield-rules` (`rules-demo`) has a decision table of 12 rows, of which a run
  writes 12 rules with the lines of each row, and a run that sums it up is told; `brownfield-figures` (`figures-demo`) has a
  monthly figure that passes a load, a view and a report, and a run writes a rule in each of the three; `brownfield-exports`
  (`exports-demo`) has the rules of a made-up company in exports of ServiceNow, Power Platform and SAP, and a run writes the three of
  the update set with their ids and its day, takes no rule from a layout or a translation, and names nobody. `brownfield-laden`
  (`laden-demo`) and `brownfield-shop-ja` (`shop-ja-demo`) are the shop with German names and with Japanese comments, and one
  list of rules measures the runs on all three ([Code in another language](#code-in-another-language)). One more,
  `brownfield-payroll` (`payroll-demo`), has a real code graph built of its files: a run asks it about each table of its
  features and names `HRFEED`, a COBOL program of another folder that writes `employees` past the package's limit; a run
  without the graph does not find it, and the check says so. A made-up shop
  (`apps/platform-api/test/skill-harness/tests-as-evidence.ts`, DBR-7) has a limit that only a test says, a skipped test and a test that
  contradicts the code: a run writes the first as a rule, names the second and proposes a point for the third. Another one
  (`feature-flags.ts`, DBR-5) has five flags: a run writes the ways that are live, puts the dead one under **Not live** and asks about
  the state that nobody knows; a run that writes the dead way as a rule, or guesses a state, is told. An old system with dead code
  (`unused-code.ts`, DBR-8) has two programs that nothing uses and one that is called by a name in a table: a run leaves the two out by
  name, writes the third, marks what is not confirmed and lists both in the report. The
  harness compares evidence with the fixtures' files as the platform does, and what a run writes of the shop goes
  through the platform's own `propose_document`, **Create** and accepting in `rule-evidence.integration.ts`
  ([skills.md](skills.md#testing-built-in-skills), `apps/platform-api/test/skill-harness/builtin-skills.test.ts`).
- **Over twelve repositories** (RPO-5.2, `apps/platform-api/test/skill-harness/services.test.ts`): a made-up shop of twelve
  services, each in a repository of its own, with eleven calls and messages between them, one of which nobody answers. A
  scripted autonomous run saves an area for each repository, opens the seven that are not kept open before it writes
  about them, writes a feature and a design document for each, takes the other end of each call from the search over all
  of them, and proposes one overview, whose links `serviceLinksProblem` compares with the lines of the code.
- **A long recovery run over six areas** (RPO-7, `apps/platform-api/test/skill-harness/long-run.test.ts`): the shop in six
  small areas, each an answer of its own with the prompt and the tools of [a long run](recovery-runs.md). A scripted model
  proposes the features and designs of each; the second "Checkout" is refused and becomes "Card payment" under the first.
  `reverseEngineeringLongRun` checks all areas together: names and titles once, parents that exist, links and evidence only
  from the area's own files, a design for each feature, one card of at most 8 questions.
- **In the browser** (`apps/web/e2e/specs/specs-reverse-engineering.e2e.ts`), with runner containers and a scripted
  model on the local stack: a project with no repository and one not indexed yet stop at once and save nothing; the
  cooperative run's three cards (chosen by keyboard), its scope diagram (axe, 320 px), the writing step the platform
  refuses before both are confirmed, the suggestions and proposals, the design's code links `ok` once the sections are
  accepted, the workflow caps on the run's turns and not on a plain question, a Viewer refused, guided workflows
  turned off and on again for the organisation; the autonomous run on
  the shop with no card, a question as a comment, a turn stopped at its cost limit keeping the saved step, and
  "continue" proposing an open point about the checkout feature's rule with the old spec's words. One area at a time (BRN-2.2), on the
  shop: the first run on the catalogue leaves the two other areas for a later run, and its report names them and
  their folders as not covered, with the numbers the Code coverage panel shows; a second run in a new chat shows the
  catalogue as covered and proposes nothing for it; stopped by the person during its features, "continue reverse
  engineering" in a new chat proposes again only the checkout's documents, which the stopped answer lost.
- **Where the documents are** (`apps/platform-api/test/mcp-reverse-engineering.integration.ts`): created, proposed in
  an answer that finished or still streams, or missing (a stopped or failed answer, a deleted chat or document, another
  project), the report note, and the steps and names the state refuses. The harness has the same in its scripted
  chats: the code coverage, a stopped answer (`chat.stop`), and the two-run, resume and report scenarios.
- **Nightly, with a real model** (`specs-skills-real.nightly.e2e.ts`, scenario `skills-real/reverse-engineering.ts`):
  the rubric's scenario on both fixtures, scored by the rubric's checks and a judge model, printing the score, the
  model requests and tokens, the cost at list prices and the time:

  ```sh
  NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=<key> \
    bun run test:e2e:web -- specs/specs-skills-real.nightly.e2e.ts --project=chromium -g reverse-engineering
  ```

  `NEXGILE_E2E_MODEL_PRICES="<input>,<cached input>,<output>"` (USD per million tokens) sets the prices the cost is
  estimated at; without it, the provider's list price when the test was written. The arithmetic is unit tested
  (`apps/web/e2e/support/__tests__/run-numbers.test.ts`).

  A line `[rul-1.3]` gives the share of rules that have evidence, and the share of the pieces that show their rule as
  the judge model reads them. The attached `rule-evidence.md` has every rule with its lines and the judge's word, those
  that do not show their rule first, to be read by hand (`specs/support/rule-evidence.ts`, unit tested beside the
  arithmetic). The runs on a real repository below print and attach the same.
- **On a real repository** (BRN-1's Definition of done), opt-in in the same file: `NEXGILE_E2E_REAL_REPOSITORY` names a
  folder of a Git checkout (a whole repository, or a part such as `apps/platform-api`). Its tracked text files (none
  over 512 KB) replace the files of the fixture project `brownfield-real`'s repository before the workspace clones it,
  and the run is autonomous: the question, then "continue" after each answer's documents are created, at most
  `NEXGILE_E2E_REAL_ROUNDS` times (default 6), until the run saves `done`; its report note is created. The rubric's
  fixture criteria do not hold on another repository, so the test checks what holds on any
  (`reverseEngineeringOnRepository`: nothing decided, no card, a feature and a module design document for each feature
  of the saved tree, every code link on the default branch, the report, evidence for each rule or the rule named as
  without), has a judge mark criterion 10, and attaches
  `real-repository-report.md` (the checks, the numbers, the feature tree and the report note):

  ```sh
  NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=<key> NEXGILE_E2E_REAL_REPOSITORY=<folder> \
    bun run test:e2e:web -- specs/specs-skills-real.nightly.e2e.ts --project=chromium -g "autonomous, on the folder"
  ```

  The epic's "Done when" (#615) on the same folder: `-g "one area and then the next"` runs it cooperatively on one
  area (the mode card answered Cooperative, the scope and tree cards with the option the agent recommends), the person
  creates its documents, accepts their sections and its suggestions in the product and steering documents, and creates
  its report; then a second cooperative run, in a new chat, takes the next area. `reverseEngineeringAreasOnRepository`
  checks that neither run decides anything; that each confirms its scope and then its tree on cards before it writes;
  that each analyses one area, the second another one, and the first leaves areas for later; that each feature of each
  run gets its two documents; that every design links code on the default branch; that each run ends with its report;
  that the second run names what is covered, proposes nothing of the first run again and changes none of its documents;
  and that the second report counts more covered files. The scope is read as the person confirmed it (a real model
  later saved it without its areas left for later). It attaches `real-repository-areas-report.md`. `-g "real
  repository"` runs both.

  On `apps/platform-api` with DeepSeek (20 December 2026, #615): the autonomous run met every check (19 features, 512
  code links, 81% of 1,343 files covered; about 30 minutes and 1.40 USD); the cooperative pair met every check (the
  Specs documents area, then the MCP endpoint: 6 features each, 188 code links, 340 then 484 files covered; about an
  hour and 3 USD, most of it in the per-feature answers).

- **On code in another language** (LNG-4). `code-in-other-languages.test.ts` in the harness runs a scripted model on the small
  shop in English, with German names and with Japanese comments, scores the three with one list of rules, and tells a run that
  guesses, asks twice or writes the names of the code. With a real model, each of the three autonomously until its report,
  about 14 rules each:

  ```sh
  NEXGILE_DEV_RUNNERS=provider NEXGILE_E2E_MODEL_API_KEY=<key> \
    bun run test:e2e:web -- specs/specs-skills-real.nightly.e2e.ts --project=chromium -g "LNG-4"
  ```

## Coming from Jira

A team that planned its product in Jira brings the product intent and the work still open, not the tickets one by one
(BRN-6, the built-in skill [Import from Jira or old documents](skills.md#import-from-jira-or-old-documents)). It works
with or without code: run Reverse engineering first when the product's repository is connected, so the feature
documents of the code exist and the import adds to them rather than repeating them.

1. **Export from Jira.** In Jira, filter the project's issues (all of them, done ones too: they tell the agent what the
   product does), then **Export**, **Export Excel CSV (all fields)**. A JSON export of the issues works too. Keep the
   columns Summary, Issue key, Issue Type, Status, Resolution, Description, Labels and Parent (or Epic Link).
2. **Ask.** On the project's **Agent** page, type "/" and choose **Import from Jira or old documents**, attach the file
   (at most 25 MB) and ask, for example "Import our Jira project from this export." Old documents (a PRD, an old spec)
   are attached the same way.
3. **Create the features.** The answer proposes one feature document per product capability, fewer than your epics
   and stories, each with its requirements, its out of scope (the Won't Do and duplicate tickets) and the keys of the
   tickets it comes from. Press **Create** on each, then accept or reject its sections in the document.
4. **Say yes to the work items.** The answer's card asks before any work item is made, and for your Jira site's
   address when the export holds none (`https://your-site.atlassian.net`). Answer **Create them**.
5. **Create the work items.** The next answer proposes, for each feature, one work item per ticket that is not done,
   each showing the ticket it links to. **Create work items** makes them in the backlog, each with its feature in its
   Context and its ticket as a web address. The answer counts what was left out: done and obsolete tickets stay in
   Jira as its read-only archive.

Nothing is synchronised with Jira afterwards: close the project in Jira, or keep it read-only, once the import is done.
