# The GitHub App

The cloud reaches GitHub through one GitHub App per environment (development, staging, production).
An organisation installs the App on its GitHub account, attaches that installation to its Nexgile
organisation, and from then on platform-api lists the installation's repositories, keeps them up to
date from webhooks, and hands out short-lived installation tokens that are narrowed to the
repositories and permissions each caller needs. Nothing GitHub issues (installation tokens, user
tokens, the App's private key, the webhook secret) is ever written to the database, a job payload,
an audit row or a log.

The code is `apps/platform-api/src/modules/git/` (PLT-05). Later issues build on it:
PLT-15 hands `runner` tokens to runners, RUN-03 uses them in the runner, SAG-06 runs the drift check
with `drift_check` tokens, SPC-12, SPC-13 and SPC-09 use their own permission sets, PLT-07 links
workspaces to repositories, PLT-06 adds GitLab and other Git hosts beside GitHub ([git-hosts.md](git-hosts.md)), and WEB-04 builds the "Connect
repository" pages on the routes below.

- [Registering the App](#registering-the-app)
- [Configuration](#configuration)
- [Installing: attaching an installation to an organisation](#installing-attaching-an-installation-to-an-organisation)
- [Detaching](#detaching)
- [Webhooks](#webhooks)
- [Installation tokens](#installation-tokens)
- [Repositories, syncs and branches](#repositories-syncs-and-branches)
- [Rate limits and GitHub being down](#rate-limits-and-github-being-down)
- [The bot identity](#the-bot-identity)
- [Rotating the key and secrets](#rotating-the-key-and-secrets)
- [Running against the fake GitHub](#running-against-the-fake-github)
- [Audit events and metrics](#audit-events-and-metrics)
- [Runbook](#runbook)
- [Decisions](#decisions)

## Registering the App

One App per environment, registered by an owner of the GitHub organisation that will own it
(**Settings → Developer settings → GitHub Apps → New GitHub App** of that organisation). Checked
against GitHub's App settings page and its documentation ("Registering a GitHub App",
"Choosing permissions for a GitHub App", "Webhook events and payloads") on 2026-11-29.

**Who registers which App.**

| Environment | App | Registered by |
|---|---|---|
| Development | Each developer's own test App on their own account, from `infra/dev/github-app-manifest.json` ([local-stack.md](local-stack.md#test-github-app---githubapp)); in tests and the local stack, the fake GitHub's App needs no registration | the developer |
| Staging | `nexgile-staging` (suggested name) under the Nexgile GitHub organisation | an owner of the Nexgile GitHub organisation: **waiting for Aryan to name who** (OPS-10 lists it as a launch blocker) |
| Production | `nexgile` (suggested name) under the Nexgile GitHub organisation | the same owner, after staging |

Its secrets (client secret, private key, webhook secret) go into the hosting's secret manager (OPS-02)
and reach platform-api as the variables of [Configuration](#configuration).

**The registration checklist.**

| Setting | Value | Why |
|---|---|---|
| GitHub App name | `nexgile` (production), `nexgile-staging` | the slug in `https://github.com/apps/<slug>` becomes `GITHUB_APP_SLUG`, and the bot `<slug>[bot]` |
| Homepage URL | `PLATFORM_PUBLIC_URL` | shown on the install page |
| Callback URL | `<PLATFORM_PUBLIC_URL>/api/v1/git/github/callback` (one) | where GitHub sends the person after the install and the user authorization |
| Request user authorization (OAuth) during installation | **on** | the callback gets a `code` whose user token proves the person can see the installation (the ownership proof below). With it on, GitHub's form accepts no setup URL: the person goes to the callback URL instead |
| Expire user authorization tokens | on (GitHub's default) | the user token is used once and dropped |
| Enable Device Flow | off | not used |
| Setup URL, Redirect on update | none (unavailable with the option above) | |
| Webhook | active, URL `<PLATFORM_PUBLIC_URL>/api/v1/webhooks/github`, secret: random, at least 32 bytes (`openssl rand -hex 32`) | installation and repository changes, and the events later issues subscribe to |
| SSL verification | enabled | |
| Where can this GitHub App be installed? | **Any account** | customers install it on their own organisations |

**Repository permissions** (account and organisation permissions: none).

| Permission | Level | Why |
|---|---|---|
| Metadata | read | mandatory; repository listing |
| Contents | read and write | agents clone, commit and push branches (RUN-03); the spec export (SPC-13) |
| Pull requests | read and write | agents open and update pull requests; SPC-12 links them to work items; the [automatic review](automatic-review.md) writes beside the lines (PRQ-1) |
| Issues | read and write | pull request conversation comments go through the issues comments endpoint (GitHub's "Create an issue comment" accepts Issues write or Pull requests write); agents can also work on issues. It can be dropped if no consumer needs issues |
| Checks | read and write | SAG-06 creates and completes the "Nexgile drift check" check run from platform-api (and gets `rerequested`, which GitHub sends only to an App with Checks write), and PRQ-1 the "Nexgile review" one. Runner tokens still get Checks **read** only |
| Commit statuses | read | CI results for agents and SPC-12 |
| Actions | read | agents read workflow runs and logs |
| **Workflows** | **none** | agents cannot change `.github/workflows/`: GitHub refuses a push that touches workflow files without this permission. That is intended: an agent cannot give itself CI secrets or run code in the customer's CI |

What agents can do with these: read and push branches, open, update and comment on pull requests
and issues, read checks, statuses and workflow runs, all only in the repositories a token names.
What they cannot do: change workflows, administer the repository (settings, branch protection,
collaborators, secrets, webhooks, deploy keys), write checks or statuses (so they cannot forge the
drift check or a CI result), merge past branch protection, or reach a repository the installation
was not given.

Our bot may push where the person who works in a session may not. An organisation that wants nobody to do more here than at
GitHub chooses that under Settings, Git: then GitHub is asked about the people before each push
([who sees which repository](repository-rights.md#pushes)).

### Optional permissions

| Permission | Level | Why |
|---|---|---|
| Repository creation | read and write | [Making a repository](../agents/branches.md#make-a-repository) for a project of Studio. It makes repositories in an organisation and gives no right over those that are there, as Administration would |
| Code scanning alerts | read, or read and write | What GitHub's code scanning found, taken into the page Security ([other scanners](other-scanners.md)). Write only for an organisation that wants "no problem" and "accepted" written back there |
| Secret scanning alerts | read, or read and write | The same for the secrets that GitHub found |
| Dependabot alerts | read, or read and write | The same for packages with known weaknesses |
| Deployments | read | A deployment that finished [starts a task](start-a-task.md#events-of-a-git-host) of Cowork. With it, tick the event **Deployment status** too, so that the task starts at once and not at the next look |

GitHub has the permission "Repository creation" since [13 October 2026](https://github.blog/changelog/2026-10-13-github-app-improvements-for-least-privilege-and-management) (GitHub Enterprise Server from 3.24). The App works without any of them, and the page then says which one is missing. An owner of the App adds one under
**Permissions & events**; every organisation that has the App already is asked to accept it, and until then the page names it as missing there. None is in the manifest for a developer's own App, and they stand in `OPTIONAL_PERMISSIONS` of `permission-sets.ts`. The set
`repository_create` holds the first, for platform-api alone and for one call. Deployments is asked for by the look at a repository for tasks alone, one call at a time. The other three are in no set: the reading of GitHub's alerts asks for one of them at a time, to read, and to write only for the one call
that closes an alert or opens it again. No runner and no agent gets any of them.

**Events** (subscribe to these; the App receives `installation` and `installation_repositories`
without subscribing, "All GitHub Apps receive this event by default"): Repository, Pull request,
Pull request review, Pull request review comment, Issue comment, Issues, Push, Release, Check suite, Check run, Status, Workflow run. Each needs
its permission above (for example `check_run` needs Checks read, `issue_comment` Issues read). Issues, Release and Workflow run
[start tasks](start-a-task.md#events-of-a-git-host) at once: an App registered before they were listed starts them all the same, up to 15 minutes later, until an owner of the App ticks them. Issue comment (SYNC-6)
carries the `/nexgile drift` command of [drift checks](../specs/drift-checks.md#re-run-from-a-comment): an App
registered before it lists the event only once an owner of the App ticks **Issue comment** under Permissions & events,
Subscribe to events (no new permission, so installations need not accept anything).

`infra/dev/github-app-manifest.json` holds the same permissions and events for a developer's own
App (its URLs point at the local stack, and it is installable only on the developer's account);
`src/modules/git/github/permission-sets.ts` (`APP_PERMISSIONS`, `APP_EVENTS`) holds them for the
code, and `permission-sets.test.ts` checks the two agree.

## Configuration

| Variable | Meaning |
|---|---|
| `GITHUB_APP_ID` | the App's numeric id |
| `GITHUB_APP_SLUG` | its URL name |
| `GITHUB_APP_CLIENT_ID` | the client id: the `iss` of the App JWT and the client of the user authorization |
| `GITHUB_APP_CLIENT_SECRET` (or `_FILE`) | a client secret of the App |
| `GITHUB_APP_PRIVATE_KEY` or `GITHUB_APP_PRIVATE_KEY_FILE` | the App's PEM private key (RSA, as GitHub downloads it; a key pasted on one line with `\n` works too) |
| `GITHUB_APP_WEBHOOK_SECRET` (or `_FILE`) | the webhook secret; at least 32 characters in staging and production |
| `GITHUB_APP_WEBHOOK_SECRET_PREVIOUS` (or `_FILE`) | the previous webhook secret, accepted too while it is rotated |
| `GITHUB_API_URL` / `GITHUB_WEB_URL` | default `https://api.github.com` / `https://github.com`; https only in staging and production. A GitHub Enterprise Server is configured here (`https://<host>/api/v3`, `https://<host>`); tried with a made-up one at a name of a closed network ([the walk](single-customer.md#the-walk)), not with a real one |

Set all six `GITHUB_APP_*` settings or none: with none, the GitHub routes answer 503 `unavailable`
with `details.reason: 'github_app_not_configured'` and the rest of the service runs; with some,
startup stops naming the missing ones. The startup line shows the App id, slug and client id and
whether a webhook rotation is under way, never a secret ([platform-api.md](platform-api.md)).

## Installing: attaching an installation to an organisation

An admin or owner (`git.installation.manage`) starts it from the organisation's Git settings page
(WEB-04), which calls:

1. `POST /api/v1/orgs/:orgId/git/github/install` → `{ url }`, GitHub's install page
   `<GITHUB_WEB_URL>/apps/<slug>/installations/new?state=<state>`. The state is 32 random bytes,
   stored as its SHA-256 in `git_install_attempts` for 15 minutes, single use, bound to the
   organisation and the person. A person may start 20 an hour, an organisation 10.
2. On GitHub the person picks the account and repositories and installs; with "Request user
   authorization during installation", GitHub then sends them to the callback URL.
3. `GET /api/v1/git/github/callback` (the signed-in person; signed out it answers 401 and attaches
   nothing) checks, in order, and trusts none of the query parameters:
   - an unconsumed attempt of **this person** matching `state`, and permission to manage installations
     in that organisation. Only team spaces can use a single open attempt younger than 15 minutes
     when GitHub omits `state`, and only for a fresh install. All reconnects and personal spaces require state.
   - the ownership proof: the `code` is exchanged for a user token
     (`POST <GITHUB_WEB_URL>/login/oauth/access_token`), which lists the installations the person
     can see (`GET /user/installations`, every page); `installation_id` must be one of them. The
     user token is then dropped (never stored, never logged). This is what stops a spoofed
     `installation_id` ("About the setup URL" warns that "bad actors can hit this URL with a
     spoofed installation_id");
   - the installation as the App sees it (`GET /app/installations/{id}` with the App JWT);
   - that it is this person's to hand over. GitHub lists an installation to everybody who can read one of its repositories,
     a member or a guest as well as an owner. So an account of one's own has to be theirs (`GET /user`), and for an
     organisation they are an active owner (`GET /user/memberships/orgs`) or, with "Only select repositories", the
     administrator of every repository the installation reaches
     ([GitHub lets such a person install the App](https://docs.github.com/en/apps/using-github-apps/installing-a-github-app-from-a-third-party)).
     For the second the App asks with a token of Metadata read how many repositories there are (`GET /installation/repositories`),
     and the person's own list says which of them they administer (`GET /user/installations/{id}/repositories`);
   - that no other organisation holds it (an installation belongs to one organisation at a time).
   Then, in one transaction: the installation row (a detached row of the same organisation comes
   back with its repositories), the attempt consumed, a repository sync queued, the audit event.

**Connecting an existing personal installation.** GitHub's **Configure** opens installation settings.
To connect an app already installed on a personal account, the web client calls the same install route
with `?existing=personal`. The server checks that the caller owns this personal space, prefixes
the random state with `personal.` before hashing and storing it, and sends the browser to
`/login/oauth/authorize`. This callback requires matching `state` and a `code` and rejects a supplied
`installation_id`. The server matches the numeric id from `GET /user` to exactly one `User` account
in `GET /user/installations` and checks that owner again with the App JWT. The same one-space rule,
transaction and sync apply. An organization is never selected by this flow.

**Connecting an existing installation to a team.** A team admin or owner supplies `?teamAccount=<login>`
on the same install route. Migration 0389 adds the selected GitHub login to the short-lived attempt.
The callback needs its original state and rejects a supplied installation ID. Exactly one visible
installation must match the login. For a user account, the numeric ID must match `GET /user`.
For an organisation, [the user's GitHub memberships](https://docs.github.com/en/rest/orgs/members#list-organization-memberships-for-the-authenticated-user)
must include an active admin membership for that organisation's numeric ID. The App must confirm the
installation ID, login, account ID and type. The same one-space rule, audit and repository sync apply.

**What GitHub sends to the callback for a new install.** GitHub's "Generating a user access token for a GitHub
App" documents only `code` (and `state`) for this redirect; "About the setup URL" documents
`installation_id` and `setup_action` on a setup redirect. After an install with the user
authorization on, GitHub sends `code`, `installation_id`, `setup_action=install` and `state`; the
fake GitHub sends the same. The handler reads all four when present and treats each as untrusted;
without `installation_id` the callback refuses with `state_invalid` and logs which parameter names
arrived (never their values). Re-check this list against a real test App when the staging App is
registered.

**Where it ends.** The callback answers a redirect: `/o/<orgSlug>/settings/git?installed=1`, or
`/o/<orgSlug>/settings/git?error=<code>`:

| `error` | When |
|---|---|
| `state_invalid` | no matching attempt (expired, used, another person's, several open without a `state`), no `installation_id`, a code GitHub refuses (`bad_verification_code`) |
| `cancelled` | the person did not authorize the App (GitHub sent `error`, such as `access_denied`); the attempt stays usable for its 15 minutes |
| `approval_requested` | the person does not manage the GitHub organisation, so GitHub asked its owners to approve the App: it sends the person back with `setup_action=request` and no `installation_id`. Nothing is attached until somebody installs it from the Git page again |
| `not_owner` | the GitHub account of the person cannot see the installation or does not manage it (no owner of the organisation, and not the administrator of every repository in it), or it is not one of this App |
| `personal_not_installed` | GitHub did not list exactly one installation owned by the signed-in person's own account |
| `already_attached` | another organisation holds the installation; `&account=<login>` names the GitHub account, never the organisation that has it |
| `github_unavailable` | GitHub did not answer the code exchange, `/user/installations` or `/app/installations/{id}` within 10 s, answered 5xx or was rate limited; the attempt stays usable for its 15 minutes, so the person can try again from the page |

A refusal for an organisation the person has no slug for any more lands on their current
organisation's settings page, or `/?error=<code>`. Every refusal writes
`git.installation.attach_refused` and logs `github_install_refused`.

## Detaching

`DELETE /api/v1/orgs/:orgId/git/installations/:id` (`git.installation.manage`: admins and owners)
with `{ "confirm": "<accountLogin>" }` (the account typed again; 400 `confirm_mismatch`
otherwise) marks the installation and its repositories removed, drops this instance's cached
tokens of it, and queues the "repositories removed" hooks (PLT-07 stops the workspaces using
them). The App stays installed on GitHub: the answer has `uninstallUrl`, the installation's
settings page on GitHub, where the person can uninstall it. Deleting the organisation detaches
every installation the same way.

## Webhooks

**Behind a CDN.** The three headers below must reach platform-api. A CDN that passes only the headers it is told
drops them, and then every delivery is refused with 401, signature missing: this happened on staging behind
CloudFront until 16 December 2026. `cdn-static-site`'s `webhook_routes` names them for this path (and GitLab's for
its own), and a test in `scripts/__tests__/tofu-modules.test.ts` fails when the handler reads a header that list
lacks.

`POST /api/v1/webhooks/github`, in this order:

1. the route's body limit, 25 MB (GitHub's largest payload); 413 past it, before the body is read;
2. `X-Hub-Signature-256`: `sha256=` and the HMAC-SHA256 of the raw body with the webhook secret
   (or the previous one during a rotation), compared in constant time; 401 when it is missing or
   wrong, and the body is not parsed;
3. `X-GitHub-Delivery` and `X-GitHub-Event` present and well formed, the body a JSON object; 400
   otherwise;
4. the delivery stored (`webhook_deliveries`) with its `github.webhook` job in one transaction;
   202. A delivery id seen before answers 200 and changes nothing, unless it failed or is dead,
   when it is queued again (GitHub's redelivery keeps its `X-GitHub-Delivery`).

GitHub is never called while the request waits, so the answer is fast (p95 7.2 ms over 1,000
deliveries in `github-webhooks.integration.ts`). The job then applies the change and publishes the
delivery on the Git event bus. It is retried with backoff (8 attempts, then `dead` with its error
kept) and every step is safe to run again.

| Event | What the job does |
|---|---|
| `installation.deleted` | the installation and its repositories marked removed (once), tokens dropped, the removal hooks, audit `git.installation.removed_on_github` |
| `installation.suspend` / `unsuspend` | `suspended_at` set or cleared, tokens dropped; tokens are refused (409 `installation_suspended`) while suspended; after `unsuspend` a sync, because GitHub told nothing meanwhile; the notice of Specs below |
| `installation.created`, `new_permissions_accepted` | the account, selection and granted permissions refreshed (attaching happens only through the install flow) |
| `installation_repositories.added` / `removed` | the repositories added or marked removed, the selection updated, a sync queued to fill in details |
| `repository` | `created` adds it when the installation has every repository; `deleted` marks it removed; `renamed`, `transferred`, `archived`, `privatized`, `edited` ... refresh its row |
| `push` | the repository's `pushed_at`; for the default branch also its commit ([below](#another-default-branch-and-access-that-comes-back)) |
| anything else | only published on the bus |

When an access ends (`suspend`, `installation.deleted`, `installation_repositories.removed`, `repository.deleted`, a sync that misses a
repository, or a connection removed in Nexgile), Specs queues `specs.repositories.tell_unread` for ten minutes later. It tells the Owners and
Admins of the projects that use a repository that still cannot be read ([`specs.repositories.unread`](notifications.md)).

A delivery for an installation no organisation has attached (or a repository it does not know)
ends `ignored`. The parsed body stays in the delivery row while the job may need it and is cleared
when it ends; deliveries are deleted after 14 days (`github.deliveries.cleanup`, daily).

Several deliveries are worked on at the same time, in any order. Each is dated by when it was received: one that is
older than what a repository's row knows (`synced_at`, `removed_at`) changes nothing, and a list that GitHub was asked
for before an event does not take the event back (`store.ts`, #1183).

**What GitHub could not deliver.** GitHub sends each webhook once. While platform-api or the way to it is down, a push, a
merged pull request or an uninstalled App would be lost until somebody presses **Redeliver**. So the job
`github.deliveries.lost` (`github/lost-deliveries.ts`, every three minutes, worker role) reads the App's list of deliveries
(`GET /app/hook/deliveries`) and asks GitHub again for each that was never answered with 2xx or 3xx and is not in
`webhook_deliveries`:

- at most 100 a run, the oldest first, the rest a minute later; while the newest delivery of all failed too, only one, to
  see whether the way is open;
- one that fails again waits three minutes, then twice as long each time (12 hours at most), and is given up after 12 attempts,
  some 36 hours later;
- not one that platform-api refused as it is (400, 413), and of the `installation` events of one installation only the last;
- three minutes later the repositories of the installations concerned are synced, because an event that comes late says
  how it was then.

GitHub keeps deliveries for three days: an outage that lasts longer loses the older ones, and the 6-hourly sync and Specs'
6-hourly reading of the linked pull requests repair what they can.

**The Git event bus** (`modules/git/event-bus.ts`): other modules subscribe at startup with
`deps.git.bus.subscribe(name, { events, provider }, handler)` and get
`{ provider, orgId, repositoryId, event, action, deliveryId, payload }`. Handlers run inside the job
in registration order; one that throws fails the job (retried), so the ones before it see the same
delivery again: every subscriber must be idempotent by `deliveryId`.

## Installation tokens

`deps.git.tokens.installationToken({ orgId, installationId, repositoryIds?, permissionSet, purpose? })`
answers `{ token, expiresAt, repositories, permissions }`. It asks GitHub
(`POST /app/installations/{id}/access_tokens` with the App JWT) for a token narrowed to the
repositories (`repository_ids`, at most 500; every repository of the installation when left out)
and to a named permission set. GitHub's token lasts one hour; the service keeps it in memory,
keyed by installation, sorted repository ids and permissions, until five minutes before it
expires, and concurrent requests for one key share one call. It is never written anywhere.

| Set | Permissions | For |
|---|---|---|
| `runner` | contents, pull requests and issues write; checks, statuses, actions and metadata read | PLT-15, a workspace runner. A runner may get this set and the two below, nothing else (`purpose: 'runner'`) |
| `runner_talk` | as `runner`, with contents read | PRQ-6: `gh` in a session whose commits stand in a person's name; the runner keeps the token |
| `runner_read` | contents and metadata read | PRQ-6: fetching in such a session |
| `drift_check` | checks and issues write; contents, pull requests and metadata read | SAG-06, inside platform-api only |
| `review` | checks, pull requests and issues write; contents and metadata read | PRQ-1, the [automatic review](automatic-review.md), inside platform-api only: comments, summary and check. It cannot write code |
| `review_resolve` | contents and pull requests write, metadata read | PRQ-1, for one call only: GitHub asks for contents write to close or open a conversation of a pull request |
| `spec_export` | contents and pull requests write, metadata read | SPC-13 |
| `spec_pr_sync` / `spec_pr_sync_comment` | pull requests (read / write), checks, statuses and metadata read; `spec_pr_sync` also contents read, without which GitHub does not show the commits of a private repository's pull request, and so its checks | SPC-12 |
| `spec_link_check` | contents and metadata read | SPC-09 |
| `repository_sync` | metadata read | this module's sync job |
| `repository_read` | contents and metadata read | the branch list |
| `change_reason` | pull requests, issues and metadata read | DBR-3.2: what was written about the change of a rule's code ([Why a rule is as it is](../specs/rule-evidence.md#why-a-rule-is-as-it-is)) |
| `person_access` | metadata read | BRN-4: which permission a person's linked GitHub account has on a private repository ([A person's GitHub account](#a-persons-github-account)) |

Refused before GitHub is called (`GitHubTokenRefusedError`): a permission the App is not
registered with (such as `workflows`) or more than the registration, the installation's grant or
(for a runner) the `runner` set; an empty repository list or more than 500; a repository that is
not one of the installation's, another organisation's included; an installation the organisation
does not have. A suspended or removed installation is `GitHubInstallationUnavailableError`. The
installation and repositories are read again on every call, cached token or not, so a suspension or
detach seen by another instance stops the hand-out at once. Each hand-out writes `git.token.issued`
(repository count, set, purpose, cached; never the token). Since April 2026 GitHub rolls out
stateless tokens (`ghs_<app id>_<JWT>`); the log redaction masks both shapes.

## A person's GitHub account

BRN-4. An organisation can choose that its agents read only the repositories the asking person can open on GitHub.
For that, a person links their GitHub account to their Nexgile account once; nothing else changes for them.

**Linking** (Account → Git accounts, `/account/git-accounts`). The App's own user authorization, the same App and
the same callback URL as an install:

1. `POST /api/v1/me/git-identities/github` (the signed-in person) → `{ url }`:
   `<GITHUB_WEB_URL>/login/oauth/authorize?client_id=<the App's>&state=<state>&allow_signup=false`. The state is 32
   random bytes, stored as its SHA-256 in `user_git_link_attempts` for 15 minutes, single use, bound to the person.
   A person may start 10 in 10 minutes; without the App it answers 503 (`github_app_not_configured`).
2. GitHub asks the person to authorize the App and sends them to `GET /api/v1/git/github/callback` with `code` and
   `state` (or `error=access_denied` when they cancel).
3. The callback asks first whether the state is one of **this person's** open link attempts. If so, it is a link;
   anything else is an install, as above, unchanged. The attempt is consumed, the code is exchanged for a user token
   that reads `GET /user` once and is then dropped (never stored, never logged), and GitHub's numeric user id and
   current login are kept in `user_git_identities`.

It ends at `/account/git-accounts?linked=github`, or `?error=<code>`:

| `error` | When |
|---|---|
| `cancelled` | the person did not authorize the App on GitHub |
| `state_invalid` | the link was not this person's, was used, or is older than 15 minutes; or GitHub refused the code |
| `github_unavailable` | GitHub did not answer the exchange or `/user` |
| `already_linked` | that GitHub account is linked to another Nexgile account (one GitHub account per person, and one person per GitHub account) |

Every refusal logs `github_link_refused` with its reason and the names of the parameters that arrived. A link writes
`user.git_identity_linked`, an unlink (`DELETE /api/v1/me/git-identities/github`, 404 when none is linked)
`user.git_identity_unlinked`, both on the platform's audit chain. The rows are the person's (`Db.withUser`), part of
their data export (`git-identities.json`), and deleted with their account; an unused link attempt is pruned by the
retention job 7 days after it expires or is used.

**The organisation's setting.** Settings → Git → "Limit agents to each person’s GitHub access" (`GET`/`PUT /api/v1/orgs/:orgId/git/settings`, `{ agentReadsPersonAccess }`). Off by default: agents read every
repository connected to the project, as before. Members see it; owners and admins (`git.installation.manage`)
change it, and a change writes `git.settings_changed`. It is a restriction, so it has no kill switch of its own:
turning it off is the way back.

**What "can open" means.** For each repository of the project, when the agent starts working for a person:

- a public GitHub repository: read;
- a private GitHub repository: read when the person linked their GitHub account and GitHub answers
  `GET /repos/{owner}/{name}/collaborators/{login}/permission` with a permission other than `none` (an
  organisation's base permission counts). The question is asked with an installation token of the `person_access`
  set (metadata read). A 404 (an unknown or renamed login) is no access;
- a GitLab or generic repository: not read (there is no person identity on those hosts yet).

GitHub's answer is kept 10 minutes in the process, per person, GitHub account and repository, so a change on GitHub
can take up to 10 minutes to reach the agent. When GitHub does not answer (rate limit, 5xx, a suspended
installation, no App configured) the repository is not read and that answer is not kept: the check fails closed.
[Ask the agent](../specs/ask-the-agent.md#whose-access-the-agent-reads-with) says what the person sees.

**Where the agent runs.** A person who may read every repository uses the project's agent workspace, as before.
Someone who may read only some of them gets a workspace that holds only those, shared by everyone in the
organisation with the same set (`workspaces.spec_access_key`, a SHA-256 of the sorted repository ids), named
"Project agent (limited repositories)". Turning the setting off deletes those workspaces at once (their volumes
are not kept; `workspace.deleted` with reason `person_access_off`).

## Whose name stands on commits

PRQ-6, behind `cloud.person_commits`. Commits and pull requests of agents are the App's bot's. An organisation can choose under Settings, Git that the
person stands beside it (`Co-authored-by`), or that they are the person's own (`PUT /api/v1/orgs/:orgId/git/settings`, `{ commits: { identity, required } }`).

For the last, a person allows the App once more: `POST /api/v1/me/git-identities/accounts` with the organisation and the address of the Git server answers
where to go. It is the same user authorization as above, with PKCE and `scope=offline_access`, and with a state that begins with the organisation's id, by
which the App's one callback tells it from a link and an install. What is kept then, encrypted, and how it ends is in
[person-git-tokens.md](../security/person-git-tokens.md).

GitHub does not call these commits verified: it does that for an App only when the commit is made through its API without an author of its own. An account that holds a
key for signing does it: [signed commits](signed-commits.md).

The App needs nothing new for it. In the settings of the App, "Expire user authorization tokens" may be on or off.

## Repositories, syncs and branches

| Route | Who | What |
|---|---|---|
| `GET /api/v1/orgs/:orgId/git/installations` | members (`repo.list`) | the attached installations |
| `GET /api/v1/orgs/:orgId/repositories` | members | the installations' repositories from the database, newest push first; `?query=` (name, case-insensitive), `?installationId=`, `?limit=`, `?cursor=` |
| `GET /api/v1/orgs/:orgId/repositories/:id/branches` | members | the branches, read live from GitHub with a `repository_read` token, kept 60 s; `?query=` (prefix), paged |
| `POST /api/v1/orgs/:orgId/repositories/sync` | admins | queues a sync of every installation, or of `installationId`: at most one per installation every 5 minutes (429 `rate_limited` with `Retry-After` otherwise, across every API instance) |

A sync (`github.repositories.sync`) reads `GET /installation/repositories` (every page) and
adds, refreshes and marks removed the organisation's rows, so the database is GitHub's last answer.
It runs after an install, after `installation_repositories` webhooks, every 6 hours for every
installation (`github.repositories.sync_all`, the safety net for a missed webhook), from the route
above, and from the development seed. A repository the installation no longer reaches keeps its
row with `removed_at`, so the workspaces that point at it can say so; the removal hooks run for it.

### Another default branch, and access that comes back

The code of a repository can be another one without a push that GitHub tells us of: its default branch is another one, it was
taken from the installation and given back, or the App was suspended for a while. When a webhook or a sync shows one of
these (another `default_branch`, `removed_at` cleared, a later `pushed_at` than the one we know), `git.repositories.read_again`
(`modules/git/read-again.ts`) runs two minutes later for each repository that a workspace or a live project uses. It asks for the
commit of the default branch, compares it with the last one that was told, and publishes a `push` event on the bus when it is another
one. So the code index, the links, the evidence and the reports are read again at once, and not at the next push.

- The event of another default branch, or of a repository whose commit we did not know, carries `again: true`: nobody pushed, and no
  automation with the trigger **Code is pushed** starts.
- A default branch that only got another name has the same commit: nothing is read again.
- A push that arrives after it was found this way is not published a second time.

#### What names the main branch

Whatever follows "the default branch" goes on with the new one. What names the branch does not do that by itself: `master` is `main` now, and an automatic
review "only into `master`" would never read a pull request again. So whoever keeps another default branch also queues `git.repositories.main_branch`
(`modules/git/main-branch-queue.ts`), on every Git host. The job asks the host whether the earlier branch is gone (`modules/git/main-branch.ts`):

- **It is gone:** the branch has another name, and these follow, each in a transaction of its own: the branches of an
  [automatic review](automatic-review.md), the automations of Specs and the [starts of tasks](start-a-task.md) that name it, the
  [searches of the code](security-findings.md) with the branches of versions, and where the findings are. Only a whole name follows. A pattern
  (`release/*`, a comparison with "contains") stays as somebody wrote it.
- **It is there:** it is another branch, and nothing follows. The job asks again after 10 minutes, an hour and a day, because on most hosts somebody makes
  the new branch first and deletes the earlier one afterwards. When that happens later still, within 30 days, the message of the deletion asks once more.
- **The host does not say it:** nothing follows on a guess, and the next of these questions tries again.

`repositories.earlier_branch` and `earlier_branch_until` keep the default branch from before and when it got another one. With them, the message that `master`
was deleted does not make every finding of the repository "repaired". The branch to follow is the default one of the moment in which the job runs, so two
renames in a row come out right in any order. A setting that follows gets a new version: a page that is open is told that it is not the newest.
Where something followed, the [audit log](audit-log.md) has one `git.main_branch_followed` with both names and the counts.

### Another name, or another account

Specs finds the work items of a pull request by the name of its repository. So when a webhook or a sync shows another `full_name` or
`html_url`, the same transaction queues `git.repositories.renamed` (`modules/git/renamed.ts`) with the names from before, 200
repositories to a job. It gives the new name to the links of work items, to the pull request addresses of cloud runs, exports and
urgent fixes, to what stopped workspaces wait for, and to the code that requirements and open points name
(`specs/github/renamed.ts`), and it queues a read of the open pull requests. It takes the name that the repository has when it runs, so two
renames in a row come out right in any order. When another repository has taken the earlier name since, only what is older
than the rename follows. The other Git hosts use the same job.

#### In the workspaces that have the repository

People's chats, threads and projects work in the folder of a checkout, and it can hold work that nobody has committed yet. So the folder
stays when the repository gets another name or another account (LST, #2305):

- The transaction that writes the new name also keeps the earlier one as the name of the folder (`workspace_repositories.folder_name`), in
  the workspaces of people. `modules/runners/repository-folders.ts` says where a runner finds each repository. Another repository that
  has the earlier name now gets a folder of its own, below the host (`/data/workspace/github.com/<owner>/<name>`). The workspaces of our
  own agents (reviews, searches, Specs) clone the repository again under its new name.
- The runner hears of it with its next heartbeat (30 seconds). It knows the repository again by its id and gives the checkout its new
  address: its remotes, which its worktrees share, and the branches that name an address. An address that somebody set themselves stays.
  Then it fetches, and everything there is pushed to the new address.
- A new workspace that begins with the disk of an [environment](environments.md) from before finds the repository in the folder that the build
  had, with what was installed there, and asks at the new address too. The next build has the new name.
- The pull requests of threads and those pinned to chats get their new addresses. So their checks and reviews are told as before, and
  **Merge when ready** still merges. The index of the code is built again under the new name, and the earlier one is deleted.
- A runner that is stopped does all of this when it starts. What fails is tried again after the next fetch.

Git learns a repository's default branch when it clones it, and never again. So the runner compares it after each fetch with the one
that we know from GitHub. New threads and chats start from the new one. What becomes of work that started from the earlier one depends on
whether that branch is still there:

- It is there: a thread goes on with the branch that it started from, and its pull request goes into it.
- It is gone, because somebody renamed it (`master` is `main` now): the local branch gets the new name too, with everything in it, as GitHub
  tells people to do in their own clones. The threads that started from it are compared with the new one and updated from it, and their
  pull requests go into it. A project whose **Base branch** named the earlier one names the new one (`threads/renamed-branch.ts`).

Nobody tells a clone on a person's own computer. There the app finds it out when the earlier branch cannot be fetched any more, for a new thread or for
**Update from base**, and when a scheduled task waits for an event of that branch and something happened at another one (`github-event-watcher.ts`): the server says
that the branch is gone and which one is the default now (`services/coding-repos/default-branch.ts`). Threads and projects follow as above. The person's own
branches keep their names.

A scheduled task of a project that also runs on a GitHub event follows too, on a person's computer and in a workspace: a filter that names the earlier branch names
the new one (`followRenamedBranchInTasks`), and the event that showed the change still starts the task. A pattern stays as somebody wrote it.

A submodule is found by the address in `.gitmodules`: when that one still has the earlier name, its repository counts as not connected
([the code index](code-index.md)).

A request to a repository's former name is answered by GitHub with a redirect until we hear of the new one. The client follows it on the
same server, up to three times.

## Rate limits and GitHub being down

The client sorts GitHub's answers into `GitHubRateLimitError` (403 or 429 with
`x-ratelimit-remaining: 0` or `retry-after`, carrying the reset time), `GitHubAuthError`,
`GitHubNotFoundError` and `GitHubRequestError` (5xx, timeouts after 10 s, no answer). A job that
hits a rate limit runs again at the reset time instead of the usual backoff; an interactive request
answers 503 `unavailable` with `details.reason: 'github_unavailable'` and `retryAfterSeconds` (and
`Retry-After`). With GitHub down, the repository list keeps answering from the database, the
branch list answers 503 with `retryAfterSeconds: 30`, and the sync job is retried.
`github_rate_limit_remaining{installation}` shows what GitHub said last.

## The bot identity

`deps.git.botIdentity()` answers `{ login, userId, commitName, commitEmail }`: `login` is
`<GITHUB_APP_SLUG>[bot]`, `userId` comes from `GET /users/<login>` (a public read, once per
process), and `commitEmail` is `<userId>+<login>@users.noreply.github.com`, the address GitHub links
to the bot. PLT-15 hands these to the runner, so commits and pull requests made with an
installation token show the App's bot as their author.

## Rotating the key and secrets

- **Private key.** GitHub lets an App have several private keys. Generate a new one on the App's
  page, deploy it as `GITHUB_APP_PRIVATE_KEY` (or `_FILE`) to every instance, then delete the old
  key on GitHub. Tokens already handed out stay valid until they expire. After a leak, delete the
  leaked key on GitHub first: every JWT signed with it stops working at once.
- **Webhook secret.** Set `GITHUB_APP_WEBHOOK_SECRET_PREVIOUS` to the current secret and
  `GITHUB_APP_WEBHOOK_SECRET` to a new one, deploy, then change the secret on GitHub's App page.
  Deliveries signed with either are accepted. After a day (GitHub's redeliveries of older
  deliveries carry the old signature), remove `_PREVIOUS` and deploy again.
- **Client secret.** GitHub lets an App have several client secrets: generate a new one, deploy it
  as `GITHUB_APP_CLIENT_SECRET`, then delete the old one on GitHub.

Each is in the hosting's secret manager (OPS-02); [secrets-and-keys.md](secrets-and-keys.md) has the
platform's own keys.

## Running against the fake GitHub

Development and tests use OPS-01's fake GitHub, the only one ([local-stack.md](local-stack.md#fake-github)):

- `bun run cloud:dev` starts it on port 4110 and writes its App (id `100001`, slug `nexgile-dev`)
  into `infra/.env.local`. The `github-installation` seed attaches its installation 1001
  (`acme-dev`, two repositories) to Acme Dev; installation 1003 (`acme-sandbox`) is left for
  trying the install flow by hand.
- `cd apps/platform-api && bun --env-file=../../infra/.env.local scripts/github-token.ts --org acme-dev --repo acme-dev/hello-world [--set runner]`
  prints one installation token for a manual check (development only; audited with purpose
  `dev_script`).
- Tests start their own copy: `startFakeGitHub({ port: 0, fixtures })` from
  `infra/dev/fake-github/server.ts` (`test/helpers/github-world.ts` wraps it with a database, a
  worker and an organisation of every role); `test/github-fakes.test.ts` fails when a file starts
  another server that answers GitHub's routes.
- With your own test App instead: `bun run cloud:dev --github=app`
  ([local-stack.md](local-stack.md#test-github-app---githubapp)).

## Audit events and metrics

Audit events ([audit-log.md](audit-log.md)): `git.installation.started`, `git.installation.attached`,
`git.installation.attach_refused`, `git.installation.detached`, `git.installation.removed_on_github`,
`git.installation.suspended`, `git.repositories.synced`, `git.token.issued`. Rows from webhooks have
the actor `{ type: 'webhook', id: 'github:<X-GitHub-Delivery>' }`.

Metrics: `github_webhooks_total{event,outcome}` (outcome `dropped` for OPS-13's limit per installation, `asked_again` for one that GitHub could not deliver), `github_api_requests_total{endpoint,status}`,
`github_rate_limit_remaining{installation}`, `github_tokens_issued_total{permission_set,cached}`.

## Runbook

**Log events.** `github_webhook_received` (event, action, delivery id, outcome: `accepted`, `duplicate`,
`requeued`, `bad_request`), `github_webhook_signature_invalid` (the delivery id only: never the body or other
headers), `github_webhook_dropped` (warn, OPS-13: an installation sent more than 3,000 deliveries in a minute; the
event, the delivery id and GitHub's installation id; the delivery answered 202 and was not stored, so redeliver it
from GitHub's **Recent Deliveries** once the burst is over), `github_webhook_processed` (outcome `done`, `ignored`, `failed`, `dead`), `github_install_refused`
(reason, and the names of the callback's parameters), `github_install_attached`, `github_api_error` (endpoint id,
status, rate-limit reset), `github_repositories_synced`, `github_sync_all`, `github_deliveries_cleanup`,
`github_deliveries_asked_again` (counts), `github_deliveries_unknown` (GitHub does not list its deliveries: an older server, or a refused key).

**A webhook that seems lost.** Find its `X-GitHub-Delivery` id on the App's settings page on GitHub
(**Advanced → Recent Deliveries**: GitHub keeps them for a few days, with the answer platform-api gave). Then:

```sql
select delivery_id, event, action, status, attempts, last_error, received_at from webhook_deliveries where delivery_id = '<id>';
select status, attempts, run_at, last_error from jobs where kind = 'github.webhook' and dedupe_key like 'github:<id>:%';
```

- No row, and GitHub shows 401: the signature failed (a webhook secret mismatch; see the rotation above). Once the secret is
  right, it is asked for again by itself.
- No row, and GitHub shows no answer or 5xx: platform-api did not take it. It is asked for again by itself within 15 minutes
  ([above](#webhooks)); press **Redeliver** on GitHub to have it at once, or when it failed ten times.
- `failed`: the job is retrying with backoff (8 attempts); `last_error` says why.
- `dead`: every attempt failed. Fix the cause, then press **Redeliver** on GitHub: the same delivery id is queued
  again (`requeued`). A missed installation or repository change is also repaired by the 6-hourly sync, or at once
  with `POST /api/v1/orgs/:orgId/repositories/sync`.
- `ignored`: no organisation has that installation attached (or the repository is unknown), which is expected for
  installations nobody attached.

**Alerts for OPS-04.** Signature failures over 10 a minute (`github_webhook_signature_invalid`); any installation with
`github_rate_limit_remaining` under 10% of its limit; any `dead` `github.webhook` job (PLT-02's dead-job alert); and in
production `github_webhooks_total{outcome="accepted"}` at 0 for 6 hours while installations exist (webhooks no
longer arriving: the webhook URL, secret or the App's webhook setting changed, or a CDN in front no longer passes
GitHub's headers).

**Runbook items for OPS-09:** rotating the App key, the webhook secret and the client secret (above), and
redelivering failed webhooks from GitHub's App settings.

## Decisions

Where the code differs from the first plan of PLT-05, and why:

- **One attached row per installation, a partial unique index.** `git_installations` has
  `unique (provider, external_id) where removed_at is null` instead of a table-wide unique, so a
  detached installation can be attached again, to the same organisation (the row comes back) or to
  another one (a new row).
- **The webhook reads the raw body through the route binder** (`auth: 'webhook'` gives the handler
  the exact bytes, capped at the route's limit) rather than a separate stream option.
- **The webhook route's authorisation function answers `allow`**: it has no principal, and the
  signature is its authentication.
- **The callback is a redirect**, so `already_attached` (the 409 of the plan) reaches the browser as
  `?error=already_attached&account=<login>`.
- **Two more permission sets**, `repository_sync` (metadata read) and `repository_read` (contents
  read), so this module's own calls are narrowed like everyone else's.
- **GitHub's clock is the wall clock.** The App JWT's `iat`/`exp`, token expiry and rate-limit
  resets always use the real time; tests move their own clock for attempts and sessions only, so a
  test never signs a JWT GitHub would refuse.
  When the clock of a machine is wrong by more than 30 seconds, GitHub refuses the JWT with 401 and says its own time in the header `Date`:
  the JWT is then signed once more by that time, and the next ones too, until the clock is right again (`AppJwtSigner.auth`, LST-4).
- **The removal hooks run in a job** (`git.repositories.removed`), after the rows are committed, so a
  slow or failing hook never blocks a webhook, a detach or a sync, and is retried.
- **The 5-minute sync limit is a column** (`git_installations.sync_requested_at`), claimed by an
  update, so it is exact and holds across instances.
- **The developer's own App is installable only on their account**, unlike staging and production
  ("Any account").
