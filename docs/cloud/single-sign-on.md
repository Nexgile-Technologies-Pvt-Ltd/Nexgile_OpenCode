# Single sign-on

Companies sign their people in to Nexgile Cloud and Specs with their own identity provider (Okta, Microsoft Entra ID,
Google Workspace and others). An organisation first proves it owns its email domains; the identity providers, the
routing of sign-ins by domain and the enforcement build on those domains.

This page grows with PLT-18 (issue #479), which lands in four parts:

| Part | What it adds | State |
|---|---|---|
| M1 | Verified domains, the daily re-check, `org.sso.manage`, the plan feature `features.sso` | on `main` |
| M2 | OpenID Connect providers, sign-in routing by domain and by organisation, just-in-time membership | on `main` |
| M3 | SAML 2.0 providers, the certificate check, the replay cache (the library choice is recorded here) | on `main` |
| M4 | Enforcement with the owners' break-glass, the settings page `/o/<slug>/settings/sso`, setup guides | on `main` |

The code is `apps/platform-api/src/modules/sso/`: `domains.ts` (the name rules, the token and its record),
`public-email-domains.ts`, `dns.ts` (`DomainTxtResolver`), `service.ts`, `store.ts` (`org_domains`), `handlers.ts`
(the domain routes), `jobs.ts` (the daily re-check and the hourly cleanup) and `hooks.ts` (a deleted organisation's
domains and providers); for the providers `providers-store.ts` (`org_identity_providers`), `provider-handlers.ts`
(their routes), `oidc-provider.ts` (`OrgOidcProvider`), `outbound.ts` (every call to a provider),
`attribute-map.ts`, `sign-in.ts` (starting a sign-in), `auth-handlers.ts` (the public sign-in routes),
`sign-in-flow.ts` (what both kinds share at the end of a sign-in), `jit.ts` (just-in-time membership) and `group-roles.ts` (the roles
that groups give); for SAML
`saml.ts` (`OrgSamlProvider`, the metadata and every check of a response), `saml-handlers.ts` (the SAML routes) and
`saml-store.ts` (the replay cache). Enforcement is part of PLT-04's `decide()` (`apps/platform-api/src/authz/authorize.ts`),
and `break-glass.ts` records an owner's way past it. The routes' schemas are
`packages/platform-client/src/schemas/sso.ts`. The web app's page is `apps/web/src/settings/pages/SsoPage.tsx`, with
its rules in `sso-model.ts`.

An organisation can also be reached only [from its own addresses](allowed-addresses.md), whatever way its people sign in.

The [company's directory](directory.md) (SCIM) adds people, gives roles by group and takes away the access of those who leave.

Setup guides: [Okta](single-sign-on-okta.md), [Microsoft Entra ID](single-sign-on-entra-id.md) and
[Google Workspace](single-sign-on-google-workspace.md).

- [Who can do what](#who-can-do-what)
- [Verifying a domain](#verifying-a-domain)
- [Which names can be verified](#which-names-can-be-verified)
- [One organisation per domain](#one-organisation-per-domain)
- [The daily re-check and lapsed domains](#the-daily-re-check-and-lapsed-domains)
- [People of your domains](#people-of-your-domains)
- [Identity providers](#identity-providers)
- [Signing in through an organisation's provider](#signing-in-through-an-organisations-provider)
- [Accounts, membership and sessions](#accounts-membership-and-sessions)
- [When an address goes to somebody else](#when-an-address-goes-to-somebody-else)
- [Roles from groups](#roles-from-groups)
- [Enforcement](#enforcement)
- [The settings page](#the-settings-page)
- [Calls to the provider](#calls-to-the-provider)
- [SAML providers](#saml-providers)
- [The SAML library](#the-saml-library)
- [Routes](#routes)
- [Limits](#limits)
- [DNS lookups](#dns-lookups)
- [Records, audit events, logs and metrics](#records-audit-events-logs-and-metrics)
- [Trying it locally](#trying-it-locally)

## Who can do what

Single sign-on is configured by the organisation's **owners** only: the action `org.sso.manage`
([organisations-and-roles.md](organisations-and-roles.md)). Admins, editors and viewers get 403 on every route here;
someone outside the organisation gets 404.

An owner who may not change the company's DNS or identity provider hands the first part of this over: a colleague who is no
member can add and check domains, connect a provider and test it, for 7 days. Turning it on stays with the owners
([setup.md](setup.md)).

Every change (of a domain or an identity provider, and a provider's Test) needs a sign-in within the last 5 minutes: otherwise the answer
is 401 `reauth_required` with `details.signInUrl`, which signs the owner in again and comes back. Reading the list does
not.

Single sign-on is a plan feature: the organisation's plan needs `"features": { "sso": true }`
([usage-and-quotas.md](usage-and-quotas.md)). Without it every route answers 402 `quota_exceeded` with
`details.limitKey: 'features.sso'`. Which plans include it is a product decision recorded in the plans file; the test
plan `sso-test` in `apps/platform-api/test/fixtures/plans/dev-plans.json` has it.

## Verifying a domain

1. An owner adds the domain (`POST /api/v1/orgs/:orgId/domains` with `{ "domain": "acme.com" }`). It is `pending`,
   and the answer holds the record to publish:

   | Type | Name | Value |
   |---|---|---|
   | `TXT` | `_nexgile-verification.acme.com` | `nexgile-domain-verification=<token>` |

2. The owner adds that TXT record at the domain's DNS provider. Other TXT records of the name may stay.
3. Verify (`POST …/domains/:domainId/verify`) looks the record up. When one of the name's TXT records holds the value,
   the domain is `verified`. The answer always says what the check found in `check.result`:
   - `found`: verified (or, for a domain already verified, the check is recorded);
   - `missing`: no record with this value yet. DNS changes can take minutes to hours to reach every server; try again
     later;
   - `unavailable`: DNS did not answer. Nothing changed; try again later.

The token is 32 random bytes. The database keeps its SHA-256, which a record is compared with, and the token encrypted
with the organisation's data key ([secrets-and-keys.md](secrets-and-keys.md)), so an owner can see the record again in
the list. The token proves nothing by itself: what proves the organisation owns the domain is that it could publish
the record.

A domain also verifies the names under it only if they are added and verified themselves: `acme.com` and
`eu.acme.com` are two domains.

## Which names can be verified

A domain is a DNS name an email address can end in. It is stored in lower case, international names in punycode
(`bücher.de` is `xn--bcher-kva.de`), without a trailing dot. These are refused with 400 `validation_failed`
(`details[0].path` is `body.domain`):

- an IP address, a wildcard (`*.acme.com`), an email address, a URL;
- a name of one label (`intranet`), or of more than 253 characters, or with a label that is not 1 to 63 of
  `a-z 0-9 -` (no `-` first or last), or that ends in a numeric label;
- a special-use name: `localhost`, `.local`, `.invalid`, `.onion`, `.arpa`, `.internal`, `.alt`;
- a common public suffix on its own (`co.uk`, `com.au`, `github.io` and a few more). Names under them are fine
  (`acme.co.uk`). This is not a full public suffix list; the record is what proves ownership.

Public email domains, where anyone can get an address (`gmail.com`, `outlook.com`, `icloud.com`, `proton.me` and the
others in `public-email-domains.ts`), and names under them are refused with 400 `domain_not_allowed`. Their addresses
belong to the provider's users, not to one company. The list is reviewed by the security owner (OPS-05); add a
provider there when it gives addresses to the public.

Adding a domain the organisation already has is 409 `conflict` with `details.reason: 'domain_exists'`. An
organisation has at most 20 domains in any state (`SSO_DOMAINS_MAX`): the next is 409 `conflict` with
`details.reason: 'domain_limit'`.

## One organisation per domain

Any organisation may add any domain and get its own token, but only one can have it `verified`. When another
organisation has verified it, Verify answers 409 `domain_taken`, which never names that organisation. Two
organisations verifying one domain at the same moment end with one `verified`: a partial unique index on
`org_domains (domain) where state = 'verified'` decides, across organisations, whatever row-level security shows.

When the domain changes hands, its new owner removes the old record and publishes their own. The old organisation's
domain lapses after 7 days without its record (below), or its owner removes it; the new organisation can then verify
it.

## The daily re-check and lapsed domains

`sso.domains.recheck` runs every day on the worker. It lists the verified domains of every organisation and queues
one `sso.domains.recheck_one` per domain, which looks the record up again:

- found: the domain stays verified, and any count of missing days starts again;
- missing: one more day without the record (at most one per UTC day, so a job that runs twice counts once). After
  **7 days in a row** without it, the domain is `lapsed`: it no longer counts for single sign-on, the event
  `sso.domain.lapsed` is audited, and every owner gets one `sso.domain_lapsed` notification
  ([notifications.md](notifications.md)), by email too;
- DNS did not answer: nothing changes. A DNS outage never lapses a domain.

An owner verifies a lapsed domain again with Verify once the record is back; it is then verified afresh.

## People of your domains

A verified domain also says whose colleagues sign in for the first time. Under **Domains** an owner chooses what people with
an address there may do (`orgs.domainJoin.set`; it needs a sign-in within 5 minutes and is audited as
`org.domain_join_changed`):

- **Come in by invitation only**, which is how every organisation starts. The first page tells them that their company is
  here and to ask an administrator; it does not say which organisation it is.
- **Can join by themselves, as viewers** or **as editors**. The first page offers the organisation by name, with one button.
  Joining takes a seat like an invitation does and is audited as `member.domain_joined`.

The address must be confirmed, and the domain must be verified at that moment: a lapsed domain lets nobody in. With
enforcement on, joining goes through your provider as everything else does. An owner can take the choice back at any time;
who has joined stays. No provider is needed for this. See
[organisations and roles](organisations-and-roles.md) for the routes.

**Keep them in this organisation**, below that choice, stops people of your domains from making organisations and personal
spaces of their own. Owners and administrators still can, and whoever has one keeps it. **People of your domains who are not
here** lists who has an account and is not in the organisation, with a button that invites them. The rules are in
[organisations and roles](organisations-and-roles.md#keeping-the-people-of-a-domain-in-the-organisation).

## Identity providers

An organisation has at most 5 identity providers and at most one `active` one, OpenID Connect (`kind: 'oidc'`) or
SAML 2.0 (`kind: 'saml'`, see [SAML providers](#saml-providers)). For OpenID Connect an owner registers Nexgile as a
web application (a confidential client) at the provider, with the redirect URI the provider's answer shows
(`redirectUri`, always `<PLATFORM_PUBLIC_URL>/api/v1/auth/sso/oidc/callback`), and gives:

| Field | What |
|---|---|
| `displayName` | 1 to 80 characters |
| `oidcIssuer` | the issuer URL (at most 2,048 characters): `https:` outside `development` and `test`, no user name, query or fragment; stored without a trailing `/` |
| `oidcClientId`, `oidcClientSecret` | at most 512 characters each. The secret is stored only encrypted with the organisation's data key (PLT-09 `encryptForOrg`, label `idp-secret`, the provider's id in the authenticated data) and never answered: a provider shows `hasClientSecret: true` |
| `attributeMap` | `{ email, name, groups }`: the claim names for the person's email, name and groups (at most 128 characters each); `email`, `name` and `groups` by default. Microsoft Entra ID without an `email` claim: `{ "email": "upn" }` |
| `jitEnabled`, `defaultRole` | just-in-time membership (off by default) and its role, `viewer` (default) or `editor` |
| `groupRoles` | [roles from groups](#roles-from-groups): at most 50 of `{ group, role }`, each group once, with the role `admin`, `editor` or `viewer`; none by default |
| `sessionMaxHours` | 1 to 168 (default 24): how long a session made through the provider lasts at most |

A provider goes `draft` → `tested` → `active`, and any state → `disabled`:

- **Test** (`POST …/sso/providers/:providerId/test`) reads the issuer's discovery document, checks the endpoints the
  server will call (see [Calls to the provider](#calls-to-the-provider)) and answers `{ url }`: the provider's sign-in
  page for this browser, with the owner's email as `login_hint`. An unreachable or refused issuer answers 400
  `validation_failed` naming `oidcIssuer` and why. The test changes no session: back from the provider, the browser
  goes to `/o/<slug>/settings/sso?test=succeeded` or `?test=failed&reason=<code>`, a draft becomes `tested`, and the
  provider shows what it received (`lastTest.attributes`, every claim but the protocol ones, at most 50 of 512
  characters) for 10 minutes; the hourly `sso.cleanup` job clears them. A test started before the issuer, client id or
  secret changed fails with `config_changed`.
- **Activate** works only from `tested` (409 `not_tested`); a second active provider is refused (409
  `active_provider_exists`), also when two owners activate two providers at the same moment (a unique index decides).
- **Update** of the issuer, client id or secret makes a tested provider a draft again. For the active provider another issuer
  or client id is refused (409 `provider_active`: disable it first), and a new secret waits for its first use ([a new client
  secret](#a-new-client-secret)). Other fields change in any state.
- **Disable** and **delete** revoke every session the provider made (`revoked_reason: 'sso_provider_disabled'`; those
  people sign in again through the default provider); a disabled provider cannot be tested again (409
  `provider_disabled`): add it again. A deleted organisation's providers are deleted by its `onOrgDeleted` hook, after
  their sessions are revoked.

### A new client secret

Most identity providers let a client secret work for two years at the most, and some for a few months. With its last day over nobody
signs in through the provider any more. So:

- **Its last day** (`oidcClientSecretEndsOn`, a day, optional) is entered with the secret, as the identity provider shows it. It stands
  at the provider on the settings page, from 30 days before on as a notice. An identity provider tells nobody this day by itself.
- **The next one while the provider is on.** `PATCH …/sso/providers/:providerId` with `oidcClientSecret` (and its day) keeps the
  provider on. The new secret is used from the next sign-in on. As soon as the identity provider accepts it, it takes the place of the
  one before, with its day, and the one before is deleted. Nobody is signed out and enforcement stays.
- **One that does not work locks nobody out.** When the identity provider does not know the new secret (`invalid_client`,
  `unauthorized_client` or 401), the same sign-in goes on with the one before. The new one is then tried again every 10 minutes at the
  earliest, because some identity providers need a while until a new secret works everywhere.
- **Test sign-in** of the provider tries the new secret alone, at once, so its result tells about the new one.
- `oidc.nextClientSecret` of the provider says that one waits: `since`, `endsOn`, and `refusedAt` when it did not work. `oidcClientSecret:
  null` takes it away. A secret that is entered meanwhile takes its place. `oidcClientSecretEndsOn` alone changes the day of the newest one.

## Signing in through an organisation's provider

- **By email domain.** `GET /api/v1/auth/sign-in?loginHint=<email>` ([sign-in.md](sign-in.md)) starts the sign-in at
  the organisation's provider when the email's domain is `verified` by an organisation whose provider is `active`;
  any other email signs in through the default provider as before. The lookup is one query by the domain.
- **By organisation.** `GET /api/v1/auth/sso/:orgSlug?returnTo=<path>` (a "Sign in with your company" link) starts
  it at that organisation's active provider. An unknown slug and an organisation without an active provider both
  answer `/sign-in?error=sso_unavailable`, so slugs are not revealed.
- **Discover.** `POST /api/v1/auth/sso/discover` `{ email }` answers `{ method: 'sso' }` for an email that would go
  to an organisation's provider, `{ method: 'default' }` otherwise; never which organisation.

The attempt, its binding cookie, `returnTo` (a relative path, else `/`), PKCE S256, `state` and `nonce` are those of
the default sign-in ([sign-in.md](sign-in.md)); the attempt also names the organisation and the provider, and the
callback `GET /api/v1/auth/sso/oidc/callback` accepts only such attempts (and the default callback only its own). The
same lockout counts failed callbacks of both. The provider must still be `active` when the browser comes back
(otherwise `/sign-in?error=provider_unavailable`). Errors the person can see: those of [sign-in.md](sign-in.md), plus
`sso_unavailable`, `attribute_missing` (the provider sent no usable email) and `seats_full`.

## A new sign-in for a signature

Where a spec asks for [signatures](../specs/signatures.md) (SGN-11), whoever signs has to sign in again right then. A person who came
through the organisation's provider is sent there with a request for a new sign-in, and the answer has to say that it was one:

| Protocol | What Nexgile asks | What the answer has to have |
|---|---|---|
| OpenID Connect | `prompt=login` and `max_age=0` | `auth_time` in the ID token: when the person signed in |
| SAML | `ForceAuthn="true"` in the `AuthnRequest` | `AuthnInstant` in the `AuthnStatement` |

The time has to be later than the moment at which the person chose what their signature means. When the provider lets them in on an
earlier sign-in, or does not say when it asked them, they are signed in as always, but the signature is refused with "You were let in
without being asked to sign in again" (`old_sign_in`). Nexgile measures the age of the sign-in on the provider's own clock, so clocks that
differ do no harm.

What to set at each provider: [Entra ID](single-sign-on-entra-id.md#signatures), [Okta](single-sign-on-okta.md#signatures),
[Google Workspace](single-sign-on-google-workspace.md#signatures). Try it with one spec before you ask for signatures everywhere. To
start such a sign-in by hand: `GET /api/v1/auth/sso/:orgSlug?prompt=login&maxAge=0&returnTo=<path>`.

## Accounts, membership and sessions

- The identity is stored as provider `org:<providerId>` with the ID token's `sub`.
- **Linking.** A person who already has an account with the same email is linked to the new identity only when the
  email's domain is verified by this organisation (its provider speaks for those mailboxes). Otherwise the default
  rule stands: `/sign-in?error=account_exists`. Outside the organisation's verified domains the provider's email
  counts as unverified, whatever its `email_verified` claim says, so it never accepts another organisation's
  invitation. An account of which the provider has said before that it is somebody else's is never linked
  ([When an address goes to somebody else](#when-an-address-goes-to-somebody-else)).
- **Just-in-time membership.** With `jitEnabled`, a person who is not a member gets one with `defaultRole`, under the
  same seat count as invitations (the plan's `members.max`): a full organisation refuses the sign-in with
  `seats_full` before any session is made. A person whom an owner or admin removed after they last joined gets no
  membership (`jit_skipped: 'removed'` in the audit row) until they accept a new invitation. The owners and admins
  hear of a new member as for an invitation.
- **Signed in and not added.** Somebody the provider let in who is no member (just-in-time membership is off, or they were
  removed) lands on `/welcome`, which says that nobody has added them yet and whom to ask, instead of on the organisation's
  home, which is not found for them, or on the start page, when they have no other organisation.
- **Sessions** made through the provider record it (`user_sessions.identity_provider_id`) and end at most
  `sessionMaxHours` after they start, so a person removed at the company's provider loses access within that time. With the
  [company's directory](directory.md) connected they lose it at once, and their membership and API tokens with it.

## When an address goes to somebody else

People marry, a company takes another domain, and a year after Lena Meier has left, `lena.meier@` goes to the next Lena Meier. An account belongs to
the person, and the provider tells two people apart by the number that it gives each of them (`sub`, or the persistent NameID of SAML).

| What happens at the company | What happens here |
|---|---|
| Somebody gets another address | With their next sign-in their account has the new one. Nothing else changes |
| A new colleague gets the address of somebody who has left | They get an account of their own with their first sign-in. The account of the person before goes on without an address: a code sent to it opens the new colleague's account from then on, and no email for the one before goes there. If the one before is still a member, remove them on the Members page: they stand there without an address |
| The directory deletes somebody and adds them again | Their account is the same one, also with another address |
| An administrator deletes an account at the provider and makes a new one for the same person | That is a new number, so it is a new person here as well, with an account of their own |
| The provider gets another client, or the organisation another provider | Everybody can have another number then, so an account is found by its address once more |
| Somebody elsewhere has an account with the address, which nobody proved: the provider of another organisation says any address it likes | The person of the company gets an account of their own. Whoever opened the other one keeps it, without the address. An account that this organisation's own provider made is theirs, also from before the domain was verified |
| Another organisation has verified the domain since | The provider of the one before no longer signs these people in: `/sign-in?error=domain_not_allowed`. A domain that only lapsed changes nothing for whoever signed in before |

The audit row of the sign-in (`auth.sso.sign_in.succeeded`) names the account that had the address until then as `address_from`.

**Without such a number nobody can tell.** A SAML provider that sends only the address, in whatever format of the NameID, does not say that
somebody else has it now. With the [company's directory](directory.md) connected, the directory says it. Without one, somebody with another
address gets a new and empty account, and a new colleague with an old address gets the account of the one before. So choose a NameID
that never changes: [Entra ID](single-sign-on-entra-id.md), [Okta](single-sign-on-okta.md), [Google Workspace](single-sign-on-google-workspace.md). OpenID
Connect always has one.

**A sign-in by email knows the mailbox and nothing else.** Before an address goes to somebody else in an organisation without single sign-on,
have the account of the one before deleted.

## Roles from groups

A company with 300 people does not want to give each of them a role by hand. An owner says which group of the identity provider has which
role here (`groupRoles`, on the settings page **Roles from groups**), and each sign-in through the provider sets the role of the person who
signs in:

| The person | Their role after the sign-in |
|---|---|
| is in one of the groups | the role of that group, also when somebody had chosen another one here |
| is in several of them | the highest: admin before editor before viewer |
| is in none of them, and their role came from a group | the role for new members (`defaultRole`): the company took them out of the group |
| is in none of them, and somebody here chose their role | as it was |
| is an owner | owner. A group makes nobody an owner and takes nobody's ownership away, so a list kept elsewhere cannot lock the organisation out |
| is not a member yet | with just-in-time membership on, a member with the role of the group, or `defaultRole`; with it off, nobody is added |
| is in too many groups for a token | as it was (below) |

- **A name counts exactly as the provider sends it**, capital letters included. Microsoft Entra ID sends the ids of groups unless it is told
  otherwise. After a **Test**, the settings page offers the groups that the provider sent for the owner (`lastTest.groups`), to add with one
  press.
- **When it takes effect.** At the sign-in, in every session the person has. With the [company's directory](directory.md) connected, also when the
  group changes there. Without it, somebody taken out of a group at the company keeps the role here until they sign in again, which is at most
  `sessionMaxHours` later for sessions made through the provider. To take a right away at once, change the role on the members page: that holds
  until their next sign-in. Remove the person to keep them out.
- **Where the groups are.** OpenID Connect: a claim of the ID token, or of userinfo when the token has none. SAML: an attribute of the
  assertion. It is called `groups` unless the owner names another (**Claim or attribute with the groups**). A list of names counts, and so does a single
  name. Nexgile asks for the scope `groups` when an organisation has groups with a role (or named the claim), and at an owner's **Test**, where the
  provider's discovery document lists the scope; Okta, Dex and authentik do. Others (Entra ID, Keycloak) would refuse a sign-in with a scope they do not know, so
  there the claim is set up at the provider.
- **Too many groups for a token.** Entra ID leaves the groups out for somebody in more than 200 of them (150 with SAML) and sends
  a pointer in their place (`_claim_names`, `hasgroups` or the attribute `…/claims/groups.link`). Then nothing is known about them, and the role stays;
  a test says so (`lastTest.groups` is null). The same holds when userinfo, where the groups could be, does not answer.
- **Members** shows owners and admins (and the person) beside a role which group gave it (`roleGroup`). Changing the role by hand takes
  that off.
- **Off.** With an empty table, and after the provider was turned off or removed, everybody keeps the role they have, as if it had been chosen here.
- Each change writes `sso.member.role_changed` (`from`, `to`, the `group` or null, `provider_id`; actor `system` `sso.groups`) and appears in the
  activity feed like a change by hand, and what follows a change of a role follows too: approvals somebody may no longer give are withdrawn.
  A new member's row (`sso.member.jit_added`) names the group.

Setting it up: [Okta](single-sign-on-okta.md#roles-from-groups), [Entra ID](single-sign-on-entra-id.md#roles-from-groups),
[Google Workspace](single-sign-on-google-workspace.md#roles-from-groups).

## Enforcement

With enforcement on, members whose email address is at one of the organisation's **verified** domains must sign in
through its active provider to use the organisation. It is a setting of the active provider (`enforced`), changed with
`PATCH /api/v1/orgs/:orgId/sso/settings` `{ "enforced": true }`; turning it on needs an active provider (else 409
`conflict`, `no_active_provider`) and at least one verified domain (409 `conflict`, `no_verified_domain`).

PLT-04's `decide()` checks it for every request to the organisation's routes and for the gateway's upgrade checks
(PLT-08), after the role and the suspension:

| Who | With enforcement on |
|---|---|
| A member at a verified domain, signed in through the organisation's provider (`user_sessions.identity_provider_id` is that provider) | allowed |
| A member at a verified domain, signed in through the default provider or another organisation's | 403 `sso_required` with `details.signInUrl` |
| A member at a verified domain, with a personal API token | 403 `sso_required` (a token is never a single sign-on sign-in); a new one is not made: 409 `sso_enforced` ([api-tokens.md](api-tokens.md)) |
| A member at a verified domain, through an app they connected (a coding agent, the desktop app; [oauth.md](oauth.md)) | allowed while the sign-in through the organisation's provider lasts in which they allowed the app (`oauth_grants.identity_provider_until`); after it, or allowed in another sign-in, 403 `sso_required` until they sign the app in again |
| The specs agent, working for a member (its chat, its jobs, automations) | not affected: platform-api let the person start it, and makes its tokens itself |
| A member at any other domain (a contractor) | allowed: they keep the default provider |
| An owner at a verified domain, not through the provider | allowed: the break-glass, below |
| Service tokens, PLT-12's notifier and other system principals | not affected |

**What is open already** ends too. When enforcement is turned on, or a domain is verified while it is on, the lines to workspaces (4106 `sso_required`), the
documents that are written in together (4403 `sso_required`) and the event streams of the organisation end at once for everybody at a verified domain who signed
in elsewhere. The gateway also looks again every minute. The page asks again by itself, and hears where to sign in.

`details.signInUrl` is `/api/v1/auth/sso/<slug>?returnTo=/o/<slug>/agents`: the organisation's provider, back to its
home page. The web app shows `web.signIn.ssoRequired`, replaces `returnTo` with the page the person was on, and goes
there ([sign-in.md](sign-in.md)). A domain is matched exactly (the part after `@` of the person's primary email,
lower case): `eng.acme.com` is not covered by `acme.com`. A domain that lapses stops enforcing at once, because only
`verified` domains count; so does disabling or deleting the provider (disabling sets `enforced = false`).

**Break-glass.** An owner is never locked out by a broken provider: an owner at a verified domain still gets in through
the default sign-in, a personal API token or an app they connected. An owner who signs in with a code by email is sent
to the provider like everybody at the domain; back on the sign-in page within 10 minutes in the same tab, the page
offers **Email me a code instead** beside the company's sign-in. The first such request of each session or token writes
`sso_break_glass_uses` (one row per organisation, provider and `session:<id>`, `token:<id>` or `oauth:<grant id>`; two
requests at once insert one), the audit event `sso.break_glass_used` (`via`: `session`, `api_token` or `oauth`), the
notification `sso.break_glass_used` to the other owners (in the inbox and by email; PLT-12), the metric
`sso_break_glass_total{via}` and the log `sso_break_glass` (warn: organisation, provider, user). Later requests of that
session find the row and record nothing. All of it is written in the request's own transaction, so a refused request
records nothing.

**Kill switch.** `PLATFORM_SSO_ENFORCEMENT_OFF=1` ([platform-api.md](platform-api.md)) turns enforcement off for every
organisation without a code change, for an incident in which enforcement locks members out. `enforced` stays as it
is in each organisation, single sign-on itself keeps working, and platform-api logs `sso_enforcement_off` at `warn`
when it starts. Without the switch an owner can also turn enforcement off on the page, or disable the provider.

A refused request is audited as PLT-04's `authz.denied` with the reason `sso_required` and counted in
`sso_enforcement_refusals_total`.

**Session lifetime.** A session made through the provider ends at most `sessionMaxHours` (1 to 168, default 24) after
it starts; the next request answers 401 and the person signs in through the provider again. Changing it applies to
sessions made afterwards.

## The settings page

`/o/<slug>/settings/sso`, in the organisation's settings for owners only (WEB-07's layout; `org.sso.manage`):

- **Domains**: add one, the TXT record's name and value with Copy buttons, Verify (found, missing, or DNS unavailable),
  Remove.
- **Identity providers**: add one (OpenID Connect: issuer URL, client ID, client secret; SAML: the identity provider's
  metadata XML, pasted or chosen as a file). Each provider shows what to give the identity provider (OIDC: the redirect
  URI; SAML: this service's metadata URL and ACS URL, and the certificates with their expiry), its state, the result
  of its last test with the attributes the provider sent (kept 10 minutes), and the buttons its state allows: Test
  sign-in (the owner signs in at the provider and comes back with `?test=succeeded` or `?test=failed&reason=<code>`),
  Turn on, Turn off and Remove (both confirmed). An OpenID Connect provider has **New client secret** too, also for its last
  day alone ([a new client secret](#a-new-client-secret)). A SAML provider has **Update metadata** too, for its next signing certificate
  ([certificates](#certificates)). While it is on, the metadata has to be of the same identity provider: its entity id and
  sign-in address.
- **People from your directory** ([directory.md](directory.md)): the address and the tokens for Entra ID, Okta or Google Workspace, who came from there and where
  they stand, the groups with the role each gives, and disconnecting it.
- **Enforcement and sign-in**: the enforcement switch with its warning and the break-glass explanation, "Add people on
  their first sign-in" with the role for new members, [Roles from groups](#roles-from-groups), and the session length in hours. Only what an
  owner changed is sent, so two owners who change different settings at the same time both keep theirs. While enforcement is on and no
  domain is verified (the last one was removed or lapsed), the page says that nobody has to sign in through the provider.

The strings are `web.sso.*`. On the sign-in page, "Continue with work email" asks `discover` about the typed address,
says when it goes to the company's sign-in, and starts the sign-in with the address as its hint
([sign-in.md](sign-in.md)).

## Calls to the provider

The issuer is customer input that the server fetches, so outside `development` and `test` every call (discovery,
token, keys, userinfo) goes through `safeFetch` (`apps/platform-api/src/http/safe-fetch.ts`): `https:` only, every
address the host resolves to must be public (no loopback, private, link-local such as `169.254.169.254`, or other
reserved ranges), no redirects, 10 s, an answer of at most 1 MiB. Test checks the token, keys and userinfo endpoints of
the discovery document the same way before a sign-in starts, whatever their host. In `development` and `test` the
fake providers run on this machine, so plain `http:` and loopback are allowed with the same time and size caps and no
redirects.

The code is exchanged with the client secret as `client_secret_basic`. The ID token is checked by platform-api, not by
a remote key set: its signature against the provider's JWKS (read through the same rules, kept an hour, read again once
for an unknown key id), the issuer, the audience (the client id), the expiry with 60 s of skew, the nonce and a
subject. When the ID token has no email, userinfo of the same subject fills it. Discovery is kept an hour per
configuration, and the last good copy is used when a refresh fails.

## SAML providers

A SAML 2.0 provider (`kind: 'saml'`) uses the Web Browser SSO profile: Nexgile is the service provider, sends its
AuthnRequest by the HTTP-Redirect binding and receives the identity provider's response by the HTTP-POST binding.
Signed, unencrypted assertions only. A sign-in that starts at the identity provider's portal (identity
provider-initiated) is not accepted, because it cannot be bound to a sign-in attempt started here.

An owner creates the provider with the identity provider's metadata XML (`samlMetadataXml`), or with its three
values (`samlIdpEntityId`, `samlSsoUrl`, `samlCertificates`), not both, plus `displayName`, `attributeMap`,
`jitEnabled`, `defaultRole` and `sessionMaxHours` as for OpenID Connect. The provider's answer then shows what to
give the identity provider (`saml.spEntityId`, `saml.acsUrl`, `saml.metadataUrl`); most identity providers read it
all from the metadata URL.

| Field | What |
|---|---|
| `samlMetadataXml` | at most 262,144 bytes. Refused when it has a `DOCTYPE` (or an entity declaration), is not well-formed, or describes no identity provider or more than one. It gives the `entityID` (at most 1,024 characters), the `Location` of the `SingleSignOnService` with the HTTP-Redirect binding, and the `X509Certificate` of every `KeyDescriptor` whose `use` is `signing` or not given |
| `samlIdpEntityId` | the identity provider's entity id: the `Issuer` its assertions must carry |
| `samlSsoUrl` | where the AuthnRequest goes: `https:` outside `development` and `test`, no user name or fragment |
| `samlCertificates` | 1 to 5 signing certificates, PEM or the base64 body metadata carries. A certificate that is not valid X.509 or whose `notAfter` has passed answers 400 `validation_failed`. Stored with its SHA-256 fingerprint, subject and `notAfter`, which the provider's answer shows; never a private key |
| `attributeMap` | the attribute names of the email and the name. The email attribute is required: Okta and Google Workspace send the names the owner chooses (`email`, `name`); Microsoft Entra ID sends `http://schemas.xmlsoap.org/ws/2005/05/identity/claims/emailaddress` and `http://schemas.microsoft.com/identity/claims/displayname` |

The life of a SAML provider is that of an OpenID Connect one (`draft` → `tested` → `active`), with these differences:

- **Test** answers the identity provider's sign-in page with this test's AuthnRequest; the SSO URL is not fetched.
  The owner signs in there, and the identity provider posts back to the ACS like any sign-in.
- **Update** of the entity id, the SSO URL or the certificates makes a tested provider a draft again. For the active
  provider the entity id and SSO URL cannot change (409 `provider_active`), but the certificates can, as long as the
  new list keeps at least one of the current ones: a rotation adds the new certificate, waits until the identity
  provider signs with it, then removes the old one, and sign-in never stops. Metadata (`samlMetadataXml`) of the same entity
  id and SSO URL that names only new certificates adds them to the current ones, because most identity providers name one
  certificate at a time. Metadata's expired certificates are left out while it names one that is not.
- **Activate** is refused with 409 `certificate_expiring` while the certificate that expires last does so within 7 days.

### What the service checks

The identity provider's POST to the ACS is a cross-site request, so the browser does not send the sign-in's
`SameSite=Lax` binding cookie with it. `POST /api/v1/auth/sso/saml/acs` therefore checks nothing and creates nothing:
it answers a small page of this origin (`Cache-Control: no-store`, `Referrer-Policy: no-referrer`, a CSP that allows
only its own auto-submit script by nonce and posting only to this origin) that posts `SAMLResponse` and `RelayState`
at once to `POST /api/v1/auth/sso/saml/acs/continue`. That request is same-site and carries the cookie; every check
runs there, all of them required, in this order:

1. The failed sign-in lockout (10 failures from an address in 10 minutes, shared with every sign-in). An `Origin`
   header must be absent, `null` (what browsers send after the page's `no-referrer`) or this service's own.
2. The attempt: the `RelayState` (the attempt's state), else the `InResponseTo` the response names. None, or an
   attempt that is not an organisation's: `not_in_response_to`.
3. Its provider is a SAML provider and `active` (for an owner's test, any state but `disabled`); otherwise
   `/sign-in?error=provider_unavailable`.
4. The response:
   - a document with a `DOCTYPE` or an entity declaration is refused before it is parsed, and so is one the parser
     finds a document type in: no DTD is read, so no external entity is fetched and no entity is expanded;
   - the assertion is signed with one of the provider's certificates, also inside a signed response (a signed
     response around an unsigned assertion is refused); a signature on the response, when there is one, must verify
     too; one assertion; an encrypted assertion is refused (`provider_error`);
   - the assertion's `Issuer` is the provider's entity id; its `AudienceRestriction` names this provider's service
     provider entity id;
   - `NotBefore` and `NotOnOrAfter` of `Conditions` and of the bearer `SubjectConfirmationData` hold with 120 s of
     clock skew, and the assertion is at most an hour old (`IssueInstant`);
   - the verified `InResponseTo` is this attempt's AuthnRequest id (`_<state>`);
   - a bearer `SubjectConfirmationData` has the ACS URL as `Recipient`, and names this request when it names one;
   - the response's `Destination` is the ACS URL: required when the response is signed, checked whenever present;
   - the configured email attribute is present (`attribute_missing`). The subject is the NameID when its format is
     persistent (at most 240 characters), else `email:<address>`. A persistent NameID that is the address itself tells no more than the address.
5. Replay: the assertion id is recorded in `sso_saml_assertions`, which every platform-api instance shares, with
   `on conflict do nothing`; an id seen before is `replayed`, on any instance. The row is kept until the assertion
   could no longer be accepted (its latest `NotOnOrAfter`, at most an hour after `IssueInstant`, plus the skew); the
   hourly `sso.cleanup` job deletes it after that.
6. The attempt is used with the binding cookie: no cookie, another browser's, an attempt used already or expired is
   `not_in_response_to`.

Then the sign-in ends as for OpenID Connect ([Accounts, membership and sessions](#accounts-membership-and-sessions)),
with the identity `org:<providerId>` and the subject above; an owner's test ends on the settings page with the
attributes received. A refusal of an owner's test bound to this browser shows the owner why on the settings page.

Every refusal is audited in the organisation (`auth.sso.sign_in.failed`, once the attempt is known) with the SAML
reason, and in `auth.sign_in.failed`:

| Audited `reason` | When | The browser sees |
|---|---|---|
| `signature_invalid` | no signature, another key, a broken or wrapped signature, a `DOCTYPE`, not a SAML response | `/sign-in?error=token_invalid` |
| `audience_mismatch` | another audience, recipient or destination | `token_invalid` |
| `expired` | outside its times, or older than an hour | `token_invalid` |
| `replayed` | an assertion id seen before | `token_invalid` |
| `not_in_response_to` | no attempt of this browser answers it (also an unsolicited response) | `state_invalid` |
| `attribute_missing` | no email attribute | `attribute_missing` |
| `provider_error` | the identity provider answered an error status, or an encrypted assertion | `provider_error` |

### Certificates

The daily job `sso.certificates.check` looks at every SAML provider that is not disabled and tells the
organisation's owners (in the app and by email, notification type `sso.certificate_expiring`) when the certificate that
expires last has 30 days left and again at 7 days, once each; the provider row remembers which warnings went out
(`saml_certificate_warnings`), and new certificates start again. An old certificate beside the next one needs no warning. Each warning is also logged at `warn`
(`sso_certificate_expiring`).

To change over without a break, an owner makes the new certificate at the identity provider, presses **Update metadata** on the
settings page and saves the metadata that names it: with the old one or alone, both work from then on. Once the identity
provider signs with the new one, they save the metadata again, which removes the old one. A sign-in is checked against the
certificates listed here, not against their dates: an identity provider that goes on signing with an expired one still works.

## The SAML library

`@node-saml/node-saml` 5.2.0, pinned exactly in `apps/platform-api/package.json` (the only package that lists it).
The candidates were it and `samlify` 2.15.1, both MIT. `@node-saml/node-saml` was run on Bun 1.3.10 against every
refusal fixture of this issue before it was chosen; `samlify` was not chosen because it checks every incoming message
against the XML schema only through a validator module the service must add (its README offers one that needs Java
and two that need `xmllint`), one more dependency on the signature path.

- **Licence (OPS-14):** MIT; its dependencies (`xml-crypto`, `@xmldom/xmldom`, `xpath`, `xml2js`, `xmlbuilder`,
  `xml-encryption`) are all allowed by `scripts/licenses/policy.json`.
- **Signatures:** `xml-crypto`, with each signature's reference tied to the element it signs; the library reads the
  assertion only from what the signature covers, so the signature-wrapping fixtures of `saml-checks.test.ts` (an
  unsigned assertion before, after or inside a signed one, a signed assertion moved into `Extensions`, content
  changed under a signature) are refused, and a comment inside a signed `NameID` does not cut its value.
- **Unsigned assertions:** refused with `wantAssertionsSigned`, also inside a signed response.
- **Encrypted assertions:** the library can decrypt them, but this service gives it no decryption key and refuses
  them before calling it: the identity provider must sign and not encrypt.
- **Maintenance:** 5.2.0 was published on 2026-10-26, after 5.1.0 in July 2025; it is the library behind
  `passport-saml`.
- **Speed:** `sso-bench.ts` checks 1,000 signed responses in 5.8 ms at p95 (4 vCPU, Bun 1.3.10; the limit is 50 ms).

What the library does not check is checked in `saml.ts` (see the list above): a signature on the response that does
not verify (the library ignores it), the `Destination` and `Recipient` (it only logs them), the `InResponseTo`
against the attempt (the attempt is the request store) and the `DOCTYPE` refusal. `saml.ts` reads documents only
through the library's DOM parser and XPath helpers, which are internal modules of the pinned version
(`@node-saml/node-saml/lib/xml`); a version change re-runs `saml-checks.test.ts` and `sso-saml.integration.ts` and
updates this page.

On 2026-12-01 the npm advisory database had no advisory for the versions it installs: `@xmldom/xmldom` 0.8.15,
`xml-crypto` 6.4.0, `xpath` 0.0.35 (0.0.33 and 0.0.32 under `xml-crypto` and `xml-encryption`), `xml2js` 0.6.2,
`xmlbuilder` 15.1.1 and `xml-encryption` 3.1.0. `bun audit` (Bun 1.3.10) still lists the library under
`@xmldom/xmldom >=0.7.0 <=0.8.14`, because it groups advisories by package name: the copies in that range are the
0.8.11 of `mammoth` and `plist`, which were in the lockfile before and which this service does not load.

## Routes

The owner's routes are all `session` routes (an API token cannot change single sign-on), `scope: 'org'`:

| Route id | Method and path | Answer |
|---|---|---|
| `sso.domains.list` | `GET /api/v1/orgs/:orgId/domains` | 200 `{ items }`: every domain with its state, record and times |
| `sso.domains.create` | `POST /api/v1/orgs/:orgId/domains` `{ domain }` | 201, the domain (`pending`) with its record. `Idempotency-Key` is refused: the answer holds the token |
| `sso.domains.verify` | `POST /api/v1/orgs/:orgId/domains/:domainId/verify` | 200 `{ domain, check: { result, at } }`; 409 `domain_taken` |
| `sso.domains.delete` | `DELETE /api/v1/orgs/:orgId/domains/:domainId` | 204 |
| `sso.providers.list` | `GET /api/v1/orgs/:orgId/sso/providers` | 200 `{ items }` |
| `sso.providers.create` | `POST /api/v1/orgs/:orgId/sso/providers` | 201, the provider (`draft`); 400 naming a SAML field (metadata, certificate or SSO URL); 409 `provider_limit`. It takes an `Idempotency-Key`: of the request only a sealed hash is kept |
| `sso.providers.get` | `GET /api/v1/orgs/:orgId/sso/providers/:providerId` | 200 |
| `sso.providers.update` | `PATCH /api/v1/orgs/:orgId/sso/providers/:providerId` | 200; 400 for a field of the other kind; 400 `oidcClientSecretEndsOn` for a day that is over; 409 `provider_active` |
| `sso.providers.delete` | `DELETE /api/v1/orgs/:orgId/sso/providers/:providerId` | 204 |
| `sso.providers.test` | `POST /api/v1/orgs/:orgId/sso/providers/:providerId/test` | 200 `{ url }` and the sign-in cookie; 400 naming `oidcIssuer`; 409 `provider_disabled` |
| `sso.providers.activate` | `POST /api/v1/orgs/:orgId/sso/providers/:providerId/activate` | 200; 409 `not_tested`, `active_provider_exists`, `certificate_expiring` |
| `sso.providers.disable` | `POST /api/v1/orgs/:orgId/sso/providers/:providerId/disable` | 200 (enforcement off) |
| `sso.settings.update` | `PATCH /api/v1/orgs/:orgId/sso/settings` `{ enforced?, jitEnabled?, defaultRole?, groupRoles?, groupsAttribute?, sessionMaxHours? }` (at least one; `groupsAttribute: null` for `groups`) | 200 `{ providerId, enforced, jitEnabled, defaultRole, groupRoles, groupsAttribute, sessionMaxHours }` of the active provider; 409 `no_active_provider`, `no_verified_domain` |

The sign-in routes are public (`scope: 'none'`):

| Route id | Method and path | Answer |
|---|---|---|
| `sso.auth.start` | `GET /api/v1/auth/sso/:orgSlug?returnTo` | 302 to the provider, or `/sign-in?error=sso_unavailable` |
| `sso.auth.discover` | `POST /api/v1/auth/sso/discover` `{ email }` | 200 `{ method: 'sso' \| 'default' }` |
| `sso.auth.oidcCallback` | `GET /api/v1/auth/sso/oidc/callback` | 302 to `returnTo` with the session cookie, to the settings page after a test, or to `/sign-in?error=<code>` |
| `sso.auth.samlAcs` | `POST /api/v1/auth/sso/saml/acs` (form: `SAMLResponse`, `RelayState`) | 200, the page that posts them on to `…/acs/continue`; 413 over 262,144 bytes |
| `sso.auth.samlContinue` | `POST /api/v1/auth/sso/saml/acs/continue` (the same form) | 303 to `returnTo` with the session cookie, to the settings page after a test, or to `/sign-in?error=<code>`; 413 over 262,144 bytes |
| `sso.auth.samlMetadata` | `GET /api/v1/auth/sso/saml/metadata/:providerId` | 200 `application/samlmetadata+xml`: this service's entity id and ACS for the provider, signed assertions wanted; 404 for an id that is not a SAML provider |

The SAML routes are public, so the `Origin` and CSRF checks of session routes do not apply to them: the identity
provider's POST comes from another site, and `…/acs/continue` makes its own `Origin` check and requires the binding
cookie.

A provider has `id`, `kind`, `displayName`, `state` (`draft`, `tested`, `active`, `disabled`), `oidc` (`issuer`,
`clientId`, `hasClientSecret`, `redirectUri`; null for SAML), `saml` (`idpEntityId`, `ssoUrl`, `certificates` with
their `fingerprint`, `subject` and `notAfter`, `spEntityId`, `acsUrl`, `metadataUrl`; null for OIDC), `attributeMap`, `jitEnabled`, `defaultRole`, `groupRoles`, `enforced`,
`sessionMaxHours`, `testedAt`, `lastTest` (`at`, `outcome`, `reason`, `attributes`, `groups`; null after 10 minutes),
`createdAt` and `updatedAt`.

A domain has `id`, `domain`, `state` (`pending`, `verified`, `lapsed`), `record` (`type`, `name`, `value`),
`createdAt`, `verifiedAt`, `lastCheckedAt` (the last check that found the record or found it missing),
`missingSince` (while a verified domain's record is missing) and `lapsedSince`. Every answer is sent with
`Cache-Control: no-store`.

The checks run in this order: authorization (404, 403), the domain or provider of the path (404), the plan (402), a
recent sign-in for the writes (401), the counts below (429).

## Limits

| What | Per | Limit | Over it |
|---|---|---|---|
| Reads of the list | person | 60 a minute | 429 `rate_limited` with `Retry-After` |
| Writes (domains: add, verify, remove; providers: create, update, delete, test, activate, disable; the settings) | person | 30 a minute | 429 |
| The same writes, counted once the checks above passed | organisation | 30 an hour | 429 |
| Verify of one domain | domain | 10 an hour | 429 |
| Domains of one organisation | organisation | 20 | 409 `conflict`, `domain_limit` |
| Identity providers of one organisation | organisation | 5 | 409 `conflict`, `provider_limit` |
| Sign-in starts (`sso.auth.start`), `discover`, callbacks | IP address | 300 a minute each (callbacks also 1,200 a minute in all, and 30 a minute of each address beside these) | 429 |
| The SAML ACS, `…/acs/continue` | IP address | 300 a minute each | 429 |
| This service's SAML metadata | IP address | 60 a minute | 429 |
| Forged or unknown callbacks and SAML responses | IP address | 30 in 10 minutes, shared with the default callback | 429 |
| A SAML response, an ACS form, an identity provider's metadata | request | 262,144 bytes | 413 (the routes), 400 (the metadata) |
| Certificates of a SAML provider | provider | 5 | 400 |
| Groups with a role | provider | 50, of 256 characters each | 400 |

[limits.md](limits.md) lists them with every other limit.

## DNS lookups

Every lookup goes through one `DomainTxtResolver` (`dns.ts`), chosen by `PLATFORM_SSO_DNS_RESOLVER`
([platform-api.md](platform-api.md)):

- `system` (the default): `node:dns/promises`' `Resolver` (c-ares in Bun) with 5 s per try, 2 tries and 12 s in all.
  `PLATFORM_SSO_DNS_SERVERS` (a comma list of IP addresses, `<IPv4>:<port>` or `[<IPv6>]:<port>`) sends the lookups
  to those servers instead of the system's.
- `dev-test-tld` (development and test only; startup stops elsewhere): answers the expected record for any name under
  the reserved `.test` top-level domain and nothing for any other name, so the local stack and the end-to-end tests
  verify `acme.test` without DNS.

What a lookup means: TXT records (compared with the token), no record (NXDOMAIN, or a name without TXT data), or
unavailable (a timeout, `SERVFAIL`, a refused or unreachable server). On Bun 1.3.10, checked against a DNS server on
the same machine for this issue: a name without TXT data answers `ENOTFOUND` (Node answers `ENODATA`), and a TXT
record of several strings comes back as one record per string (Node joins them). The resolver treats both codes as
"no record", and the comparison tries each string and each record's strings joined. The value fits in one string, as
providers' forms publish it.

## Records, audit events, logs and metrics

- `org_domains` (migration `0032_sso_domains.sql`), one row per domain of an organisation, under the tenant
  convention ([database.md](database.md)). When an organisation is deleted, its `onOrgDeleted` hook (`hooks.ts`,
  [organisations-and-roles.md](organisations-and-roles.md)) deletes its domains, each audited `sso.domain.removed`
  with `reason: 'org_deleted'`, so a domain it had verified is free for another organisation at once.
- `org_identity_providers` (migration `0033_sso_providers.sql`), one row per provider, under the tenant convention;
  `config_version` grows with each change of the issuer, client id or secret. `user_sessions.identity_provider_id`
  (null: the default provider) and the provider, organisation and purpose of `sign_in_attempts`.
- Migration `0035_sso_saml.sql`: the SAML columns of `org_identity_providers` must all be set for a SAML provider
  (`saml_idp_entity_id`, `saml_sso_url`, `saml_certificates`: the PEM, fingerprint, subject and `notAfter` of each),
  `saml_certificate_warnings` (which expiry warnings went out, by fingerprint), and the global table
  `sso_saml_assertions` (the replay cache: provider, assertion id, `expires_at`; only the system role reads or writes
  it, [GLOBAL_TABLES.md](../../packages/db/migrations/GLOBAL_TABLES.md)). `config_version` also grows with each
  change of the entity id, SSO URL or certificates.
- Migration `0843_sso_client_secret_ends.sql`: the last day of the client secret, and the next secret (sealed), its last day, since when it waits
  and when the identity provider did not know it.
- Migration `0376_sso_group_roles.sql`: `org_identity_providers.group_roles` (the owner's table) and `memberships.role_group` (the group that
  gave a member their role; null when somebody chose it).
- Audit events ([audit-log.md](audit-log.md)), target `org_domain`: `sso.domain.added`, `sso.domain.verified`
  (`previous_state`), `sso.domain.lapsed` (actor `system`; `missing_days`, `missing_since`) and `sso.domain.removed`
  (the `state` it was in; `reason` `removed` by an owner or `org_deleted`). Their details hold the domain, never the
  token.
- Audit events of providers, target `org_identity_provider`: `sso.provider.created` (`kind`, the `host` of the
  issuer or of the SAML SSO URL),
  `.updated` (the names of the fields; `reset` when it became a draft again), `.tested` (null or the failure
  `reason`), `.activated`, `.secret_changed` (by the system: a new client secret worked and took the place of the one before), `.disabled` (`previous_state`) and `.removed` (`kind`, `state`, `reason` `removed` or
  `org_deleted`). Of sign-ins, in the organisation's log: `auth.sso.sign_in.succeeded` (target the session;
  `provider_id`, `user_id`, `created`, `linked`, `jit` and `jit_skipped`) and `auth.sso.sign_in.failed` (`provider_id`,
  the sign-in error code as `reason`; for SAML the reason of [What the service checks](#what-the-service-checks)), besides the `auth.sign_in.*` rows of every sign-in; `sso.member.jit_added`
  (`role`, `provider_id`; in the activity feed as `member.joined`). Never the secret, a token or a claim.
- Logs: `sso_domain_check` (organisation, domain id, domain, outcome, `via` `verify` or `recheck`, the DNS error code
  when unavailable), `sso_domain_taken`, `sso_domain_lapsed` (warn), `sso_domains_recheck_queued`. Never the token.
- Logs of providers: `sso_sign_in_failed` (warn: organisation, provider, the reason; never a token, the ID token or
  the secret), `sso_client_secret_changed` (info), `sso_client_secret_refused` (warn: the next client secret does not work; people sign in with
  the one before) and `sso_client_secret_not_settled` (warn: which of the two worked could not be written down), `sso_provider_tested`, `sso_provider_test_refused` (why the issuer was refused),
  `sso_provider_sessions_revoked`, `sso_org_deleted`; a sign-in's `auth_sign_in` line names the provider
  `org:<providerId>`. For SAML also `sso_saml_refused` (info: the provider, the reason and what the check said,
  never the response) and `sso_certificate_expiring` (warn: organisation, provider, fingerprint, `notAfter`, days
  left).
- Metric `sso_domain_checks_total{outcome}` (`found`, `missing`, `unavailable`). Many `unavailable` checks in a row
  point at the DNS servers of `PLATFORM_SSO_DNS_SERVERS` or the system's.
- Metric `sso_sign_in_total{kind,outcome}`: sign-ins through organisation providers (`kind` `oidc` or `saml`), `succeeded` or
  the sign-in error code; an owner's test is not counted. On-call answers "why can't this person sign in" from the
  organisation's `auth.sso.sign_in.failed` rows.
- Metric `sso_issuer_requests_total{outcome}`: calls to providers, `ok`, `http_error` (500 or more) or why the call
  was refused or lost (`address_blocked`, `scheme`, `dns_failed`, `timeout`, `redirect`, `too_large`, `network`, …).
- The alerts (`infra/observability/alerts/sso.yaml`, runbook [sso.md](../runbooks/sso.md)) are about one organisation,
  which no metric label names, so platform-api counts what passes an organisation's threshold and logs the
  organisation with it: `sso_sign_in_failures_excess_total` (each failed sign-in through one organisation's providers
  beyond the 20th within 10 minutes, counted from its `auth.sso.sign_in.failed` rows; log `sso_sign_in_failures_high`),
  `sso_break_glass_excess_total` (each break-glass beyond the 3rd of one organisation within 24 hours; log
  `sso_break_glass_frequent` with `uses_24h`) and `sso_certificates_expiring_total` (the daily check's 7-day warning
  for a certificate of an active SAML provider).

## Trying it locally

On the local stack ([local-stack.md](local-stack.md)), whose `infra/.env.local` sets
`PLATFORM_SSO_DNS_RESOLVER=dev-test-tld`:

```bash
cd apps/platform-api
bun --env-file=../../infra/.env.local scripts/plans.ts upsert --file test/fixtures/plans/dev-plans.json
bun --env-file=../../infra/.env.local scripts/plans.ts assign --org acme-dev --plan sso-test --operator manual
```

Then, signed in as the owner with the terminal recipe of [sign-in.md](sign-in.md) (`JAR`, `CSRF`, `ORG`):

```bash
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -H 'content-type: application/json' \
  -d '{"domain":"acme.test"}' "$BASE/api/v1/orgs/$ORG/domains"          # 201, state pending, the TXT record
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -X POST \
  "$BASE/api/v1/orgs/$ORG/domains/<id>/verify"                          # 200, state verified, check found
```

Then Acme's own provider: a second development identity on another port, which requires the client secret
`dev-only` like the first.

```bash
bun scripts/dev-oidc.ts --port 9401                                    # prints PLATFORM_OIDC_ISSUER=http://127.0.0.1:9401
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -H 'content-type: application/json' \
  -d '{"kind":"oidc","displayName":"Acme dev","oidcIssuer":"http://127.0.0.1:9401","oidcClientId":"nexgile-web-dev","oidcClientSecret":"dev-only","attributeMap":{"email":"email","name":"name"}}' \
  "$BASE/api/v1/orgs/$ORG/sso/providers"                               # 201, draft, hasClientSecret: true
URL=$(curl -s -b $JAR -c $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -X POST \
  "$BASE/api/v1/orgs/$ORG/sso/providers/<id>/test" | jq -r .url)
curl -s -b $JAR -c $JAR -L "$URL" -o /dev/null -w '%{url_effective}\n'  # ends on /o/acme-dev/settings/sso?test=succeeded
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -X POST \
  "$BASE/api/v1/orgs/$ORG/sso/providers/<id>/activate"                  # 200, active
curl -s -c /tmp/nexgile-editor.jar -b /tmp/nexgile-editor.jar -L \
  "$BASE/api/v1/auth/sign-in?loginHint=editor@acme.test&returnTo=/api/v1/me"   # signed in through port 9401
```

Enforcement, with `member@acme.test` signed in through the default provider before the domain was verified
(`/tmp/nexgile-member.jar`):

```bash
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -H 'content-type: application/json' -X PATCH \
  -d '{"enforced":true}' "$BASE/api/v1/orgs/$ORG/sso/settings"           # 200, enforced: true
curl -s -b /tmp/nexgile-member.jar "$BASE/api/v1/orgs/$ORG"              # 403 sso_required, details.signInUrl
curl -s -b $JAR -o /dev/null -w '%{http_code}\n' "$BASE/api/v1/orgs/$ORG" # 200: the owner's break-glass
curl -s -b $JAR "$BASE/api/v1/orgs/$ORG/audit-events?action=sso.break_glass_used"   # one entry for this session
curl -s -b $JAR -H "x-csrf-token: $CSRF" -H "origin: $BASE" -H 'content-type: application/json' -X PATCH \
  -d '{"enforced":false}' "$BASE/api/v1/orgs/$ORG/sso/settings"          # 200; the member's request answers 200 again
```

The same in the browser is the web end-to-end case `apps/web/e2e/sso.e2e.ts` (WEB-11): an owner verifies a domain of
its own, adds the development sign-in as a provider, tests it, turns it on and turns on enforcement; a member signed in
earlier is sent to the provider and comes back.

A SAML provider needs an identity provider that can reach nothing on this machine but the browser, so locally it is
tried through the integration suite: `sso-saml.integration.ts` builds a test identity provider from the chosen
library (`src/modules/sso/__tests__/saml-idp.ts`, key pairs made by `openssl`) and runs the whole flow in Chromium,
with the identity provider on another site.

The integration suites are `apps/platform-api/test/sso-domains.integration.ts`, `sso-oidc.integration.ts`,
`sso-saml.integration.ts` and `sso-enforcement.integration.ts` (`bun run test:platform` with `TEST_DATABASE_URL`); the unit tests are `bun test
apps/platform-api/src/modules/sso`. The benchmark (routing must add at most 5 ms to a sign-in start, a SAML response
check must take at most 50 ms at p95):

```bash
TEST_DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun apps/platform-api/test/load/sso-bench.ts
```
