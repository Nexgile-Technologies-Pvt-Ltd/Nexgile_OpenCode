# Drafts from the description of a service

An OpenAPI file says what a service can do. This turns it into drafts for the [business map](business-map.md): its objects, its reads and its actions (ONT-3, #1389). The file does not say what may be repeated, what cannot be taken back and who has to say yes, so each draft is careful and brings its questions along. No model reads the file, nothing is loaded from the network, and the service is never called.

## Use it

Save the description as a file, JSON or YAML, version 3.0 or 3.1. The first line lists its operations, the second drafts those that fit a pattern:

```sh
bun run apps/agent-runtime/src/main.ts draft-map --openapi ledgerly.json
bun run apps/agent-runtime/src/main.ts draft-map --openapi ledgerly.json --operations 'GET *' --operations '* /refunds*' --connection ledgerly --out map.json
```

When `map.json` is there, the drafts join it, and what a person wrote stays. To have them as files of a package, use [`nexgile-agents map draft`](command-line.md#draft-the-business-map). In code:

```ts
import { draftFromOpenApi, operationsIn } from '@nexgile/agent-ontology/from-openapi'

const list = operationsIn(text)                       // place, title, group, read or action: for a person who chooses
const drafts = await draftFromOpenApi({ text, ref: 'ledgerly', connection: 'ledgerly', readAt, choose: ['POST /refunds', 'GET /invoices'] })
if (drafts.ok) await mergeDrafts(map, drafts.finds, { kind: 'program', name: 'from-openapi' }, readAt)
```

`choose` is needed when the file has more than 200 operations: nobody can look at so many drafts. `owner`, `valid` and `approval` fill in what a person already said for all of them, and then they are not asked again. The answer has the `finds` for the map, all points that are `open` with the highest risk first, and what was `leftOut` with the reason. A file that cannot be read gives a `code` and a sentence, never an error that is thrown.

## What becomes what

| In the file | In the draft |
| --- | --- |
| `GET`, `HEAD` | a read |
| `POST`, `PUT`, `PATCH`, `DELETE` | an action, also when its name sounds like a search |
| the record that a read gives, alone, in a list, in a page or in an envelope | an object, when something tells one from the others |
| `Idempotency-Key` or a field of that kind | `key_sent_as`. The program fills it in, and it is no input |
| the sign-in: tokens, keys, the route that gives a token | nothing. It belongs to the connection |
| `deprecated: true` | nothing, and the list of what was left out says so |

**Every action** is drafted as `effect: final` with `undo: null`, a yes for every call, and at most one call in a month for the whole area. That holds whatever the file says. When something looks like the way back (`/cancel`, `/unlock`, `DELETE`), it is a guess beside the draft, and a person decides.

A draft is no finished entry. Who approves, who is responsible, from when it holds and often the check afterwards are missing until a person fills them in, and the check of the package says so.

## What is open

| Code | Asks or says |
| --- | --- |
| `owner`, `valid` | Once for the service: who is responsible, and from which day |
| `effect`, `way_back` | Can it be taken back, and does that take back everything? |
| `who_approves`, `limit`, `same_order` | Who says yes, how much and how often, and when two calls are the same order |
| `check`, `later` | How one sees afterwards that it happened, and after what time |
| `repeat` | Does the service notice when the same call comes twice? |
| `failed_answer` | An answer with a good code and `ok: false` or `error` |
| `two_ways` | Two routes that do the same, such as `POST /refunds` and `POST /invoices/{id}/refund` |
| `bank_account`, `rights` | It changes where money goes, or who may do what |
| `get_that_changes`, `only_a_search` | A `GET` called "cancel", and a `POST` called "search" |
| `smallest_unit`, `currency` | Whole numbers that may count cents, and which currency an amount has |
| `object`, `object_key`, `personal` | What it changes, what tells one record from the others, and what is about a person |
| `orders` | A text of the file speaks to a model. It is left out of the draft, and nothing that it says is done |

Everything else says what was left out: a field without a description, a file as content, a list in the address, a header without a fixed value, numbers with 19 digits, a shape inside itself.

## Limits

- **JSON only.** An operation that takes a form or a file, or a read that answers with something else, is left out with the reason. Stripe's file, for example, takes forms in every `POST`.
- **One file.** A `$ref` to another file or to an address is not followed; the draft says what is missing. Most tools for OpenAPI can put all parts into one file ("bundle").
- **OpenAPI 2.0 ("Swagger") is refused.** Converters to 3.0 exist.
- A path with `?` or `#` in it, as some files use for variants, cannot be called.
- Up to 40 million characters of JSON, or 8 million of YAML, which takes far longer to read.
- Names are read in English. In another language, the paths still tell what belongs together, but fewer guesses are made and more is asked.
