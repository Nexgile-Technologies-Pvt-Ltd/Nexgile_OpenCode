# 0030. Emails to a project come in through Cloudflare Email Routing

- Status: Accepted
- Date: 2026-12-23
- Decision: D30
- Decided by: the owner in #850 (only what a person sends in; no mailbox and no channel is read); dev168 for the mail service and the form it takes, in SRC-13
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/916

## Context

Many decisions stand in emails only. Knowledge reads a saved email (`.eml`, `.msg`; DRD-11, `apps/platform-api/src/knowledge/convert/message.ts`), but a person has to save and upload it. SRC-13 (#916) gives a project an address: what a person forwards to it becomes a file.

Until now the product sent emails and received none (`docs/cloud/notifications.md`). Receiving them needs a mail server for a domain: one that is always there, tells a forged sender from a real one, and refuses during the conversation with the sender's server. A server that takes everything and answers later sends its refusals to whoever was named as the sender, which with a forged sender is a stranger.

**What exists.** Staging runs on Fly.io behind Cloudflare ([0015](0015-fly-and-cloudflare-hosting.md)); a Worker (`infra/cloudflare/worker/site.ts`) hands requests to platform-api with a secret. Fly.io's servers can be reached on port 25 only through an address of their own, and we run no mail server.

## Options

Prices were read on 23 December 2026 on the providers' pages.

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. Cloudflare Email Routing with a Worker | Receiving is free and unlimited on every plan. The Worker counts as a request: 100,000 a day are free for the account, or 10 million a month in the paid plan (5 US dollars a month), then 0.30 dollars a million. A domain of its own, about 10 dollars a year | SPF, DKIM and DMARC are checked before the Worker runs. The Worker's answer is the server's answer, so a refusal reaches the real sender only. 25 MiB an email | One more thing at Cloudflare. A catch-all rule exists for a whole domain only, not for a subdomain |
| B. Amazon SES, receiving | Paid for each email and for its size; a bucket and a function for each email | The same checks | The email is taken first and judged later. Nothing of staging runs at AWS any more |
| C. Postmark, inbound | From 16.50 dollars a month for 10,000 emails, sent and received together | A finished JSON message | The email is taken first and judged later; one more company reads it |
| D. A mail server of our own | A machine with a public address, and somebody who looks after it | Nothing leaves our servers | We would keep a public server on port 25 up to date and running |

## Recommendation

A. It costs nothing at our size, it refuses in the right place, and it keeps no email: the Worker passes the bytes on and forgets them.

## Decision

Cloudflare Email Routing with a Worker of ours (2026-12-23).

- **The Worker decides nothing** (`infra/cloudflare/worker/mail.ts`). It posts the email, byte for byte, to `POST /api/v1/webhooks/mail` with a secret. platform-api answers whether it takes it. "No" is a refusal for good in the same words for every reason. No answer, or an error, is a temporary failure: the sender's server tries again, for days if it has to.
- **Who sent it** is what Cloudflare found (`apps/platform-api/src/knowledge/mail/sender.ts`). Only the first `Authentication-Results` field counts, and only when Cloudflare wrote it: anybody can write others below it. The domain in `From` must be the one that SPF or DKIM proves, and a failed SPF, DKIM or DMARC of that domain refuses the email. A DKIM signature alone counts only when the project's address stands in a signed `To` or `Cc`, so an email that somebody once sent elsewhere cannot be sent to us again.
- **The address is no secret and no key.** It has twelve random letters and digits, so that nobody finds it by trying, but who knows it can still send nothing: the sender must be a member with a confirmed address who may add files to the project now.
- **The mail domain is one of its own**, whose emails all go to the Worker (the catch-all rule). It must not be the domain of the company's own mailboxes.
- **Off at first**: without `PLATFORM_INBOUND_MAIL_DOMAIN` and its secret nothing is shown, and `specs.knowledge_mail` is off until an operator turns it on for an organisation.

## Consequences

- Whoever runs the service has to buy the domain, turn on Email Routing and deploy the Worker ([fly.md](../cloud/fly.md#emails-to-projects)). Until then nobody can use it. Nothing was tried with real mail servers yet; the steps are in #1104.
- Cloudflare reads each email while it passes, so it is a subprocessor for them ([subprocessors.md](../privacy/subprocessors.md)).
- A person whose company publishes neither SPF nor DKIM cannot send emails in. They save the email and upload it.
- A mailbox rule that redirects emails does not work: the sender is then somebody else. A person has to forward them. That is what the owner decided.
- An email is at most 25 MiB, attachments included; in an email a file takes a third more than on disk.

## Issues this unblocks

None waits for it.

## Until accepted

Emails are uploaded by hand, as before. (Off at first anyway, so nothing waited.)

## How to revisit

Another mail service needs a program that posts the email to the same route with the same two headers, and its own name in `sender.ts` (`MAIL_SERVICE`): the field it writes on top must be one that a sender cannot write.
