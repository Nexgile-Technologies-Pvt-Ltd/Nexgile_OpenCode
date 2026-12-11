---
owner: OPS-04
last_reviewed: 2026-12-10
alerts: [TlsCertificateExpiring, TlsCertificateExpiringSoon, TlsCertificateUnknown]
---
# TLS certificate

Status: Draft (OPS-04 M3, #463). Alerts: `TlsCertificateExpiringSoon` (page), `TlsCertificateExpiring` and
`TlsCertificateUnknown` (tickets), in `infra/observability/alerts/synthetics.yaml`. The checks are `tlsChecks` in
`infra/observability/synthetics/checks.ts` (Grafana Synthetic Monitoring HTTP checks; the stack is an owner item,
#580 D).

## What it means

Two certificate checks run every 5 minutes from each synthetic location and read the certificate people's browsers are
served:

- **`nexgile-tls-app`**: `https://app.<domain>/`, the one address of the web app, the API, the gateway and the MCP
  endpoint. When it expires nobody can use the product, the desktop app's cloud sign-in included.
- **`nexgile-tls-frames`**: `https://frames.<frames_domain>/frame.html`, the separate site that shows artifacts and
  previews (WEB-13). When it expires those stay blank; the rest of the app works.

`TlsCertificateExpiring` (ticket): the soonest date any location read is under 21 days away.
`TlsCertificateExpiringSoon` (page): under 7 days. Both certificates are ACM's, issued by OPS-02's `dns-tls` module
(`module.dns` for the app, `module.dns_frames` for the frames site, in `infra/tofu/envs/<env>/main.tf`) and renewed by ACM on its own from about 60 days before they expire, as long as the DNS validation records are still
in the zone and the certificate is in use. So either alert means that renewal did not happen.

`TlsCertificateUnknown` (ticket): a check has read no certificate at all for 75 minutes: the check was deleted or
turned off, its probes are offline, the site does not answer, or the handshake fails (an expired or wrong certificate
fails it). The two rules above keep the last date they had for a day, so an expired certificate still pages.

## Dashboard

Synthetic Monitoring's own pages in the stack's Grafana (Testing & synthetics > Synthetics > Checks): each run's
result per location and its log. In Explore:

- Days left per site and location: `(probe_ssl_earliest_cert_expiry{job=~"nexgile-tls-.+"} - time()) / 86400`.
- The runs: `probe_success{job=~"nexgile-tls-.+"}` (1 passed, 0 failed), by `probe`.

## First 5 minutes

1. Which site (`instance`) and how many days (`description`)? Read it yourself:
   `openssl s_client -connect app.<domain>:443 -servername app.<domain> </dev/null 2>/dev/null | openssl x509 -noout -enddate -issuer`.
   A different date from the alert's means some CDN edges serve an older certificate: note which locations.
2. In the AWS console (ACM, us-east-1 for CloudFront's certificates), open the certificate: its **Renewal status** and
   **Domain validation** say why ACM has not renewed it (`PENDING_VALIDATION`: a validation record is missing;
   `FAILED`: read the reason; `INELIGIBLE`: the certificate is no longer attached to the distribution).
3. `tofu -chdir=infra/tofu/envs/<env> plan -target=module.dns -target=module.dns_frames`: a validation record the plan wants to create was
   removed from the zone by hand.
4. `TlsCertificateUnknown` alone: open the check's last runs in Synthetic Monitoring. A failed handshake is the
   certificate (start again at 1); "connection refused" or a timeout is the site or the CDN (the web check pages too
   when it is the app); no runs at all is the check: `bun infra/observability/apply.ts synthetics --env <env>
   --dry-run` lists what differs from the repository, and the deploy's next run puts the checks back.

## Mitigations

- **A validation record is missing**: the same command with `apply` puts it back;
  ACM retries validation within hours. Resolve once a location reads the new date.
- **ACM cannot renew** (`FAILED` or `INELIGIBLE` with under 7 days left): request a new certificate through the module
  (OPS-02, `infra/tofu/modules/dns-tls`: tainting its `aws_acm_certificate.cdn` makes a new one before the old one goes,
  as the module creates before it destroys) and let the same `apply` attach it to the distribution. CloudFront serves
  the new certificate within minutes of the apply.
- **Already expired**: the same steps, with the incident process ([incident-response.md](incident-response.md)): it is a
  SEV1 for the app's site and a SEV2 for the frames site, and the status page says that people see a security warning.
- **A check deleted or changed by hand**: the deploy's `apply.ts synthetics` puts it back; nothing to do in the stack.

## When to escalate

- Under 3 days left and the renewal is not moving: OPS-02's owner (Aryan) and AWS support, with the certificate's ARN.
- The domain's delegation from `nexgile.com` is broken (validation and every lookup fail): Aryan, who holds the parent
  zone.
