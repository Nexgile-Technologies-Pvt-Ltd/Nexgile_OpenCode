# Drafts from the description of a service

An OpenAPI file says what a service can do. This turns it into drafts for the [business map](business-map.md): its objects, the links between them, its reads and its actions (ONT-3, #1389). The WSDL file of a SOAP service works in the same way ([below](#from-a-wsdl-file)). A Postman collection and cURL commands work too: they show calls and describe none, so more is asked ([below](#from-examples-of-calls)). The file does not say what may be repeated, what cannot be taken back and who has to say yes, so each draft is careful and brings its questions along. No model reads the file, and the service is never called. A program or a command reads it from your disk; the [page in Studio](#in-studio) can also fetch it from an address.

## Use it

Save the description as a file, JSON or YAML, version 2.0 ("Swagger"), 3.0 or 3.1. A WSDL file of version 1.1, a Postman collection of version 2.0 or 2.1 and a text with cURL commands are read in the same way. The first line lists its operations, the second drafts those that fit a pattern:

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

`files: true` also drafts the calls that take or give files, `draft-map` does it with `--files` ([below](#calls-with-files)). `serviceIn(text)` gives the same list as `operationsIn` with what to look at before somebody chooses ([below](#what-to-look-at)), and what the file says about the service.

`choose` is needed when the file has more than 200 operations: nobody can look at so many drafts. `owner`, `valid` and `approval` fill in what a person already said for all of them, and then they are not asked again. The answer has the `finds` for the map, all points that are `open` with the highest risk first, and what was `leftOut` with the reason. A file that cannot be read gives a `code` and a sentence, never an error that is thrown.

## In Studio

The page **Take in a service** does the same without a terminal. It is in the step **Rules** of a [project](projects.md), for everybody who may edit it (CNX-12, #2020), behind the switch [`studio.gaps.cnx`](new-parts.md#the-switches-of-studio).

1. **Give the description**: an OpenAPI or WSDL file, its address, a Postman collection, a pasted text or cURL commands. The page says what it read: the form, the number of operations, where the service is called and how it asks who calls.
2. **Choose operations.** Beside each one stands [what to look at](#what-to-look-at). An operation that can be no entry says why and cannot be chosen. A list of 1,200 is there in half a second, and the search answers while you type.
3. **Say the names**: how the rules name this service, and the connection through which agents call it. A new connection goes into the project with the first drafts, with whose rights agents use it. Its address and its key do not: an administrator gives them to the Runtime.
4. **Draft the entries.** They wait for approval in the step Rules, like those of a [file](map-review.md#drafts-of-a-program), and they are the same, byte for byte, as those of the command.

**A newer file of the same service.** When the rules know the name of the service already, nothing is written at first. The operations of before are chosen, and the page compares: what changed, what is new, and what the newer file does not have any more. Each difference is taken over by itself, or all together. What somebody wrote or approved stays, and the new find waits beside it. What is gone is only said, because agents may still use it. Examples of calls never say that something is gone.

**Keys.** A file and a pasted command are read in the browser, by a worker of the page. Only the drafts go to Studio, and no key is in them. Beside the page stands the command as it is without its keys, with the names of what was taken out. Nothing of it is kept: who leaves the page gives the file again.

**An address** is read by Studio's service, with `https` and without a sign-in, up to 10 MB in 20 seconds and through up to four other addresses. It never reaches an address inside a network. An address that holds a key is refused before it leaves the page, and so is one that leads to a sign-in page, a picture or nothing. For all of these there is the way by file. The page says what was the matter in one sentence.

Beside the page stands what [the assistant](assistant.md#when-a-step-needs-a-system-that-is-not-there) proposed last for a sentence that needs a system, and the way to the [ready connections](ready-connections.md), which need no file.

**Weak texts.** What the file says about its calls is what an agent chooses by. A model proposes better [texts for tools](tool-texts.md) where the file says too little.

## What becomes what

| In the file | In the draft |
| --- | --- |
| `GET`, `HEAD` | a read |
| `POST`, `PUT`, `PATCH`, `DELETE` | an action, also when its name sounds like a search |
| the record that a read gives, alone, in a list, in a page or in an envelope | an object, when something tells one from the others |
| a field that names another object and its key, such as `customerId` of an invoice | a link, as a guess ([below](#links-between-the-objects)) |
| `Idempotency-Key` or a field of that kind | `key_sent_as`. The program fills it in, and it is no input |
| the sign-in: tokens, keys, the route that gives a token | nothing. It belongs to the connection |
| `deprecated: true` | nothing, and the list of what was left out says so |

**Every action** is drafted as `effect: final` with `undo: null`, a yes for every call, and at most one call in a month for the whole area. That holds whatever the file says. When something looks like the way back (`/cancel`, `/unlock`, `DELETE`), it is a guess beside the draft, and a person decides.

A draft is no finished entry. Who approves, who is responsible, from when it holds and often the check afterwards are missing until a person fills them in, and the check of the package says so.

## What to look at

`serviceIn` says about each operation what a person should know before they choose it. It makes the call as the draft does, so the list never says something else than the draft.

| Code | Says |
| --- | --- |
| `only_reads`, `may_change` | It changes nothing, or it is a `GET` whose name says that it does |
| `reads_by_name` | An operation of SOAP whose name says that it reads. The file itself never says it |
| `pages`, `no_limit` | The answer comes in pages, with how many on one, or it is a list of any length |
| `same_key`, `no_key` | The same call twice happens once, or it could happen twice |
| `way_back`, `no_way_back`, `final` | Which operation looks like the way back, that the file has none, or that nothing can take it back |
| `no_highest_amount` | It takes an amount, and the file names no highest one |
| `bank_account`, `rights` | It changes where money goes, or who may do what |

An operation that can be no entry has `cannot` with the reason in its place.

## Calls with files

A call can send a file and get one ([files in calls](http.md#files)). `draft-map` and `nexgile-agents map draft` draft such calls with `--files`, and in code it is `files: true`. The page in Studio does it when the switch `studio.gaps.fil` is on for the organisation. Without it such a call is left out with its reason, and every other draft is the same to the byte.

| In the file | In the draft |
| --- | --- |
| a form, `multipart/form-data`, with parts that are files (`format: binary`, or a `contentMediaType` without an encoding) | `as: multipart`, and each such part is an input with `format: file` |
| the types of a part in `encoding`, such as `contentType: image/png, image/jpeg` | the `types` of that input |
| a body that is one file: `application/octet-stream`, a picture, sound, a film, PDF, ZIP and other files | `as: file`, with the one input `file` and its `types` |
| `format: byte` or `contentEncoding: base64` in JSON, when its type, its name or its description says that it is a file | an input with `format: file`, and `${input.document.base64}` in the body. It is a guess, `base64_file` |
| the same without such a sign | a text, as the service writes it, and `base64_text` says so |
| an answer that is a file | `answer: { kind: file }` with its `types`, and `max_bytes: 25000000`, which a person can change |
| Swagger 2.0: `type: file` in a form or as an answer | the same |
| Postman: a file in a form, or as the whole body | the same. The path of the file on somebody's machine is in no draft |
| cURL: `-F file=@letter.pdf;type=application/pdf`, `--data-binary @letter.pdf`, `-T letter.pdf` | the same. With `Content-Type: application/json`, a file as the body stays JSON that nobody knows |

- **Other fields of the form** are inputs too, with their types. What nobody gives is not sent. A part that is a group or a list goes as JSON, and `json_parts` asks whether the service reads it so.
- **Several files** in a form, a list with `format: binary`, are one input that takes a list of files, and each one is a part. In JSON a call names each file by itself, so files inside of a list are left out of the draft. `file_in_list` says it, and also when the service cannot do without them.
- **A file inside of a JSON answer** as Base64 becomes a file of the run as well, so its content is in no answer for a model and in no record.
- **What may come in:** when the description names no type, every type of file is taken that is no program, and `any_file` asks which ones it should be.
- A service that takes its files in several steps, or in parts of a few megabytes, needs a person: each step is an action of its own.

## From a WSDL file

A WSDL file describes a SOAP service: its operations, the elements that each one takes and gives, and the address. How such a call looks in a package stands in [XML and SOAP](xml.md); a Runtime takes it with the switch `connections` of the area.

```sh
bun run apps/agent-runtime/src/main.ts draft-map --openapi delivery.wsdl
bun run apps/agent-runtime/src/main.ts draft-map --openapi delivery.wsdl --operations 'POST *#GetDelivery' --connection yard --out map.json
```

- **The place** of an operation is the address and the element that it takes, `POST /services/delivery#GetDelivery`, because all operations of a service share one address.
- **What reads and what changes** the file does not say. A name that begins with a word such as `get`, `find`, `list` or `read` is drafted as a read, and the point `read_by_name` asks whether that is right. Everything else is an action.
- **What is sent** is drafted as the finished text of `soap.body`, with every element in its namespace and in the order of the file, and `${input.…}` where a value belongs. When one element holds all others, its fields are the inputs. An element that may be missing is left out when nobody gives a value.
- **What comes back** has the shape that the Runtime makes of it: an element that can come several times is a list, an attribute has `_` in front, `xs:decimal` is an amount in a text, `xs:double` is the text that the service wrote.
- **The address** of the file belongs to the connection, and only its path stands in the draft. Many files name a computer inside the network of the service; the settings of the Runtime say where it is called.
- **Who calls** belongs to the connection too. When the policy of the file wants a name and a password in the message, or a certificate, the list says so ([sign-ins](sign-ins.md)). Every other header that the file wants is named by the point `soap_header`.
- **WS-Addressing.** When the file says that the service needs it, the header with the action, a number and the address is drafted. When the service only knows it, nothing is added. In both cases the point `message_number` asks of an action whether the service does the work once when the same number comes again. Then `key_sent_as: { field: MessageID }` lets the program ask again after a lost answer.

**Where the file is.** Most systems give it at the address of the service with `?wsdl` behind it. The types often lie in other files, which nobody fetches here; then the draft says which part is missing. Services made with .NET give everything in one file at `?singleWsdl`; for others, put the types into the file.

**What is left out**, each with its reason: an operation in the encoded form of the first years (`use="encoded"`), one that takes several elements beside each other, an empty message or a file beside the message, and, inside of a message, elements that repeat in turns and a shape inside itself. WSDL 2.0 is refused, because hardly any system gives it. A file with a document type (`<!DOCTYPE`) is refused before anything of it is read.

## From examples of calls

A cURL command, or a request of a Postman collection, shows one call that somebody made. The draft is made of what stands there:

- **Every key goes first**, before anything else looks at the text: the sign-in, cookies, a name and a password in the address, everything whose name says that it is a secret, and everything that looks like one, whatever its name is. The result names the places (`taken`) and never a value. `readCurl(text)` also gives the command as it can be shown and kept, with `••••` in the place of each key.
- A part of the address that looks like the number of one thing becomes an input: `/invoices/inv-1001/refund` is `/invoices/{invoiceId}/refund`. A variable such as `$ID`, `%ID%` or `{{id}}` is one too.
- The type of each input follows from its value, and a harmless value stands in its description ("For example: inv-1001"). A name, an address, a phone number and a long text do not.
- An example cannot say which fields can be left out and what else they can hold. The point `from_example` asks it. Several examples of the same call are one entry, and only what all of them have is needed.
- An answer is known only when the collection holds one. Without it, `answer_unknown` asks.

cURL commands are read as bash, the command prompt of Windows and PowerShell write them, with any kind of line ends, up to 200 in one text. They are never run, and a file that one names (`--data-binary @refund.json`) is not opened: the draft asks what is in it, or takes it as [a file](#calls-with-files). Of a collection, its programs, its variables with keys and the values of its sign-in are not read.

## Links between the objects

The file has no rows, so nothing can confirm that a field holds the number of another thing. In a database the [values are compared](business-map.md). Here only a name that says it clearly counts, and each link is a guess with its reason until a person confirms it.

| The field | Is a link, because |
| --- | --- |
| `customerId`, `customer_no`, `customerSlug` | it names the thing and its key, or its `id` when the key is another one |
| `customerId`, while a client is found with `GET /clients/{customerId}` | a read finds one by a parameter of this name |
| `customer`, described as "The ID of the customer." | it names the thing, and the description says that the key stands there |
| `billingCustomerId`, `from_location_id`, `closingEmployeeId` | the word in front says what it is there for. It stands in the title of the link |
| `parentId`, `parent_category_id` | it points to another one of the same things |

It is no link when the two have different types, when the field is a list of choices, a day, an amount or an address, and when the word in front can make another thing of it: a `giftCardId` is not the key of a card, and an `externalCustomerId` was given by somebody else. When two things fit equally well, the object with the field gets a question, and there is no link. With two versions in one file, a thing of `/v1/` belongs to the things of `/v1/`.

On three large public files this gives 82 links: 64 in the one of a payment service, whose fields end in `_id`, and 18 in the files of GitHub and Jira, whose fields hold whole objects in place of numbers. Each was held against what the file says about the field, and none was wrong. `public.test.ts` names them all.

## What is open

| Code | Asks or says |
| --- | --- |
| `owner`, `valid` | Once for the service: who is responsible, and from which day |
| `effect`, `way_back` | Can it be taken back, and does that take back everything? |
| `who_approves`, `limit`, `same_order` | Who says yes, how much and how often, and when two calls are the same order |
| `check`, `later` | How one sees afterwards that it happened, and after what time |
| `repeat` | Does the service notice when the same call comes twice? |
| `read_by_name`, `message_number`, `soap_header` | Of SOAP: does it only read, does a number of the message stop a repeat, and what has to stand in the header? |
| `no_address` | The WSDL file does not say at which address the service is |
| `from_example` | The inputs come from an example: which can be left out, and what else can stand there? |
| `failed_answer` | An answer with a good code and `ok: false` or `error` |
| `two_ways` | Two routes that do the same, such as `POST /refunds` and `POST /invoices/{id}/refund` |
| `any_file`, `answer_is_file` | Which kinds of files may it be, and how large may the one be that comes back? |
| `base64_file`, `base64_text` | Is a text in Base64 a file? |
| `part_name`, `json_parts` | How is the part with the file called, and does the service read a group as JSON? |
| `bank_account`, `rights` | It changes where money goes, or who may do what |
| `get_that_changes`, `only_a_search` | A `GET` called "cancel", and a `POST` called "search" |
| `smallest_unit`, `currency` | Whole numbers that may count cents, and which currency an amount has |
| `object`, `object_key`, `personal` | What it changes, what tells one record from the others, and what is about a person |
| `guessed_link`, `two_targets` | Do these two belong together, and which of several things does a field name? |
| `orders` | A text of the file speaks to a model. It is left out of the draft, and nothing that it says is done |

Everything else says what was left out: a field without a description, a file as content (without `--files`), a file inside of a list, a group in the address, a header without a fixed value, numbers with 19 digits in what is sent, a shape inside itself.

In an answer, a whole number with 19 digits is a text with every digit. So is a number whose own example, default or step (`multipleOf`) has more than six digits behind the point, such as `48.1371079`.

A draft takes every answer that the file allows, except where it can have only one of several kinds, and then a point says so. What the format cannot say about a field that is sent stands in its description, for the person or the model that fills it in:

| In the file | In the draft |
| --- | --- |
| choices with an empty one, `["open", "paid", ""]`, also as Django writes it, with `BlankEnum` and `NullEnum` | in what is sent, the choices without the empty one. In an answer, any text, with the choices in the description and a point that says so |
| choices of a number, `[0.07, 0.19]` | the same choices as decimal texts, sent as numbers |
| `integer` or `number`, as FastAPI writes `int \| float` | a number |
| more than, less than: `exclusiveMinimum` of an amount | the limit, and "It has to be more than 0." |
| a `pattern` of a text that is sent | "It has to fit the pattern …", up to 120 characters |
| only `true`, such as the consent of a form | "Only true is possible." |
| two limits for the same field in `allOf` | the narrower one |
| several alternatives of one kind, each with its own limits | one field that takes them all. The limits are gone, and the service still checks them |
| several kinds, such as a text or a record | the simplest one, and a point that names it |

## Limits

- **JSON and files only, except with a WSDL file.** An operation of an OpenAPI file that takes a form in the address style (`application/x-www-form-urlencoded`), or a read that answers with something else, is left out with the reason. Stripe's file, for example, takes forms in every `POST`. Files, and forms with parts, need [`--files`](#calls-with-files).
- **One file.** A `$ref` to another file or to an address is not followed, nor is an `import` of a WSDL file; the draft says what is missing. Most tools for OpenAPI can put all parts into one file ("bundle").
- A Postman collection of version 1 is refused: export it again as 2.1. So is a description of version 1.x.
- A path with `?` or `#` in it, as some OpenAPI files use for variants, cannot be called.
- Up to 40 million characters of JSON, or 8 million of YAML, which takes far longer to read. A WSDL file has at most 300,000 elements, and as many fields in all operations together. cURL commands: 1 million.
- **An object inside another one gives no link.** An invoice with `customer: { id, name }` holds the number one level below, and a link names only fields of the object itself. The same goes for a list of numbers, `customerIds`.
- Names are read in English. In another language, the paths still tell what belongs together, but fewer guesses are made and more is asked.
