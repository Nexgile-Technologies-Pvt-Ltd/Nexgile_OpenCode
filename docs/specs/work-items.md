# Work items

How a spec's tasks become work items that people and agents pick up, track and finish, and how the items and the
spec's `tasks.md` stay in step, for support and for the web app's help link. The web app side is
`apps/web/src/specs/items/`; the service and its API are the "Work items" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#work-items) (SPC-10).

A work item is one piece of work in a spec project: a task of a spec's plan, or an item of the project's backlog that
belongs to no spec. Each has a key made of the project's key and a number, such as `NEX-12`. Numbers start at 1 in each
project and are never used again, even after an item is deleted. Once a project has its first item, its key can no
longer change.

No new project gets the letters that the app itself uses in every project: `TC` (a test case), `BUG` (a bug that tests
found), `FB` and `THM` (feedback and its themes), `CR` (a change request), `OP` (an open point) and `GOAL` (a goal of
a product document). `TC-3` would otherwise be a work item and a test case. A project that has such a key from before
keeps it; its settings say so, and while it has no work item the key can change.

## Fields

| Field | Values | Set by |
|---|---|---|
| Key | `<project key>-<n>` | Nexgile, when the item is made |
| Title | 1 to 300 characters | the task line when the item has one, otherwise the item page |
| Status | Backlog, Ready, Blocked, In progress, In review, Done, Canceled | the item page, mirrored to the task's checkbox (below) |
| Priority | Urgent, High, Medium, Low, No priority (the default) | the item page |
| Type | Feature, Bug, Chore, Test, Docs (the default follows the spec: Feature, or Bug for a bugfix spec) | the item page |
| Assignee | one project member who can edit items (Editor, Admin or Owner), or nobody | the item page |
| Parent | another item of the project; its sub-tasks are listed on its page | the task's nesting when the item has a line, otherwise the item page |
| Phase | one of the project's phases | the item page |
| Model | Recommended (the default), Strong, Quick: how hard the work is for the agent that builds it ([which model does what](run-in-cloud.md#which-model-does-what)); shown while the organisation has more than one model | the item page |
| Start date, due date | dates; the due date is not before the start date | the item page |
| Labels | the project's labels, at most 20 an item | the item page |
| Description | Purpose (Markdown), Acceptance (one line each), Out of scope (Markdown), each at most 16 KB | the item page; Purpose starts as the task's detail lines, or for an item made without one, as the project's work item [template](templates.md) |
| Requirements | criterion ids such as `1.2` or `E1`; the page shows each one's text from the spec now | the task's `_Requirements:` line |
| Dependencies | the items it waits for ("Waits for") and those waiting for it ("Blocks"), at most 50 | the task's `_Depends:` line, plus any added on the item page |
| Requests between projects | what the item needs from other projects by a date, and what it delivers to them (SGN-5) | the item page ([project-requests.md](project-requests.md)); accepting a request makes or takes the item that delivers it |
| Blocked reason | text, 1 to 2,000 characters, needed for Blocked | whoever sets Blocked |
| Links | pull requests of a repository connected to the project, cloud threads, and web addresses (`https` only, with an optional title, at most 20), at most 50 in all | the item page; a pull request that names the key links itself ([pull-requests.md](pull-requests.md)), and HND-02 links a cloud thread's |
| Context | documents of the project (all of one, or one of its headings), knowledge files, feedback items and themes, at most 50 together, besides the links (WI-3) | the item page's **Context** section, or the API |

An item that links a ticket copied from Jira, [Azure DevOps](azure-boards.md), [GitHub or GitLab](github-gitlab-issues.md), or [Linear](linear.md) can follow it: the fields that Jira sets are read-only then, on the item
page, in every view, in `tasks.md`, for agents and in the API
([jira.md](jira.md#work-items-that-follow-their-tickets)). Other fields can go [to the ticket](jira.md#changes-that-go-to-jira):
the top of the item's page then says which, and what Jira refused, with **Try again**. An item without a ticket has
**Make a ticket** under its links while changes are sent to a project there.

Every change is in the item's **History**: who made it, from where (a person, an agent, an automation, an MCP client,
an API token, `tasks.md`, GitHub, a ticket or Nexgile itself) and when. Changes to the description are listed without their text.

## Statuses

- **Backlog**: not ready to start. **Ready**: can be started.
- **Blocked**: cannot go on; the reason says why, and the page shows who set it (with the agent's badge when a
  program did).
- **In progress**, **In review**, **Done**.
- **Canceled**: will not be done. A canceled item's task line is removed from `tasks.md`, so agents never run it.
  **Restore item** brings back the status it had (Blocked comes back as Ready) and puts its line back, with the tasks
  it waits for and the lines under it that said what to do, as they were when the item was canceled. The line stands at
  the end of its parent's tasks, or of the plan.

Agents and other programs (automations, MCP clients, API tokens) may set In progress, In review and Blocked, and move a
Blocked item back to In progress. Done from a program needs a merged pull request linked to the item. Canceled,
Backlog and Ready are for people.

### Your project's own statuses

A project starts with the seven statuses above. Its owners and admins can give it statuses of its own under
**Settings → Statuses**: rename one ("In review" becomes "QA"), add one to a category ("Ready for release" next to QA),
change the order within a category, remove one, and choose the status new items start in (one of Backlog or Ready).
Everyone else in the project sees the list read-only.

- **Each status belongs to one of the seven categories**, and every rule follows the category: a status of category
  Blocked asks for a reason, Done from an agent still needs a merged pull request, the board folds the statuses of
  Done and Canceled, and `tasks.md` ticks the box of every Done status.
- **Agents and other programs keep using the seven categories.** An agent that sets In review puts the item in the
  first status of that category (QA above). Their answers name the status ("QA (in review)").
- **The board, the table, the filters and the bulk bar use the names.** The board has one column per status, grouping
  by status makes one group per status, the Status filter lists them, and sorting by status follows the categories,
  then the order you set.
- **Removing a status** moves its items to the first status left in its category; the screen says how many items move
  and where before you save. The project's activity names the change; the history of each item does not repeat it. A
  category always keeps at least one status, and the default cannot be removed.
- **Limits.** At most 20 statuses, names of 1 to 40 characters (an emoji counts as one), and no two with the same name
  (ignoring case).
- **Saving** sends the whole list. If someone else changed the statuses since you opened the tab, nothing is saved and
  the tab shows the list as it is now.
- **Reset to built-in** goes back to the seven statuses; every item keeps its category.
- When a project first gets its own statuses, its items stay in the status they were in, even if you add a new one
  above it.

Each change of a status is in the item's **History** by name ("changed Status from QA to Ready for release"). Changes
to the list itself are in the organisation's audit log (with counts, never the names).

**Claims.** When an agent starts an unassigned item (In progress), the item is assigned to the person the agent works
for. An agent cannot start an item assigned to someone else unless it asks to take it over and its person may edit the
item; the previous assignee is then told. People can always change the assignee.

## Epic, story and task

Teams that plan in epics and stories find them here without writing them down a second time:

| In the spec | In the plan |
| --- | --- |
| The spec | An **epic** |
| A requirement of `requirements.md`, or a line of a bug report | A **story**, with its acceptance criteria |
| A step of `tasks.md` that has no steps under it | A **task**, which is a work item once the plan is approved |

The levels are read from the documents each time, so the plan cannot say something else than the spec. A task belongs to
the first requirement that its `_Requirements:` line names, or that a step above it names. One without any stands under
**Tasks without a requirement**. A step with steps under it is a heading: its tasks say **Part of** it.

- **On the spec**, the last step of its header, **Build**, shows the tree. Before `tasks.md` is approved it shows what the approval is
  going to make (**Approve and create**); afterwards how far each story is. A new step gets its work item there with
  **Create work items**, as in the document.
- **On the project's Work items**, the view **Epics** lists the specs with how much of each is done, those with open work
  first. An epic opens to its stories.
- A story is done once all of its tasks are. Canceled tasks do not count. A story the team left out for now says
  **Not now**, and nothing is made of it.

### The plan in your tracker

When the team plans in Jira, Azure DevOps, GitHub Issues or GitLab Issues, the epic, its stories and its tasks can be tickets there, each under the one
above it. This needs a project of the tracker that is [copied here](jira.md) and to which
[changes are sent](jira.md#changes-that-go-to-jira). The Plan page then has **Make them in Jira, too**:

- **With the approval**: tick it beside **Approve and create**. The tickets are made as soon as the work items are there.
- **Afterwards**: the card counts what is missing. **Make 6 tickets in Jira** makes it.
- **Before anybody pressed Start** the card is a test. It shows how the first ticket would look and how many there would be,
  and links to the page where an Owner or Admin starts it. Nothing is sent.

Under **The epic becomes**, **A story becomes** and **A task becomes** you choose the type of ticket, or **No ticket**. Each line of
the plan then links to its ticket. When the project there wants more of a ticket, such as a cost centre, the card
[asks for it](jira.md#fields-that-your-project-wants) once for all of them. What a ticket says, what is not made and what happens when the tracker refuses one is under
[Make a whole spec in Jira](jira.md#make-a-whole-spec-in-jira).

## Items and tasks.md

A task line that has an item carries a line `_Item: NEX-12_` under it:

```markdown
- [ ] 2. Implement the data models
  - _Requirements: 1.2_
  - _Item: NEX-2_
```

The line is found by that key, never by the task's number, so renumbering or moving a task keeps its item. A key of
another project, a key nobody has, or a key already used by an earlier line is treated as no key: the line gets a new
item of its own, its `_Item:` line is rewritten, and the new item's history says "copied from NEX-2".

An item that needs something from another project has a line `_Request: NEX-R4_` too, with the keys of its requests that
are open or done ([project-requests.md](project-requests.md)). Nexgile writes it when a request is sent, and takes a key
out when it is refused or withdrawn. An export and an import keep the line. Changing it by hand sends or withdraws
nothing: Nexgile puts the right keys back, and leaves other words on that line alone.

**Making the items.** Items are made for every task line without one:

- when the spec's tasks phase is approved, as the person who approved it;
- when an Editor, Admin or Owner chooses **Create work items** in the bar above the spec's `tasks.md`. The bar shows
  how many lines have no item yet ("3 new task lines") and is hidden when there are none. A Quick spec gets its items
  this way only.

A line that is only for requirements the team left out for now ([not now](scope.md#what-not-now-does)) gets no item, and
neither does a line that has only such lines under it; the bar says how many. An item for such a requirement alone is
refused everywhere else too (409 `requirement_not_now`). Once the requirement is wanted again, the next **Create work items**
makes them.

A task line that is only suggested is no line of the plan yet: it gets its item once the suggestion is accepted. An item
made for the spec while such a suggestion waits has its own line outside the suggested list, so the line and the item stay
whatever the team decides about the suggestion.

Each new item takes the line's title, its parent from the nesting, its requirement ids, its detail lines as Purpose and
its status from the checkbox (below; an empty box gives Ready). Making them again never makes an item twice.

An agent does not make them a second time either. For a spec whose items came from its `tasks.md`, a chat's **Create** leaves
out each proposed item whose title the plan has, and names it as already there; an agent of another program is refused
with `invalid_input` when it proposes one.

**On each task line** a chip shows the item's key, its status and the assignee's initials; choosing it opens the item.

**Keeping them in step.** Changes go both ways within moments, for everyone who has the document or the item open:

- From `tasks.md` to the item: the title, the parent, the requirement ids and the `_Depends:` dependencies of an item
  with a line follow the line, so on the item page these are shown as "Set by task 2.1 of the spec" and cannot be
  changed there. A dependency that would make a loop is left out.
- A checkbox ticked in the document sets the item's status, and a status set on the item rewrites the checkbox, only
  when the box shown no longer matches the status, so the two never undo each other:

  | Checkbox | Status set from the document | Statuses that keep this checkbox |
  |---|---|---|
  | `[ ]` | Ready, when it was In progress, In review or Done; otherwise unchanged | Backlog, Ready, Blocked |
  | `[~]` (written by the Conductor while it runs a task) | unchanged | any |
  | `[-]` | In progress | In progress, In review |
  | `[x]` or `[X]` | Done | Done |

  When the item's ticket in Jira sets its status, the box only follows: one that was changed here is put back.

- Deleting a task line from the document leaves its item without a line. The item page says so, its title and
  requirements can then be changed there, and it offers **Cancel item** or **Put back in the tasks**, which writes a
  new line for it under its parent's line (or at the end of the plan) with its key. Undoing the deletion in the editor
  links the line again.
- Canceling an item removes its line. When the line has sub-tasks with open items, the page asks first: **Cancel it
  and its sub-tasks** cancels those too. A Done sub-task stays Done and loses its line with the block.
- An item made on the item page for a spec gets a new task line at the end of its parent's (or of the plan), with the
  next free number there and its `_Item:` line. So do the items the agent extracts from a spec's design (WI-1,
  [Extract work items](skills.md#extract-work-items)) once you press **Create work items**. The line comes a moment after the item: a parent
  made just before its sub-tasks gets its line first, and a title changed until then is the one in the line. While the line
  is written, and from then on, the title is changed in tasks.md.
- Backlog items of no spec never touch a document.

## The page Work

The project's page **Work** (`/o/<organisation>/specs/<project key>/items`) lists the items with their key,
title, status, assignee and more as a table, a board or a roadmap, with filters, groups and saved views
([work-item-views.md](work-item-views.md)). The list updates by itself when items change.

**New item** beside the views writes one down by hand: work that is in no task list, and that no test, feedback or ticket
brought. Editors, Admins and Owners of the project see it. A title is enough. **Feature** says where it belongs: with none it
goes into the project's backlog; an item of a spec that has a `tasks.md` gets its line there, as [below the others](#items-and-tasksmd).
Below the specs, the same choice has the [features](features.md) that the product has today. An item about one of them goes into the backlog with the
feature in its [Context](#context), and **Rule** then says which of the feature's rules it is about: the item shows the words of that rule, and the
rule's [connections](connections.md) show the item. (By the API: `contextDocumentId` beside `requirementIds` when an item is made.)
Type, priority, assignee and what it is for are optional: the type is Bug for the feature of a bug fix and Feature
otherwise, and without a purpose the item starts from the project's work item [template](templates.md). A list under **Done when** (or **Acceptance
criteria**) in that text becomes the item's own lines, which are checked one by one; with anything beside the list it stays in the text as it was
written. **Create item** opens its page.

The item page (`/o/<organisation>/specs/<project key>/items/<key>`) shows every field, sub-tasks, Waits for and Blocks,
the description, the linked criteria, links, the discussion and the history. Viewers and Commenters read it;
Commenters, Editors, Admins and Owners comment; Editors, Admins and Owners change it; Admins and Owners delete an item
that has no links (below). If someone else changed the item since you opened it, your change is not saved and the page offers
**Reload and apply my change again**. A text of the description stays in its form until it is stored, and what somebody else wrote
in it meanwhile stands above it.

A requirement of an item is shown with its words. They come from the item's spec: a criterion (`1.2`) or a whole requirement (`1`, its title). An ID that says
itself what it belongs to (`REQ-PRL-004`, `AC-CHK-001.2`) is looked up in the features and specs of the project too, so an item without a spec can
name a rule of a feature. When two documents have the ID with different words, the feature in the item's Context decides; without one, no words are
shown: "Not in the requirements".

**An item beside its list.** A press on an item in the table, on the board, on the
roadmap, in My work or on the Epics page opens it in a [sheet](screen-pieces.md#the-side-sheet) beside them, with everything that its page
has. The list keeps its filters, order, groups and place.

- **Next** and **Previous** (J and K) follow what the list shows: the rows below each other, the cards of one column and then of the
  next, the bars and then the unscheduled items. What is folded is passed over.
- What you change in the sheet shows in the list at once, and the other way round. An item that no longer fits the filter, its group or
  the order stays where it is, with a note, until you go to another item or close the sheet.
- What you began to write in an item is kept while you look at others, and closing the sheet asks first. Reloading the page loses it. A
  change that could not be saved after you went on is named in the sheet, with the way back to its item.
- The address of the list with the open item (`…/items?sheet=item:SHOP-2`) can be copied. The item's own address opens its page, as before,
  where **Open in the list** leads to the sheet. On a phone the sheet is a page.

**One item after the other on its page.** Whoever opens the page of an item from the sheet has the arrows, **4 of 23**, and J and K there too: they go
through the list as it was shown, also after a reload. What was begun in one item is there again when you come back to it. An item that is opened by its
address stands alone, because it is in many lists.

**What stands where in an item.** On its page and in the sheet alike:

- The line at the top has the key and the state. A press on the state lists the states: those that come next first, then the others. Blocked asks for the
  reason before it is stored. The three dots have everything that is done with the whole item: Work on this, Start agent chat, Urgent fix, Ask
  another project, Copy the link, Cancel item, Delete item.
- The main part says what to do: the title, the purpose, **Done when** (the acceptance lines, then the criteria of its requirements), "Not part
  of this" (out of scope), the run, the sub-tasks and **Talk** (the comments). Each line of Done when has a circle that a person ticks when it holds, and its
  [tests](tests.md#tests-in-a-work-item). A text of more than twelve lines is folded, with **Read on**. The small pen beside
  a text changes it; a press on the title changes the title. An item without a purpose and without criteria says **Say what has to be done**.
  **Let the agent propose criteria** opens the agent with the question written down; the person sends it.
- At the right stand the fields that have a value, one line each. A press on a value changes it. **Add a field** has all others, in groups. A field that is emptied
  leaves the column. **What it rests on** has the requirements, the Context and the web addresses in one list. **Code** has the pull requests
  and the threads.
- Below stand, each folded and with its number, only the sections with something in them: what is kept on purpose in the code (open from the start, because
  whoever builds it has to see it), assumptions (open when one of them turned out wrong), attachments, requests between projects, shared chats, mentions and the history.
- A change shows at once and is stored behind it. One that is refused is taken back, and a notice above the item names the field and the value
  that was chosen, with **Try again** and **Discard**.
- What a ticket sets has a link to the ticket in the place of the control. A Viewer reads everything as text.
- Where the item has less than 640 pixels, the fields are chips under the title, and what it rests on follows the main part.

**Diagrams in an item.** A ```` ```mermaid ```` block in Purpose, Out of scope or
a comment is drawn, as in a [design document](design-documents.md) and with the same limits. A press opens it large, to
make it larger, copy its text or save it as a picture, named after the page and the heading over it; its text stands
folded under it. A block that cannot be drawn shows its text and the reason. While you write, `/` on an empty line offers three examples: a flow, a sequence and states. This block
is the flow:

````markdown
```mermaid
flowchart LR
  A[Basket] --> B{Signed in?}
  B -->|yes| C[Pay]
  B -->|no| D[Sign in]
  D --> C
```
````

**Done while it still waits for something.** Setting an item to Done by hand, while an item it waits for is not Done or
Canceled or a request to another project is open, asks first and says what is open: **Mark as Done anyway** saves it,
**Cancel** leaves the status as it was. The table, My work, the board and a bulk edit ask the same. After a bulk edit, **Undo** beside "12 items changed" gives each item back what it had (`before` of the answer); an item that somebody changed meanwhile stays as it is and is named. The question also names the lines of Done when that nothing checked and nobody ticked, and those with a failed test or that did not hold when Cowork tried them
([tests.md](tests.md#tests-in-a-work-item)). A merged pull request,
a ticket in Jira, a ticked box in `tasks.md` and an accepted proposal of an agent set Done without asking.

**Delete item** (Admins and Owners) asks first, then removes the item for good with its description, comments, files and
history; its sub-tasks stay, without a parent, and its number is never used again. When somebody wrote a comment, attached a
file or changed the item while you were asked, it stays and the question [says so first](getting-started.md#rename-delete-and-restore-a-spec-or-a-document). An item with linked pull requests,
threads or web addresses is not deleted: **Unlink** them first (restore a canceled item for that). Neither is one
that an agent builds at this moment: stop its run first, because without the item nobody could. While a task line in
`tasks.md` is the item's, or its status is set in a tracker, the page does not offer it: cancel the item first, which
takes the line out. To keep a record, cancel the item and leave it.

**Link a web address** (WI-7) links the item to something outside Nexgile: a Jira ticket being migrated, a support
case, a design file. An address without a beginning, such as `example.com/plan`, gets `https://`. It may not hold a user name or
password, and `http:` and `javascript:` addresses are refused; the title is optional. The link shows its title (or the address) and its host
and opens in a new tab; Nexgile never opens or reads the address itself. The same address is linked once (typed
another way, such as `HTTPS://Example.com:443/x`, it is the same address). **Unlink** removes it.

Items the agent imports from Jira, Azure DevOps, GitHub, GitLab, ServiceNow or Rally (BRN-6 from an export, JSY-1 from the [tickets that are copied](jira.md#the-import),
[Import from Jira or old documents](skills.md#import-from-jira-or-old-documents)) get their ticket linked this way when you
press **Create work items**, added by you: the proposal shows each item's ticket (its key and the site's host) before
anything is made. Work items that Nexgile makes [of new tickets](jira.md#new-tickets), and tickets that you make of an item, are
linked in the same way. For copied tickets this link is how Nexgile knows that a ticket has its work item: **Unlink** it, or cancel
the item, and the next import proposes the ticket again.

## When a requirement changes

An item is built for the words that its requirement has on the day somebody begins. When the requirement says something else later, "14 days" for
"30 days", the item says so (QAL-1), so that nobody goes on building the old words and nobody takes "Done" for the new ones.

**On the item**, above the lines of Done when, stands which requirement changed, since when, what it said before and what it says now. **It still fits**
takes that away for everybody, and the history keeps who said it for which requirements. Whoever may only read the item sees the words without the button.

- **What counts as before.** While nobody works on the item, what the requirement said when the item got it. From In progress or In review on, what it said
  then. Taking up a done or canceled item again begins anew; back to Backlog or Ready gives the item back.
- **What counts as changed.** The words of a criterion, whatever changed in them; not its spaces, capitals or a change next to it. A new criterion before the others
  gives them other numbers: that is not a change of their words, and the item names only what is new. Where an item names `1.2` and what 1.2 said
  is 1.3 now, the item says that too. An item with a whole requirement (`1`) also names a criterion that came to it or is gone.
- **It goes by itself** when the old words are back. A canceled item says nothing.
- An item without a spec, which names a [rule of a feature](features.md), is not followed: the rule's own [connections](connections.md) say what became of it.
  Items that were begun before this was there (December 2026) say nothing until they are begun again.

**Where it shows besides.**

- **In the lists**: "Requirement changed" on the item in the table, on the board, on the roadmap and in My work, once somebody has begun it. The filter
  **Requirements › Changed after the work began** has all of them (`?reworded=true`; in the API `reworded`, and `rewordedCriteria` of an item).
- **Beside the requirements**: the [alert](checks.md#alerts-beside-a-page) "2 work items were begun with other words", also for done items.
- **In [Reopen and Approve](approvals.md)** of the requirements: who works on them, before the text is opened again, and who began with other words, before the new one counts.
- **To whoever builds it**: a [notification](#notifications) when the new text is approved, and a line in [Waits for you](getting-started.md#waits-for-you).
  Nothing is said while the requirements are open again and somebody still writes; where nobody ever approved them, once they were left alone for ten minutes.
- **To the coding agent**: the brief of the item names what changed, before and now, and that the words of now count.

The item's page answers `reworded` (`isBegun`, `lines` with `criterion`, `then`, `now`, `since`, `movedTo`, and `key`). **It still fits** is
`POST /api/v1/orgs/:orgId/work-items/:key/still-fits` with that `key`: 409 `conflict` (`reason: "changed_again"`) when the requirement says something else again by
then, so that nobody agrees to words that they did not read. It is for people who may change items, in the browser: not for a token or an agent.

## Take back what a program changed

A coding agent, an automation or a script with an API token changes work items without anybody's press. When it changed forty of them and the
team wants yesterday back, one press does it: on the project's page **What happened**, the newest line of the program's work has **Take back**
for everybody who may edit work items (**Who** narrows the page to a coding agent or a script).

- **One piece of work** is what the same program changed for the same person until it paused for more than half an hour, a day before and after
  the line at most. It can be taken back for 30 days, up to 200 work items with each press.
- **The dialog says beforehand** what goes back and what stays, for each work item. What the program does while somebody reads stays.
- **What it changed is as before**: title, status with its reason and who works on it, priority, type, assignee, parent, phase, dates, labels,
  requirements, model, Purpose, Acceptance, Out of scope and what the item waits for.
- **What it made goes** when nobody uses it: deleted by the person it worked for or by an Admin, canceled by anybody else, and canceled when it
  belongs to a spec, which takes its line out of `tasks.md`. An item that somebody commented on, changed, links or waits for stays, with its
  parent and what it waits for.
- **What somebody changed since stays**, with the reason beside it, and the rest of the item goes back all the same. So does what `tasks.md` or
  a ticket sets, and what was there before and is not any more: a phase that was deleted, a person who left, a text from before 29 December 2026.
- Comments and links that the program added stay. Everything goes back as a change of the person who presses: the history of each item has it,
  whoever has several of the items is told once, and the project's history and the audit log say it with the counts
  (`specs.work_items.taken_back`).

What an agent changed through a card of its chat is taken back at the card ([Ask the agent](ask-the-agent.md#take-back)).

## Context

The item page's **Context** section (WI-3) links the item to what explains it, so the people and the coding agents who
pick it up find it: a document of the project (a spec's requirements, design or tasks, a product, steering or system
design document), all of it or one of its headings; a knowledge file of the project or of the organisation; a feedback
item; a feedback theme. Each shows under its kind (Documents, Knowledge files, Feedback, Themes) as a link to its page;
a heading's link opens the document at that heading. A heading that was renamed or removed since stays listed with
"(no longer in the document)", and its link opens the document at its top.

- **Add context** (Editors, Admins and Owners): choose the kind, type words of the name (a feedback item or theme also by
  its key, `FB-3` or `THM-1`), pick a result, and, for a document, one of its headings or **The whole document**.
  Everything works with the keyboard. Something already linked is offered as "already linked"; a document may be
  linked once whole and once per heading.
- **Unlink** removes one link. Linking and unlinking are in the item's history and its project's activity.
- Only what belongs to the item's project can be linked (a knowledge file may also be the organisation's). Everyone
  with a role on the project reads its documents, knowledge files and feedback, so they see the whole Context; a link
  to a document or spec that was deleted, or to a knowledge file that was deleted, is not shown and does not count
  toward the 50, and comes back if the document is restored. A restore may take the Context past 50: every link is
  listed and counted then ("51 of 50"), and nothing new can be linked until it is under 50 again.
- Knowledge file links are SAG-02's links of the file ([knowledge.md](knowledge.md)): the file's page lists the item,
  and while knowledge files are switched off for the organisation (`specs.knowledge`), no new one can be added.
- The item's agent brief has a **Context** section that lists the documents (with their heading and their path in the
  repository), feedback and themes inside `<untrusted_context>` tags, as data; linked knowledge files are in its
  **Reference files** section. The MCP tool `get_work_item` answers them as `context` ([mcp.md](mcp.md)).
- The views filter by the Context: **Linked** keeps items with a link of these kinds, and **Linked to** keeps items
  linked to the items picked; picking a spec keeps items linked to any of its documents
  ([work-item-views.md](work-item-views.md#one-query-for-every-view)).
- Items the agent extracts from a document (WI-1, [Extract work items](skills.md#extract-work-items)) get that
  document in their Context when you press **Create work items**, added by you. That link is how a later extraction
  from the same document knows what was made already, and `list_work_items` with `document` lists them
  ([mcp.md](mcp.md#list_work_items)).
- **What is left to build** (BRN-5, the built-in skill [What is left to build](skills.md#what-is-left-to-build)), in
  the menu of a spec's design and of a feature document, asks the agent to compare the document with the connected
  repository's code and with the project's work items: it lists the parts the code builds (with their files) and the
  parts an item covers (with its key), and proposes items only for the rest, made the same way on **Create work
  items**.

## Comments

Everybody with at least the role Commenter writes comments on the item page; Ctrl+Enter (Cmd+Enter on macOS) sends one. When somebody
deletes the item while you write, your words stand there to copy. **An agent that builds the item reads them**: a
[cloud run](#run-in-cloud), a hand-off to a coding agent and the MCP tool `get_work_item` get a **Comments** section in the
item's brief. It has the newest 20 comments of people and agents in the order they were written, each with its writer and its
first 2,000 characters, inside `<untrusted_comments>` tags, as data. So write there what a review found or what was decided
after the purpose was written. A run that is going already read the item when it started: tell it in its thread. What Nexgile
says by itself, such as how a cloud run ended, is not in the brief.

## Agent chats

The item page's **Agent chats** section (AGT-6) lists the Ask the agent chats their owners shared on the item, newest
first, with who shared each and when. They are read-only copies of the chats as they were when shared; **Show chat**
shows the questions and answers. Everyone who can open the item reads them. The person who shared a chat and the
project's Admins and Owners see **Unshare**, which asks first and removes it for everyone. A chat is shared from the
chat itself, never from here and never on its own ([ask-the-agent.md](ask-the-agent.md#sharing-a-chat-on-a-work-item)).
Deleting the item deletes its shared chats; deleting a chat leaves its copy on the item.

**Start agent chat**, in the menu of the item (the three dots), opens the agent drawer on a new chat about the item: the drawer's chip
names it, and the keyboard is in the question box. A coding agent reads the shared chats with `read_shared_chats`
([mcp.md](mcp.md#read_shared_chats)).

## Bugs from tests

A bug of the project's tests (TST-5, [tests.md](tests.md#bugs)) is promoted to the work items that fix it: **Link** an
existing item of the same project, or **Create** one, which makes an item of type Bug in the backlog, titled
`BUG-<n>: <the bug's title>`. The new item's
description says which bug it was made from (with a link back to the bug), what went wrong, the steps of the test
case, the expected and the actual result; its acceptance criterion is that the case passes when it is run again.
Making one needs the right to create work items (Editors and above); a person who may not gets 403 and nothing is
made.

When an item a bug is planned in moves to **Done**, the bug becomes **Resolved** by itself once every other live item
it is planned in is Done too (a canceled or deleted item no longer counts), with a comment that the fix needs a
retest. A Declined bug is never changed. Canceling or deleting an item, or unlinking it, can resolve its bugs the same
way. The item itself is not changed by any of this: its status, history and notifications are its own.

## Urgent fixes

**Urgent fix** in the menu of an item, or of the page **Work**, records a fix that goes live before its spec, and
who writes the spec until when. It gives the item the label `urgent` and the priority Urgent, or makes a bug with both:
see [urgent-fixes.md](urgent-fixes.md).

## From a security finding

Someone on a [security finding's](security-findings.md) list who may create work items can make one from it. The item
is an ordinary one: its title and purpose say nothing of the weakness (a text that repeats the finding's words is
refused), and only the people on the finding's list see the item's link "Made from a security finding".

## The work that is already done

A project whose code is older than its specs has a past: what was merged long before anybody wrote a work item. Nexgile
can read it from the history of the connected repositories (PAS-1) and proposes **phases** and **finished items**: what was done, for which
feature, from when to when, and in which pull requests, commits and tickets it can be seen. It is a proposal beside the work items until somebody
[takes it over](#correct-it-and-take-it-over). The API has it as `specs.pastWork.*`.

- **Who.** Everyone who reads the project's documents reads the proposal. Who edits them starts it, stops it and deletes it. Who may change work items
  corrects it, takes it over and takes that back.
- **What is read.** The default branch of each connected repository, in the project's agent workspace: every merge, squashed pull request
  and commit right on the branch, with the first lines of what a merge brought and the names of the files that changed, but no line of code. The Git host is asked
  for the titles of the merged pull requests. Finished tickets of the connected tracker come from the copy that Nexgile has. A first day can be given;
  nothing from before it is read then.
- **What becomes one item.** What has the same ticket, also in several repositories, until nothing was done for it for three months; parts of a series ("part 2 of 3"); the same title again within
  a month; and a "fix" or "wip" with what was done to the same files next to it.
- **What is not told.** New versions of libraries, formatting, typing errors, upkeep of the build, merges that only join branches, work that was taken back,
  and messages that say nothing. Each is counted, and `specs.pastWork.leftOut` lists it with the reason. So each
  piece of work is in an item or in that list, and none is lost.
- **How sure.** An item says whether a pull request, only commits, or only a ticket stand behind it, and leads to each of them.
- **What an agent does.** It gives each item a title that says what people can do since then, and the feature: one of the project, or a new name. Then
  it gives names to at most ten phases, about five for 45 items and eight for 100. Pauses, releases and changes of what was worked on are shown to it, and in a short history a phase may begin at any item. It gets words of the history as data, never as orders.
  The organisation's quick model does the many readings, and the project's own model the one question about the phases. The quick model
  thinks briefly about the newest 2,400 pieces of work and settles older ones at once: that costs a tenth, and puts some more of them under a neighbouring feature.
- **Features without a page yet.** Right after a [run](recovery-runs.md) nobody has accepted a page, so the agent gets the features of the tree that somebody agreed to. What it puts
  under one of them stands there by its name. As soon as the project has a feature of that name, because its page is accepted or because somebody writes or renames one, the
  finished items go to it, and those that are work items already get it as their [Context](#context), unless they have a feature.
  They keep no page back: **Undo** of the press that accepted the pages takes the pages away, and the items stand under the name again.
- **Before the first time** the answer names the repositories that would be read, each `waiting`: with none of them there is nothing to start, and the page asks to connect one.
- **What it costs.** The amount who starts it allows, 3 US dollars without another one. At the limit it pauses, with everything that is there, and goes on when
  somebody allows more. The answer gives an estimate for what is left.
- **Again.** The second time only what is new is read. Phases and items that are there stay as they are, also those that somebody corrected or took out. Fewer than five new items go on with the last
  phase; more of them can begin another one.
- **People.** Nobody who wrote, checked or merged something is named, in the proposal or in what the agent gets. The names in the commits are kept only
  while a repository is read, to take them out of the texts.
- **Repositories that you may not open.** Items in which such a repository has a part are not in your answer, and it says how many repositories are hidden.
  You neither correct them nor take them over.

### The page

**Work that is already done** (`/items/past`) is in the menu of the page **Work**. An empty list of work items offers it as **List the work already done**,
and so does the report of a run that has written down what the code does. Once the history was read, both lead to what was found, and the home of the person who
started the reading says so in [Waits for you](getting-started.md#waits-for-you), until the finished items are taken over or taken out.

- **The phases** stand one below the other with their months and the number of their items; the newest one is open. Each item is one line: its title, the feature
  that it made, what it was written from, its last day and, where its requirement is known, for how many of the criteria code is named.
- **A wrong feature** is corrected with two presses: one on the feature, one on the right name. The menu of a line has the rest: another title, another phase, one that is two,
  one that should be nowhere. Several lines are chosen as in every other list; the bar at the foot joins, moves or takes them out.
- **Beside the phases** stands how sure the items are, what is left to build, and what is not told. A press on a number shows what it counts: only those items, or the
  work behind it with its reason. A press on a title opens everything that the item was written from.
- **Features by year** shows how many features each year brought, by the history of the code. A feature counts once, in the year of its first finished item.
- **Take over** is the button at the top. Who may not press it reads who can.

In the table, on the board and on the roadmap the work from before is folded away behind one line: **38 from before, show**. The address keeps the choice (`fromPast=with`).
A phase from the past has no column and no bar until then, and nothing new is planned into it. At its feature it stands under **How it came to be**: in the
details of the feature on the page of the features, and in the tab History beside its text.

### Correct it and take it over

**Correct it** before or after it is taken over, up to 200 items at once: another title, two items that are one, one that is two, another phase or
feature, items that should be nowhere (they can be put back), phases with another name, two phases that are one, and new phases. When somebody else changed one of
them meanwhile, you are told who it was about, and nothing is overwritten. What is a work item already is changed there.

**Take it over** makes phases and work items of all of it with one press, in one step: it happens whole or not at all, and a second press makes nothing twice.

- The items are Done, with the days of their first and last commit as start and due date, links to their pull requests, commits and tickets, and their feature
  in the [Context](#context). Where the code of a [requirement](features.md) is named, the item has the requirement whose files it changed.
- They and their phases have the mark **From the past** everywhere: in lists, on the item, in the CSV export (its last column) and in the API (`fromPast`).
  Lists take the filter `fromPast`: `without` them, `only` them, or `with` them, which is what a list without this filter gives. Their phases stand before the planned ones and are never the phase of now. When a planned phase has the same name, the one
  from the past gets its year: "Foundation (2023)".
- **Nobody hears of it.** There is one entry in the activity for all of them, no notification, no automation, no message to a tracker and no comment in a pull request.
  A tracker pairs none of them with a ticket.
- **They never count as work of today.** No number, chart, limit or report has them: they are on the board and in the lists when somebody opens them, at their
  feature and what hangs together with it, in the search, and in **Features by year**. A project has room for as many items and phases from the past as for planned ones.
- **Work on it again** and it is work of today: an item that is opened again loses the mark, and counts from that day. The days of the past go with the
  mark, so that nothing is overdue that nobody planned; a day that somebody set on the item stays.
- **Agents know them.** Asked whether something was tried before, an agent finds the item with its day and its pull request; the brief of new work on the
  same feature names what was done there before, what comes nearest first.

**Take it back** deletes these phases and items again, and the proposal stays with its corrections. What somebody changed since, wrote on or linked something to stays, and the
answer says how many; an admin can take those away too. What somebody works on again always stays. Deleting the proposal needs taking it back first.

**What is left to build.** The criteria of the project's features without code behind them are listed by requirement, and one press makes a work item of each
requirement, in Backlog and without the mark. One that has such an item already gets no second one.

## Run in cloud

**Run in cloud** on the item page (and in the list, for people who may change items) hands the item to an agent in a
thread of one of your cloud workspaces: it moves the item to In progress, then to In review with its pull request
linked, and a person merges the pull request to make it Done. A run that is **Read only** answers in a comment and leaves the
status alone. The dialog, the run panel, what the thread is told and
the limits are in [run-in-cloud.md](run-in-cloud.md).

### The next one

One rule says which item is built next (`next-rule.ts`), for the button **Build the next one** at a phase's heading in the list, the line at
the end of a run, `GET …/work-items/next` and the agents' tools `get_next_work_item` and `start_next_work_item`:

1. The phase of now: one whose dates include today and that has something left; else the first with something left; else what has no phase.
2. An item that is in Backlog or Ready, yours or nobody's, with nothing open that it waits for: no item, none of its sub-items, no request to
   another project.
3. It says when it is done: a line of its own, a criterion of its spec, or one of a sub-item. And no run works on it or on its item above.
4. The most urgent; then the earlier phase; then the first in the list.
5. When there is none: the item that holds the others up and is freed soonest, such as one that waits for a review.

In a project whose [system was switched off](close-old-system.md) nothing is next, because nothing can begin there.

Asking changes nothing. The button opens the question of [Run in cloud](run-in-cloud.md), with what the run may cost; a run begins when a
person presses Start there. An agent that builds the item itself takes it with `start_next_work_item`: it is assigned and In progress, so
two agents that ask at the same moment get two different items.

### Hand stories to an agent

On a spec's [plan](#epic-story-and-task), a person who may change work items checks the stories that should be built now;
the next one nobody has begun is checked already. The card beside them asks who builds them:

- **An agent in the cloud.** Each story is one run with one pull request that does all of its tasks
  ([run-in-cloud.md](run-in-cloud.md#stories)). You choose after how many US dollars a story stops and asks you, and the card
  says what all of them cost at most. When you have no workspace with the repository, one is made: its page shows what
  the repository brings along, and once you trusted it you are back on the plan and the work begins. What you asked for
  is kept in the browser tab meanwhile, so the address alone starts nothing.
- **An agent on my computer.** The tasks are assigned to you, and the desktop app opens on the first one.
- **My own coding agent.** Copies the request with the keys of the tasks, for an agent that is
  [connected](connect-coding-agents.md).
- **A colleague.** Assigns the tasks, which tells the person and sets it in a linked ticket. Somebody who has tasks of the spec
  already is proposed.

Tasks that belong to somebody else are taken over only after you said so on the card.

**When your tracker sets the status.** Where a task has a ticket and [the tracker sets its status](jira.md#who-decides),
neither an agent's work nor a merged pull request moves the task here: it is done when its ticket is. The card says for how
many of the chosen tasks that is so, because a story that waits for them starts only then. Where the tracker sets who has a
task, a take-over leaves it with its person, and the card says that too.

A story whose tasks wait for tasks of another story starts by itself when those are done, which is when a person merged
their pull request. Until then the plan says what it waits for. A story that an agent works on, or that is built and waits for
its review, cannot be chosen.

**A task without a requirement belongs to no story**, so no story's agent builds it and the card does not hand it over. Its
own page does: **Run in cloud** there, or give it to a person. A set-up step that everything else waits for is often such a
task. When a story waits for one that nobody has begun and no agent has, the card and the plan say so and lead to the
task's page, because that story would otherwise never start.

## Notifications

- **Assigned to you**, when someone else assigns you an item (also by email).
- **No longer yours**, when someone else takes over an item that was assigned to you, gives it to somebody else, or takes it
  off you. The notice says who has it now.
- **Blocked**, to the assignee and the person who made the item, when an agent or another person sets Blocked, with the
  reason. You are not told about your own change, but you are told when an agent working for you sets Blocked.
- **Change taken back**, to the assignee and the person who made the item, when a merged pull request took its change out of the
  code again ("Revert …"). The notice names the pull request, and says whether the item is open again or still says Done
  ([pull-requests.md](pull-requests.md#when-a-change-is-taken-back)).

- **A requirement of your work changed**, when somebody else approves requirements that say something else than when the work on your item
  [began](#when-a-requirement-changes). Once for the same words, and one for all your items of the spec.

Changes that come from `tasks.md`, and unassignments made when a person leaves the project, notify nobody. Several
changes within 5 minutes give one notification. Several items changed at once, with the bar at the foot of the window, give each
person one: "SHOP-4 · Keep the basket and 13 more". It opens the list.

An email about an item given to you waits ten minutes, so that those of somebody who goes through a list come as one.

## Limits

20,000 items a project, 50 dependencies and 50 links an item (of them at most 20 web addresses), 50 Context links an item, 500 labels a project and 20 an item, 20 statuses a project; titles of 1 to 300
characters and description sections of at most 16 KB; 120 changes a minute per person on each route (each change route counts on its own), which an agent, MCP client or
API token acting for that person shares ([limits.md](../cloud/limits.md)). Removing a person from the project unassigns their open items there; a person
who leaves the organisation stays shown as "Former member" until someone changes the assignee, or **Pass on** gives all
their open items to somebody ([handover.md](handover.md)).

A label that no item, test case or feedback theme has any more does not count for long: once a project has 500, a new one takes
the place of the unused ones.
