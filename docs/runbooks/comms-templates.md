---
owner: OPS-09
last_reviewed: 2026-12-03
alerts: []
---
# Status page and email texts

Status: Draft (OPS-09, #407). Started by people: whoever leads an incident or plans maintenance posts these on the
status page (`NEXGILE_WEB_PUBLIC_STATUS_URL`, the web app's Help menu links it) and, when customers must act, sends
them by email. Fill in the `<…>` parts; keep the rest as written so every notice reads the same.

Rules for every text:

- Say what customers notice, not how the system works inside. Name a provider (GitHub, an AI provider, the hosting)
  only when its own status page says it has an incident.
- Never name a customer, a person, an organisation or a workspace; never include ids, logs, keys or addresses.
- Times in UTC with the date (`14:05 UTC, 3 December`); say when the next update comes and keep that promise.
- Only promise what is known. "We are investigating" is enough until the cause is known.
- Product names are D6's ([0006-product-names.md](../adr/0006-product-names.md)): "Cloud" and "Specs", written
  "Nexgile Cloud" and "Nexgile Specs" in a notice. A brand name chosen later changes them here.

## Incident start

**Title:** `<Feature> is not working` (for example "Starting workspaces is not working")

> We are investigating a problem with `<what customers notice>` in Nexgile Cloud `<and Specs>` since `<time>` UTC.
> `<What still works.>` `<What to do meanwhile, if anything.>` Your files, chats and documents are safe `<only when
> known>`. We will post an update by `<time>` UTC.

## Incident update

> `<What we know now, in one or two sentences.>` `<What customers can do.>` We will post another update by `<time>`
> UTC.

Post one at least every 30 minutes while the incident lasts ([incident-response.md](incident-response.md)), and when
anything customers notice changes.

## Resolved

> The problem with `<what customers noticed>` is fixed since `<time>` UTC. `<What, if anything, customers need to do:
> for example "Threads that stopped need Resume" or "Push the branches that failed again".>` We are sorry for the
> trouble. `<For SEV1: "We will publish a summary of what happened by <date>.">`

## Planned maintenance

Post it at least 72 hours before, and email organisation owners when they must act or when it lasts longer than 15
minutes.

> On `<date>`, from `<time>` to `<time>` UTC, `<what will not work>` while we `<what we do, in plain words: "upgrade
> the database">`. `<What keeps working.>` `<What customers should do before, if anything.>` Running workspaces
> `<keep running | stop and start again by themselves after it>`.

## Security notice

Counsel sets when and how this is sent (OPS-14), and the data breach runbook decides whether it is
([data-breach.md](data-breach.md)). Do not send it before both have answered. The text is only a starting point for
counsel:

> On `<date>`, we found `<what happened, in plain words>`. It affected `<what data or which accounts, without names>`
> between `<time>` and `<time>` UTC. We have `<what we did: "revoked the keys", "fixed the cause">`.
> `<What customers should do: "replace the API keys stored in Nexgile Cloud at your providers", or "nothing">`.
> If you have questions, reply to this email or write to `<support address>`.

## Email to organisation owners

For an incident or maintenance that needs owners to act. Send it from the support address to the owners of the
affected organisations only (OPS-10's onboarding list during the beta), never to all members.

> **Subject:** `<Action needed | Planned maintenance>`: `<one line>`
>
> Hello,
>
> `<The status page text.>`
>
> `<What you need to do, as a short list.>`
>
> The status page has the latest: `<status page address>`. Reply to this email if you need help.
>
> Nexgile support
