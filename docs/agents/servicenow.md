# ServiceNow

This page says how an administrator connects an instance of ServiceNow, what the reads and actions of a package write for it, and what the connector does where ServiceNow is quiet. It speaks the Table API (`/api/now/table`). The code is in `packages/agent-runtime/src/connectors/servicenow`.

ServiceNow says little when something is not as the caller thinks. It ignores a wrong name in a query and gives too many records, it cuts a list before it looks at the rights, and it leaves out a field that the account may not read. It says yes to a change and leaves out a field that the account may not write, or a rule changes it back. An agent that does not hear of this tells people something wrong. So the connector looks at each of these, and either refuses or says it in a note.

## Connect an instance

A connection stands in the settings of an area ([runtime.md](runtime.md#settings)), under the name that packages use in their `connections.yaml`:

```yaml
areas:
  support:
    connections:
      desk:
        kind: servicenow
        settings:
          url: https://acme.service-now.com     # the instance alone; the Runtime adds /api/now/table
          sign_in: { basic: { user: svc.agents } }   # one of the four below
          at_once: 10                           # calls at the same time; without it, 10
          per_second: 20                        # calls that begin within a second; without it, no limit
          per_day: 20000                        # calls in a day; connections.md#the-calls-of-a-day
          attempt_column: correlation_id        # where a new record gets the number of its attempt; without it, this one
        secret: { env: DESK_PASSWORD }          # or a file or a key service: secrets.md
```

| `sign_in` | What the secret of the connection is | What is sent |
| --- | --- | --- |
| `{ basic: { user: svc.agents } }` | The password of this user | `Authorization: Basic …` |
| `{ oauth: { token_url: …/oauth_token.do, client_id: … } }` | The secret of the client | An access token that the Runtime asks for (OAuth 2.0, client credentials). The instance has to allow this way and say which user it stands for |
| `{ header: x-sn-apikey }` | The key of the REST API | This header |
| `{ person: { … } }` | The secret of the client | The access token of the person for whom the agent works ([person-access.md](person-access.md)), with `authorize_url: …/oauth_auth.do` and `token_url: …/oauth_token.do` |

What holds for the encryption, the proxy, the limits and the line of waiting calls is the same as for [an HTTP service](http.md#connect-a-system).

**The account.** Give the agent an account of its own, with only the roles that its reads and actions need. It also has to read the lists of tables and columns, `sys_db_object` and `sys_dictionary`. In many instances only administrators may, so your ServiceNow administrator adds a read rule (ACL) for the role of this account. Without it nothing is read, and the message says so. With `sign_in: { person: … }` the same holds for each person.

**The right to search.** Since May 2025 ServiceNow has a right of its own for [searching and sorting by a column](https://www.servicenow.com/docs/r/zurich/platform-security/access-control/query-acl-rule.html), beside the right to read it. An account that may read a whole table without a condition often has it already. For a table that your company made, or when the right to read has a condition, your administrator adds a rule (ACL) for the role of the account to each of these columns:

| Operation of the rule | What needs it |
| --- | --- |
| `query_match` | `equals`, `not_equals`, `one_of`, `is_empty` and `is_not_empty`; `less` and `at_most`, which leave out the empty ones; and `correlation_id` (or the `attempt_column`) of each table in which an action makes records |
| `query_range` | `less`, `at_most`, `more`, `at_least` and `begins_with`, every condition on a time, and each column in `order`. Also `sys_id` of each table, by which every list is sorted, and `sys_created_on` where an action makes records |

ServiceNow gives no error when the right is missing. It ignores that part of the query, or gives nothing. The connector asks in a way that shows it, once a day for each account and column, and only when an answer is empty or sorted: one condition that holds for every record, or one that holds for none.

**One more setting of the instance.** The property `glide.invalid_query.returns_no_rows` with the value `true` makes ServiceNow give nothing, and not everything, for a query that it does not understand. The connector does not rely on it. It is a good second net for all other programs that read your instance.

## A read

```yaml
call:
  table: incident
  columns:
    number: number
    state: state                         # "2", as it is stored
    stateText: state.display_value       # "In Progress", as a person sees it
    callerMail: caller_id.email          # through a reference, at most three of them
    openedAt: opened_at
  where:
    - { column: caller_id, is: equals, value: "${input.personId}" }
    - { column: opened_at, is: at_least, value: "${input.since}" }
  order: [{ column: opened_at, direction: down }]
  limit: 20
```

- **Names.** Every name of a table and of a column is looked up in the dictionary of the instance before anything is asked, also behind a reference. A name that is not there is refused, and the message names it. The dictionary is kept for a day. When a name is not in it, the connector looks again, at most once a minute, because the column can be new.
- **Values.** A value of the input is only ever a value. One with `^` is refused, because this sign begins the next condition and ServiceNow has no way to write it as text. So is one that begins with `javascript:`, which ServiceNow would run, and one with a comma in a list for `one_of`. A value that is missing is refused too: the condition is never left out.
- **Stored and shown.** `state` gives what is stored, `state.display_value` what a person sees, in the language of the account. Conditions compare what is stored.
- **References.** `caller_id` gives the id of the record, `caller_id.display_value` its name, and `caller_id.email` a column of it.
- **Journals.** `comments` and `work_notes` give no text of their own. Read `comments.display_value` for all entries in one text, or the table `sys_journal_field` for each entry with its time. Nothing can be searched in them; the connector refuses a condition that ServiceNow would ignore.
- **Times.** A time in the answer is in UTC, such as `2026-12-01T01:15:00Z`, whatever the time zone of the account is. A time in a condition needs its zone. ServiceNow does not say in whose zone it reads a time in a query, so the connector asks for 15 hours more on both sides and compares what is stored. The shown form of a time is refused.
- **`person`** of the call belongs to databases. In ServiceNow a person gets their own records with `access: person` and their own account.
- **One record.** When `output` is an object, the first record is the answer, and nothing (`null`) when there is none. Ask for that before you use it: `not is_missing(${steps.look.output})`. The [check of the package](expressions.md#a-value-that-is-missing) warns where nobody asked.
- **`behind`** is for a copy of an instance, such as one that is filled every night. Every answer then says how old it can be.

## What an agent hears

| What happened | What comes back |
| --- | --- |
| There are more records than `limit` | The first ones, marked as "there are more". Without `order` a note says that these are any of them |
| The account may not see some records | They are not there, and the pages behind them are read, so that a list is not shorter than it has to be. After 10 pages it stops, and a note says that the rest is open |
| The account may not read a column | It is left out, and a note says that this does not mean that it is empty. When the output of the package needs it, the read is refused |
| The account may not read a column that a condition compares | The record is left out, and a note says how many |
| A record comes back for which a condition is not true | Nothing of the answer is used (`query_ignored`) |
| Nothing comes back, and the account may not search by a column that the read compares or sorts by | The read is refused (`not_allowed`), and the message names the column and the right. "Nothing was found" is said only when the account may search |
| The account may not sort by a column in `order` | The records, with a note that these are any of them and not the first |
| The instance stops in the middle of an answer, or answers with a page that is no JSON | Nothing of the answer is used |

What is known after a failure, how often a read is tried again and how long a call waits is the same as for [an HTTP service](http.md#what-is-known-after-a-call).

## A new record

```yaml
id: open-ticket
object: ticket
connection: desk
call:
  table: incident
  change: create
  values:
    caller_id: "${input.personId}"       # what is stored: the id, not the name
    short_description: "${input.title}"
    impact: 2
    work_notes: "${input.reason}"
output: { type: object, properties: { sys_id: { type: string }, number: { type: string } }, required: [sys_id] }
key: ["${input.invoiceNo}"]
key_sent_as: none                        # ServiceNow looks at no key
check: { read: tickets-of-invoice, expect: "len(${output}) > 0", times: "len(${output})" }
```

- **Names and values** are looked up and checked before anything is sent, as for a read. The fields of `output` have the names of columns. A value goes in as it is stored: `state: 2` and not "In Progress". A time needs its zone. `null` empties a column, and a column whose value is only a reference to something missing in the input is left out.
- **Refused before** are a wrong name, a column of a referenced record, the columns that ServiceNow fills itself (`sys_id`, `sys_updated_on` and their like), a text that is longer than its column, because ServiceNow would cut it, and `[code]` in a journal, because ServiceNow would show what stands behind it as a page.
- **Sent once.** ServiceNow has no key against repeats: the same call twice makes two records. So a write is never sent again, and `key_sent_as` with anything but `none` is refused.
- **Found again.** The record gets the number of the attempt in `correlation_id`, or in the column that `attempt_column` names. When the answer is lost, the Runtime looks for this number, and the action is done with the record that it finds. When two records have it, the operators get an entry. When the account may not search for the number, or may not read the record that has it, nobody knows whether the record is there, and the write is not sent again. Take another column when `correlation_id` belongs to one of your integrations: a text of 36 characters or more that no rule changes. A package cannot write this column itself. A table without the column works too; then only the `check` of the action can find a record whose answer was lost. Let that `check` ask for something short, such as a title, a number or who has asked, and compare a long text in `expect`: ServiceNow cannot search for a text with a line break or with `^`.

An action can name another one in `undo` that takes the record back, such as a change to `state: 8` (Canceled). When its input has a field `sys_id`, it gets the id that the first action answered. `apps/agent-runtime/src/__tests__/servicenow.integration.ts` has a whole package with such a pair, and runs it.

## A change

```yaml
call:
  table: incident
  change: update
  record: "${input.ticketId}"            # the sys_id, not the number
  values: { state: 2, comments: "${input.answer}" }
```

- The connector reads the record right before the write. When the agent rests on a read of the same record that names it by `sys_id`, and the record has another `sys_mod_count` by now, nothing is written. The agent hears `data_changed` and reads again ([the last moment](observations.md#the-last-moment)).
- ServiceNow itself compares no version. So a few milliseconds between this look and the write stay open. When somebody comes in there, both changes are made, and a note tells the agent that the record was changed more than once.
- Columns that the action does not name stay as they are. A journal gets a new entry; nothing is taken out of it.
- A change leaves no number. When its answer is lost, the `check` of the action says what became of it.

**What the agent hears after a write.** ServiceNow says yes to a write although it left out a field or a rule changed it. So the connector reads the record again and compares each column. A difference is no failure, because the record is there. It comes back as a note with the name of the column, never with a value, and the note stands in the record of the run:

| What is different | What the note says |
| --- | --- |
| A rule of the instance changed the field, or the account may not write it | `"priority" has another value now than the one that was sent. …` |
| The text is shorter | `The system has cut the text for "…" after 160 characters.` |
| The entry of a journal is not there | `The text for "work_notes" is not there. …` |
| The account may not read the column | `… so nobody has looked whether the value was taken.` |
| The record cannot be read again | `It was written, and … did not let it be read afterwards. …` |

A business rule that runs later, as a job of the instance, can still change a field after this look.

## The files of a record

An agent and a workflow list the files of a record, fetch one, put one there and take one away: [file-places.md](file-places.md#servicenow).

## Try it

`try-read` reads the way an agent reads. It needs no settings of the Runtime and no database, and it changes nothing. There is no such command for actions: try them in an area for tests, with an instance for tests.

```yaml
# desk.yaml
kind: servicenow
settings:
  url: http://127.0.0.1:4151/servicely
  sign_in: { basic: { user: svc.agents } }
secret: { env: DESK_PASSWORD }             # or { file: /run/secrets/desk }
```

```sh
bun run agents:dev --detach                # with Servicely, a made-up service desk; http://127.0.0.1:4151/_dev lists its users
bun run apps/agent-runtime/src/main.ts try-read --connection desk.yaml
bun run apps/agent-runtime/src/main.ts try-read --connection desk.yaml --read incident.yaml --input '{"number":"INC0010001"}'
```

Without `--read` it [tests the connection](connections.md#the-test): whether the instance answers, whether it takes the account, and whether the account may read the names of tables and columns.

The connector is tested with [Servicely](local-stack.md#servicely-a-made-up-service-desk), which is written after the public documentation of the Table API. It has not been tried with a real instance yet.
