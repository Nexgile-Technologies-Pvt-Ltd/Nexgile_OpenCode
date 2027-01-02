# How a run begins

A person, a program, an event of another system, something that happens in a [ready connection](ready-connections.md) or the clock starts a workflow. An [agent of another platform](asked-by-others.md) comes through the start for programs, or through the one for people when it proves in whose name it asks. The file of the workflow names its starts under [`triggers`](package-format.md#starting-a-workflow), and what is not there does not start it. All of them go through the same checks. The code is `packages/agent-runtime/src/triggers`.

## What happens at every start

1. **The release.** The run takes the [active release](releases.md) of the package and stays with it to its end. Without an active release nothing starts.
2. **The input.** It has to fit `input` of the workflow. If it does not, the answer names each field, and nothing starts.
3. **The key of the case.** `case.key` gives it, such as the number of an invoice, or `case_key` of the start. When the workflow had a start with the same key within `case.keep` (30 days without it), nothing starts, and the answer is the run that is there. It does not matter who started that run and how it ended, or [how the key is written](#one-key-however-it-is-written).
4. **The content.** The [content checks](content-checks.md) put signs in place of what the area hides.
5. **The rows.** The case with its key and the run in the state `queued` are written in one transaction. Only then the caller gets the id of the run, and after that the work begins.

So a run whose id somebody got is never lost: when the program stops at that moment, another one, or the next start, goes on with it. And 100 equal starts at the same moment make one run, also when several programs share the database.

An empty key is refused, because all cases would become one. So is a key that holds something the area hides, such as the number of a card, because lists show the key to people who may not see the values of a case. A key can have any length: from 500 characters on, the list shows its beginning and a digest.

### One key, however it is written

A letter, a scan or another system writes the same number with a space more, and that must not make a second case: the key of an action often names the case, so the same refund would be booked a second time. So the key is compared, kept and shown in one spelling:

| In the key | It counts as |
| --- | --- |
| Spaces, tabs and line breaks at both ends | nothing |
| Several of them in a row, or a non-breaking space | one space |
| Signs that nobody sees, such as a zero-width space or a soft hyphen | nothing |
| Letters and digits of full width, and other forms that Unicode has for compatibility | the usual letter or digit |

A key of nothing else is an empty one, and is refused. Capital letters, dashes and letters that only look alike stay different, because to some systems they are. When yours does not care for capital letters, write `case: { key: "lower(${input.order})" }`. The input of the run stays as it was sent. The keys of [actions](gateway.md#the-same-work-is-done-once) are compared in the same way, and so is the key of an event that a [run waits for](#for-a-run-that-waits).

## A person

A start of the kind `manual` has the button **Start** on the page **Starts** of the Console ([console.md](console.md#starts)), for operators and builders of the area. It leads to a form of the `input` of the workflow, and from there to the run. A `title` and a `description` in the file are what people read there: of the workflow, of the start, and of each field.

```yaml
triggers:
  - { id: desk, kind: manual, title: Taken back at the desk }
input:
  type: object
  properties:
    order: { type: string, title: Number of the order, maxLength: 40 }
  required: [order]
```

`GET /api/v1/areas/<area>/starts/<package>.<workflow>.<start>/form` gives what the form is made of: the titles, the description and the `input` as the active release has it, and in `needsPerson` why the run has to be in the name of a person (null: it need not), and in `stopped` whether [its work waits at a stop](stops.md#who-hears-of-it-before). It also answers for a start of another kind, so a program can read what a start by an access key wants to know.

### For people who are no operators

An employee who asks for a laptop or hands in an invoice has no business with the runs of everybody. Name their role at the start, and give it to them [in the settings](runtime.md#who-may-do-what), such as through a group of the sign-in service:

```yaml
triggers:
  - { id: desk, kind: manual, title: Order equipment, open_to: [role:employee] }
```

Whoever has only such a role

- finds on the page **Starts**, or under **Forms** on the [pages for employees](work.md), the starts that are open to them. Every other one, and every other workflow, answers as if it were not there.
- always starts in their own name, whether they say `inMyName` or not. What the run may do for them, their roles and their own accounts decide.
- sees the runs in their name, with those that these have started, and in them the values that [are theirs](database.md#who-reads-what-was-read). The list, the search and the address of a run show no other one.
- hears `case_taken` when the case had a run before that is not in their name. Nobody tells them which run that is.

For operators and builders nothing changes: they use every start of the kind `manual`. An approver, an auditor or an administrator who has the role too sees all runs of the area as before, and what they start works in their name. An access key belongs to a program and starts what has a start of the kind `api`, whatever stands in `open_to`. When a new release names the role no more, the start ends for its people at once, and the runs that they have started stay theirs to read.

### For each line of a table

Where the area has the part `start_lists`, the page of a start has the button **For each line of a table**. A person gives an Excel file, a CSV or copied cells, says which column fills which field, and sees what would begin and what does not fit. Then a run begins for each line, one after the other, as if they had pressed **Start** for each of them ([start-lists.md](start-lists.md)).

## A person or a program over the API

```sh
curl -X POST "$RUNTIME/api/v1/areas/finance/workflows/refund/runs" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -H "Idempotency-Key: letter-4711" \
  -d '{ "input": { "letterId": "4711", "customerId": "cus-1", "letter": "…" } }'
```

A program in Python, TypeScript, Java or C# does the same with [a small library](program-libraries.md), which also waits for the end and asks again when a line breaks.

It needs the role `operator` or `builder` in the area, or for a person [one that the start names](#for-people-who-are-no-operators). For a person who is signed in, the workflow needs a start of the kind `manual`; for an access key, one of the kind `api`.

| Field | Meaning |
| --- | --- |
| `input` | The input of the workflow. A number with more than 15 digits, such as the id of an order, is best sent as a text. Sent as a number of JSON, it is taken as the text of the same digits, in an event too |
| `package` | Only needed when two packages of the area have a workflow of this name |
| `trigger` | Only needed when the workflow has several starts of this kind |
| `inMyName` | The run acts in the name and with the rights of the person who calls. Without it, the agents act as themselves, and what [needs a person](person-access.md#who-the-person-is) is refused. This person reads [what is theirs](database.md#who-reads-what-was-read) in the run, also without a role for the values. It always holds for somebody who may use the start only because of `open_to`. Not for an access key |
| `connections` | Which one of [several accounts](connection-choices.md) the run works with, by what the package calls the connection: `{ "supplier": "south" }`. Without it, the usual one. It never changes during the run |
| `tryAgain` | When the run fails, [it is tried again as a whole](tries.md): `{ "times": 3, "pause": "30m", "longer": true }`. Needs the part [`schedules`](schedules.md) |
| `trial` | Only in [development](dev.md), for an operator or a builder: a case that has a run begins anew, with new actions, and every kind of start will do. Everywhere else it is refused |

The answer is `{ "runId", "isNew" }`: 201 when the run is new, 200 when the case had it already. When the case had it and this input says something else, such as another amount, it is kept with that run for a person to read, and the answer has `cameAs`: so many things have come for the case ([a second letter about the same case](came-again.md)). Whoever made an access key counts as the one who started what the key starts, so they cannot approve it.

**`Idempotency-Key`** is a name that the caller gives to a request, up to 255 characters. Send the request again with the same name when no answer came: it gives the same run for 30 days, whatever the key of the case is. This also holds after a new release that wants another input or no longer has this start, and after the release was retired or revoked. The same name with another input is refused. Two access keys can use the same names. When the area would hide something in the name, such as an account, only a digest of it is kept ([content checks](content-checks.md#signs)). It works as before.

| `error.reason` | Status | What to do |
| --- | --- | --- |
| `input_wrong` | 400 | Repair the fields of `error.fields` |
| `no_case_key` | 400 | Give the fields of `error.fields` a value: `case.key` is made of them. Without `fields`, the workflow makes the key of something else |
| `case_key_hidden` | 400 | Let the workflow make the key of another field |
| `content_refused` | 400 | The rules of the area do not let this input in. When it is [a text that hurts people](harmful-content.md), `say` holds the words of the area for whoever sent it |
| `header_wrong` | 400 | [A header that goes on to a system](#headers-that-go-on-to-the-systems) has a line break or another sign that no header holds, more than 1,000 characters, or something that the area hides |
| `say_which` | 400 | Name `package` or `trigger` |
| `tries_wrong` | 400 | What `tryAgain` says is not possible here: the area has not the part, or the package does not call it safe |
| `no_such_workflow` | 404 | No active release has it, or it has no start for you |
| `not_open` | 403 | You see the workflow, and its start is for operators, builders and the roles of `open_to` |
| `case_taken` | 409 | The case has a run that is not in your name. An operator can say more |
| `not_started_this_way` | 409 | The workflow has no start of this kind |
| `release_revoked`, `release_unusable` | 409 | An operator has to look at the release |
| `choice_wrong` | 400 | Name in `connections` one of the choices that the message lists: those that you may use |
| `other_choice` | 409 | The case is open and works with another account. Wait until its run has ended, or leave `connections` out |
| `other_input` | 409 | Take a new `Idempotency-Key` |
| `busy` | 503 | Send it again |
| `budget_over` | 429 | A [budget](budgets.md) of the area is used up, or set aside for runs at work. `budget` says which, and `Retry-After` when to send it again. A program with a limit of its own reads [its numbers from the headers](budgets.md#what-a-program-reads). Where new runs wait for it, the answer is 201 with `waitsFor` |
| `files_wait` | 503 | Nobody has looked into [its files](files.md#what-a-start-says-about-its-files) yet. Send it again after the seconds in `Retry-After` |

Each of `error.fields` has its way in the input as `field` (`customer.id`, `letters.0.text`), a sentence as `message`, and a word for programs as `code`: `missing`, `unknown_field`, `wrong_kind`, `not_an_option`, `too_small`, `too_large`, `too_short`, `too_long`, `not_possible` (it is written in a way that its format does not know) or `hidden` (the value was right, the area hides it, and the workflow cannot take the sign that stands there now).

What a program sent wrong, in a request or in an event, is also in the [list of what an operator has to repair](runtime.md#what-an-operator-has-to-repair), as `start.refused` with the names of the fields and never a value. Equal refusals are one entry with a number.

### With a file

A field with `format: file` takes a file that came in before: hand it in, and name its number in the input. A small program can send both [in one request](files.md#a-start-with-its-files-in-one-request), and [an event](files.md#an-event-with-a-file) names the address of the file or brings it along. [Files](files.md) has the requests, what is refused and who looks for viruses.

### To hear when the run is over

With `webhook` in the request, the Runtime calls an address when this run waits for a person or is over: [an address in the start of a run](programs.md#an-address-in-the-start-of-a-run). Or your program [follows the run](programs.md#follow-one-run) with one request that stays open.

### Headers that go on to the systems

An MCP server may want to know for which tenant or in which language it is asked, and the package cannot know that. So the settings of a connection can name up to 20 headers (`pass_on`, [mcp.md](mcp.md#headers-from-the-start-of-a-run)), and what the request that starts a run has under these names goes along with each call to this server, also from the runs that this one starts.

```sh
curl -X POST "$RUNTIME/api/v1/areas/shop/workflows/find-part/runs" \
  -H "Authorization: Bearer $KEY" -H "Content-Type: application/json" -H "X-Acme-Tenant: north" \
  -d '{ "input": { "part": "bolt" } }'
```

- Only the headers that a connection of the area names are read. The run keeps them, its first event in the record says which ones it had and with which values, and they go when the personal data of the case is deleted.
- An event that shows an access key can bring them too. Of an event that is signed nobody reads them, because the signature covers its body and nothing else.
- With an `Idempotency-Key`, they belong to the request: the same name with another tenant is refused with `other_input`. The key of a case knows nothing of them. When two tenants can have an order with the same number, let the workflow take the tenant as a field of its input too, and make the key of both.
- Whoever may start a run says what stands in them. A server that shows more to one tenant than to another has to check that by the sign-in of the connection, and not by such a header alone.

## An event of another system

The workflow says who may send it:

```yaml
triggers:
  - { id: order-returned, kind: event, proof: signature }
```

The other system sends a JSON object to `POST /api/v1/events/<area>.<package>.<workflow>.<start>`, here `/api/v1/events/finance.refunds.refund.order-returned`. What the workflow names in `input` is taken from it. All other fields are left out, and nobody keeps them.

The answer is 202 with `{ "runId", "isNew" }`, and then the run is written down. The same event again gives the same run, for 30 days by its id, also when there is another release by then, and for `case.keep` by the key of its case. Another event about the same case gives that run too, and when it says something else, the answer has [`cameAs`](came-again.md). A sender that gets no answer, or another one than 2xx, sends the event again later.

### With a signature

It has the form of [Standard Webhooks](https://www.standardwebhooks.com), for which there are libraries in many languages:

| Header | Holds |
| --- | --- |
| `webhook-id` | The sender's name for this event, the same when it sends it again: letters, digits and `._:~+/=@-`, at most 255 |
| `webhook-timestamp` | The time of this attempt, in seconds since 1970. More than five minutes away from the clock of the Runtime, the event is refused |
| `webhook-signature` | `v1,` and the HMAC with SHA-256 over `<id>.<timestamp>.<body>` in base64. Several stand with a space between them |

The secret has at least 24 bytes. The settings say where it lies, and never what it is:

```yaml
areas:
  finance:
    events:
      refunds.refund.order-returned:
        secret: { file: /run/secrets/shop-events }
        oldSecret: { file: /run/secrets/shop-events-old }   # only while the sender changes to the new one
```

The place is a file, a variable of the environment or a [key service](secrets.md#where-a-secret-can-lie). The secret is `whsec_` with bytes in base64, or any other text. A new one works without a restart. Make one with `echo "whsec_$(openssl rand -base64 32)"`. By hand, an event is signed like this:

```sh
SECRET=$(cat shop-events); BODY='{"order":"A-17"}'; ID=evt-1; TIME=$(date +%s)
KEY=$(printf %s "${SECRET#whsec_}" | base64 -d | od -An -tx1 | tr -d ' \n')
SIGNATURE=$(printf '%s.%s.%s' "$ID" "$TIME" "$BODY" | openssl dgst -sha256 -mac HMAC -macopt "hexkey:$KEY" -binary | base64)
curl -X POST "$RUNTIME/api/v1/events/finance.refunds.refund.order-returned" -H "Content-Type: application/json" \
  -H "webhook-id: $ID" -H "webhook-timestamp: $TIME" -H "webhook-signature: v1,$SIGNATURE" -d "$BODY"
```

### With an access key

With `proof: access_key`, the sender shows an access key of the area with the role `operator` or `builder` as `Authorization: Bearer nxr_…`. `webhook-id` may stand beside it. Take the signature when you can: whoever sees a signed event cannot make another one.

### What a sender gets when it does not work

| Status | Means |
| --- | --- |
| 400 | The body is no JSON object (`no_json`, `input_wrong`), does not fit the workflow, or has no key for its case |
| 401 | Unknown address, wrong signature, old time, wrong kind of proof. It is one answer for all, so that a stranger learns nothing |
| 404 | The proof is right, and no active release has this start any more (`no_such_workflow`) |
| 409 | An operator has to look at the release |
| 413, 415 | More than 1 MB (8 MB in an area that takes [files](files.md#an-event-with-a-file)), or another `Content-Type` than `application/json` |
| 429 | A [budget](budgets.md) of the area is used up (`budget_over`). Send it again after `Retry-After` |
| 503 | The key service or the database does not answer, or a file of the event is not here yet (`files_wait`). Send it again |

The operators of the area see each of these but the last two in their [list](runtime.md#what-an-operator-has-to-repair), with the reason that the sender does not get: `event.refused` for the proof, at most once a minute, and `start.refused` for the rest.

### As the other system signs

Most systems sign in a way of their own and send messages with other names than those of your workflow. With the part `event_addresses`, an administrator says [on a page](event-addresses.md) how the other system signs, makes and renews the secret, and chooses which value of a message becomes which value of the run, without a new release. Everybody who looks after the area sees what arrived. Without the part, the address takes what is written above.

### For a run that waits

A step of the kind `wait` can wait for an event of a name and a key. A program with an access key, or a person, brings it with `POST /api/v1/areas/<area>/events` and `{ "event": "parcel-came", "key": "A-17", "value": { … } }`. It needs the role `operator` or `builder`. The answer is `{ "heard": 1 }`: so many steps waited for it. With `heard: 0` nobody did, and nobody keeps the event: send it again later. With `Idempotency-Key`, send the same request again when no answer came: you get the answer of the first time, and no step hears it twice, also not the next step of a run that waits for another event with the same name and key, such as the second payment of an invoice. This holds for 30 days. Without it, the second request is another event. The value is [looked at](content-checks.md) before anything of it is kept, and only the fields are kept that the step names in its `output`. The [record](record.md) of the area says who brought it and which runs heard it (`event.told`), and leaves out the key, because it can be the number of a customer.

## Something that happens in a ready connection

A new mail, an issue that was moved, a task that was finished: what a system can tell stands in its [description](ready-connections.md#a-start). The workflow names the connection, the start and its version:

```yaml
triggers:
  - id: task-done
    kind: app
    connection: to-do
    start: task-finished
    version: "1"
    with: { project: 6XGgm6PHrGgMpCFX }      # only what happens there
    input: { order: "${output.title}" }      # without it, the fields with the same names are taken
```

It needs the [switch](new-parts.md) `connections` of the area. **The Runtime asks** the system for what is new, as often as the description says, and most often every five minutes. Nothing has to be set up for that. Many systems can also **tell it at once**, and then the run begins a moment later.

- **Each thing starts one run.** The name of an entry is made from what the description says, such as the id of the task and the time when it was finished. An event and an answer about the same thing give the same name. So it does not matter how often the system sends an event, in which order, and whether the Runtime had found it already. The names are kept for 30 days.
- **Nothing is lost.** The Runtime notes how far it has asked only when everything before has its run. When a program stops in the middle, the next one asks for the same time again. Each look also goes ten minutes behind the last one, because some systems show a change late. When a program was off for weeks, it asks for one week after the other.
- **What was there before starts nothing.** The start begins when the release is activated. A new release with the same start goes on without a gap. With another `with`, another connection or another start, it begins anew.
- **While a [stop](stops.md) holds** the workflow, the release, the connection or the area, nobody asks. When it is lifted, everything that happened meanwhile starts its run.
- **When nobody can ask**, the Runtime tries again after a rest that doubles each time, up to an hour. After the second time, the operators have the entry `start.not_asked`. When the reason is the account, they have `connection.account` in its place, and when the system takes no more calls today, `connection.day_used_up`. As soon as an administrator has connected the account, the Runtime asks at once.
- **When a system does not tell by itself**, although it was asked to, the operators have the entry `start.not_told` with its reason. The runs begin a few minutes later then, and nothing is lost.
- **An entry that cannot start a run**, because it does not fit the workflow, is told once (`start.refused`), and the others go on.
- **Some systems do not say when something came**, such as a row of a workbook in [Excel](excel.md#what-starts-a-workflow). Then each look keeps what it has seen, and the next one tells what was not there. The first look, right after the activation, only sees what is there. What a look has seen counts only when everything that it told has its run. What comes and goes again between two looks is told by nobody.
- **A change that nobody sees.** Some systems tell only the last state. What was changed twice between two looks is then one entry, unless the system sends events.

- **Whether an email comes from the address in it** says `sender` of a mail, and `onlyProven` leaves all others out. See [An email says that it comes from Anna. Does it?](who-sent-it.md)
- **Whether an email is written to somebody else**, and this mailbox stands only in its copy, says `inCopy`, and `onlyToUs` leaves these out. See [An email is written to somebody else, and we stand in the copy](only-in-copy.md)
- **What is new in an email** stands in `text`, and the old mails below an answer in `older`. See [Below the answer stands the old mail](old-mails.md)
- **"CAUTION: This email originated from outside"** that your mail server writes above each letter stands in `mailWarning`. See [The warning that your mail server writes above a letter](warnings-above-a-letter.md)

`case.key`, `limit` and the [content checks](content-checks.md) work as at every start.

### Let the system send its events

The page **Starts** of the [Console](console.md#starts) shows the address, `POST /api/v1/connection-events/<area>.<connection>`, and a link to the page of the system where somebody writes it down. It is one address for each connection. An event that no workflow waits for is taken and forgotten.

The system signs each event, and the description says how. Most sign with the secret of the program that signs in, and that is there already. When the system has a secret only for its events, or the connection signs in with a key, the Runtime needs that one too. It has at least 24 bytes. An administrator [gives it to the Runtime](connections.md#the-secret) beside the secret of the connection, as its part `events`, and can let the one before go on for a while. The settings file can also say where it lies:

```yaml
connections:
  to-do:
    kind: app
    settings: { app: todoist, sign_in: key }
    secret: { env: TODOIST_KEY }
    events:
      secret: { env: TODOIST_EVENTS }
      oldSecret: { env: TODOIST_EVENTS_OLD }   # only while the secret is changed
```

**Some systems learn the address from the Runtime**, such as [Microsoft 365](microsoft-365.md#a-new-mail-starts-a-workflow). Then there is no page to write it down. An administrator presses **Make the secret** on the page of the connection. The Runtime gives it to the system with the address, asks it to go on before the time is over, and gives it the new one when the secret changes. Each event has to bring the secret back. It only says that something is new, so the Runtime asks the system what it is.

Some systems send their events through a service for messages, such as Google Cloud Pub/Sub. That one shows with a token who it is, and there is no secret. In place of it, `fields` of the connection name the account that sends the events, and where the system tells what is new ([an example](ready-connections.md#a-start)). Over there, the subscription signs in with this account, and for the address that the page shows.

| Status | Means |
| --- | --- |
| 200 | The event is proven, and `runs` says how many runs there are for it: 0 when nothing waits for it, when it is about another account, or when it only says that something is new. A question of the system whether the address wants to hear it gets its own text back |
| 400 | It is proven, and is no JSON |
| 401 | Unknown address, wrong signature, token or secret, old time, no secret. It is one answer for all |
| 503 | A run cannot begin at the moment, for example because an operator has to look at the release. The system sends it again, and the Runtime also finds it when it asks |

For a wrong signature, token or secret the operators have the entry `event.refused`, at most once a minute. Nothing of the event is in it.

## The clock

```yaml
time_zone: Europe/Berlin
triggers:
  - { id: nightly, kind: schedule, cron: "30 2 * * *", case_key: today(), input: { since: "${run.startedAt}" } }
```

`cron` has five fields: minute, hour, day of the month, month and day of the week. `1-5` is a range, `5,35` a list, `*/20` every 20, and `5/20` every 20 from 5 on. When both a day of the month and a day of the week stand there, one of them is enough. The zone is the one of the workflow, or `time_zone` of the start.

- **The key.** Give it a `case_key` that changes with each time: `today()` for one case a day, `${run.id}` for a case each time. When a person has started the case of the day by hand, the schedule starts nothing. When the schedule itself has started it at an earlier time, the operators read `schedule.same_case`, because its key is always the same.
- **The day.** In `input` and `case_key`, `today()` and `run.startedAt` are the planned time, also when the run begins late. In the steps they are the time when it was started.
- **When the clock changes.** A time that does not exist on that day comes later by the hour that is left out: 02:30 comes at 03:30. A time that comes twice counts once, the first time. A schedule of every hour, such as `*/20 * * * *`, goes on through both hours.
- **When the program was off.** All times that were missed make one run, for the last of them. With `when_missed: never`, a time that is more than a minute over starts nothing.
- **While a [stop](stops.md) holds** the workflow, the release or the area, the schedule waits. When the stop is lifted, it is as if the program had been off.
- **A new release** with the same times changes nothing. Other times begin with the activation, and a time of the release before that has not started by then is over. When a release is retired, its schedules end, and what they miss is over.
- **When a time cannot start**, because the input does not fit or an agent needs a person, the operators read it once for each time, however many programs there are.

Several programs on one database start each time once.

With the part `schedules`, an administrator changes the times, the days that are left out and the input [on a page](schedules.md), without a new release, and operators pause a schedule and start it now. What the page says holds in place of `cron`, `time_zone`, `when_missed` and the fields of `input` that it names. Without the part, the package alone counts. A schedule that only has to [call a web address](schedules.md#call-a-web-address) needs no package at all.

## Limits and the line

With `limit`, a start lets in at most `at_once` runs that are open at the same time, and `per_hour` starts in any 60 minutes. What comes above it is accepted and waits in line: its run is `queued`, `GET /runs?state=queued` lists it, and the page **Starts** of the [Console](console.md#starts) shows the length of the line. `GET /starts` gives the same as data. The oldest is let in first, as soon as there is a place, and of [several senders](#one-sender-with-very-many) each in turn. A run that waits for a person is open too.

- The limits are those of the active release: a new release with a higher one lets more in at once.
- When the release is retired, or the new one no longer has this start, the line is let in without a limit, and each run keeps the release that it was accepted with.
- A run that is canceled in the line never begins.
- The deadline of the workflow counts from the moment the start was accepted, so a run can end as `overdue` in the line. It does not wait for a place to end, and it takes none: the places are for the runs that still have time. What `on_failure` says is done as after every deadline.

A [budget](budgets.md) of the area makes runs wait in the same line. A run begins when its start has a place and its budgets have room.

## One sender with very many

A camera reports the same fault every minute, a shop sends each order ten times, or somebody is angry and has a program. In the morning 400 runs stand in line, and the letter of a customer waits behind all of them.

**Everybody gets a turn.** The Runtime lets in the first run of each sender, then the second one of each, and so on. The 400 wait behind each other, and nobody else waits behind them. So that they do not wait for ever either, each further one of a sender stands one hour further back: whoever comes more than an hour after the second one of the camera comes after it.

**Who the sender is**, the Runtime knows by itself for a start with `mail-came`: it is the address of the mail. When a form of a website has sent it, it is [whoever has filled in the form](nobody-reads-it.md#whoever-has-filled-in-the-form-is-the-sender), and when a colleague has passed a letter on, [whoever has written that](passed-on.md). So it is with both behind an event too. For an event, a start over the API and another ready connection, `from` says it, with an [expression](expressions.md) as `case_key` has. Without it, the line is as before: the oldest comes first.

```yaml
triggers:
  - id: orders
    kind: event
    proof: signature
    from: "${input.email}"
    limit: { at_once: 10, per_sender: 20 }
```

**With `per_sender` a person looks first.** After so many starts of one sender within an hour, here 20, the next ones are held. Nothing of it is lost, and nothing of it costs money. Everybody else goes on. The operators have the entry `start.one_sender` in their [list](runtime.md#what-an-operator-has-to-repair), and the page **Starts** of the [Console](console.md#starts) says for each such sender how many wait, since when, and what the last one of them brought. Below it stand two buttons:

- **Let them go on**: all of them stand in the line with the others, and what else comes from this sender is counted anew.
- **Cancel them all**: none of them begins. What else comes from this sender is held too, for as long as it comes this fast. One request cancels at most 1,000.

Both ask for a reason, and both stand in the record of the area with the name of who did it. A program does the same with `POST …/starts/<start>/held/<run>/go-on` and `…/cancel`, signed in as a person who is an operator. What a run was started with stands on its page too, also before it begins: `GET …/runs/<run>/brought`. When nobody looks, a held run ends as `overdue` after the deadline of its workflow, like every other one in the line.

- `Mia Lang <Mia@Example.org>` and `mia@example.org` are the same sender. Two addresses of one person are two senders.
- **Everybody can write any address into a mail.** Where that matters, look at [who sent it](who-sent-it.md) first. Whoever takes a new address for each mail is no longer one sender: for them the limits `per_hour` and `at_once` stay, and the [budget](budgets.md) of the area.
- In the database stands only a digest of the sender, for a day.
- What somebody starts by hand, by the clock or [to try something](try-a-draft.md) has no sender and is not counted.

## One letter to two of your addresses

A customer writes the same letter to `service@` and to `info@`, and both bring it to this workflow. Within two hours one run has it, and nobody has to read it a second time. With `same_letter: begin` at the start of an app or an event, each one begins a run. [What counts as the same letter, and what happens later than that](the-same-letter.md).

## A letter that only says thanks

A customer answers your mail with "Thank you so much!", and a run begins that has nothing to do. With `thanks: nothing` at the start of an app or an event, none does. The page **Starts** counts such letters. [What counts as one, and what does not](only-thanks.md).

## Runs in a row

Two programs can answer each other for a whole night: a workflow answers each mail, and at the other end another program answers each answer. A workflow can begin itself: it starts when a ticket was changed, and changes the ticket. Two workflows that keep two systems alike can send the same change back and forth. Nobody is in between, so nothing ends it, and each round costs money and writes to a customer.

The Runtime counts these rounds. Each action of a [ready connection](ready-connections.md) that changes something says what it has worked on there, such as the conversation, the ticket or the row. When something new comes about **the same thing within 10 minutes**, the run that it begins is one more in a row. It does not matter which workflow of the area did the work.

- **After 20 runs in a row, the next one waits for a person.** It is there, so nothing is lost. The Runtime sets a [pause](stops.md) for this one run before its first step, by `server:rounds` and with the reason, and the operators have the entry `start.in_circles` in their [list](runtime.md#what-an-operator-has-to-repair). Take the stop away when all is right, and the run goes on. Or cancel the run.
- **After 5** when the system says of each of these mails that a program has written it (`isAutomatic` of `mail-came`), or when each run has just made the thing that began the next one, such as a task that a workflow makes whenever there is a new task.
- **People are not held** as long as one of them takes more than 10 minutes now and then, or no run does anything there. After such a break the count begins anew. It also begins anew after a person has let a run go on.
- A [repeat](repeat.md), a new try, and a run that another one has started count for the run that they belong to. Runs that somebody starts by hand, by the clock or [to try something](try-a-draft.md) are not counted.

**Another number** stands in `limit`. It holds in place of the 20 and of the 5 for mails:

```yaml
triggers:
  - id: mail
    kind: app
    connection: office
    start: mail-came
    version: "2"
    limit: { in_a_row: 50 }
```

**For an event and a start over the API**, the Runtime cannot know what they are about. `about` says it, with an [expression](expressions.md) as `case_key` has:

```yaml
  - { id: changed, kind: event, proof: signature, about: "${input.order}", limit: { in_a_row: 10 } }
```

Now a run counts for this order as soon as one of its actions, over any connection, has changed something. The workflows of one package mean the same with the same value. In the database stand only digests of these names, and they are deleted after a day.

**What it does not see:** a mail that goes out over the mail server of the Runtime and not over a ready connection, an action of an own connection (HTTP, MCP, a database) when the start has no `about`, rounds that take longer than 10 minutes each, and an agent that the clock starts and that answers whatever it finds. For these, a [budget](budgets.md) is the limit.

**Better is a workflow that does not begin again.** Let it end when there is nothing to do. Let it start only for a state or a folder that its own work changes. And do not answer a mail with `isAutomatic`: nobody reads the answer.

## Many at once

Whoever starts a run gets the answer before the work begins. While more than four callers wait for theirs, new runs begin later, by a second at most. What does not fit into the memory of the program waits in the database.

Measured on 25 December 2026 with 10,000 signed events in one minute, a workflow of one step, and one program with its 10 connections, on a machine with 4 processors that also held PostgreSQL and the sender: every event was answered with 202, half of them within 0.25 seconds, 95 of 100 within 0.72 and the slowest after 0.93. There were 10,000 runs, and the last one was over 92 seconds after the first event. `bun infra/load/agents/events.ts` measures it again.

## In the log

`starts.schedule_late` names a schedule that comes more than a minute after its time, and `starts.schedule_failed` one that could not be started just now and is tried again. `app_starts.look_failed` names a start whose system could not be asked because of a mistake of the program or a database that was away. `starts.run_not_given` names a run that the engine did not take, and `starts.round_failed` or `starts.area_failed` says that the database was away. The program tries again every second. Nothing is lost in between.
