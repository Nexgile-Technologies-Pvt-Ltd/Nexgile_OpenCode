# When you ask somebody for help

For whoever runs the Runtime. Something is wrong, you have looked at the [log](log.md), and you want to ask: us, a partner, or a colleague in another country. Whoever helps needs to know how your installation is. One command writes it down:

```sh
# with Docker Compose, in the program that runs, or beside it when it does not start
docker compose -f infra/agent-runtime/compose.yaml exec -T runtime /app/nexgile-agent-runtime report > report.yaml
docker compose -f infra/agent-runtime/compose.yaml run --rm --no-deps -T runtime report > report.yaml
# in Kubernetes, in a program that runs
kubectl exec deploy/agents -- /app/nexgile-agent-runtime report > report.yaml
# in a clone of this repository
bun run apps/agent-runtime/src/main.ts report --settings runtime.yaml --to report.yaml
```

Then **read the file, and give it away together with the log** of the time at which it went wrong.

It is for the day on which something is broken. So it also works when a setting is wrong, when the database does not answer, when its tables are older than the program, and when the Runtime does not start: that is what it says then, and the rest stands there all the same. It takes some seconds. It changes nothing, sends nothing to anybody, and asks no model.

## What is never in it

- **No name of yours:** of an area, a connection, an agent, a model, a group, a person, a table, a login or a machine.
- **No address, no password, no key,** also when somebody wrote one into the wrong field of the settings.
- **No text** of a request, an answer, a document, a prompt or an error.

What you have named yourselves has a number in its place, or a word in brackets that says what kind of thing stands there: `(a text)`, `(an address with https)`, `(from a variable)`. A list of more than three names is one line, such as `(25 texts)`. The command prints beside the report which number is which area, for you alone. When whoever helps asks about "area 2", you know which one that is.

Our own words stay: the names of our settings, `kind: smtp`, the codes of our mistakes, the names of our tables. So do true and false, numbers with at most seven digits, times and time zones.

## What is in it

| Part | What it says |
| --- | --- |
| `program` | The version of the Runtime and of Bun, the system, the processors, the memory and its limit, and which variables are set that change how it works, such as `HTTPS_PROXY`. Never what is in them |
| `settings` | `canBeUsed`, what is wrong with each field and its line, [what is hardly meant](runtime.md#what-can-be-read-and-is-hardly-meant), and under `written` the whole file in the form above |
| `runningHere` | What [`/health/ready`](runtime.md#is-it-working) says on the same machine or in the same container. With `docker run` and `compose run` the command is in a container of its own, so there is `answers: false`, and nothing is wrong |
| `database` | See below |
| `objectStore` | Its kind, whether it can be read and written, and how long that took. The same for the copies of the record |
| `encryptionKeys` | How many [keys](change-secrets.md#the-encryption-key) encrypt, open what is older, or are missing |
| `areas` | For each area what is in it, what ran and failed in the last 24 hours, what waits and since when, what an operator has to look at, and what is [stopped](stops.md) |

| Under `database` | What it says |
| --- | --- |
| `server` | The version of PostgreSQL, its size, how many connections it has and allows, whether it is a copy that takes no changes, and how far its clock is ahead |
| `settings` | What somebody may have set in another way, such as `statement_timeout` |
| `extensions` | Which of those that the Runtime can use are there, such as `vector`, with their versions |
| `login` | Whether the login of the program may do what it has to, and no more |
| `tables` | Whether the tables are those of this version. `missing`: run `migrate`. `ofANewerVersion`: a newer Runtime was here before |
| `largestTables` | The 15 largest of ours, with their rows and when PostgreSQL cleaned them. Of other tables in the same database only how many there are |
| `waits` | What waits for a lock, and the longest transaction |
| `engine` | The programs that work with this database, with their versions, and the open steps, waits and runs |
| `studio` | Whether the Runtime is connected with Studio, when Studio answered last, and why it does not hear it |

`notRead` stands in the place of what could not be read, with the code of the reason. `unreachable`, `busy`, `too_slow` and the others mean [the same as in the log](log.md#what-code-says).

`failedSteps` counts the codes of the Runtime. A code that a package, a function of yours or one of your systems has made can name something of yours, so those are counted together as `(a code of a package, a function or a system)`.

## What whoever helps may ask for next

| They want to know | Where it is |
| --- | --- |
| What happened at that minute | [The log](log.md). It holds names of areas and connections, and no text |
| Why one run failed | The page of the run in the Console. Read what you copy from it: it has the data of your case |
| Whether the models answer | `try-models`, which costs a few cents ([models.md](models.md#try-the-models)) |
| Whether a system answers | `try-read`, or **Test** at the connection ([connections.md](connections.md#the-test)) |

Nobody of Nexgile needs your settings file, a copy of your database or a password to help you. When somebody asks for one, do not give it.
