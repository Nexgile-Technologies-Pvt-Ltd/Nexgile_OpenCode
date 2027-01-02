# Settings that change in the Console

For whoever runs the Runtime, and for administrators of an area. It says which settings of an area a page of the Console can change, how they go together with the [settings file](runtime.md), who has to agree, how to go back, and how to move everything back into the file.

This part is off until an administrator [turns it on on the page **New parts**](new-parts.md#turn-a-part-on-and-off) (there it is called **Changing settings**), or the settings file names it for an area:

```yaml
areas:
  finance:
    features: [settings]
    locked: [pageOwners]           # only this file says it
    twoPeople: [models.main]       # always needs a second administrator
```

Without it nothing here holds: its pages and routes are not there, and the file alone counts, as before.

## Which settings

| Setting | What it is | In the Console | Second administrator | A run that has begun |
| --- | --- | --- | --- | --- |
| `alerts.<name>` | [Alerts](alerts.md): what is asked, who is told and by which way, when again, and quiet times. Only with the switch `alerts` | Any value | No | Does not notice it |
| `budgets.<name>` | What the area, a package, an agent, each person or each access key [may use in an hour, a day, a week or a month](budgets.md). Only with the switch `budgets` | Any value | No | Is not stopped. What waits is looked at again |
| `channels.<program>` | [A chat program in which agents answer](channels.md#set-one-up), `channels.teams`, without the secrets of its bot. Only with the switch `channels` | Beside the file: a chat program that the file names stays with the file | No. Whoever writes to a bot shows who they are first, whichever bot it is | Does not notice it |
| `callMakers` | The roles that may make schedules which [call a web address](schedules.md#who-may-make-one) with a method that can change something. `administrator` without a word. Only with the switch `schedules` | Any value | Always | The next change of a schedule asks for it. Those that are there go on |
| `checks` | [Which servers of your company](company-checks.md) and [which services of your cloud](cloud-checks.md) are asked before something goes on, at which places, and what follows while one is away or when a service finds something. The server has to stand in the file | Only stricter than the file: one more server or place, and `stop` or `ask` in the place of `go_on` | To ask less than now | Gets the new value |
| `confirmWithinDays` | So many days an entry of the business map stays in use while its owner is asked [whether it is still right](map-watch.md#what-a-change-means) | Any value | No | Gets the new value |
| `connectionChoices.<package>_<connection>` | [Several connections under one name of a package](connection-choices.md), of which each start chooses one. Only with the switch `connections` or `mcp` | Any value | To lead a choice to another connection, or to let more people or programs choose it | Goes on with the connection that it began with |
| `connections.<name>` | [A business system](connections.md) that agents may use, without its secret. Every kind with the switch `connections`, but [an MCP server](mcp.md#a-connection-that-a-page-saves) with `mcp` and [an agent of another platform](other-agents.md#add-an-agent-on-the-page) with `a2a` | Beside the file. A name of the file stays with the file until a page [takes it over](connections.md#take-one-over-from-the-settings-file). One that a release needs is not taken away | To lead an existing one to another address, to let it sign in in another way, or to let tests reach it | Gets the new value |
| `content` | [What happens with personal data, keys and hidden orders in texts](content-checks.md), and with [harmful content](harmful-content.md) | Only stricter than the file, or than the usual rules where the file says nothing | To allow more than now | Gets the new value |
| `doorRequestsPerMinute` | [Requests of an agent of another kit](open-door.md#too-many-requests) in a minute | No more than the file. Any value where the file says nothing | To allow more than now | Gets the new value |
| `eventAddresses.<name>` | [An address for the events of another system](event-addresses.md): how it signs, which events are taken, and what of a message becomes which value of the run. An address of a package, or one that the area has made. The secret is no part of it. Only with the switch `event_addresses` | Any value | No | Does not notice it |
| `fileDays` | So many days after the end of a case [its files stay](files.md#how-long-files-stay), or `false`: as long as the record. Changed on the page Files. Only with the switch `files` | No more than the file. Any value where the file says nothing | To keep them for longer than now | Gets the new value, a shorter one a week later |
| `filePasswords` | [Who is asked for the password of a file](locked-files.md#when-a-run-waits-for-it) when none of the area fits, and for how many hours: `{ ask, hours }`. Without `ask` nobody is asked. Changed on the page Files. Only with the switch `files` | Any value | No | The next file that needs one asks by the new value. A question that is open stays with whom it has asked |
| `fileSizes` | [How large files can be](files.md#how-large-files-can-be): `{ file, start }` in MB, for one file and for all files of one start. Changed on the page Files. Only with the switch `files` | No more than the file. Up to 100 and 500 where the file says nothing | Never | Gets the new value |
| `improvesIn` | The area for tests in which Studio may [try a change of an agent](improve.md) with what went wrong here, or `false`. `false` without it. Only with the switch `quality` | Any area with `forTests`, or `false` | To switch it on, or to name another area | Does not notice it |
| `linkPlaces.<name>` | [A place from which links to larger files are taken](files.md#a-link-to-a-larger-file): what people call it, its connection and folder, and whether the system looks for viruses itself. Changed on the page Files. Only with the switch `files` | Beside the file. Any value, 20 places at most | To lead it to another folder or connection, or to believe that the system looks for viruses | At once: a file of a place that is gone is read no more |
| `memoryServices.<service>` | [The memory service of another company](memory.md#a-memory-service-of-another-company) in which the memory of the area is kept: its address, region and place, how the Runtime signs in there, where its key lies, and the yes to texts that leave the network. Only with the switch `memory`, and only on the page: the file cannot name one | Any value | Only where the file says so (`twoPeople`) | Reads from it as soon as all entries are there |
| `modelConnections.<name>` | [A provider of models](models.md#providers-on-the-page), without its key. Only with the switch `models` | Beside the file: a name of the file stays with the file | To lead an existing one to another address, region, project or location, or to give it another label | Gets the new value |
| `modelFacts.<name>` | [What the area knows about a model](models.md#what-the-area-knows-about-a-model) that the list of the program does not say, or says wrongly: its price, its sizes, what it can do, and its last day. Only with the switch `models` | Any value. Two entries about the same model are refused, and an area has at most 1,000 | No | Goes on with what it began with |
| `guards.<name>` | [What programs with a model of their own have looked at](checks-for-programs.md#policies). Every change is a version that such a program can name. Only with the switch `organization_rules` | Any value | When it finds less or lets more through | The next request gets the new version. One that names a version gets that one. It has no place in the settings file |
| `models.<role>` | [Which model does what](models.md): `models.main`, `models.reserve`, `models.judge` and others, with the ones that step in and the values. The connection stands in the file or is a `modelConnections.<name>`. With the part `models`, [a page of its own](models.md#the-page-models) shows and changes them | Any value | No | Goes on with the one that it began with. When it [has to wait](agent-step.md#a-model-that-is-away) for a repair, or for a vendor that stays away, it takes the one of now |
| `nightRest` | From when until when [agents may make a telephone ring](night-rest.md), on which days nothing goes out, and what may go out at any hour. Only with the switch `flows` | Any value | No | It counts at once. What waits for the morning asks again, and goes out now where the new value lets it |
| `telephones` | Which [telephones agents reach](telephone-numbers.md): in which country a number is at home that says none, which countries are reached, and what happens with one that costs more than an ordinary call. Only with the switch `flows` | Any value | No | For the next message and the next call, also of work that is under way |
| `testsReach` | Who may get something for real [from an area for tests](only-a-test.md) without a person being asked: people who know that it is a test, and connections through which nobody gets anything. Only in an area with `forTests` | Any value | No | For the next thing that goes out, also of work that is under way |
| `observationDays` | So long measurements of runs stay | No more than the file. Any value where the file says nothing | To keep them for longer than now | Gets the new value |
| `pageReading` | [How much is read on a page that is a picture](files.md#everything-on-a-page), who reads it, for how much money, and whether pages go out on which something stands that nobody could read. Only with the switch `files` or `knowledge` | Any value | To let another model or service read the pages, or to send those too | The next page is read so |
| `pageServices.<service>` | [A service of another company that reads pages](files.md#a-service-that-reads-pages): its address and place, how the Runtime signs in there, where its key lies, what 1,000 pages cost there, and the yes to pages that leave the network. Only with the switch `files` or `knowledge`, and only on the page: the file cannot name one | Any value, of the services that the file allows | To lead an existing one to another address or place. Nothing goes to a new one before `pageReading` names it | The next page is read so |
| `parts.<name>` | [A part of the area](new-parts.md#turn-a-part-on-and-off), such as `parts.chat`: `true` or `false`. Changed on the page **New parts**, also without the switch `settings` | Beside the file: a part that the file names stays on | To turn a part off with which a rule becomes looser: `settings`, when something here is stricter than the file, and `answer_sources`, when a rule asks for sources. With `twoPeople: [parts]`, each change | Waits when it needs a part that is off now, and goes on when it is on again |
| `outsidePlaces.<place>` | [An account at another company](outside-places.md) in which code (`e2b`) or browsers (`browserbase`) of the area run: the template or the region, in which secret its key lies, whether it is used first or only steps in, and the yes to what leaves the network. Only with the switch `sealed_box` or `computers`, and only on the page: the file cannot name one, and can forbid all (`outside.places`) | Any value | For another address | The next program or browser goes there, and a browser that is open under other settings ends |
| `pageOwners` | The roles that say [which documents agents may decide with](knowledge.md#who-approves-a-page) | Any value | Always | Gets the new value |
| `quality.<name>` | Whose work is [judged after it is over](quality.md): by which judges, how much of it, for how much money, and when somebody is warned. Only with the switch `quality` | Any value | No | Does not notice it. A run that waits for its judges gets the new value |
| `qualityRounds` | What [rounds of judging that somebody asks for](quality.md#its-money) may cost on a day, all together. Only with the switch `quality` | Any value | No | A round that is on its way gets the new value |
| `reports.<name>` | [A report of the use that goes out by itself](usage.md#reports-by-themselves): what stands in it, each Monday or on the first of a month, and to whom it goes. Only with the switch `usage` | Any value. By email only to people who may see it | No | Does not notice it |
| `runQuestions` | [Which model answers questions about runs](run-questions.md), and what the answers of a day may cost. Only with the switch `run_questions` | Any value | No | Does not notice it |
| `schedules.<name>` | [When the clock starts a workflow](schedules.md), on which days it does not, and with what: a schedule of a package, or one that the area has made. Only with the switch `schedules` | Any value | No | Does not notice it |
| `secrets.<name>` | [A secret with a name of its own](named-secrets.md) that several places share: what it is for, which role looks after it, where it lies and by when it should be renewed. Never its value. Only with the switch `connections` | Beside the file: a secret that the file names stays with the file. Outside of the Runtime only where `secretPlaces` of the file allows it | No. But a connection, a channel or another place that takes one to a new system needs one | Uses the new value with its next call |
| `takeBackSeconds` | So many seconds after a yes or a no [whoever decided can take it back](approvals.md#i-have-pressed-the-wrong-one), and nothing happens before. 0: a decision counts at once | Any value from 0 to 600 | No | It counts for the next decision |
| `tellsSources` | Whether Studio may know the [databases of the area](connect-studio.md#the-databases-of-an-area), for the list of sources of the company: how they are called, whether they answer, and the names of their tables and columns. `false` without it | Any value where the file says nothing. Never `true` where it says no | To allow it | Does not notice it |
| `tellsUse` | What Studio gets to know of the use, for its [reports over all Runtimes](all-runtimes.md#what-a-runtime-tells-for-it): `no`, as without it, `numbers` or `people`. Only with the switch `usage` | Any value where the file says nothing. At most what the file says | To tell more than before | Does not notice it |
| `tellsWhoChanged` | Whether Studio hears the name of whoever changed a setting last, for its page [Laws and standards](rules-for-laws.md#see-what-is-missing-and-repair-it). `false` without it: Studio has the day alone. Only with the switch `organization_rules` | `false` where the file says yes or nothing. Never `true` where it says no | To allow it | Does not notice it |
| `testsFromCases` | Whether [tests made of real cases](case-tests.md) may go to Studio, with made-up data and after two people have agreed. `true` without it. Only with the switch `quality` | `false` where the file says yes or nothing. Never `true` where it says no | To allow it again | Does not notice it. A test on its way waits until it is allowed again |
| `translations` | [Which model puts what waits for somebody into their language](approvals.md#in-another-language), and what that may cost on a day. Only with the switch `translations` | Any value | No | Does not notice it |
| `usage` | [Reports of what agents cost](usage.md): how long the sums stay, whether they name people, and the cost centres. Only with the switch `usage` | Any value. Not to name people when the file says that they are not named | To name people again | Keeps the cost centre that it began with |
| `work` | How the [pages for employees](work.md#name-colour-and-sign) look: the name of the company, its colour, its sign, a text about the data, and whom to ask. Only with the switch `chat` | Any value | No | Does not notice it |
| `workingTime` | When [people of the area work](approvals.md#only-while-people-work): the hours of each day of the week, the public holidays of a place, and days on which the company is closed. Only with the switch `flows` | Any value | No | What it has asked keeps its times. What it asks next, and a stand-in who is asked late, go by the new value |
| `writing` | How people [write days and numbers](approvals.md#a-day-or-a-number-that-can-be-read-in-two-ways) to this area: whether 03/04/2027 is 3 April or 4 March, and 1.234 more than a thousand or a little more than one, or that a person decides. An agent's own letters are [read in the same way](unfinished-letters.md#another-day-another-amount) | Any value | No | Its next action goes by the new value |

Everything else stands in the file alone: who has which role, the place of a secret, folders, and the keys of the installation. A page cannot change it, and its route answers 403 `only_in_file`. The connection with Studio and the keys of releases are of no area: they have [a page of their own](connect-studio.md#the-page-studio), where the file allows it.

A connection that is taken away here is gone at once, with the secret that was stored for it. When somebody makes one with the same name again, what held before counts too: with another address it needs a second administrator, so nobody leads agents elsewhere alone. The secrets of a bot are deleted with its channel too, and when the channel gets another bot, and the key of a provider with the provider, or when it signs in elsewhere or in another way. The file says which addresses a page may name: `connectionHosts`, and `mcpServers` for MCP servers ([mcp.md](mcp.md#a-connection-that-a-page-saves)).

`locked` takes a setting away from the Console. `models` locks all models of the area, `models.main` only this one. `parts` locks all parts of the area, `parts.web` only this one. The page shows it as fixed, and its route answers 403 `locked`. A change from before does not hold any more. It stays in the list and holds again when the name leaves `locked`.

## The file and the Console

1. What the settings file says holds first.
2. The newest change from the Console lies on top of it. Where a page may only be stricter, the two are joined: for each kind of data in each place the stricter rule wins, words and subjects of both hold, and of two numbers the smaller one. So when somebody makes the file stricter later, that holds too.
3. The page shows both when both exist.
4. For `content` and `checks`, the [rules of the whole organization](content-rules.md) join last, and the stricter one wins again. The page says beside each line whether it comes from them. A change that is looser than they are can be saved, and holds nothing.

A change holds in every running program of the Runtime within five seconds, without a restart. Each program looks every two seconds. Whoever opens a page of the Console right after a change sees the new value at once, whichever program answers. While the database is away, the values of the last look hold, and the log says once a minute how old they are (`settings_not_looked_at`).

A value that this version of the Runtime cannot use holds nowhere: a name from a newer version, or a model whose connection is not in the file any more. Then the file counts, the page says why, and the log has `setting_not_usable`.

## Change, agree, go back

- Only administrators of the area change a setting, signed in as a person and never with an access key. Auditors read everything.
- Each change has a number, its reason, who made it and when. **Nothing is changed or deleted later.** To go back means a new change with the old value, or with **Back to the settings file**. Where the file says nothing about it, the button is called **Take away what is set here**.
- Whoever saves says which change they have seen. When somebody else was faster, they are told, see that change, and nothing is written over.
- Where a second administrator is needed, the change waits as a proposal. It shows the differences. Nobody agrees to their own. Only one proposal waits for a setting at a time; whoever made it can take it back, and any other administrator can refuse it. When nobody else here has the role yet, for example because the other one has left, the page says so beside the change and leads to [People and keys](console.md#people-and-keys). `GET /api/v1/areas/{area}/who-else` answers which roles somebody else has here, without a name; the same words stand beside [a new part](runtime.md#new-parts-of-an-area), a key of Studio, a [test of a real case](case-tests.md) and a lower class that wait for a second person.
- Each of these steps stands in the [record](record.md) of the area: `setting.changed`, `setting.proposed`, `setting.proposal_refused`, `setting.proposal_withdrawn`. The record has the digest of the value, and the list has the value. `allowsMore` says that a change allows more than what held before it. Whoever has said that they know what speaks against a change has that in it too, under `knew`.

**No secret is ever stored here.** A value with the shape of a key or a password, or a field with such a name, is refused. Secrets belong to connections, to the bots of [channels](channels.md) and to [providers of models](models.md#providers-on-the-page), and are [stored encrypted](secrets.md).

Each row is sealed with the [encryption key](change-secrets.md#the-encryption-key) of the Runtime. Somebody who writes into the database by hand changes nothing: the row does not hold, and the log says `setting_not_ours`. `keys renew` seals the rows with a new key.

## Back into the file

```sh
kubectl exec deploy/agents -- /app/nexgile-agent-runtime settings list     # what was changed, and whether it holds
kubectl exec deploy/agents -- /app/nexgile-agent-runtime settings write > runtime.yaml
```

`settings write` prints the settings file with every change that holds in its place. Comments, order and everything else stay as they were. It reads the result once, as the program would, and compares each value with the one that holds now. It has no secret in it, because a settings file only says where each one is. `--area finance` takes one area alone, and `--to <file>` writes a new file and never writes over one.

From then on only the file shall count? Take `settings` out of `features` in it, and start the Runtime with it. The list stays in the database, and is there again when the switch comes back.

## Over the API

| Route | What it does |
| --- | --- |
| `GET /api/v1/areas/{area}/settings` | Each setting: its value, whether it comes from the file, from here or both, what a page may do, and the newest change. Also what waits for a second administrator |
| `GET …/settings/changes` | All changes, the newest first, with `search`, `name`, `before` and `limit`. With `days`, or `from` and `to`, those of a time, and with `person` and `result` those of a person and of a kind |
| `GET …/settings/changes/{number}` | One change with its value and its differences. `?beside=now` compares it with what holds now |
| `PUT …/settings/{name}` | A new value: `{ "value": …, "replaces": 7, "reason": "…" }`. `replaces` is the number of the newest change, or null |
| `POST …/settings/{name}/back` | Back to the value of a change: `{ "to": 3, "replaces": 7, "reason": "…" }`. `"to": 0` is the settings file |
| `GET …/settings/proposals` | What waits for a second administrator |
| `POST …/settings/proposals/{proposal}/approve` | Agrees, with the `digest` of the value that was looked at |
| `POST …/settings/proposals/{proposal}/refuse` | Refuses it, or takes one's own back |
| `GET …/changes/overview` | With the part `changes_overview`, as all below: the numbers [above the list](audit-overview.md#in-the-runtime), with the same filters |
| `GET …/changes/not-done` | What another administrator refused, and what was overtaken |
| `GET …/changes/looks` | What is worth a look in a time, and who has seen it |
| `POST …/changes/looks/seen`, `…/looks/unseen` | Somebody has seen it: `{ "id": "…", "note": "…" }`. And takes it back: `{ "id": "…" }` |
| `GET …/changes/seal` | Whether the record of the area is as it was written. The answer holds for 10 minutes; `POST` reads everything again |

A refusal has a word for programs in `reason`:

| `reason` | Status | What it means |
| --- | --- | --- |
| `unknown`, `not_there` | 404 | There is no such setting, change or waiting proposal |
| `only_in_file`, `locked` | 403 | Only the settings file says it |
| `own` | 403 | Nobody agrees to their own change |
| `not_usable` | 400 | `fields` say what is wrong. No sentence repeats the value |
| `looser` | 400 | It allows more than the settings file |
| `too_large` | 413 | More than 100 KB |
| `behind` | 409 | Somebody else has changed it since |
| `waits_already` | 409 | Another change of it waits for a second administrator |
| `unchanged` | 409 | It holds already |
| `other_value` | 409 | The proposal is not the one that was looked at |
| `in_use` | 409 | Something works with it and could not go on, such as a release that needs a connection. `message` names it |
| `to_confirm` | 409 | Something speaks against it and does not forbid it, such as a [model that calls no tools](models.md#a-model-that-calls-no-tools) for agents that have some. `fields` say what, each under a name such as `knows.no_tools`. The same request with `"knows": ["no_tools"]` makes the change |

## A new setting

For whoever builds a page that changes something else. A setting has one line in four places, and everything above comes from them:

1. `SETTINGS_OF_PAGES` in `apps/agent-runtime/src/area-settings/names.ts`: its name, and `many` when each has a key behind a dot, such as `models.main`.
2. `areaSettingKinds` in `apps/agent-runtime/src/area-settings/kinds.ts`: what the file says, how a value is read and written, what a page may do beside the file, when a second person is needed, and whether a run keeps what it began with. The types ask for each of them. A kind can also ask somebody outside before a value is saved (`look`), and write rows of its own together with the change (`apply`): `connections.ts` beside it does both. Three more questions are for what stands beside the file: `users` says who needs a value, so that nobody takes it away (`in_use`), `console.isInstead` says that a value of a page takes the place of the one in the file, and `bring` what comes along with it then, such as the secrets that the file has elsewhere. Another kind of connection needs an entry in `connection-kinds.ts` beside it: its switch, every address in its settings, and what of them a second administrator has to agree to. Its form comes from the schema of its settings (`packages/agent-runtime/src/connectors/forms.ts`).
3. `NAMES` in `apps/agent-console/src/settings/words.ts`: its name for people, in English and German. The page [Changes](console.md#changes) shows it from then on, with its history and the way back.
4. The table on this page.

The program then asks `runtime.areaSettings.of(area, 'content')`. That reads from memory, never waits, and is right for every request: so ask each time, and keep nothing. Work inside a run asks `await areaSettings.ofRun(area, runId, 'models')`. Who has to do something when a value changes, such as a connection that is opened again, listens with `areaSettings.onChange(…)`.

A page of its own calls the routes above with the name of its setting. The parts of the page Changes serve there too: `ChangeSetting` and `GoBack` (`settings/pages/SettingButtons.tsx`) are the buttons with the reason, the second administrator and what to do when somebody else was faster, `Proposals` is what waits, and `Differences` what a change makes different. A secret is never part of a value: store it with `KeptSecrets` (`packages/agent-runtime/src/secrets/kept.ts`), and put its name here.
