# Feature flags: which paths are live

Code often has two ways to do one thing, and a feature flag chooses: the old price and the new one, two forms, a checkout for a few
customers. Somebody who reads the code alone writes down both, or the dead one. The code does not say which way customers
go; the flag tool does. Export the flags with their states, import them here (DBR-5), and

- the agent writes only what customers go through as **what the product does today**, and names the flag: "Only while
  `new-pricing` is on (on in production since 3 March 2026), an order of 100 or more gets 5 % off";
- what no customer goes through stands under a heading of its own, **Not live**;
- a state that nobody knows becomes a question, and never a guess;
- a later import that changes a state lists the rules that it touches.

**Nexgile never connects to your flag tool.** A person who may exports the flags there and uploads the file.

A list of flags is one of the project's [configuration tables](config-tables.md): the same people import, read and remove it, the
same rules hold for personal data, and a rule can name a state as its source.

| | Needs |
| --- | --- |
| Import the states, import them again, remove the list | an Editor, Admin or Owner of the project |
| See the flags, their rules, and where the code reads them | everyone with a role on the project; for the code also access to the repository |

## Import the states

1. Open **Design**, press **Open configuration tables** and then **Import flag states**.
2. Choose the file. Nothing is stored yet. The page says how many flags it holds and how many states are on, off, for a part of
   the customers, by a rule, or not known.
3. Give the list a name, and say **the day of the export**.
4. Check the **environments that customers use**. Environments that are called like it (`production`, `prod`, `live`) are chosen for you.
   Only what runs there counts as what the product does today. When the file names no environment, enter the one that the
   states are from.
5. Press **Import**. The file itself is not kept.

### The file

A CSV file, an Excel workbook (`.xlsx`) or JSON.

| File | How it looks |
| --- | --- |
| A row for each state | columns for the flag, the environment, the state and, when you have it, the day since when: `flag,environment,state,date` |
| A row for each flag | a column for the flag and one for each environment: `flag,production,test` |
| JSON | `{ "new-pricing": true }`, `{ "new-pricing": { "production": "on", "test": "20 %" } }`, or a list of flags with such fields |
| An export of Unleash | the JSON with `features`, `featureEnvironments` and `featureStrategies` |
| LaunchDarkly's list of flags | the JSON of its API with `items` and their `environments` |
| The flag definitions of flagd (OpenFeature) | the JSON file with `flags`, each with its `variants` and `defaultVariant`. Everybody gets the default variant, unless `targeting` chooses. The state of a disabled flag is not known: the default in the code holds. The file names no environment |

