# Beta onboarding

What an organisation in the Nexgile Cloud beta needs, and what the team does to bring it in (OPS-10 step 9, #422).
The closed beta does not wait for OPS-09's full help pages. This page has a short getting-started section, how
support works during the beta, how an organisation is invited, the welcome message, what to expect, how to give
feedback, and how to take your data and leave. The stages and their limits are in [cloud.md](cloud.md).

Before the closed beta, someone outside the team follows [Getting started](#getting-started) once on production, and
the beta support mailbox answers a test message. Both are G19 sign-offs in [cloud.md](cloud.md#sign-offs).

## Getting started

You need an invitation (your organisation or your email address is on the beta list), a GitHub account that can
install apps on the repositories you want to work on, and an API key of an AI provider that works in the cloud.

1. **Sign in.** Open the web app and sign in with your Nexgile account. The first time, you create your organisation
   or accept the invitation you were sent ([signing-in.md](../cloud/signing-in.md#signing-in)). You are asked to
   accept the beta terms once.
2. **Install the GitHub App.** In **Agents**, choose **New workspace**, then **Install the Nexgile GitHub App**. On
   GitHub, choose the account and the repositories the App may use
   ([connect-a-repository.md](../cloud/connect-a-repository.md#installing-the-nexgile-github-app)). This needs an
   owner or admin of the organisation.
3. **Connect a repository.** Back in **New workspace**, pick 1 to 5 repositories, name the workspace and create it
   ([connect-a-repository.md](../cloud/connect-a-repository.md#making-a-workspace)).
4. **Add an AI key.** In the workspace, open **Settings > AI** and add a connection with your provider's API key
   ([ai-connections.md](../cloud/ai-connections.md#the-first-connection)). Subscription sign-ins (Claude, ChatGPT,
   GitHub Copilot) are not available in the cloud yet.
5. **Start a task.** Open the workspace, write what you want done in a new chat, and send it. The agent works in the
   cloud runner; you can close the tab and come back
   ([working-in-a-workspace.md](../cloud/working-in-a-workspace.md#coming-back-and-waking)).

## Support during the beta

- **The beta support mailbox.** Aryan creates it, and its address is added to this page and to the welcome message
  when it exists. The first reply comes within 1 business day. OPS-09 later turns it into the full support process.
- **What to send:** what you did, what you expected and what happened, the page's address, and the time. Never send a
  key, a token or a password.
- Who answers: the team member on beta support that week. Anything that looks like a security problem goes to
  [security-incident.md](../runbooks/security-incident.md) at once.

## Inviting an organisation

An operator adds the organisation or the person to the beta allow-list with OPS-16's commands
([kill-switches.md](../runbooks/kill-switches.md)). Run them with the stage-change pull request or the beta list entry
as the note:

```bash
bun run admin beta add --org <slug> --note "<why>" --operator <email>          # an organisation that already exists
bun run admin beta add --email <address> --note "<why>" --operator <email>     # a person, who then creates their organisation
bun run admin beta invite --waitlist <id> --operator <email>                   # someone from the waitlist (open beta)
bun run admin beta list
```

Stay within the stage's limits ([cloud.md](cloud.md#stages)): `launch:check` counts external organisations and people,
and the stage's row fails when they are over. Then send the welcome message below.

## Welcome message

> Subject: Welcome to the Nexgile Cloud beta
>
> Hello {name},
>
> {organisation} is now in the Nexgile Cloud beta. You can sign in at {app address} with your Nexgile account.
>
> To get started: sign in, install the Nexgile GitHub App on the repositories you choose,
> create a workspace, add an AI provider key, and start your first task. The steps are in the getting-started guide:
> {link to this page's Getting started section}.
>
> During the beta:
> - Write to {beta support address} with anything that goes wrong or that you would like. We answer within one
>   business day.
> - "Send feedback" in the Help menu at the top of the app comes to us too.
> - We will ask you for a short call each week. It helps us most when you tell us what got in your way.
> - The beta terms you accept at the first sign-in apply. The service may change and may be paused, and the limits
>   below apply.
>
> You can export your data and leave at any time; the guide says how.
>
> Thank you for trying it.
> {sender}

## What to expect

- **Beta terms.** The terms, the acceptable use policy and the privacy notice are at `/legal/terms` in the app, and
  everyone accepts them at the first sign-in (OPS-14).
- **Known limitations.** Some features of the desktop app stay there. [cloud-features.md](../cloud-features.md) lists
  what the cloud offers screen by screen, and
  [working-in-a-workspace.md](../cloud/working-in-a-workspace.md#what-is-only-in-the-desktop-app) lists what is only in
  the desktop app.
- **Limits.** How many workspaces run at once, how long a task may run, upload sizes and request rates are in
  [limits.md](../cloud/limits.md). During the closed beta the whole service runs at most 20 runners at once, so a
  workspace may have to wait to start (`capacity_full`).
- **Pauses.** If something serious happens, sign-ups and invitations pause ([cloud.md](cloud.md#pausing)); the status
  page in the Help menu says what is going on.
- **The beta badge.** The app shows "Beta" in its header while the beta allow-list is on.

## Feedback and the weekly check-in

- **"Send feedback"** in the Help menu opens the beta feedback address, `NEXGILE_WEB_PUBLIC_FEEDBACK_URL` of the
  environment's web build (`infra/deploy/web-env/<env>.json`). The item is hidden while the variable is unset or the
  beta is over.
- **The weekly check-in.** A 20-minute call with each beta organisation: what they did, what got in the way, what is
  missing. Notes go to the private beta record, never into this repository. Every closed-beta organisation is
  interviewed at least once before the open beta ([cloud.md](cloud.md#stages)).

## Taking your data and leaving

- **An organisation's data:** an owner or admin exports it in **Organisation settings > Data**
  ([organisation-settings.md](../cloud/organisation-settings.md#data)). The zip is kept for 7 days, and the download
  link works for 24 hours.
- **Your own data:** **Account settings > Data and privacy** exports what belongs to you.
- **Leaving:** delete the organisation in **Organisation settings > General** (owners). It is recoverable for 7 days,
  then deleted for good. To delete your account, use **Account settings > Data and privacy > Delete account**. How
  deletion works, and what stays with an organisation, is in OPS-07's
  [privacy-requests.md](../runbooks/privacy-requests.md).
- An operator removes the organisation from the beta list with `bun run admin beta remove --id <entry id> --operator
  <email>` (the id is in `beta list`).
