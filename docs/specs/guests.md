# Guests

A customer has to read and approve the requirements of the work they pay for. A guest (SGN-2) is somebody outside your
organisation who gets chosen documents, one spec, or [questions to answer](question-sets.md), and nothing else: no list of projects, no list of people, no search
over the rest. Their approval shows their name, their mail domain and that they are a guest. A guest costs no seat.

This page is for people who use the app, for project Owners and Admins, for the organisation's owners and admins, for
guests, and for developers. Why guests are built the way they are is in
[ADR 0025](../adr/0025-guests.md).

## What a guest may do

| | Viewer | Commenter | Approver |
| --- | --- | --- | --- |
| Read the document, also while others write in it; its pictures | yes | yes | yes |
| Read its comments, with the names of who wrote them | yes | yes | yes |
| Comment, answer, correct and delete their own, close a thread they began | | yes | yes |
| Approve the phase of the document, take the approval back, send it back where the phase has steps | | | yes |
| Decide a [change request](change-requests.md#who-decides) they were asked to decide | | | yes |

A guest who was asked something (SCP-6) reads and answers their own questions and sees the introduction to them, not one
word of the project's documents ([question-sets.md](question-sets.md#answering)).

A guest never changes the text, and never sees the project, the other documents of a spec they were given one document
of, who else is a guest, the versions, the activity, work items, tests, files, chats or anything of the organisation's
settings. Asking for something that is not theirs is answered as if it did not exist, whether it exists or not.

When the system of the project [was switched off](close-old-system.md#close-it), every guest is a Viewer.

Two things to know before you invite somebody:

- **They read every comment on the document**, also the older ones. Discuss what they should not read elsewhere.
- **They see suggested changes** in the text of the document until those are decided.

## Inviting

A project's Owners and Admins invite. **Invite a guest** is in the **Share** dialog of a document and in the project's
settings under **Guests**. The dialog says in one sentence what the person will see and until when, before you send it. The
**Share** dialog lists the guests of that document, the project's settings all guests of the project.

- Choose **the whole spec**, with the documents it gets later, or **documents** (up to 20 at once). Knowledge notes and
  skills cannot be given to a guest.
- For a **feature**, choose whether **everything under it** goes with it: the features below it and the specs that change one of
  them, also later ones ([a part of a project](areas.md#guests)). The role is then Viewer or Commenter.
- Choose the role and the last day: today at the earliest, a year from now at the latest, 90 days when you choose
  nothing. The access ends when that day is over (days are UTC days).
- A **message** is shown on the page behind the link, to the invited person only. It is not in the email.

The invited person gets an email with a link. It works for 7 days, once, and only for somebody signed in with the invited
address, which has to be verified. The email names you, your organisation, the role and the last day; not the document,
because an address may be mistyped. **Send again** makes a new link; the old one stops working.

- Somebody who is your guest already gets the new document at once, with an email that says so. The same document again
  changes their role and their last day.
- A member of the organisation is no guest: share the document with them ([roles.md](roles.md)) instead.
- An invitation counts from the start: 50 guests on one document or spec, and the number your plan allows in the
  organisation ([usage and quotas](../cloud/usage-and-quotas.md)). One person can send 20 invitations an hour, an
  organisation 50 an hour and 100 a day; one address gets at most three emails with a link a day.

## Approving

A guest approves when three things are true: they were given the phase's document, or the spec, as an **Approver**; the
spec's rules let them; and it is their turn.

- **Without steps**, a guest Approver counts like any other person who may approve ([approvals.md](approvals.md)).
- **With steps**, name the guest in a step. A step for a role never takes a guest: a guest has no role in the project.
- **The Design phase** is approved together with the spec's API contracts, so a guest approves it only while they can read
  every one of them. Give them the spec, not the design alone.

An approval needs a name: a guest without one is asked for it first. The approval keeps the name and the mail domain it
was given with, and it reads "Mara Klein (guest, client.example)" wherever a member sees who approved, was asked or sent
back: in the approvals of a spec, in a release and its comparison, and in the text of a pull request. It stays, and it
counts, when the guest's access ends, when they become a member and when they delete their account. Taking somebody's
access away never takes back what they agreed to; to ask again, reopen the phase.

A guest cannot be asked for reasons for a contract's breaking changes; a member has to write them first.

## Ending an access

- **End access** in the list takes back one document or spec. **The page closes within a few seconds** if the guest has it
  open.
- The access ends by itself when its last day is over. A guest with nothing left is no guest any more.
- Whoever becomes a member of the organisation stops being a guest at that moment, whichever way they came in. Their
  comments and approvals are still theirs. A member sees what their roles give them: add them to the project if they need it.
- What they wrote stays, under their name.

## For the organisation's owners and admins

**Settings > Guests** lists every guest and open invitation of the organisation: the person, their mail domain, who invited
them, what they may see and until when, and when they were last here. You can end one, several, or a whole mail domain with
its open invitations. Guests who are gone are in the same list under **Ended**.

- **Guests are allowed**: turned off, every access is over within seconds, nobody can be invited, and the list stays. Turned on
  again, the accesses that are not over by date count again.
- **Mail domains**: with a list, only addresses of exactly these domains can be invited, and guests from others have no
  access while the list stands. `client.example` does not include `mail.client.example`.
- **Your own sign-in**: when the organisation makes its members sign in through its identity provider, guests are off until
  you allow them here. Guests sign in with an account of their own: your provider does not know them, and its rules (a second
  factor, a blocked device) do not reach them.

A personal space has no guests.

The [audit log](../cloud/audit-log.md) has every invitation, change and end, each approval, and once a day for each guest and
document that they read it.

## For guests

Open the link in the email and sign in with the address it was sent to, or make an account for it. That is four steps at
most: the link, your address, the code from a second email, and the legal documents the first time. You land on the
document: its text, its comments beside it, and what you can do with it at the top. It works on a phone too. If your
access ends while the document is open, the page says so within a few seconds. **Shared with you** lists all you were
given by that organisation; what waits for you is first. You get an email when somebody mentions you, asks for your
approval or gives you another document, and can turn each kind off. Being a guest costs nothing, and changes nothing
about an organisation of your own.

## Not there yet

- Showing a guest who approves the sentence for documents marked confidential waits for the labels of TRC-9 (#936).
- A guest for a whole project, a reminder before the end and a regular review are SGN-10 (#1084).
- The API, the MCP server and the desktop app do not take a guest; only a browser does.

## For developers

- Web: `apps/web/src/guest/` has the pages of a guest (`/guest-invite`, `/shared/<organisation>` and
  `/shared/<organisation>/<document>`), `apps/web/src/specs/guests/` the invitation and the lists for a project, and
  `apps/web/src/settings/pages/GuestsPage.tsx` the overview. Names with the guest mark go through
  `specs/approvals/name-words.ts`. `apps/web/e2e/specs/specs-guest-approval.e2e.ts` walks through all of it.
- Code: `apps/platform-api/src/specs/guests/`, `src/authz/guest.ts` and `decideGuest` in `src/authz/authorize.ts`; the
  tables, functions and policies are in migration `0211_guests.sql`; schemas and routes in
  `packages/platform-client/src/schemas/guests.ts`. The routes are listed in the
  [README of platform-api](../../apps/platform-api/README.md).
- **Letting guests into a route** takes `guests: true` in its `authz`, a check of the action on one of the guest's own
  documents, reads in `Db.withGuest`, and a line in `FOR_GUESTS` of `test/guest-routes.integration.ts` that says what a guest
  gets. Every other route refuses them, and that test proves it.
- **A new table** of an organisation shows a guest nothing. If a guest has to read it, add a `guest_read` policy that asks
  `guest_documents()`, and the table to the test of row-level security in `guests.integration.ts`.
- Kill switch: `specs.guests` ([runbook](../runbooks/kill-switches.md)).
