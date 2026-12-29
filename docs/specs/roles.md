# Spec project roles

Who may do what in a spec project of the Specs product (SPC-01). This page is the reference for support and for the
web app's help link (SPC-16); the code it is copied from is `SPECS_MATRIX` in
[`apps/platform-api/src/specs/authz.ts`](../../apps/platform-api/src/specs/authz.ts), and a unit test
(`apps/platform-api/src/specs/__tests__/authz.test.ts`) fails when the two differ.

## Roles

A project has five roles, highest first: **Owner**, **Admin**, **Editor**, **Commenter** and **Viewer**. The person
who creates a project is its first owner, and a project always has at least one owner: removing or demoting the last
one is refused (`last_owner`). An owner who has the organisation's view-only role does not count for this, because they
may only look at the project. Only an owner may make someone an owner or change an owner's role. When a project's only
owner may no more than look at it, or has left, an organisation owner or admin [passes it on](handover.md).

Whoever leaves the organisation, or is removed from it, loses their roles on its projects, and everything that was open to
them by name: documents shared with them, security findings on whose list they were, contracts kept to named people.
Somebody invited again later starts without them. A project whose only owner left keeps their name as its owner until
**Pass on** gives it a new one ([handover.md](handover.md)).

## What a person's role is

A person's role on a project is the higher of the role they were given on the project and what their organisation
role gives them:

- an organisation **owner** or **admin** acts as at least **Admin** on every project of the organisation;
- a project visible to the organisation (`visibility: organisation`) gives every organisation member at least
  **Viewer**;
- an organisation **viewer** (the view-only role) is at most **Viewer** on any project, whatever the project gives;
- a person who is not a member of the organisation has no role on any of its projects, even if they were added to one
  before they left.

