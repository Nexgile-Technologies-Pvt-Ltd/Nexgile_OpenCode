# Ready connections

A ready connection is a system that many companies have, such as Todoist, with everything that an agent needs to work in it: how one signs in, what can be read and changed, which right each action needs, and what a call looks like. Nobody writes an adapter for it. It is **one description** in the repository, `packages/agent-connectors/apps/<system>/app.yaml`, and what the pages, the checks and the Runtime do with it comes from there.

This page is for developers who add a system or change one.

> **Being built** (issue #2011). The descriptions, their checks and the search are there. Packages, the Runtime and the pages cannot use them yet.

## What lies where

| File | What it is |
| --- | --- |
| `packages/agent-connectors/apps/<system>/app.yaml` | The description, in English and German. It is the only place where the system is described |
| `packages/agent-connectors/apps/<system>/examples.yaml` | What the system gets for each action and what it answers, and sentences with which people look for the actions |
| `packages/agent-connectors/apps/versions.json` | A checksum of each version of each action. A version that was changed is found by it |
| `packages/agent-connectors/apps/app.schema.json` | The form of a description, for the editor: it completes names and marks mistakes |
| `packages/agent-connectors/src/catalogue/files/` | The descriptions as modules, one for each system, so a page loads only what it shows. `bun run catalogue` writes them |
| `packages/agent-connectors/src/schema/` | The form, with the words for each mistake |
| `packages/agent-connectors/src/calls/` | How a request is made from a description, and an answer is read. Pure functions: nothing here calls anybody |

## Add a system

1. **Read the documents of the vendor today**, not a page from memory. Write the day into `docs.read`. For each call that changes something, find out what the vendor does when the same call comes twice, because an answer can get lost.
2. **Write `apps/<system>/app.yaml`.** Take [Todoist](../../packages/agent-connectors/apps/todoist/app.yaml) as the example. An editor that knows YAML shows the form.
3. **Write `examples.yaml`**: at least one example for each action, with the request and the answer from the vendor's documents and made-up people (addresses that end in `.test`). An example is the test of its action.
4. **Run it:**

   ```sh
   cd packages/agent-connectors
   bun run catalogue     # reads every description, says what is wrong, writes the modules
   bun test ./src        # every example against its description, the search with your sentences
   ```

5. Write `tried_with: made_up_service`. Only somebody who has seen it work with a real account writes `real_account`. The pages say which of the two it is.

## The description

```yaml
id: todoist
name: Todoist                      # as the vendor writes it
group: office                      # office, tickets, customers, finance, files, messages
short: { en: "Tasks, projects, comments", de: "Aufgaben, Projekte, Kommentare" }
words: { en: [to-do list], de: [Aufgabenliste] }     # what people call it
docs: { url: "https://developer.todoist.com/api/v1/", read: 2026-12-28 }
tried_with: made_up_service
addresses: { api: "https://api.todoist.com/api/v1" }
```

An address can hold a field that an administrator fills in: `https://${settings.site}.example.com`. `settings` then says what `site` is. By itself such a field takes only letters, digits and hyphens, so nobody can lead the calls to another host.

### Sign-in and rights

`sign_in` has one or more of three ways:

| Way | When |
| --- | --- |
| `key` | An administrator pastes a key or a token |
| `consent` | A person agrees on a page of the system (OAuth 2.0 with PKCE). This connects each person, and also one account that belongs to the area |
| `program` | The area signs in as a program, without a person (client credentials) |

`rights` lists the rights with a title for people. A larger right names the smaller ones that it has in it (`includes`), so a connection asks for as few as possible. `rights_page` is where an administrator of that system gives a right. `account` asks whose account it is. It changes nothing, so it is the test of a connection too.

### An action

```yaml
finish-task:
  version: "1"
  title: { en: Finish a task, de: Eine Aufgabe erledigen }
  words: { en: [tick off, mark as done], de: [abhaken] }
  docs: https://developer.todoist.com/api/v1/#tag/Sync/Tasks/Close-task
  changes: true                    # an action of a package. False: a read
  undo: reopen-task                # or null: nothing takes it back
  repeat: key                      # what a second time does, see below
  right: data:read_write
  record: "task/{task}"            # a read and a change with this name are about the same record
  input: { type: object, properties: { task: { type: string } }, required: [task] }
  output: { type: object, properties: {} }
  request: { method: POST, path: "/tasks/{task}/close", headers: { Idempotency-Key: "${run.key}" } }
```

**What a request can name.** `${input.x}` is a field of the input, `${settings.x}` one of the settings, and `{x}` in a path a field of the input, written so that it cannot climb out of its part. `${run.key}` is our key against repeats, `${run.uuid}` the same as a UUID, `${run.attempt}` the number of the attempt, and `${run.version}` the version that the record must still have. A field whose value is only a reference to something missing is left out. Nothing that comes from an input or a model can stand in a header.

**What a second time does** (`repeat`). Find it in the vendor's documents:

| Value | Means | What follows |
| --- | --- | --- |
| `key` | The system knows our key, and does the work once | The request sends `${run.key}` or `${run.uuid}` |
| `look` | The system takes a mark of ours, and we can look for it | The request sends `${run.attempt}`, and `look` says how it is found again |
| `never` | Nobody can tell | After a lost answer a person looks. It is never sent again by itself |

**The body** goes as JSON. `as: form` writes a form with `name[inner]=…`, `as: form_with_json` a form with JSON in its fields, `as: text` a text.

**The answer.** A field of the output that has another name over there stands in `answer.fields`: `due: due.date`. A name with a dot in it needs a list: `["@odata.etag"]`. `{ text: "https://app.example.com/{id}" }` makes a text, and `{ each: attendees, fields: { mail: email } }` a list of objects. `codes` puts our words in place of signs: `{ priority: { urgent: 4 } }`.

**Pages.** An action whose output is a list says where the list stands (`list`), how the next page is asked for (`next`: a cursor, a link, the header `Link`, the number of the page, or the number of entries before), and how many entries a page can have (`size`).

**A refusal inside of a good answer.** Some systems answer with 200 and a refusal in the body. `says_no` says where it stands.

**When HTTP cannot say it.** `code: <function>` in place of `request` names a function in `packages/agent-connectors/src/run/<system>.ts`. It gets the input and a way to ask the system, never the secret. Use it for one action that needs two calls, such as a file that is made first and filled afterwards.

### A start

A workflow can begin by itself when something happens over there. `ask` asks for what is new since the last time, and `event` takes what the system tells us by itself, with its signature. Every start has `ask`, because an event can be lost.

## Change an action

A release names the version of the action that it was tested with, and keeps it. So whoever changes the input, the output or the meaning of an action:

1. moves the action as it is into `older`,
2. changes the one in `actions` and gives it the next `version`,
3. runs `bun run catalogue`.

`bun run catalogue` stops when an action was changed and its version was not. For a repair that changes nothing for a package, such as a word in a title, it says nothing: the checksum holds only what a call depends on.

## Rules that a description cannot turn off

- An action that changes something goes through the [gateway](gateway.md), with its limits, approvals and the record. A description says how, never whether.
- The secret is not in the description, not in the package, and not in what a function in `code` gets.
- A connection asks only for the rights of the actions that the area allows.
