# ServiceNow

This page says how an administrator connects an instance of ServiceNow, what a read in a package writes for it, and what the connector does where ServiceNow is quiet. It speaks the Table API (`/api/now/table`). The code is in `packages/agent-runtime/src/connectors/servicenow`.

ServiceNow says little when something is not as the caller thinks. It ignores a wrong name in a query and gives too many records, it cuts a list before it looks at the rights, and it leaves out a field that the account may not read. An agent that does not hear of this tells people something wrong. So the connector looks at each of these, and either refuses or says it in a note.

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

**One more setting of the instance.** The property `glide.invalid_query.returns_no_rows` with the value `true` makes ServiceNow give nothing, and not everything, for a query that it does not understand. The connector does not rely on it. It is a good second net for all other programs that read your instance.

## What a package writes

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
- **`behind`** is for a copy of an instance, such as one that is filled every night. Every answer then says how old it can be.

## What an agent hears

| What happened | What comes back |
| --- | --- |
| There are more records than `limit` | The first ones, marked as "there are more". Without `order` a note says that these are any of them |
| The account may not see some records | They are not there, and the pages behind them are read, so that a list is not shorter than it has to be. After 10 pages it stops, and a note says that the rest is open |
| The account may not read a column | It is left out, and a note says that this does not mean that it is empty. When the output of the package needs it, the read is refused |
| The account may not read a column that a condition compares | The record is left out, and a note says how many |
| A record comes back for which a condition is not true | Nothing of the answer is used (`query_ignored`) |
| The instance stops in the middle of an answer, or answers with a page that is no JSON | Nothing of the answer is used |

What is known after a failure, how often a read is tried again and how long a call waits is the same as for [an HTTP service](http.md#what-is-known-after-a-call).

New records and changes are not possible yet: an action for this kind of connection is refused. They come with the next step of KDL-3 (#1398).

The version of a single record is its `sys_mod_count`. The gateway compares it at [the last moment](observations.md#the-last-moment) before a change.

## Try it

`try-read` reads the way an agent reads. It needs no settings of the Runtime and no database, and it changes nothing.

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

Without `--read` it signs in and looks whether the account may read the names of tables and columns.

The connector is tested with [Servicely](local-stack.md#servicely-a-made-up-service-desk), which is written after the public documentation of the Table API. It has not been tried with a real instance yet.
