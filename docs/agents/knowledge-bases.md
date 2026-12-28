# Knowledge bases of an area

A knowledge base (German: Wissensbasis) is a set of documents that an area keeps in one place, and in which the agents and workflows of many packages search. Somebody corrects a document, and all of them find the new text within a minute, without a new release. The base remembers what it said before: the record of an old run still opens the document as the agent read it.

This page says how to make one, how documents come into it, how a package searches in it, who may do what, and how its owner answers for what it says.

It is a new part of the Runtime. An area has it when its settings say `features: [knowledge]` ([runtime.md](runtime.md#new-parts-of-an-area)). Elsewhere none of it is there. When the part is switched off, the bases stay as they are: a run that searches in one waits until it is on again.

## Which documents belong where

| Where the documents stand | For what |
| --- | --- |
| In the package, folder `documents/` ([knowledge.md](knowledge.md#documents-of-a-package)) | They belong to one package, and change with a release of it. They explain and never decide |
| In a knowledge base of the area (this page) | Several packages share them, the departments change them themselves, and agents may decide by them when their owner says so |
| In SharePoint, connected directly ([sharepoint.md](sharepoint.md)) | They stay there, and Microsoft searches in them with the rights of the person |

## Make one and bring documents

An administrator or a builder makes it. The access key stands in `$KEY`:

```sh
curl -X POST "$RUNTIME/api/v1/areas/finance/knowledge-bases" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{
  "id": "refund-rules", "title": "The rules for refunds", "owner": "finance-head", "editors": ["finance-team"],
  "searchers": ["support"], "agents": ["refund", "order-help"], "needsApproval": true }'
```

`id` is the name by which packages know it. It stays. All the rest can be changed later.

One file, which gets the name that stands behind `name`:

```sh
curl -X PUT "$RUNTIME/api/v1/areas/finance/knowledge-bases/refund-rules/documents?name=refund-rules&file=refund-rules.docx&wait=20" \
  -H "Authorization: Bearer $KEY" -H 'Content-Type: application/octet-stream' --data-binary @refund-rules.docx
```

- It takes PDF, Word (`.docx`), web pages, Markdown, tables (CSV) and text, up to 50 MB for a file. In an area with `files` among its `features` it takes Excel, PowerPoint, emails and archives too, and [everything else that an agent reads](files.md#what-an-agent-reads-of-a-file).
- **The name says which document it is.** The next file under this name is a new version of the same document, and never a second one. The same content once more changes nothing.
- **Its title and its address stay** until somebody says others (`title`, `address`: where a person finds the original). A Markdown file can say its title itself, in a head between two lines of `---` at its beginning (`title: Late orders`). The head is no text of the document. A new document without a title is called like its file.
- It is read in the background, about 60 thousandths of a second for a text and longer for a large PDF. `wait` holds the answer back until it is done, for up to 30 seconds.
- Many documents at once are one **change**: up to 200 come and go together and answer in one step. Nobody finds half of a change. The texts stand in its body as Markdown, or the files are handed in first and the change names their numbers:

  ```sh
  curl -X POST "$RUNTIME/api/v1/areas/finance/knowledge-bases/refund-rules/changes" -H "Authorization: Bearer $KEY" -H 'Content-Type: application/json' -d '{
    "put": [{ "name": "late-orders", "title": "Late orders", "text": "# Late delivery\n\nAn order that comes more than ten days late …", "readers": ["role:finance-team"] }],
    "remove": ["rules-of-2025"] }'
  ```

- A file that nobody can read holds up nothing: it is listed under `…/unreadable` with the reason in plain words (a password, an empty file, only pictures, damaged, too large, a virus), and all the others come. It leaves the list when it comes again, or when a change takes it out.
- One person or key can have 2,000 files on their way into bases at one moment, which is ten changes of 200. Whoever sends more gets 429 with `retry-after` and sends the same again.
- A long file can come in parts: `POST …/files` begins it, `PATCH …/files/<number>` goes on where the last bytes ended.

All routes stand in the [description of the interface](runtime-openapi.json) under `knowledge_bases.`.

## Search in it from a package

The package names the base, and never an address:

```yaml
connections:
  rules:
    kind: knowledge
    base: refund-rules
    title: The rules for refunds
    access: itself
    test_documents: [refund-rules]   # documents of this package that stand in for the base in tests
```

A read searches in it exactly as in other documents ([knowledge.md](knowledge.md), [search.md](search.md)): by the words, by the meaning or by both, for `use: explain` and for `use: decide`. In TypeScript a connection is `{ kind: 'knowledge', base: 'refund-rules', … }`, in Python `kind="knowledge", base="refund-rules"`.

- **The base says which packages may search in it** (`agents`; `*` stands for all of the area). Nobody gives an access besides.
- The check of the package says when a base is not named. When the release is installed, the Runtime says which bases are missing (`missingBases`, also on the page of the release and in `nexgile-agents install`):

  | `why` | Means | Can the release be activated? |
  | --- | --- | --- |
  | `not_there` | The area has no base of this name | No |
  | `not_open` | The base does not name this package under `agents` | No |
  | `not_approved` | A read wants to decide by it, and no approved version is there | Yes. Until its owner has approved one, the agent finds nothing by which it may decide, and says so |

- **Everything else is as for each other tool**: rules, limits, stops, approvals, the check of content and the record. A search in a base goes through the same gateway, and there is no other way in.
- Before an action that rests on a document, the Runtime looks at the document again. When its text or its approval has changed, nothing is done, and the agent looks and decides again.

### From documents of a package to a base

One command moves them, with an access key whose role is `builder` or `administrator`:

```sh
nexgile-agents documents move my-agent --base refund-rules
```

- It makes the base when it is not there, open to this package. The role that owns the package answers for it; `--owner` and `--title` say something else. A base that is there stays as it is, and is opened to the package when the key may do that.
- It brings the documents under their names, and waits until all of them are read. **What somebody has corrected in the base is not lost:** when a document of the same name says something else there, nothing is changed, and the command names it. `--replace` replaces it.
- It changes one connection in `connections.yaml`: `kind: documents` becomes `kind: knowledge` with `base`. The agents, their reads and the output stay as they are, and so do the comments of the file. The documents stay in the package under `test_documents`, for its tests and tries only.
- It says what it did. The next release searches in the base; the active one goes on with its own documents until then. The command can be given again at any time: what is done already is not done twice.
- [Facts](knowledge.md#facts-out-of-documents) are kept with the documents of the package. When a read of this connection gives facts, the command names it and moves nothing: give the reads that search a connection of their own first.

### On your machine

`nexgile-agents dev` has a Runtime of its own, in which nobody has made a base. So it makes each base that the package names, with the documents of `test_documents`, and approves them, so that `use: decide` works too. A saved document is in its base for the next run. Write `features: [knowledge]` into [`.nexgile-dev.yaml`](dev.md#business-systems-and-more). A base that you have made there yourself stays as it is. A recording (`--record`) has what the searches found, so a replay needs no document.

## Versions

Each change makes the next version of the base, `1`, `2`, `3` and so on. The answer of a search says which one it has read in, and so does the record of the run.

- **A run keeps its version.** What a search finds is that of the version that answered when the run began, so that an agent never reads two rules in one case.
- An old version can be opened as long as the base keeps it: `keepDays`, 365 days when nobody says otherwise. The address of each document in the record leads to the text as it was then, `…/knowledge-bases/refund-rules/document?name=refund-rules&version=3`, for whoever may read it today.
- **Go back:** `POST …/back` with the number of an older version makes its documents the next version. Nothing is deleted by it.
- Two people can bring documents at the same moment. Each change makes its own version, and none undoes what the other brought.

## The owner answers for it

`owner` is a role, and its people stand up for what the documents say.

- With `needsApproval`, a new version waits. What answered before goes on answering, and the owner gets an email with a link. It never says a title or a text.
- **`POST …/approve`** lets it answer, until a last day (`until`, at most a year on when nothing is said). Until then agents may decide by it (`use: decide`). A week before that day the owner gets another email. After it agents still explain with the base, and decide nothing.
- **`POST …/refuse`** needs a reason. Nothing of what waited ever answers, and the next change builds on what answers now.
- **`POST …/withdraw`** takes the approval back at once. A decision that is under way is not carried out.
- Without `needsApproval` each version answers as soon as it is read, and agents explain with it only.

Only a person can approve, never an access key. When nobody has the role of the owner, it stands under Problems.

## Who may do what

| | Sees that it is there | Reads and searches the texts | Brings documents, takes them out, goes back | Settings, delete, erase, withdraw | Approves, refuses |
| --- | --- | --- | --- | --- | --- |
| `owner` | yes | yes | yes | yes, but gives it no other owner | yes |
| `editors` | yes | yes | yes | | |
| `searchers` | yes | yes | | | |
| `administrator` | yes | only when a role of theirs is named | yes | yes | |
| `builder`, `operator`, `auditor` | yes | only when a role of theirs is named | | | |
| Everybody else | It is not there, as if it had never been made | | | | |

**A document can be for some only** (`readers`: `role:finance-team`, `person:<id>`). Whoever is not one of them does not find it, and nothing says that there is more: not the search, not the list, not a number. With `access: person` an agent searches with the rights of the person for whom it works. With `access: itself`, or when a run works for nobody, it finds only documents that everybody in the base may read. A right that somebody loses is lost for the old versions too.

The record of the area names every change of a base and of a right with who did it, and holds no title of a document. The record of a run holds what the agent read, as for each tool.

**What must not be kept**, such as the data of a person, goes out of every version for ever, with its files: `DELETE …/document?name=…`. To take a document out of the next version only, name it under `remove` of a change.

A base in which an agent or a workflow searches cannot be deleted. The answer names them. Its documents, versions and files go with it. The numbers of a new base with the same name go on after those of the deleted one, so the record of an old run never opens another document.

## Tests and tries

- **A test of a package** has a base of its own. What stands in it is said under `start`, or is taken from the documents of the package that the connection names under `test_documents`. The bases of the company are never read ([tests.md](tests.md#documents-of-a-knowledge-base)).
- **A try of a draft** searches in `test_documents` too. Without them it searches in the base itself, when the base says `forTests: true`. Otherwise the search is refused and says what to do.

## Limits

| What | At most |
| --- | --- |
| Bases of an area | 500 |
| Documents of a change | 200 |
| A file | 50 MB |
| Texts in the body of a change | 8 MB |
| Files of one person or key on their way into bases | 2,000, or 4 GB |
| Answers of a search | 50 parts |
| Days that an old version is kept | 3,650 |

## When something is not as you expect

| What you see | Why, and what helps |
| --- | --- |
| `state: reads` for a long time | Documents are being read. `waiting` says how many. A large PDF takes minutes, and what was there before answers meanwhile. While somebody has stopped the area, nothing is read; it goes on by itself afterwards |
| `state: waits` | A new version waits for the owner |
| `state: unreadable` | `GET …/unreadable` names the documents and why |
| An agent says "One document was found that may not be used" | It wants to decide, and the version is not approved, or its last day is over |
| An agent does not find what you find | It works for a person who may not read the document, or for nobody. Or its run began before the last version |
| "Only words were compared this time" | The meaning of new documents is still being read ([search.md](search.md)) |
| A run waits at the search with "switched off in this area" | Somebody has taken `knowledge` out of `features`. The run goes on when it is there again |

## For developers

| Where | What |
| --- | --- |
| `packages/agent-runtime/migrations/0092_knowledge_bases.sql` | The tables ([database.md](database.md#tables)) |
| `packages/agent-runtime/src/store/knowledge-bases.ts` | Every query. A base is a shelf of the search, and version N of it is edition N of the shelf ([search.md](search.md#for-developers)) |
| `packages/agent-runtime/src/knowledge-bases` | `bases.ts`: what people and programs may do. `keeper.ts`: reads what was brought, each file in a process of its own, and makes the version. `rights.ts`: who may what. `owners.ts`: the emails. `users.ts`: which agents search in it. `fill.ts`: a base for a test |
| `packages/agent-runtime/src/connectors/knowledge` | How the gateway searches in a base, and `stand-in.ts` for a try of a draft |
| `apps/agent-runtime/src/knowledge-part.ts`, `src/routes/knowledge-bases.ts` | All of it in the program, as `runtime.bases`, and the routes |
| `apps/agent-runtime/src/package-tests/bases.ts` | The bases of a test of a package |

What a program holds in work is held for a minute and goes to another one when it ends in the middle: a document is never lost and never there twice. `packages/agent-runtime/src/knowledge-bases/__tests__/killed.integration.ts` ends a program 50 times while it reads 500 documents.
