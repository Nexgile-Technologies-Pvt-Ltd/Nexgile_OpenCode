# Setting an organisation up

An organisation works from its first minute: a starter model answers, safe limits are on, and nobody has to set up anything
before the first chat, spec or agent. What is left to set up is on one page, `/o/<slug>/settings/setup`, in any order. The
first page after a sign-in shows the same steps to owners and administrators ([home.md](home.md)).

| Step | Done when | Who can do it | Can be handed over |
|---|---|---|---|
| AI model | the starter model or an own connection answers | owners, administrators | no |
| People | somebody else is here, or invited | owners, administrators | no |
| Company sign-in | an identity provider is on ([single-sign-on.md](single-sign-on.md)) | owners | yes |
| Git host | a host is connected ([git-hosts.md](git-hosts.md)) | owners, administrators | yes |
| Limits and policies | somebody looked at the policies and saved them ([organisation-ai.md](organisation-ai.md)) | owners, administrators | yes |

Every state is read from what the settings pages change (`GET /api/v1/orgs/:orgId/setup`), so a step is done when it is done
there, whoever did it. A personal space has no people, no company sign-in and nobody to hand a step to.

- [Handing a step over](#handing-a-step-over)
- [What the colleague can do](#what-the-colleague-can-do)
- [How it ends](#how-it-ends)
- [Routes](#routes)
- [Records](#records)
- [Where the code is](#where-the-code-is)

## Handing a step over

The administrator who sets Nexgile up is often not the person who may change the company's DNS or its Git host. They press
**Hand over**, enter the address of that colleague and press **Send**. The colleague gets one email that says who asks, what
for, and that the link opens this step only and for how long. The link is shown once to whoever handed the step over too, to
send it another way. While a step is with a colleague the page looks every five seconds whether it is done, and then says so in the place
of the link. After **Done** the page asks for no other step by itself. A step that is done while somebody's link still works says until
when, and **Take back** ends the link.

The page that connects the Git host asks first who looks after the code, while nothing is connected: **Somebody else looks after the code**,
with **Ask them to connect it**, and **I look after the code**, with the ways to connect it. The first opens the panel for
that step (`/o/<slug>/settings/setup#git`), and the page shows the connection by itself once the colleague made it.

Whoever hands a step over must be allowed to do it themselves: an administrator hands over the Git host and the limits, only
an owner the company sign-in, and that needs a sign-in within the last 5 minutes, as every change of it does.

The link holds 32 random bytes after `#`, so no server log and no `Referer` header has them; the database keeps their SHA-256.
It opens nothing by itself: the colleague signs in, and their confirmed address has to be the one it was sent to.

One step is often the work of two teams: one looks after the DNS records, another after the identity provider. **Add a
colleague** hands the same step to one more person, up to five at the same time, each with a link and seven days of their own.
The same address again gets a new link instead of its old one.

## What the colleague can do

They do **not** become a member: they take no seat, they are in no list of people, and nothing else of the organisation is
theirs to see. The page of their step opens at the usual address (`/o/<slug>/settings/sso`, `/git` or `/ai`), without the
rest of the settings.

| Step | What they can do | What stays with the owners and administrators |
|---|---|---|
| Company sign-in | add domains, see the record to publish and have it checked; connect an identity provider and test it | turning the provider on, enforcing it, who may join and with which role, changing or removing a provider or a domain |
| Git host | see what is connected, install the GitHub App, connect another host with an access token | removing a connection, the repositories, templates and rules |
| Limits and policies | read and save the policies on AI models, and [what agents may spend](organisation-ai.md#what-agents-may-spend) | keys and connections, everything else of the organisation |

A member whose role is not enough for a step gets it the same way, beside what their role gives.

The routes of each step are listed in `apps/platform-api/src/authz/handover-routes.ts`. On every other route such a person is
answered like anybody outside (404), which `test/handover-routes.integration.ts` checks for the whole API. An API token or an
app they connected gets nothing from it.

## How it ends

- The colleague presses **I'm done** above the page of their step, with a note if there is something to say. Whoever handed the
  step over is told in Nexgile and by email. This matters most for the company sign-in, which only an owner turns on.
- After 7 days, for the link and for what it opened. Two days before, while the step is not done, the colleague gets an email and
  whoever handed it over is told, so nobody finds out from a link that no longer works. The job `guests.expire` sends both, once
  for each seven days.
- **Take back** on the Setup page, at once.
- When the organisation is suspended or deleted.

**7 more days** on the Setup page starts the seven days again. It is offered once the first of them is over, and also for a step
that ended or that the colleague called done too early: what they had open they have again. They get a new email with a new link,
and the old link stops working. It takes the same right as handing over.

When whoever handed a step over leaves the organisation, the step stays open for its seven days. An owner or an admin sees it under
Settings, Members, **Withdraw what they set up**, also while they remove that person, and takes it back there or on the Setup page.

What they set up stays. A step that ended stays on the Setup page, with the note, until the step is done, for at most 7 days. Then
its row is deleted ([retention](../privacy/data-inventory.md)).

## Routes

| Route | Who | What it does |
|---|---|---|
| `GET /api/v1/orgs/:orgId/setup` (`orgs.setup.get`) | `org.update` | How far each step is, and who has which |
| `POST /api/v1/orgs/:orgId/setup/handovers` (`orgs.setup.handovers.create`) | `org.update` and the right of the step | Hands it over; answers the link |
| `POST /api/v1/orgs/:orgId/setup/handovers/:handoverId/extend` (`orgs.setup.handovers.extend`) | the same | 7 days from now; answers the new link |
| `DELETE /api/v1/orgs/:orgId/setup/handovers/:handoverId` (`orgs.setup.handovers.revoke`) | the same | Takes it back |
| `POST /api/v1/setup-handovers/lookup` (`setupHandovers.lookup`) | signed in, with the token | What the link is about |
| `POST /api/v1/setup-handovers/accept` (`setupHandovers.accept`) | signed in with the address it was sent to | Opens the step |
| `GET /api/v1/me/setup-handovers` (`setupHandovers.mine`) | signed in | The steps the person has now |
| `POST /api/v1/me/setup-handovers/:handoverId/finish` (`setupHandovers.finish`) | the colleague | They are done: closes the step to them and tells whoever handed it over |

At most 30 a day for each organisation, 7 more days counted. A sixth colleague for a step is refused (409 `conflict`,
`too_many_colleagues`). The email counts with the invitations: an address gets at most three such emails a
day from all organisations together ([notifications.md](notifications.md)); the answer then says `emailed: false`, and the
page shows the link to send another way.

## Records

- Audit: `setup.handed_over`, `setup.handover_accepted`, `setup.handover_extended`, `setup.handover_finished` (never the note),
  `setup.handover_revoked`, the address only as its SHA-256. What the
  colleague changes writes the usual rows (`sso.domain.added`, `git.connection.created`, …) with the colleague as the actor.
- The table `setup_handovers` ([database.md](database.md)).

## Where the code is

| What | Where |
|---|---|
| The routes and the table | `apps/platform-api/src/modules/setup-handovers/` |
| Who is let in | `apps/platform-api/src/authz/handover.ts`, `handover-routes.ts` and `decideHandover()` in `authorize.ts` |
| The Setup page and the handing over | `apps/web/src/settings/pages/SetupPage.tsx` |
| What the colleague sees | `apps/web/src/setup-step/` |
| Tests | `apps/platform-api/test/setup-handovers.integration.ts`, `test/handover-routes.integration.ts`, `apps/web/e2e/setup-handover.e2e.ts` |
