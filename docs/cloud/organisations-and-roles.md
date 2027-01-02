# Organisations, members and roles

Everything in the cloud product belongs to one organisation: repositories, workspaces, secrets, specs and work items.
A person may be a member of several organisations, with one role in each, and may also have a personal space: an
organisation of their own with nobody else in it ([Personal spaces](#personal-spaces), ADR 0014). This page covers the roles and what they
allow, how `authorize()` decides, the organisation, member and invitation endpoints, and the steps for code that adds
an action, a resource grant or a route (PLT-04, issue #468).

Code: `apps/platform-api/src/authz/` (actions, policy, `authorize()`), `apps/platform-api/src/modules/orgs/`
(handlers, store, hooks, jobs), `packages/platform-client/src/schemas/{roles,orgs,members,invitations}.ts` (routes and
schemas), migration `packages/db/migrations/0005_orgs.sql`.

## Roles and the permission matrix

These are the built-in roles. Roles that an organisation puts together itself, from a list of rights, are in [roles.md](roles.md).

| Action | owner | admin | editor | viewer |
|---|---|---|---|---|
| `org.read`, `member.list`, `repo.list`, `workspace.list` | ✓ | ✓ | ✓ | ✓ |
| `member.leave` (remove yourself) | ✓ | ✓ | ✓ | ✓ |
| `specs.search` (search Specs; only the projects the person can view are searched, SPC-14) | ✓ | ✓ | ✓ | ✓ |
| `org.update` (name, slug, egress settings) | ✓ | ✓ | | |
| `org.delete`, `org.restore` (a deleted organisation, before its `hardDeleteAfter`; OPS-07), `org.transfer` | ✓ | | | |
| `member.invite`, `member.remove`, `member.role.update` | ✓ | ✓ (not to or from owner) | | |
| `guest.manage` (see every guest, end their access, set the rules for them; SGN-2, [../specs/guests.md](../specs/guests.md)) | ✓ | ✓ | | |
| `git.installation.manage`, `secret.org.manage`, `usage.read`, `api_token.service.manage` | ✓ | ✓ | | |
| `role.manage` (make, change, give and take the organisation's own roles; CTL-3, [roles.md](roles.md)) | ✓ | ✓ | | |
| `rules.manage` (make, change and delete sets of rules, and say where each one holds; CTL-6, [rule-sets.md](rule-sets.md)) | ✓ | ✓ | | |
| `audit.read` (read and export the audit log, [audit-log.md](audit-log.md)) | ✓ | ✓ | auditor | auditor |
| `knowledge.connect` (connect the organisation's document systems, and check, pause and remove a connection; SRC-2) | ✓ | ✓ | | |
| `org.export` (download the organisation's data; OPS-07) | ✓ | ✓ | | |
| `automations.pause` (Pause all automations of the organisation, and Resume; SAG-04) | ✓ | ✓ | | |
| `skills.read`, `skills.install` (read the Skills Library, install a skill for yourself or, with access to it, in a cloud workspace; SAG-03, [skills-library.md](../specs/skills-library.md)) | ✓ | ✓ | ✓ | ✓ |
| `skills.publish` (publish a skill or a new version to the Skills Library; SAG-03) | ✓ | ✓ | ✓ | |
| `skills.review` (approve, reject and deprecate library skills, For everyone, the library settings; weakening review also needs an owner and a recent sign-in; SAG-03) | ✓ | ✓ | | |
| `billing.manage` | ✓ | | | |
| `org.sso.manage` (verified domains, identity providers, enforcement and the settings page `/o/<slug>/settings/sso`, [single-sign-on.md](single-sign-on.md); connecting the company's directory, [directory.md](directory.md)) | ✓ | | | |
| `test_data.real` (allow the data of real people in tests, and bring it into a project; OLD-8, [../specs/test-data.md](../specs/test-data.md#real-data)) | ✓ | | | |
| `review.approvals.unlock` (open the lock "Agents never approve", with a sign-in within 5 minutes; owners and admins close it; PRQ-9, [approval-rules.md](approval-rules.md)) | ✓ | | | |
| `security.attack.agree` (agree what an attack test may reach, with a fresh sign-in; owners and admins prove the addresses and start it; SCN-6, [attack-tests.md](attack-tests.md)) | ✓ | | | |
| `directory.sync` (the people and groups of the company's directory; only its own service token, never a person, [directory.md](directory.md)) | ✓ | ✓ | | |
| `studio.project.view` (see Studio, its projects, results, runs and releases; STU-1, [ADR 0033](../adr/0033-studio-runtime-and-adk.md)) | ✓ | ✓ | ✓ | ✓ |
| `studio.project.create`, `studio.package.edit` (make a Studio project, write business agents and their tests, run the tests and a trial; STU-1) | ✓ | ✓ | ✓ | |
| `studio.entry.approve` (approve an entry of the ontology for use in agents; STU-1) | ✓ | ✓ | approver | approver |
| `studio.release.approve` (approve a release, never one of a version the person edited; STU-1) | ✓ | ✓ | approver | approver |
| `studio.runtime.manage` (work in the area Runtime, enter service accounts, place an agent; STU-1) | ✓ | ✓ | | |
| `studio.hosted.order` (order a Runtime for real work that Nexgile runs, change its size and its key, take it along and end it, with a sign-in of the last 15 minutes; RDY-6, [hosted-runtime.md](../agents/hosted-runtime.md)) | ✓ | | | |
| `studio.git.manage` (connect a Studio project with a repository, disconnect it; STU-11, [Studio and Git](../agents/git.md)) | ✓ | ✓ | | |
| `studio.project.share` (say who sees a Studio project that the person manages; ORG-1, [members of a project](../agents/project-members.md)) | ✓ | ✓ | ✓ | |
| `studio.project.lock` (lock a Studio project, a folder or a file that the person manages, and unlock it; ORG-4, [locks](../agents/project-locks.md)) | ✓ | ✓ | ✓ | approver |
| `studio.unit.manage` (make, rename, move and close a unit that the person manages, say who has a place in it; ORG-3, [units](../agents/units.md)) | ✓ | ✓ | ✓ | |
| `studio.people.manage` ([groups](groups.md), who sees new Studio projects, access to a project that is shut to them; ORG-1) | ✓ | ✓ | | |
| `studio.store.approve` (approve what is put in the app store, take it out again; #1775, [App store](../agents/app-store.md)) | ✓ | ✓ | approver | approver |
| `studio.skill.approve` (approve a version of a skill for all projects, never of one that they wrote something in; LIB-2, [Skills](../agents/skills.md)) | ✓ | ✓ | approver | approver |
| `company_map.read` (read what counts in the company map, of the sources that the person may ask; CMP-1, [company-map.md](company-map.md)) | ✓ | ✓ | ✓ | ✓ |
| `company_map.write` (write drafts, take over what a program found, set areas; CMP-1) | ✓ | ✓ | ✓ | |
| `company_map.approve` (approve an entry that somebody else wrote, reject, stop and take one out; only a signed-in person; CMP-1) | ✓ | ✓ | | |
| `workspace.create` | ✓ | ✓ | ✓ | |
| `workspace.manage` (stop or delete any workspace of the organisation) | ✓ | ✓ | | |
| `workspace.repository.allow` (let a person use a repository of a workspace that they may not read at its Git host; CTL-5, [repository-rights.md](repository-rights.md)) | ✓ | | | |
| `machine.read`, `machine.manage` (see, pair, pause and remove the [machines of the organisation](own-machines.md); MCH-9) | ✓ | ✓ | | |
| `environment.read` (which environments there are, how old their builds are; MCH-3, [environments](environments.md)) | ✓ | ✓ | ✓ | ✓ |
| `environment.manage` (add, change, build and delete an environment, read what a build printed; MCH-3) | ✓ | ✓ | | |
| `workspace.connect`, `workspace.secret.manage` | resource grant only (PLT-07) | | | |
| `workspace.tasks.read`, `workspace.tasks.run`, `workspace.tasks.manage` (what starts the scheduled tasks of a workspace from outside: who sees the workspace reads it; its owner and editors start a task again from a message; its owner makes and changes the address; AUT-1, [start a task from outside](start-a-task.md)) | resource grant only | | | |
| `automations.read`, `automations.manage` (a project's automations: every project role reads them, Editor and above manage them; SAG-04) | resource grant only | | | |

"approver": only when an administrator made the member a [Studio approver](#studio-approvers). "auditor": only when an
administrator made them an [auditor](#auditors).

Who gets the two workspace grants, and why, is in [workspaces-and-runners.md](workspaces-and-runners.md#who-may-connect-and-why).

The server's copy is `POLICY` in `apps/platform-api/src/authz/policy.ts`; `src/authz/policy.test.ts` checks every
cell. Clients cannot import the server, so `ROLE_ACTIONS` in `packages/platform-client/src/schemas/roles.ts` holds the
✓ cells for them (the web app hides what a role cannot use); `src/authz/__tests__/role-actions.test.ts` fails when the
two differ. Only `authorize()` decides; the client table only hides buttons.

### Extra rights

Some people need one right of an administrator and should have none of the others. So an owner or admin can give a member of
any role an extra right: on the page **Members**, **Extra rights** below the member's role. The route is
`PATCH /api/v1/orgs/:orgId/members/:userId`, with `studioApprover` or `auditor`.

- Everybody sees in the list of members who has one. Whoever has it by the role, an owner or admin, is not offered it.
- A change holds from the next request on and is in the audit log (`member.studio_approver_changed`, `member.auditor_changed`).
  The right stays when the role changes, and goes with the membership.
- A personal API token of the person has it too, when its scopes cover it. An app connected to their account never gets one,
  because no scope of an app covers these actions.

`memberAllows()` in `apps/platform-api/src/authz/policy.ts` decides it for `authorize()` and for Studio, and
`memberAllows()` of the client hides the pages and buttons.

#### Studio approvers

Whoever answers for a decision is often nobody who should invite people, read the audit log or connect Git: a head of
finance, a quality manager, a risk officer. The right **Approve in Studio** (column `memberships.studio_approver`) is offered while
Studio is on for the organisation.

- With it, an editor or a viewer has the three actions of `STUDIO_APPROVER_ACTIONS`: they decide about entries of the
  business map and test cases, approve or refuse a release, and approve apps for the store. They read the locked test
  cases, can own a map entry or a set of cases, are told of a release that waits, and find it on their page Home.
- It gives nothing else. A release is still signed by an owner or admin, and whoever edited a version still cannot
  approve its release. What the person approved stays approved when the right is taken back.

#### Auditors

An auditor, a data protection officer or somebody of the security team reads what happened and should change nothing. The right
**Read the audit log** (column `memberships.auditor`) gives the one action of `AUDITOR_ACTIONS`, `audit.read`:

- The page **Audit log** with every entry, its filters and its details, and the export.
- An API token of theirs with the scope `audit:read`, with which a monitoring system reads the log ([api-tokens.md](api-tokens.md)).
- It gives nothing else: a viewer who is an auditor still sees no email address in the list of members, and no other page of
  an administrator.

Rules that depend on the person acted on are checked by the handlers after `authorize()` allowed the action:

- an admin cannot change, remove or invite an owner, or make someone owner (403 `forbidden`, `details.reason:
  'owner_protected'`); only an owner makes someone an owner, by a change of role or by an ownership transfer (after which
  they are an admin themselves), and an invitation's role is `admin`, `editor` or
  `viewer` (`owner` is 400 `validation_failed`);
- a release in Studio needs a second person: whoever edited the version cannot approve its release, whatever their role
  (403 `forbidden`, `details.reason: 'edited_by_you'`; `requireSecondPerson` in `apps/platform-api/src/studio/rights.ts`).
  `GET /api/v1/orgs/:orgId/studio` says in `releaseApproval` whether anybody could: `possible`, `one_approver` (only
  one person here may approve) or `personal_space`;
- the last owner stays: demoting or removing them, or the last owner leaving, is 409 `conflict` with `details.reason:
  'last_owner'`. Every role change and removal first locks the organisation's owner rows
  (`select … where role = 'owner' for update`), so two owners demoting each other at the same moment end with one
  owner: the first answer is 200, the second waits for the lock and answers 409 `last_owner`. An owner who deleted their
  account does not count (they are a member until the account's data goes, `accountDeleted` in the members list), and
  nobody can make them one (409 `conflict`, `details.reason: 'account_deleted'`);
- whoever may remove a member also sees and passes on what that member looks after (SGN-9,
  [../specs/handover.md](../specs/handover.md)); what an owner looks after, only another owner passes on (403 `forbidden`,
  `owner_protected`);
- owners and admins set a deputy for a member who is away (SGN-8, [../specs/deputies.md](../specs/deputies.md)). The deputy
  gets no role by it: they approve where their own role lets them.
- nobody gives more than they have: whoever changes people, invites them or makes a token through an [own role](roles.md) gives only a built-in role whose rights they have
  themselves (403 `forbidden`, `details.reason: 'right_missing'`), and changes nobody who is an Owner or an Admin (`member_protected`).

## How `authorize()` decides

An organisation route (`scope: 'org'`, path `/api/v1/orgs/:orgId/…`) declares its action instead of a rule function:

```ts
'orgs.members.update': {
  authz: { action: 'member.role.update', orgFrom: 'params.orgId' },
  rateLimit: { key: 'user', limit: 60, windowSeconds: 60 },
  audit: { none: 'the module writes its own audit rows' },
  async handle(ctx, input) {
    const { tx, role } = orgScope(ctx)           // the request's transaction, and the caller's role
    …
  },
}
```

The binder (`src/http/bind-routes.ts`) opens `Db.withOrg(orgId, { userId })`, runs `decide()` in it, and on allow runs
the handler (and its `Idempotency-Key` step) in the same transaction, which commits once. There is no other
permission path: startup refuses an organisation route with a rule function or `{ public }`, an action that is not in
`authz/actions.ts`, and `{ action, orgFrom }` on a route that is not an organisation route.

`decide()` (`src/authz/authorize.ts`), in order:

1. the caller must be a member of the organisation, and the organisation must not be deleted, else `not_member`,
   answered **404** `not_found` so another organisation's existence is not revealed. The membership row is read in
   the request's transaction, never cached: a removed member gets 404 on their next request. One exception: somebody who
   was handed a step of the setup is let in on the routes of that step, member or not
   ([setup.md](setup.md#what-the-colleague-can-do));
2. the organisation must not be suspended by an operator (OPS-13, [abuse.md](../runbooks/abuse.md)), else `suspended`,
   answered **403** `org_suspended` to every member on every organisation route (read with the membership, so a
   suspension holds from the next request; the web app shows the suspension page, and `GET /api/v1/me` marks the
   membership `suspended: true`);
3. when the organisation enforces its identity provider (PLT-18), a member whose primary email is at one of its
   verified domains and whose session did not come from that provider, or who uses a personal API token, is refused
   with `sso_required`, answered **403** `sso_required` with `details.signInUrl`; an owner is let in instead (the
   break-glass, recorded once per session or token when the request is allowed). Service tokens are not affected,
   and `PLATFORM_SSO_ENFORCEMENT_OFF=1` skips the step ([single-sign-on.md](single-sign-on.md#enforcement));
4. in a [personal space](#personal-spaces), what a space of one person cannot have is refused to everyone, its owner
   included, else `personal_space`, answered **403** `forbidden` with `details.reason: 'personal_space'`;
5. an API token (PLT-14) must also carry the action in its scopes, else `scope` (403);
6. the role must allow the action, or a registered resource grant resolver must give it on `target.resource`, else
   `role` or `resource` (403). A resource the organisation does not have is 404 (`resource`).

Options of `authz`: `action` may be a function of the input (`orgs.members.remove` asks `member.leave` when the
caller removes themself and `member.remove` otherwise); `resource: (input) => ({ type, id, orgId })` names the
resource for a grant; `transaction: 'authz-only'` decides in a transaction of its own and runs the handler outside
it (needed by redirect, stream, SSE and HTML routes). Inside a handler, `authorize(ctx, action, target)` makes a
second check on the same transaction.

A handler that refuses for a rule about the target throws `AuthzRefusal(action, reason, code, { details, target })`;
the binder treats it like any denial. Every denial (404 or 403) rolls the transaction back, logs `authz_denied`
(action, reason, user id, org id, route id), writes the audit row `authz.denied` with outcome `denied` and
`details: { action, reason }`, and counts `authz_decisions_total{action,allowed="false"}`. A non-member's denial
is written without `org_id` (the organisation may not exist) and with `target_id` set to the organisation id; a
member's denial belongs to the organisation. On-call answers "why can't this person do X" from that person's
`authz.denied` rows. A call that the gateway refuses in an open workspace, because the person's roles lack the right
or they are only a viewer there, is such a row too, once for each right and connection. OPS-04 alerts when one person's `authz.denied` rows exceed 100 in 10 minutes (probing).

`authorize()` costs one indexed membership read: p95 under 0.5 ms locally on 1,000 organisations and 20,000
memberships (`apps/platform-api/test/authorize.integration.ts`, which prints it; the limit is 2 ms).

## Endpoints

| Route id | Method and path | Action | Notes |
|---|---|---|---|
| `orgs.create` | `POST /api/v1/orgs` `{ name, slug }` | signed in | 201; the caller is `owner`; `Idempotency-Key` supported |
| `orgs.list` | `GET /api/v1/orgs` | signed in | the caller's organisations with their role |
| `orgs.get` | `GET /api/v1/orgs/:orgId` | `org.read` | `{ org, myRole, memberCount }` |
| `orgs.update` | `PATCH /api/v1/orgs/:orgId` `{ name?, slug? }` | `org.update` | audited `org.updated` with the changed fields |
| `orgs.egress.get` / `orgs.egress.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/egress` `{ allowedHosts }` | `org.read` / `org.update` | audited `org.egress_changed` with the added and removed hosts. A `PUT` with `expectedHosts`, the list the change was made from, answers 409 `conflict` (`details.reason` `list_changed`, with the list as it is) when somebody changed it since |
| `orgs.agentHelpers.get` / `orgs.agentHelpers.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/agent-helpers` `{ atOnce }` | `org.read` / `org.update` | LIV-3: how many helpers an answer of the Specs agent may have at work at the same time, 0 (none) to 4 (3 in a new organisation; [ask-the-agent.md](../specs/ask-the-agent.md#helpers)); audited `org.agent_helpers_changed` `{ at_once }` when it changes |
| `orgs.specsWebSearch.get` / `orgs.specsWebSearch.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/specs-web-search` `{ enabled }` | `org.read` / `org.update` | AGT-8: whether the Specs agent's Ask the agent chats may search the web (on in a new organisation; [ADR 0017](../adr/0017-specs-agent-web-search.md)); audited `org.specs_web_search_changed` `{ enabled }` when it changes |
| `orgs.coworkSpecs.get` / `orgs.coworkSpecs.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/cowork-specs` `{ enabled }` | `org.read` / `org.update` | CWK-1: whether Cowork workspaces know the spec projects of their repositories by themselves (on in a new organisation; [cowork-specs-access.md](../security/cowork-specs-access.md)); audited `org.cowork_specs_changed` `{ enabled }` when it changes |
| `orgs.describePictures.get` / `orgs.describePictures.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/describe-pictures` `{ enabled }` | `org.read` / `org.update` | DRD-8: whether the Specs agent may look at the pictures inside knowledge files (off until an owner or admin turns it on, since they go to the organisation's AI provider); audited `org.describe_pictures_changed` `{ enabled }` when it changes |
| `orgs.refuseSecretFiles.get` / `orgs.refuseSecretFiles.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/refuse-secret-files` `{ enabled }` | `org.read` / `org.update` | DRD-9: whether a knowledge file with a line that looks like a secret is refused as a whole (off in a new organisation: the line is hidden and the rest is read, [knowledge.md](../specs/knowledge.md#lines-that-look-like-a-secret)); audited `org.refuse_secret_files_changed` `{ enabled }` when it changes |
| `orgs.acceptOneByOne.get` / `orgs.acceptOneByOne.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/accept-one-by-one` `{ enabled }` | `org.read` / `org.update` | BIG-3: whether the pages of a spec that the agent wrote are accepted one by one, and left out of **Accept all without a flag** (off in a new organisation, [ask-the-agent.md](../specs/ask-the-agent.md#take-over-what-the-agent-wrote)); audited `org.accept_one_by_one_changed` `{ enabled }` when it changes |
| `orgs.keepRecordings.get` / `orgs.keepRecordings.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/keep-recordings` `{ enabled }` | `org.read` / `org.update` | DRD-14: whether the recording of a meeting is kept beside its transcript (off in a new organisation: it is deleted once the transcript is there, [knowledge.md](../specs/knowledge.md#recorded-meetings)); audited `org.keep_recordings_changed` `{ enabled }` when it changes |
| `orgs.realTestData.get` / `orgs.realTestData.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/real-test-data` `{ enabled }` | `org.read` / `test_data.real` | OLD-8: whether owners may bring the data of real people into the tests of a project (off in a new organisation; what is there already stays until its last day, [test-data.md](../specs/test-data.md#real-data)); audited `org.real_test_data_changed` `{ enabled }` when it changes |
| `orgs.domainJoin.get` / `orgs.domainJoin.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/domain-join` `{ role, onlyHere }` | `org.sso.manage` | the role people get who join by the domain of their address (`editor` or `viewer`), or null: nobody joins so, which is the start; and whether people of the domains are [kept in the organisation](#keeping-the-people-of-a-domain-in-the-organisation) (`onlyHere`, left as it is when it is not sent). Needs `features.sso`; sign-in within 5 minutes to change it |
| `orgs.domainPeople.list` | `GET /api/v1/orgs/:orgId/domain-people` | `org.sso.manage` | the accounts with a confirmed address at the organisation's verified domains [that are not in it](#people-of-your-domains-who-are-not-here), the newest first: `{ email, name, since, organisations, personalSpace, open }`. Needs `features.sso` |
| `orgs.personalData.get` / `orgs.personalData.set` | `GET` / `PUT /api/v1/orgs/:orgId/settings/personal-data` `{ policy, expected? }` | `org.read` / `org.update` | DSI-6: what happens with each kind of personal data that is found (`ask`, `mask`, `refuse` or `allow`; `ask` for every kind in a new organisation), and `checking`, false while the kill switch `specs.personal_data` is off ([personal-data.md](../specs/personal-data.md)); audited `org.personal_data_policy_changed` with the kinds that changed. A `PUT` with `expected`, the policy the change was made from, answers 409 `conflict` (`details.reason` `settings_changed`, with the policy as it is in `details.current`) when somebody changed it since |
| `orgs.delete` | `DELETE /api/v1/orgs/:orgId` `{ confirmSlug }` | `org.delete` | 202 `{ deletedAt }`; sign-in within 5 minutes |
| `orgs.transfer` | `POST /api/v1/orgs/:orgId/transfer` `{ toUserId }` | `org.transfer` | sign-in within 5 minutes; the previous owner becomes `admin` |
| `orgs.members.list` | `GET /api/v1/orgs/:orgId/members?limit&cursor&q&role` | `member.list` | `email` only for owners and admins; to them and the member, `roleGroup` when a [group of the identity provider](single-sign-on.md#roles-from-groups) gave the role |
| `orgs.members.update` | `PATCH /api/v1/orgs/:orgId/members/:userId` `{ role }` | `member.role.update` | a role that a group gave is the organisation's own from then on, until the member's next sign-in through the provider |
| `orgs.members.remove` | `DELETE /api/v1/orgs/:orgId/members/:userId` | `member.remove`, or `member.leave` for yourself | |
| `orgs.people.list` | `GET /api/v1/orgs/:orgId/people?q&group&where&sort&down&columns&after` | `member.role.update` | owners and admins: members and open invitations as one list, with the last sign-in, the last active day and what each one uses ([the members and their use](../agents/members.md)); 50 a page; a column that the organisation hides answers 400 |
| `orgs.people.file` | `GET /api/v1/orgs/:orgId/people/file?…&separator` | `member.role.update` | the same list as CSV, at most 100,000 people; recorded as `member.exported` |
| `orgs.people.get` | `GET /api/v1/orgs/:orgId/people/:userId` | `member.role.update` | one member over the last six months; 404 where the organisation does not show what single people do |
| `orgs.people.change` | `POST /api/v1/orgs/:orgId/people/change` `{ does, people, role?, endsOn?, look }` | `member.role.update`; also `member.remove` to take out and `member.invite` to remind | up to 100 people at once: `role`, `end`, `take_out`, `remind`; `look: true` changes nothing and says what would happen; each one answers `done` or why not |
| `orgs.people.setShown` | `PUT /api/v1/orgs/:orgId/people/shown` `{ shown }` | `studio.runtime.manage`, signed in | whether the organisation shows what single people do; `false` also deletes the days |
| `orgs.invitations.create` | `POST /api/v1/orgs/:orgId/invitations` `{ email, role, start?, sendEmail? }` | `member.invite` | 201 `{ invitation, acceptUrl, emailed }`; `start` names [what they see first](#what-they-see-first); `sendEmail: false` sends nothing, for a link that you pass on yourself; `Idempotency-Key` refused |
| `orgs.invitations.starts` | `GET /api/v1/orgs/:orgId/invitations/starts` | `member.invite` | the specs and agents an invitation can name, the newest first: at most 60 specs and 40 agents; with `?documents=true` also 20 documents of projects, and with `?document=<id>` that one as `asked` |
| `orgs.invitations.list` | `GET /api/v1/orgs/:orgId/invitations` | `member.invite` | open invitations, expired ones marked `expired` |
| `orgs.invitations.revoke` | `DELETE /api/v1/orgs/:orgId/invitations/:invitationId` | `member.invite` | 204 |
| `orgs.invitations.resend` | `POST /api/v1/orgs/:orgId/invitations/:invitationId/resend` | `member.invite` | a new token and 7 more days; the old token stops working |
| `invitations.lookup` | `POST /api/v1/invitations/lookup` `{ token }` | the token | `{ orgName, inviterName, role, expiresAt, emailMatches }` |
| `invitations.sender` | `POST /api/v1/invitations/sender` `{ token }` | the token, without a session | `{ orgName, inviterName }`, for an invitation, a guest's one and a handed-over step of the setup; 404 for one that can no longer be used |
| `invitations.accept` | `POST /api/v1/invitations/accept` `{ token }` | the token and the verified email | 200 `{ orgId, role }` |
| `me.currentOrg.set` | `PUT /api/v1/me/current-org` `{ orgId }` | member | stored on the session; `GET /api/v1/me` returns it with `memberships` |
| `me.personalSpace.create` | `POST /api/v1/me/personal-space` | signed in | 200 `{ org }`: the person's personal space, made when they have none ([Personal spaces](#personal-spaces)) |
| `me.company.get` | `GET /api/v1/me/company` | signed in | 200 `{ domain, suggestedName, isHere, ask, mayStart, organisations }`: which organisations the person's confirmed address lets them join ([Joining by the domain of an address](#joining-by-the-domain-of-an-address)) |
| `me.company.join` | `POST /api/v1/me/company/join` `{ orgId }` | an open invitation of the address, or its confirmed domain | 200 `{ orgId, slug, role }` |

Lists take `limit` 1 to 100 (default 25 for invitations, 50 for members) and the opaque `nextCursor` of the previous
page; members are ordered by `joinedAt`, then `userId`. `q` (at most 200 characters) keeps the members whose name has that
text in it, without case or accents, or whose email has when the caller is an owner or admin; `role` keeps one role. At 10,000 members, a page of 100 answers in about 13 ms at
p95 locally (`authorize.integration.ts`; the limit is 100 ms).

### Organisations and slugs

A slug is PLT-13's `Slug` (3 to 40 of `a–z 0–9 -`, no dash at either end) and not one of the reserved words (`api`,
`admin`, `www`, `app`, `auth`, `static`, `docs`, `status`, `nexgile`). Every slug in use is a row of `org_slugs`,
whose primary key makes it unique whatever row-level security shows; a slug in use answers 409 `conflict` with
`details.reason: 'slug_taken'` and, when one of the next numbers is free, `details.suggestedSlug` (`acme-2`), which the
forms offer beside the field. A rename keeps the old slug for the organisation for 30 days (`released_at`): only that
organisation may take it back during that time; then anyone may.

As long as nobody took it, a link with the old slug leads on. `/me` names the earlier slugs of each organisation (`formerSlugs`, at
most 20, the last one first) to its members and `/me/guest-orgs` to its guests, and to nobody else: for anybody else an old slug
looks like one that never was. The web app opens the page under the slug of today and puts that into the address
(`apps/web/src/shell/slug-of-today.ts`). `GET /api/v1/auth/sso/<slug>` takes an earlier slug too. After a year the daily
`org_slugs.cleanup` job deletes it.

A person may create `PLATFORM_MAX_ORGS_PER_USER` organisations (default 10); the next one answers 402
`quota_exceeded` with `details: { limit: 'orgs_per_user', max }`. Creates of one person are serialised by an advisory
lock, so parallel requests cannot pass the limit.

**Deletion.** `DELETE /api/v1/orgs/:orgId` needs `{ confirmSlug }` equal to the organisation's slug (else 400
`confirm_mismatch`) and a sign-in within the last 5 minutes (else 401 `reauth_required`; the web app signs in again
with `prompt=login`). It sets `deleted_at`, revokes the open invitations, and in the same transaction enqueues the job
`org.on_deleted` (dedupe key `org.on_deleted:<orgId>:<time>`, up to 8 attempts with backoff; it stops when the
organisation was restored meanwhile). From then on every route of
the organisation answers 404. The job calls every hook registered with `registerOnOrgDeleted(name, hook)`
(`src/modules/orgs/hooks.ts`): PLT-07 asks every workspace to be deleted (runners at once, volumes after
WORKSPACE_VOLUME_RETENTION_DAYS), PLT-14 revokes tokens, PLT-08 closes gateway connections, PLT-18 deletes its email
domains ([single-sign-on.md](single-sign-on.md)), so another organisation can verify them. A hook that throws fails
the job, which runs again later, so **every hook must be idempotent**; a dead job raises OPS-04's dead-job alert.
Restore and hard deletion are OPS-07's.

**Members who leave or are removed.** `registerOnMemberRemoved(name, hook)` (`src/modules/orgs/hooks.ts`) is called
inside the transaction that deletes the membership, after `member.left` or `member.removed` is recorded, with
`{ orgId, userId, role, reason, actor, at, audit }`; what a hook writes commits or rolls back with the removal, and a
hook that throws fails it. PLT-07 removes the person's workspace access (`workspace.access_revoked`, reason
`left_organization`) and stops the workspaces they owned (`workspace.stopped`, reason `owner_left`) until an admin
transfers them. SPC-01 ends their roles on spec projects ([roles.md](../specs/roles.md#roles)). The removal holds the membership row until it commits; code that gives someone access or ownership
reads their membership `for share` first (PLT-07's `lockMembership`), so it waits for a removal in progress and then
sees that they are gone.

**Role changes.** `registerOnMemberRoleChanged(name, hook)` is called inside the transaction that changes a member's
organisation role, after `member.role_changed` is recorded, with `{ orgId, userId, from, to, at, audit }`; a hook that
throws fails the change. SPC-07 withdraws the open approvals of a person who may no longer approve (an organisation
admin demoted to a role below the spec's approval policy, [approvals](../specs/approvals.md)).

**Transfer.** `POST …/transfer { toUserId }`: the target must be a member of this organisation (anyone else, a member
of another organisation included, is 404). The target becomes `owner` and the caller `admin`.

**Egress settings.** `allowedHosts` holds the extra hosts the organisation's workspaces may reach through RUN-09's
egress gateway: exact lower-case host names or `*.` followed by one, at most 253 characters, no scheme, port, path or
IP address, at most 200 entries, duplicates removed. They are stored in `organizations.settings.egress.allowedHosts`;
PLT-07 passes them to a workspace when it starts.

### Personal spaces

A personal space is the place of one person (ADR 0014, `packages/db/migrations/0083_personal_spaces.sql`): an
organisation with `organizations.personal` set, whose creator is its owner and its only member. It holds workspaces,
repositories, secrets and specs as any organisation does, so every organisation route works in it and tenant isolation
is the same.

- **Getting one.** `POST /api/v1/me/personal-space` answers the person's personal space and makes it when they have
  none (`org.created` with `personal: true`). Two requests at once make one: they take the lock of `orgs.create`. It
  does not count towards `PLATFORM_MAX_ORGS_PER_USER`. `POST /api/v1/orgs` never makes one.
- **Its name and slug.** The stored name is `Personal` and the slug is `personal-` and 12 random characters of `a–z`
  and `2–7`. Nobody chooses either and neither changes: `PATCH /api/v1/orgs/:orgId` with another name or slug is 403
  `personal_space`. Clients show their own word for it, not the stored name.
- **In the answers.** `personal: true` on the organisation in `GET /api/v1/me` (`memberships`), `GET /api/v1/orgs`
  and `GET /api/v1/orgs/:orgId`; a team's organisation has no such field.
- **What it refuses.** `decide()` refuses the actions of `PERSONAL_SPACE_BLOCKED_ACTIONS`
  (`packages/platform-client/src/schemas/roles.ts`) to everyone, its owner included: `guest.manage`, `member.invite`,
  `member.remove`, `member.role.update`, `org.transfer`, `org.sso.manage`, `org.delete`, `studio.people.manage`,
  `studio.project.share` and `studio.release.approve` (nobody in it could be the second person of a release). The answer is 403
  `forbidden` with `details.reason: 'personal_space'`, and the audit row is `authz.denied` with that reason. Its one
  member cannot leave either (409 `last_owner`).
- **How it ends.** With its owner's account: deleting an account deletes every organisation whose only member is that
  person (OPS-07). Restoring a deleted personal space is 409 `personal_space_exists` while the person has another.
- **In the database.** A trigger refuses a second member of a personal space (`memberships_personal_guard`), another
  refuses a change of `personal` on an existing row (`organizations_personal_guard`), and the unique index
  `organizations_personal_owner_idx` gives a person at most one that is not deleted. The service refuses all three
  earlier; the database holds them whatever the code does.

The web app's settings show no Members and no Single sign-on page in a personal space, and its General page has
nothing to rename, hand over, leave or delete (`apps/web/src/settings/registry.ts`, `pages/general-model.ts`).
`apps/platform-api/test/personal-space.integration.ts` covers all of the above.

### Invitations

An owner or admin invites an email address with a role. The answer holds `acceptUrl`,
`<PLATFORM_PUBLIC_URL>/invite#token=<token>`. The token is 32 random bytes (base64url); only its SHA-256 is stored.
It sits after `#` because browsers never send the fragment to a server: it does not appear in access logs, proxies or
`Referer` headers. The invited address gets the link by email, and the inviter can copy it. An invitation expires 7 days after it is made
or resent; a new invitation for the same address replaces the open one; inviting a member is 409
`already_member`. Create and resend refuse `Idempotency-Key`, because the answer holds the token, which is never
stored.

Before they sign in, the page and the sign-in say who invites them to which organisation, as the email did, or that the link can no longer
be used. The invited person signs in, the web page looks the token up (`emailMatches` says whether the signed-in person's
verified email is the invited one) and accepts. Accept requires, in this order: an open, unexpired invitation of an
organisation that is not deleted (else 404, the same for a bad, expired, revoked, accepted or replaced token); a
verified email (else 403 `email_unverified`) equal to the invited address, ignoring case (else 403 `email_mismatch`,
with the invited address partly masked in `details.invitedEmail`, for example `b**@e******.com`); not already a member
(409 `already_member`, with the organisation's id in `details.orgId` so the web page can open it); a free seat (402 `quota_exceeded`, `details.limit: 'members'`). Accept locks the invitation
row, so two accepts at once make one membership and the other answers 404. It then sets the session's current
organisation.

#### What they see first

A new member should arrive with something to look at, not on an empty page. Whoever invites can name a spec, a document of a
project that has a page of its own (Product, Steering, a feature, a system design) or an agent of Studio (`start: { kind, id }`; `apps/platform-api/src/modules/orgs/invitation-start.ts`). In the first seven days the
[first page](home.md#your-first-week) of the new member says who invited them and leads to it, until they have worked on it.

- **A spec or a document comes with a role on its project.** Members read only projects that are open to the organisation, so accepting
  adds an Editor as `editor` to that project, and a Viewer as `viewer` when the project is private.
  Administrators need none. It is audited `specs.member.added` in the name of the person who accepts. Only owners and
  administrators invite, and they manage the members of every project anyway.
- **It never stands in the way of joining.** When it is gone by then, or its project is full or archived, the person
  joins all the same and the page names only who invited them.
- **Nobody arrives on an empty page unnoticed.** The form offers the newest that everybody here may see, and never a closed one: access is not
  given by a field that nobody looked at. When everything is closed and nothing is chosen, it says that an Editor or a Viewer will see nothing.
- **Share leads here with the page in hand.** Somebody who is not a member yet is invited from **Share** on a page, and that page is chosen already
  (`…/settings/members?show=<id>#invite`), with the role Viewer. Closing the form forgets it.
- A resent invitation keeps what it named; a new one for the same address names its own.
- An API token cannot set it (400 `body.start`), because it hands out access to a project beside the role.

The web app asks for all of it on **Settings, Members, Invite people** (`/o/<short name>/settings/members#invite`): several
addresses at once, one role, what they see first, and a picture of their first page. It makes one invitation for each address
and says for each whether it went out; those that did not stay in the field.

**Seats.** `registerSeatsHook(hook)` is where PLT-11's plans decide whether one more person fits: the plan's
`members.max` ([usage-and-quotas.md](usage-and-quotas.md); on the `default` plan `PLATFORM_DEFAULT_MAX_MEMBERS`,
default 50), counting members plus open, unexpired invitations, checked on invite, on resend of an expired invitation
and on accept, under the lock of the organisation's plan row. A refusal keeps this 402 (`details.limit: 'members'`) and
is audited `quota.exceeded` at most once an hour. Without a registered hook the limit is `PLATFORM_DEFAULT_MAX_MEMBERS`.

**Retention.** The daily `invitations.cleanup` job deletes invitations accepted, revoked or expired more than 30 days
ago, so an invited address is kept only that long after the invitation closed. Audit rows hold the SHA-256 of the
address, never the address.

### Joining by the domain of an address

Somebody who signs in for the first time is asked nothing about workspaces. The web app asks `GET /api/v1/me/company` and
shows what their address already says (`apps/platform-api/src/modules/company/`):

- **An organisation that invited the address** is offered with the role of the invitation and who sent it, without the
  email's link: the address is confirmed, which is what the link proves too. Joining accepts the invitation.
- **An organisation that has confirmed the domain** ([single sign-on](single-sign-on.md)) and lets its people join
  (`orgs.domainJoin.set`, `settings.joinByDomain`) is offered with the role of the setting. The person sees its name, how
  many people are in it, up to four of their names, and up to three owners or administrators.
- **An organisation that has confirmed the domain and does not let people join** is not named: `isHere` is true, and the
  person can [ask its administrators to be let in](#asking-to-be-let-in).
- **Nothing of this**: a new organisation, with a name made from the domain (`suggestedName`), or a personal space.

The address must be confirmed (`users.email_verified`) and the domain must match exactly: `mail.acme.com` is another domain
than `acme.com`. Domains of public mail providers count as no domain (`sso/public-email-domains.ts`). Joining checks all of
it again under the lock of the organisation's seats, and answers 404 when one part fails, 409 `already_member` for a member
and 402 `quota_exceeded` without a free seat. Whom an owner or admin removed is not let in again without an invitation, as
with single sign-on. Joining writes `member.domain_joined`, notifies the owners and administrators (`member.joined`) and
makes the organisation the session's current one. A change of the setting writes `org.domain_join_changed`.

### Keeping the people of a domain in the organisation

A company that has bought the product does not want its people to work in organisations that nobody in it manages. An owner
turns on **Keep them in this organisation** under **Settings, Single sign-on** (`onlyHere` of `orgs.domainJoin.set`,
`settings.onlyHere`; off in a new organisation, audited as `org.domain_only_here_changed`). From then on:

- Nobody with an address at a verified domain makes an organisation or a personal space: `orgs.create` and
  `me.personalSpace.create` answer 403 `forbidden` (`reason: 'company_only'`). An address that is not confirmed is held to
  it too.
- The first page offers only joining, or asking to be let in, and waits with the person until somebody has decided. The
  pages that make an organisation say why there is no form (`mayStart` of `me.company.get`).
- Owners and administrators of the organisation can still make another one, for a subsidiary or a test.
- What somebody made before stays theirs. A domain that lapsed, and a suspended organisation, hold nobody.

### People of your domains who are not here

Under the domains, the same page lists the accounts with a confirmed address at a verified domain that are not in the
organisation (`orgs.domainPeople.list`): since when they are there, how many organisations they own, whether they have a
personal space, and whether they are invited or ask to join. The names of their organisations are not told, and nothing in
them is. An owner invites them from there, one by one or all that are listed; the invitation also shows on their start page
and on the Home of their personal space.

### Asking to be let in

Most companies do not know who of their people will need the product. So somebody whose company is here, and whom nothing lets
in now, asks for it (`POST /api/v1/me/company/ask`, `apps/platform-api/src/modules/join-requests/`, the table `join_requests`):

- **Who can ask.** A person whose confirmed address is at a domain that an organisation has confirmed, who is no member, has no
  open invitation to it, and cannot join by the domain: the organisation has not switched that on, it has no free seat, or an
  administrator removed them. `me.company.get` says it in `ask`. They can add a line, such as the team they are in, and still
  do not learn the organisation's name.
- **Who hears of it.** Its owners and administrators, in the inbox and by one email for all who asked in ten minutes
  (`join_request.made`), and on their Home, as one entry for everybody who waits. They decide on **Settings, Members**
  (`orgs.joinRequests.list`, `.accept` with a role, `.decline`), with the right to invite (`member.invite`).
- **Let in.** The person is a member at once, takes a seat, and gets an email with the way in (`join_request.accepted`). The
  address they asked with must still be theirs and confirmed (409 `address_changed`); without a free seat the answer is 402.
- **Declined.** The person sees it on their first page and can ask again 7 days later. No email is sent.
- **Nobody decides.** The request runs out after 30 days, and they can ask again. While one is open, asking again changes
  nothing. A person who became a member some other way is not listed any more.

The first page offers it, and so do the start page and the Home of a personal space: somebody who began alone, before their
company was here, sees there that it is. Requests are deleted 7 days after they were decided on or ran out
(`privacy.retention`).

### Asking for the role Editor

A viewer reads, and starts nothing of their own. Where they meet that (Home, the first page of Cowork, of Specs and of Studio) the
app says who can change it and offers **Ask for the role Editor** (`orgs.roleRequest.get`, `.make`,
`apps/platform-api/src/modules/role-requests/`, the table `role_requests`):

- **Who can ask.** A member who is a viewer. They can add a line, such as what they want to work on. An editor or more gets
  409 `not_needed`.
- **A role from the company's directory.** When a [group](single-sign-on.md#roles-from-groups) gives the person their role, a role
  given here would be gone at their next sign-in. The page names the group instead, for their IT, and asking answers 409
  `role_from_group`.
- **Who hears of it.** The owners and administrators, in the inbox and by one email for all who asked in ten minutes
  (`role_request.made`), and on their Home, as one entry for everybody who waits. They decide on **Settings, Members**
  (`orgs.roleRequests.list`, `.accept`, `.decline`), with the right to change roles (`member.role.update`), one by one or everybody
  at once.
- **Given.** The person is an editor at once, which the open page notices within a minute, and gets an email
  (`role_request.accepted`). The log has `member.role_changed` as for any change of a role, and `role_request.accepted` beside it.
- **Declined.** The person sees it where they asked and can ask again 7 days later. No email is sent.
- **Nobody decides.** The request runs out after 30 days. One of somebody who is no viewer any more is not listed, and it goes with
  the membership. Requests are deleted 7 days after they were decided on or ran out (`privacy.retention`).

### Rate limits

| What | Limit |
|---|---|
| Create an organisation | 10 an hour per person |
| Invitations (create and resend) | 120 a minute per inviter; 50 an hour and 100 a day per organisation (counted after authorization, so outsiders cannot use up an organisation's budget). An organisation whose plan gives it more seats than the deployment's default sends as many in an hour as it has seats, and twice that in a day |
| Ask to be let in | 20 an hour per person |
| Ask for the role Editor | 20 an hour per person |
| Read and decide on such requests | 120 a minute each per person |
| Look up and accept an invitation | 20 per 10 minutes per person, 2,000 per 10 minutes per address |
| Delete, transfer | 10 an hour per person |
| Other changes | 60 a minute per person |
| Reads | 300 a minute per person |

### One network address

Everybody in an office, or behind a company's VPN, reaches the service from one address. On the first morning a few hundred
of them make their account from it, so what one address may do is not one number:

| Who | New accounts | Sign-in codes by email |
|---|---|---|
| People nobody here waits for | 10 an hour | 20 a minute, 300 an hour |
| People an organisation waits for | 2,000 an hour | 2,000 an hour |

An organisation waits for the people of a domain it confirmed, for the address of an open invitation (a member's or a
guest's) and of a step of its setup that was handed over, and for whoever its own identity provider lets in. The answers
tell nobody who that is: before a code is typed, only a confirmed domain counts, or the link the person came with
(`link` of `auth.email.start`); without it the address is counted as a stranger's. `apps/platform-api/src/modules/identity/one-address.ts`
holds the rule.

What one person does wrong stays with that person. A mistyped code, a cancelled sign-in or a sign-in that a rule refused
locks nobody else out, and a program that goes on with a token that ran out is refused alone. Only what looks like an attack
stops an address: 10 codes in 10 minutes whose five tries were all wrong, 30 forged or unknown callbacks in 10 minutes, or 30
different refused tokens in a minute.

### Audit events

`org.created`, `org.updated` (changed fields; slug from and to), `org.deleted`, `org.transferred`, `org.egress_changed`
(added, removed, count), `member.role_changed` (from, to), `member.removed`, `member.left`, `invitation.created`
(`email_sha256`, role, replaced invitation, what they see first), `invitation.revoked`, `invitation.resent`, `invitation.accepted`, and
`authz.denied` (action, reason) for every refusal. The module writes them in the transaction of the change.

## Adding an action

1. Add it to `ROLE_ACTION_NAMES` in `apps/platform-api/src/authz/actions.ts` (or to `RESOURCE_ONLY_ACTION_NAMES` when
   only a resource grant gives it). An action outside these lists does not compile.
2. Give it its row in `POLICY` (`policy.ts`): the roles that have it, or `'resource'`.
3. Add its cells to `MATRIX` in `policy.test.ts`, and, when a role has it without a grant, to `ROLE_ACTIONS` in
   `packages/platform-client/src/schemas/roles.ts`, in the same commit (role-actions.test.ts compares them).
4. Use it in the routes: `authz: { action: 'workspace.create', orgFrom: 'params.orgId' }`.

## Writing a resource grant resolver

A resolver gives actions on one resource type through per-resource grants (a workspace shared with a person, a spec
project role). Register it at startup, once per type (a second one for the same type throws):

```ts
registerResourceGrantResolver({
  type: 'workspace',                                   // lower snake case
  async resolve(tx, principal, ref) {
    // tx is the request's withOrg transaction: row-level security already limits it to ref.orgId
    const rows = await tx.sql`select actions from workspace_grants where workspace_id = ${ref.id} and user_id = ${memberIdOf(principal)}`
    const [w] = await tx.sql`select 1 from workspaces where id = ${ref.id}`
    if (!w) return null                                // the organisation has no such workspace: 404
    return new Set(rows.flatMap((r) => r.actions))     // the actions granted; missing ones are 403
  },
})
```

The route names the resource: `authz: { action: 'workspace.connect', orgFrom: 'params.orgId', resource: (input) =>
({ type: 'workspace', id: input.params.workspaceId, orgId: input.params.orgId }) }`. A role that has the action needs
no grant; a reference to another organisation is 404 before the resolver runs. While no resolver is registered for
a type, nobody has a grant on it: members are refused with 403 (`resource`) and non-members with 404. Registered:
`workspace` (PLT-07, `src/modules/runners/access.ts`: `workspace.connect` for the owner, editors and viewers of an
interactive workspace, `workspace.tasks.read` for all three, `workspace.tasks.run` for the owner and editors,
`workspace.tasks.manage` and `workspace.secret.manage` for the owner, nothing on a `specs_agent` workspace). Types registered
by later issues: `spec_project`, `spec`, `spec_document` (SPC-01); `spec_suggestion` (SPC-04);
`spec_comment_thread`, `spec_comment` (SPC-05); `spec_document_version` (SPC-06); `work_item` (SPC-10);
`spec_attachment` (SPC-17).

Every repository function of a resource takes the organisation from the path and reads inside the request's
`withOrg` transaction (`orgScope(ctx).tx`), with `where org_id = $orgId and id = $id`; row-level security makes a
forgotten filter still find nothing of another organisation. Never read a resource by id through `Db.system()`.

## The tenant-isolation suite and writing a fixture

`apps/platform-api/test/tenant-isolation.integration.ts` proves, for every route of `ROUTES`, that organisation B
cannot read or change organisation A. For each pass it builds two organisations with a member of every role
(`test/helpers/two-orgs.ts`, `twoOrgs(world)`):

- **cross-organisation**: each member of B (owner, admin, editor, viewer) calls the route with A's ids;
- **mixed ids**: B's owner calls each route that takes a resource id with B's `orgId` and A's resource id;
- **signed out**: every route that is not public, with no cookie and with a signed-out session's cookie (401
  `unauthenticated`);
- **role matrix**: A's own members call each organisation route their role may not use (403, and an `authz.denied`
  row);
- **API tokens**: a personal and a service token of B call each route that takes a token, with A's ids.

Every call must answer the expected status, hold none of A's values in its body (ids, names, slugs, emails, display
names), and leave every row of A unchanged (PostgreSQL writes down every write to one). It prints one summary line, for
example `tenant isolation: 27 routes, 21 with fixtures, 6 exempt; … 0 problems; 1214 ms`, and each exemption with its
reason. The callers of one route share what its fixture made for as long as each was refused and changed nothing;
after a problem, or for a route whose fixture has an `expect`, the next caller gets a fixture of its own. Meta tests
show that a route without a fixture is reported and that a route reading or changing a row by id through `Db.system()`
fails the mixed-ids pass.

**Every new route adds its fixture** to `apps/platform-api/test/isolation-fixtures.ts`, in the same commit. The type
`Record<RouteId, IsolationFixture>` makes a missing one a compile error, and the suite names it too. A fixture is:

```ts
'workspaces.get': {
  setup: async (ctx) => {
    const ws = await createWorkspace(ctx.world, ctx.orgA.id, ctx.members.A.editor)   // A's resource
    return {
      input: { params: { orgId: ctx.orgA.id, workspaceId: ws.id } },                // A's ids
      ids: [ws.id],                                                                  // never in an answer to B
      mixed: { params: { orgId: ctx.orgB.id, workspaceId: ws.id } },                // B's org, A's resource
      // expect: 404 by default; 200 or 201 for a route about the caller's own data
      // usesUp: the tables of A that such a call may write to: the secret of a sign-in works once, whoever brings it
    }
  },
},
```

or `{ exempt: '<reason>' }` for a route that holds no organisation data (health checks, the sign-in redirects, the
caller's own session). `setup` runs before every call, so each call gets fresh data. Run it with
`TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run test:platform tenant-isolation`.

## Development data

The `orgs-and-members` seed (`infra/dev/seed/orgs-and-members.ts`, run by `bun run cloud:dev`) creates "Acme Dev"
(`acme-dev`) with `owner@acme.test` (owner), `admin@acme.test` (admin), `editor@acme.test` and `member@acme.test`
(editor) and `viewer@acme.test` (viewer), with the identities the development sign-in gives them, so signing in as
any of them shows that membership in `GET /api/v1/me`. Running it again adds nothing.

## Configuration

| Variable | Default | Rules |
|---|---|---|
| `PLATFORM_MAX_ORGS_PER_USER` | `10` | 1–10000 organisations a person may create |
| `PLATFORM_DEFAULT_MAX_MEMBERS` | `50` | 1–1000000 members plus open invitations per organisation on the `default` plan (`members.max`) |
