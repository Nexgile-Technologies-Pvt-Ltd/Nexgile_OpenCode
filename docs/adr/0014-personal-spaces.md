# 0014. A personal space beside organisations

- Status: Proposed
- Date: 2026-12-16
- Decision: D14
- Decided by: Aryan (owner)
- Decision record:

## Context

Everything in the cloud product belongs to one organisation (PLT-04, `docs/cloud/organisations-and-roles.md`): repositories, workspaces, secrets, specs. A person who signs up therefore had to create an organisation before they could do anything, even alone.

On 2026-12-16 the first sign-up on staging showed what that costs. The welcome page asked "What should we call you?" directly under "You are not in an organisation yet. Create one to start.", and the organisation's name was typed into the field for the person's own name. Aryan asked for the product to have "org and self too", and to be as clear about the two as Claude is: there an account has a personal space of its own and can also belong to organisations, and the two are never mixed up.

Two things were wrong. The page did not keep the person and the organisation apart. And the product had no place for a person on their own: someone trying it alone had to invent a team.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) Wording only: keep "create an organisation to start", ask for the name on its own step | A page | The mix-up of the two names goes away | A person on their own still has to make up an organisation, name it and choose a URL name |
| (b) A personal space that is an organisation marked `personal`: one member, made when the person asks | One column, two guards and one index in the database; one route; one rule in `authorize()`; the welcome page, the header menu and two settings pages | "Self" and "org" as two clear things; everything an organisation can hold works in a personal space with no second code path | An organisation that enforces single sign-on cannot stop its members from having one (see Consequences) |
| (c) Things owned by a person directly, with no organisation | Every tenant table, every row-level security policy, every route and the gateway learn a second kind of owner | A model with no pretend organisation | The largest change to the part of the system that keeps tenants apart; months, and every later feature pays for two owners |
| (d) As (b), but made for everyone at sign-up | Nothing more than (b) | Nobody is ever without a place to work | Every invited employee gets a space outside their company's organisation without asking for it |

## Recommendation

Option (b), made when the person asks for it.

