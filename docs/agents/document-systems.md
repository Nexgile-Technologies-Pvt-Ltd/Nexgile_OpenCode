# Document systems as sources of a knowledge base

A [knowledge base](knowledge-bases.md) can read SharePoint, Google Drive, Confluence and Notion by itself. An administrator connects an account once and chooses a site, a library, a folder, a shared drive or a space. From then on the base stays as the system is: what is new there is found here, what has changed is read again, and what is gone answers no more. This page says how to connect each system, what the account needs, how the rights come along, and what is on purpose not there. The code is in `packages/agent-runtime/src/connectors/document-systems` and `packages/agent-runtime/src/knowledge-sources`.

Three rules hold everywhere on this page:

1. **Whoever may not open a document there finds nothing of it here.** Not its text, not its title, not that there is something about it. A right that nobody can tell counts as none. Only the size of a whole base, in the list and beside its versions, is the number of all its documents for everybody.
2. **Only what you have chosen is read.** The account may see more than that. Only an administrator of the area sees what there is to choose from.
3. **The Runtime only reads.** It asks for rights that read, calls nothing that changes something, and no agent and no package can use the connection.

There is another way to SharePoint: with a connection of the kind [`sharepoint`](sharepoint.md) an agent searches there live, with the account of the person for whom it works, and nothing is kept here. Take that one when people ask for what they know from SharePoint. Take a source when many agents and workflows share the documents, when a base mixes them with others, or when you want to [search by meaning](search.md) and [measure](knowledge-bases.md#measure-a-base) how good the answers are.

## Connect an account

The connection is one of the area, on the page **Connections** or in the settings file ([connections.md](connections.md)). Its area needs `knowledge` among its `features`, and the page needs `connections` and `settings` too.

**On the page:** press **Add a connection**, then **Documents for knowledge bases**, and choose the system. The page says first what somebody does over there, step by step and with the names of the rights as the pages of the vendor have them. Below it stands what the Runtime needs: the sites or the address, and the account. After **Connect it** the connection has a page of its own. Press **Test now** there: it says what can be read, and what is missing so that the rights of the documents are known. Then a knowledge base can choose from it ([Add a source](#add-a-source)).

**In the settings file:**

```yaml
areas:
  service:
    features: [knowledge]
    connections:
      company-sharepoint:
        kind: document_system
        settings:
          system: sharepoint
          tenant: <tenant id>
          client_id: <id of the application>
          sites:
            - https://example.sharepoint.com/sites/it-service
          sign_in: certificate
        secret: { file: /run/secrets/sharepoint.pem }     # the certificate with its key; or a key service: secrets.md
      company-drive:
        kind: document_system
        settings: { system: google_drive, sign_in: key }
        secret: { file: /run/secrets/reader.json }        # the whole file that Google Cloud makes for a key
      company-wiki:
        kind: document_system
        settings: { system: confluence, url: https://example.atlassian.net, sign_in: token }
        secret: { env: WIKI_TOKEN }
```

| Setting | For | What it says |
| --- | --- | --- |
| `system` | all | `sharepoint`, `google_drive`, `confluence` (in the cloud), `confluence_data_center` (on machines of the company, version 7.18 or later) or `notion` |
| `sign_in` | all | SharePoint: `certificate`, `secret`, or `machine` for a Runtime in Azure that has an identity of its own (`{ machine: { identity: … } }` when it has several). Google Drive: `key`. The others: `token` |
| `tenant`, `client_id` | SharePoint | Who the app is, as Microsoft Entra shows it. Not with `machine` |
| `sites` | SharePoint | 1 to 50 sites with their full addresses. Nothing else is ever listed or read. A site below one of them is another site |
| `url` | Confluence | Its address |
| `email` | Confluence in the cloud | Whose token it is, when it belongs to the account of a person and not to a service account |
| `tls`, `ca` | Confluence Data Center | An own certificate authority, or a server without encryption ([http.md](http.md)) |

**Test** on the page of the connection says, question by question, whether the system answers and takes the account, how many sites, drives or spaces can be read, and in warnings what is missing so that rights are known. Press it once more after you have given the account something: a test always signs in anew.

A site more needs a second administrator, and so do another system, another address and another account.

The Runtime calls these hosts, over the proxy and with the certificates of the setting `network`:

| System | Hosts |
| --- | --- |
| SharePoint | `login.microsoftonline.com`, `graph.microsoft.com` and the host of your sites, such as `example.sharepoint.com` |
| Google Drive | `oauth2.googleapis.com`, `www.googleapis.com`, `admin.googleapis.com` |
| Confluence in the cloud | your address, `api.atlassian.com`, `api.media.atlassian.com` |
| Confluence Data Center | your address |
| Notion | `api.notion.com` |

It goes nowhere else, also when an answer leads there.

### SharePoint

Register an application for one tenant in Microsoft Entra and give it these **application** permissions, then press "Grant admin consent":

| Permission | Of | Why |
| --- | --- | --- |
| `Sites.Selected` | Microsoft Graph | It lets the app ask for a site. On its own it opens none |
| `GroupMember.ReadBasic.All` | Microsoft Graph | Who is in a group that may open a file |
| `User.ReadBasic.All` | Microsoft Graph | The address of a person, so that the same person is found here |
| `User.Read.All`, in place of `User.ReadBasic.All` | Microsoft Graph | Only for files that are open to the whole company, such as "Everyone except external users": who is a member and who is a guest |
| `Sites.Selected` | SharePoint | Who is in the groups of a site, such as "IT Service Visitors". Microsoft allows it only to an app with a certificate |

Then give the app a role on each site: **`fullcontrol`**. Microsoft tells only an owner who else may open a file; an app with `read` gets the files, and their documents stay closed here. The role could also change files. The Runtime never does, and the [record of the sign-ins](https://learn.microsoft.com/entra/identity/monitoring-health/concept-service-principal-sign-ins) in Entra is yours. With `rights: base` ([below](#when-everybody-in-the-base-may-read-everything)) `read` is enough.

Every step with its buttons stands in [Connect SharePoint](../specs/connect-sharepoint.md), which was written for Nexgile Specs: the app is the same one.

### Google Drive

Make a service account in Google Cloud with a key (JSON), turn on the **Google Drive API** and the **Admin SDK API** in its project, and give it:

| Right | Where | Why |
| --- | --- | --- |
| `Contributor` | in each shared drive | Google tells who may open a file only to an account that could also change it. With `Viewer` the files are read and their documents stay closed here |
| `Groups Reader` | as an admin role in the Google Admin console | Who is in a group |
| `Users > Read` | in an admin role that you make | Only for files that are open to the whole company |

The account asks Google for access that only reads (`drive.readonly`), so it could change nothing even with these roles. Turn on no domain-wide delegation. A folder with **limited access** has to name the account itself: Google shows nothing of it to a member of the drive alone. Somebody's **My Drive** is not read, only shared drives are.

The steps stand in [Connect Google Drive](../specs/connect-google-drive.md).

### Confluence

**In the cloud**, make a service account that may view the spaces, and a token for it with these scopes: `read:space:confluence`, `read:page:confluence`, `read:folder:confluence`, `read:label:confluence`, `read:attachment:confluence`, and for the rights `read:space.permission:confluence`, `read:group:confluence`, `read:user:confluence`. Two more are for special cases:

- `read:content-details:confluence`, when a space is open to "All Confluence users".
- A second key, of your organisation, with the scope `read:directories:admin`. Atlassian hides the address of a person from the start, and without this key nobody knows whose account it is. It is `organisation_key` beside `token` in the secret.

**On your own machines**, the user of the token has to be a Confluence administrator: a Data Center tells only administrators who may see a space.

A page is closed by a restriction of its own and by one of any page above it, and the Runtime looks at all of them. The steps stand in [Connect Confluence](../specs/connect-confluence.md).

### Notion

Make an internal connection of the workspace with the capability **Read content**, and add it under **Connections** to each page that may be read. What is below comes along. Notion does not tell a program who may open a page, so a source from there always has [`rights: base`](#when-everybody-in-the-base-may-read-everything). The steps stand in [Connect Notion](../specs/connect-notion.md).

## Add a source

On the tab **Sources** of a knowledge base press **Add a source**. Beside the website stands every account that is connected. Choose one, and the page shows as a tree what the account may read: open a line with the arrow, or with the keys as in any tree, and press the one that you want. Everything below it comes along. Then say whether the rights come from the system, and when it is read again. **Add and read it** begins at once.

Each source is a line of the table: what it is, who may see it, when it is read again, and how it stands. **See why** leads to the report, which names each file that is not here and the reason, also those that nobody finds because their rights are not known.

An administrator of the area who may set up the base chooses the place. The owner of the base cannot do it alone, because the names of sites and folders are those that the account sees, and not those that the owner may see there.

```sh
# what there is: sites, drives or spaces, and with "within" what is in one of them
curl "$RUNTIME/api/v1/areas/service/knowledge-bases/it-help/source-places?connection=company-sharepoint" -H "Cookie: $SESSION"

curl -X POST "$RUNTIME/api/v1/areas/service/knowledge-bases/it-help/sources" -H "Cookie: $SESSION" -H "Origin: $RUNTIME" -H 'Content-Type: application/json' -d '{
  "system": { "connection": "company-sharepoint", "place": "<id of the place>" } }'
```

| Field | What it says | When it is left out |
| --- | --- | --- |
| `system.connection` | The connection | It has to be there |
| `system.place` | The `id` of a place from `source-places` | It has to be there |
| `system.rights` | `there`: each document has the readers that it has in its system. `base`: whoever may search in the base reads all of them | `there`, and `base` for Notion |
| `title` | What the source is called | The site and the folder |
| `repeats` | When it is read again, as a [schedule](starts.md) in the time zone of the area, no more often than once in an hour. `null`: only when somebody asks for it | Every hour with SharePoint and Google Drive, which say what has changed. Every night at two with the others, where everything is listed each time |

What there is to choose:

| System | Places |
| --- | --- |
| SharePoint | A library, a folder with everything below it, a list, or the pages of a site |
| Google Drive | A shared drive, or a folder with everything below it |
| Confluence | A space, or a page with everything below it. With the files that are attached |
| Notion | A page with everything below it, or a database |

The same place twice in one base is refused. A base has at most 20 sources, websites among them.

**Read now**, **Pause**, the report and the other settings are those of [every source](knowledge-bases.md#websites-as-a-source). The connection of a source can be changed to another one of the same system, for example when a new app takes the place of an old one. Then everything is listed once more, and no file is loaded again that is still the same.

## The rights come with the document

Each document of the base has the readers that it has in its system: people, groups with the groups in them, links for the company, restrictions of the pages above. When somebody searches, or an agent [searches for a person](knowledge-bases.md#who-may-do-what), a document is found only when this person may open it there.

- **Who is who.** A person here is the one there who has the same email address, or who signs in there with it. Upper and lower case do not matter. A guest is found by the address that is written there. Whoever has no address, or another one, finds nothing. Of an address and of an id only a digest is kept, another one in each source.
- **Also here somebody has to be allowed to search in the base.** The rights of the system take away and never add: who is no searcher of the base finds nothing, whatever they may open there.
- **Nobody is a way around it.** An administrator, the owner and the editors of a base see in its lists only the names of documents that they may open there. Of the others they see how many there are. An agent finds a document with rights of its own only when it works for a person who may open it there: its package has `access: person` at the connection, and the person starts the work [in their own name](person-access.md#who-the-person-is). One that works for nobody (`access: itself`, a schedule) finds none of them, and its search says why.
- **A right that is taken away there holds here after the next reading**, and after an hour at the latest. When what is known about a document is older than an hour, the system is asked before the answer: up to 30 documents, within 2 seconds. A document for which there is no answer in time is left out, and the answer says from which source something may be missing (`notAsked`).
- **A right that somebody gets there** is known after the next reading. A source that is read seldom is asked for all its rights again about every 18 hours, by itself.
- **When the system does not answer for longer than an hour**, its documents answer nobody. Nothing is lost: they answer again as soon as it does.

What the Runtime cannot know closes a document. The source then says how many are closed and why (`closed`):

| Word | What it means, and what helps |
| --- | --- |
| `no_right` | The account may not see who may read them. SharePoint: give it `fullcontrol` of the site. Google Drive: `Contributor`. Confluence: the three scopes for rights, or an administrator |
| `groups_unread` | Only groups may read them, and the account may not see who is in a group |
| `company_unread` | The whole company may read them, and the account may not see who belongs to it |
| `only_anyone_link` | They are open only to whoever has a link. Name the people or the groups there |
| `nobody_named` | Nobody with an address may read them: an empty group, an account that was closed |
| `unknown_kind` | They are shared in a way that the Runtime does not know. The log has its name (`source_right_unknown`) |
| `own_permissions`, `above_unknown` | They, or something above them, have rights of their own that the account cannot see |
| `no_answer` | The system answers for the others, and gives no good answer to who may read these. They are asked for with every reading, and hold up nothing |
| `group_too_large`, `group_levels` | More than 50,000 people are in a group, or more than 10 groups are in one another |

The rights that a document has in its system cannot be changed here. When you want others to read it, share it there.

### When everybody in the base may read everything

With `rights: base` the source takes no rights along: whoever may search in the base reads every document of the place, also those that they may not open there. This is right for a handbook, and wrong for a folder in which some files are closed. Only an administrator can choose it, the page says so beside the source, and the record of the area names who did.

## How it is read

- **The first time** everything in the place is listed and read. 10,000 files take about 6 minutes, and it can go on for up to a day. When the program stops in the middle, the next one goes on where it was.
- **After that only what is new.** SharePoint and Google Drive say what has changed since the last time: 10 changed files among 10,000 were read in 2 seconds with 31 requests. Confluence and Notion are listed anew, and only pages with another version are read.
- **Moved and renamed** is no new document. Its name and its address change, and its text is not read again. A document that is moved out of the place goes.
- **Deleted there is gone here** with the next reading, and from the moment in which somebody hears of it nobody gets the text, also when an owner still has to [approve](knowledge-bases.md#the-owner-answers-for-it) the new version. Older versions of the base do not answer with it either.
- **SharePoint with drafts:** the version that is published is read, never the draft.
- **Google Docs, Sheets and Slides** are read as the Word, Excel and PowerPoint files that Google makes of them. A page of Notion is read with its tables and columns, and a list of SharePoint as one document for its rows.
- **It keeps to the pace of the system.** When it asks for a pause, the reading rests for so long.
- Each answer leads to the original, and the report says in which folder it lies.

What has no text is named in the report with the reason: pictures, sound, films, programs and files above 50 MB, which are not even loaded, and files of a kind that the Runtime [does not read](knowledge-bases.md#make-one-and-bring-documents). The pages of a scanned PDF are read in an area that has [`files`](knowledge-bases.md#scans-and-photos-in-a-base) among its `features`; without it the report names them.

The text goes through the [content checks](content-checks.md) of the area like every text from outside when an agent finds it. A document that somebody takes out of the base stays out, also when it changes there, until somebody takes it in again.

## What it does not do

- It writes nothing into a system. Agents that shall do that use a [ready connection](ready-connections.md).
- It proposes no [known questions](knowledge-bases.md#questions-whose-answer-is-known) from documents with rights of their own: whoever reads the proposals may not be allowed to read the document.
- When a source with `rights: there` is deleted, its documents go with it. They cannot stay, because nobody would look after their rights any more.
- It reads no personal drive (OneDrive, My Drive), no comments, and no older versions of a file.
- A link for "anyone" and a group whose members are hidden let nobody in.

## Limits

| What | At most |
| --- | --- |
| Files of one source | 50,000. What is above it is `left_out` with `most` |
| Sources of a base | 20 |
| A file | 50 MB |
| One reading | 24 hours |
| Sites of a connection | 50 |
| People in one group / groups in one another | 50,000 / 10 |
| People who may read a space of Confluence as "All Confluence users" | 10,000. Of a larger site nobody comes in this way |
| Documents that are asked for before one answer | 30, within 2 seconds. Before a list of documents 200, within 5 seconds |

## When something is not as you expect

| What you see | Why, and what helps |
| --- | --- |
| Somebody does not find a document that they can open there | Look at `closed` of the source first. If it is not closed, the address of the person here is not the one there. Or they got the right a short time ago: **Read now** asks for all rights again, up to 500 documents |
| The source has documents, and nobody finds one | The account does not see the rights. **Test** of the connection says which right it lacks |
| "The system does not let the account of the connection in" | The secret has ended, or somebody has taken a right away. **Test** says which. The people of the owner get an email after the second time |
| "What this source reads is not there any more" | Somebody has deleted or moved the site, the drive or the folder. Choose the place again in the settings of the source |
| An answer says that a source was not asked | The system was too slow or away. Ask once more |
| A file is `blocked` in the report | Somebody has locked it there. It is read with the next reading |
| `source_places` answers 503 | The system does not answer, or a person [holds the connection back](stops.md) |
| The list of drives is empty | The service account is in no shared drive, or only as an outsider that the drive does not let in |

## What was tried, and what not

All of it was tried with made-up services that behave as Microsoft, Google, Atlassian and Notion document it on 29 December 2026, with 500 documents, 20 people and 30 groups against a count that was made another way. It has not been tried with a real account yet.

Try it on your machine without one: `bun run agents:dev --features=knowledge,connections,settings` starts the made-up systems with the documents of an IT service and an area that has all four accounts ([local-stack.md](local-stack.md)). Make a knowledge base, add a source to it, take a right away in the made-up system with one command, press **Read now**, and ask again.

## For developers

| Where | What |
| --- | --- |
| `packages/document-systems` | How each system is read, who may read a document there, and which places there are. Nexgile Specs uses the same package. It knows no database |
| `packages/agent-runtime/src/connectors/document-systems` | `settings.ts`: the connection. `sign-in.ts`: the tokens. `session.ts`: where a call may go, and what went wrong in our words. `systems.ts`: a system that is open. `test.ts`: the test of a connection |
| `packages/agent-runtime/src/knowledge-sources` | `choosing.ts`: the places. `system.ts`: one reading. `there.ts`: the names of documents and their digests. `rights.ts`: asks who may read, and keeps it. `fresh.ts`: asks again before an answer. `keeper.ts`: readings by themselves, and rights that are asked for again |
| `packages/agent-runtime/migrations/0157_document_systems.sql` | The tables ([database.md](database.md#tables)) |
| `apps/agent-runtime/src/document-systems.ts` | The connections of the areas |
| `infra/dev/fake-documents.ts` | The made-up systems |
