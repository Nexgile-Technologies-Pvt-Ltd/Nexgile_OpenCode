# 0026. The rights that copy who may read a file are asked for only where they are used

- Status: Accepted
- Date: 2026-12-23
- Decision: D26
- Decided by: the owner in #850 (the stronger role on the chosen sites only, and only when permissions are copied; else the simpler rules); dev6 for the details, in SRC-6.1
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/850

## Context

If five people may open a file in SharePoint, a copy that a whole project can search is a leak. SRC-6 (#906) therefore copies who may read each file, and checks it on every way to the file. This record answers the question before it: which right shows an app **everybody** who may read a file?

**What exists.** A connection asks for `Sites.Selected` and the role `read` on each site, or for five scopes that read Confluence (`KNOWLEDGE_CONNECTION_RIGHTS`, `packages/platform-client/src/schemas/knowledge-connections.ts`). Neither shows readers.

The answers below are what Microsoft and Atlassian document, read on 23 December 2026. Nothing was tried on a real tenant: the steps for that are in #1104. **Open** marks what no page says. The made-up servers (`apps/platform-api/test/fakes/`) give these answers, and `test/fake-documents-shapes.test.ts` compares their shapes with the pages.

### SharePoint

| Right | Call | What the page promises | Page |
|---|---|---|---|
| Role `read` on the site | `GET /drives/{id}/items/{id}/permissions` | "For a non-owner caller, only the sharing permissions that apply to the caller are returned." So 200 with a list that is **too short, without a sign of it** | [List sharing permissions](https://learn.microsoft.com/en-us/graph/api/driveitem-list-permissions) |
| `Sites.Selected` with the role `fullcontrol` (or `owner`) on the site | the same: **a file with its own permissions, and an inherited one** | "For the owner of the item, all sharing permissions will be returned", also the ones from folders above. SharePoint leaves `inheritedFrom` out. The roles that manage a file's permissions are `fullcontrol` and `owner`. **Open:** the call's own table names no `Sites.Selected` | the same; [permission](https://learn.microsoft.com/en-us/graph/api/resources/permission); [Selected permissions](https://learn.microsoft.com/en-us/graph/permissions-selected-overview) |
| `Sites.FullControl.All` | the same, and `delta` with the changes of permissions | "In order to process permissions correctly your application will need to request Sites.FullControl.All permissions" | [driveItem: delta](https://learn.microsoft.com/en-us/graph/api/driveitem-delta) |
| `GroupMember.ReadBasic.All` | `GET /groups/{id}/transitiveMembers`: **an Entra ID group** | People of groups in groups too, as a flat list, but only their ids. A group with hidden members needs `Member.Read.Hidden` | [List transitive members](https://learn.microsoft.com/en-us/graph/api/group-list-transitivemembers) |
| and `User.ReadBasic.All` | the same | Names, email addresses and sign-in names of these people | [Limited information](https://learn.microsoft.com/en-us/graph/permissions-overview#limited-information-returned-for-inaccessible-member-objects) |
| `Sites.Selected` of **SharePoint's own API**, and a **certificate** | `GET {site}/_api/web/sitegroups/getbyid({id})/users`: **a SharePoint group** such as "Finance Members" | People and Entra groups in it, each with `LoginName` and `Email`. A token got with a secret is refused: "all other options are blocked by SharePoint Online". Graph names the group in a permission but not its people. **Open:** whether `fullcontrol` on the site is enough | [Users, groups and roles](https://learn.microsoft.com/en-us/previous-versions/office/developer/sharepoint-rest-reference/dn531432(v=office.15)); [App-only](https://learn.microsoft.com/en-us/sharepoint/dev/solution-guidance/security-apponly-azuread) |
| `fullcontrol` | permissions with a `link`: **a sharing link** | `scope` is `anonymous`, `organization`, `users` or `existingAccess`. For `users` the people are in `grantedToIdentitiesV2` | [sharingLink](https://learn.microsoft.com/en-us/graph/api/resources/sharinglink) |

**Also open:** a person's `email` is in no page about permissions (their sign-in name in `siteUser.loginName` is), and a site under [restricted access control](https://learn.microsoft.com/en-us/sharepoint/restricted-access-control) shuts out people whom the list still names.

### Confluence

| Right | Call | What the page promises | Page |
|---|---|---|---|
| Cloud: `read:page:confluence`, which we have | `GET /wiki/api/v2/pages/{id}/permissions`: **a page restriction** | The page's **own** restrictions: people and groups by id. "View restrictions added to the parent item or folder are inherited down to all content items nested under it", so each page above is asked as well | [Content permissions](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-content-permissions/); [Restrictions](https://support.atlassian.com/confluence-cloud/docs/add-or-remove-page-restrictions/) |
| Cloud: `read:space:confluence`, which we have | `GET /wiki/api/v2/spaces/{id}/permissions`: **a space permission** | Person, group or role, each with its operation | [Space permissions](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-space-permissions/) |
| and `read:space.permission:confluence` | `…/spaces/{id}/role-assignments`, `…/space-roles` | On sites with roles: who has which, and classes such as `anonymous-users` and `all-licensed-users` | [Space roles](https://developer.atlassian.com/cloud/confluence/rest/v2/api-group-space-roles/) |
| and `read:group:confluence`, `read:user:confluence` | `GET /wiki/rest/api/group/{id}/membersByGroupId`, `POST /wiki/api/v2/users-bulk` | The people of a group. `email` is **empty** unless the person shows it, and by default nobody does | [Group](https://developer.atlassian.com/cloud/confluence/rest/v1/api-group-group/); [Profile visibility](https://developer.atlassian.com/cloud/confluence/profile-visibility/) |
| A key of the organisation with `read:directories:admin` | `POST api.atlassian.com/admin/v2/orgs/{id}/directories/-/users/search` | Every person's address, and whether it is verified. **Open:** this page names no scope; the call it replaces needs this one | [Organisation users](https://developer.atlassian.com/cloud/admin/organization/rest/api-group-users/) |
| Data Center: an account that is a Confluence administrator | `/rest/api/content/{id}/restriction/byOperation/read`, `/rest/api/space/{key}/permissions`, `/rest/api/group/{name}/member`, `/rest/api/admin/users/list/active` | The same facts. "You need admin permissions" for a group's people. Addresses are in the list of active people only | [Data Center REST](https://developer.atlassian.com/server/confluence/rest/v10213/) |

### Google Drive

Added by dev168 with SRC-12 (#915), read on 23 December 2026.

| Right | Call | What the page promises | Page |
|---|---|---|---|
| Role `reader` (Viewer) or `commenter` in the shared drive | `GET /drive/v3/files/{id}/permissions` | Nothing: "Can access detailed file permissions" is a tick from `writer` on. **Open:** whether the answer is a 403 or a short list; the made-up server says 403 | [Roles and permissions](https://developers.google.com/workspace/drive/api/guides/ref-roles) |
| Role `writer` (Contributor), with the scope `drive.readonly`, which we have | the same: **a file with its own permissions, and an inherited one** | "The list of permissions", 100 at a time. "All child files and folders automatically inherit permissions from their parent folder", and "Drive controls access by evaluating the item's ACL" | [permissions.list](https://developers.google.com/workspace/drive/api/reference/rest/v3/permissions/list); [Share files](https://developers.google.com/workspace/drive/api/guides/manage-sharing) |
| the same | **a folder with limited access** | "Only users you directly add to the folder's permissions can open it and access its content." Who only sees its name is in its list with `view=metadata`. **Open:** that a file in it lists only those who can open it follows from the page above and is said nowhere | [Limited access](https://developers.google.com/workspace/drive/api/guides/limited-expansive-access) |
| the same | permissions of the type `domain` and `anyone`: **a link** | The domain, or `<id>.audience.googledomains.com` of a target audience | [Share files](https://developers.google.com/workspace/drive/api/guides/manage-sharing) |
| The admin role Groups Reader for the service account, with `admin.directory.group.member.readonly` | `GET admin.googleapis.com/admin/directory/v1/groups/{address}/members`: **a group** | People and groups with their addresses, 200 at a time; `CUSTOMER` stands for all users. A service account with an admin role may call it without acting as a person | [members.list](https://developers.google.com/workspace/admin/directory/reference/rest/v1/members/list); [Service accounts](https://workspaceupdates.googleblog.com/2020/08/use-service-accounts-google-groups-without-domain-wide-delegation.html); [Prebuilt roles](https://support.google.com/a/answer/2405986) |
| An admin role with the privilege Users > Read, with `admin.directory.user.readonly` | `GET …/users?domain=` or `?customer=`: **the company** | The users with `primaryEmail`, `suspended`, `archived` and `isGuestUser`, 500 at a time. **Open:** the announcement for service accounts names the calls for groups only; an admin role may be given to a service account in general | [users.list](https://developers.google.com/workspace/admin/directory/reference/rest/v1/users/list); [Assign a role](https://support.google.com/a/answer/9807615) |

## Options

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| (a) The stronger rights for every connection | Every IT department grants more than reading, also where nobody copies permissions | One kind of connection | IT refuses. A leaked credential could change permissions |
| (b) `Sites.FullControl.All` | The same, for the whole tenant | Changes of permissions as they happen | It is the right that IT departments refuse first |
| (c) The stronger role on the chosen sites, only when permissions are copied; without it the simpler rules | A second section in the guide, and a check that says which of the two a connection can do | IT decides, for each site | Changes are found by asking again, not by a message |

## Recommendation

(c). It asks for the least that shows every reader, on the sites where that is wanted, and it leaves a useful connection to a customer whose IT says no.

## Decision

(c), as the owner decided on 22 December 2026: "The stronger role on the chosen sites only, and only when permissions are copied. Else the simpler rules."

**What IT grants so that a source can be "Same as the source":**

- **SharePoint:** the role `fullcontrol` instead of `read` on the chosen sites; the application permissions `GroupMember.ReadBasic.All` and `User.ReadBasic.All` of Microsoft Graph; `Sites.Selected` of "SharePoint"; and a certificate instead of a secret.
- **Confluence Cloud:** three more scopes in the token: `read:space.permission:confluence`, `read:group:confluence` and `read:user:confluence`. Where people hide their addresses, also a key of the Atlassian organisation with the scope `read:directories:admin`.
- **Confluence Data Center:** a token of an account that is a Confluence administrator.
- **Google Drive:** the role Contributor instead of Viewer in the chosen shared drives, or in the chosen folder; the Admin SDK API, turned on in the account's project; and the admin role Groups Reader. No domain-wide delegation: with it the account could act as every person.

**What works without them:** connecting, copying, and the two simpler rules, "These groups or people only" and "Everyone on the project".

**Closed when unsure.** Nothing that is missing opens a file:

- A list is believed only when it is complete. SharePoint's short list looks like a whole one, so the connection first asks for the permissions of a library's top folder: an app with full control gets the site's owners back. Without an entry with the role `owner`, the source's files are `unknown`.
- A group whose people cannot be read and a link that names no people add nobody. A kind of permission we do not know closes the file. What each kind does is a table in the code, which the guide has too: [Who reads the copy](../specs/knowledge-sources.md#who-reads-the-copy) (SRC-7, #910).
- A person is matched by an address of the source, never by a name.

**What SRC-6.3 found besides**, and how it is built until a real tenant was asked (#1104):

- Whether a row of a SharePoint list has permissions of its own is asked of SharePoint's own API (`HasUniqueRoleAssignments` of `/_api/web/lists(…)/items`). **Open:** the pages show it for one item, not in the `$select` of many. When it does not come for every row, the list's files are `no_right`.
- The permissions of a site's page are asked at its list item, by the id of the page. **Open:** no page says that the two ids are one.
- `GET …/lists/{id}/permissions` and `…/items/{id}/permissions` do not say what a caller who is no owner gets. They are believed under the same condition as a library: an entry with the role `owner`.
- In Confluence every role in a space lets its people see the space, so each entry that is not about a single operation counts as reading.

## Consequences

- `fullcontrol` can also write and share. Our code calls nothing that writes, and the guide says that this role is only for copying permissions. The check of a connection, which warns of an app that could write (`connections/check.ts`), must not warn of what this rule asked for.
- A reader of a Confluence page must be let in by the space **and** by each restriction from the page to the top. One list of readers for each file cannot say that, so readers are stored in layers, and a person needs a place in each (SRC-6.2, #908).
- Without `Sites.FullControl.All` no message comes when permissions change. They are read with each change of a file, at least every 24 hours, and again before an answer when they are older than 60 minutes (SRC-6.3, #909). Reading them costs [5 of the at least 1,200,000 units](https://learn.microsoft.com/en-us/sharepoint/dev/general-development/how-to-avoid-getting-throttled-or-blocked-in-sharepoint-online) an app has for each tenant and day: 250,000 for 50,000 files.
- A connection with a secret can copy permissions, but people who are only in a SharePoint group see nothing. The page says so and names the certificate.

## Issues this unblocks

SRC-6.2 (#908), SRC-6.3 (#909), SRC-7 (#910).

## Until accepted

Nothing waits: the choice is made.

## How to revisit

When the steps in #1104 were tried on a real tenant and an answer differs, correct the made-up server first and see which tests fail. If `fullcontrol` with `Sites.Selected` does not show all readers, or IT departments refuse it, write a new record.

**What SRC-7 (#910) decided besides:**

- **Groups in groups** are read level by level with `GET /groups/{id}/members`, not with `transitiveMembers`: the right is the same (`GroupMember.ReadBasic.All`), and only so can a ring, more than 10 levels and a kind of member without a rule be seen. `GET /rest/api/group/{name}/groupmember` is the same of Confluence Data Center.
- **The whole company** (a link for people in the company, "Everyone except external users") needs a right that lists people: `User.Read.All` of Microsoft Graph, since the filter `userType eq 'Member'` is refused with `User.ReadBasic.All`, and `read:content-details:confluence` for "All Confluence users". Both are asked for apart from the others, for the same reason as above: whoever does not grant them loses these rows of the table and nothing else. Kill switch `specs.knowledge_company_readers`.
- **A company link here lets in every member of the company.** At Microsoft it [works for members who have the link](https://learn.microsoft.com/en-us/sharepoint/shareable-links-anyone-specific-people-organization), and access is established when they use it. No page we read names a call that says who has used it, so the choice was all or nobody; #910 asks for all, and the guide says so. **Open** (#1104): what a real tenant answers for such a link before and after somebody used it.

**What SRC-12 (#915) decided for Google Drive:**

- **The Directory API, not the Cloud Identity API.** Both tell a service account the members of a group. `searchTransitiveMemberships` needs an Enterprise licence, and `memberships.list` has no documented word for "all users" of the company (its types are people, groups, devices and `OTHER`), where the Directory API has `CUSTOMER`. The users of the company come from the same API, so one is turned on and not two.
- **A list that is too short lets in fewer people, never more**, because a permission of Drive only adds. So there is no question about the whole first, as at SharePoint: what is refused is `no_right`, for that file.
- **One token for each purpose.** The one that reads files cannot read groups, and the other way round.
- **People are known by their address**, in a permission and in a group alike. A service account, by the domain of its address, is nobody.
- **A link for a domain** lets in the users whose main address is in that domain. **Open** (#1104): whether Google means all domains of a company by its first one. Then somebody of another domain of it reads less here than there.