The exports of Unleash and LaunchDarkly are read by the fields that the [documentation of Unleash](https://docs.getunleash.io/api/export-features) and
[of LaunchDarkly](https://launchdarkly.com/docs/api/feature-flags/get-feature-flags) name. They were not tried with a file of a real
installation. If yours is refused, export or write a table.

| A state | Written as |
| --- | --- |
| **on**, **off** | `on`, `true`, `yes`, `1`, `enabled`, `active`; `off`, `false`, `no`, `0`, `disabled`, `inactive`; the German words too |
| **for a part of the customers** | `20 %`, `20 percent`, or `share` when the size is not known; also a column such as `rollout` beside the state |
| **by a rule** | `rule`, `targeting`, or a column such as `segment` with whom it chooses |
| **not known** | everything else, and an empty cell. The word stays beside the state, so that somebody can clear it up |

0 % is off and 100 % is on. A day is read as `2026-03-03`, `3.3.2026` or `3 March 2026`. Of `04/03/2026` the other days of the
column decide which number is the month; when they do not tell, such a day is left out, and the page says how many were. So is the day of a row that has the states of several environments: it does not
say which of them it is of. Write a row for each state then.

A file with two different states of one flag in one environment is refused, with the numbers of the rows. At most 5,000
states, 50 environments and 5 MB.

## The flags

The page of a list has a sentence for each flag, its states, and the rules that name it.

| It says | When |
| --- | --- |
| **On for customers** | it is on in every environment that customers use |
| **Off for customers** | it is off in all of them. What it turns on is not live |
| **On for a part of the customers** | a share, a rule, or on in one environment of customers and off in another. Both ways are live |
| **Nobody knows** | no state for customers is known. The agent asks |

**Since** is the day that the file gives. Without one, the page says since which import every one says the same.

Four views: **All**, **Changed by the last import**, **Not known for customers**, and **Same everywhere for more than 90 days**. A
flag in the last one is on or off everywhere, and perhaps does its work no more. Look at it before you remove it. One that is on for a
part of the customers, or by a rule, still chooses and does not stand there.

The rules of a flag are those of the project's feature documents that have its name in their words, or that rest on its
state as a source. One under **Not live** is marked.

## Import again

Press **Import again** with a newer export. The page opens on **Changed by the last import**: each flag with its state before and
now, and the rules that it touches. Rules that rest on a state are among the
[sources to check](sources.md#sources-to-check) too, and the same people are told. Nexgile changes no document by itself.

Up to 200 changes of one import are kept. After more, the page says that some are missing.

## What the code reads

Below the flags stands **Where the code reads them**, for one repository at a time. The code graph of the project's agent answers
([code-graph.md](../cloud/code-graph.md)), so the agent has to be awake: **Start the agent** when it sleeps.

| Part | What it names |
| --- | --- |
| **Read nowhere** | flags of the list that no code of this repository reads. It says when only a test reads one, when a file that is no code has its name, and when the code puts two or more words of its name together with something else (`prefix + "tracker.enable"`): that may be this flag |
| **Read, but the state is not known** | flags that the code asks for and the list does not have, or whose state for customers nobody knows |
| **Names that are put together** | `'pricing-' + country`: which flags these are cannot be read from the code. The fixed parts are shown, nothing is guessed |
| **Show where … flags are read** | every flag with its places. A flag that is read through a function or a constant of yours says so |

Found are a flag's name between quotes, a Ruby symbol, a member such as `flags.newPricing`, a constant that holds the name, and the
calls of a short function that only answers one flag. A member of the environment or the configuration counts when it is called
exactly as the flag is, by two words or more: `process.env.NEW_PRICING`. Not found is a name that another system makes, or one in a file that the
agent may not see. What only a test holds, such as a constant of the test or a row that it expects (`{ resource_key: 'new-pricing' }`),
holds the name for the tests alone: the code beside the tests does not read the flag by it.

A flag that the list does not have is only named when the code asks for it as it asks for flags. A function that is asked for hosts,
users and passwords too (`findValue('MAIL_HOST')`) says of no name that it is a flag, and neither does a record whose marks are
called flags (`record.flags.includes('duplicate')`). What a program was started with is no feature flag either (`args.get_flag("verbose")`,
Go's package `flag` and the functions that look into it), nor is what a function gets that answers all flags of somebody
(`getEnabledFeatures(request, 'acme')`).

## What the agent does with it

The skill [Reverse engineering](reverse-engineering.md) (version 25) asks for the list when the code has flags and nobody imported their
states. With a list it writes

- a rule behind a flag that is **on** with the flag's name, its state and the day, with the lines of code and the state as sources;
- a rule of the way that is **off for customers** under `## Not live`, in words, without an id: it is no requirement of today;
- both ways of a flag that is on **for a part**, each with "For a part of the customers";
- one rule and a question for a flag whose state is **not known**.

Its report has a part **Feature flags**: flags that nothing reads, reads without a known state, names that are put together, and flags with
one state for more than 90 days. Any agent gets the same from the tool `read_config_tables` ([mcp.md](mcp.md#read_config_tables)).

What stands under **Not live** counts in no list of rules: it gets no test, no evidence is asked for it, and it is no gap.

## When something is wrong

| The page says | What to do |
| --- | --- |
| "No column or field with the names of the flags was found" | Call the column `flag`, `key` or `name`. |
| "No state was found" | Add a column `state`, or one for each environment. |
| "These rows of the file say different states of one flag in one environment" | Keep the row that is right. The numbers are the rows of the file, the heading being row 1. |
| "A flag of this file was changed on …, after the day of the export" | The day of the export is wrong. |
| "… states are not on, off, a share or a rule" | Look at the words in the view **Not known for customers**, and write them as in the table above. |
| "The agent runs an older version that cannot look for flags" | Stop the agent and start it again. |

## API

| Route | |
| --- | --- |
| `POST /api/v1/orgs/:orgId/spec-projects/:projectId/config-tables/check` with `flags: {}` | what a file of flags says: its flags, environments and states, and which environments sound like those of customers. Stores nothing |
| `POST …/config-tables` with `flags: { live, environment? }` | imports it as a table with `kind: "flags"`; `live` are the environments that customers use, `environment` the one the file does not name |
| `POST …/config-tables/:tableId/imports` with `flags` | a newer export |
| `GET …/config-tables/:tableId/flags?view=&search=&offset=` | 50 flags, with their states, live path, rules and what the last import changed; `view` is `all`, `changed`, `unknown` or `same` |
| `GET …/config-tables/:tableId/reads?repository=` | where the code reads them, or why there is no answer |

The last two answer 409 `conflict` with `details.reason` `not_flags` for a table of settings. A refused file is 422
`config_table_refused` with a reason of [configuration tables](config-tables.md#api) or `flags_no_name`, `flags_no_state`,
`flags_environments`, `flags_which_environment`, `flags_live`, `flags_since`.

## For operators

- **What is stored**: `config_tables.kind` and `live_environments`, and `config_table_rows.same_since`
  ([database.md](../cloud/database.md), migration `0325_feature_flag_states.sql`). A list has the five columns `flag`, `environment`, `state`,
  `since` and `detail`, whatever the file was.
- **Names of flags, remarks and rules are never logged**, and no audit entry has one.
- **The kill switch** is `specs.config_tables`, as for every configuration table
  ([kill-switches.md](../runbooks/kill-switches.md#specsconfig_tables)). `cloud.code_graph` takes away only **Where the code reads them**.
