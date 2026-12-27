# 0025. A guest is a row of its own, not a role of the organisation

- Status: Accepted
- Date: 2026-12-23
- Decision: D25
- Decided by: the owner in #850 (a guest is not a paid seat, their number is a limit of each plan); dev200 for the form it takes, in SGN-2.1
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/1069

## Context

A customer has to read and approve the requirements of the work they pay for. Until now that took a member's account, which shows the organisation's other projects and costs a seat, so the approval came as an email (gap G19).

**What exists.** Every route of an organisation declares the action it takes, and `authorize()` (`apps/platform-api/src/authz/authorize.ts`) asks for the caller's row in `memberships` before anything else. Every table of an organisation has the row-level security policy `org_isolation`, which compares its `org_id` with `app.org_id`, set for each transaction. There are more than 700 routes and 200 tables, and more every day, written by many people who do not think of guests.

So the question is where a mistake ends. A new route or table that nobody thought about must refuse a guest.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. A fifth role, `guest`, in `memberships` | Little: a value in a check, a column in the policy table | Sign-in, removal and lists work at once | Every rule that says "a member" lets a guest in: `org.read`, organisation-wide project visibility, lists of people, seats, exports. Each of today's routes has to be read, and each new one can forget it |
| B. A row in `org_guests` and routes that opt in | An own path in `authorize()`, own pages, own lists | A route or table that says nothing refuses | Two kinds of people to think of where names are shown |
| C. A link with a secret, without an account | Little | No sign-in | Whoever has the link approves; no name to put under a signature |
| D. An organisation of their own for each customer, with documents copied there | Copies that drift apart | Full separation | The approval is on a copy |

## Recommendation

B. It is the only one where forgetting is safe.

## Decision

A guest is a person with an account and a row in `org_guests` (2026-12-23).

- **Two locks, both closed by default.** A route lets guests in only when its handler says `authz.guests: true`; every other one answers them 404, as it does anybody outside. A guest's reads run in a transaction of their own, `Db.withGuest`, which sets `app.guest_org_id` and `app.guest_user_id` and never `app.org_id`: `org_isolation` then shows no row of any table, and eleven `guest_read` policies open, for reading, the rows of the guest's own documents.
- **One rule in the database** says who is a guest now and what they see: `guest_stays_of` and `guest_documents_of` in `0211_guests.sql`. The authorizer, the policies, the live connection, notifications and approvals all ask it. A person's end date, the organisation's switch, its list of mail domains and its enforced sign-in therefore count everywhere at the same moment.
- **What a guest writes** (a comment, an approval) goes through the functions members' requests use, in the organisation's transaction, after the check of the guest.
- **What is given is a document or a spec**, never a project: `org_guest_grants`, each with a role (Viewer, Commenter, Approver) and a last day.
- **An approval keeps the name and the mail domain** it was signed with (`spec_phase_approvals.signed_name`, `guest_domain`), also after the account is deleted: it is the record of what somebody outside agreed to.
- **Members can talk among themselves** (added on 2026-12-28). A comment thread is for everybody who reads the document, or for members only (`spec_comment_threads.members_only`, `0417_members_only_comments.sql`). Restrictive policies named `members_only` leave such a thread out for every guest, whichever way they came in, with its comments, files, search passages and activity; the search, which reads past the policies, asks the same function, `no_guest()`. A person's comment is open by default and says who reads it. A program's is not, because nobody has looked at it who knows that a customer reads along. The alternative, a second kind of comment beside the first, would have been two lists of everything that counts, links to or exports comments.
- **Whoever becomes a member stops being a guest** through a trigger on `memberships`, whichever way they came in.
- **Guests do not count as members.** The plan has a limit of its own, `guests.max`.

## Consequences

- `apps/platform-api/test/guest-routes.integration.ts` calls every route of the API as a guest who was given every document. A new route is called too, through its isolation fixture. One without a fixture fails the test, and so does one that answers a guest anything but 404 and is not named there with what a guest gets.
- A page that shows people has to expect somebody who is not a member. Names of guests come through the policy `org_guests_read` on `users`.
- Guests get their own pages (`/shared/<organisation>`): the pages of members ask routes that refuse them.
- An API token, the MCP server and the desktop app do not take a guest: only a signed-in browser does.
- SGN-10 (#1084), guests with a role on a whole project, extends `org_guest_grants` and the two functions.

## Issues this unblocks

SGN-7 (#1081) and SGN-10 (#1084).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

The switch `specs.guests` turns guests off without a deployment. Making guests members later would be one insert for each stay; the other way round, finding every place that let a member in, is the work this decision avoids.
