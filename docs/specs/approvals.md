# Approvals

How a spec's phases are approved, who may approve them, and what happens when an approved phase changes, for support
and for the web app's help link. The service and its API are the "Approvals" section of
[`apps/platform-api/README.md`](../../apps/platform-api/README.md#approvals) (SPC-07).

## Phases

A Requirements-First spec goes through Requirements, Design and Tasks; a Design-First spec through Design,
Requirements and Tasks; a Bugfix spec through Bugfix, Design and Tasks. One phase at a time is current: the first one
that is not approved yet. A Quick spec has no phases to approve and its documents never lock. The screens speak
of the documents only ("Every document of this spec is approved"), because a project has phases too: those of its plan,
such as "First version" and "Later".

The header of a spec has its steps: one for each phase, **Requirements** (or **Bugfix**), **Design** and **Tasks**, and
**Build** at the end. A step opens its document, and **Build** the spec's [stories and tasks](work-items.md#epic-story-and-task).
The steps, which these pages call the workflow bar, say where each phase stands: Waiting, Waiting for approval ("1 of 2
approvals" when it needs more than one), In review (with the people asked), or Approved by the people who approved it and
the date. Their buttons are what you may do now; Owners and Admins of the project also see **Approval settings**. On a
phone only the open step says this. The section **Approvals** beside the document shows the policy and the history.

A document that still holds its template says "Not written yet" and has no **Request review**: have the agent draft it,
or write it. To pass a phase you do not need, press **Skip** there: it approves the document as it is, after a dialog
that says nobody has written it. A document with suggestions says how many there are to review; once
the last one is decided, the review bar above the document offers to approve it. When every phase is approved, **Build**
says how many of the spec's work items are done and opens them.

- **Approve** records your approval of the current phase's document as you see it. The dialog shows the revision you
  approve (read again as it opens, so text you just typed is part of it), how many approvals the phase has and needs,
  its pending suggestions and open comments, with the first three comments by their words (a press on one closes the dialog and opens
  it beside the text), how many of its sources changed since somebody looked at them
  ([sources.md](sources.md#sources-to-check)), and the [open points](open-points.md) that concern the spec. It also says
  how many requirements rest on a draft, on a replaced file or on one that looks like either
  ([knowledge.md](knowledge.md#draft-valid-or-replaced)), and, in a project that asks for a source for every requirement, how many
  have none ([sources.md](sources.md#requirements-without-a-source)); neither blocks. While the agent still writes or analyzes the
  document, the dialog says so and for whom: what it suggests comes after your approval. When the phase has the approvals
  it needs, it is approved: its document becomes read-only for everyone (Editors can still suggest a change), and the
  next phase becomes current. Everyone who has the document open sees it turn read-only within 2 seconds.
- The approval holds the exact text you looked at: if someone changed the document since, the approval is refused
  ("The document changed since you looked at it") and the page shows the newer text to approve. What counts is
  the text that was there when the dialog opened, however long it stays open. Your note stays, and the next press approves
  the newer text. What you typed or decided yourself is no reason to refuse, also when you approve in the same second: the
  approval then holds your newest text. Only an approval with a [signature](signatures.md) asks you to look again there too.
- When a phase needs several approvals and has no [steps](#steps), an approval goes on counting when the text changes
  afterwards. The page then says so: "Approved an earlier text, which still counts: Kim Example". Where every approval
  has to be for the same text, set up steps or ask for [signatures](signatures.md).
- For the design of a spec with [API contracts](api-contracts.md), the dialog also lists the breaking changes of each
  contract against its last approved version ("2 breaking changes"). The contracts are approved and become read-only with
  the design, each at the version you saw. It also says whom the changes touch and what the plan for them is
  ([api-callers.md](api-callers.md)).
- By default, pending suggestions block an approval (decide them first); open comments do not, unless the spec's
  policy says so.
- An open point that concerns the spec, one of its documents or a place in one blocks an approval too, of every phase.
  The dialog names up to 20 of them, the next due date first, and links to all. A link opens in a new tab: once the
  point is decided or dismissed there, the dialog shows it within seconds and **Approve** goes on, without a reload and
  with your note still in it. Points that an agent proposed and nobody accepted, and points of other specs, block
  nothing.
- **Assumptions** ([open-points.md](open-points.md#assumptions)) that concern the spec are counted and named in the
  dialog in the same way. They block nothing, because a team may go on with an assumption, unless the spec's policy
  says so.
- A dialog that stayed open while the step went on without it (you approved in another tab or on your phone, or a colleague was faster) says
  **Nothing left to do here**, instead of a button that would be refused. It holds for approving, sending back, reopening and asking for a
  review, and a reason that you typed there stands below to copy.
- Once a phase is approved and nothing is written in the next one, the page says so at the top, with a button that goes there (**Next: Tasks**,
  **Go to Tasks**), for everybody who may write it.
- **Withdraw** takes back your approval while the phase still waits for more.
- Where the policy asks for **signatures**, you choose in the dialog what yours means and sign in again; then you see what will be
  printed, and sign ([signatures.md](signatures.md)). The history and every file of the document show it.
- **Reopen** an approved phase (with a reason) to change it again. Reopening a phase also reopens every later phase
  that was approved; their approvals are withdrawn and their documents become editable. The people who had approved
  are told. For the requirements the dialog names the work items that are being built, with who builds them; when the new text is approved,
  **Approve** names those that were begun with other words, and whoever builds them is told ([work-items.md](work-items.md#when-a-requirement-changes)).
- Accepting a suggestion on an approved document reopens its phase first, if you may reopen it. The section **Suggestions**
  asks before it does, naming the file. Rejecting one leaves the approved text as it is, so every approval stays; it
  too is for people who may reopen the phase.
- A project can ask for more once a version is frozen: a phase of it is then reopened only for an accepted
  [change request](change-requests.md#reopening-after-a-frozen-version) or an open urgent fix. The history names it.

**People without Nexgile** can read each approved version in Confluence or SharePoint, when an Admin of the project sets it up:
[Publish approved specs](publishing.md).

## Who may approve

Each spec has an approval policy, which its project's Owners and Admins can change:

| Setting | Default | What it does |
|---|---|---|
| Roles who may approve | Owner, Admin | Every person with one of these project roles may approve (Editor can be added). |
| People who may approve | none | These people may approve too, if they are at least Editors on the project. |
| Approvals needed | 1 | How many approvals a phase needs (1 to 5, and not more than the people who may approve). |
| Open comments block | off | A phase with open comment threads cannot be approved. |
| Pending suggestions block | on | A phase with pending suggestions cannot be approved. |
| Open points block | on for new specs, off for older ones | No phase of a spec can be approved, nor finished, while an [open point](open-points.md) concerns it. Specs from before this setting (December 2026) keep it off until somebody turns it on. An approval template from before it starts its specs with it on. |
| Assumptions block | off | No phase of a spec can be approved, nor finished, while an open [assumption](open-points.md#assumptions) concerns it. |
| Impact must be looked at before the Design approval | off | The design cannot be approved while the spec has no [impact report](impact.md), or while an entry of it that the approver may open is marked by nobody. The refusal says how many are left. An old report warns and does not block. It stops nobody while the Impact tab is switched off. |
| Changed sources block | off | A phase cannot be approved while a file or lines of code that its document quotes changed, or such a file was withdrawn, and nobody looked at it since ([sources.md](sources.md#sources-to-check)); for the design, those of its API contracts count too. |
| A reason for each breaking change | off | Only on a spec with [API contracts](api-contracts.md) and in templates: whoever approves the design writes a reason for each breaking change against the last approved version. The reasons are in the history. |
| Approvals are signed | off | Every approval has a [signature](signatures.md): a meaning from the list of the policy, given by a person who signed in again right before. No approval without one counts, and no program can approve. |
| Breaking changes of an API need a plan before the Design approval | off | Only on a spec with [API contracts](api-contracts.md) and in templates: the design cannot be approved while a contract breaks a client that works today and has no [plan](api-callers.md#a-change-that-breaks-somebody) for it, or a breaking change came after the plan, or the change could not be worked out. The refusal names the contracts. It stops nobody while the view of the callers is switched off. |
| The last document needs a rehearsal in which every check held | off | Only on a spec that [moves data](data-migration.md): its last phase cannot be approved without a rehearsal, or while a check did not hold in the latest one. |

- An approver who leaves the project or the organisation, loses the role, or is taken out of the policy loses their
  open approvals (shown as "Approver removed"); approvals of phases that are already approved stay. Their place in the
  steps and in open reviews can be given to somebody else in one step ([handover.md](handover.md)).
- Lowering the number of approvals needed approves nothing by itself: an approver chooses **Finish approval**. When
  the text changed after the last approval, nobody approved it as it is now, so **Finish approval** is not offered: an approver
  approves the newest text, also one who approved the earlier one.
- The spec agent and automations never approve, and neither does a program with an API token or an MCP client: a person
  approves, signed in to the web app.

**Somebody who is away** can have a deputy from one day to another, who then approves for them; the approval says "Dana for
Kim" and counts once ([deputies.md](deputies.md)).

**In a personal space** nobody else is there, so its owner approves with one press. The settings show what must be settled
first, and no roles, people or steps, as long as the policy asks for that one approval; asking for a review, sending a
document back and **Share** are not offered.

**While you are the only person who may approve**, in a project of an organisation, **Request review** says that nobody else is there
to ask, with the way to the project's members. As long as the policy asks for one approval, yours is enough.

## Steps

A policy can have steps: groups that each give their own approvals, one after the other or side by side. For example
Legal first, then Security with two approvals, then Business. Without steps the policy is the one list and one number
of the table above, and nothing here applies.

**Approval settings**, then **Approve in steps**, sets them up. **Add a step** puts one at the end; **Earlier** and
**Later** change the order, and "At the same time as the step above" lets two steps run side by side. **Set up** at the
top chooses all documents or one document with approvers of its own. All of it works with the keyboard alone. A step that too
few people could complete says so there, and the settings cannot be saved until it is changed.

The workflow bar shows where each step stands, for example "Legal ✓, Security: 1 of 2, Business: waiting". Someone
whose step comes later reads "Your turn comes after Legal." and has no **Approve** button yet.

- A policy has 1 to 10 steps. Each has a name, its people or roles, how many approvals it needs (1 to 5) and an order
  number. Steps with the same number are open side by side; the next ones open when all of them are done. A phase is
  approved when every step has its approvals.
- A phase can have a rule of its own, for example Security for the design only.
- Only the people of an open step can approve. Someone whose step comes later is refused in a sentence, such as "Legal
  has to approve requirements.md first.".
- One person counts in one step of a phase, so two people of Legal cannot also be the approvals of Security. An Owner
  or Admin can allow it for a spec ("One person may approve in several steps").
- **Send back** is for the people of an open step. The reason becomes a comment on the document; the phase stays open,
  and the spec's owner, the people who approved and those who asked for review are told. The workflow bar, and the page
  of a guest who approves, say who sent it back and when, until somebody asks for a review again or approves.
- **When the text changes** while steps are open, approvals of the earlier text do not count any more: each approver is
  told once, sees what changed since their approval, and approves again. The first of those steps opens again. The
  policy can say instead that approvals go on counting, or that sending back withdraws them at once.
- **Who is told.** Asking for review tells the people of the first step. The people of a later step are told when it
  opens, and so is somebody whom a change of the policy adds to a step that is open once approvals were given. With
  **Remind the people of an open step** set, they are told again after each so many days while it stays their turn; not while a phase that was
  sent back waits for its author.
- **Changing the policy** of an open phase keeps the approvals that fit a step of the new policy and names those that do
  not; those are withdrawn.
- A policy whose steps cannot get their approvals from the people they name cannot be saved. When someone leaves later,
  Owners and Admins see which step nobody can fulfil. A guest whose access is over or paused stays in the settings by name, says that
  they may not approve at the moment, and can be taken out there.

## Templates

An organisation can keep approval settings under a name, such as "With Legal", and a project can choose the one its new
specs start with. Both are in a project's **Settings**, under **Approvals**.

- The template for new specs is chosen by the project's Owners and Admins. **Standard**, one approval by an Owner or
  Admin of the project, is built in and is what applies without a choice.
- The organisation's Owners and Admins make, change and delete templates (up to 50, each name used once). Every
  project of the organisation can choose them; everyone who may open the project's settings can read them.
- A new spec gets a copy. **Changing or deleting a template never changes a spec that exists**, and a project whose
  template was deleted starts its new specs with Standard again. A copy of a project has the choice too when its
  settings are copied.
- A spec that exists can take a template over: **Approval settings**, then **Start from a template**, fills in the
  fields, and nothing changes until they are saved.
- A template can name anyone in the organisation who may edit specs. In a project, a named person can approve only if
  they are at least an Editor there. A spec whose copied steps too few people of the project can complete is made all
  the same, and its Owners and Admins see in the workflow bar which step nobody can complete.
- A template never asks for a [rehearsal](data-migration.md): that belongs to the data one spec moves, so it is asked
  for in that spec's Approval settings.

## Asking for review

Editors and above can ask people who may approve to review the current phase. They get a notification (and an email,
by their settings). A phase can be asked about once every 10 minutes; the request closes when the phase is approved or
reopened. Whoever owns code that the spec's documents or its features link to comes first in the list, with the name that the
`CODEOWNERS` file has for them ([code-owners.md](code-owners.md)); nobody is ticked for you.

Whoever was asked finds the request in the list [Waits for you](getting-started.md#waits-for-you) on the project's home. **Review** opens the document with its **Approvals** panel, where **Approve** is. A
deputy finds it in theirs too, with the name of the person they [stand in for](deputies.md). The line goes when they approve,
when somebody else completes the approval, or when the phase is opened again.

A design whose review is requested is checked against the company's standards at once, when the organisation does that
([standards.md](standards.md)). The Approve dialog says how many rules it breaks and for how many the agent could not
tell; approving never waits for the check.

For requirements with [quality targets](quality-targets.md#proof) the dialog says how many there are, which have no proof
yet, and what the document calls not relevant, with each reason. It keeps nobody from approving.

For requirements it also names the [topics nobody spoke of](missing-topics.md) in the project's documents, once somebody
checked for them, with the day of that check. That keeps nobody from approving either.

The dialog names the headings of the document that **were never on your screen** since you opened the page, such as "31 of 40 headings have not been on your screen", and a press on one goes there. Whoever
comes from a notice and presses Approve has often seen only the beginning of a long text. A heading counts once it stood on the screen for half a second. It keeps nobody from approving: you may have read the
text on paper, or yesterday. Only this tab knows it. It is not stored and not sent, and nobody else is told. Somebody who approved an earlier text sees what changed since instead.

## History

Every approval, withdrawal, reopen and send back is kept with who did it and when: approvals are never deleted. The name
stays when that person leaves the organisation, here, in releases and in change requests; nothing else of the person does. Once the account
is deleted, "Someone" stands in its place. A signed approval keeps the name that was printed, also after the account is gone
([signatures.md](signatures.md#how-long-they-are-kept)). The spec's
activity and the organisation's audit log record them with ids only; the reasons people give for a reopen are shown
in the spec's approval history only.
