# Try a package on your machine

`nexgile-agents dev` runs an [agent package](package-format.md) on your laptop. It starts the same [Runtime](runtime.md) as in production, brings the package in, and does so again each time you save a file. Ctrl+C ends everything.

## Begin

You need Node.js 22, [Bun](https://bun.com/docs/installation) 1.4.4 or later, a copy of this repository, and either Docker or a PostgreSQL 16.

```sh
(cd ~/nexgile && bun install && cd apps/agent-console && bun run build)   # once, and after each update of the repository

nexgile-agents init my-agent
cd my-agent
export NEXGILE_DEV_PROGRAM=~/nexgile/apps/agent-runtime/src/main.ts   # the Runtime in the copy of the repository
export ANTHROPIC_API_KEY=...                                          # or OPENAI_API_KEY
nexgile-agents dev
```

```
Database: Docker, postgres:16-alpine, container nexgile-dev-0a1b2c3d4e5f-database
Runtime: http://127.0.0.1:4170, the program ~/nexgile/apps/agent-runtime/src/main.ts. Its log is .nexgile/dev/runtime.log
Model: claude-haiku-5-5, with the key in ANTHROPIC_API_KEY
my-agent 0.1.0-dev.1782375600000 is active: 5 files, no findings.
Open http://127.0.0.1:4170/sign-in/development?key=...
A saved file is in use for the next run. Ctrl+C ends everything.
Type "run <test>" to start a run with the input of a test, "run" for the same again, or "answer" for what waits for a person.
> run broken-lamp
L-1: sort-letter begins with {"letterId":"L-1","letter":"The lamp arrived broken. I want my money back."}
L-1 read: claude-haiku-5-5 answered, 412 tokens in and 12 out, 0.0005 USD
L-1 read: done: {"topic":"refund"}
L-1: done, after 1.4 s, 0.0005 USD: {"topic":"refund"}
>
```

The first start downloads the image of the database, once. The link opens the [Console](console.md).

## Runs in the terminal

- **`run <test>`** starts a workflow with the `input` of a file in `tests/`. The rest of the test is not used: the model answers itself, and an action is done in the business system that your settings name. `run` alone does the same again.
- **`nexgile-agents dev --run <test>`** starts that run at once, and again after each file that you save.
- **Every run** of the folder is shown, also one that the Console, an event or the clock has started: what the model cost, what a rule decided, what an action was done with, and what came of each step. A long value is cut. The Console has all of it.
- **The same case again** begins anew here, with new actions. Everywhere else, a case that has a run keeps it.
- **An approval or a question** is shown with who is asked, and you type the answer: `yes`, `no` and why, or one field of the form after the other. An empty line leaves it open. `answer` asks again. When the output goes into a file or a pipe, nobody is asked: answer in the Console.

## Who you are

The link lets you pick one of three made-up people. They may do everything here, and have every role that the package names. The rules for one run hold all the same: whoever starts a run may not approve what it does. In the terminal, the developer starts a run, and the first of the others who may is asked for a yes. In the Console, start it as `developer@localhost`, and approve it as `colleague@localhost`, in a private window or after signing out.

Only your own machine reaches this Runtime, and every run is a test. The key in the link is random, belongs to this folder and stays the same.

## Save, and run again

- **A saved file** is checked, and in use for the next run in less than a second. Each state of the files is a version of its own, such as `0.1.0-dev.1782375600000`. A run that is open goes on with the version with which it began.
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

One model answers for every role that the package names. A budget in another currency than US dollars is counted at a rough rate, unless you write your own.

## Business systems, and more

A package names its connections, and the address of each is a matter of the place where it runs. For your machine, write them into `.nexgile-dev.yaml` beside `agent-package.yaml`. It is no part of the package. When one is missing, `dev` prints what to write.

```yaml
connections:
  # the words for each kind of connection: http.md, databases.md, mcp.md
  ledger: { kind: http, settings: { url: "http://127.0.0.1:8080", sign_in: bearer }, secret: { env: LEDGER_KEY } }
models:
  connections:
    mine: { kind: anthropic, key: { env: ANTHROPIC_API_KEY } }
  roles:
    main: { connection: mine, model: claude-haiku-5-5 }
  exchangeRates: { EUR: "1.10" }
timeZone: Europe/Berlin
```

`connections`, `content`, `timeZone` and `models.roles` mean what they mean for an area in the [settings of a Runtime](runtime.md), and `network`, `secrets`, `models.connections` and `models.exchangeRates` what they mean at its top. A path begins at this file. **Write no key into it:** `{ env: NAME }` names a variable, `{ file: ./key.txt }` a file.

When you save this file, the Runtime starts again, which takes about two seconds. With a mistake in it, the Runtime goes on with the settings of before.

## The database

- **With Docker**, `dev` starts PostgreSQL 16 in a container that only your machine reaches. The container ends with `dev`, also when somebody kills it. The data stay in a volume.
- **Without Docker**, give the name of a variable with the address of a PostgreSQL 16: `--database MY_POSTGRES`, or set `NEXGILE_DEV_DATABASE`. The person in the address must be allowed to make databases and logins. `dev` makes one of each for this folder, with a name that begins with `nexgile_dev_`, and touches nothing else there. Never give the address of a server that others need.

## Several folders at once

Each folder has a Runtime, a database, keys and a port of its own. The first takes port 4170, the next one the next that is free, and each keeps its port. You can be signed in to all of them in one browser. One folder can have only one `dev`: a second one says so and ends.

## What it keeps

Everything is in `.nexgile/dev` in the folder of the package, and in the database. Neither git nor the package has any of it.

```sh
nexgile-agents dev --forget      # deletes the runs, the database and the keys of this folder
```

A folder that you move keeps its runs. A folder that you copy begins with none.

## When it does not work

| It says | Do |
| --- | --- |
| There is no Docker on this machine | Install Docker, or use a PostgreSQL 16 with `--database` |
| Docker is installed and not started | Start Docker Desktop, or `sudo systemctl start docker` |
| Docker is here, and you may not use it | Add yourself to the group `docker`, and sign in to your system again |
| The port … is taken by another program | Give another one with `--port`, or none |
| The disk … is full | Make room. `docker system df` shows what Docker keeps |
| There is no model for the role … | Set a key, or name a model, and start again |
| The Console is not built | Run `bun run build` in `apps/agent-console` of the repository, and start again. The terminal works without it |
| The Runtime ended by itself | The reason stands beside it, and all of its log in `.nexgile/dev/runtime.log` |
