# Notifications

The control plane tells people about things that happen in their organisations: an invitation, a new member, an
agent that needs them, a workspace that failed. Every notification has a **type** from one catalogue, goes to people
the type allows, and reaches them **in the app** (the bell in the web app), **by email**, or both, as each person
chooses (PLT-12, #488).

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

## Types and defaults

A type is named `<area>.<event>` (lower case, `_` between words). Its title in the app is the en.json key
`web.notifications.types.<type>.title`. Its payload is a strict object: no other keys, and no key that names a token,
a secret, a password or content. A notification says *that* something happened and links to it; it never carries what
an agent said or a credential.

| Type | Category | Sent by | To | In app | Email | Notes |
|---|---|---|---|---|---|---|
| `invitation.received` | organization | PLT-04 | the invited address | off | on | Mandatory: the email cannot be turned off. The only type sent to an address that is not a member. |
| `member.joined` | organization | PLT-04 | owners and admins | on | off | Batched. |
| `thread.needs_you` | agents | PLT-15 | everyone with `workspace.connect` on the workspace | on | on | |
| `thread.failed` | agents | PLT-15 | the same | on | on | |
| `thread.finished` | agents | PLT-15 | the same | on | off | Batched. |
| `thread.turn_finished` | agents | PLT-15 | the same | on | off | Batched. |
| `thread.coordinator_posted` | agents | PLT-15 | the same | on | off | |
| `thread.reminder` | agents | PLT-15 | the same | on | on | |
| `workspace.failed` | agents | PLT-07 | the workspace's owner, and owners and admins | on | on | |

The `specs.*` types are added by SPC-04, SPC-05, SPC-07 and SPC-10 with the rows they are about; those products send
them through `SpecsNotifier` (`producers.ts`), which refuses any other type.

`packages/platform-client` exports the public part of the catalogue (type, category, defaults, mandatory, title key)
as `NOTIFICATION_TYPES_PUBLIC` for the web app's settings page. It is generated: after changing the catalogue, run

```bash
bun apps/platform-api/scripts/notification-types.ts
```

`catalogue.test.ts` fails when the generated file is out of date (`--check` does the same from the command line).

### Adding a type

1. Add it to `NOTIFICATION_TYPES` with its payload schema, `category`, `owner` (the issue that sends it) and
   `defaults`. Use `resource` when the people to tell are those who may do an action on a resource (PLT-04's
   catalogue of actions), `batch` when a burst of them should become one email, `mandatory` only for an email a person
   must get (security, an invitation).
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
(`unique (user_id, dedupe_key)` on `notifications`, and on the outbox per address and template).

Sensitive data (an invitation's accept link) is encrypted in the outbox with the organisation's key (PLT-08,
`encryptForOrg`, additional data `email-outbox` and the outbox row's id); the rest of the outbox row holds no secret.

Tests use `recordingNotifier()` from `notify.ts`, which records what was sent instead of writing it.

## Preferences

Each person has a switch per type and channel (`in_app`, `email`), for every organisation at once or for one
organisation. For a notification in organisation O, the switch that counts is, in order:

1. the person's switch for O;
2. their switch for every organisation;
3. the type's default.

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
| `GET /api/v1/me/notification-preferences` | The person's switches. |
| `PUT /api/v1/me/notification-preferences` | `{ items: [{ orgId, type, channel, enabled }] }`: sets switches and returns them all. Turning off a mandatory email, or an unknown type, is refused naming the item. |

Each item has its type, organisation, time, read time, the actor (id and name at the time), the resource it is about
and its payload. Rows are protected by row-level security twice over: the organisation's policy and a policy that
only lets a person see their own rows.

## Tables

| Table | What it holds |
|---|---|
| `notifications` | One row per person per notification: type, payload, actor, resource, read and archive times, dedupe key. |
| `notification_preferences` | The switches. |
| `email_outbox` | Emails waiting to be sent, one per address and template; insert only for the app role. |
| `email_suppressions` | Addresses that must not get email (a hard bounce, a complaint, an unsubscribe from everything). Global: the app role has no access. |

## Not yet here

Sending the outbox (providers, templates, digests and limits), unsubscribe links and the live stream for the bell
arrive with PLT-12's next milestones and are described here when they land.
