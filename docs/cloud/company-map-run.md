# Run the company map: the switches, for whom, and what to watch

For who runs the installation, and for an Owner who brings the [company map](company-map.md) into a company. It says what to turn on, in which order, for whom first, what to look at in each step, and how to go back. How to turn it off in a hurry stands in [kill switches](../runbooks/kill-switches.md#cloudcompany_map).

## What has to be there

| | Why | Who sees to it |
| --- | --- | --- |
| A model of the organisation, under **Settings**, **AI** | Asking needs one. Without it the map can be written, read and decided, and the programs still find tables, links and notes | An Owner or an Admin |
| An account in each database that can only read | The platform refuses an account that can change something. With SQL Server [two rights more](data-connections.md#rights-that-help) let the draft compare its numbers with your views | Whoever looks after the database |
| A way to the database | It is open for the addresses of the platform, or [a relay in the company's network](data-connections.md#a-database-inside-your-network) calls it | Whoever looks after the network |
| Two people with the right **Approve in the company map** | Nobody approves what they wrote themselves | An Owner, under [roles](roles.md) |

## The switches

All of them are off until somebody turns them on.

| Order | Switch | What it opens | When it is off |
| --- | --- | --- | --- |
| First | `cloud.ai` | every model in the product | There is no map either |
| Then | `cloud.data_agent` | the [databases](data-connections.md) under **Settings**, **Databases**, and questions to them in a chat | The map is there. Nothing can be asked, and no source can be connected |
| Last | `cloud.company_map` | the map: its page, **Ask**, the line on Home, the tools in a chat, and everything that it does by itself | Chats, Studio, Specs and the databases work as before. What was written stays |
| when you need it | `cloud.private_network` | a database inside the company's network, through a relay | Only databases that the platform reaches by itself |
| when you need it | `cloud.own_roles` | roles that the organisation makes itself, such as one that may write in the map and not approve | Owners and Admins approve, Editors write |

Begin with one organisation, and not with all of them:

```sh
bun run admin flags set cloud.data_agent --allow-org <slug> --reason "<why>" --operator <your address>
bun run admin flags set cloud.company_map --allow-org <slug> --reason "<why>" --operator <your address>
bun run admin flags list
```

It counts within half a minute, without a new start. Each change is kept with who made it, and stands in the audit log.

The second command also tries whether the rows of several sources can be put together on the machine where you run it, and says it when they cannot. Our image for the platform has what it
needs ([what that is](../agents/questions-across.md)), so this can only happen on a machine with another processor, or where programs may not give up their files and connections. Questions to one source
are answered there all the same.

**The databases first, the map some days later.** What is asked in chats then shows which tables people need, and the people who look after the databases have said what is hidden before a map names it.

## In four steps

Go on when what stands in the last column is true.

| Step | For whom | What they do | What has to be true before you go on |
| --- | --- | --- | --- |
| **1. Look** | The person who will look after the map | Open the made-up company on the first page, decide and ask in it. Nothing is connected | They can say what "approved" means |
| **2. One area, two sources** | That person, and one who knows the numbers of this area, such as somebody of Sales | [Connect two sources](company-map-sources.md), fill the map for this area alone, approve it, write down 20 questions whose answers they know ([Quality](company-map-quality.md)) | All questions are asked, no answer is wrong, and what the map cannot know it refuses |
| **3. The people of that area** | Everybody who may ask these sources | They [ask](company-map-ask.md). **This is wrong** under an answer brings back what is missing | Two weeks in which the page Quality does not get worse, and nobody saw a row that is not for them |
| **4. Everybody** | The organisation, then the next area | Each area has somebody who looks after it | It stays like this |

Widen it by opening a source for more people, not by turning a switch: who may ask which source is said under **Settings**, **Databases**, and everything in the map follows it.

## Before others see it

Try these four as the people, not as an Owner:

1. Somebody who may not ask the second source finds nothing of it: not in the list, not in the graph, not in a count, not in an answer.
2. Somebody with [only some of the rows](data-rows.md) gets the number of their rows, and the answer says so.
3. A Viewer reads the map, and cannot ask.
4. A draft that nobody approved gives no answer.

## What to watch

![The page Quality: how many questions with a known answer are right, each one with the answer that is known and the one of now, and what the last 30 days were like under load](assets/company-map-quality.webp)

**Every day in the first two weeks**

| What | Where | When to do something |
| --- | --- | --- |
| How many answers are right | **Map**, **Quality** | One answer is wrong: look at the entries that it rests on, before anything else |
| A change that is approved and does not count yet | **Map**, **Quality** | It came out worse than the one before: change the map, or go back ([before something new counts](company-map-quality.md#before-something-new-counts)) |
| Entries that stopped because a source changed | **Map**, **Sources**, and a message to who looks after them | The number grows from day to day: nobody looks after this source |
| What waits for a decision | The number beside the title of the map | More than about 50 waits for a week: choose fewer tables, or find a second person who approves |
| What the questions cost a source | **Settings**, **Databases**, the record of the connection | One question reads much more than the others: lower the limit of the connection |
| What the model costs | **Settings**, **AI**, usage and budgets | Set a [budget](budgets.md) before you start the first draft |

**For the operator**

- The jobs. Each of these looks once a minute whether there is something to do, and does nothing where the switch is off:

  | Job | What it does |
  | --- | --- |
  | `company_sources.due` | takes the databases that were connected while the map was off into the list of sources |
  | `company_map.watch_due` | compares what was read from a source with what the map says, and stops what rests on something that is gone. Looks at the documents on which entries rest |
  | `company_map.count_keys`, `company_map.count_fields` | count how many keys of a link still find a partner, and where two systems do not say the same of one customer |
  | `company_map.notes_due`, `company_map.read_notes` | makes drafts out of notes on databases and terms |
  | `company_map.draft_due`, `company_map.draft` | the agent that drafts |
  | `company_map.match_due`, `company_map.match` | compares two lists, such as the customers of two systems |
  | `company_map.measure_due`, `company_map.measure` | asks the questions with known answers again, also before a new version or another model counts |
  | `company_map.wrong_due`, `company_map.wrong_look` | the agent that looks at an answer of which somebody said **This is wrong** |
  | `company_map.number_due`, `company_map.number_look` | look at the [numbers that people watch](company-map-watched-numbers.md), and tell who is to hear it |
  | `company_map.tell` | tells who uses an entry that it changes their numbers |
  | `company_map.home_due`, `company_map.home` | brings the map and its repository into step, when it has one |

  A job that gives up shows as `jobs_dead_total` with its name ([jobs that gave up](../runbooks/jobs-dead.md)).
- Answers of the map that take long or fail stand in the latency and the errors of the API, by the name of the route: `companyMap.…`, `companySources.…` ([API latency](../runbooks/api-latency.md)).
- The audit log has each decision as `company_map.…`, without the text of an entry, and each question to a source, without its statement.
- The disk: no row of a source is kept. What grows is the texts that counted, with their versions, and what people asked, for 90 days.

## Go back

- **One source is the trouble:** pause it under **Settings**, **Databases**. The map stays, and says for each number that it cannot be asked now.
- **An entry is wrong:** press **Not right any more** at it. Nobody gets an answer out of it from that moment.
- **Yesterday the map was right:** go back to the version of yesterday ([versions](company-map-versions.md)).
- **All of it:** `bun run admin flags set cloud.company_map --deny-org your-company …`. Nobody loses what they wrote. Who sees which rows of a database goes on to hold, so turning the map off gives nobody more.

## What it does not do

- It changes nothing in a source, and keeps no row of one.
- No agent and no program approves. Not with a token, not with a file, not with a job.
- It does not replace the rights of a source. It never shows more than they allow.
