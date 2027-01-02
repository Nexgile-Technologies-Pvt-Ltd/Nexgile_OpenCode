# Feature flags and kill switches

Status: OPS-16 (#494). Code: `apps/platform-api/src/flags/` (registry, evaluation, storage), `src/beta/` (the beta
allow-list and waitlist), `src/admin/cli.ts` (`bun run admin`). Operating them during an incident:
[docs/runbooks/kill-switches.md](../runbooks/kill-switches.md). In which order to turn on the ones of Cowork: [switches.md](switches.md).

Every Cloud and Specs feature that may need to be turned off without a deploy, or turned on for some organisations
first, uses one mechanism in platform-api. The platform's own check is the control; the web app reads the flags only to
hide what would be refused.

For an ordered proposal of which of the 61 Cowork rollout switches to turn on first, for whom, and what to watch, see
[switches-to-turn-on.md](switches-to-turn-on.md).

## What a flag is

A flag is declared once, in `apps/platform-api/src/flags/registry.ts`, and its key is in `FLAG_KEYS`
(`packages/platform-client/src/schemas/flags.ts`):

| Field | Meaning |
|---|---|
| `key` | `cloud.<…>`, `specs.<…>` or `studio.<…>` (decisions D6 and D33), lower case, dots between segments |
| `description` | what it gates, in a sentence an operator understands |
| `owner` | the GitHub handle who removes the flag later and gets its expiry issue |
| `killSwitch` | `true`: meant to stay, defaults on, turned off in an emergency. `false`: a rollout flag that is removed |
| `defaultOn` | the value when no rule decides; a kill switch defaults on |
| `created`, `expires` | `YYYY-MM-DD`; a flag that is not a kill switch expires at most 180 days after `created` |
| `gates` | `routes` (route ids of `ROUTES`: 403 `feature_disabled` with `{ flag }`) and `rpcChannels` (the gateway answers `FEATURE_DISABLED` and does not forward) |
| `enforcedIn` | where code checks it itself (`flags.isEnabled(…)`), besides the gates |

The rules of a flag are stored in `feature_flags` (a global table; only `Db.system('flags')` reads it):

```ts
{ enabled: boolean,                  // false wins over everything
  environments?: ('development' | 'test' | 'staging' | 'production')[],
  denyOrgs?: string[], allowOrgs?: string[], allowUsers?: string[],   // organisation and account ids
  percent?: number,                  // 0 to 100, by organisation
  open?: { everybody?: true, environments?: string[], orgs?: string[] },     // new parts of Studio only, see below
  places?: { [place]: { everybody?: since, orgs?: { [id]: { since, isTry? } } } } }   // connections to other systems only, see below
```

`isEnabled(key, { orgId, userId })` decides in this order: no stored rules gives `defaultOn`; `enabled: false` is off;
an environment not listed is off; a denied organisation is off; an allowed person or organisation is on; `percent` is on
when `sha256(key + ':' + orgId)` modulo 100 is below it (the same organisation always gets the same answer; `percent:
100` is on for everyone, with or without an organisation); otherwise `defaultOn`. It answers from memory in
microseconds and never waits on the database.

