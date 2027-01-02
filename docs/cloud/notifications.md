# Notifications

The control plane tells people about things that happen in their organisations: an invitation, a new member, an
agent that needs them, a workspace that failed. Every notification has a **type** from one catalogue, goes to people
the type allows, and reaches them **in the app** (the bell in the web app), **by email**, or both, as each person
chooses (PLT-12, #488). Some types also come as a message **on phones and computers** while the web app is closed (EVR-1,
[on-the-phone.md](on-the-phone.md)).

The code is in `apps/platform-api/src/notifications/`:

| File | What it does |
|---|---|
| `catalogue.ts` | `NOTIFICATION_TYPES`: every type, its payload schema, its defaults and who may receive it. |
| `notify.ts` | `createNotifier()` and `notify(tx, input)`, the one way to send a notification. |
| `preferences.ts` | How a person's switches are read: `channelEnabled()`. |
| `inbox.ts` | The in-app list, unread count, read and archive, and the switches. |
| `handlers.ts` | The `/api/v1/me/notifications` and `/api/v1/me/notification-preferences` routes. |
| `producers.ts` | The callers in modules already on `main`: runner events, failed workspaces, invitations, new members. |
| `email-data.ts` | How sensitive email data (an invitation's link) is encrypted in the outbox. |
| `email/provider.ts`, `email/providers/` | The `EmailProvider` interface and the `log`, `memory` and `smtp` providers. |
| `email/templates/` | One template per type, the digest, the shared layout and the escaping rules. |
| `email/sender.ts` | The `email.send` job: checks, limits, digests, rendering, sending, retries. |
| `email/suppressions.ts` | The suppression list and `recordEmailEvent`. |
| `email/not-arrived.ts` | Which invitations never arrived. |
| `jobs.ts` | The `email.send` and `notifications.retention` jobs. |
| `metrics.ts` | The notification and email metrics. |
| `unsubscribe-token.ts`, `unsubscribe.ts` | One-click unsubscribe: the signed tokens and the two public routes. |
| `push/` | Messages on phones and computers ([on-the-phone.md](on-the-phone.md#how-it-works)). |
| `stream.ts` | The live stream: one listener per instance, fanned out to each person's streams. |

## Types and defaults

A type is named `<area>.<event>` (lower case, `_` between words). Its title in the app is the en.json key
`web.notifications.types.<type>.title`. Its payload is a strict object: no other keys, and no key that names a token,
a secret, a password or content. A notification says *that* something happened and links to it; it never carries what
an agent said or a credential.

| Type | Category | Sent by | To | In app | Email | Notes |
|---|---|---|---|---|---|---|
| `invitation.received` | organization | PLT-04 | the invited address | off | on | Mandatory: the email cannot be turned off. Sent to an address that is not a member. |
| `setup.step_received` | organization | PLT-04 | the address a step of the setup was handed to | off | on | Mandatory. That person is no member ([setup.md](setup.md)). |
| `member.joined` | organization | PLT-04 | owners and admins | on | off | Batched. |
| `setup.step_ending` | organization | PLT-04 | the same address | off | on | Mandatory. Two days before the step closes, while it is not done. |
| `setup.handover_finished` | organization | PLT-04 | whoever handed the step over; every owner or admin who may do it when that person may not any more | on | on | The colleague says that they are done. |
| `setup.handover_ending` | organization | PLT-04 | the same | on | on | Two days before the step closes, while it is not done. |
| `join_request.made` | organization | PLT-04 | owners and admins | on | on | Batched: somebody at a confirmed domain asks to be let in ([organisations-and-roles.md](organisations-and-roles.md#asking-to-be-let-in)). |
| `join_request.accepted` | organization | PLT-04 | the person who was let in | on | on | |
| `role_request.made` | organization | PLT-04 | owners and admins | on | on | Batched: a viewer asks for the role Editor ([organisations-and-roles.md](organisations-and-roles.md#asking-for-the-role-editor)). |
| `role_request.accepted` | organization | PLT-04 | the person who asked | on | on | |
| `thread.needs_you` | agents | PLT-15 | the workspace's owner and editors | on | on | Not its viewers: they cannot answer the agent. |
| `thread.failed` | agents | PLT-15 | everyone with `workspace.connect` on the workspace | on | on | |
| `thread.finished` | agents | PLT-15 | the same | on | off | Batched. |
| `thread.turn_finished` | agents | PLT-15 | the same | on | off | Batched. |
| `thread.coordinator_posted` | agents | PLT-15 | the same | on | off | The coordinator posted in a project's chat. |
| `thread.reminder` | agents | PLT-15 | the workspace's owner and editors | on | on | Once for each wait, also when the workspace starts again. Not its viewers. |
| `workspace.failed` | agents | PLT-07 | the workspace's owner, and owners and admins | on | on | |
| `workspace.machine_ending` | agents | MCH-11 | everybody who may change files in the workspace, without whoever did it | on | on | An administrator empties the [machine](own-machines.md) on which it runs, and when. Another time takes the place of the message before. Not for the workspaces of agents. |
| `workspace.asked_for` | agents | TIM-4 | whoever's work has the workspace: a workspace's owner, or the person who asked the agent | on | off | All workspaces are busy, somebody waits for one and asks whether this one can be stopped ([who is busy](workspaces-and-runners.md#who-is-busy)). It says who asks, and stops nothing. Once an hour for each person who asks and workspace. |
| `chat.shared` | agents | SHW-4 | the person with whom somebody shared a chat | on | on | Who shared it, what it is called, and whether they may write in it ([share one chat](share-a-chat.md)). Not for the people of a group, nor when it is changed or ends. |
| `workspace.task_full` | agents | AUT-5 | the workspace's owner | on | on | A [limit of a scheduled task](task-limits.md) skipped starts: which limit, how many, and when there is room again. Once a day for each task, a minute after the first one. |
| `workspace.task_off` | agents | AUT-5 | the workspace's owner | on | on | A scheduled task switched itself off, because so many starts in a row were skipped by its limits or failed. Each time. |
| `workspace.task_asks` | agents | AUT-4 | the workspace's owner | on | on | Messages for a scheduled task wait until a person says whether they run, because [its check](start-a-task.md#only-when) was not sure or could not answer. Once an hour for each task, a minute after the first one. |
| `workspace.task_check_failed` | agents | AUT-4 | the workspace's owner | on | on | The check of a scheduled task cannot answer (its script is gone, its model does not answer, its money for the month is used up), and messages are skipped because of that. Once a day for each task. |
| `workspace.transferred` | agents | PLT-07 | the workspace's new owner | on | on | An owner or admin of the organisation gave them a workspace whose owner left. Nothing is sent to somebody who took it over themselves. |
| `quota.warning` | billing | PLT-11 | owners and admins | on | on | At 80% and 100% of a monthly limit, and a final notice past the grace before running workspaces stop ([usage-and-quotas.md](usage-and-quotas.md#warnings-and-stops)); once per period, limit and threshold. |
| `api_token.expiring` | security | PLT-14 | the owner of a personal token; for a service token its creator (while a member) and the owners and admins; for the token of the [company's directory](directory.md) the owners | on | on | Mandatory. Once per token, 7 days before it expires (a token made for 7 days or less, at the next hourly run); a token cannot be extended ([api-tokens.md](api-tokens.md)). |
| `org.suspended` | security | OPS-13 | owners | on | on | Mandatory. Sent when an operator suspends the organisation (`bun run admin suspend --org`, [abuse.md](../runbooks/abuse.md)); says when, never why, and points to support. While suspended the organisation's pages answer 403, so the email is what reaches the owners. |
| `customer_key.locked` | security | CTL-9 | owners | on | on | Mandatory. The key in the organisation's own account at a cloud said no twice, or did not answer for ten minutes, so nobody is let in ([customer-keys.md](customer-keys.md)). Says since when, and what to do in that cloud. It is the one mail that goes out while the organisation is locked; the others wait |
| `git.token_expiring` | security | PLT-06 | owners and admins | on | on | A GitLab or generic connection's token expires within 14 days, then within 3 (the daily `git.token.validate`); once each for each token ([git-hosts.md](git-hosts.md#the-daily-validation)). |
| `git.account_needed` | agents | PRQ-6 | the person | on | on | They link their account at a Git server for commits in their name ([person-git-tokens.md](../security/person-git-tokens.md)): the organisation chose that, or an owner or admin reminds those who have not (at most once a day for each person), or the server takes their access no more. |
| `git.token_invalid` | security | PLT-06 | owners and admins | on | on | The host refused a connection's token (revoked, expired, scopes removed) or its expiry passed; once when it stops working (at most once a day for one token). For a server behind a relay the text says that the relay needs the new token, not Nexgile. |
| `knowledge.connection_ending` | security | SRC-9 | the Owner or Admin who looks after the connection, and the owners | on | on | What a connection to SharePoint, Google Drive, Confluence, Jira or Figma signs in with ends: 30, 14, 7 and 1 day before and on the day, once each (the hourly `knowledge.connections_due`); or it was refused before that, once, after a check found the same ([knowledge.md](../specs/knowledge.md#when-a-person-leaves-and-when-the-sign-in-ends)). |
| `ending.near` | security | END-5 | whoever looks after it; a day before, and once it is over, everybody who may change it; for the client secret of a sign-in the owners | on | on | Something with a last day ends by itself: the client secret of an identity provider, a secret of the organization, of a workspace or of a person, the sign-in of a place to publish to or of a tracker that changes are sent to, the contract for an agent on another platform. 30, 7 and 1 day before and once it is over, once each, from `endings.tell` every 12 hours ([what-ends.md](what-ends.md)). |
| `knowledge.relay_away` | security | SRC-10 | the Owner or Admin who looks after the connection, and the owners | on | on | Nothing was heard for an hour of the relay that reads documents inside the company's network; once for each silence, from `relay.watch` every five minutes ([knowledge-sources.md](../specs/knowledge-sources.md)). |
| `environment.builds_failing` | agents | MCH-4 | who may look after environments (`environment.manage`) | on | on | Two builds of an environment failed one after the other; once until one ends well. New workspaces go on with the version of before ([environments.md](environments.md)). |
| `data.answer` | agents | WIS-5 | who ordered it | on | on | An answer from a database that was asked by the clock ([questions about data](data-questions.md)): the number, the change and whether two ways of counting agree. Its email is encrypted while it waits. |
| `data.answer_missing` | agents | WIS-5 | who ordered it | on | on | There is no such answer, with why: the database is away (once for each time), it has no number, the question cannot be asked any more, or the order stopped. |
| `company_map.changed` | agents | CMP-7 | who uses the entry, or one that rests on it | on | off | An entry of the [company map](company-map-versions.md#who-hears-of-a-change) gives other numbers now, or none: what became of it, where this person uses it, and the two versions. Once for all changes since they were told last, two minutes after the last one or a quarter of an hour after the first; not to whoever decided it, and not about an entry or a place that the person may not see. |
| `company_map.note_asked` | agents | CMP-6 | whoever wrote the note or the term | on | on | Somebody asks whether a [note on a database or a term of Specs](company-map-notes.md#when-two-say-something-else) is still right, because the company map says something else. The same note once a day. The link leads to the entry, for whoever may see it |
| `company_map.note_decided` | agents | CMP-6 | whoever wrote the note or the term, and whoever wrote the entry or is responsible for it | on | off | Somebody decided which of the two is right, or that both are. Nobody hears of an entry that they may not see, and not whoever decided |
| `company_map.number_told` | agents | USE-6 | whoever somebody chose to hear of a [number that they watch](company-map-watched-numbers.md), and the watcher | on | on | The number is not as it should be: under or over its limit, changed a lot, or without a value. The value is there only for people who may ask for the number themselves. In phones' messages and in chats it stands without words |
| `company_map.watch_stopped` | agents | USE-6 | whoever watches the number | on | on | The watch does not go on, and why: the right is gone, the number does not count or means something else, or each person sees their own rows. Also, once, that a source gave no answer |
| `company_map.worse` | agents | PRV-2 | who may approve in the company map, and sees one of the questions | on | on | A new version of the company map, or a new model, answers questions wrong that were right before, so it [does not count](company-map-quality.md#before-something-new-counts): how many of those that the person sees, and no question by its words. Once for each measurement that ends so |
| `company_map.wrong_found` | agents | DRF-5 | who may approve in the company map, and may ask the sources of the answer; not who said it, unless nobody else is there | on | on | Somebody called an answer wrong, and the agent [proposes a change](company-map-wrong-answers.md#decide) or found nothing. Once for each. Nothing of what the person wrote, and not the question |
| `company_map.wrong_answered` | agents | DRF-5 | who said that an answer is wrong | on | off | What became of it: the map is better, the answer was right, or the map stays as it is. Once, and only as long as they may ask its sources |
| `company_map.source_changed` | agents | CMP-8 | who is responsible for the entry; without such a person who approved it; without one of them who may approve | on | on | A source of the company map has changed: entries give no answer any more, wait for a word, or can count again ([the source changed](company-map-changes.md)). One for each person and look at a source, however many entries it is about, and only about entries that the person may see. |
| `company_map.source_repaired` | agents | CMP-8 | the same, without who did it | on | off | Entries that gave no answer after their source had changed give answers again. |
| `machine.away` | agents | MCH-10 | who may look after the organisation's machines | on | on | Nothing was heard of an own machine for ten minutes; once for each absence and at most once an hour, from `machines.watch` every minute. Not of a paused one. What several machines have at the same time is one notice ([own-machines.md](own-machines.md#when-something-is-wrong)). |
| `machine.disk_full` | agents | MCH-10 | the same | on | on | More than 85 % of its disk is in use; again only after it was under 80 %. |
| `machine.outdated` | agents | MCH-10 | the same | on | on | The program there is older than what the platform works with; once until a newer one ran. |
| `sso.break_glass_used` | security | PLT-18 | the other owners | on | on | An owner reached the organisation without its enforced identity provider (the default sign-in, or a personal API token); once per session or token ([single-sign-on.md](single-sign-on.md#enforcement)). |
| `sso.certificate_expiring` | security | PLT-18 | owners | on | on | The signing certificate of the organisation's SAML identity provider (the one that expires last) does so within 30 days, then within 7; once each, from the daily `sso.certificates.check` ([single-sign-on.md](single-sign-on.md#certificates)). |
| `ai.connection_failing` | agents | QAL-1 | owners and admins | on | on | A shared AI connection of the organisation stopped working and does not start again by itself: the provider refuses the key, reports a billing problem, no longer offers the model, or its data policy refuses the requests. Once, then once a week while it lasts, and again when a connection that was repaired stops anew ([organisation-ai.md](organisation-ai.md#when-a-shared-connection-fails)). |
| `browser.sign_in_stopped` | agents | SHW-9 | owners and admins | on | on | A [sign-in of the browser](browser-sign-ins.md) that holds for the whole organisation needs a person: signing in again with its test account went wrong three times, or it has none and the site did not take it any more before its time was over. Once for each of its versions |
| `security.findings.new` | agents | SCN-1 | owners and admins who may open the repository | on | on | Findings came into the [list of security findings](security-findings.md) that are at least as bad as the organisation chose there, or accepted ones are open again because their last day is over. One message for all that came at once. How many there are and how bad the worst is, in the app only; never what they are. |
| `security.finding.assigned` | agents | SCN-1 | whoever is to look after a finding | on | on | Not when they took it themselves. |
| `sso.domain_lapsed` | security | PLT-18 | owners | on | on | A verified domain's TXT record was missing at 7 daily checks in a row, so it is no longer verified and single sign-on no longer applies to its addresses; once when it lapses ([single-sign-on.md](single-sign-on.md)). |
| `billing.payment_failed` | billing | PLT-16 | owners | on | on | Mandatory. When a subscription becomes past due, and again 2 days before its grace ends; the organisation then moves to the default plan ([billing.md](billing.md#mapping)). Once per past-due spell. |
| `workspace.retention_warning` | agents | OPS-07 | the workspace's owner | on | on | Mandatory. A workspace not opened for 60 and 83 days: its volume and snapshots are deleted at 90 days ([privacy-requests.md](../runbooks/privacy-requests.md)). |
| `org.deletion_scheduled` | security | OPS-07 | owners | off | on | Mandatory, email only, and sent although the organisation is deleted: when its data goes, with the link to restore it until then (`/o/<slug>/settings/data#restore=<orgId>`). |
| `privacy.breach_notice` | security | OPS-07 | owners | on | on | Mandatory, and sent to an organisation in its deletion grace period too. An operator sends it when a security incident affected the organisation's data (`bun run admin breach-notice`, [data-breach.md](../runbooks/data-breach.md)): the incident's reference, when it was found and the kinds of data; the details follow from support. Once per incident and organisation. |
| `skills.version.waits` | organization | SAG-03 | owners and admins, but not the person who published it | on | on | A version of a skill waits for a review in the [Skills library](../specs/skills-library.md#who-is-told). Once a day for each skill while nobody has decided. |
| `skills.version.decided` | organization | SAG-03 | the person who published the version | on | off | Somebody else approved or rejected it. |
| `studio.library.waits` | agents | LIB-2 | everybody who may approve it and wrote nothing in it, in the [unit](../agents/units.md) to which it belongs; for the app store nobody when whoever put it in may approve it themselves | on | on | A version of a [skill](../agents/skills.md) or of a [decision table](../agents/decision-tables.md) of the library, or a project for the [app store](../agents/app-store.md), waits for a second person. Once a day for each, however often it changes, and one message for all skills that came in together. Not by email when somebody has decided in the meantime. |
| `studio.library.decided` | agents | LIB-2 | everybody who wrote in the version; for the app store whoever put it in | on | on | Batched. Somebody approved or refused it. The reason is read on its page. One message for all that one press decided. |
| `studio.proposal.waits` | agents | EVA-4 | everybody who may approve entries in the project and sees it, but not whoever wrote or proposed it | on | on | Cases of real runs that would be tests of a project ([test sets](../agents/test-sets.md)), or a [judge that is a program](../agents/judges.md#a-program-of-your-own) for the library, wait for a second person. Once a day for each. |
| `studio.proposal.decided` | agents | EVA-4 | whoever proposed the cases or wrote in the judge, when they can see the project | on | on | Batched. Somebody accepted or approved it, or said no. |
| `studio.access.let_in` | agents | ORG-1 | everybody who manages the project of Studio, up to 50, but not the person who did it | on | on | An Owner or Admin gave themselves access to a project that was shut to them ([members of a project](../agents/project-members.md)). |
| `studio.lock.asked` | agents | ORG-4 | the person who locked it; when they cannot unlock any more, everybody who can, up to 50 | on | on | Somebody asks to unlock a project of Studio, a folder or a file ([locks](../agents/project-locks.md)). Once for each person and lock. |
| `studio.note.named` | agents | FLW-8 | whoever the note or the answer names, up to 50, when they can see the project, but not the person who wrote it | on | on | A note on the picture of a workflow names them for the first time ([notes](../agents/notes.md)). Its words are not in the notice. Several within ten minutes come as one email. |
| `studio.agents.nobody` | agents | LIB-1 | owners and admins, and who looks after a project of some people | on | on | Batched. Somebody who answered for agents has left: how many agents, each person only of those that they see ([agents-list.md](../agents/agents-list.md)). |
| `studio.unit.no_administrator` | agents | ORG-3 | the administrators of the nearest unit above, or the owners and admins | on | on | Batched. The last administrator of a [unit](../agents/units.md) has left or gave it up. |
| `studio.answer.not_right` | agents | DAT-6 | whoever answers for the meaning of the number or the table in the business map, or where that is nobody, those who may approve entries in the project, but not the person who said it | on | on | Somebody tried an agent in Studio and says that its answer was not right ([was that right?](../agents/questions.md#was-that-right)). Neither the question nor what the person wrote is in the notice. Several within ten minutes come as one email. |
| `studio.lock.ended` | agents | ORG-4 | everybody who asked for it, and the person who locked it, but not the person who did it | on | on | Somebody unlocked it. |
| `studio.given.decided` | agents | LIB-4 | whoever sent the project; the owners and admins too when it was taken down | on | on | Somebody at Nexgile let every organisation see a project of the organisation, refused it, or took it down ([projects for other organisations](../agents/given-projects.md)). The reason is read on its page. |
| `studio.given.ended` | agents | LIB-4 | the people who manage the project that was made from it, up to 20 | on | on | A project of another organisation was taken back, from which one here was made. That one stays as it is. |
| `studio.given.answered` | agents | LIB-4 | the person who reported it | on | on | Somebody at Nexgile answered what they had reported about a project of another organisation. |
| `studio.given.waits` | agents | LIB-4 | the addresses of `STUDIO_GIVEN_CHECKERS` | off | on | Mandatory, email only. A project waits for the check at Nexgile, or somebody reported one ([for the people who check](../agents/given-projects-operators.md)). |
| `studio.finding.critical` | agents | EVA-8 | whoever looks after the finding, else the owner of the agent, else whoever made its project, else the project's managers or the owners and admins; and whoever wants to hear of all agents | on | on | An agent makes a critical mistake, or one became critical or came back ([improve.md](../agents/improve.md#messages)). Which agent, what kind and how often; never the sentence of the finding, and nothing out of a case. One for each agent and look. |
| `studio.finding.back` | agents | EVA-8 | the same | on | on | A mistake that was repaired is there again, and is not critical. |
| `studio.finding.given` | agents | EVA-8 | the person who is given it | on | on | Batched. Not when they took it themselves. |
| `studio.findings.digest` | agents | EVA-8 | whoever looks after findings, or wants to hear of all agents | off | on | Everything new, proposals that wait and what is late, in one message a day or a week for all agents, at the hour that the person chose ([improve.md](../agents/improve.md#messages)). |
| `specs.drift.differences_waiting` | specs | DFT-1, DFT-5 | the person who looks after a difference between code and documents or was asked about it, whoever is asked too when nobody answers, and the project's Owners and Admins when nobody looks after it | on | on | At most one for each person and day of an organisation, with the number of all that waits for them, also in their other projects ([who is asked](../specs/drift-checks.md#who-is-asked)). |
| `specs.drift.person_left` | specs | DFT-5 | the project's Owners and Admins | on | on | Somebody who looked after differences or pages left the project or may not decide any more: how many there were. Once for each person who left. |
| `specs.repositories.unread` | specs | QAL-2 | the Owners and Admins of the projects that use the repository, those of the organisation among them, but not the person who removed the connection in Nexgile | on | on | Nexgile cannot read a repository any more: the GitHub App was suspended, uninstalled or taken from it, it was deleted, or its connection was removed. Ten minutes later, when it still cannot be read; one for each person and end, with how many repositories and projects, never their names. Who may give the access again is led to Settings, Git, the others to the project's repositories. A refused token is `git.token_invalid`. |

The other `specs.*` types are added by SPC-04, SPC-05, SPC-07 and SPC-10 with the rows they are about; those products send
them through `SpecsNotifier` (`producers.ts`), which refuses any other type.

`packages/platform-client` exports the public part of the catalogue (type, category, defaults, mandatory, title key)
as `NOTIFICATION_TYPES_PUBLIC` for the web app's settings page. It is generated: after changing the catalogue, run

```bash
bun apps/platform-api/scripts/notification-types.ts
```

`catalogue.test.ts` fails when the generated file is out of date (`--check` does the same from the command line). The one of the web app
fails for a new type that does not say which switch its part has: the settings page lists a type only where that switch is on.

### Adding a type

1. Add it to `NOTIFICATION_TYPES` with its payload schema, `category`, `owner` (the issue that sends it) and
   `defaults`. Use `resource` when the people to tell are those who may do an action on a resource (PLT-04's
   catalogue of actions), `batch` when a burst of them should become one email, `mandatory` only for an email a person
   must get (security, an invitation), and `push` when it should also come on phones and computers: `waits` only when somebody has
   to do something, because it is the kind that is on for everybody and may ring at once.
2. Add `web.notifications.types.<type>.title` to en.json and run `bun run sort-locales`.
3. Regenerate `NOTIFICATION_TYPES_PUBLIC` (above).
4. Call `notify()` in the transaction of the event (below).

## Sending one

```ts
await deps.notifier.notify(tx, {
  type: 'workspace.failed',
  orgId: tx.orgId,
  recipients: [ownerUserId, ...adminIds], // or { resource: { type, id, orgId } }, or { email } for an invitation
  payload: { workspaceId, workspaceName, reason },
  actorId: null, // the person who caused it is never told about it
  dedupeKey: `workspace.failed:${workspaceId}:${at.toISOString()}`,
})
```

`notify()` runs in the caller's organisation transaction (`OrgTx`), so the notification exists if and only if the
event does. In that transaction it:

1. checks the payload against the type's schema (a wrong payload throws: it is a bug in the caller);
2. works out the recipients: a list of user ids keeps only members of the organisation; `{ resource }` takes the
   members that PLT-04's authorizer allows the type's action on that resource; `{ email }` is refused unless the type
   allows an address. The actor is removed;
3. for each recipient, reads their switches (below) and writes an in-app row when in-app is on, and an outbox row for
   their verified address when email is on. Batched types wait in the outbox for 10 minutes, so the email can become a
   digest;
4. tells listeners with `pg_notify('notifications', '<user id>:<notification id>')` when the transaction commits.

The `dedupeKey` makes a repeat a no-op: a runner that sends the same event twice, or a retried request, notifies once
(`unique (user_id, dedupe_key)` on `notifications`, and on the outbox per address and template). With `renews: true` a message with a
key that was used says all that the one before says, and more ("3 differences wait for you" after "2 …"): it takes that one's place in the
app, unread and at the top, and the one before is archived. It sends no second email. The web app then reads its list again
(`RENEWED_TYPES` in `apps/web/src/notifications/inbox-store.ts`: a type that renews belongs there too). As a function, `renews` decides by the
type of the one before and whether it was read: a second answer to a comment within 5 minutes is told of again when the person has read the first.
`outdates` names what the new message makes old whatever its key: the unread ones of some types with the same value in their payload are archived,
so a comment thread has one line in the inbox.

Sensitive data (an invitation's accept link) is encrypted in the outbox with the organisation's key (PLT-08,
`encryptForOrg`, additional data `email-outbox` and the outbox row's id); the rest of the outbox row holds no secret.

Tests use `recordingNotifier()` from `notify.ts`, which records what was sent instead of writing it.

## Preferences

Each person has a switch per type and channel (`in_app`, `email`, and `push` for the types with a kind of message on phones), for every organisation at once or for one
organisation. For a notification in organisation O, the switch that counts is, in order:

1. what O has fixed for this type and channel (`notification_rules`): it is on for whoever the type goes to, whatever they chose. Only the
   four types `studio.findings.*` can be fixed today, on the page of the findings ([improve.md](../agents/improve.md#messages));
2. the person's switch for O;
3. their switch for every organisation;
4. the type's default.

A mandatory type's email is always sent; its in-app switch works as usual. Switches live in
`notification_preferences` (`org_id` null for every organisation); a person reads and writes only their own, and a
switch for an organisation they are not a member of is refused as not found. Every change is audited as
`notification.preferences_changed` in the organisation it applies to (on the platform chain for an
every-organisation switch).

## The in-app API

Session only (pages of the web app), CSRF on writes. Reads are limited to 120 a minute per person, writes to 60.

| Route | What it does |
|---|---|
| `GET /api/v1/me/notifications?limit=&cursor=&unreadOnly=true&orgId=` | The person's notifications, newest first, not archived; `nextCursor` for the next page. |
| `GET /api/v1/me/notifications/unread-count?orgId=` | Unread and not archived, capped at 1000. |
| `POST /api/v1/me/notifications/read` | `{ ids: [...] }` or `{ all: true, orgId? }`: marks them read; returns how many changed. |
| `POST /api/v1/me/notifications/:id/archive` | Hides one; another person's id is not found. |
| `GET /api/v1/me/notification-preferences` | The person's switches, and `heldBackAddress` while no email goes to their address ([An email that never arrives](#an-email-that-never-arrives)). |
| `PUT /api/v1/me/notification-preferences` | `{ items: [{ orgId, type, channel, enabled }] }`: sets switches and returns them all. Turning off a mandatory email, or an unknown type, is refused naming the item. |
| `DELETE /api/v1/me/notification-preferences?orgId=` | Removes the person's switches of that organisation (WEB-15's "Reset to my default"), so it follows their switches for every organisation again; returns them all. Another organisation's id is not found. |
| `POST /api/v1/me/notification-preferences/email-again` | Emails go to the person's address again; three times a day. |

Each item has its type, organisation, time, read time, the actor (id and name at the time), the resource it is about
and its payload. Rows are protected by row-level security twice over: the organisation's policy and a policy that
only lets a person see their own rows.

**What a person cannot open any more is not listed or counted.** That is what belongs to an organisation they left, to a
project of Studio that is shut to them, and to a private project of Specs on which they have no role and no part. A
document of such a project that is shared with them they can open, so its notices stay as long as it is shared. The
emails are checked in the same way before each is sent. Nothing is deleted: somebody who comes back finds them again. A
type without a `resource` is also for people without a role on the project (a question set, a deputy), so it stays.

**The name of the thing.** A payload holds keys and never a title. The list and the stream add `name`, what a work item, an open
point, a bug, a test case, a change request, a theme or the spec of a document is called now (`names.ts`), read each time with
the person's own rights. Whoever sees a part of a project only, and a guest, get none. Emails go without it.
A notice about a comment has `comment` too, the first line of the comment that began the thread, so that answers to two questions in
one document can be told apart. The inbox and the bell's list show it; an alert that pops up does not, since others may see the screen.

**Read by opening the page.** The web app marks a notice read once the page that its link opens was in front of the person for
1.5 seconds, however they came there; one about a comment, once its thread was opened (`apps/web/src/notifications/visited.ts`).
A notice that comes while its page is on the screen stays unread. One about a comment thread that the person has open as far as its last
comment is read at once and shows no toast (`isThreadInView` in `apps/web/src/specs/comments/read-event.ts`).

**When very much comes at once**, as when a hundred agents finish within a minute, the web app shows three toasts at most. With
more, those that only say that something is over go, and one says how many notifications are unread and leads to the inbox, which has
them all; the newest two that wait for the person (an agent asks, a budget is used up) stay beside it. What the page in front of the
person says already is marked read in calls of up to 100 (`apps/web/src/notifications/many-at-once.ts`). A tab in the background tells the
desktop instead: three in ten seconds have a browser notification of their own, and one says how many are unread and leads to the
inbox. So whoever opens their computer in the morning is not shown each one of the night.

**The page is open already.** A link to the page that the person is on changes only the query of the address, so nothing is drawn anew. What goes
to a place that an address names (a comment thread, a suggestion) hears of such a link with `onLinkWithin()` of the web app's router.

**Several things at once.** A bulk edit sends through `tellTogether()` (`together.ts`): each person hears of the same news once,
with the first thing and `more`, the number of the others.

## Tables

| Table | What it holds |
|---|---|
| `notifications` | One row per person per notification: type, payload, actor, resource, read and archive times, dedupe key. |
| `notification_preferences` | The switches. |
| `notification_rules` | The ways that an organisation has fixed for a type, with who did it and when. |
| `email_outbox` | Emails to send and sent, one per address and template: status, attempts, the last error, the provider's message id; insert and read only for the app role (the `email.send` job updates them). |
| `email_suppressions` | Addresses that must not get email (a hard bounce, a complaint). Global: the app role has no access. |
| `push_…` | Five tables of the messages on phones and computers ([on-the-phone.md](on-the-phone.md#what-is-kept)). |

## Email

### How an email is sent

`notify()` only queues: an `email_outbox` row per address, in the event's transaction. The worker's `email.send` job
(every 5 seconds) sends them. Each run claims ten due rows at a time (`for update skip locked`, with a lease of five
minutes) and for each, after it has made sure that no other run has taken the row since:

1. **Checks it again.** The address is not on the suppression list. For a person: they are still a member of the
   organisation, the address is still their verified primary address, email is still on for the type (their
   switches as they are now), and they may still see the resource (`workspace.connect` for the thread types). For an
   invitation: it is still open, with the same token (a resend makes a new token and a new email; the old one is not
   sent). A row that fails a check ends `cancelled` with the reason in `last_error` (`not_a_member`,
   `address_changed`, `address_not_verified`, `email_turned_off`, `no_access`, `invitation_closed`,
   `invitation_resent`, `organization_deleted`), or `suppressed`.
2. **Applies the limits** (below).
3. **Takes a digest** for a batched row: every pending batched row of the same person and organisation joins it.
4. **Renders** the email now (so it shows the organisation's current name and detail setting), and hands it to the
   provider with the outbox id as the idempotency key. A send may take four minutes: a mail server looks for viruses
   and spam before it says yes, and whoever goes away before that has to send the email again, and the person has it
   twice. The job has a quarter of the worker's places at most, so a slow mail server holds up no other job.
5. **Records the result.** Sent: `sent`, the provider's message id, and the data cleared. `EmailPermanentError`:
   `failed` (a `bounced` one also suppresses the address). Anything else (`EmailTransientError`, a timeout, a
   database error): back to `pending` after PLT-02's backoff, `min(2^attempts × 10 s, 1 h)` (or the provider's own
   wait), and `failed` after 32 attempts, which is about a day: a mail server that is away for the night loses no
   email.

A row of a kind that this release does not know comes from a newer one: both run side by side during an update, and the
older one runs alone after a step back. It goes back to `pending` for five minutes, without an attempt that counts, until
a release that knows it takes it. After a day it ends `failed` (`unknown template …`). A field that a newer release added
to a kind that this one knows is left out (`keptPayload`), and the message goes out as this release words it.

A worker that dies after the provider accepted a message leaves the row `sending`; when its lease ends another run
claims it and sends it again with the same idempotency key, so the provider (or, for SMTP, the `Message-ID`
`<outbox id>@<sender's domain>`) can recognise the second copy.

Each attempt logs `email_send` with the outbox id, template, provider, attempt and result, never the address or the
content. To answer "I never got the email", through the system connection:

```sql
select id, template, status, attempts, last_error, created_at, sent_at, provider_message_id
from email_outbox where user_id = '<user id>' order by created_at desc limit 20;
```

and the `email_send` lines of that outbox id.

### Templates

One template per type in `email/templates/index.ts`, on one layout (`layout.ts`): a heading, paragraphs, one button,
and a footer that says why the email was sent, with a link to the notification settings
(`/account/notifications`, WEB-15) for a person's email. The strings are in en.json under
`web.notifications.email.<type>.*` (and `web.notifications.email.layout.*`, `.roles.*`, `.digest.*`); the HTML part
translates with `tHtml`, which escapes every value (`& < > " '`), the text part with `t`.

- Every link goes through `link()`, which accepts only `PLATFORM_PUBLIC_URL`'s origin and throws for anything else.
  The links are the paths WEB-15's link registry gives each type: the thread types open
  `/o/<slug>/agents/w/<workspace>?route=projects%2Fproject%2F<project>&thread=<thread>`, which opens the thread beside its
  project's chat (the workspace page when the payload has no project), `workspace.failed` the workspace page,
  `member.joined` `/o/<slug>/settings/members`, a digest `/inbox`, and the invitation PLT-04's `acceptUrl`.
- A link works as long as what it names is there. An organisation's [older URL name](organisations-and-roles.md#organisations-and-slugs)
  leads on for a year, and a sign that a chat or a mail left behind the link is taken off (`apps/web/src/shell/sent-link.ts`). A
  workstream, a scheduled task, a chat or a thread that somebody deleted since is said to be no longer there, where it would have opened.
- No remote image, no tracking pixel, no rewritten link.
- The layout is made for the mail programs that read little of a style: the classic Outlook on Windows draws with Word,
  which knows neither a greatest width nor room around a link. So the text stands in a table of 560 points for it, and
  the button is the cell of a table (`inMailWidth` and `mailButton` in `packages/agent-spec/src/mails/form.ts`; the
  emails of the Runtime and the designs of Studio use the same two). Every other program gets a width that fits a
  telephone. Before the heading stands the first sentence, hidden: lists of emails show it beside the subject.
- People press Reply under "Anna asks you ...", and think that Anna gets it. So the first line of every footer says who gets
  a reply: nobody, or the mailbox of `PLATFORM_EMAIL_REPLY_TO`, and never the people whom the email names.
- `Auto-Submitted` and `X-Auto-Response-Suppress` say that a program wrote the email, so nobody's holiday reply comes back.
- A name or a title leads nowhere. A mail program makes a link of everything that looks like an address, so an
  organisation called "Claim at shop.example" could send strangers there with an invitation. `asRead` in `layout.ts`
  puts a sign without a width (U+200C) in front of each dot of such an address, and leaves out signs that nobody
  sees. A verified domain (`domain`, `host`) stays as it is, so that it can be copied.
- Whoever works for several organisations, as a member or as a guest, reads in the sender's name which one writes: `"Acme
  via Nexgile" <no-reply@…>` (`several-places.ts`). The subject of most emails names a thing and no organisation ("OP-12 is
  overdue"). A message on their phone ends with the name of the organisation, unless it shows **Only that something
  waits**. Their personal space says so itself, and a name that could be taken for an address is never a sender's.
  For a rule in a mail program, every email to a person has the organisation's URL name in the header
  `X-Nexgile-Organisation`.
- The subject is one line of at most 120 characters; CR, LF and every other control character are removed from
  every header value.
- An organisation whose `settings.notifications.emailDetail` is `minimal` gets emails without thread titles (the
  default is `full`). There is no route to change it yet (an owner's settings page is WEB-07's).
- `templates.test.ts` renders every type with sample data and checks that every key it uses is in en.json and that
  no email string there is unused.

To look at them:

```bash
cd apps/platform-api && bun scripts/emails.ts preview --all
```

writes `.data/email-preview/<type>.html` and `.txt` (and `digest.*`) with sample data. Open the HTML in a browser.

### Digests

A batched type (`company_map.watch_stopped`, `member.joined`, `join_request.made`, `role_request.made`, `thread.finished`, `thread.turn_finished`, `specs.comment.replied`,
`specs.suggestion.decided`, `specs.suggestion.proposed`, `specs.work_item.assigned`, `specs.open_point.assigned`, `specs.test_case.assigned`,
`specs.test_bug.assigned`, `studio.agents.nobody`, `studio.answer.not_right`, `studio.finding.given`, `studio.library.decided`, `studio.note.named`, `studio.promotion.decided`, `studio.proposal.decided`, `studio.release.decided`, `studio.rules.decided`,
`studio.unit.no_administrator`) waits 10 minutes in the outbox. When the
first of a person's batched rows in an organisation is due, every pending batched row of that person and organisation
goes out with it as one email: the first 20 (oldest first) listed by their subjects, with the document where one is
about a document, each with its link, then "and N more", and a link
to the inbox.
The other rows end `sent` with `sent_with` set to the row that carried them.

### Limits

| Limit | What happens over it |
|---|---|
| 3 invitation emails to one address a day, members', guests' and handed-over steps of a setup together | The fourth ends `cancelled` (`daily_invitation_limit`). Whoever invites is told that no email goes out and sends the link themselves. |
| 20 emails to one person an hour (mandatory types excepted) | The email joins the person's next digest, sent when the hour of the first of the 20 ends. The local stack lets through 10,000 (`PLATFORM_EMAIL_MAX_PER_PERSON_HOUR`), since its browser tests share a few test people. |
| 1,000 emails from one organisation an hour | The email waits until the hour of the first of the 1,000 ends. |
| `PLATFORM_EMAIL_MAX_PER_MINUTE` (default 600) for the deployment | The rest wait for the next minute. |

A digest counts as one email. With the `memory` provider, 10,000 emails for 1,000 people in 10 organisations drain at
the default limits in the time `email-outbox.integration.ts` prints (the fake clock moves a minute a run).

### Providers

`PLATFORM_EMAIL_PROVIDER` ([platform-api.md](platform-api.md), "Configuration"):

- `log` (development, platform-api alone): each email is a `multipart/alternative` file
  `apps/platform-api/.data/emails/<time>-<outbox id>.eml`; the text part is plain UTF-8, so a link can be copied from
  it. `ls -t apps/platform-api/.data/emails/ | head -1` names the newest; any mail program opens it.
- `memory` (tests): keeps the emails in the process (`MemoryEmailProvider`).
- `smtp`: `PLATFORM_SMTP_URL` with `nodemailer` (MIT-0, pinned in `apps/platform-api/package.json`). The local stack
  sends to Mailpit (`smtp://127.0.0.1:1025`); open `http://localhost:8025` to read them. Outside development and test
  TLS is required (`smtps://`, or `smtp://…?requireTLS=true`). A 5xx answer is a permanent failure (`invalid_address`
  for the 5.1.x mailbox codes, `rejected` otherwise); a 4xx answer, a connection error or a timeout is transient. So is
  a no to the login (530, 534, 535, 538) or to the sender (Microsoft's 5.7.60 and 5.2.252): that is a fault of the
  settings, and the emails that wait go out after the repair.
  `production` accepts only `smtp` and `none`.
- `none`: an installation of its own [without a mail server](single-customer.md#without-a-mail-server). No email is
  put into `email_outbox`, so none waits, and whatever asks for one says that none goes out. The same happens while
  an administrator has the outgoing connection `mail` switched off.

#### A mailbox of Microsoft 365

Microsoft ends the sign-in with a password for programs that send emails: it is switched off
[by default from the end of January 2027](https://techcommunity.microsoft.com/blog/exchange/exchange-online-smtp-auth-basic-authentication-deprecation-timeline/4489835),
and an administrator can switch it on again for a time. From then on a password is answered with
`535 5.7.139 Authentication unsuccessful, basic authentication is disabled`. The platform can sign in as an application of
your company instead. An administrator does steps 1 to 4 of
[A mailbox of Microsoft 365](../agents/approvals.md#a-mailbox-of-microsoft-365) once, which are the same for the Agent
Runtime. Then set:

```sh
PLATFORM_SMTP_URL=smtp://agents%40example.com@smtp.office365.com:587?requireTLS=true   # the mailbox, and no password
PLATFORM_SMTP_MICROSOFT_TENANT=example.onmicrosoft.com
PLATFORM_SMTP_MICROSOFT_CLIENT_ID=00000000-0000-0000-0000-000000000000
PLATFORM_SMTP_MICROSOFT_CLIENT_SECRET=…   # its value, not the id beside it. Or a certificate, or the token of a pod (platform-api.md)
PLATFORM_EMAIL_FROM="Agents <agents@example.com>"   # another address than the mailbox needs the right SendAs
```

- The platform asks `login.microsoftonline.com` for a token, which lasts about an hour, and keeps it in memory only. A
  token that the mail server does not take is asked for once more.
- While there is no token, or the mailbox does not let the application in, emails wait as for a mail server that is away.
  `last_error` of the row in `email_outbox`, and the log line of a sign-in code, say why: `No sign-in to the mailbox at
  Microsoft 365: The app's secret has expired. (AADSTS7000222)`.
- A secret ends after two years at most. Write its day into the calendar of whoever looks after the platform.
- Built with Microsoft's pages of 1 January 2027, and tested against a made-up mail server and a made-up sign-in. It was
  not tried at Microsoft 365 itself.

The `EmailProvider` contract (`email/provider.ts`), for the HTTPS API adapter of the provider chosen under D9:

```ts
interface EmailProvider {
  readonly name: string
  send(msg: EmailMessage, signal: AbortSignal): Promise<{ providerMessageId: string }>
  close?(): Promise<void>
}
```

- Send `msg.idempotencyKey` (the outbox id) as the provider's idempotency key, so a second send of the same row is
  one message.
- Pass `msg.headers` unchanged (`List-Unsubscribe` and `List-Unsubscribe-Post` must keep their exact values).
- Throw `EmailPermanentError(kind)` when the provider refuses the message for good (`invalid_address`, `rejected`,
  `bounced`), `EmailTransientError(message, retryAfterSeconds?)` when it may work later; never put the address or
  the content in the message.
- Honour `signal` (four minutes, `EMAIL_SEND_TIMEOUT_MS`).
- Throw `EmailUnansweredError` when the provider has the whole message and gives no answer. The job sends it again later;
  a page on which somebody waits (the sign-in code, the code for an address, the test email of a design) goes on,
  because the email has most likely gone out.
- Its bounce and complaint webhook must check the provider's signature before calling
  `recordEmailEvent({ db, auditSink }, { type, address, providerMessageId })`.

### Suppressions

`email_suppressions` holds the SHA-256 of each lower-cased address that must not get email, with the reason
(`bounce`, `complaint`, or `unsubscribed_all` from before "all emails" meant one organisation, which holds back no
mandatory email). A queued email to such an address ends `suppressed`. It is global: only
`Db.system('email.send')` reaches it. Until D9's adapter reports bounces itself, an operator records one the provider
reported:

```bash
cd apps/platform-api && bun scripts/emails.ts suppress <address> --reason bounce
```

and removes an address again with `bun scripts/emails.ts unsuppress <address>`. Each change is audited on the
platform chain (`email.suppressed`, `email.unsuppressed`) with the address hash as the target, never the address.

### An email that never arrives

An email can come back, be refused, or stay here because the address is on the list above. Whoever waits for its effect reads that in the app:

- **Who invited somebody.** `notArrived` stands with an invitation of a member, a guest's invitation and a step of the setup that was handed
  over, when the newest email of it ended `failed` or `suppressed`, or stayed here because the address had three that day
  (`email/not-arrived.ts`). The lists say so in red, and that "Resend" also gives the link, to send it another way. A new link counts for
  itself: while its email waits to go out, nothing is said. What is older than 30 days is no longer known.
- **The person themselves.** After an email to them came back or was marked as spam, nothing goes there any more, also nothing that
  they have switched on. The bell says so (`emailIsHeldBack`, with the first page of the list) and leads to their notification settings,
  where "Send emails there again" takes the address from the list. That works three times a day for each person: each email that comes back counts
  against all that we send. If the next one comes back too, it stands there again. Whoever unsubscribed from all emails did so
  themselves and reads nothing of it.

An email that the mail server took and that comes back an hour later is known only when the provider or an operator reports it. What the
Runtime does about its own emails is in [Approvals](../agents/approvals.md#when-an-email-reaches-somebody-never).

## Retention

A notification does not outlive what it is about: when a project, a spec, a document or a work item of Specs is deleted for good,
`specs.purge` deletes the notifications about it in the same step (`specs/purged-notices.ts`): what decides whether somebody may read them went with the thing.

The daily `notifications.retention` job deletes notifications older than 90 days and sent, failed, cancelled and
suppressed outbox rows older than 30 days (`to_address` is personal data). An outbox row still unsent after 7 days
ends `cancelled` (`expired`), and every row's `data` and `data_encrypted` are cleared after 7 days at the latest (at
once when it is sent). Suppressions are kept until an operator removes them or the person
turns email back on.

## Metrics

| Metric | What it counts |
|---|---|
| `notifications_created_total{type}` | In-app notifications written. |
| `emails_sent_total{template,result}` | Send attempts by result: `sent`, `retry`, `failed`, `suppressed`, `cancelled`, `deferred`. |
| `email_outbox_pending` | Rows waiting to be sent (each run of `email.send` sets it). |
| `email_outbox_oldest_seconds` | How long the oldest due row has waited past its send time, 0 when none is due (each run of `email.send` sets it; OPS-08's L9 holds it under 2 minutes). |
| `email_send_seconds` | Time the provider took to accept a message. |
| `email_suppressed_total{reason}` | Addresses added to the suppression list. |
| `notification_streams_open` | Open streams of the instance. |

Suggested alerts (OPS-04): `email_outbox_pending` above 1,000 for 15 minutes (page: the provider is down or the limit
too low); `emails_sent_total{result="failed"}` above 5% of sends over 30 minutes (ticket);
`email_suppressed_total{reason="complaint"}` above 0.1% of sends in a day (ticket: sender reputation).

## Unsubscribe

Every email to a person that is not mandatory carries unsubscribe links signed with `PLATFORM_UNSUBSCRIBE_KEY`
(`unsubscribe-token.ts`: HMAC-SHA256 over the person, the organisation, the scope, the type and an expiry 90 days
out; compared in constant time). The scopes:

- `type`: email of that type in that organisation (a single email's link);
- `digest`: email of every batched type in that organisation (a digest's link);
- `all`: email of every type that is not mandatory, in that organisation. It writes the switches, so the person's
  settings show what is off; another organisation's emails and the mandatory ones still arrive. A type added to the
  catalogue later starts with its default.

Where the links are:

- **The footer** links to WEB-15's page `<PLATFORM_PUBLIC_URL>/unsubscribe#t=<token>` for this email's type or the
  digest, and again for all emails. The token is in the fragment, so it never reaches a server's or CDN's logs. The
  page asks first, using `describe`, then calls the same `POST` with `{ t }` as JSON.
- **The headers**, with an `https` `PLATFORM_PUBLIC_URL`, are RFC 8058's:
  - `List-Unsubscribe: <https://…/api/v1/notifications/unsubscribe?t=…>` (exactly one URI);
  - `List-Unsubscribe-Post: List-Unsubscribe=One-Click`.
  - On an `http` URL (development) the headers are left out, since RFC 8058 requires `https`; the footer links stay.
  - DKIM must sign both headers: the sending domain's DKIM is OPS-02's, and the `smtp` provider passes them through
    unchanged.

The routes are public (no cookie, no session), 30 requests a minute per address:

| Route | What it does |
|---|---|
| `POST /api/v1/notifications/unsubscribe?t=…` | A mail client's one-click request (`multipart/form-data` or `application/x-www-form-urlencoded`, body `List-Unsubscribe=One-Click`), or the page with `{ t }` as JSON; at most 4 KiB. A valid token turns its emails off and answers 200 `{"ok":true}`, also when they were off already, with no redirect and no cookie. A bad or expired token answers 400 and changes nothing. A `GET` answers 405 and changes nothing, so link scanners cannot unsubscribe anyone. Audited `email.unsubscribed` (the person as actor, `via` `one_click` or `page`) when something changed. |
| `POST /api/v1/notifications/unsubscribe/describe` | `{ t }` → `{ orgName, personal?, type, typeTitleKey, scope, expired }`; changes nothing. `personal: true` marks the person's personal space (ADR 0014): the page asks "Stop all emails from your personal space?" and does not show `orgName`. |

**Rotating the key.** Put the old key in `PLATFORM_UNSUBSCRIBE_KEYS_PREVIOUS` (comma-separated) and set a new
`PLATFORM_UNSUBSCRIBE_KEY`. Links signed with the old key keep working; remove it after 90 days, when every link it
signed has expired. The key also seals [signatures](../specs/signatures.md#check-a-signature) (SGN-11): once people sign in an
installation, keep every old key, or a check of the signatures from its time cannot say any more whether their record was
changed. In development and test an unset key is made at each start, so links stop working after a restart
(a warning says so).

## The live stream

`GET /api/v1/me/notifications/stream` (session) is a Server-Sent Events stream of the signed-in person's new
notifications, for WEB-15's bell:

```
retry: 5000

id: 0195d8a3-…
event: unread
data: {"count":3}

id: 0195d8a4-…
event: notification
data: {"id":"0195d8a4-…","orgId":"…","type":"thread.needs_you",…}

: keep-alive
```

- `event: notification` carries the same item as the list (`id:` is the notification id), followed by
  `event: unread` with the count. A comment line comes every 25 seconds.
- A client that reconnects with `Last-Event-ID` first gets up to 100 newer notifications, oldest first. When there are more, `event: resync` follows, so
  the client reads its list anew, and the `id:` of the next `unread` is the newest notification.
  The first `unread` of a stream carries where the stream starts as its `id:`, so a page that was sent nothing yet has something to go on from, too.
- A page that is online again, or whose computer slept, opens the stream again at once: the old one may be dead without a word. The same after
  a minute without a comment line or anything else. Nobody tells the service that a line is dead either, so a page names itself (`?page=<uuid>`),
  and its new stream ends the one that it had before: after five changes of the network the dead ones took every place of the person.
  The event stream of a project in Specs does the same, and its pages read again what they show. Where no stream comes through, its pages ask
  every half minute what changed. A page of a project or of the company map that could not read again after a change, because no server
  answered, does so once there is one.
- `event: resync` means the server may have missed something: the client fetches the list again. The stream itself
  also catches up.
- `event: me` (no data) means that the person is no member of an organisation any more, or that somebody deleted it: the web app reads the session
  again, and the open pages of that organisation close and say so.
- `event: unread` also comes by itself when the person reads or archives something, on whichever device: the bell counts the same everywhere.
- `event: unread` counts every organisation of the person, and the bell shows that of the organisation whose page is open. The difference is what
  is unread in the others: the bell has a dot for it, its menu and the inbox say "Unread in your other organisations: 2", and one press opens the
  inbox of all of them (`/inbox?all`). So nobody who works for several reads "You're all caught up" while another one waits (END-5). It takes no
  question of its own.
- How it works: each instance holds one listener on the `notifications` channel (`Db.listen`) and passes each
  `<user>:<id>` it hears to that person's streams. Each stream reads the row again under the person's own rights, so
  an archived notification, or one of an organisation they left, is not sent.
- The listener is checked every second (a ping of its own). When it is lost, or its connection is replaced, every
  stream gets `event: resync`, and until it works again each stream polls every second.
- Notifications reach the stream in commit order, not id order: an id is taken inside its transaction, and a
  transaction that started later may commit first. A stream therefore remembers the ids it sent (the last 1,000) and
  skips only those, and its catch-up reads from 60 seconds before the newest id it sent, never below where it started.
  So `id:` values are not always increasing; a client keeps the last one it got for `Last-Event-ID` and drops an id it
  has already seen. (Before this, a stream skipped every id below the last one sent: OPS-08's load test L9 lost 4 of
  144 notifications that way at 6 runner events a second.)
- Limits:
  - 5 open streams a person (a sixth answers 429 `rate_limited`, and the bell asks for the unread count at once and then every 60 seconds);
  - 30 new streams a minute a person;
  - `PLATFORM_SSE_MAX` (default 10,000) an instance (then 503 `unavailable`).
- Streams close when the instance shuts down; clients reconnect to another.
- A proxy in front of platform-api must not buffer `text/event-stream` (platform-api sends `X-Accel-Buffering: no`
  and `Cache-Control: no-store`).
- A proxy on the side of the person, such as the one of a company, may hold a stream back all the same. The pages notice it: when
  nothing came after 4 seconds (each stream begins with a line), the bell asks for the unread count every 60 seconds, and the
  chats with an agent in Specs and in Studio ask how their answer is now every second. After 5 minutes they try a stream again
  (`apps/web/src/notifications/stream-way.ts`).

`notification-stream.integration.ts` prints the time from the producing commit to the event (p95 over 100
notifications) and the time to `resync` after the listener's connection is terminated.
