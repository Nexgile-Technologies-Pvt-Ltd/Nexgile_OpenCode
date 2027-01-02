# Guests

A customer has to read and approve the requirements of the work they pay for. A guest (SGN-2) is somebody outside your
organisation who gets chosen documents, one spec, or [questions to answer](question-sets.md), and nothing else: no list of
projects, no list of people, no search over the rest. Their approval shows their name, their mail domain and that they are a
guest. A guest costs no seat.

Somebody from outside who works with you for a while gets [a role on one project](#a-role-on-a-whole-project) instead (SGN-10):
they use its pages like a member with that role, and see nothing else of your organisation. Every access ends by itself.

This page is for people who use the app, for project Owners and Admins, for the organisation's owners and admins, for
guests, and for developers. Why guests are built the way they are is in
[ADR 0025](../adr/0025-guests.md) and [ADR 0028](../adr/0028-guests-of-a-project.md).

## What a guest may do

| | Viewer | Commenter | Approver |
| --- | --- | --- | --- |
| Read the document, also while others write in it; its pictures | yes | yes | yes |
| Read its comments, with the names of who wrote them, except those [for members only](comments.md#only-for-members) | yes | yes | yes |
| Comment, answer, correct and delete their own, close a thread they began | | yes | yes |
| Approve the phase of the document, take the approval back, send it back where the phase has steps | | | yes |
| Decide a [change request](change-requests.md#who-decides) they were asked to decide | | | yes |

A guest who was asked something (SCP-6) reads and answers their own questions and sees the introduction to them, not one
word of the project's documents ([question-sets.md](question-sets.md#answering)). That access ends with the last day of the
questions, so nobody is asked to extend or to confirm it.

Such a guest never changes the text, and never sees the project, the other documents of a spec they were given one document
of, who else is a guest, the versions, the activity, work items, tests, files, chats or anything of the organisation's
settings. Asking for something that is not theirs is answered as if it did not exist, whether it exists or not.
Whoever has the document open is shown above it; there another guest is only **Guest**, without a name.

When the system of the project [was switched off](close-old-system.md#close-it), every guest is a Viewer and reads since when: on
each page of the project, on a document that they were given, and in their list, where such documents stand apart. An open page knows it
within a minute, or as soon as they press something. What they approved stays. A change request they were asked to decide, questions they
were asked and a document they were asked to approve can still be read, and wait for them again once the system is opened.

**An Approver needs something to approve**: a spec, or documents with its requirements, design or tasks among them. Nobody
approves a page of the product, a feature or an API contract by itself, so the dialog offers Viewer and Commenter there and says why,
and the API refuses it (400 at `body.role`). Whoever got such an access before reads that they can read it and comment on it.

Two things to know before you invite somebody:

- **They read the comments on the document**, except those [for members only](comments.md#only-for-members). What was written before you
  invite them stays with the members, unless you clear **Keep the comments written until now for members** in the dialog. From then on
  everybody who writes a comment on the document reads that guests see it, and can keep it from them. What the agent or a tool comments
  is for members only until somebody shows it to the guests.
- **They see suggested changes** in the text of the document until those are decided.

They also see, in the panel **Depth**, which cases each requirement of the document deals with and which are open
([How complete a page is](features.md#on-the-page)). Why a case is not needed, who said so and what was asked about it stays with the members
(`guest_requirement_cases()`, migration `0611_guest_requirement_cases.sql`).

### Words of the company map

Guests do not see that a word stands in [the company map](terms.md#words-of-the-company-map). **Project settings > Guests > Guests may read what a word of the company map means** changes that for the project. A guest then
gets the meaning at the word, in the documents that they may read, and nothing else: no source, no formula, no value, no name of a colleague and no way to the map. A word is left out when it rests on a source that not every
colleague may ask, and when its sentence names a source. The switch is there for whoever manages the project, while the map is on, and each change stands in the activity and in the audit log.
A guest with single documents gets them with each document (`guest.documents.get`, `mapWords`): the words that stand in this one, and none that the project defines itself in its own list of terms.

## Inviting

A project's Owners and Admins invite. **Invite a guest** is in the **Share** dialog of a document and in the project's
settings under **Guests**. The dialog says in one sentence what the person will see and until when, before you send it. The
**Share** dialog lists the guests of that document, the project's settings all guests of the project.

- Choose **the whole spec**, with the documents it gets later, or **documents** (up to 20 at once). Knowledge notes and
  skills cannot be given to a guest.
- For a **feature**, choose whether **everything under it** goes with it: the features below it and the specs that change one of
  them, also later ones ([a part of a project](areas.md#guests)). In the project's settings this is **A part of the project**, for one
  or more features at once. The role is then Viewer or Commenter.
- **Keep the comments written until now for members** is ticked. It leaves alone what a guest could read before, and a comment that a
  guest wrote in: nobody loses what they have read. The dialog says how many comments were kept.
- Choose the role and the last day: today at the earliest, a year from now at the latest, 90 days when you choose
  nothing. The access ends when that day is over (days are UTC days).
- A **message** is shown on the page behind the link, to the invited person only. It is not in the email.

If a document rests on files that not everybody of the organisation may read, or that have a confidentiality label, Nexgile asks you before
it sends the invitation: **Invite anyway** or **Cancel** ([Text that rests on restricted sources](restricted-sources.md)).

The invited person gets an email with a link. It works for 7 days, once, and only for somebody signed in with the invited
address, which has to be verified. The email names you, your organisation, the role and the last day; not the document,
because an address may be mistyped. **Resend** makes a new link; the old one stops working.

- Somebody who is your guest already gets the new document at once, with an email that says so. The same document again
  changes their role and their last day.
- A member of the organisation is no guest: share the document with them ([roles.md](roles.md)) instead.
- An invitation counts from the start: 50 guests on one document or spec, and the number your plan allows in the
  organisation ([usage and quotas](../cloud/usage-and-quotas.md)). An organisation sends 50 invitations an hour
  and 100 a day, or more when its plan gives it more seats; one address gets at most three emails with a link a day.

## A role on a whole project

For a freelancer, a partner or a customer's product owner. In **Invite a guest**, choose **A role in this project**, then the role
and the last day, which has to be named here.

| | Viewer | Commenter | Editor |
| --- | --- | --- | --- |
| Read the project: documents, specs, work items, tests, files, activity; search in it | yes | yes | yes |
| Comment and answer; suggest changes | | yes | yes |
| Write specs, features and documents, live with others; decide suggestions; work on work items; settle open points; write, import and run test cases, and file bugs | | | yes |
| Their own API tokens (**Account** → **API tokens**: reading and writing Specs, reading Knowledge) and connected tools, for this project | yes | yes | yes |

- They open the project under its usual address, with a line above it that says whose guest they are and until when. **Shared
  with you** lists their projects. Their search, in the box above the project and on its own page, finds what they can open in those
  projects: requirements and other pages, files of Knowledge, work items, tests and bugs, comments, drawings and differences. Messages of
  Feedback, releases, change requests, sets of questions, automations and requests to other projects are for members: a guest finds
  neither them nor their names.
- **They see nothing of the organisation**: no other project, no list of its members, no settings, connections, workspaces or
  repositories. In the project itself they see the names of the people who work in it: who is on its list, who did something there and
  who was given something, such as a work item or a test. They do not see its settings, its guests,
  its automations and its connected trackers and repositories. **Recent activity** tells them what happened in the places that
  they have, and what they did themselves; that somebody invited another guest or connected a repository is not said. They do
  not approve: give them the spec as an Approver beside it, and they do both.
- They have the pages Requirements, Work, Tests, Features, Product, Design, Knowledge and Open points, and Agent where the
  organisation allows it. The files and pages of Knowledge are there to be read: adding and changing them is for members. A
  skill opens from the search and from the project's home. What is read from the code and the database (coverage, components, uploads, configuration tables), the phases of the roadmap, test runs by the agent, what the agent
  drafts, all documents as one file and deleting are for members; each document is there as a file on its own page. A design document that
  an Editor makes gets the project's first repository and its folder, as a member's does; they are not told which one that is. Beside a requirement that rests on code, and in a [difference between code and a
  document](drift-checks.md), they see that there is a place in the code, not which. The bug of such a difference holds the code only while
  the project has no guest: look through the open bugs before you invite the first one.
- On **Open points** and **Oddities** it is the same: what is odd, why, who relies on it and what was decided, and that there is a place in
  the code. A guest who adds an oddity describes it; a member adds the place. While the project has a guest, the bug and the
  work item for the test that such a decision makes lead to the point and name no file.
- What a person wrote is read as it was written: the name of a file, or a link into the code, that somebody typed into a document, a design,
  a comment or a work item is there for the guest too. Only the code behind it stays closed.
- They read the [API contracts](api-contracts.md) of a spec, and an Editor writes in them. Adding, renaming, replacing and deleting one, its
  file in a repository, **Changes** and **Callers** are for members.
- They can be [asked questions](question-sets.md), like every guest, and answer them on the page **Shared with you** leads to.
  The questions of a project and what others answered are for its members.
- A project has at most 50 guests and open invitations with a role on it.
- **The agent** is off for them. An organisation can allow it under **Settings > Guests**; its answers count on the
  organisation's account and budget, and each guest gets a number of answers a month of their own (100, from 1 to 10,000). The
  agent of a guest reads what the guest reads, and no code. It is told that a guest asks: it sends them to no page that they do
  not have, and says that the code is for members. It answers with the organisation's default model: a guest is not
  told which AI connections there are nor what an answer cost, and chooses none.

## Approving

A guest approves when three things are true: they were given the phase's document, or the spec, as an **Approver**; the
spec's rules let them; and it is their turn.

- **A document nobody has written yet**, which still holds its template, is not approved by a guest: the page says that
  it is not ready. A member can [skip](approvals.md) it.
- **Without steps**, a guest Approver counts like any other person who may approve ([approvals.md](approvals.md)).
- **With steps**, name the guest in a step. A step for a role never takes a guest: a guest has no role in the project.
- **Open comments** can stand in the way of an approval, if the spec's rules say so. Those for members only count too. The page then says
  that the authors still have comments of their own, and not what they are about.
- **The Design phase** is approved together with the spec's API contracts, so a guest approves it only while they can read
  every one of them. Give them the spec, not the design alone.

What a guest approves is the text that was there when they opened the dialog, also when they look something up in another window and come
back. When somebody changed it since, the dialog says so, and nothing is approved until the guest presses again.

An approval needs a name, as a comment does: a guest without one is asked for it first. The approval keeps the name and
the mail domain it was given with, and it reads "Mara Klein (guest, client.example)" wherever a member sees who approved, was asked or sent
back: in the approvals of a spec, in a release and its comparison, and in the text of a pull request. It stays, and it
counts, when the guest's access ends, when they become a member and when they delete their account. Taking somebody's
access away never takes back what they agreed to; to ask again, reopen the phase.

Where the spec asks for [signatures](signatures.md), a guest signs like everybody else: they choose a meaning, sign in again and sign.

A guest cannot be asked for reasons for a contract's breaking changes; a member has to write them first.

## Ending an access

- **End access** in the list takes back one document or spec. **The page closes within a few seconds** if the guest has it
  open.
- The access ends by itself when its last day is over. A guest with nothing left is no guest any more.
- **You are asked before it ends.** Whoever gave the access gets a notice 14 days and 1 day before its last day: extend it, or let
  it end. No answer means that it ends. When that person may not manage the project's people any more, its Owners and Admins
  are asked. **Extend** beside the access gives it 90 days from today; the day can also be typed, up to a year from now. The
  audit log says who extended what, and until when it was before.
- An access to a document or spec that was **deleted** opens nothing. It stays in the list, which says so, and counts again
  when a spec is [restored](getting-started.md#rename-delete-and-restore-a-spec-or-a-document) before the last day. End it if it is not needed any more.
- With the last day of a **role on a project** over, everything they came in with stops within a minute: open pages and live
  documents, their API tokens for your organisation, and connected tools find nothing any more. What they looked after (work items,
  specs, open points) is listed on the project's home page for somebody to take over, as when a
  [member leaves](handover.md).
- Whoever becomes a member of the organisation stops being a guest at that moment, whichever way they came in. Their
  comments and approvals are still theirs. A member sees what their roles give them: add them to the project if they need it.
- What they wrote stays, under their name.

### Confirming the guests of a project

Every three months the Owners and Admins of a project are asked whether its guests still need their access: a notice, and a line
above the list in **Guests**, with a button for each and one for all. They have 14 days. What nobody confirmed is then
**paused**: it opens nothing and its page closes, but it is not deleted. **Give it back** brings back the same role, the same last
day and the same API tokens with one click. An access that ends within those 14 days is not asked about.

## For the organisation's owners and admins

**Settings > Guests** lists every guest and open invitation of the organisation: the person, their mail domain, who invited
them, what they may see and until when, and when they were last here. You can end one, several, or a whole mail domain with
its open invitations. Guests who are gone are in the same list under **Past**.

- **Guests are allowed**: turned off, every access is over within seconds, nobody can be invited, and the list stays. Turned on
  again, the accesses that are not over by date count again.
- **Mail domains**: with a list, only addresses of exactly these domains can be invited, and guests from others have no
  access while the list stands. `client.example` does not include `mail.client.example`.
- **Your own sign-in**: when the organisation makes its members sign in through its identity provider, guests are off until
  you allow them here. Guests sign in with an account of their own: your provider does not know them, and its rules (a second
  factor, a blocked device) do not reach them.

- **Ask whether guests still need their access**: every 1, 2, 3, 6 or 12 months, or never.
- **Guests may use the agent**, and how many answers each gets a month: see
  [a role on a whole project](#a-role-on-a-whole-project).

When two people change these rules at the same time, the second one's **Save** changes nothing: the page shows both changes
together and asks to save again.

A personal space has no guests.

### The last day of a member

Somebody who works for you for a while as a member can have a last day too. Under **Settings > Members**, choose **Last day** beside
the person: today at the earliest, a year from now at the latest. Whoever may change their role may set it; an owner has none.
Whoever set it is asked 14 days and 1 day before. With the day over they leave as if somebody had removed them: their tokens stop,
their pages close, and what they looked after is listed.

The [audit log](../cloud/audit-log.md) has every invitation, change and end, each approval, and once a day for each guest and
document that they read it.

## For guests

Open the link in the email and sign in with the address it was sent to, or make an account for it. That is four steps at
most: the link, your address, the code from a second email, and the legal documents the first time. You land on the
document: its text, its comments beside it, and what you can do with it at the top. It works on a phone too. If your
access ends while the document is open, the page says so within a few seconds. **Shared with you** lists all you were
given by that organisation; what waits for you is first. The rest stands in the order of the project: a feature, the specs that change
it with their documents, the features under it. **Not finished yet** marks a document in which something of the text that it began with is
left to fill in. From a dozen documents on you can find one by its name. A document leads you to the feature above it, to the other
documents of the same spec and to what is under a feature, as far as they are yours; so does a link in the text. A link to anything
that you were not given is plain text, and so is every link into the organisation's pages in a comment.

If somebody gave you a [file of evidence](connections.md#save-it-as-evidence) about their work, **Check a file…** at the end of
**Shared with you** says whether it is still as it was made. It has to be of a project in which something is shared with you now.
The file stays in your browser.

The link of the email works once: opened again it says so, and
leads you to **Shared with you**. You get an email when somebody mentions you, asks for your
approval or gives you another document, and can turn each kind off. Being a guest costs nothing, and changes nothing
about an organisation of your own.

## Not there yet

- Showing a guest who approves the sentence for documents marked confidential waits for the labels of TRC-9 (#936).
- The API and the MCP server take a guest only for a project they have a role on; the desktop app takes none.

## For developers

- Web: `apps/web/src/guest/` has the pages of a guest (`/guest-invite`, `/shared/<organisation>` and
  `/shared/<organisation>/<document>`), `apps/web/src/specs/guests/` the invitation and the lists for a project, and
  `apps/web/src/settings/pages/GuestsPage.tsx` the overview. Names with the guest mark go through
  `specs/approvals/name-words.ts`. `apps/web/e2e/specs/specs-guest-approval.e2e.ts` walks through all of it, and
  `specs-auditor-guest.e2e.ts` through a part of a project.
- `guests/places.ts` says where a guest's documents stand and which links of a text lead to one of them (`underId`, `written`, `around`,
  `links`). It is asked for documents that are theirs, and mentions no other: not that a feature has a parent that they do not have.
- Code: `apps/platform-api/src/specs/guests/`, `src/authz/guest.ts` and `decideGuest` in `src/authz/authorize.ts`; the
  tables, functions and policies are in migration `0211_guests.sql`; schemas and routes in
  `packages/platform-client/src/schemas/guests.ts`. The routes are listed in the
  [README of platform-api](../../apps/platform-api/README.md).
- **Letting guests into a route** takes `guests: true` in its `authz`, a check of the action on one of the guest's own
  documents, reads in `Db.withGuest`, and a line in `FOR_GUESTS` of `test/guest-routes.integration.ts` that says what a guest
  gets. Every other route refuses them, and that test proves it.
- **A new table** of an organisation shows a guest nothing. If a guest has to read it, add a `guest_read` policy that asks
  `guest_documents()`, and the table to the test of row-level security in `guests.integration.ts`.
- **A role on a project** (SGN-10) is a row of `org_guest_grants` without a spec, a document and somebody's questions
  (`question_person_id`, SCP-6). A route is open to such a guest when
  it is in `GUEST_PROJECT_ROUTES` (`src/authz/guest-project-routes.ts`), a tool when it is in `AREA_TOOLS`. The database closes
  the rest: `area_limit` the other projects, `guest_limit` the tables of the organisation (the migrations `guest_projects`, `guest_project_indexes` and `guest_project_policies`). **A new
  table** without a project needs `guest_limit`, or a reason in `specs/guests/__tests__/guest-tables.integration.ts`.
- What ends by itself is one job a minute, `guests.expire` (`specs/guests/expiry.ts`, `review.ts`, `modules/orgs/ending.ts`).
- Kill switch: `specs.project_guests` for the roles on a project and the last day of members; `specs.guests` ([runbook](../runbooks/kill-switches.md)).