**The new parts of Studio** (`studio.gaps.<group>`) have one step more, because an organisation turns them on and off itself
([new-parts.md](../agents/new-parts.md#new-parts-of-an-organisation)). `standing(key, orgId)` says how a part stands before the
organisation says anything: `on` (the steps above say on), `open` (`open` of the rules names the organisation, the environment or
everybody), or `closed`. What the organisation chose is in `org_studio_parts` and counts only for what is not closed: a part that is
`on` is off once they turned it off, and one that is `open` is on once they turned it on. What an organisation began with
([on from the start](../agents/new-parts.md#on-from-the-start)) stands there too (`from_start`), and is `on` for it without a rule. So nothing that an organisation says opens what
Nexgile has closed, and `enabled: false` and `denyOrgs` always win. `holds(key, { orgId })` is for a rule that somebody made with a part,
such as a lock: it holds while the part is on, and also once the organisation turned it off itself.

**Connections to other systems** (`specs.arriving_meetings`, `specs.knowledge_recordings`, `specs.knowledge_mail`, `specs.knowledge_threads`,
`specs.knowledge_connected_sources`) have several systems behind one flag, and each is tried with a real account by itself
([connection-tries.md](../specs/connection-tries.md)). `places` of the rules opens one of them, for organisations or for everybody. The flag is then on
for whoever has one place open, and `isPlaceOn(key, place, { orgId })` says which: whoever adds code that speaks with one system asks that, not
`isEnabled`. `allowOrgs` and `percent` open every place, and `enabled: false`, `environments` and `denyOrgs` close every place. For everybody, by `places` or
by `percent`, a place is opened only with a proof that the code that runs was tried (`requireProofs` of `src/flags/store.ts`).

Every instance reads the rules, and what organisations chose, every 10 s and at once when `bun run admin`, or an Owner or Admin on their page, announces a change on the
`feature_flags` channel, so a change applies everywhere within 30 s even with a lost notification. If the rules cannot be read, each
instance keeps the last ones it read; an instance that never read them uses the defaults (kill switches on).

## Where the flags are enforced

| Where | How |
|---|---|
| HTTP routes | the binder refuses a route in a flag's `gates.routes` with 403 `feature_disabled` and `details.flag`, after the membership check (someone outside the organisation still gets 404) |
| Gateway RPC channels | a call the channel policy allows, on a channel in `gates.rpcChannels`, is answered `{ type: 'response', error: { code: 'FEATURE_DISABLED', message, data: { flag } } }` and not forwarded; these refusals never close the connection |
| Inside the runner | PLT-15's heartbeat answer carries `disabledFeatures`: the keys that are off for the workspace's organisation (RUN-08's `isFeatureDisabled`, for example RUN-06's browser and the scheduler), and `enabledFeatures`: of the features that a runner keeps off until they are opened (`RUNNER_ROLLOUT_FLAGS`, for example `cloud.desktop_screen`), those that are on |
| The first sign-in | `cloud.signup` and `cloud.beta_allowlist` (`src/beta/allowlist.ts`) |
| Starting a runner | `cloud.runner.wake` in `RunnerServices.requestRunning` |
| Spec co-editing | `specs.coediting` in the collaboration ticket route (every ticket `read`) and in each room every 10 s (write connections turn read-only, reason `feature_disabled`), `src/specs/collab/` |
| The web app | `GET /api/v1/orgs/:orgId/flags` (members only) and `GET /api/v1/me/flags` answer one boolean per key, and for an organisation one per place of a connection (`specs.arriving_meetings.zoom_meetings`), loaded when a page needs them and every 60 s; a route row with `flag` shows "This feature is turned off for now." (`web.flags.disabled`) instead of its page. While unsent words stand in a field of the page (`shell/kept-typing.ts`), nothing is taken away from it: the platform refuses the form and its sentence says why, and what is off goes once the words are sent or gone. What the page offers and what it asks the server for follow the flag too, so a person does not find out by a refusal |

The two flag routes never return rules, organisation lists or another organisation's values.

## Adding a flag in a feature issue

1. Add the key to `FLAG_KEYS` and its definition to `FLAGS` in the registry, in the same change as the feature. A
   kill switch: `killSwitch: true`, `defaultOn: true`. A rollout flag: `killSwitch: false`, usually `defaultOn: false`,
   `expires` within 180 days, and the issue that removes it.
2. Gate it:
   - routes: add their ids to `gates.routes` (Specs routes are already gated by `specs.enabled`, which takes every
     route id starting `specs.`, and Studio's by `studio.enabled` with `studio.`; a route of a new part of Studio also
     stands in its group of `STUDIO_GAPS`, [new-parts.md](../agents/new-parts.md#the-switches-of-studio));
   - RPC channels: add the `RPC_CHANNELS` constants to `gates.rpcChannels`;
   - anything else: call `deps.flags.isEnabled('<key>', { orgId, userId })` where the work starts, and name the place in
     `enforcedIn`;
   - inside the runner: read it with `isFeatureDisabled('<key>')` (apps/cloud-runner/src/disabled-features.ts); the
     heartbeat already sends every key that is off.
3. Hide what is off in the web app: a route row's `flag`, or `useFlag('<key>', orgId)` (apps/web/src/shell/flags.ts)
   for a button. `useFlagOffByDefault` answers `'wait'`, `'on'` or `'off'`: compare the answer, it is never a yes or a no by itself.
   Look at the pages that were there before, too: the kinds of messages of a part name its switch in `SWITCHES_OF_KINDS`
   (apps/web/src/notifications/catalogue.ts), its limits in `SWITCH_OF_LIMIT` (apps/web/src/settings/pages/usage-model.ts).
4. Add its section to [kill-switches.md](../runbooks/kill-switches.md): when to use it, the command, what people see,
   what keeps working, how to turn it back on.
5. `bun test ./apps/platform-api/src/flags` checks the owner, the expiry, the gates (every route in `ROUTES`, every
   channel in `channels.ts`) and that the keys match `FLAG_KEYS`.

A weekly workflow (`.github/workflows/flag-expiry.yml`, Mondays 06:41 UTC, script
`apps/platform-api/scripts/flag-expiry.ts`) opens one issue, "Feature flags past their expiry" (label `flags: expired`),
listing the flags past `expires` and assigned to their owners; while it is open each run rewrites it rather than
opening another, and the first run with no flag past its expiry closes it. Run it by hand with `today` set to a later
date to see what a future Monday opens, and `dry_run` to change nothing.

## Changing flags

```bash
bun run admin flags list
bun run admin flags set <key> [--enabled true|false] [--percent <0-100>|none] [--allow-org <slug>] [--deny-org <slug>] \
    [--remove-allow-org <slug>] [--remove-deny-org <slug>] [--environments <env,…>|all] --reason "<text>" --operator <email>
bun run admin flags kill <key> --reason "<text>" --operator <email>
bun run admin flags history [<key>] [--limit <n>]
```

The new parts of Studio have commands of their own, `bun run admin studio parts|open|close`
([the runbook](../runbooks/kill-switches.md#the-new-parts-of-studio)).

A change without `--reason` or `--operator` is refused before anything is read. Each change writes the rules, a
`feature_flag_changes` row (kept a year) and the audit event `admin.flag_changed` in one transaction, then prints a
`flags.changed` log line. Locally the command reads `infra/.env.local` when `DATABASE_URL` is unset (see
[local-stack.md](local-stack.md)); in staging and production it runs as a one-off task of the platform-api image with
the operator role (OPS-02).

## The browser tests with every part on

A browser test turns on its own switch. `NEXGILE_TEST_PARTS=cowork` runs the same tests with every switch `cloud.…` on that is delivered off, but for the
switches that a test is about itself ([how](../../apps/web/e2e/README.md#with-every-part-on)). Run it before a switch is turned on for everybody, and after a part
was built that stands on a page with others. Each night the workflow **Every part on** does it on GitHub ([`docs/ci.md`](../ci.md)).

## The beta allow-list and the waitlist

While `cloud.beta_allowlist` is on, the first sign-in makes an account only when the provider verified the email and
the email or its domain is on the allow-list, or the email has an open invitation into an organisation on the list;
otherwise the callback ends at `/sign-in?error=not_in_beta`, where the web app shows the waitlist form. `POST
/api/v1/waitlist` (public, 5 an hour per address) stores the entry and always answers 202 `{ "status": "received" }`,
so it never says who is listed. Operators manage both with `bun run admin beta …` (each change audited as
`admin.beta_allowlist_changed`); `beta invite --waitlist <id>` allow-lists the address and prints the sign-up link. No
email goes out by itself: the operator sends the link.

Waitlist entries are personal data: OPS-07 lists them in its inventory, deletes entries older than 12 months (or on
request) and includes them in the personal export.

## Observability

- `flags_evaluations_total{key,result}`: evaluations by key and `on`/`off` (no organisation label).
- `flags_kill_switch_changes_total{flag}`: reads that found a kill switch changed (each instance counts its own);
  alert `KillSwitchChanged` (ticket).
- `flags_refresh_failures_total`: failed reads of the rules; alert `FlagRulesUnreadable` (ticket).
- Log lines: `flags.changed` and `beta.changed` (the command), `flags_kill_switch_seen` (each instance),
  `flags_refresh_failed` / `flags_refresh_recovered`, `feature_disabled` (a route or a gateway call refused).
