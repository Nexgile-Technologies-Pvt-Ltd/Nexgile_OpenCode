# Support playbook

Status: Draft (OPS-09, #407). For whoever answers support for Cloud and Specs: how to verify a requester, and for each
common case the checks to run, the runbook to follow and a reply to start from. The process (channels, priorities,
response targets) is [process.md](process.md). Every reply ends with the ticket's reference and the support address;
the templates leave both out.

Rules for every reply: plain words, no internal names (tables, jobs, metrics), no blame, one next step for the
customer. Never ask for a password, key or token. Never paste a customer's content or another customer's data.

## Verifying a requester

Before anything that changes an account or an organisation, or reveals something about it (a restore, a removed
suppression, membership, whether an address has an account):

1. The request comes from the account's own email address (the one it signs in with), **or**
2. An owner of the organisation confirms it from inside the web app (a **Report a problem** draft sent while signed in
   carries their organisation id; check that the sender is an owner of that organisation), **or**
3. For an owner who lost access to their email: another owner of the same organisation confirms in writing, and the
   request goes to [account-recovery.md](../runbooks/account-recovery.md).

Not enough on its own: a name, a forwarded email, a screenshot, urgency, or knowing the organisation's id. A request
that fails these checks gets the "Cannot verify" reply below and nothing else. A request that looks like someone trying
to take over an account is [security-incident.md](../runbooks/security-incident.md).

> **Cannot verify.** Thank you for writing. For your security we can only act on an account at the request of its
> owner. Please write to us from the email address you sign in with, or ask an owner of your organisation to contact
> us from inside the app (Help → Report a problem).

## Cases

### Cannot connect a repository

- **Checks:** Is the GitHub App installed on the account that owns the repository, with that repository selected? The
  organisation's **Settings → Git** page lists the installations and their repositories; **Refresh list** reads them
  again. A suspended installation says so there. An organisation admin installs or changes it.
- **Runbook:** [github-app.md](../runbooks/github-app.md) (a missing delivery), [github-outage.md](../runbooks/github-outage.md).
- **Reply:**
  > To use a repository, the Nexgile GitHub App must be installed on the GitHub account or organisation that owns it,
  > with the repository selected. An owner or admin of your Nexgile organisation can check this in Settings → Git and
  > press Refresh list. If the repository is there and still cannot be used, tell us its name and the time you tried.

### The workspace does not start

- **Checks:** The workspace's state ([runner-failed.md](../runbooks/runner-failed.md)): `failed` needs the cause fixed
  and **Start**; a refused start names the reason (the organisation's running limit, a suspension). A wake that never
  ends: [runner-wake.md](../runbooks/runner-wake.md). Many at once: [support-escalation.md](../runbooks/support-escalation.md).
- **Reply:**
  > Thank you for the report. We found that your workspace stopped because `<reason in plain words>`. `<What we did.>`
  > You can start it again from its page with Start. Your files and chats are kept.

### A task is stuck

- **Checks:** Is the thread waiting for the person (Needs you)? Is it paused, or stopped by its budget? Did the runner
  stop under it (the workspace's states)? A thread that the runner resumed three times waits for **Resume**
  ([runner-wake.md](../runbooks/runner-wake.md#threads-resumed-too-often)). Provider errors in the thread:
  [ai-provider-outage.md](../runbooks/ai-provider-outage.md).
- **Reply:**
  > The task `<is waiting for your answer | stopped because …>`. Open the thread and `<answer its question | press
  > Resume>`; it continues from where it stopped.

### The agent stops with an error from the AI provider

- **Checks and replies:** [ai-provider-outage.md](../runbooks/ai-provider-outage.md), "One person's key", or the
  provider's outage.
- **Reply (a key):**
  > The error comes from `<provider>`: it refused the key saved in your workspace (`<status>`). Please create a new key
  > at `<provider>` and save it in the workspace's Settings → AI Provider (or ask your organisation's admin to replace
  > the shared one). We never see or need your key.

### Rate limited

- **Checks:** The error names the limit and when it resets (`Retry-After`, `retryAfterSeconds`). Limits per person and
  per organisation are in [limits.md](../cloud/limits.md); a gateway connection limit is
  [cannot-connect.md](../runbooks/cannot-connect.md). Many open tabs count against the connection limit.
- **Reply:**
  > You reached the limit of `<what>`, which resets `<when>`. `<If it was many tabs: "Closing the other tabs of the
  > workspace frees connections at once.">` If you need a higher limit for your work, tell us what you are doing.

### An invitation did not arrive

- **Checks:** [email-delivery.md](../runbooks/email-delivery.md), "I never got the email": `cancelled` with
  `invitation_resent` (only the newest is sent), `daily_invitation_limit`, `suppressed`. An owner or admin can
  **Resend** the invitation on the organisation's Settings → Members page, which also shows its link to copy and send
  directly.
- **Reply:**
  > We checked the invitation: `<it was sent at <time> UTC | it was not sent because …>`. Please check the spam folder.
  > The person who invited you can also resend it from the organisation's Settings → Members page, which shows a link
  > they can copy and send to you directly.

### A data export or deletion request

- **Checks:** Verify the requester first. A person exports or deletes their own data from their account page; an
  owner exports or deletes the organisation's. A person's own is on Account → Data and privacy. Requests by email, or on behalf of someone else, follow
  [privacy-requests.md](../runbooks/privacy-requests.md) (OPS-07), with its deadlines.
- **Reply:**
  > You can `<export | delete>` `<your data | your organisation's data>` yourself: `<where in the app>`. If you cannot,
  > reply to this email from the address you sign in with and we will do it within `<OPS-07's deadline>`.

### A suspected account compromise

- **Checks:** None by support beyond the facts (what they saw, when). Do not reveal anything about the account.
  Start [security-incident.md](../runbooks/security-incident.md) at once; on-call can revoke sessions and tokens
  ([account-recovery.md](../runbooks/account-recovery.md), [oauth.md](../runbooks/oauth.md) for agent tokens).
- **Reply:**
  > Thank you for telling us right away. We are looking into it now. Meanwhile, please sign out of the app on every
  > device (Account → Profile and sessions), change your password at your sign-in provider, and replace any API keys you stored in
  > Nexgile Cloud. We will write again by `<time>` UTC.

### Cannot sign in

- **Checks and replies:** [account-recovery.md](../runbooks/account-recovery.md), by the error code on the sign-in
  page.

### "I never got the email" (a notification)

- **Checks:** [email-delivery.md](../runbooks/email-delivery.md). `email_turned_off` means the person switched that
  email off in their notification settings.
- **Reply:**
  > `<We sent it at <time> UTC; please check your spam folder | It was not sent because your notification settings turn
  > off emails for <type>; you can turn them on in Account → Notifications>`.

## Closing a ticket

Close it when the customer confirms, or 5 business days after the last answer without a reply, with:

> We are closing this request. If anything is still not right, reply to this email and we will pick it up again.
