# Systems with an HTTP service

Most systems of a company have an HTTP service. This page says how an administrator connects one, what a read or an action in a package writes for it, and what is known after a call. It speaks of JSON. Systems with XML and SOAP, and answers that are a table or a text, have [their own page](xml.md). The code is in `packages/agent-runtime/src/connectors/http`.

- The package names the method and the path. The address stands in the settings of the area, so no package and no model can name another host.
- A value of the input can become a part of the path, a value behind "?" or a value of what is sent, and nothing else. It is never a header.
- A write leaves once. Whether it may be sent again is the ledger's decision.

## Connect a system

A connection stands in the settings of an area ([runtime.md](runtime.md#settings)), under the name that packages use in their `connections.yaml`. Administrators can also [connect a service on a page](sign-ins.md#connect-a-service-on-a-page), with the parts `connections` and `settings`:

```yaml
areas:
  finance:
    features: [connections]                     # for number_header, and nothing else here
    connections:
      ledger:
        kind: http
        settings:
          url: https://ledger.example.com/api   # what stands in front of each path; also with a port, a path or IPv6
          sign_in:                              # one of the ways below
            oauth:
              token_url: https://login.example.com/oauth2/token
              client_id: nexgile-agents
              scope: ledger.write               # when the service wants one; audience is there too
          at_once: 10                           # calls at the same time; without it, 10
          per_second: 20                        # calls that begin within a second; without it, no limit
          per_day: 20000                        # calls in a day, which the whole company shares; connections.md#the-calls-of-a-day
          test_path: /customers?limit=1         # what the test of the connection reads; without it, the test cannot say that the account may read
          openapi: /openapi.json                # where the service describes itself; without it, nobody looks whether it has changed
          number_header: X-Correlation-ID       # the system hears our number in it; without it, nothing of ours goes along
        secret: { env: LEDGER_CLIENT_SECRET }   # or a file or a key service: secrets.md
```

| `sign_in` | What the secret of the connection is | What is sent |
| --- | --- | --- |
| `none` | There is none | Nothing |
| `bearer` | A token that does not end | `Authorization: Bearer …` |
| `{ header: X-Api-Key }` | The key | This header |
| `{ basic: { user: clerk } }` | The password | `Authorization: Basic …` |
| `key_as_user` | A key that stands in the place of the name; the password says nothing | `Authorization: Basic …` |
| `{ oauth: { … } }` | The secret of the client | An access token that the Runtime asks for (OAuth 2.0, client credentials) |
| `{ person: { … } }` | The secret of the client | The access token of the person for whom the agent works ([person-access.md](person-access.md)) |
| `{ signed_token: { … } }`, `{ aws: { … } }`, `{ signed_body: { … } }`, `{ soap_header: { … } }` | A key, an access key or a password | What the Runtime signs with it for this one request ([more ways to sign in](sign-ins.md)) |

Beside each of them, `client_certificate: true` shows [a certificate on the line](sign-ins.md#a-certificate-on-the-line), and `ca` names the authority of the system's own certificate.

- The secret is no part of the settings. It is read again for each call, so a changed one works at once.
- An access token is renewed one minute before its end, and once when the system does not accept it any more (401). Calls at the same moment ask for one token together.
- By default the client and its secret stand in a header when a token is asked for. For a service that wants them in the form, write `client_in: body`. In place of the secret, the client can also prove itself [with a key or a certificate](sign-ins.md#oauth-with-a-key-or-a-certificate).
- An address with `http:` is only taken for the machine itself. For another one write `tls: off`; then everybody on the way can read along.
- The proxy of the company and its own certificates stand in the settings of the network and hold for this connector too.
- `openapi` is a path behind `url`, asked with the sign-in of the connection, or a full address. A full address never gets the secret of the connection. With `sign_in: { person: … }` only a full address is possible, because the Runtime cannot sign in by itself. The description is JSON or YAML, OpenAPI 3.x or Swagger 2.0, and has at most 50 MB.
- `test_path` is a path behind `url` that only the account of the connection can read, and that changes nothing: [the test](connections.md#the-test) asks for it with GET, once without the sign-in and once with it. When both get the same answer, the path says nothing about the secret, and the test tells you. Without `test_path` it takes `openapi`, when that is a path, and else the address itself.
- The limits hold for each process of the Runtime. With two of them, a system gets up to twice as much.
- A call above a limit waits in line, for at most half of its time: 15 seconds for a read, 30 for a write. After that it is not sent, and the message says `was not called: 10 calls to it were open`. So a slow system is asked only for what somebody still waits for. If you see that message, the system is too slow or `at_once` is too low.
- Whoever comes first goes first. Work that needs several calls, such as a refund that first reads what is left, keeps its place: when its first call has had its turn, the next 19 go before the work that nobody has begun yet. So a crowd gets done one after the other, and not begun all at once and finished never.
- Calls in the name of a person use this person's own access and never the account of the connection. A connection has one or the other: without `person` in `sign_in`, such a call does not leave.

### Our number in their log

Somebody who looks after the other system sees a call in their log and wants to know where it came from. With `number_header: X-Correlation-ID`, or **Header for our number** on the page of the connection, each call says so in this header: an action the number of its attempt, which the Console calls its receipt, and a read the number of its run. Whoever types this number into [the search of the runs](console.md#from-a-number-in-another-system) has the run. The number is made by chance and the time. It says nothing about the case, the person or the company.

- It is off until an administrator wants it, and the record of the area says who did. In an area it needs the part `connections`, and for a connection of the kind `mcp` the part `mcp`.
- An action that is sent again after a fault has the same number each time, and after a retry by a person a new one.
- A header that says something else already is refused: one that holds the secret of the connection, one such as `Authorization` or `Content-Type`, and one with a form of its own such as `traceparent`. When a package sends something in a header of this name by itself, that stays.
- The sign-in service hears nothing of it, and neither does the address of the description.
- The same setting is there for [other agents](other-agents.md) (`a2a`), [MCP servers](mcp.md) and [ready connections](ready-connections.md#set-one-up). Not for ServiceNow, which has [a field for it](servicenow.md), and not for Git, SharePoint, Microsoft 365, databases, file places and action workers.

## What a package writes

```yaml
call:                                  # a read: GET /customers/c-1001/invoices?status=open
  method: GET
  path: /customers/{customerId}/invoices
```

```yaml
call:                                  # an action
  method: POST
  path: /refunds
  body: { invoiceId: "${input.invoiceId}", amount: "${input.amount}", currency: EUR }
key_sent_as: { header: Idempotency-Key }
```

- **Path.** A value in braces is written so that it stays one part of the path. An empty value is refused, because `/customers/` would list everybody. So is one with `..` as a part.
- **Without `query` and `body`** (and without `xml` and `soap`) a read puts each input that is not in the path behind "?", and an action sends them as a JSON object. A list behind "?" is the same name several times.
- **With `query` or `body`** only what stands there is sent. A field that is only one reference keeps the kind of its value, and is left out when there is no value. The check of a package warns when a field of the input is not among it ([INPUT_NOT_SENT](checks.md#input_not_sent)).
- **Behind "?" and in a form** stands one value, `true` or `false`, or a list of single values. An object and a list of objects have no place there.
- **Files** go out and come back with `as` and `answer: { kind: file }` ([Files](#files)).
- **XML, SOAP, tables and texts** have the fields `xml`, `soap` and `answer` ([Systems with XML, SOAP, tables and texts](xml.md)).
- **Headers** have fixed values. `Content-Type: application/x-www-form-urlencoded` sends the body as a form, and a type such as `text/plain` sends a text as it is.
- **`is_error`** finds an error behind a good status: `${output.ok} == false`. It is decided with the answer alone, before the answer is compared with `output`. When it cannot be decided, the answer is not used. So ask with `is_missing(...)` for a field that a good answer does not have.
- **The check of a package** says before the first run when a call can never be made: the path names a field that the input does not have, an object stands behind "?" or in a form, or a type that is a text gets fields. It warns when a part of the path may be missing.
- **A read reaches the system itself.** It has the header `Cache-Control: no-cache, no-store`, so that no proxy with a cache answers in its place. A package that names this header under `headers` sends its own value instead.
- **The version** of a record is the `ETag` of a read. The gateway sends it back as `If-Match` with a change that goes to the same address ([the last moment](observations.md#the-last-moment)).

## Files

A call can send a file of the case, and take one from the answer. The bytes that arrive are the bytes that were sent: the Runtime works out the SHA-256 on the way, and it stands [in the record](files.md#files-that-go-to-a-system-and-that-come-from-one). In the package, a file is a field with `format: file`. The area needs [the part `files`](files.md).

**Send a file in a form**, as a page in a browser does it (`multipart/form-data`):

```yaml
call:
  method: POST
  path: /files
  as: multipart
  body:
    folder: "${input.folder}"
    file: { file: "${input.contract}", name: "Contract ${input.id}.pdf", type: application/pdf }
    about: { json: { contract: "${input.id}" } }
```

- Each field of `body` is a part. `{ file: … }` is a file, or a part for each file of a list. `name` and `type` are for a system that wants others than the file has.
- `{ json: … }` is a part with JSON. Any other field is a value, or a list of values, which is the same name several times.
- A part whose value is not there is left out.

**Send the bytes and nothing else:**

```yaml
call: { method: PUT, path: "/folders/{folder}/{note.name}", as: file, body: "${input.note}" }
```

**Send it inside of JSON, a form or XML**, as Base64:

```yaml
call:
  method: POST
  path: /letters
  body: { title: "${input.letter.name}", content: "${input.letter.base64}" }
```

Of a file, a call can say `name`, `type` (its media type), `size` (in bytes), `sha256` (in small hexadecimal digits), `base64`, and `link`: an address where the system fetches the file by itself, [when the area allows it](files.md#links-to-a-file). All but the last two can stand in the path too: `{letter.name}`. Without one of them, `"${input.letter}"` is [the number of the file](files.md), as before: enough for a system that only keeps it.

**Take a file from the answer:**

```yaml
call:
  method: GET
  path: "/files/{id}/content"
  answer: { kind: file, name: "Contract ${input.id}.pdf" }
output:
  type: object
  properties:
    file: { type: string, format: file, types: [application/pdf], max_bytes: 25000000 }
    name: { type: string }
    sha256: { type: string }
  required: [file]
```

- The output is the file (`type: string, format: file`), or an object with it in the field `file` and what is known of it: `name`, `type`, `size`, `sha256`.
- What the system calls the file counts first (`Content-Disposition`), then `name` of `answer`, then the end of the address.
- **A file inside of JSON or XML** needs no `answer: { kind: file }`: where the output says `format: file`, the Base64 of the answer becomes a file. Its name and its kind come from the fields beside it, such as `fileName` and `mimeType`. An answer of SOAP in several parts (MTOM) works in the same way.
- `types` and `max_bytes` of the field hold for a file that comes, as for one that a person gives. Without `max_bytes` it is 25 MB, and it is never more than [as much as the area takes](files.md#how-large-files-can-be): 50 MB until somebody changes it. Another kind, or a file with a virus, is not taken: the read ends with `file_not_kept`, or its field stays empty when it may.

**Limits.** A file goes out part by part, also as Base64, and comes in part by part, so a large one does not fill the memory of the Runtime. Inside of JSON or XML an answer lies there as a whole and has at most 10 MB, so a file in it has about 7 MB. A system that says with 413 that a file is too large, also in the middle of it, is heard, and the message of the step says so.

**When an answer is lost**, nothing goes twice: with `key_sent_as` the system knows the request again. When it knows no keys, `check` looks for the file. A search for its digest finds the right one even when another file has the same name: `query: { folder: "${input.folder}", sha256: "${input.file.sha256}" }`.

**A name that exists there already, or that the system does not take,** is its answer, such as 409 or 422, and the step ends with it. Where the system can keep both or make a new version, its own field says which: `query: { when_there: version }`.

The example package [`signed-contract`](../../packages/agent-spec/fixtures/v1/signed-contract) does all of this: it fetches a contract, lets its signature be checked, and files it with a note.

## What is known after a call

| What happened | A read | A write |
| --- | --- | --- |
| 200 to 299 with an answer that fits | done | done |
| 200 to 299 without any answer | refused, unless nothing was needed | done |
| 202: the system does it later | done | done, and the check of the action finds out more |
| A good status whose answer is no JSON (or no XML, where the package names it), has more than 200 lists and objects in each other, or does not fit | refused | not known |
| `is_error` is true | refused | refused |
| An error of SOAP, with any status that is good, 400 or 500 | [by its code](xml.md#send-soap) | by its code |
| 423: somebody has this record or file open there | refused with the code `in_use`, and [the case waits until they are done](gateway.md#when-somebody-has-it-open) | the same |
| 429: it takes no more calls for now | refused, and the gateway takes it for [a call that did not arrive](gateway.md#when-a-system-takes-no-more-calls) | the same |
| Every other one from 400 to 499, but 407, 408 and 425 | refused | refused |
| No address for the name, nobody listens, a certificate that is not trusted or [has ended](sign-ins.md#a-certificate-on-the-line), a proxy that lets nothing through | not sent | not sent |
| The time was over before the call left | not sent | not sent |
| The time was over, the connection broke, the answer was cut, 408, 425, 500 to 599 | not known. After 502, 503 and 504 with the code `system_away`: [a step or an agent asks again](gateway.md#when-a-system-is-away) | not known |
| 307 and 308 | refused; the same host is asked again | refused |
| 301, 302 and 303 | refused; the same host is asked again | not known |

- A read is tried up to three times when the failure may pass: a broken connection, 408, 423, 425, 429 and most failures from 500 on. It waits 150 and then 600 milliseconds, or as long as `Retry-After` says. For more than 5 seconds nobody waits.
- A write is sent once. Only after 423 and 429 it goes again, in the same way, when the system takes our key (`key_sent_as`). For a write without an answer, [the gateway decides](gateway.md#the-same-work-is-done-once).
- `Retry-After` holds for the whole connection, but not after 423, which is about one record. Until then other calls wait, and when that is too long they do not leave.
- When a system says 429 and no time, everybody who asks the same part of it with the same account pauses: 250 milliseconds, then twice as long with each 429 after it, and at most 5 seconds.
- After a 429, with a time or without, one piece of work goes on alone until it is over, the first that has begun, with all the calls that it needs. Then two go on, then three, up to `at_once`. A crowd that shares the few calls of a minute would begin everything and finish nothing. Whoever does not get a turn in time was not sent, and the message says that `other work was first`. The addresses of a [ready connection](ready-connections.md) are such parts: when one person has read too many tables at Google, neither the mails nor another person waits.
- A redirect of a read is followed on the same host and at most five times. Nothing is ever sent to another host.
- An answer has at most 10 MB. When many large ones come at the same moment, a read of 1 MB or more [may be asked twice](engine.md#runs-that-hold-much). An answer is read in the character set that the system names, else as UTF-8. When signs could not be read, a note says so.
- A number with more digits than JavaScript can hold becomes a text and keeps them all. A field with `type: string` and no `format` takes every number of an answer as its text, such as `"48.1371079"`.
- An amount (`format: decimal`, `sent_as: number`) has at most six digits behind the point. `59.699999999999996` has more than the 15 digits that JSON holds exactly, so it comes from calculating with floating point: it is rounded to `"59.7"`, and a note of the answer says so. An exact number such as `48.1371079` is never rounded. It does not fit, and the message says to leave the format out.
- What a system says about its refusal stands in the message, up to 300 signs, also behind a good status (`is_error`). The gateway looks at it like at everything that comes from outside, and secrets are taken out of it.
- When the refusal is a web page, the message says that a proxy or a firewall on the way may have sent it. A proxy that opens TLS refuses an address that it does not know with such a page, and it looks like a missing right in the system.

## Try a connection and a read

`try-read` reads the way an agent reads. It needs no settings of the Runtime and no database, and it changes nothing.

```yaml
# ledger.yaml
kind: http
settings:
  url: http://127.0.0.1:4151/ledgerly
  sign_in: { header: X-Api-Key }
secret: { env: LEDGER_KEY }                # or { file: /run/secrets/ledger }
```

```sh
bun run agents:dev --detach                # with Ledgerly, a made-up finance system; http://127.0.0.1:4151/_dev lists its keys
bun run apps/agent-runtime/src/main.ts try-read --connection ledger.yaml
bun run apps/agent-runtime/src/main.ts try-read --connection ledger.yaml \
  --read packages/agent-runtime/examples/refund/ontology/reads/get-invoice.yaml --input '{"invoiceId":"inv-1001"}'
```

The first one [tests the connection](connections.md#the-test), with a line for each question:

```text
yes The server answers in 3 ms.
yes The certificate is right.
yes The server takes the account.
yes It can read "/customers?limit=1".
-   What an agent may change is said by its release: the actions it has, their limits, and who agrees. A test changes nothing.
```

The second one prints the answer as JSON, with only the fields that the read names. It ends with 1 when the system refuses or does not answer, and with 2 when a file or an argument is wrong. The proxy is the one of the environment (`HTTPS_PROXY`).

[The local stack](local-stack.md) says how to order faults such as a lost answer. To draft reads and actions from the OpenAPI file of a system, see [Drafts from OpenAPI](drafts-from-openapi.md).
