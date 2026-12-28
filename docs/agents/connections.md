# Connections of an area

A connection says where a business system is, how the Runtime signs in there, and how much agents may ask of it. Packages name it in their `connections.yaml` and know nothing of the address or the secret ([package-format.md](package-format.md)). This page is for whoever administers an area: which kinds there are, who may change one, and what a page can do beside the [settings file](runtime.md#settings).

A connection comes from one of two places:

- **The settings file.** Whoever runs the installation writes it. It holds first, and no page changes it.
- **The Runtime itself.** With `features: [connections, settings]` in the area, administrators add, change and remove connections without a change of the file and without a restart. Each one is the [setting](area-settings.md) `connections.<name>`: every change stands in the list of changes with who, when and why, can be taken back, and holds in every running program within five seconds.

These rules do not depend on a model. No agent can add, change or read the settings of a connection.

## Which kinds there are

| Kind | For | Its page | What a change of these needs: a second administrator |
| --- | --- | --- | --- |
| `app` | A system of the catalogue | [ready-connections.md](ready-connections.md) | The system, the way to sign in, its fields |
| `http` | A service over HTTP | [http.md](http.md), [sign-ins.md](sign-ins.md) | The address, the way to sign in, the certificates |
| `mcp` (with the switch `mcp`) | An MCP server | [mcp.md](mcp.md) | The address, the way to sign in |
| `servicenow` | ServiceNow | [servicenow.md](servicenow.md) | The address, the way to sign in |
| `sharepoint` | SharePoint and OneDrive | [sharepoint.md](sharepoint.md) | The address, the way to sign in |
| `sql` | PostgreSQL, SQL Server, MySQL, Oracle | [databases.md](databases.md) | The machine, the database, the user, the way to sign in, `tls`, and under which name the database hears for whom it reads |
| `worker` | Your own functions | [workers.md](workers.md) | Nothing. A worker comes to the Runtime with a key of its own |

For every kind a second administrator also agrees before an existing connection gets `test: true`, because then [tests of packages and drafts](tests.md#business-systems-for-tests) reach the system, and before a name gets a connection of another kind. A new name needs one administrator, and so does another limit or description.

## What a page may not do

Whoever writes the settings file runs the machine. Whoever uses a page does not, so its rules are stricter:

- **It leads outside.** Only encrypted addresses are taken: `https:`, and for a database `tls` that is on. An address inside of your network is refused until the file names its host in `connectionHosts` of the area. So a page cannot lead agents to the machine itself or to the place where a cloud hands out its keys. Most databases and many own services stand inside, so name their hosts there: `connectionHosts: [db.internal.example.com]`.
- **It names no place of a secret.** No file, no variable, no key service: the Runtime keeps the secret itself ([secrets.md](secrets.md#give-a-secret-to-the-runtime)).
- **It never signs in as the machine** (`access: machine`), because then it could do what the machine may do in your cloud.
- **A name of the file stays with the file.** When the file names a connection that a page has saved, the one of the file holds. The other one is there again when the file no longer names it.

## The secret

It goes in and never comes out: the page shows who gave it and when, and no route answers with it. Before it is kept, it is held to the settings: a certificate that has ended, a key of another certificate or a text with too few parts is refused with a sentence at its field.

- A connection and its secret can come in one request. Then both hold from the same moment, or neither does.
- **It was given for one place.** When the connection leads elsewhere or signs in in another way, the stored secret is deleted, and somebody gives one for the new place. So nobody can send a secret that they do not know to an address of their own.
- A `worker` has none itself, but each of its functions can have some ([workers.md](workers.md#secrets-for-a-function)). They are given and replaced one by one. When a function no longer needs one, it is deleted.

## For other programs

| Request | Does | Who |
| --- | --- | --- |
| `GET /api/v1/areas/<area>/connections` | All connections with their kind, where the secret lies, and who gave it | Builder, operator, auditor, administrator |
| `GET /api/v1/areas/<area>/connection-forms` | The fields of every kind and of every way to sign in, with their words in English and German. They are made from the schema that also reads the file | Administrator |
| `GET /api/v1/areas/<area>/connections/<name>` | The settings of one, and which parts of its secret are missing | Operator, auditor, administrator |
| `PUT /api/v1/areas/<area>/connections/<name>` | Saves one: `kind`, `settings`, `secret` with its parts, `test`, `reason`, and `replaces`, the number of the change that you have seen | Administrator, signed in as a person |
| `PUT …/connections/<name>/secret` | Gives another secret: `{ "value": "…" }`, or `{ "parts": { … } }` where there are several and for a worker | Administrator, signed in as a person |
| `DELETE …/connections/<name>/secret` | Forgets it. `?part=<name>` forgets one of a worker | Administrator, signed in as a person |

A saved connection is taken away by going back to the settings file: `POST /api/v1/areas/<area>/settings/connections.<name>/back` with `"to": 0` ([area-settings.md](area-settings.md#over-the-api)).