A private project that a person has no role on does not exist for them: the API answers 404, not 403, so its id does
not leak. An archived project answers 404 to everyone (a tool of the MCP server also says to whoever had it open that it was archived). Agents, automations, MCP clients and API tokens act as the
person they act for (the person who asked the agent, the automation's run-as person, the person signed in to the MCP
client, the token's owner); their scopes can only take actions away.

Somebody can also have a role on **a part** of a private project only: chosen features with everything under them, as Editor,
Commenter or Viewer. They see nothing of the rest, and what they may do there is less than the matrix below says for the role:
[areas.md](areas.md).

Creating a project is an organisation action: organisation owners, admins and editors may; the view-only role may not.

### Two people of one name

When two members of a project have the same name, every list that you choose a person from says which one is which: by the role
and by the day they were added, "Anna Berg (Editor, since Mar 3, 2026)", with the time when that is one day too. The same words
stand where the two are named beside each other, as among those who approve or who have a document open. An address is not shown,
because only the organisation's owners and admins may see it. Two who have the same role and were added in one go are numbered,
"Anna Berg (Editor, since Mar 3, 2026, 9:12 AM) · 2": each list has the same number for the same person, but nothing says who that
is. Ask one of them to change the name in their account. The agent does not guess: when two have the name that you say, it asks
you for the address.

### When your role changes while a page is open

An open page follows by itself within a few seconds: buttons that you cannot use any more go, new ones come, and a note says
which role you have now. Nobody has to reload. The same happens when your role in the **organisation** changes what you may do in the
project, and when the project's system is [switched off](close-old-system.md#close-it) or opened again.

If you can do less than before and a field of the page still holds words that you have written, the page stays as it is. The note says that
nothing can be saved here any more: copy the words if you need them, then select **Update the page**. In a document the text
itself becomes read-only, and offers what was not saved for copying.

Pages that belong to no project, such as the list of projects or the organisation's settings, show your new role in the organisation after
a reload, or when you come back to the tab after five minutes.

## The matrix

| Action | Owner | Admin | Editor | Commenter | Viewer | What it allows |
|---|---|---|---|---|---|---|
| `project.view` | yes | yes | yes | yes | yes | See the project, its members, repositories, specs and activity |
| `document.read` | yes | yes | yes | yes | yes | Read a spec and its documents (JSON and Markdown) |
| `document.comment` | yes | yes | yes | yes |  | Comment on a document (SPC-05) |
| `document.suggest` | yes | yes | yes | yes |  | Suggest a change to a document (SPC-04) |
| `document.edit` | yes | yes | yes |  |  | Edit a document and rename a spec; refused to everyone on an approved document (SPC-07); rename and delete a project skill (SSK-1); rename a feature and change the features a spec changes (DOC-1); move a feature in the feature tree (DOC-2) |
| `suggestion.decide` | yes | yes | yes |  |  | Accept or reject a suggestion (SPC-04) |
| `comment.moderate` | yes | yes | yes |  |  | Resolve or delete other people's comments (SPC-05) |
| `spec.create` | yes | yes | yes |  |  | Create a spec, a project document, a skill (SSK-1: also an upload of skills) or a feature (DOC-1) |
| `version.name` | yes | yes | yes |  |  | Name a version (SPC-06) |
| `workItem.write` | yes | yes | yes |  |  | Create and change work items (SPC-10) |
| `repo.export` | yes | yes | yes |  |  | Export specs to a connected repository (SPC-13) |
| `spec.delete` | yes | yes |  |  |  | Delete a spec, and restore it within 30 days; delete a feature (DOC-1) |
| `version.restore` | yes | yes |  |  |  | Restore a document to an earlier version (SPC-06); take over the history it had before Nexgile, and remove it (JSY-5) |
| `workItem.delete` | yes | yes |  |  |  | Delete work items (SPC-10) |
| `repo.import` | yes | yes |  |  |  | Import specs from a connected repository (SPC-13) |
| `members.manage` | yes | yes |  |  |  | Add, change and remove members (only an owner gives or takes the owner role) |
| `repositories.manage` | yes | yes |  |  |  | Connect and disconnect repositories |
| `project.manage` | yes | yes |  |  |  | Rename the project, change its key (until a work item exists), description and visibility; read the ratings of the agent's comments per skill (EDT-8) |
| `project.delete` | yes |  |  |  |  | Archive the project (purged 30 days later) |
| `phase.approve` | yes | yes |  |  |  | Approve a phase; the spec's approval policy can change who may (SPC-07) |
| `phase.reopen` | yes | yes |  |  |  | Reopen an approved phase; the same policy (SPC-07) |

Actions marked with an issue number belong to routes that issue adds; SPC-01 adds the roles and the check. Releases have
their own actions: every role reads them, Owners and Admins plan and freeze, only an Owner deletes
([releases](releases.md#who-may-do-what)).

**Members** in the project's settings lists everybody who has a role on the project. From eight people on, the list has a search
over their names, roles and, for Owners and Admins of the organisation, email addresses.

Archiving a project (`project.delete`) is a project owner's right, and also every organisation owner's and admin's
(SPJ-2), although their project role is Admin. Whoever may archive a project may restore it within 30 days, from
**Archived** on the Specs home, which lists only the archived projects the person may restore.

## Sharing one document

A project's Owners and Admins (`members.manage`) can share one document with a member of the organisation whose
project role does not cover it (EDT-7): **Share** in the bar over the document, or
`PUT /api/v1/orgs/:orgId/documents/:documentId/shares/:userId` with `{ "role": "commenter" }` or `"viewer"`. The
person gets a notification and an email (`specs.document.shared`) that say who shared what, what they can do there and
how to get there. They find it under **Shared with me** on the Specs home too, and open it at
`/o/<org>/specs/shared/<documentId>`. Somebody with a role on the project can be chosen as well, to show them a page: they
get the same message, which leads to the page itself.
For somebody who should write there, the dialog leads to the members of the project; whoever may invite people to the
organisation gets from there straight to the invitation.

- A share gives **Commenter** or **Viewer** on that document only: its text and Markdown, its live editing
  (read-only), its comments, suggestions (Commenter), versions and images. It counts with the person's project role,
  if any: the higher of the two on that document. Somebody who is a Viewer of the organisation can only view, also with a share
  as Commenter: the dialog lists them as **Viewer**.
- It never gives anything on the project: the project, its members, its other documents, its activity and events,
  and the reads across documents (links and backlinks, checks, knowledge links) answer 404 as before. Accepting or
  rejecting a suggestion, resolving others' comments and editing take a project role.
- An organisation **viewer** counts as **Viewer** whatever the share says, as on a project. Whoever is made one while a
  document is open there can only read it within two seconds, and write again when they are more than a viewer again. Only members of the
  organisation can be given a share (422 `not_org_member`), and someone who leaves the organisation loses it.
- A change made from an old page changes nothing: with `was`, the role that the page showed (null for none), the answer is 409
  `version_conflict` with `details.role`, how it is now, when somebody else changed or took back the share meanwhile. `PUT
  …/projects/:projectId/members/:userId` takes `was` too. Without it the role is set as before.
- A document is shared with at most 100 people (422 `limit_reached`, `shares_per_document`).
- Shared people are not project members: they cannot be mentioned in a comment (422 `mention_not_member`) and get no
  notifications of the project but the one that it was shared with them. They cannot attach files to a comment, which take the project's storage.
- Taking a share back (`DELETE …/shares/:userId`, or **Remove** in the dialog) closes the person's open document within
  a few seconds (the live connection closes with 4403). A deleted spec hides its shared documents until it is
  restored, and an archived project hides them until it is restored, which brings the project back as it was; the
  shares end when the spec or the project is deleted for good, 30 days later. Sharing, a role change and taking a
  share back are in the project's activity and the audit log (`specs.document.shared`,
  `specs.document.share_changed`, `specs.document.unshared`).

## Security findings

A security finding (IMP-10, [security-findings.md](security-findings.md)) is not given by a role: only the people on its
own list see it, and only while they have a role on the project. Commenters and above on the list change it and its
people, Editors and above make a work item from it, a Viewer reads it. Only an Owner of the project or of the
organisation names the project's security contacts.

## Quality targets

The organisation's questions about quality targets (SCP-5, [quality-targets.md](quality-targets.md#your-own)): every
member of the organisation reads them; Owners and Admins add, change, hide and delete them. Choosing targets in a
document needs the right to edit it.

## Topics

Which topics a project's documents answer and which are missing (SCP-12,
[missing-topics.md](missing-topics.md#who-may-do-what)): every role of the project reads the list; Editors and above let the
agent check, say that a topic does not matter and why, and add an open point about one. The topics an organisation adds to
the product's are read by every member; Owners and Admins add, change and delete them.

## Variants

For which countries, customers or editions a project's one text is written (SCP-10,
[variants.md](variants.md#who-may-do-what)): every role of the whole project reads the list and a document's text for one of
them; Editors and above change the list. Guests and people with a part of the project do not see it, because it may name
customers.

## Question sets

What people of each role are asked, and what they said (SCP-6, [question-sets.md](question-sets.md#who-may-do-what)):
Editors and above write, send and close the questions, read the answers and decide what follows. Asking somebody outside
the organisation is inviting a guest, so it needs a project Admin. Whoever is asked needs no role on the project, and gets
none by it.

## Scope

What each requirement is worth and takes, and what fits before the date (SCP-11, [scope.md](scope.md#who-may-do-what)): every role
of the project reads the board; Editors and above sort, estimate, write the days there are and take a cut; Admins and
Owners change its settings.

## Goals

Which requirement serves which goal, and what becomes of it when the goal changes (SCP-14, [goals.md](goals.md#who-may-do-what)):
every role of the project reads it; Editors and above link, keep and drop requirements, and cancel the open work of dropped
ones. The agent only proposes links.

## Test sets of features that use AI

The cases an AI is tested with, and what its runs came to (DSI-7, [ai-features.md](ai-features.md#who-may-do-what)): every role of the
project reads and downloads them; Editors and above import test sets and runs, rename a test set and remove a run; Admins and Owners
delete a test set. Guests and people with a role on a part of the project see none.

## Comparing systems

The same capability in several projects (RPO-16, [compare-systems.md](compare-systems.md#who-may-do-what)): who may read all of the
projects reads a comparison of them and downloads it; Editors and above in one of them look for the same features, answer the
pairs and have the agent compare.

What the forks of a product do differently (RPO-15, [product-forks.md](product-forks.md#who-may-do-what)): every role of the project
reads it; Editors and above compare and have the agent read; Admins and Owners say which repositories are forks.

## Demands

Lists of demands of a tender, a contract or a regulation (SCP-1, [demands.md](demands.md#who-may-do-what)): every role of the
project reads and exports them, Editors and above make them, read their source, accept, decline, answer and link the
requirements that answer a demand, and Admins and Owners delete them. The text of the source needs the right to open its file.

A list can be for [named people](demands.md#lists-for-named-people) (SCP-2): then only they read it and its files, also when
somebody else is an Admin or Owner of the project or the organisation. Who manages the project sees that the list is there and
can change its people.

Controls of a regulation (SCP-7, [controls.md](controls.md#who-may-do-what)): Editors and above add proofs and use a list of the
organisation, Admins and Owners stop using it. The organisation's own lists are read by every member of the organisation and changed by
its Owners and Admins only.

## Change requests

Requests to change a frozen version (SCP-3, [change-requests.md](change-requests.md#who-may-do-what)): every role of the project
reads and exports them, Editors and above write, send, take back and copy them, and Admins and Owners choose who decides. By
default an Admin or Owner decides; with an approval template the people of its steps do, or one guest who was asked.

## Standards

The company's standards for designs (DSI-2, [standards.md](standards.md)): every member of the organisation reads the
rules, and its Owners and Admins change them. In a project, whoever sees it reads its rules and exceptions, Commenters
and above start a check, Editors and above ask for an exception, Admins and Owners say what kinds of project it is. An
exception is approved by the **owner of the rule** only: no project role gives that, not even the project's Owner.

## Tests

The Tests module (TST-1, [tests.md](tests.md)) has four actions of its own, given by the same project role (an
organisation owner or admin acts as at least Admin; no role is 404):

| Tests action | Owner | Admin | Editor | Commenter | Viewer | What it allows |
|---|---|---|---|---|---|---|
| Read (`tests.read`) | yes | yes | yes | yes | yes | See test cases, runs and bugs, their history and discussion, and the test counts on the requirements page |
| Comment (`tests.comment`) | yes | yes | yes | yes |  | Comment on a test case or a bug |
| Write (`tests.write`) | yes | yes | yes |  |  | Create and change test cases; make test runs, add cases, start them, and record results on executions of their own or of nobody; file, change and promote bugs (making a work item from a bug also takes the right to create work items) |
| Manage (`tests.manage`) | yes | yes |  |  |  | Delete test cases, runs and bugs; end anyone's run, give executions to testers and record on anyone's execution (a run's owner may do these on their own run) |

API tokens and OAuth clients: `specs:read` keeps Read, `specs:write` Write and Comment; Manage needs a person signed in
to the web app.
