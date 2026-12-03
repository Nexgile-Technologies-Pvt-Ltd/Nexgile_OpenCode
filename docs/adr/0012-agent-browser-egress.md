# 0012. Agent browser egress in the cloud

- Status: Accepted
- Date: 2026-12-03
- Decision: D12
- Decided by: Aryan (owner, acting as security owner), delegated to dev209 on 2026-12-02
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/378#issuecomment-7362878164

## Context

In the cloud, the agent's browser (RUN-06, headless Chromium inside the workspace's runner) and its commands run code from repositories, web pages and people the platform does not control. How far that browser may reach decides how much data a prompt-injected agent could send out and how much abuse could leave from our addresses.

The desktop sandbox already has an allow-list proxy: `startEgressProxy` (`packages/shared/src/sandbox/egress-proxy.ts:145`) lets a sandboxed command's connection through only when the host is on the allow-list, for `CONNECT` and plain HTTP. RUN-09 builds the cloud egress gateway on it, with a per-workspace allow-list (entries `host`, `*.domain` or `host:port`) and an address check after DNS that refuses loopback, RFC 1918, `100.64.0.0/10`, link-local `169.254.0.0/16`, `fd00::/8`, `fe80::/10` and `::1`. RUN-06 proposes a separate `browse` listener on that gateway, with a per-runner secret in `Proxy-Authorization`, that lets the agent's browser reach public hosts on ports 80 and 443 only, in a mode set by `NEXGILE_EGRESS_BROWSE_MODE` (`allowlist`, or `public` once approved; the runner refuses `public` unless `NEXGILE_EGRESS_BROWSE_APPROVED=D12`).

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) The agent's browser reaches only RUN-09's per-workspace allow-list | Owners add hosts one by one; research and documentation lookups fail until they do | Smallest exfiltration and abuse surface; every reachable host is a choice someone made | The browser is far less useful for open-ended research; people widen the allow-list carelessly (`*.com`) |
| (b) Any public host on ports 80 and 443 through RUN-06's `browse` listener, never private, link-local or metadata addresses | The `browse` listener, its address checks after DNS and its abuse monitoring | The browser works as on the desktop for public sites | A prompt-injected agent can post repository code or secrets to any site; our egress addresses can be used for scraping, spam or attacks |
| (c) Option (b) only for organisations whose admin turns it on (an organisation setting, PLT-04) | (b) plus a per-organisation switch and its audit event (PLT-10) | Each customer accepts the risk for itself | Same risks as (b) for those organisations; support load when one organisation's traffic harms our address reputation |

## Recommendation

Option (a) until a named security owner approves (b) or (c) in writing on #378. Before any widening, OPS-05's threat model must cover these risks, each with a control and a test (OPS-12):

1. **Data exfiltration through prompt injection:** a page or repository file tells the agent to send code, secrets or session content to an outside host (form posts, query strings, image URLs, WebSockets).
2. **Server-side request forgery:** reaching the cloud metadata service, the control plane's internal listener, other runners or private ranges, including through DNS rebinding, redirects, IPv6 and IPv4-mapped addresses.
3. **Abuse from our addresses:** scraping, credential stuffing, spam, denial of service or attacks on third parties, which harm the egress IPs' reputation and break other customers' allow-lists (OPS-13 sets the limits).
4. **Credential and cookie leakage:** saved sign-ins and test accounts (RUN-18) used on sites the person did not intend.
5. **Downloads:** malware or very large files written into the workspace volume.
6. **Legal and cost:** site terms, copyright, and bandwidth cost per workspace (OPS-08).

The security owner is a person Aryan names in a comment on #378; until then, `Decided by` says so and the default holds.

## Decision

Accepted: option (a), RUN-09's allow-list only. Aryan is the security owner until he names someone else on #378. Neither (b) nor (c) is approved; a widening needs OPS-05's threat-model rows with a control and a test each, and a new ADR that supersedes this one.

## Consequences

- RUN-06 ships with `NEXGILE_EGRESS_BROWSE_MODE=allowlist` as the only allowed value; PLT-07 passes no other value to runners.
- Ports other than 80 and 443 stay refused in every mode, and private, link-local and metadata addresses are refused after DNS in every mode (RUN-06, RUN-09).
- Even if (b) is approved, an organisation setting can keep its workspaces in `allowlist` mode (RUN-06).

## Issues this unblocks

RUN-06, RUN-09.

## Until accepted

RUN-09's allow-list only until a security owner approves wider access. The agent's browser uses the same per-workspace allow-list as commands, and the runner refuses `NEXGILE_EGRESS_BROWSE_MODE=public`.

## How to revisit

Look at this again when Aryan names the security owner and OPS-05's threat model covers the six risks above, or after OPS-15's penetration test. Approval of (b) or (c) is recorded as a new ADR that supersedes this one, linking the security owner's comment.
