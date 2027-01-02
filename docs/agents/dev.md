# Try a package on your machine

`nexgile-agents dev` runs an [agent package](package-format.md) on your laptop. It starts the same [Runtime](runtime.md) as in production, brings the package in, and does so again each time you save a file. Ctrl+C ends everything.

## Begin

You need Node.js 22, Docker, and the key of a model. Without Docker, see [below](#without-docker).

```sh
nexgile-agents init my-agent
cd my-agent
export ANTHROPIC_API_KEY=...          # or OPENAI_API_KEY
nexgile-agents dev
```

```
Database: Docker, postgres:16-alpine, container nexgile-dev-0a1b2c3d4e5f-database
Runtime: http://127.0.0.1:4170, the image nexgile/agent-runtime:dev, container nexgile-dev-0a1b2c3d4e5f-runtime. Its log is .nexgile/dev/runtime.log
Model: claude-haiku-5-5, with the key in ANTHROPIC_API_KEY
my-agent 0.1.0-dev.1782375600000 is active: 5 files, no findings.
Open http://127.0.0.1:4170/sign-in/development?key=...
A saved file is in use for the next run. Ctrl+C ends everything.
Type "run <test>" to start a run with the input of a test, "run" for the same again, "answer" for what waits for a person, or "event <name> <key>" for what a step waits for.
> run broken-lamp
L-1: sort-letter begins with {"letter":"The lamp arrived broken. I want my money back.","letterId":"L-1"}
L-1 read: claude-haiku-5-5 answered, 412 tokens in and 12 out, 0.0005 USD
L-1 read: done: {"topic":"refund"}
L-1: done, after 1.4 s, 0.0005 USD: {"topic":"refund"}
>
```

A package that is [written in TypeScript](kit-typescript.md) works in the same way: start `dev` in the folder of the project. A saved file of the project runs its code again, and a mistake is shown at the line of your code. What your code loads from outside of the folder is not watched.

The first start downloads two images, once, and says how long that took. The link opens the [Console](console.md).

## Runs in the terminal

- **`run <test>`** starts a workflow with the `input` of a file in `tests/`. The rest of the test is not used: the model answers itself, and an action is done in the business system that your settings name. The whole test, with what it expects, runs with [`nexgile-agents test`](tests.md). `run` alone does the same again.
- **`nexgile-agents dev --run <test>`** starts that run at once, and again after each file that you save.
- **A run that begins with a file** ([files.md](files.md)) needs `features: [files]` in [your settings](#business-systems-and-more). `run` then hands in the files that [the test names](tests.md#files), each with its text and nothing else: a `letter.pdf` with a text is a text file here, and a field that takes only `application/pdf` refuses it. Begin with a true PDF or a photo in the Console. A system on this machine that fetches a file by itself gets [a link](files.md#links-to-a-file) for 10 minutes.
- **Every run** of the folder is shown, also one that the Console, an event or the clock has started: what the model cost, what a rule decided, what an action was done with, and what came of each step. A long value is cut. The Console has all of it. When somebody presses **Try the step again** there, the lines go on, and what waits for a person then is asked for here too. A recording has a run up to its first end.
- **A run inside a run** has the same case, so its lines also have its number there: `INV-1/2` is the second run that a step of `INV-1` started.
- **A workflow that needs a person** ([person-access.md](person-access.md#who-the-person-is)) works in the name of the made-up person who types `run`. A [database](databases.md#reads-in-the-name-of-a-person) knows them as `developer@localhost`, so put rows for this address into the one that you try with.
- **The same case again** begins anew here, with new actions. What an action has done under a [key](gateway.md#the-same-work-is-done-once) that does not name the case, such as the number of an invoice, is done once here too: the next run gets the answer of before, or hears that it was done with another input. Take another invoice then, or delete `.nexgile/dev`. Everywhere else, a case that has a run keeps it, and [what comes second](came-again.md) stands with that run. What you send to an address for events works here as everywhere: the terminal shows what came, and your yes says that you have read it.
- **An approval or a question** is shown with who is asked, and you type the answer: `yes`, `no` and why, or one field of the form after the other. An empty line leaves it open. `answer` asks again. For a file, type its path, or drag the file into the window. When the output goes into a file or a pipe, nobody is asked: answer in the Console.
- **A step that waits** for an event, for a time or for one of your own functions says so, and until when: `INV-1 money: waits for the event invoice-paid with the key INV-1, at the latest until 2027-01-08T09:00:00Z`. Bring the event yourself: `event invoice-paid INV-1`, or with what it brings, `event invoice-paid INV-1 {"amount": "119.00"}`.

## Show a colleague what you saw

```sh
nexgile-agents dev --run broken-lamp --record ../lamp.recording.json
```

Each run that ends goes into the file: its input, what every model and every business system answered, the events, what people decided, and the files that it began with or that people gave, whole. Your colleague needs the folder and the file, and nothing else: no key, no settings, no business system. Nothing is changed anywhere, and nothing is paid.

```sh
nexgile-agents dev --replay ../lamp.recording.json
```

```
Models and business systems: ../lamp.recording.json, 1 run of my-agent 0.1.0-dev.1782375600000
> L-1: sort-letter begins with {"letter":"The lamp arrived broken. I want my money back.","letterId":"L-1"}
L-1 read: claude-haiku-5-5 answered, 412 tokens in and 12 out, 0.0005 USD
L-1 read: done: {"topic":"refund"}
L-1: done, after 0.3 s, 0.0005 USD: {"topic":"refund"}
L-1: as in the recording, 1 step.
Replayed 1 run: as in the recording.
```

- **Look through the file before you give it to somebody.** It has the true data of your business systems, also what the Runtime hides from the model. The files that it began with and that people gave are under `files`, in base64. It has no key and no address of a system. Write it beside the folder of the package, not into it: everything in the folder becomes part of a release.
- **The newest run counts.** A run of the same workflow with the same input takes the place of the one before. Another file in the same field makes it another input. A run that has not ended is not in the file, and `dev` says so at the end. Neither is one that somebody has ended with a stop. A new `--record` begins the file anew.
- **The parts of the Runtime** that were on come along, such as `flows` or `memory`. When the package uses another one since then, `dev` names it: record the runs again.
- **SharePoint** cannot be replayed: it is read only with the account of each person, and nobody agrees to that during a replay.
- **A replay begins anew each time**, with a database of its own. Your own runs stay as they are. Save a file, and all runs of the recording are played again. So you see at once whether a change of the package changes what it does. What the package has done before the change is not held against it: an action is done anew, and a limit begins at nothing.
- **The clock** is that of the recording, so a rule about a date decides as it did then. A step that waits for an hour waits for an hour again.
- **A run of your own** in a replay, from the Console, gets the same answers when it has the input of a recorded one.

### When a recording does not fit

An answer counts only for the same question. After a change of the package, the first step that asks something else says what is different. It fails, and nothing is guessed:

```
L-1 read: the model for main gave no answer (not_set_up)
L-1 read: failed: The recording does not fit. At the step read, the model gets something else now: its instructions, which the package writes.
L-1: not as in the recording. At the step read, the model gets something else now: its instructions, which the package writes.
Replayed 1 run: not as in the recording.
```

A step of a workflow that another one started has the way to it before its name: `once-more/look-again/read` is the step `read` of the workflow `look-again`, which the step `once-more` started.

Record it again, with a model and the business systems. Where only a later step is new, such as an approval that nobody was asked for then, you are asked in the terminal.

## Who you are

The link lets you pick one of three made-up people. They may do everything here, and have every role that the package names. The rules for one run hold all the same: whoever starts a run may not approve what it does. In the terminal, the developer starts a run, and the first of the others who may is asked for a yes. In the Console, start it as `developer@localhost`, and approve it as `colleague@localhost`, in a private window or after signing out.

Only your own machine reaches this Runtime, and every run is a test. The key in the link is random, belongs to this folder and stays the same.

## Save, and run again

- **A saved file** is checked, and in use for the next run in less than a second. Only the largest packages take longer: one of 13 MB is in use after 16 seconds. Each state of the files is a version of its own, such as `0.1.0-dev.1782375600000`. A run that is open goes on with the version with which it began.
- **A mistake** is printed with its file, line and column, as `check` does. New runs stay with the last good state until it is repaired.
- **The same files as at the last time** are not brought in again. Runs and answers are still there after Ctrl+C and the next start.

## Models

| You have | Then |
| --- | --- |
| `ANTHROPIC_API_KEY` in the environment | `claude-haiku-5-5` answers. `--model <name>` takes another one |
| `OPENAI_API_KEY` in the environment | `gpt-6-luna` answers. `--model <name>` takes another one |
| A model on your machine | `--model qwen3 --model-service http://127.0.0.1:11434/v1`. Its calls count as free |
| Another service | `--model <name> --model-service <address> --model-key <variable>`. `<variable>` is the name of the variable with your key, never the key |
| More than one model, or your own prices | [`.nexgile-dev.yaml`](#business-systems-and-more) |

One model answers for every role that the package names. Only a [judge](judges.md#who-may-judge) gets another one of the same vendor in `nexgile-agents test`: `claude-sonnet-5-6` or `gpt-6.1-terra`. A budget in another currency than US dollars is counted at a rough rate, unless you write your own.

## Business systems, and more

A package names its connections, and the address of each is a matter of the place where it runs. For your machine, write them into `.nexgile-dev.yaml` beside `agent-package.yaml`. It is no part of the package. When one is missing, `dev` prints what to write.

```yaml
connections:
  # the words for each kind of connection: http.md, databases.md, mcp.md
  ledger: { kind: http, settings: { url: "http://127.0.0.1:8080", sign_in: bearer }, secret: { env: LEDGER_KEY } }
  # your own functions come by themselves, with a key: workers.md
  prices: { kind: worker }
  # an MCP server that is a program of your machine: below
  files: { kind: mcp, program: { command: [npx, -y, "@modelcontextprotocol/server-filesystem", ./papers] } }
  # a system of the catalogue: ready-connections.md
  to-do: { kind: app, settings: { app: todoist, sign_in: key }, secret: { env: TODOIST_KEY } }
models:
  connections:
    mine: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
  roles:
    main: { connection: mine, model: claude-haiku-5-5 }
  exchangeRates: { EUR: "1.10" }
timeZone: Europe/Berlin
# new parts that this area has: runtime.md#new-parts-of-an-area
features: [connections]
events:
  # which package, workflow and start, and the secret of the system that signs: starts.md
  refunds.refund.order-returned: { secret: { env: SHOP_EVENTS } }
hashKeys:
  # with which a step signs a text: reshape-data.md. Without it, the key of "partner" is the text test:partner
  partner: { env: PARTNER_KEY }
testWorkers:
  prices: { command: [bun, ../prices/worker.ts] }
```

`connections`, `content`, `events`, `features`, `hashKeys`, `timeZone` and `models.roles` mean what they mean for an area in the [settings of a Runtime](runtime.md), and `boxes`, `network`, `office`, `secrets`, `models.connections` and `models.exchangeRates` what they mean at its top. `testWorkers` is for [`nexgile-agents test`](tests.md#your-own-functions), which starts your worker with this command. `dev` does not look at it. A path begins at this file. **Write no key into it:** `{ env: NAME }` names a variable, `{ file: ./key.txt }` a file.

A package that searches in [knowledge bases](knowledge-bases.md#on-your-machine) of an area needs `features: [knowledge]`. `dev` makes the bases itself, from the documents that the package names for its tests.

A package that [writes files](written-files.md) needs `features: [files]`. LibreOffice prints its PDFs: that of this machine when the Runtime itself runs here, or the [service](files.md#files-of-old-office-programs) that `office` names. With neither, the file of Word is there and the step says that no PDF could be made.

The area is called `development`. So the start `order-returned` in the example takes its [signed events](starts.md#with-a-signature) at `http://127.0.0.1:4170/api/v1/events/development.refunds.refund.order-returned`.

When you save this file, the Runtime starts again, which takes about two seconds. With a mistake in it, the Runtime goes on with the settings of before.

### An MCP server on your machine

Many [MCP servers](mcp.md) are programs without an address: whoever uses one starts it, and speaks to it over its standard input and output (stdio). For your machine, write the command in place of an address:

```yaml
connections:
  tickets:
    kind: mcp
    program:
      command: [uvx, tickets-mcp, --project, demo]
      env: [TICKETS_TOKEN]            # names of variables, never their values
    settings: { allow: { tools: [find_ticket] } }   # if you want: what of it may be used
```

- **`dev` starts it** in the folder of this file, and ends it with Ctrl+C. When it ends by itself, `dev` says why, and starts it again when a run needs it. Whatever it writes beside its answers is in `.nexgile/dev/mcp-<name>.log`.
- **It runs with your rights on your machine**, outside of the container of the Runtime. Start only a program that you trust, and name its version, such as `tickets-mcp@1.4.2`: without one, `npx` and `uvx` may take another one tomorrow.
- **It gets** the variables that every program needs, such as `PATH` and `HOME`, those for a proxy, and those that `env` names. It does not get the key of your model.
- **Both versions of the protocol work.** `dev` finds out which one it is. An older server gets a process of its own for each session.
- **Digests and lines for the package**: with `features: [mcp, settings]`, open **Connections** in the Console, then the server, then [**For a package**](mcp.md#add-a-server-on-the-page).
- **The same command works on Windows**, macOS and Linux, so a team can share the file. `npx` is a script of the command prompt on Windows, and `dev` starts it as one. Write a path of Windows between single quotes, or with `/`: `'C:\tools\server.exe'`.
- **Only `nexgile-agents dev` does this.** `nexgile-agents test` refuses such a connection, and the Runtime itself cannot start a program: for it, `dev` has an address on this machine. Where people work, use the address that the maker of the server offers, or [put the program behind one](mcp.md#a-server-that-is-a-program).

### Scripts

A [step with code](scripts.md) runs in a sealed box. `dev` starts the service that makes the boxes as soon as the package has a script, or a [skill with a program](skills.md), and allows code in the area `development`. It needs Docker for that, also when the Runtime itself runs [without](#without-docker). `boxes: { address: <address>, key: { env: <variable> } }` in your settings names a service that runs already. [More about it](scripts.md#on-your-machine).

## The Runtime

- **With Docker**, it is the image that also runs [in production](install.md): `ghcr.io/nexgile-technologies-pvt-ltd/agent-runtime` in the version of your command line. `--image <name>`, or the variable `NEXGILE_DEV_IMAGE`, names another one. To build it from a copy of this repository:

  ```sh
  docker build -f infra/Dockerfile.agent-runtime -t nexgile/agent-runtime:dev .
  export NEXGILE_DEV_IMAGE=nexgile/agent-runtime:dev
  ```

- **`127.0.0.1` is your machine**, also in the container: a business system or a model there is reached with the address that you know. This holds for Docker on Linux and for Docker Desktop.
- **The container gets** the folder `.nexgile/dev`, the files that `.nexgile-dev.yaml` names, and the variables that it names, with those for a proxy and `NODE_EXTRA_CA_CERTS`. It gets nothing else of your machine. A file has to be there when `dev` starts.
- **It ends with `dev`**, also when somebody kills it. `docker ps --filter label=nexgile-agents.dev` shows what runs.

### Without Docker

You need [Bun](https://bun.com/docs/installation) 1.4.4 or later, a copy of this repository, and a [PostgreSQL 16](#the-database).

```sh
(cd ~/nexgile && bun install && cd apps/agent-console && bun run build)   # once, and after each update of the repository

export NEXGILE_DEV_PROGRAM=~/nexgile/apps/agent-runtime/src/main.ts       # or --program
export NEXGILE_DEV_DATABASE=postgres://name:password@127.0.0.1:5432/postgres
nexgile-agents dev
```

## The database

- **With Docker**, `dev` starts PostgreSQL 16 in a container that only your machine reaches. The container ends with `dev`, also when somebody kills it. The data stay in a volume.
- **Without Docker**, give the name of a variable with the address of a PostgreSQL 16: `--database MY_POSTGRES`, or set `NEXGILE_DEV_DATABASE`. The person in the address must be allowed to make databases and logins. `dev` makes one of each for this folder, with a name that begins with `nexgile_dev_`, and touches nothing else there. Never give the address of a server that others need.

## Several folders at once

Each folder has a Runtime, a database, keys and a port of its own. The first takes port 4170, the next one the next that is free, and each keeps its port. You can be signed in to all of them in one browser. One folder can have only one `dev`: a second one says so and ends.

## What it keeps

Everything is in `.nexgile/dev` in the folder of the package, and in the database. A replay has `.nexgile/replay`. Neither git nor the package has any of it.

```sh
nexgile-agents dev --forget      # deletes the runs, the database and the keys of this folder, and what a replay kept
```

A folder that you move keeps its runs. A folder that you copy begins with none.

## When it does not work

| It says | Do |
| --- | --- |
| There is no Docker on this machine | Install Docker, or use a PostgreSQL 16 with `--database` |
| Docker is installed and not started | Start Docker Desktop, or `sudo systemctl start docker` |
| Docker is here, and you may not use it | Add yourself to the group `docker`, and sign in to your system again |
| Docker runs without the rights of root here | Its containers do not reach `127.0.0.1` of your machine. Start the Runtime [as a program](#without-docker) |
| Docker could not download … | The reason stands beside it. Name an image that you have with `--image` |
| The scripts of this package run in a sealed box, and this machine can make none | The reason stands beside it, and more in `boxes.log` in the folder that it names. [What helps](sealed-box.md#when-something-is-wrong) |
| The port … is taken by another program | Give another one with `--port`, or none |
| The disk … is full | Make room. `docker system df` shows what Docker keeps |
| There is no model for the role … | Set a key, or name a model, and start again |
| The Console is not built | Run `bun run build` in `apps/agent-console` of the repository, and start again. The terminal works without it |
| The program of … cannot be started, or has ended by itself | The reason stands beside it, and all that it wrote in `.nexgile/dev/mcp-<name>.log`. Start the same command by hand in the folder of `.nexgile-dev.yaml` |
| The program of … runs and gives no answer | It is no MCP server over its standard input and output, or needs another argument for that. Often this is `stdio` |
| The recording does not fit | [The package or the input is another one](#when-a-recording-does-not-fit). Record it again |
| The Runtime ended by itself | The reason stands beside it, and all of its log in `.nexgile/dev/runtime.log` |
