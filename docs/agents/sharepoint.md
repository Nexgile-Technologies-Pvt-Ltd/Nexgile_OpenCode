# SharePoint

This page says how an administrator connects the documents of SharePoint, what a read in a package writes for them, what an agent hears, and what is on purpose not there. The Runtime searches and reads over Microsoft Graph, always with the account of the person for whom the agent works. The code is in `packages/agent-runtime/src/connectors/sharepoint`.

Agents that also change something in SharePoint (pages, lists, versions, who may open a file) or start when a file came use the ready connection of Microsoft 365: [Work in SharePoint](microsoft-sharepoint.md).

Many agents that answer from the same documents need no live search: a knowledge base can keep a copy of a library that [follows what is changed there within minutes](document-systems.md#within-minutes), with the rights of each document.

Three rules hold everywhere on this page:

1. **The person's own rights.** Two people who ask the same question can get different documents. There is no account of a program that sees everything, and the settings refuse one.
2. **Only the sites that you name.** Another site is neither searched nor read, also when a result or a link points there.
3. **Nothing is kept here.** The connector stores no document, no result and no list of rights. When a right ends, the next question already gets nothing from this document, also in the same run.

## Connect it

**1. Register the Runtime at Microsoft.** In Microsoft Entra, under "App registrations", make an application for one organisation, with the platform "Web" and this address to come back to:

```text
https://<address of the Runtime>/connect/callback
```

Give it the **delegated** permissions `Sites.Read.All` and `offline_access` of Microsoft Graph, no application permission, and a client secret. `Sites.Read.All` sounds like more than it is: with a delegated permission, the program never sees more than the person who signed in. With `Files.Read.All` in its place, files are read and the pages of a site are not. `Sites.Selected` is not named by Microsoft for the search, so it cannot be used here.

**2. Agree for the organisation.** By default, Microsoft does not let people agree to `Sites.Read.All` or `Files.Read.All` on their own ([its current rules](https://learn.microsoft.com/en-us/entra/identity/enterprise-apps/manage-app-consent-policies), read on 25 December 2026). So an administrator presses "Grant admin consent" once. Each person still connects their own account afterwards.

**3. Write the connection** into the settings of an area ([runtime.md](runtime.md#settings)), under the name that packages use:

```yaml
areas:
  finance:
    connections:
      handbook:
        kind: sharepoint
        settings:
          sites:
            - https://example.sharepoint.com/sites/procedures
            - https://example.sharepoint.com/sites/travel
          sign_in:
            person:
              authorize_url: https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/authorize
              token_url: https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/token
              client_id: <id of the application>
              scope: offline_access Sites.Read.All
              client_in: body
          at_once: 20                         # calls at the same time; without it, 10
          per_second: 20                      # calls that begin within a second; without it, no limit
          per_day: 20000                      # calls in a day; connections.md#the-calls-of-a-day
        secret: { env: HANDBOOK_CLIENT }      # the secret of the application; or a file or a key service: secrets.md
```

| Setting | What it says |
| --- | --- |
| `sites` | 1 to 20 sites, each with its full address. A site below one of them is another site: name it too when it is meant |
| `sign_in.person` | How a person signs in ([person-access.md](person-access.md)). A `scope` that could write is refused, unless [files are put there](file-places.md#sharepoint), and so is one that cannot read |
| `files` | Only to fetch and to put whole files: the folder below which they stay, and whether a file may be put there ([file-places.md](file-places.md#sharepoint)). For that, the area needs `files` among its `features` |
| `url` | Only for another cloud of Microsoft. Without it, `https://graph.microsoft.com/v1.0` |

The Runtime has to reach `login.microsoftonline.com`, `graph.microsoft.com` and the host of your sites, such as `example.sharepoint.com`, because Microsoft gives out the text of a file from there. The proxy and the certificates of the setting `network` hold for all three.

## What a package writes

```yaml
# connections.yaml
connections:
  handbook: { kind: sharepoint, title: Handbook, access: person }
```

```yaml
# ontology/reads/handbook.yaml, shortened
connection: handbook
call: { search: "${input.question}", limit: 5 }
output:
  type: array
  maxItems: 5
  items:
    type: object
    properties:
      title: { type: string }
      address: { type: string }
      version: { type: string }
      changed_at: { type: string }
      place: { type: string }
      text: { type: string }
      is_read: { type: boolean }
    required: [title, address, version, place, text, is_read]
```

`access: person` is needed. With `access: itself` every call is refused.

| Field | What stands in it |
| --- | --- |
| `title`, `address` | The document, and where a person opens it |
| `version` | The version of the text, such as `4.0`. `unknown` when the document changed so often during the reading that nobody can say |
| `changed_at` | When this version was made |
| `place` | Where the part stands: `Returns > Exceptions` for headings, `Page 4` in a PDF without them, `Line 12` in a plain text |
| `text` | The part itself |
| `is_read` | `false` when the document was found and its text could not be read. `text` then says why |
| `also_at` | The other addresses of the same text. A file that lies in two sites is one source, and not two that agree |

A package takes the fields that it needs. When the items of `output` are texts (`items: { type: string }`), each part is one text with its title, its address and its version in front.

**How it searches.** The words of the question go to the search of Microsoft: first the documents that hold all of them, then those that hold some. The ten best are read, cut at their headings, and the parts that fit the question best come back, at most `limit`. Signs that mean something to that search (`"`, `*`, `OR`, `site:`) are only letters here: nobody can widen the search to another site with a question.

**For a decision.** With `use: decide` beside `call`, only pages that their owner has approved come back, in exactly the approved version. The others are counted, and nothing of their text leaves the connector: [knowledge.md](knowledge.md).

## What an agent hears

| What happened | What comes back |
| --- | --- |
| The person may not read a document | It is not there, and nothing says that it exists |
| A right ended a moment ago, and the search does not know it yet | The same. The right is asked of the document itself, before and after its text is read |
| A file is shared by a link with everybody | It comes once this person has opened the link, as Microsoft has it, and not before |
| A file is too large (20 MB), has a password, is a scan without text, is damaged or empty, or is of another kind | It has its place in the answer, with `is_read: false` and the reason. At most a third of the answer goes to such documents, and the last of them names those for which there is no room |
| A file is a draft | The last published version is read, and a note says that there is a newer draft. A draft that was never published is only named |
| A file is checked out | It is read, with a note |
| A file changes while it is read | It is read again, so that the text belongs to the version that is named |
| One document fails or is slow | The others come back, and a note says what is missing |
| There are more parts than `limit` | The answer is marked as "there are more" |
| Every document fails | The read fails. An agent never hears "there is nothing" when nobody could look |
| Microsoft says "too many requests" with a time | The call waits that long if its own time allows it. Otherwise it fails and is tried again as its `retry` says |
| The person has not connected their account, or Microsoft does not renew it | The person is asked, and the run waits ([person-access.md](person-access.md#when-it-ends)) |

The [notes](gateway.md#notes) stand in the record of the run, and an agent takes them for words of ours. So they never hold the name of a document: anybody can give a file a name that reads like an order.

**What is read:** PDF, Word (`.docx`), web pages, pages of SharePoint, Markdown and plain text. **What is not:** Excel, PowerPoint, OneNote, pictures, and Word files from before 2007. These are found and named. In an area with `files` among its `features`, Excel, PowerPoint, emails, archives and [everything else that an agent reads](files.md#what-an-agent-reads-of-a-file) have a text too, and pictures and OneNote have none.

**What is missing in a text that was read:** the numbers that Word gives to headings by itself, headers, footers and comments. What somebody deleted while changes are recorded is left out, and so is hidden text. A text that is only struck through comes as `[struck out: …]`, except in a PDF. What a document quotes from elsewhere begins its lines with `> `. White letters on white paper are read like all others: the [content checks](content-checks.md) look at every text before a model sees it. The sign 0 and half of a sign stand as `�`.

**Of a very long document, only the beginning is read, and a note says so:** its first 6 million characters, which are about 2,000 pages, and its first 10,000 parts, when it has very many small chapters. Each part of a table (`.csv`) begins with the first line of the table, and of a first line that is longer than 1,600 characters, only these. A file is read in a process of its own, with 15 seconds and 768 MB of memory. While the parts that fit the question are chosen, every other run goes on.

**How a table is read:** each row is one line with a bar between its cells: `Austria | 500 EUR | clerk`. An empty cell keeps its place, and a cell over several rows or columns stands in each of them, so that a line can be understood alone. The first row of a table, or the rows that the document marks as its head, stand again at the beginning of each part that begins in the middle of the table. A table that only puts texts beside each other, with chapters or long texts in its cells, is read cell by cell.

## Who else sees the text

- What was read for a person is written down in the run as an [observation](observations.md), because a decision has to show on what it rests. The person and the auditors of the area see it, and operators do not ([the rule](database.md#who-reads-what-was-read)). **An auditor can so read a part of a document that SharePoint would not show them.** Give this role only to people who may see that, and take a connection only into areas where this is right.
- It stays there when the right ends later. It goes with the personal data of the case ([record.md](record.md)).
- The parts go to the model that the agent uses.
- No log has the text of a document, the question, a token or a secret.

## When access ends

| Where | When it counts |
| --- | --- |
| The rights of a file, a folder or a site change | At the next question |
| The person takes it back on the page of the Runtime | At the next question |
| The person or an administrator takes back the agreement at Microsoft | When the token ends that the Runtime has. [Microsoft gives it an hour by default](https://learn.microsoft.com/en-us/entra/identity/users/users-revoke-access) (read on 25 December 2026) |

## Try it

`try-read` reads the way an agent reads, for one person. It needs no settings of the Runtime and no database, and it changes nothing. The secret is here an access token of this person, for example from the tab "Access token" of Microsoft's Graph Explorer, and not the secret of the application.

```yaml
# handbook.yaml
kind: sharepoint
settings:
  sites: [https://example.sharepoint.com/sites/procedures]
  sign_in:
    person:
      authorize_url: https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/authorize
      token_url: https://login.microsoftonline.com/<tenant id>/oauth2/v2.0/token
      client_id: <id of the application>
      scope: offline_access Sites.Read.All
secret: { env: TOKEN_OF_MIA }
```

```sh
bun run apps/agent-runtime/src/main.ts try-read --connection handbook.yaml
bun run apps/agent-runtime/src/main.ts try-read --connection handbook.yaml \
  --read ontology/reads/handbook.yaml --input '{"question":"how long does a refund take"}'
```

The first one [tests the connection](connections.md#the-test): whether this person can sign in and open each site of the settings. The second one reads. Run it with the token of a person with many rights and with that of a person with few. The answers have to differ as their rights do.

**The tests of a package never ask Microsoft.** Their documents [stand in the test](tests.md#documents), with who sees them, what the owner approved and what changes meanwhile.

## For developers

- **The made-up Microsoft.** `infra/dev/fake-documents.ts` answers for `login.microsoftonline.com`, `graph.microsoft.com` and the host of the sites, with people, groups, rights on sites, folders and files, links, versions and drafts. `graph.asPerson.index.hold()` makes its search late, as a real one is. It is written after Microsoft's public pages. The connector has not been tried with a real SharePoint yet (#1445).
- **Why nothing is cached.** A cache for one run was considered and left out: the connector is not told the run, and a text from a cache would outlive the right to read it.
- **Two readers of files.** `packages/agent-runtime/src/documents` reads the kinds of before with 7 files and 4 packages, in 31 to 47 ms for a Word file. In an area with `files` among its `features`, the readers of Specs do it (`packages/file-readers`), which read more kinds and say more about them, in 100 to 400 ms for a file. Both work in a process of their own that is ended when a file takes too long. A PDF goes through PDFium in both cases, because its pages that are pictures are recognised one by one.
- **Tests:** `bun test ./packages/agent-runtime/src/connectors/sharepoint`, `bun test ./packages/agent-runtime/src/documents`, `bun test ./apps/agent-runtime/src/__tests__/try-sharepoint.test.ts`, and the whole way in the running program in `bun run test:platform apps/agent-runtime/src/__tests__/sharepoint`.
