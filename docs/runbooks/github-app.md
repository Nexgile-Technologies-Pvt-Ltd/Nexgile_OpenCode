---
owner: PLT-05
last_reviewed: 2026-12-03
alerts: []
---
# The GitHub App: keys, the webhook secret and lost deliveries

Status: Draft (OPS-09, #407), from PLT-05's [github-app.md](../cloud/github-app.md). Started by people: a key or secret
to rotate on schedule or after a leak, or a customer whose repository changes (a new repository, a removed one, a
push) did not reach Nexgile. No alert rule names this runbook; PLT-05's signals are in
[github-app.md](../cloud/github-app.md#runbook).

The App has three credentials, each in the hosting's secret manager (OPS-02): the private key that signs its JWTs
(`GITHUB_APP_PRIVATE_KEY` or `_FILE`), the webhook secret that signs GitHub's deliveries (`GITHUB_APP_WEBHOOK_SECRET`)
and the client secret of its sign-in (`GITHUB_APP_CLIENT_SECRET`). Never paste any of them into a ticket, a chat or a
log line.

## When to use it

- On the rotation schedule, when someone who could read a credential leaves, or when one may have leaked (then start
  [security-incident.md](security-incident.md) as well).
- A person says a repository they added on GitHub does not show, a removed one still shows, or a pull request's state
  is old, and the [specs-pr-sync.md](specs-pr-sync.md) checks point at the delivery path.
- GitHub's **Recent Deliveries** page shows failures (401, 5xx, no answer).

## Rotating the private key

GitHub lets an App hold several private keys, so there is no gap.

1. On GitHub, the App's settings page, **Private keys → Generate a private key**. The browser downloads a `.pem` file:
   put it straight into the secret manager and delete the download.
2. Deploy it as `GITHUB_APP_PRIVATE_KEY` to every platform-api instance (OPS-03's deploy).
3. Check that tokens are issued with the new key: `github_tokens_issued_total` keeps growing and no
   `github_api_error` lines with status 401 appear for the App's JWT calls (Loki
   `{service_name="nexgile-platform-api"} | event = "github_api_error"`).
4. Delete the old key on GitHub. Installation tokens already handed out stay valid until they expire (an hour).

**After a leak**, do it the other way round: delete the leaked key on GitHub first. Every JWT signed with it stops
working at once, so token requests fail until step 2 is deployed: generate the new key before you delete the old one
and deploy it within minutes.

## Rotating the webhook secret

1. Set `GITHUB_APP_WEBHOOK_SECRET_PREVIOUS` to the current secret and `GITHUB_APP_WEBHOOK_SECRET` to a new random one
   (`openssl rand -hex 32`), and deploy. Deliveries signed with either are now accepted.
2. On GitHub's App page, change the webhook secret to the new one.
3. Watch `github_webhook_signature_invalid` (Loki) stay at 0 and `github_webhooks_total{outcome="accepted"}` keep
   growing.
4. After a day (GitHub's redeliveries of older deliveries carry the old signature), remove `_PREVIOUS` and deploy again.

After a leak, skip the day: someone with the old secret can forge deliveries, so remove `_PREVIOUS` as soon as GitHub
signs with the new secret, and redeliver what failed in between (below).

## Rotating the client secret

Generate a new client secret on the App's page, deploy it as `GITHUB_APP_CLIENT_SECRET`, check that a person can
install the App from the organisation's **Settings → Git** page (the install flow is the only use), then delete the old one on
GitHub.

## A delivery that seems lost

1. Find its `X-GitHub-Delivery` id on GitHub: the App's settings, **Advanced → Recent Deliveries** (GitHub keeps them
   for a few days, with the answer platform-api gave).
2. Look it up:

   ```sql
   select delivery_id, event, action, status, attempts, last_error, received_at from webhook_deliveries where delivery_id = '<id>';
   select status, attempts, run_at, last_error from jobs where kind = 'github.webhook' and dedupe_key like 'github:<id>:%';
   ```

3. By what you find:
   - No row, GitHub shows 401: the signature failed, so the webhook secret on GitHub and in the deployment differ.
     Fix the secret (above). It is asked for again by itself; press **Redeliver** to have it at once.
   - No row, GitHub shows no answer or a 5xx: platform-api did not take it (a deploy, an outage). The job
     `github.deliveries.lost` asks GitHub for it again within three minutes, up to twelve times. Press **Redeliver** to have it at once.
   - No row, and `github_webhook_dropped` for that delivery id: the installation sent more than 3,000 deliveries in a
     minute (OPS-13). Redeliver it from GitHub once the burst is over.
   - `failed`: the job is retrying with backoff (8 attempts); `last_error` says why.
   - `dead`: every attempt failed. Fix the cause, then press **Redeliver**: the same delivery id is queued again
     (`requeued`).
   - `ignored`: no organisation has that installation attached, or the repository is unknown. Expected for
     installations nobody attached.
4. A missed installation or repository change is also repaired by the 6-hourly sync, or at once with
   `POST /api/v1/orgs/:orgId/repositories/sync` (an owner or admin presses **Refresh list** on the organisation's
   **Settings → Git** page, at most once every 5 minutes).

Many deliveries failed (an outage, a wrong secret for an hour)? Nothing has to be done by hand: `github.deliveries.lost` asks for
them again, the oldest first, 100 a minute once one of them arrives. Watch `github_webhooks_total{outcome="asked_again"}` and the log event
`github_deliveries_asked_again`. GitHub keeps deliveries for three days: after a longer outage the 6-hourly sync catches the rest.
When the log says `github_deliveries_unknown`, GitHub did not give the list (an older GitHub server, or a refused key): redeliver
them from **Recent Deliveries** one by one, newest first, because each delivery the job applies reads GitHub's state as it is now.

## When to escalate

- A private key or the webhook secret may have leaked: [security-incident.md](security-incident.md), SEV2 at least.
- Deliveries fail for every installation for more than 30 minutes after the secret is checked: page the PLT-05 owner.
- GitHub itself is down or degraded: [github-outage.md](github-outage.md).
