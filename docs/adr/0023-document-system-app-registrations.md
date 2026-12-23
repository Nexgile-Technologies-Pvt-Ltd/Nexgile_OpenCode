# 0023. Customers connect their document systems with a registration of their own

- Status: Accepted
- Date: 2026-12-22
- Decision: D23
- Decided by: the owner in #850 (the customer's own registration first, one of ours later); dev6 for the details, in SRC-2.1
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/850

## Context

SRC-3 (#897) and SRC-4 (#900) copy documents from SharePoint and Confluence into Knowledge. For that, Specs has to sign in there: as an app, not as the person who happened to set it up, and only to the places an administrator chose. Somebody has to register that app. SRC-2 (#893) builds the connection, so it has to know who.

**What exists.** Specs has no sign-in to Microsoft or Atlassian. The one of the coding workspaces (`packages/shared/src/auth/microsoft-oauth.ts`) acts for a person and asks for scopes that write. Connections to Git servers (`apps/platform-api/src/modules/git/token-store.ts`) show how a customer's own credential is kept: encrypted with the organisation's key, checked before it is stored, never answered.

**What the vendors offer** (their pages, read on 22 December 2026):

- Microsoft's application permission [`Sites.Selected`](https://learn.microsoft.com/en-us/graph/permissions-selected-overview) opens nothing by itself. An administrator gives the app a role on each site. The app signs in with a secret or a certificate, without a person.
- Atlassian's [OAuth 2.0 (3LO)](https://developer.atlassian.com/cloud/confluence/oauth-2-3lo-apps/) apps act "on a user's behalf": the connection would belong to a person. A service account with an API token that has scopes belongs to the organisation.
- Confluence Data Center has personal access tokens of an account.

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) The customer registers the app in their own tenant, or makes a service account, and gives us its id and credential | About 15 minutes of an administrator, with a guide; the customer renews the credential | No review by Microsoft or Atlassian; works today. IT sees the app in its own list, sets its rights and turns it off without us | A credential that ends stops the copying until it is replaced, so its end date is stored and shown |
| (b) Nexgile publishes one app for all customers; an administrator only agrees | What the next section lists, and a review for each vendor | Two clicks for the customer | One credential of ours opens the chosen sites of every customer. Until the reviews are done, each customer sees a warning |

## Recommendation

(a) first. It is the only one that can be delivered without waiting for another company, and it leaves IT in control, which is what this plan's customers asked for. (b) later, beside it, for small customers without an administrator who knows Entra ID.

## Decision

(a), as recommended (the owner, 22 December 2026: "The customer's own registration first (option a), one of ours later").

- SharePoint Online: an app registration in the customer's Entra ID with `Sites.Selected` and nothing else, the role `read` on each chosen site, and a secret or a certificate. Specs signs in with the client credentials flow.
- Confluence Cloud: a service account of the customer and an API token with the scopes in `KNOWLEDGE_CONNECTION_RIGHTS`, used at `api.atlassian.com`, the only address where such a token works.
- Confluence Data Center: a personal access token of an account that only reads.
- `KNOWLEDGE_CONNECTION_RIGHTS` (`packages/platform-client/src/schemas/knowledge-connections.ts`) is the one list of what is asked for. The guides for the customer's administrator explain each entry (SRC-2.3, #896).

## Consequences

- The credential is the customer's. It is encrypted with the organisation's key under its row's own label, tried before it replaces the old one, and shown nowhere. It is gone with the connection and with the organisation.
- An app with `Sites.Selected` cannot list sites, so an administrator types their addresses.
- A connection never changes its tenant or address: another tenant is another connection.
- The tenant, the app's id and the addresses are stored for the organisation's Owners and Admins. No log line or audit row has them.

### What option (b) would need

- **Microsoft:** a multitenant app registration of Nexgile, [publisher verification](https://learn.microsoft.com/en-us/entra/identity-platform/publisher-verification-overview) (a verified Microsoft AI Cloud Partner Program account whose domain matches the app's), and an address the administrator comes back to after agreeing. The role on each site is still given by the customer.
- **Atlassian:** an OAuth 2.0 (3LO) app with sharing switched on and Atlassian's review through a Marketplace listing; without it, "users trying to install" the app "are warned that the app has not yet been reviewed". Its refresh tokens end after 90 days without use and belong to the person who agreed, so SRC-9 (#912) would have to be solved again for it.
- **Us:** a certificate that opens every connected customer's sites. It would be a platform secret with its own rotation and alarm, never a row of a customer.
- **The code:** a kind of credential in `ConnectionCredential` that holds only the tenant (Microsoft) or a refresh token (Atlassian), and a route for the way back from the vendor. The table, the check, the pause and the removal stay as they are.

## Issues this unblocks

SRC-2.1 (#894), SRC-2.3 (#896), SRC-3 (#897), SRC-4 (#900).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When customers give up at the registration, or ask for a connection without one, start the two reviews of option (b) and write a new record. The accounts it needs are the owner's to open.
