# Threat model: Cloud and Specs

Status: Draft, waiting for review (OPS-05, #481)
Reviewers: Aryan (waiting), one engineer who did not write it (waiting)
Last changed: 2026-12-03

This is the threat model for the hosted products, Cloud and Specs (`docs/platform-restructure-plan.md`, sections 7.2, 7.3 and 9). It names the components, how data flows between them, where trust changes, and for every threat the mitigation, the issue that owns it, the test that proves it, and whether it blocks the launch. The agents of a customer, their Runtime and the signed packages between it and Studio have [a threat model of their own](agents-threat-model.md), the access of a Cowork workspace to Specs has [its own page](cowork-specs-access.md), and so have [the company map and questions over several sources](company-map.md). The desktop app is out of scope (DSK epic); where the cloud reuses desktop controls, they are named.

Each mitigation is built and tested in its owner issue. A threat is closed for launch when its test passes in staging (OPS-12 runs the tenant-isolation suites there) and OPS-10's launch checklist links that run.

## How to keep it true

- Add a component to [Components](#components), [Trust boundaries](#trust-boundaries) and the [STRIDE](#stride-by-component) table in the same pull request that adds it to the product, and give each new threat a row in [Threats](#threats).
- Review the whole model with Aryan and one engineer who did not write it: before PLT-08, RUN-09 and WEB-10 start, again before the penetration test (OPS-15), and whenever a component is added.
- `scripts/__tests__/security-docs.test.ts` fails when a component of OPS-05 step 1 is missing or has no STRIDE row, a STRIDE cell names no threat and no reason, a threat has no owner issue, test or launch flag, a threat's component does not name it in its STRIDE row, an owner is not an issue of the plan, the diagram leaves out a component or does not parse, or an accepted risk has no review date or is past it.

## Components

| # | Component | What it is | Owner issues |
|---|---|---|---|
| C1 | Web app | `apps/web`: the browser client (packages/app-ui screens and cloud pages), static files behind the CDN | WEB-01, WEB-10, WEB-13 |
| C2 | platform-api REST | `apps/platform-api`: `/api/v1/...` routes for sign-in, organisations, repositories, workspaces, tasks, specs and work items | PLT-01, PLT-04, PLT-13 |
| C3 | Gateway | The authenticated WebSocket (WSS) that forwards RPC from a browser to one workspace runner | PLT-08 |
| C4 | Runner | One container or microVM per workspace: the engine (server-core), the Claude Agent SDK and Pi subprocesses, `packages/browser-host` (headless Chromium), stdio MCP servers, the terminal, git checkouts on a persistent volume | RUN-01, RUN-02, RUN-09, OPS-11 |
| C5 | PostgreSQL | Every organisation's records, with row-level security | PLT-02, OPS-02 |
| C6 | Object storage | S3-compatible blobs under `orgs/<orgId>/`: uploads, large files, knowledge files, exports, blob backups | PLT-17 |
| C7 | Key management and secrets | The platform master key, each organisation's data key, provider keys, GitHub App key, signing keys | PLT-09, OPS-02 |
| C8 | GitHub App and webhooks | App installation, short-lived installation tokens, webhook intake | PLT-05, RUN-03 |
| C9 | Platform-to-runner calls | `callRunner`: 60-second tokens with subject `platform:<service>` and an `act` claim | PLT-15, RUN-01 |
| C10 | Organisation single sign-on | SAML and OIDC per organisation, verified domains | PLT-18 |
| C11 | OAuth server | OAuth 2.1 for MCP clients and the desktop app: client registration, consent, tokens | HND-06 |
| C12 | CI/CD | GitHub Actions, the image registry, staging deploys and approved production promotion | OPS-03, OPS-02 |
| C13 | Co-editing service | Real-time editing of spec documents (Yjs updates over WebSocket) | SPC-02 |
| C14 | Specs MCP endpoint | `/mcp`: specs and work items for coding agents over HTTP | HND-01 |
| C15 | Public feedback form | The two unauthenticated ways to send feedback to a project: the form, and the address that takes feedback from a customer's own application | SAG-05, BTN-1 |
| C16 | Knowledge extract service | Turns uploaded knowledge files into text for agents | SAG-02, OPS-02 |
| C17 | Email | Notifications, invitations and sign-in mail | PLT-12 |
| C18 | Customer's AI providers | Anthropic, OpenAI, DeepSeek and others, reached with the customer's keys or sign-ins | RUN-11 |
| C19 | Relay | `apps/relay`: a program that a customer runs inside their own network. It reads the sources its own file names, passes on requests to the Git servers, the Jiras and the spaces of Confluence to publish to that it names, opens connections for commands in workspaces to the systems that it names, and calls platform-api. It opens no port, except the one for the webhooks of a Git server when its file has one ([connect-relay.md](../specs/connect-relay.md), [git-relay.md](../cloud/git-relay.md), [inner-systems.md](../cloud/inner-systems.md), ADR 0031, ADR 0032, ADR 0047) | SRC-10, RPO-9, MCH-12 |
| C20 | Program on a customer's own machines | `apps/own-machine` (`nexgile-machine`): a program that a customer runs on machines of its own, so that workspaces of its organisation run there. It opens one connection to platform-api from inside, with a key that never leaves the machine, and no port ([own-machines.md](../cloud/own-machines.md), ADR 0046) | MCH-9 |

## Data flow

```mermaid
flowchart LR
  subgraph internet["Internet (untrusted)"]
    person["Person's browser"]
    mcpclient["MCP clients and desktop app"]
    github["GitHub"]
    providers["AI providers (C18)"]
    public["Anyone (feedback form, a customer's application)"]
  end
  subgraph edge["Edge"]
    cdn["CDN and edge limits"]
  end
  subgraph control["Control plane"]
    web["Web app files (C1)"]
    api["platform-api REST (C2)"]
    gw["Gateway (C3)"]
    coedit["Co-editing (C13)"]
    mcp["Specs MCP endpoint (C14)"]
    oauth["OAuth server (C11)"]
    sso["Single sign-on (C10)"]
    feedback["Feedback form (C15)"]
    extract["Knowledge extract (C16)"]
    mail["Email (C17)"]
  end
  subgraph data["Data stores"]
    db[("PostgreSQL (C5)")]
    blobs[("Object storage (C6)")]
    keys[("Secrets and keys (C7)")]
  end
  subgraph runners["Runner hosts"]
    runner["Workspace runner (C4)"]
  end
  subgraph company["A customer's own network"]
    relay["Relay (C19)"]
    sources["Confluence, SharePoint Server, file shares, Git servers"]
    machine["Own machine with workspaces (C20)"]
  end
  subgraph cicd["CI/CD (C12)"]
    actions["GitHub Actions"]
    registry[("Image registry")]
  end
  person --> cdn --> web
  cdn --> api
  cdn --> gw
  cdn --> coedit
  mcpclient --> mcp
  mcpclient --> oauth
  public --> feedback
  api --> sso
  api --> db
  api --> blobs
  api --> keys
  api -- "callRunner (C9)" --> runner
  gw -- "RPC" --> runner
  coedit --> db
  mcp --> db
  feedback --> db
  api --> extract
  extract --> blobs
  api --> mail
  github -- "webhooks (C8)" --> api
  api -- "installation tokens (C8)" --> runner
  runner -- "git, gh" --> github
  runner -- "customer keys" --> providers
  runner -- "runner credential" --> api
  relay -- "signed requests" --> api
  runner -- "git, through the relay" --> api
  relay -- "the customer's account" --> sources
  machine -- "one signed connection" --> api
  actions --> registry --> runner
  actions --> api
```

## Trust boundaries

| # | Boundary | Crossed by | What is checked there |
|---|---|---|---|
| B1 | Internet to edge and control plane | every browser, MCP client, webhook and form request | TLS, edge limits (OPS-13), session or token (PLT-03, HND-06), CSRF and `Origin` (WEB-10, SAG-05), webhook signature (PLT-05) |
| B2 | Control plane to a runner | gateway RPC, `callRunner`, installation tokens | runner access token with `ws`, `rid`, `role` (PLT-09, PLT-08, RUN-01); platform subjects only from an allow-list (PLT-15, RUN-01) |
| B3 | Runner to the internet | the agent's commands, browser, MCP servers, provider calls | egress allow-list and denials for private, link-local and internal addresses (RUN-09, OPS-11) |
| B4 | One tenant to another | anything that holds an organisation or workspace id | RBAC on every route (PLT-04), row-level security (PLT-02), `orgs/<orgId>/` keys (PLT-17), separate kernel per runner (OPS-11) |
| B5 | Repository content to the agent | `.nexgile/` steering, hooks and agents, READMEs, issues, pull request comments | the trust step (RUN-05) and the folder-trust gate (`packages/shared/src/nexgile-project/paths.ts`, `isFolderTrusted`) |
| B6 | Control plane to data stores and keys | database, storage and secret-manager credentials | least-privilege roles (`infra/db/bootstrap-roles.sql`, OPS-02), keys only in the secret manager (PLT-09) |
| B7 | CI/CD to environments | deploys and promotions | `pull_request` events only, production promotion only from a merged promotion pull request with Aryan's code-owner review (`deploy/promotions/**`), OIDC roles per environment (OPS-02, OPS-03) |
| B8 | A customer's network to the control plane | the relay's requests, always from the inside out | a one-time pairing code, then a signature over each request with the relay's own key, its time and a nonce; in the other direction the relay takes three fixed orders for documents and holds each to the list of hosts and sources in its own file (SRC-10), and single requests to a Git server, a Jira or a Confluence to publish to, which it reads, holds to a fixed list and to the repositories, projects or spaces in its file, and writes anew (RPO-9). A Git server's webhook ends at the relay, which compares its secret. An order to open one connection to a system names it by the relay's own word; the relay then calls out with a signed WebSocket for it, ends the encryption of the program with a certificate of its own authority, and reads each request before it goes on (MCH-12) |
| B9 | A customer's own machine to the control plane | one WebSocket that the program opens, which carries what a runner in our cloud is asked and asks | a one-time key that works for an hour, then a signature over the server's challenge with the machine's own key, for each connection; over the connection a machine reaches only the routes that runners have, and there only with the token of a workspace that lies on it; platform-api reaches only the machine of the workspace that it asks about, in the workspace's organisation (MCH-9) |

## Threats

Launch: **blocking** means OPS-10's launch checklist stays open until the test passes in staging; **after launch** means the component ships later (P1 or P2) or the risk is accepted below.

| # | Threat | Components | Mitigation (owner) | Test (owner) | Launch |
|---|---|---|---|---|---|
| T1 | Another organisation's data through the API (IDOR, missing filter) | C2, C5 | one RBAC check per endpoint (PLT-04), non-guessable ids, row-level security (PLT-02) | route-wide isolation suite (PLT-04), run against staging by OPS-12 | blocking |
| T2 | Escape from a runner, or a runner reaching another runner, the database or the control plane | C4, C5, C9 | separate kernel per tenant, network denials (OPS-11), resource limits (RUN-09); the gateway forwards a browser call only when RUN-10's channel table offers it, and the runner checks it again with the token's role (PLT-08, RUN-10, done) | break-out suite (RUN-09) and cross-tenant suite (OPS-12); refused-calls test of `gateway.integration.ts` (PLT-08) | blocking |
| T3 | Prompt injection from repository content (`.nexgile/` steering, hooks and agents, READMEs, issues, pull request comments) that makes the agent leak secrets or push harmful code | C4, C14, C15, C16 | explicit repository trust step (RUN-05), project hooks and steering off until trusted (`nexgile-project/paths.ts`), egress allow-list (RUN-09), no platform secret in the agent's environment (RUN-04); agents of SAG and HND only propose changes that a person accepts (SAG-01, HND-01) | poisoned-repository test and the poisoned spec, knowledge file, feedback, pull request and `/mcp` brief cases (OPS-12) | blocking |
| T4 | Token theft: GitHub installation tokens, sessions, invitation links, runner tokens, MCP tokens, provider keys | C2, C4, C7, C8, C11 | installation tokens short-lived and scoped to the workspace's repositories (PLT-05, RUN-03), runner tokens minted by the gateway per connection, valid 60 s, bound to the workspace (`aud`) and runner instance, and refused a second time by `jti`, so the browser never holds one (PLT-08, RUN-01), the gateway accepting only an exact allowed `Origin` and, when sent, a same-site `Sec-Fetch-Site`, against cross-site WebSocket hijacking (PLT-08), provider keys encrypted with the workspace key (PLT-09, RUN-04), cookies `HttpOnly`, `Secure`, `SameSite` (PLT-03, WEB-10), invitation tokens stored hashed, carried in the link's fragment, valid 7 days and accepted only by the invited verified email (PLT-04), no tokens in logs (OPS-04, OPS-07) | log scan (OPS-07), token tests (OPS-12), invitation tests (PLT-04), origin and token tests of `gateway.integration.ts` (PLT-08) | blocking |
| T5 | SSRF through the agent's `browser_tool`, HTTP MCP sources, webhooks or URL fetches by platform-api | C2, C4 | runner egress denials for link-local, private and internal addresses (OPS-11, RUN-09); platform-api outbound requests only to the hosts each calling feature names: done for GitHub in PLT-05 (only `GITHUB_API_URL` and `GITHUB_WEB_URL`, redirects not followed, a pagination `Link` to another host refused, URLs in webhook payloads never fetched), done for an organisation's OpenID Connect issuer in PLT-18 (`safeFetch`: `https:` only, every address the host resolves to public, no redirects, 10 s and 1 MiB caps, for discovery, token, keys and userinfo alike), Proposed for PLT-12 | SSRF cases (OPS-12); GitHub client tests (PLT-05, `apps/platform-api/src/modules/git/github/client.test.ts`); issuer refusal tests (PLT-18, `apps/platform-api/src/modules/sso/__tests__/oidc-provider.test.ts`, `apps/platform-api/test/sso-oidc.integration.ts`) | blocking |
| T6 | Supply chain: a compromised npm package, GitHub Action, base image or downloaded binary | C4, C12 | frozen lockfile, reviewed `trustedDependencies`, actions pinned by SHA, images by digest, SBOM, scanning (OPS-05, OPS-03) | CI gates in `security.yml` (OPS-05) | blocking |
| T7 | Abuse of compute: mining, spam, attacks on third parties | C4 | caps, abuse detection and suspension (OPS-13) | abuse and cap tests (OPS-13) | blocking |
| T8 | Account takeover (credential stuffing, OIDC misconfiguration, session fixation) | C1, C2, C10 | D4 identity (PLT-03), sign-in rate limits (PLT-03, bounded by the policy test of OPS-13) | penetration test (OPS-15) | blocking |
| T9 | Script injection through spec documents, comments or rendered Markdown | C1, C13 | sanitising renderer, CSP (WEB-10, SPC-03), separate frames origin for agent- and person-made HTML (WEB-13), also for [clickable designs and slides](../specs/clickable-designs.md#what-a-drawing-cannot-do) (KNW-5) | unit tests (WEB-10, SPC-03), penetration test (OPS-15) | blocking |
| T10 | Over-scoped MCP tokens used by coding agents | C11, C14 | OAuth tokens per person and client with `specs:read` or `specs:write` scopes, short lifetime and revocation (HND-06); scope checked on every MCP call (HND-01) | MCP token cases (OPS-12) | blocking |
| T11 | CI/CD compromise (a forked pull request reaching secrets, stolen deploy rights) | C12 | `pull_request` events only, environment reviewers, OIDC roles per environment (OPS-02, OPS-03) | review of workflow permissions, `workflows` job of `security.yml` (OPS-05) | blocking |
| T12 | Exposure through backups or exports | C5, C6 | encryption, separate backup access, short-lived signed URLs (OPS-06, OPS-07) | backup and export tests (OPS-06, OPS-07) | blocking |
| T13 | Spoofed GitHub webhooks | C8 | HMAC-SHA256 signature check over the raw body before it is parsed or stored; the previous secret only while `GITHUB_APP_WEBHOOK_SECRET_PREVIOUS` is set (PLT-05, done) | webhook tests (PLT-05, `apps/platform-api/test/github-webhooks.integration.ts`); to pass again against the staging App once it is registered | blocking |
| T14 | Operator access to customer data | C5, C6, C7 | least-privilege roles, logged break-glass access (OPS-02) | monthly access review (OPS-05, `docs/security/vulnerability-management.md`) | blocking |
| T15 | Denial of service on the gateway (many connections, huge messages) | C3 | per-person connection caps, message rate and size limits at the gateway (PLT-08), edge limit (OPS-13) | load tests (OPS-08) | blocking |
| T16 | Object storage: one organisation reaching another's files, a leaked signed link, a harmful upload served to a browser | C6 | keys built from ids only under `orgs/<orgId>/`, row-level security on `objects`, the class's `canRead` on every link, 5-minute links (24 hours for exports, bound to the requester), `attachment` disposition always, size, type and SHA-256 checked before `ready`, scanning hook (PLT-17) | storage tests (PLT-17) and the storage cases (OPS-12) | blocking |
| T17 | Single sign-on: an organisation claiming a domain it does not own (or keeping one it lost), a forged, wrapped or replayed SAML assertion, sign-in through another organisation's provider | C10 | DNS TXT domain verification, re-checked daily, a domain lapsing after missed checks, one organisation per domain (unique index), public email domains refused; SAML: a `DOCTYPE` or entity refused before parsing, the assertion signed by one of the provider's certificates (a response signature verified too), one assertion only, signature-wrapping shapes refused, encrypted assertions refused, issuer, audience, `Recipient` and `Destination` exact, 120 s of clock skew, `InResponseTo` bound to the open attempt of this browser, a replay cache every instance shares; OpenID Connect: PKCE, `state`, `nonce` and the ID token checked against the issuer's keys; no linking by email and no invitation accepted outside the organisation's verified domains (PLT-18, done) | `saml-checks.test.ts`, `oidc-provider.test.ts`, `domains.test.ts`, `sso-domains.integration.ts`, `sso-oidc.integration.ts`, `sso-saml.integration.ts` (PLT-18), penetration test (OPS-15, area 16) | after launch |
| T26 | Single sign-on enforcement: a member getting around the organisation's enforced provider, or a broken provider locking everyone out | C2, C10 | enforcement in PLT-04's `decide()` for every session and personal API token of a member at a verified domain (exact match), answered 403 `sso_required`; owners get past it (the break-glass), recorded once per session or token in the audit log, told to the other owners and alerted on when it is frequent (`SsoBreakGlassFrequent`); the platform kill switch `PLATFORM_SSO_ENFORCEMENT_OFF`; turning the provider off turns enforcement off (PLT-18, done) | `enforcement.test.ts`, `sso-enforcement.integration.ts`, the web case `apps/web/e2e/sso.e2e.ts` (PLT-18), penetration test (OPS-15, area 16) | after launch |
| T27 | The relay inside a customer's network: Nexgile, or whoever got into it, makes it read a system the customer did not name, or read or change a repository or a setting of the Git server, a ticket of a Jira's project, or a page of a space of Confluence, that its file does not name; a pairing code or a request is used by somebody else; the account of the source or of the Git server leaves the network; a workspace reaches another workspace's repositories through it | C2, C19 | three fixed orders that name a source by the relay's own word for it, a list of hosts in the customer's file that no order can change, a code that works once and for 15 minutes, requests signed with a key that never leaves the server, each nonce once, no credential in any order, answer or log, no port (SRC-10); for Git one list of requests that both sides read with the same code, each below one repository, whose path is made anew; the relay's file says for each repository whether it is reached and may be pushed to; an answer that repeats the credential is not passed on; a workspace's token opens only its own repositories and is of no use at the Git server; code on its way lies encrypted and for milliseconds (RPO-9) | relay suites (SRC-10, RPO-9, `apps/relay/test/`, `apps/platform-api/src/relay/__tests__/`), two of them with the relay, the source or the Git server and the API in processes of their own and the traffic recorded; an outside security test before the first customer (#1104) | after launch |
| T28 | A machine of a customer: somebody pairs one with a key that is not theirs, copies the certificate of one, or takes over the program and uses its connection to reach workspaces of other organisations, or orders reach a machine that Nexgile did not give | C2, C20 | a key that works once, for one hour, and is stored as its hash; a certificate for 30 days whose private key never leaves the machine and is renewed for a new key while connected; one connection for each certificate, and a second program with the same one is refused and said on the page; the organisation comes from the certificate, never from what the program says; requests of runners that come over a connection are answered only for workspaces of this machine; a removed machine is refused at once; a program is taken only when it is signed with a key that is not on our servers; every pairing, refusal and removal in the audit log (MCH-9) | `machines.integration.ts` (pairing, copies, forged signatures, other organisations, removal), `mux.test.ts` (limits of a connection) (MCH-9) | after launch |
| T29 | The systems in a customer's network that commands in workspaces use: a command, an agent that somebody fooled, or whoever got into Nexgile reaches a host, a port, a path or a database that the relay's file does not name; a workspace, a person or an organisation for which a system is not open uses it; a password of a system comes to a workspace; the authority of a relay vouches for a name of somebody else; what a program and a system say to each other is read on its way | C2, C5, C19 | only the relay's file names what is there, by name and port, and Nexgile asks for it by the relay's own word; each new system is closed until an Owner or Admin opens it, and a change of its name, address or port closes it again; the platform asks at each connection, and every 20 seconds, for the organisation, the workspace, its repositories, the person and the switch; no name is looked up on the way, so no change of the DNS leads elsewhere; the relay reads each request, refuses what could be read in two ways, and never follows a redirect; the relay signs in, and its password stands in no order, answer, record or log; its authority is limited to the names of its file (X.509 name constraints), which the platform checks before a workspace trusts it, and names that Nexgile or a model needs are refused; each connection is encrypted from the program to the relay, and what waits in the database is encrypted with the key of the organisation (MCH-12) | [systems-program](../../apps/platform-api/src/relay/systems/__tests__/systems-program.integration.ts) "60 and more ways to what the file does not name lead nowhere"; the suites beside it, `apps/relay/test/systems-*.test.ts`, and a real workspace container (`apps/web/e2e/network-systems-workspace.e2e.ts`) (MCH-12) | after launch |
| T30 | A person's own sign-in at a source: an agent's call for one person goes out as another one; somebody who works in the same workspace reads the token, or lets a call go out for a colleague who is not there; a source that points elsewhere collects tokens; a source makes the platform call an address in its own network, or repeats the token in its answer | C2, C4, C5, C7 | the token never leaves the platform, which makes the call itself (ADR 0049) and asks at each one, and every 15 seconds of a long answer, for the switch, the choice of an Owner or Admin for exactly this address, the workspace that has the source, the person's role there and that they work there now, and their sign-in; work that nobody waits for needs a choice of its own; only addresses of the source are called, over HTTPS, never in a private network, and a redirect goes back without the sign-in; what the person is known by is taken out of every answer; tokens are encrypted with the key of the organisation, end with the membership, and are given back at the service (CTL-7) | [person-sources](../../apps/platform-api/src/modules/person-sources/__tests__/person-sources.integration.ts) and `person-sources-mixed.integration.ts` beside it, with 1,000 mixed calls of three people (CTL-7) | after launch |
| T31 | Containers and system packages in a workspace: an image from the internet, or a package's script, gets a right on the machine that runs the workspace, reaches a host that is not allowed, reads what the runner or another workspace keeps, or uses up the machine | C4 | Docker runs in a small machine that is an ordinary program without a right, in the sandbox of a command and under the runner's profiles; its one way out is the workspace's own proxy; a filter in front of it refuses what would ask for more; `sudo` is user 0 of a user namespace inside the command's sandbox; memory, disk and threads have limits (MCH-5, [its own threat model](docker-in-a-workspace.md), ADR 0050) | check 43 of `infra/runner/breakout`, `infra/runner/docker-smoke.ts`, `infra/runner/system-smoke.ts`, and `rules_test.go` of the engine (MCH-5) | after launch |
| T32 | Databases beside a workspace: a command, which may do everything in PostgreSQL, MySQL and Redis, makes a server run a program, read a file or reach a host that the command itself may not; another workspace, or a program on the machine that runs the workspace, reaches a database; a password is of use elsewhere | C4 | each server is an ordinary program without a right in a sandbox of its own, under the runner's profiles, with no network, no variable of the runner and nothing but its own data to write; it listens on a socket that the runner alone sees, and a command reaches it only through a port on its own `localhost`; MySQL and Redis read and write no files for a client; the passwords are made for one workspace, stay on its disk, and are made anew when its data goes to another one (MCH-6) | check 45 of `infra/runner/breakout`, and `infra/runner/databases-smoke.ts` (MCH-6) | after launch |
| T33 | The sign-in of a workspace's work to a customer's own cloud account: a command gets a token for other work, for another workspace or for a cloud that nobody allowed; somebody with an organisation, a workspace or a repository of a chosen name is let in by a policy that was written for another one; work that an outside event started gets the rights of a person's; a token or a signing key gets out and stays good; a cloud's token opens Nexgile | C2, C4, C7 | the platform alone signs, with RSA keys that are for nothing else (their own table, address and issuer), and decides at each question from its own database: the switch, the sign-in that an administrator made for a repository or a set of rules, the workspace that has it, and that whoever asked for the work still may work there; the subject holds the organisation's fixed name, the repository and its main branch, never a name that anybody can choose, and begins with `outside:` for work from outside, which gets nothing unless an administrator said so; an audience for sets of rules belongs to one sign-in alone; a token is good for 5 to 60 minutes and says so by the platform's clock; in the workspace each piece of work sees its own folder alone, a printed token is hidden from the agent and its chat, and none is in a log; the runner and the platform take tokens of their own kind only (MCH-13, ADR 0053) | [tokens](../../apps/platform-api/src/modules/cloud-sign-ins/__tests__/tokens.integration.ts) and the tests beside it, with 200 wrong tokens at four strict checkers (`infra/dev/fake-clouds`); `apps/cloud-runner/src/cloud-sign-in`; `apps/web/e2e/cloud-sign-in-workspace.e2e.ts` in a real workspace container (MCH-13) | after launch |
| T34 | Secrets of one person in a workspace that others share: a colleague, their agent or a program of theirs reads a value from a file, a process, a terminal, a result or the page; a runner that somebody took over asks for the secrets of people who are not there; one's value takes the place of the organisation's where that must not be; somebody who left still has theirs in the workspace | C4, C5, C7 | the platform decides at each question from its own database: the switch, what the organisation allows, that the person works in this workspace, can sign in, and owns it or was there in the last 24 hours; it gives a runner the secrets of one person at a time and says so in the audit log, by name; nobody reads a value on a page, administrators neither; values are encrypted with the key of the organisation, each bound to its row, and end with the membership; in the workspace they lie in files that only the sandbox of that person's commands shows, a terminal with them is that person's alone, a turn that a second person or an event took part in has nobody's, and what tools answer has `[secret NAME]` (CTL-8) | [delivery](../../apps/platform-api/src/modules/personal-secrets/__tests__/delivery.integration.ts) and `personal-secrets.integration.ts` beside it; in the workspace [own-secrets](../../apps/cloud-runner/src/own-secrets/__tests__/own-secrets.test.ts), and with real containers [two people](../../apps/web/e2e/own-secrets-in-a-workspace.e2e.ts) (CTL-8) | after launch |
| T35 | SSH and ports from people's own computers: somebody without the right, or who lost it, has a shell or a port of a workspace; a key or a ticket that was taken from a computer opens it again; whoever is in reaches the runner, its ports or another person's shells; a shell goes on in the name of somebody who left | C2, C3, C4 | one way in, through platform-api: a program that a person signed in, or a token with the scope, asks for a signed ticket for one key or one port, and a browser's sign-in cannot; rights, membership, allowed addresses, the way of signing in, the switch and the organisation's setting are asked at each connection and every three seconds while it is open; a ticket for SSH is good once and for two minutes; the runner takes a token for one connection, and its SSH server, without root rights in a sandbox like a terminal's, the one key of that connection; each person has a sandbox of their own; ports are found in sandboxes and never by an address; what somebody left running ends with their right, which the runner asks about every 30 seconds while nobody is connected; one person's shells get a part of the processes; the machine of a thread is not reached; an entry of the audit log for each (CLI-4, [ssh.md](../cloud/ssh.md)) | `tunnels.integration.ts`, `tunnels.test.ts` and `ssh.test.ts` of the runner, check 46 of the breakout suite, `apps/web/e2e/ssh-into-a-workspace.e2e.ts` (CLI-4) | blocking |
| T36 | An organisation's own key for its data: the platform reads on after the customer took the right away, from memory, from a copy of the service that heard nothing, through a link, a job or a machine that goes on; a customer names the key of another one and reads what lies under it; a page or a log shows what the key protects while it is away; a failure of the customer's cloud is taken for a refusal, or the other way round | C2, C5, C6, C7 | each data key is wrapped with the customer's key and around it with the platform's, so neither alone opens it; a sign-in to the customer's cloud and a data key stay in memory for five minutes, and ten at most while the cloud does not answer; each key is asked once a minute, and after a second no the organisation is locked in the same transaction that stops its machines and tells every copy; the lock is asked where a call gets its place in an organisation, by every route, line, link, list over several organisations and job; the check proves with a sign-in in the name of nobody that the key is meant for this organisation alone; each file has its own key, and each piece of it is bound to organisation, file and place, so a swapped or cut file does not open (CTL-9) | [taken away](../../apps/platform-api/src/modules/customer-keys/__tests__/taken-away.integration.ts): every address of the organisation is called while the key is away, and the tests beside it; the made-up key services in `infra/dev/fake-clouds` (CTL-9) | after launch |
| T18 | Platform-to-runner calls: a stolen call token, or a platform service calling runner channels beyond its need | C9 | 60-second tokens signed with PLT-09 keys, subject `platform:<service>` with an `act` claim naming the person, a per-service channel allow-list (`PLATFORM_SERVICES`, PLT-15) enforced again by the runner (RUN-01), every call logged (PLT-10) | call tests (PLT-15, RUN-01), cross-tenant cases (OPS-12) | blocking |
| T19 | Theft of the platform master key that wraps every organisation's data key | C7 | key only in the secret manager, mounted as a file, never in state or logs, rotation command (PLT-09, OPS-02); in production, the key provider of the environment's cloud (D2: `aws-kms`, `gcp-kms`, `azure-key-vault`, `oci-vault`; PLT-09) | accepted risk in staging only (AR1); production opens only with its cloud's key provider | blocking |
| T20 | Abuse of the public feedback form, or of a copied key of a customer's feedback button or address for alarms: an unauthenticated write used for spam, cross-site posting or poisoned content | C15 | CSRF and `Origin` rule on the form route, per-project daily cap, no IP address stored, content treated as untrusted input for agents (SAG-05); for a customer's application a key that can only send, a list of allowed addresses, limits for each address and each sender, files checked by content behind one-time addresses, an optional signature (BTN-1, [feedback-senders.md](feedback-senders.md)); for alarms a secret address that is kept as a hash and ends at once, 600 calls a minute and 50 items an hour, servers and keys hidden (BTN-4) | form tests (SAG-05), the attack list (BTN-1), the address for alarms (BTN-4), poisoned feedback case (OPS-12), penetration test (OPS-15) | after launch |
| T21 | A person or service denies an action, or an attacker's actions leave no trace | C2, C3, C9, C14 | every security-relevant action written through `AuditSink` with the person, organisation and request id (PLT-10); `callRunner` and MCP calls logged (PLT-15, HND-01) | audit tests (PLT-10) | blocking |
| T22 | Co-editing: a viewer or a removed member sends document updates, or one document's updates reach another | C13 | the role checked when the socket opens and again on every update batch, one room per document id, membership changes close open sockets (SPC-02) | co-editing cases (OPS-12) | blocking |
| T23 | A crafted upload exhausts or exploits the knowledge extract service (archive bombs, parser bugs) | C16 | extraction in its own process with size, page and time limits and no network (SAG-02, OPS-02) | extract limits tests (SAG-02) | after launch |
| T24 | Email used against people: spoofed Nexgile mail, or names and titles that inject links or markup into notifications | C17 | SPF, DKIM and DMARC with `p=quarantine` (OPS-02 `dns-tls` module), interpolated values escaped (`tHtml`, FND-08), a name that holds an address written so that no mail program makes a link of it (`asRead` of `email/templates/layout.ts`), no person-supplied text in sender or subject headers (PLT-12) | DNS record tests (OPS-02), notification rendering tests (PLT-12) | blocking |
| T25 | A customer's AI provider key is sent to a host the customer did not choose, or a provider's terms are broken by hosted use | C4, C18 | keys stored per connection and sent only to that connection's endpoint, endpoint changes need the key again, hosted sign-ins only where the provider's terms allow (RUN-11) | provider connection tests (RUN-11) | blocking |

T21 to T25 are added by this model; their mitigations are proposals for the owner issues, which confirm or change them. T26 is added by PLT-18 with its enforcement, T27 by SRC-10 with the relay, T28 by MCH-9 with the machines of customers, T29 by MCH-12 with the systems in their networks, T30 by CTL-7 with people's own sign-ins, T31 by MCH-5 with Docker in a workspace, T32 by MCH-6 with databases beside a workspace, T33 by MCH-13 with the sign-in to customers' cloud accounts, T34 by CTL-8 with the secrets of one person in a shared workspace, T35 by CLI-4 with SSH and ports from people's own computers, T36 by CTL-9 with customers' own keys.

## STRIDE by component

Each cell names the threats above that apply, or why the category does not.

| Component | Spoofing | Tampering | Repudiation | Information disclosure | Denial of service | Elevation of privilege |
|---|---|---|---|---|---|---|
| C1 Web app | T8 | T9 | T21 | T4 (cookies), T9 | T15 (edge limits) | T9 |
| C2 platform-api REST | T4, T8, T27, T28, T29, T30, T33, T35 | T1 | T21 | T1, T5, T30, T33, T36 | T7, T15, T36 (edge limits, OPS-13) | T1, T26, T29, T33, T35 |
| C3 Gateway | T4 (runner access token), T35 | T2 (RPC to another runner) | T21 | T1 | T15 | T2, T35 |
| C4 Runner | T18, T30, T33, T34, T35 | T3, T6 | T21 | T3, T4, T5, T25, T31, T32, T33, T34, T35 | T7, T31 | T2, T31, T32, T35 |
| C5 PostgreSQL | T14 | T1 | T21 | T1, T2, T12, T29, T30, T34, T36 | T15 (connection pool behind the API) | T14 |
| C6 Object storage | T16 (signed links) | T16 | T21 | T12, T14, T16, T36 | T16 (size checks), T7 (quotas, PLT-11) | T16 |
| C7 Key management and secrets | T4, T33, T36 | T19 | T21 | T19, T30, T33, T34, T36 | none: read at start and cached (PLT-09) | T14, T19 |
| C8 GitHub App and webhooks | T13 | T13 | T21 | T4 | T15 (edge limits) | T4 |
| C9 Platform-to-runner calls | T18 | T18 | T21 | T18 | T2 (resource limits, RUN-09) | T18 |
| C10 Organisation single sign-on | T17 | T17 | T21 | T17 | T8 (rate limits), T26 (lockout) | T17, T26 |
| C11 OAuth server | T10 | T10 | T21 | T4, T10 | T15 (edge limits) | T10 |
| C12 CI/CD | T11 | T6 | T21 (deploy log, OPS-03) | T11 | none: not reachable by customers | T11 |
| C13 Co-editing service | T22 | T9, T22 | T21 (suggestions carry their source, SPC-04) | T22 | T15 | T22 |
| C14 Specs MCP endpoint | T10 | T3 | T21 | T10 | T15 | T10 |
| C15 Public feedback form | T20 | T3, T20 | none: anonymous by design, no IP stored (SAG-05, BTN-1) | T20 | T20 (daily cap) | T3 |
| C16 Knowledge extract service | none: called only by platform-api | T3 | T21 | T23 | T23 | T23 |
| C17 Email | T24 | T24 | T21 | T24 | T7 (sending caps, OPS-13) | none: sends only |
| C18 Customer's AI providers | T25 | T3 | T21 | T4, T25 | T7 (provider quotas belong to the customer) | T25 |
| C19 Relay | T27 | T27, T29 | T21 | T27, T29 | none: it only calls out, and Nexgile waits for it | T27, T29 |
| C20 Program on a customer's own machines | T28 | T28 | T21 | T28 | T15 (limits of streams and bytes for each connection) | T28 |

## Accepted risks

Each accepted risk needs Aryan's sign-off in a comment on #481 and is reviewed by its date, or earlier when its condition changes.

| # | Risk | Threats | Until | Signed by | Review by |
|---|---|---|---|---|---|
| AR1 | Staging runs PLT-09's `local` key provider with the master key only in the secret manager. Staging only: production refuses the `local` provider at startup (PLT-20, whatever `PLATFORM_ALLOW_LOCAL_KEYS` says) | T19 | staging runs PLT-20's key provider for its cloud (`aws-kms` on AWS, D2), which waits for the staging account (#580 A) | Aryan (owner), delegated to dev209, 2026-12-03, for staging only ([#481](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/481#issuecomment-7363071515)) | 2027-03-01 |
| AR2 | Uploads are stored unscanned behind PLT-17's safeguards (size, type and hash checks, `attachment` disposition, signed links) | T16 | Aryan decides on malware scanning | waiting for Aryan | 2027-03-01 |

## Reviews

| Date | Reviewers | Result |
|---|---|---|
| 2026-11-29 | written by dev18 | Draft; review by Aryan and one engineer who did not write it is waiting |
| 2026-12-03 | the owner's decisions on [#481](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/481#issuecomment-7363071515) (delegated to dev209) | AR1 accepted for staging only; Aryan is the security owner (D12) until he names someone else on #378. The review of the whole model is still waiting |
