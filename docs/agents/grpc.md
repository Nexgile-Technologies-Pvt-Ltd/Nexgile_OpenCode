# The gRPC interface

Some companies let their programs talk to each other over gRPC alone: with files that say what each call takes and gives, and with a certificate on both sides. The Runtime has such an interface beside its [REST interface](programs.md). It starts runs, waits for them, follows and stops them, takes and gives files, answers questions, decides approvals, talks with agents, and searches knowledge bases.

Both interfaces do the same. A call over gRPC goes the way of the route behind it: the same rights, limits, rules, content checks and counts, and the same [record](record.md). A test compares them field by field. What administrators and the Console need is in REST alone.

It is off until the [settings](#turn-it-on) of the Runtime have the part `grpc`. Without it no port is open.

## Turn it on

For whoever runs the Runtime, in its [settings](runtime.md):

```yaml
grpc:
  listen: 0.0.0.0:4443
  tls: { certificate: /run/secrets/grpc/tls.crt, key: /run/secrets/grpc/tls.key }
  authorities: /run/secrets/grpc/programs-ca.crt
  programs:
    - { area: finance, key: ERP, certificate: "spiffe://bank.example/erp" }
    - { area: finance, key: Letters, client: letters }
  reflection: false
  health: 0.0.0.0:4444
```

| Setting | What it says |
| --- | --- |
| `listen` | The address and the port of this interface. `127.0.0.1:4443` when it is missing. It is not the port of `listen` of the Runtime |
| `tls` | The files of a certificate and its key, both in the form PEM. `in_front`: a mesh or a proxy in front of this port does the encryption, and nobody else reaches the port. There is no way to leave it out: a port without encryption has to be said |
| `authorities` | A file with the authorities that sign the certificates of your programs. With it, every program has to show a certificate, also one that sends an access key. A wrong one ends the line before any call is read. Without it, nobody shows one |
| `programs` | Which certificate or which program of the sign-in service is which [access key](programs.md) of which area: see [who calls](#who-calls) |
| `reflection` | `true`: tools can ask what calls there are. They need an access key for it. `false` when it is missing |
| `health` | An address with a port of its own, without encryption, that says only whether the Runtime is ready: for the [probes of Kubernetes](#health). Not open when it is missing |

A mistake in this part is named with its setting, and the program does not start.

**A new certificate needs no restart.** The Runtime looks at the files every minute. When a certificate and its key are there and fit, new lines use them, and open ones go on. When a file is wrong, the old certificate stays in use and the log says `grpc_certificate_wrong` with the reason.

**What stands between.** gRPC needs HTTP/2 from end to end. A proxy that only passes the line on (`CONNECT`, or TCP) is no hindrance. One that speaks HTTP/1.1 alone cannot carry it: the client hears at once that this does not work. An ingress has to be told that the service behind it speaks HTTP/2 or gRPC.

## Who calls

Each caller is an access key of the area or a person who works there, and has the rights of that and nothing more. There are three ways:

| Way | How | Who it is then |
| --- | --- | --- |
| An access key | The metadata `authorization: Bearer <access key>` | This access key |
| A certificate | The line shows it. One of its names (the common name, a DNS name or a URI such as a SPIFFE ID) stands under `programs` with `certificate` | The access key that stands beside it |
| A token of the sign-in service | The metadata `authorization: Bearer <token>`. Its `azp` or `client_id` stands under `programs` with `client`, and the settings have [`signIn.programs`](asked-by-others.md) | The access key that stands beside it. When the token is for a person, it is this person with their own roles |

- **Make the access key first**, on the page **People and keys** of the area, with the role that the program needs. Nobody has to send it: the settings name it. When it ends or an administrator takes it back, the program has no access any more, also with a certificate that still holds.
- **People decide.** An access key cannot answer a question or decide an approval. A program does it in the name of a person, with a token of this person. The record names the person, and the program that they used.
- **A call that stays open ends when its token ends.** Come again with a new one, and go on where you were.
- When a call has an access key or a token and the line has a certificate, the access key or the token counts.

## What the Console shows

The page **For programs** has the card **gRPC**. While the interface is off, it says so, and who turns it on. Where the settings turn it on, administrators, operators and auditors see the port, until when its certificate holds, the services with an example in four languages, and which certificates and programs of the sign-in service are joined to an access key of this area. A name whose key has ended, or was never made, is marked: this program has no access. So is a certificate that ends in less than 30 days. The page changes nothing. `GET /api/v1/areas/<area>/grpc` has the same for programs.

## Make a client

The Console has the file of your version: on the page **For programs**, open **gRPC** and press **Save the file**. The same is at `/api/v1/runtime.proto` of your Runtime, and in [`sdks/proto`](../../sdks/proto). We publish no ready clients: each language makes its own out of the file `nexgile/runtime/v1/runtime.proto`, with the tools that it has for this. [`sdks/grpc`](../../sdks/grpc) has the same small program in Go, Java, C# and Python, with the commands that make the client.

The calls stand in four services:

| Service | Calls |
| --- | --- |
| `Runs` | `Start`, `Get`, `Wait`, `List`, `Follow`, `FollowArea`, `Stop`, `GiveFile`, `GetFile`, `Files`, `TakeFile` |
| `Decisions` | `List`, `GetQuestion`, `Answer`, `GiveFile`, `GetApproval`, `Decide` |
| `Conversations` | `Talk`, `Get`, `Stop`, `End` |
| `Knowledge` | `List`, `Search`, `SearchGroup` |

Each call names its area. The file says beside each call and each field what it is, and which route of REST does the same.

- **The names** are those of REST in another way of writing: `caseKey` there is `case_key` here.
- **What is not there is not set.** A list that is empty and one that is missing are the same here, and so is a text that REST gives as `null` and one that is not set.
- **"One of"** in the file means that a field has one of these words. A newer Runtime can say a new one: treat it as "something else".
- **A field that this Runtime does not know is refused**, with its number, and nothing is done. So a newer client never believes that an older Runtime has done what it asked. In what the Runtime answers, a client leaves out what it does not know.

## Start a run and wait for it

```sh
grpcurl -cacert ca.crt -import-path sdks/proto -proto nexgile/runtime/v1/runtime.proto \
  -H "authorization: Bearer $KEY" \
  -d '{"area": "finance", "workflow": "take-back", "input": {"order": "4711"}, "key": "order-4711"}' \
  agents.example.com:4443 nexgile.runtime.v1.Runs/Start
```

- **`key` is a guard against doing it twice.** It is your own name for this piece of work. When the answer got lost, send the same again with the same key: it is done once, and `is_new` is false the second time. The same key with other content is refused with `FAILED_PRECONDITION`.
- **`Wait` answers when the run is over**, with how it ended. Give it the deadline that you want to wait. A run that waits for a person can take days: follow it, or ask again.
- **When you leave, the run goes on.** A call that is canceled, a deadline that is over and a line that breaks end your answer and nothing else. Only when the call says `stop_with_call`, a cancel or the end of its deadline stops the run too, and the record says so. A line that breaks stops nothing, also then.

## Follow what happens

`Follow` gives the events of one run, from the first to the last, each once and in order. `FollowArea` gives those of all runs that your key has started, from now on. The names of the events are [the same as in REST](programs.md#the-names).

After a break, go on with the last thing that you have: `after` takes the `number` of the last event in `Follow`, and the `place` of the last message in `FollowArea`. The first message of `FollowArea` has the type `alive` and only a place, so that you have one before anything happens. Keep the number or the place **after** you have done what the event asks for: when the line breaks while you do it, the event comes again.

When the Runtime is updated, each open call ends with `UNAVAILABLE` and "come back". Call again: another program of the Runtime goes on behind your last event.

## Give and take files

`GiveFile` takes a file in pieces of up to 4 MB. The first message says the area, the name, the kind and the size, the others have `data`. The answer has the `id` that you give to the run as an input.

After a break, the file goes on where it was: its id stands in the metadata `nexgile-file` that came at the beginning. Ask `GetFile` how much is `received`, and begin a new `GiveFile` with `file` and `received` in the place of the name. `TakeFile` gives a file in pieces.

A single message to the Runtime has at most 4 MB. A larger one is refused before it is read.

## Answer, decide and talk

These calls need a token of a person ([who calls](#who-calls)). `Decisions.List` says what waits for this person, `GetQuestion` and `GetApproval` show it with everything that belongs to it, and `Answer` and `Decide` do it. The Runtime asks for the same as in the inbox: the role, two people where two are needed, and never the one who started it where the package says so. Show the person what `GetApproval` gives, before they decide.

`Talk` says something to an agent and gives its answer in pieces. When you cancel the call, the agent goes on and its answer stays in the conversation. With `stop_with_call`, the agent stops.

## Errors

Each error has the status that clients of gRPC know, and a sentence for a person. Beside it, in the metadata at the end, stand `nexgile-code` and `nexgile-reason` as in the [errors of REST](runtime.md), `nexgile-request` with the number under which the log has the call, and `retry-after` with the seconds to wait. The same stands in `grpc-status-details-bin` as messages of `google.rpc`: `ErrorInfo`, `BadRequest` with the fields, `RetryInfo` and `RequestInfo`.

| REST | gRPC | What to do |
| --- | --- | --- |
| 400, 413, 415, 422 | `INVALID_ARGUMENT` | The call is wrong. The fields are named |
| 401 | `UNAUTHENTICATED` | The key or the token does not hold |
| 403 | `PERMISSION_DENIED` | The caller has no right to this |
| 404 | `NOT_FOUND` | It is not there, or the caller may not know that it is |
| 409 | `FAILED_PRECONDITION` | Look again how it stands. Somebody else was faster, or the key was used for something else |
| 410 | `OUT_OF_RANGE` | The events behind this place are not kept any more |
| 429 | `RESOURCE_EXHAUSTED` | A limit is reached. Wait as long as `retry-after` says |
| 500 | `INTERNAL` | A mistake of ours. The log has it under `nexgile-request` |
| 503 | `UNAVAILABLE` | Try again in a moment, with the same `key` |

A client that is told to try again by itself after `UNAVAILABLE` does nothing twice when each start, message and file has a `key`.

## Health

The interface answers `grpc.health.v1.Health` on its own port, and on the port under `health` without encryption. It is `SERVING` when the database, the object store and the engine answer and the program is not stopping, as `/health/ready` says it. The probe of Kubernetes for the port under `health`:

```yaml
readinessProbe:
  grpc: { port: 4444 }
```

## In Kubernetes, and to try it out

The [chart](install.md) reads the part `grpc` of the settings. When it is there, each pod opens this port, and a Service of its own leads to it: `<release>-grpc`, port 4443. In your values, `grpc.service` says of what kind it is, and `grpc.from` which programs may call it. The files of the certificate come from a Secret under `secrets.files`, such as one that cert-manager renews.

A client of gRPC keeps one line open, so all its calls go to one pod. To spread them, set `grpc.service.headless: true`, and let the client ask the name service with `dns:///agents-grpc.nexgile-agents.svc:4443` and the policy `round_robin`. The certificate has to have this name.

On one machine, with a copy of this repository, the trial has the interface without encryption at `127.0.0.1:4443`:

```sh
docker compose -f infra/agent-runtime/compose.yaml -f infra/agent-runtime/compose.grpc.yaml up
```

## When the interface changes

Within `nexgile.runtime.v1`, a field keeps its number, its name and its type, and a call keeps what it takes and gives. New ones can come. `sdks/proto/numbers.json` keeps the numbers, `bun run openapi` in `apps/agent-runtime` writes the files after a change of a route and refuses one that would break a program, and CI compares each push with every state before.
