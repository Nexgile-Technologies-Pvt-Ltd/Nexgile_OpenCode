# The company's directory

A company keeps its people in one directory: Microsoft Entra ID, Okta, Google Workspace or another. Somebody starts, changes teams or
leaves, and the company changes it there and nowhere else. An owner connects that directory to the organisation, and from then on:

- **Somebody who leaves loses their access at once.** The directory switches them off, and Nexgile ends their membership, their API tokens,
  their access as a guest and the sessions they opened through the company's sign-in. Nobody has to think of it.
- **Somebody who joins needs no invitation.** With an account here they are a member at once; everybody else becomes one with their first
  sign-in through the company.
- **Groups give roles when they change**, not only at the next sign-in.

The directory calls Nexgile over SCIM 2.0 ([RFC 7643](https://www.rfc-editor.org/rfc/rfc7643), [RFC 7644](https://www.rfc-editor.org/rfc/rfc7644)),
the protocol that the directories above have built in. Nexgile never calls the directory.

It belongs to [single sign-on](single-sign-on.md): the same plan feature (`features.sso`), the same owners (`org.sso.manage`), the same page
(Settings, **Single sign-on**, **People from your directory**), and people come in through the provider that is turned on there. The code
is `apps/platform-api/src/modules/directory/`: `scim.ts` (what a request asks for and how an answer looks), `service.ts` (what it does to a
membership), `store.ts` (the tables of migration `0409_org_directory.sql`) and `handlers.ts` (the routes).

## Connect it

1. Verify your domain and turn on a provider ([Entra ID](single-sign-on-entra-id.md), [Okta](single-sign-on-okta.md),
   [Google Workspace](single-sign-on-google-workspace.md)).
2. As an owner, open Settings, **Single sign-on**, and under **People from your directory** select **Connect a directory**. Give the token a
   name and copy the **address** and the **token**, which one dialog shows together. The token is shown once. It lasts at most 366 days; make a new one before it ends,
   enter it at the directory, and remove the old one. Up to 5 work at once, so that nothing stops in between. The owners are told 7 days
   before a token ends.
3. Enter both at your directory, as below, and let it test the connection.
4. Assign the people and groups who need Nexgile, and turn provisioning on.

### Microsoft Entra ID

1. Under **Enterprise apps** open the application that you made for the sign-in, then **Provisioning**, and choose **Automatic**.
2. **Tenant URL** is the address and **Secret Token** the token. Select **Test Connection**, then **Save**.
3. Under **Mappings**, for users keep `userName`, `active`, `displayName`, `emails[type eq "work"].value`, `name.givenName`, `name.familyName` and
   `externalId`, and map `externalId` to **objectId**: by it Nexgile knows somebody whose address changed. For groups keep `displayName`,
   `externalId` (objectId) and `members`. You can delete the other rows. Nexgile does not keep what they send.
4. Under **Settings** choose **Sync only assigned users and groups**, and set **Provisioning Status** to **On**.

Entra ID sends changes about every 40 minutes. For somebody who has to be out this minute, use **Provision on demand**, or remove them on the
Members page here. Only direct members of an assigned group are sent, not those of a group within it.

### Okta

1. Open the application that you made for the sign-in. On **General**, under **App Settings**, set **Provisioning** to **SCIM** and save.
2. On **Provisioning**, **Integration**: **SCIM connector base URL** is the address, **Unique identifier field for users** is `userName`. As supported
   actions choose **Push New Users**, **Push Profile Updates** and **Push Groups**. **Authentication Mode** is **HTTP Header**, with the token.
3. Under **To App** turn on **Create Users**, **Update User Attributes** and **Deactivate Users**.
4. Under **Push Groups** add the groups that give roles.

Okta sends a change as soon as it is made.

### Google Workspace

Google offers automated provisioning to an application of your own as a beta, to some of its customers. Where the details page of your SAML
application has **Autoprovisioning**: select **Configure auto-provisioning**, enter the token as **Access token** and the address as the **SCIM endpoint URL**,
and choose **within 24 hours** for suspending and deleting. Google's page does not say that it sends groups; roles then keep coming
from the sign-in ([roles from groups](single-sign-on.md#roles-from-groups)).

These steps follow the vendors' own pages, read on 2026-12-27:
[Entra ID](https://learn.microsoft.com/en-us/entra/identity/app-provisioning/use-scim-to-provision-users-and-groups),
[Okta](https://help.okta.com/en-us/Content/topics/apps/apps_app_integration_wizard_scim.htm) and
[Google](https://knowledge.workspace.google.com/admin/users/advanced/automated-user-provisioning-with-custom-scim-profiles?hl=en). The requests that Microsoft
and Okta document are in the tests, word for word. No real tenant was tried yet: start with a few people.

## What it does

| The directory | What happens here |
|---|---|
| adds somebody who is a member | nothing. Their account is known now, so the directory can take them out later |
| adds somebody who has an account | a member at once, when a seat is free (`directory.member_added`) |
| adds somebody who has none | they are expected (**Waiting for their first sign-in**), and a member with their first sign-in through the company, also when "add people on their first sign-in" is off |
| switches somebody off, or deletes them | the membership ends as if an owner had ended it (`member.removed`, reason `directory`): their API tokens stop, open pages close, what they looked after is listed for those who stay. Their access as a [guest](../specs/guests.md) ends, open invitations are withdrawn, and the sessions they opened through the company's sign-in are closed (`directory_off`) |
| switches them on again | back at once, with the role they had, or the one their groups give now |
| changes a name or an address | kept with the entry of the directory. Accounts keep the name and address people have here until their next sign-in |
| sends somebody with the address of a person whom it switched off or deleted | a new person: they wait for their first sign-in and get an account of their own ([why](single-sign-on.md#when-an-address-goes-to-somebody-else)) |
| changes a group | the roles of the people in it follow, by the table **Roles from groups** |

**The role** of somebody the directory adds is that of their group, else the one they had before, else the role for new members of the
provider.

**An account is taken by the directory's word** only when there is a reason to: the person is a member or a guest of the organisation already,
they signed in through its provider under the id that the directory gives them, the directory had them under the same `externalId` before, or
their address is at a domain that the organisation verified and the directory had that account under no other `externalId`. For any other address the directory waits until they sign in through the company.

**Owners.** The directory can switch an owner off like everybody else, but not the last one: it gets an error, shows it to its
administrator, and the attempt is in the audit log (`directory.refused`). An owner who is switched on again comes back as an admin,
since no list kept elsewhere makes an owner.

**Only a change counts.** Somebody whom an administrator invites after the directory switched them off stays in, whatever the
directory sends about their name. Somebody whom an administrator removed stays out (**Removed here**), and their next sign-in does not bring
them back, until the directory switches them off and on again.

**A full organisation.** Without a free seat somebody waits, and comes in with their next sign-in when there is one.

**Members the directory does not know.** The page lists members with an address at a verified domain whom the directory never sent (**Not in
your directory**). It does not take those out when they leave: assign them in the directory, or remove them on the Members page.

**Disconnecting** stops the tokens and deletes the people and groups that the directory sent. Members stay members, with their roles.

## Groups and roles

The groups that the directory sends count beside those of the sign-in. A row of **Roles from groups** can name a group by its name or by the
directory's own id (`externalId`), so a table with Entra ID's object ids keeps working. The page offers the groups that the
directory sent.

- A role that a group gave goes back to the role for new members when the person leaves the group, and a role that somebody chose here stays when no
  group of theirs has one, as at a sign-in.
- A role from a group that only the sign-in knows is left alone by the directory.
- An owner stays an owner.
- Too many groups for a token, the limit of Entra ID at a sign-in, does not matter to a directory: it sends all that are assigned.

## The token

A service token ([API tokens](api-tokens.md)) with the one scope `directory:sync`. It reads and changes the people and groups of the
directory and nothing else, and no other token, and no person, may call these addresses. Only an owner makes one, on this page: with
it somebody could take the owners out, so an admin cannot make it under **API tokens**. Admins see it there, with its last use, and can remove it.

## What Nexgile speaks

Base address: `<PLATFORM_PUBLIC_URL>/api/v1/orgs/<organisation id>/scim/v2`.

| Route | Calls |
|---|---|
| `scim.config`, `scim.resourceTypes`, `scim.schemas` | `GET /ServiceProviderConfig`, `/ResourceTypes`, `/Schemas` |
| `scim.users.*` | `GET` and `POST /Users`; `GET`, `PUT`, `PATCH` and `DELETE /Users/:id` |
| `scim.groups.*` | `GET` and `POST /Groups`; `GET`, `PUT`, `PATCH` (204) and `DELETE /Groups/:id` |

- **People:** `userName` (unique, whatever its capitals), `externalId`, `emails` (one is kept: the primary, else the one for work), `displayName`,
  `name.givenName`, `name.familyName`, `active`. **Groups:** `displayName` (unique), `externalId`, `members`. Everything else is left out and is no error.
- **Filters:** `eq`, joined with `and`, on `id`, `externalId`, `userName`, `emails`, `displayName` and `active` for people; on `id`, `externalId`, `displayName`
  and `members` for groups. Another filter answers 400 `invalidFilter`.
- **Pages:** `startIndex` and `count`, 100 by default and 200 at most. `excludedAttributes=members` leaves the members of groups out.
- **Not there:** bulk requests, sorting, versions (`ETag`), passwords, groups within groups.
- **Errors** have SCIM's own form, with a sentence in `detail` that the directory shows its administrator: 400 (`scimType` says why), 401 for a
  token that ended, 403 for another kind of caller, 404, 409 `uniqueness`, 409 for the last owner, 429 with `Retry-After`.
- **Limits:** 1,800 requests a minute for the token, 50,000 people and 2,000 groups an organisation, 8 MiB a request, 1,000 operations in one `PATCH`.

The owners' own routes, signed in (`org.sso.manage`):

| Route | Call |
|---|---|
| `sso.directory.get` | `GET /api/v1/orgs/:orgId/directory`: the address, the tokens, how many people are where, the groups with their roles |
| `sso.directory.people` | `GET …/directory/people` `?state=&q=&cursor=&limit=`; `state=unknown`: the members it never sent |
| `sso.directory.token` | `POST …/directory/tokens` `{ name, expiresInDays? }`; a sign-in within 5 minutes; the answer holds the token once |
| `sso.directory.forget` | `DELETE …/directory`; a sign-in within 5 minutes |

When the plan loses single sign-on, nothing new can be connected and the page is closed, but a connected directory goes on: people who
leave still lose their access.

## Records

`org_directory_people`, `org_directory_groups` and `org_directory_members`, under row-level security of the organisation
([data inventory](../privacy/data-inventory.md)). They go when the directory deletes somebody, when an owner disconnects it, and with the
organisation.

The [audit log](audit-log.md) has `directory.person_changed`, `directory.group_changed`, `directory.member_added`, `directory.refused` and
`directory.forgotten`, with the token as the actor; `member.removed` with the reason `directory`; `sso.member.role_changed` for a role from a group;
`api_token.created` for the token. A person is named by the id of their entry and of their account, never by their address.

## Trying it locally

With `bun run local:dev`, sign in as an owner of a test organisation, make a token on the page, and call the address with it:

```sh
curl -H "Authorization: Bearer $TOKEN" -H 'Content-Type: application/scim+json' "$ADDRESS/Users" \
  -d '{"userName":"new.person@acme.test","active":true,"emails":[{"value":"new.person@acme.test","type":"work","primary":true}]}'
```

The tests are `apps/platform-api/src/modules/directory/__tests__/scim.test.ts` and `apps/platform-api/test/directory.integration.ts`.
