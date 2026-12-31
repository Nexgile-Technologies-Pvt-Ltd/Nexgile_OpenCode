# n8n, Contentful, Algolia, arXiv and Hacker News

This page says how an administrator connects n8n, Contentful, Algolia, arXiv and Hacker News, five of the [ready connections](ready-connections.md), what a package can do there, and what these systems do not say by themselves. arXiv and Hacker News, which need no account, were tried themselves on 31 December 2026, with every action; the other three only with a [made-up copy](made-up-apps.md).

## n8n

A workflow of n8n is started by an agent or by a step, and its result comes back into the run. The workflows and their runs are read, and a workflow is turned on and off. It works with n8n Cloud and with a server of your own, from version 1 on.

```yaml
areas:
  finance:
    features: [connections]
    connections:
      n8n:
        kind: app
        settings:
          app: n8n
          sign_in: key
          fields: { host: flows.acme.example }     # with its path when it has one: acme.example/n8n
          # ca: |                                  # when the company itself has signed its certificate
          #   -----BEGIN CERTIFICATE-----
        secret: { env: N8N_SECRET }                # {"key": "...", "signing_key": "..."}
```

**The key.** Make one in n8n under [Settings, n8n API](https://docs.n8n.io/connect/n8n-api/authentication), and give it only the scopes of the table. In a plan without scopes a key may do everything that its owner may, so make it for an account of its own. In n8n Cloud, the trial has no keys.

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `workflow:list` | List workflows | List workflows, Read a workflow, Start a workflow, List runs, Turn a workflow on, Turn a workflow off |
| `workflow:read` | Read a workflow | Read a workflow, Start a workflow, List runs, Turn a workflow on, Turn a workflow off |
| `workflow:activate` | Turn a workflow on | Turn a workflow on |
| `workflow:deactivate` | Turn a workflow off | Turn a workflow off |
| `execution:list` | List runs | Start a workflow, List runs |
| `execution:read` | Read a run with its result | Start a workflow, Read a run |
<!-- /rights -->

**The passphrase.** The key opens the interface, and no workflow. The address of a workflow is open for everybody who knows it unless its Webhook node asks who calls. So the connection has a second word, and each start is signed with it:

1. In n8n, make a credential of the kind [JWT](https://docs.n8n.io/integrations/builtin/credentials/jwt) with the key type **Passphrase** and the algorithm **HS256**. The passphrase has at least 24 signs.
2. In the Webhook node of each workflow that an agent may start, choose **Authentication**, **JWT Auth** and this credential.
3. Write the same passphrase into the connection, below the key.

A start then carries a token that holds for five minutes and for this one address. The passphrase itself goes over no line, and the key is never sent to such an address. Without a passphrase, everything else works and nothing is started. An address that takes no signature is not called at all: the action says what is missing in the Webhook node.

**When workflows are started at another address**, because n8n stands behind a proxy with `WEBHOOK_URL`, the field `webhooks` says which one. The Runtime calls these two addresses and no other, whatever a workflow says, and the [addresses that the area allows](connections.md) hold for both.

**Which workflows.** `start-workflow` takes the number, the name or the address of a workflow. It can do whatever is built into it, so a person says yes before by default, and sees its name, its page and what it gets. To let some go without a question, name them in the rule of the action: `workflow` is one of its [bounds](ready-connections.md#an-action).

**The result.** The start gives the number of the run at once. The next step reads it:

```yaml
steps:
  - { id: start, title: Check the order, kind: action, action: check-order, with: { workflow: Check an order, values: "${input.values}" } }
  - { id: result, title: What came out, kind: read, read: run-of-n8n, with: { run: "${steps.start.output.run}", untilItIsOver: true, mostMinutes: 120 }, retry: { attempts: 5, wait: 30s } }
```

`check-order` and `run-of-n8n` are the [action and the read](package-format.md) of the package that call `start-workflow` and `read-run` of this connection. With `untilItIsOver`, the case waits until the run is over. It asks after a few seconds at first, then once a minute, and after an hour every few minutes. In between it holds no worker, and it goes on after a restart. With `retry` it also stays when n8n itself is away for some minutes. With `mostMinutes` it waits at most until so many minutes after the start of the run, and then goes on with how far it is (`state: at_work`). Without it, the step has failed after seven days, or earlier when the time of the case (`deadline`) is over. In a conversation the agent waits a minute at most, says that the workflow is still at work, and can look again when it is asked.

- **Which run is ours.** Each start brings a number in the header `x-nexgile-call`, and the run with this number is the one that we have begun. When the answer is lost, the Runtime looks for it, and starts nothing twice.
- **A workflow that keeps nothing.** In the settings of a workflow, n8n can throw the data of its runs away. Then `run` is empty and nobody can ask for the end. After a lost answer, a person has to look. Let a workflow that an agent starts keep its runs.
- **What it answers at once.** A Webhook node that answers with the last node or with a Respond to Webhook node gives its answer in `answer`, when it comes within 15 seconds. Otherwise the run goes on, and `read-run` has the result.
- **Turned off** means unpublished. `turn-off` gives the version that was on, and `turn-on` takes it, so that the undo brings back that one and not a later draft.
- **`turn-on` starts what waits for a time or an event**, so a person says yes before. In n8n with reviews, a version that nobody has reviewed is refused.
- **What stays in the record.** That a workflow was started, with its number, its run and what it got.

### A workflow of n8n starts one of ours

The other way round goes over an [address for events](event-addresses.md). In six steps:

1. In the Console, open **Starts**, press **New address** and choose the workflow. For **How it signs** choose **Any other system** and **Signature in a header (HMAC)**: the header `x-signature`, SHA-256, in hex, over the text `{headers.x-time}.{body}`, with the time in `headers.x-time`. Below it, the id of the event stands in `body.id`.
2. Press **Make a secret** and **Make it**, and copy it. It is shown this one time. In n8n, make a [Crypto credential](https://docs.n8n.io/integrations/builtin/credentials/crypto) with it as the **Hmac Secret**.
3. In your workflow of n8n, add an **Edit Fields** node with two texts. `time` is `{{ Math.floor(Date.now() / 1000) }}`, and `body` is what our workflow gets, with the number of this run as its id: `{{ JSON.stringify({ id: $execution.id, order: $json.order }) }}`.
4. Behind it, a [Crypto node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.crypto) with the action **Hmac**: the type SHA256, the encoding HEX, the property name `signature`, and the value `{{ $json.time + '.' + $json.body }}`.
5. Behind that, an [HTTP Request node](https://docs.n8n.io/integrations/builtin/core-nodes/n8n-nodes-base.httprequest): POST to the address from the Console, the headers `x-time` with `{{ $json.time }}` and `x-signature` with `{{ $json.signature }}`, and as the body the content type **Raw** with `application/json` and `{{ $json.body }}`. The body has to go out as it was signed, so do not choose **JSON** here. In the settings of the node, turn **Retry On Fail** on.
6. Run the workflow of n8n once. In the Console, the event stands under **What arrived**. Choose there which value of it becomes which value of the run, and keep that. Then publish the workflow of n8n.

A wrong or old signature gets 401 and starts nothing, and the page says why. When the HTTP Request node tries again, the same id makes no second run. If the result has to go back to n8n, let our workflow end with `start-workflow`. Do not let two workflows start each other without an end.

## Contentful

The entries of a website or an app are found, read, written and published, in all their languages, and pictures and files are put there. An agent works on drafts. What everybody sees changes only when an entry is published, and a person says yes to that by default.

```yaml
areas:
  marketing:
    features: [connections]
    connections:
      contentful:
        kind: app
        settings:
          app: contentful
          sign_in: key
          fields:
            host: contentful.com                   # eu.contentful.com when the data lies in the European Union
            space: fbrkm1website                   # as in the address app.contentful.com/spaces/...
            environments: master, staging          # the first is the usual one, and there are no others for an agent
        secret: { env: CONTENTFUL_TOKEN }
```

**The token.** Contentful's sign-in for other programs gives its token to a page in a browser and to no server, so the connection has a [personal access token](https://www.contentful.com/help/token-management/personal-access-tokens). It may do what its account may, in every space. So invite an account of its own into the space, give it a [role](https://www.contentful.com/help/roles/space-roles-and-permissions/) that holds only what the agent needs, such as editing pages without publishing them, and make the token there. A token with the scope `content_management_read` is enough for everything that only reads. The role does not come back over the interface, so the Console cannot say what it lacks: an action that it does not allow is refused by Contentful, and the run says so.

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `content_management_read` | Read everything that the account sees | Find entries, Read an entry, Find pictures and files, List the kinds of content, List the languages, List the environments |
| `content_management_manage` | Read, write and publish what the account may | Make an entry, Change an entry, Put an entry into the archive, Bring an entry back from the archive, Publish an entry, Take an entry back, Put a picture or a file there, Publish an asset, Take an asset back, Put an asset into the archive, Bring an asset back from the archive |
<!-- /rights -->

**A change in several languages.** `change-entry` takes each field with its language, and all of them go over in one call:

```yaml
with:
  entry: 5KsDBWseXY6QegucYAoacS
  values:
    - { field: summary, language: en-US, value: Monday to Saturday from 9 to 20. }
    - { field: summary, language: de-DE, value: Montag bis Samstag von 9 bis 20 Uhr. }
```

- **Nobody's words are written over.** Each entry has a version. A change goes over with the version that was read, and Contentful refuses it when somebody has written since. The run then reads again. This also holds between the yes of a person and the publishing: exactly what they have seen goes out, or nothing.
- **Before and now.** For a change and for publishing, a person sees each field that is another one, in each language, with its words of before and of now. For publishing, "before" is what everybody sees today, not the last draft. It also names the entries and pictures to which the entry leads and that are not public: a reader would find nothing there.
- **A field that is needed and empty** in one language keeps Contentful from publishing. `read-entry` names it under `lacks`, and the action says so before a person is asked. A language whose settings allow empty fields lacks nothing.
- **Texts with letters in bold, lists and links** are read and written as Markdown. A link to another entry or to a picture is the address of its page in Contentful. What Markdown cannot say, such as an entry inside of a text, is kept when the words around it change, and a change that would lose it is refused unless it says `mayLose: true`.
- **Single languages.** Where a space publishes its languages one by one, `languages` says which ones go out. In every other space, leave it out.
- **Taking back** makes an entry a draft again, and everybody sees nothing in its place. Contentful leaves the links of other pages to it as they are. The person who says yes sees how many public entries lead there.
- **Another environment** is only used when the connection names it. An alias such as `master` works like an environment.
- **A picture** is read by Contentful before it has an address, which takes a few seconds, and for a film longer. The run waits for it.
- **What cannot be done here:** nothing is deleted for good, an entry goes into the archive instead. Kinds of content, languages, environments and people are left to the pages of Contentful.
- **A search is some seconds behind** what was just written. Reading an entry by its number is not.
- **What stays in the record.** The number and the title of an entry, what was changed in it, and who has published it.

## Algolia

What visitors find with the search of a shop or of a website is searched, read, added, changed and deleted, and the numbers of the searches say what people look for and do not find.

```yaml
areas:
  marketing:
    features: [connections]
    connections:
      algolia:
        kind: app
        settings:
          app: algolia
          sign_in: key
          fields:
            app: YOURAPPID1                        # the Application ID, beside the keys
            region: us                             # or de: where the numbers of the searches are kept
          actions: [find, read-record]             # what the Search API Key opens
        secret: { env: ALGOLIA_KEY }
```

**The key.** Each application has a [Search API Key](https://www.algolia.com/doc/guides/security/api-keys) from its first day. It opens `find` and `read-record`, and nothing else, and it stands in the pages of most shops anyway. So the Console asks for this key first, and a new connection allows only these two actions. For more, allow the actions first: the form then names the rights that a key of your own needs, and you make one under API keys. Restrict it to the indexes that the agent works in. Never give the Admin API Key: it may do everything, and nobody can take a single right from it.

A key of Algolia may ask what it may do. The test of the connection does that: it names what the key lacks for the actions that are allowed, and it warns when the key may do more than the connection needs.

<!-- rights: written by `bun run catalogue` in packages/agent-connectors -->
| Right | What it opens | What needs it |
| --- | --- | --- |
| `search` | Search and read records | Find records, Read a record, Add records, Change records, Delete records |
| `listIndexes` | List indexes | List indexes |
| `settings` | Read the settings of an index | Read the settings of an index |
| `analytics` | Read the numbers of searches | Read the numbers of the searches |
| `addObject` | Add and change records | Add records, Change records |
| `deleteObject` | Delete records | Delete records |
<!-- /rights -->

**Adding a record.** Each value has the name of its field, and it is written as text:

```yaml
with:
  index: products
  records:
    - record: sofa-1
      values:
        - { field: name, value: Sofa }
        - { field: price, value: "990" }
        - { field: colours, value: '["grey","green"]' }
```

- **A number stays a number.** A value goes over in the way in which the other records have this field: `990` as a number where the others have numbers. A text that does not fit is refused, and `as: text`, `number`, `yes_no`, `json` or `empty` says it for a field that is new.
- **Nothing is written over by mistake.** `add-records` refuses a record whose number is there already. `change-records` changes only the fields that it names, and makes no record that is not there. Algolia knows no versions of a record, so the action reads the values first, and a second try writes nothing where somebody has changed one of them since.
- **Before and now.** A person sees each value that becomes another one, and each record that goes, before they say yes. The answer of a change has the values of before in the form in which they can be written again, and so has the answer of deleting.
- **A slip of the pen makes no index.** Algolia makes an index when a record goes into one that does not exist. The action does so only with `isNewIndex: true`.
- **All or none.** One record that is too large stops the whole call. The most is 500 records in one action, and 100 to delete.
- **Some seconds until visitors see it.** The action waits for Algolia for up to eight seconds. `isVisible: false` says that it was still at work then: the change is there, and the search shows it soon.
- **A field that is hidden** by the settings of the index does not come with a record. After deleting and adding again it would be missing, so change such records instead.
- **An empty answer has a reason.** Algolia filters only by fields that the settings of the index open for it, and gives nothing for the others without a word. The action says so in a note.
- **The first thousand.** A search reaches as many records as the index allows, mostly 1,000. In a large index, `total` is an estimate, and `isExact` says so. Take conditions to see the others.
- **The numbers of the searches** keep what people type. The searches of an agent do not count there. Algolia allows 100 questions for numbers in a minute, and one action takes three.
- **What cannot be done here:** the settings of an index are only read, and no index is cleared, copied or deleted.

**What stays in the record.** The names of the index and of the records, and what was changed in them. What visitors have searched for leaves the record with the hours of the answers.

## arXiv and Hacker News without an account

Neither of them knows an account. Whoever may change the connections of an area opens the page of the system in the Console and presses **Connect**, and it is ready. In a settings file it is:

```yaml
areas:
  research:
    features: [connections]
    connections:
      arxiv:
        kind: app
        settings: { app: arxiv, sign_in: none }        # nobody signs in, so there is no secret
      hacker-news:
        kind: app
        settings: { app: hacker-news, sign_in: none }
```

Both only answer questions. Nothing there can be changed, so nothing asks a person first. Everything else holds as for each other system: which actions the settings allow, the [content checks](content-checks.md), the record, and that words of other people are never orders for an agent.

## arXiv

Papers by their words, title, authors, subject and time, the newest of a subject, the facts of a paper, its text, and all subjects.

**The pause.** arXiv [asks everybody](https://info.arxiv.org/help/api/tou.html) to make one request at a time and no more than one in three seconds, with all their machines together. So the Runtime keeps [one line for all areas](ready-connections.md#one-pace-for-the-whole-runtime), however many copies of its program there are. A question takes about three seconds, and longer when others are before it. Ask for many papers at once in place of one after the other: a list of 100 is one call. The PDF files come from the pages for people, and between two of them are 15 seconds, as arXiv's [rules for programs](https://arxiv.org/robots.txt) say.

**The text of a paper.** `read-paper` gives the PDF as a file. Give this file to the [reading of files](files.md) or to an agent that reads files, and it becomes text, also when it was scanned. A version that its authors have withdrawn has no text; an earlier one may still have it, so name that version: `2612.01234v1`.

- **A page can be empty although there are results.** arXiv does so now and then. The action asks three times, and then the step waits and asks again. "There is none" is only said when arXiv says so.
- A question gives at most the first 30,000 papers, and one action 1,000. Say a time with `since` and `until` to see the others.
- Of a paper with very many authors, the first 30 are in the answer, and `allAuthors` says how many there are.
- `subjects: [cs]` is everything in computer science, and `cs.AI` one part of it. `list-subjects` names them all.
- That a paper was withdrawn, arXiv says only in the comment. The action reads it there.

**What stays in the record.** Its [terms](https://info.arxiv.org/help/api/tou.html) let everybody keep the facts of a paper, and nobody may give out its text from a server of their own. So the text leaves the record when the run is over, and the facts stay. Always show the link to the page of the paper.

## Hacker News

The front page and the lists beside it, what is new, a search, a story with everything that people say to it, and a person.

- **A discussion is a tree.** Each comment says on which `level` it stands and which one it answers (`under`). They come in the order of the page. Without `most`, the first 200 come, those at the top first, because a long discussion has thousands. The answer says how many are left out.
- **A comment that was taken away** has no words and no name any more. When somebody has answered it, it stays in the tree with `isTakenAway: true`, so the answers keep their place.
- After 13 seconds the action gives what it has read, and says so. One call of the service gives one comment.
- `points` and `comments` are those of this moment. A list that an agent reads twice is not the same one.
- The service has no limit. Its search takes [10,000 questions in an hour](https://hn.algolia.com/api) from one address, and the Runtime counts them [for all areas together](ready-connections.md#one-pace-for-the-whole-runtime).

What people write there is theirs. An agent that uses it should name the story with its link.