- **What it is.** A personal space is a row of `organizations` with `personal = true` (`packages/db/migrations/0083_personal_spaces.sql`). Its creator is its owner and its only member. It holds workspaces, repositories, secrets and specs exactly as a team's organisation does, so tenant isolation, row-level security and every organisation route work unchanged.
- **How a person gets one.** `POST /api/v1/me/personal-space` (`me.personalSpace.create`) answers the person's personal space and makes it when they have none; asking twice, or twice at once, makes one. It does not count towards `PLATFORM_MAX_ORGS_PER_USER`. Its stored name is `Personal` and its slug is `personal-` and 12 random characters; neither is chosen and neither changes.
- **What it refuses.** `authorize()` refuses the actions of `PERSONAL_SPACE_BLOCKED_ACTIONS` (`packages/platform-client/src/schemas/roles.ts`) in a personal space to everyone, its owner included: `member.invite`, `member.remove`, `member.role.update`, `org.transfer`, `org.sso.manage`, `org.delete`. The answer is 403 `forbidden` with `details.reason: 'personal_space'`, audited as `authz.denied`. A rename or a new URL name is refused the same way. Its one member cannot leave it (the last-owner rule). It is deleted with its owner's account, which already deletes every organisation whose only member is that person (OPS-07).
- **What the database keeps.** "Nobody else is in my personal space" is an isolation promise, so it does not rest on the service alone: a trigger refuses a second member of a personal space, another refuses a change of `personal` on an existing row, and a unique index gives a person at most one that is not deleted (`0084_personal_spaces_index.sql`).
- **What the API says.** `personal: true` on the organisation in `GET /api/v1/me` (`memberships`), `GET /api/v1/orgs` and `GET /api/v1/orgs/:orgId`; absent on a team's organisation.
- **What the web app shows** (`apps/web/src/pages/WelcomePage.tsx`, `apps/web/src/shell/OrgSwitcher.tsx`, `apps/web/src/shell/spaces.ts`):
  - `/welcome` asks one thing at a time. Someone without a name is asked for their own name alone on the page ("Enter your own name, not your company's or your team's"). Only then does it ask where they want to work: **On your own** (a personal space) or **With a team** (an organisation), each said in a line.
  - **Create an organisation** labels its field "Organisation name" and says it is the company's or team's name, not the person's.
  - The menu in the header says first who is signed in (the person's name and email address), then lists **Personal**, marked "Only you", then the organisations under their own heading with the person's role in each.
  - A personal space is shown by the word for it in the person's language, never by its stored name. Its settings have no Members and no Single sign-on page, and its General page says whose it is and where the account lives.

Why not (d): a person who was invited by their company came to join that organisation. Giving them a second, private place for code and secrets without their asking is a decision their company would want a say in. Asking costs one click.

## Decision

Not decided yet on #378; build the default under Until accepted. Aryan asked for it on staging on 2026-12-16 ("in claude we have org and self too, we have to be clear on this like claude"); this ADR becomes Accepted when a comment on #378 records that.

## Consequences

- A person can use the product alone without making up a team, and the two names (their own, their organisation's) are asked on different screens.
- **No switch turns personal spaces off, and an organisation cannot forbid them to its members.** An organisation that enforces its identity provider (PLT-18) controls sign-in to its own data only; a member can still start a personal space and put code or secrets there. A deployment setting or an organisation policy for this is not built.
- **Plans and billing.** A personal space gets the defaults an organisation gets (`PLATFORM_DEFAULT_MAX_MEMBERS` does not matter to it) and is billed like one (PLT-16). Whether a personal space has its own plan, a free allowance or none is not decided here.
- **It does not become an organisation.** The guard on `personal` refuses the change in both directions. "Turn my personal space into an organisation" would need a migration that relaxes it and a rule for the slug and the name.
- **A page of a personal space does not call it an organisation.** A sentence that names the open space has two wordings in `en.json`: its key, and the same key ending in `_personalSpace` (i18next's context). `OrgRoute` puts every page of a personal space under `SpaceWording` (`apps/web/src/shell/space-wording.tsx`), which asks for the second on every lookup, so no page chooses between them. The header, the inbox, the account pages and code that translates outside React pass `spaceWording(space)` for the space a sentence is about. The shared app on a workspace page is a React root of its own, which no provider around the page reaches, so the page mounts it with the instance it reads itself (`usePageWording`, `wordingOf`; `mountApp`'s `wrap`). The web build puts a sentence's personal wording in the same locale chunk as the sentence (`apps/web/build/locale-split.ts`): no code names a variant, and i18next falls back to the key without asking for the other chunk, so a wording in the wrong chunk is silently never shown. The development server and the unit tests load `en.json` whole and cannot show that; `locale-split.test.ts` holds the rule. A project of a personal space shows no "add a member" form and no visibility choice, since there is nobody else. For the same reason its Usage page and its plan cards list no members limit and no members meter (`shownInSpace`), and a page it does not have says "Not in a personal space", not "Not available to your role". `apps/web/src/shell/__tests__/space-wording.test.tsx` fails for a new sentence that says "organisation" until it has a personal wording or a recorded reason for none (`space-wording-keeps.ts`: about organisations as such, shown before sign-in, about members, roles, seats and single sign-on, which a personal space does not have, or shown by the desktop app only).
- **The same holds inside a workspace.** The shared app's own pages (Settings > Skills, Directory, Creations, a skill's page, a blocked MCP server) say who set a policy and whose skills rank first. In a cloud workspace that is the open space: its managed settings are the space's policies (`cloud.enterprise.*`), not a computer's. So those sentences have their second wording too ("Skills of your personal space", "Your personal space's skills policy blocks this name.", "Set in your personal space's settings"), and the guard above reads every sentence of `en.json`, not only the web app's own keys: the first version of it read `web.*`, `cloud.*`, `specs.*` and `skillInfo.*`, and Settings > Skills in a personal space still said "Organisation skills" on staging. The wording reaches the shared app through `useTranslation` only, so the guard also fails for a file of `packages/app-ui` that hands such a sentence to the bare `i18n.t`. The desktop app opens no space and passes no context: it reads the organisation's wording as before.
- **Nor is it named, or given a team.** A personal space is listed as "Personal" (the header menu, a picker of spaces), which is a label and not a name: a sentence that is given the open space's name would say "Workspaces of Personal" or "Spec projects of Personal that you can see." And it has one member, who owns it: "with your team", "for every member" and "an Admin or Owner approves" are about people it does not have. Sentences of both kinds have their second wording too ("Workspaces of your personal space", "Create a project to plan features and fixes.", "it loads once you approve one"), and the guard reads them: a sentence with `{{org}}`, `{{orgName}}` or `{{organisation}}`, or one that speaks of a team, other members or admins, needs a personal wording or a recorded reason. Two pages are outside every space and say which space a sentence is about themselves: the account page's tabs (`spaceWording(space)`), and the public unsubscribe page, whose description carries `personal: true` for a personal space. A view of work items is not offered for sharing in a personal space. And the notification settings of a personal space (the account page's Notifications tab, when its settings are for a personal space or the person has no other space) do not list the five types it is never sent: a member who joined, the three about single sign-on, and an organisation's deletion (`NEVER_IN_A_PERSONAL_SPACE` in `apps/web/src/notifications/catalogue.ts`). Their category then holds only the invitation into an organisation, so its caption there is "Invitations".
- **An email about a personal space does not call it an organisation either.** platform-api writes emails (`notifications/email/templates`). The sender reads `organizations.personal` with the space's name, and `renderEmail` and `renderDigest` ask for every sentence with the same context as the web app (`inSpaceWording` in `layout.ts`). So the 33 email sentences that name the space read their second wording ("Your personal space has used…", "A thread in your personal space failed", the footer's "your notification settings in your personal space"), and the stored name `Personal` is not shown. Four kinds of email are never about a personal space and keep one wording: an invitation, a member who joined, single sign-on, and an organisation's deletion (`PERSONAL_SPACE_BLOCKED_ACTIONS`).
- **The stored name is English.** The audit export and the data export say `Personal`. The web app translates it, and emails do not show it.
- **Clients that check answers strictly** (`z.strictObject`) and were built before this change refuse `GET /api/v1/me` and `GET /api/v1/orgs` for a person who has a personal space, because of the new `personal` field. The web app is published with the API. A desktop app built earlier would be affected once it signs in to the cloud.
- A personal space is deleted only with its account. Restoring a deleted one (`orgs.restore`) is refused with 409 `personal_space_exists` while the person has another.
- Tests: `apps/platform-api/test/personal-space.integration.ts` (the route, the marks, the quota, every refusal and its audit row, the database guards, deletion with the account), `apps/platform-api/src/authz/__tests__/role-actions.test.ts` (the blocked list), `apps/web/src/shell/__tests__/spaces.test.ts`, `apps/web/src/shell/__tests__/space-wording.test.tsx` (the wording), `apps/web/src/pages/__tests__/personal-space.test.ts`, the settings registry's tests, and for emails `apps/platform-api/src/notifications/email/__tests__/templates.test.ts` (every email that can be about a personal space, and that each second wording is the one shown) and `apps/platform-api/test/email-outbox.integration.ts` (the sender, against PostgreSQL).

## Issues this unblocks

PLT-04 and WEB-03 (a person can start without an organisation; the welcome page no longer mixes the person and the organisation), OPS-02 (staging can be tried by one person).

## Until accepted

A personal space beside organisations: an organisation marked `personal`, with one member, made when the person asks, with the refusals above. Organisations work as before: `POST /api/v1/orgs` never makes a personal space, and no existing organisation changes.

## How to revisit

Look at this again before production opens sign-up (whether an organisation or a deployment may forbid personal spaces, and what plan one has), when billing prices plans (PLT-16), and if people ask to turn a personal space into an organisation. A changed decision gets a new ADR.
