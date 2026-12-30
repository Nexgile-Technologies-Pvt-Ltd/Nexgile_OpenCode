# With the account of a person

Some work is done for one person: "open an incident for me", "what orders do I have?". In such work the business system should see this person, with the rights that they have there, and not the account of a program that sees everything. A package says so for a connection:

```yaml
# connections.yaml of the package
connections:
  desk: { kind: http, title: Service desk, access: person }
```

Each person connects their own account of that system once. From then on, every call for them goes out with their account. The code is `packages/agent-runtime/src/connectors/person`.

| `access` in the package | The system sees | When nobody is named |
| --- | --- | --- |
| `itself` | The account of the [agent](identities.md#an-account-of-its-own) | It works |
| `person` | The person for whom the agent works | The call is refused |

The two never mix. A call for a person never goes out with another account, also not when theirs does not work.

## Who the person is

The person for whom a run works is whoever has started it in their own name:

| The run is started | It works for |
| --- | --- |
| On the page **Starts** of the [Console](console.md#starts) | The person who presses the button, when the workflow comes to such a connection or to an action with a limit for each person: in a step, through an agent, a helper or another workflow, when it looks what became of an action, or when somebody takes one back. The page says so before. Every other run works for nobody |
| Over the [API](starts.md#a-person-or-a-program-over-the-api), by a person who is signed in | This person, with `inMyName: true`. Without it, for nobody |
| By a question in a [channel](channels.md) that others read too | Nobody. When the agent needs the person, the same question is asked once more for them alone, and the answer comes to their own chat. An action that only [says who asks](package-format.md#the-person-in-an-action) needs no such second question: it names whoever wrote |
| By an access key, an event or a schedule | Nobody. The first call for a person is refused with `no_person`. The check of a package warns about such a start ([START_WITHOUT_PERSON](checks.md#start_without_person)) |

## Settings

The system needs a sign-in service with OAuth 2.0 (the authorization code flow with PKCE, S256), as most business systems have. Register the Runtime there as a client, with this address to come back to:

```text
https://<address of the Runtime>/connect/callback
```

Then write it into the [settings](runtime.md#settings) of the area. It works for connections of the kinds `http`, `mcp`, `servicenow`, `sharepoint` and [`app`](ready-connections.md#set-one-up), where the description of the system has the addresses already. [SharePoint](sharepoint.md) is only ever read in this way:

```yaml
connections:
  desk:
    kind: http
    settings:
      url: https://desk.example.com
      sign_in:
        person:
          authorize_url: https://desk.example.com/oauth_auth.do   # the page on which a person agrees
          token_url: https://desk.example.com/oauth_token.do
          client_id: nexgile-agents
          scope: useraccount          # when the service wants one
          client_in: body             # when the service does not take the client in a header
    secret: { env: DESK_CLIENT_SECRET }   # the secret of the client, not of a person
```

- Ask for as little as the package needs in `scope`. Many services give a token that can be renewed only when it is asked for, often with the scope `offline_access`.
- The agent or the workflow still needs an [identity](identities.md) that names the connection. The [policies](policies.md) are asked for the agent and for the person.
- Where nobody can agree, such as for a shared mailbox, some systems have [a service account that works for the people on a list](ready-connections.md#a-service-account-for-the-people-on-a-list). It is the account of the area: which person started the run does not matter to it.
- For a database (`sql`), nobody connects an account: the email address of the person is a part of the read instead ([databases.md](databases.md#reads-in-the-name-of-a-person)). That is so for every way in which the connection signs in, also with Microsoft Entra or a Windows account.

## How a person connects

This is about the account of each person. One account for everything that an area does is connected [in the same way by an administrator](ready-connections.md#one-account-for-the-area).

1. A run comes to a call for them, and they have not connected their account. The run waits, and they get a question in their inbox, which names the system and the connection. In the [Console](console.md#a-question) it has the button **Connect your account**, and its text has the link.
2. It opens a page of the Runtime that says what happens. Whoever is not signed in goes over the sign-in first.
3. The button leads to the service of the business system. There they agree.
4. They come back, and every run that waited for this goes on by itself.

The run waits 14 days at most, and the person is reminded once in between. Whoever answers the question with no ends the step with `no_access`.

What a person has connected:

| Request, below `/api/v1/areas/<area>/my-connections` | Does |
| --- | --- |
| `GET` | The connections on which people use their own accounts, and how it stands with yours: `none`, `ready`, `over` or `taken_back` |
| `POST …/<connection>/connect` | The target of the button, with `?to=<a page below this Runtime>` to come back to |
| `DELETE …/<connection>` | Takes your access back |

`/connect?area=<area>&connection=<connection>` is the page with the button. Everybody with a role in the area can use it for themselves, and nobody for somebody else. An access key has no account of its own.

## When it ends

| What happens | Then |
| --- | --- |
| A token is near its end, or the system does not take it any more (401) | It is renewed by itself, also after days in which a run waited |
| The database is away when the service has just renewed it | The Runtime keeps the new token and writes it down when the database is back, for 10 minutes at most. Nobody has to agree again |
| The service does not renew it, because the access is over or because it wants the person to sign in again (another factor, a new password, a new rule of the company), because the Runtime is registered there for more by now than the person agreed to, or because the connection now allows an action for which they gave no right | The person is asked again, and the run waits |
| The person takes it back | What was kept is deleted. The next call for them is refused with `no_access`, and they are not asked again until they connect it themselves |
| The person [has left](runtime.md#when-somebody-leaves): their account is closed, or they have no role in the area any more | Their access is deleted within an hour. A call for them is refused at once, and what waited for them ends |
| `url`, `token_url` or `client_id` in the settings is another one | The access holds no more, because the person agreed to something else. They are asked again |
| The service refuses the client or its secret | The step fails with `unavailable`, and operators get the entry `connection.refused`. Nobody's access ends: [give the connection the right one](change-secrets.md#the-key-of-a-business-system) |
| The service does not answer, or says that it is busy | The step fails with `unavailable`, and is tried again as its `retry` says |

The access is taken back here, and not in the business system. Its own page usually lists the programs that may work for you, and there you can end it too.

## What is kept

- The tokens lie in the table `person_access`, encrypted with the key of the installation, and bound to this area, this connection and this person: a row that somebody copies to another person does not open.
- No route shows them, and no log has them. The record of the area says who connected what and when it was taken back (`access.connected`, `access.taken_back`, `access.deleted`).
- A call with the account of a person is written down with that person. What it read is shown to them, whatever their role, and to auditors, and **not to operators** ([the rule](database.md#who-reads-what-was-read)). Two others see a part of it, because they could not decide without it: whoever approves an action or looks what became of it sees what the action is called with, and opens a file that was made of such an answer only when the action gets it; and whoever [reviews a decision](telemetry.md#the-decision-record) about a person sees the values on which it rests.
- The name of a file that a step wrote out of such an answer is part of it: operators, and whoever approves something, read only `….pdf` in its place. And nothing of such an answer comes [into a knowledge base](knowledge-bases.md#who-lets-a-package-write-into-a-base).
- How it ended stands in the `message` of the step of the kind `end`. Write it without a value of another step (`The rules do not allow it.`), or with values of the input (`Your ${input.kind} is ordered.`). Then whoever started the run in their own name reads it in any case, and not only when everything in it was read with their own access.
- A person has 15 minutes for the way through the service. It is remembered in an encrypted cookie, which stays for a day: whoever comes back later begins again by a link on the page, and still ends where they came from. What comes back counts once, for the same browser and the same person: a link with somebody else's account does nothing.

## In a test of a package

A [test](tests.md#for-a-person) names the person with `person: { account: mia.member }`, and the place that makes its systems gives the access. Nobody has to agree on a page.

## For developers

- `PersonAccess` (`runtime.personAccess`) has `list`, `begin`, `complete`, `takeBack`, `tokenOf` for the connectors, `give` for the made-up person of a test, `look` and `ask` for the gateway, and `round`, the look of each hour.
- The gateway answers `needs_access` with the id of the question. The run waits for the answer and sends the same request again ([gateway.md](gateway.md#what-comes-back)).
- The made-up service desk of this repository has such a service, with users to pick from ([local-stack.md](local-stack.md)).
- Tests: `bun run test:platform agent-runtime/src/connectors/person`, `bun run test:platform agent-runtime/src/gateway/__tests__/person-access`, and the whole way through the pages in `bun run test:platform apps/agent-runtime/src/__tests__/person-access`.
