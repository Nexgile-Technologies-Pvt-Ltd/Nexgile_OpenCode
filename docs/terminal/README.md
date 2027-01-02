# nexgile, the program for the terminal

`nexgile` is the agent of the desktop app without its window: a chat in the terminal of your computer, also over SSH, and `nexgile -p "task"` for
scripts and build servers. It works on the files of a folder with the AI model that you choose. Issue CLI-1 (#2370) built it.

It has the same chats, keys, settings, rules, skills, hooks and sources as the desktop app, because both use the same engine and the same files. You can
begin a chat in the terminal, go on in the app, and come back. You do not need the app to use it, and you do not need an account of Nexgile Cloud.

- [Install it](#install-it) · [The first start](#the-first-start) · [The chat](#the-chat) · [Without a screen: `nexgile -p`](#without-a-screen-nexgile--p)
- [The other commands](#the-other-commands) · [Keys and the sign-in](#keys-and-the-sign-in) · [What the agent may do](#what-the-agent-may-do)
- [Update, the way back, and removing it](#update-the-way-back-and-removing-it) · [In a container](#in-a-container) · [When something is wrong](#when-something-is-wrong)
- [Threads in the cloud: `nexgile cloud`](cloud.md), also from a build server
- [A number out of the company map: `nexgile data`](data.md), also as JSON and for a spreadsheet
- [The agent in other editors: `nexgile acp`](acp.md), through the open Agent Client Protocol (Zed, JetBrains, Xcode, Neovim …)
- For people who work on it: [How it works](#how-it-works) · [The files of a release](#the-files-of-a-release) · [How it is tested](#how-it-is-tested)

> **Until the first release that has it, the addresses below answer nothing.** Whoever has this repository builds the program with
> `bun apps/terminal/scripts/build.ts`, or runs it from its source with `bun apps/terminal/src/main.ts`.
>
> **Where it was tried so far:** on Linux with a real model, by hand. On macOS by GitHub's machine with a scripted model, without a person and without a saved key: the Keychain was
> tried with a made-up one only. On Windows the tests of its parts ran on Linux, and the program itself was not started yet. The sign-in to the cloud was tried with a cloud on the same
> computer. The steps for the real ones are in #2294.

## Install it

macOS and Linux:

```sh
curl -fsSL https://code.nexgile.com/install-terminal.sh | sh
```

Windows, in PowerShell:

```powershell
irm https://code.nexgile.com/install-terminal.ps1 | iex
```

The script finds the file for your computer, holds it against the list of checksums of the release, unpacks it into the folder of your user and starts it
once to see that it works. It needs no rights of an administrator. It changes no file of your shell: where the shell does not know the folder of the
command yet, it prints the line that you can add.

| | macOS, Linux | Windows |
|---|---|---|
| The versions | `~/.local/share/nexgile/versions/<version>` | `%LOCALAPPDATA%\Programs\nexgile\versions\<version>` |
| The command | `~/.local/bin/nexgile` | `%LOCALAPPDATA%\Programs\nexgile\current\bin`, which goes into the PATH of your user |
| Another place | `NEXGILE_INSTALL_DIR`, `NEXGILE_BIN_DIR` | `NEXGILE_INSTALL_DIR` |

It runs on x64 and arm64, on macOS, on Windows 10 and later, and on Linux with glibc (Debian, Ubuntu, Fedora and others, not Alpine). It needs about
1.5 GB on the disk while it is installed, and 950 MB after that. `NEXGILE_VERSION=<version>` installs a version that you name.

Packages for Homebrew, winget and npm are made with each release; the owner decides when they are published
([release.md](../release.md#the-program-for-the-terminal-in-package-managers)).

## The first start

```sh
cd ~/shop-demo
nexgile
```

1. **The model.** Without a key the program asks for one, or takes the one that stands in the environment (such as `ANTHROPIC_API_KEY`). A model that the
   desktop app uses is there already. `nexgile login` does the same at any time.
2. **Trust.** In a folder that is new to you the program asks whether you trust it. Until you say yes, the hooks, sources, skills and instructions
   that the folder brings do not run and are not read. Its hooks, and the sources that its files declare (such as `.mcp.json`), are then shown with all that they run,
   and each runs only after your yes. When one of them is changed, that yes is over, and the program says so. `/trust` shows what runs and takes it back.
3. **Write a message** and press Enter.

## The chat

```text
~/shop-demo · main · standard, medium · Auto                 0.18 US dollars

> The voucher takes too much. Find the reason and repair it.
▸ Read 3 files
▸ Ran npm test -- voucher   1 failed
```

The first line shows the folder, the branch, the model with its effort, the mode, and what the chat has cost. Steps are folded; Ctrl+R shows them. When
the agent needs your yes it says what for, and shows a change to a file line by line before it is made.

| Key | |
|---|---|
| Enter | send. While the agent works, the message waits for its turn |
| Shift+Enter, Alt+Enter, Ctrl+J, or `\` at the end of a line | a new line |
| Esc | stop the agent, or go back |
| Shift+Tab | the next mode |
| Ctrl+R | show or fold the steps |
| Up, Down | what you wrote before |
| Page Up, Page Down, the wheel | look through the chat |
| Ctrl+C | empty the box; then stop the agent; then, or twice when nothing works: leave |
| Ctrl+D | leave |
| Ctrl+Z | back to the shell; `fg` goes on |
| Ctrl+L | draw the screen again |

`@` finds a file of the folder. `/` lists the commands, together with your skills and the commands of the folder: `/model`, `/mode`, `/effort`, `/new`, `/resume`,
`/rewind` (back to before a message, with the files), `/limit` (what the chat has cost, and where it stops), `/sources`, `/trust`, `/rename`, `/copy`, `/doctor`, `/help`,
`/quit`, and the ones of the app such as `/compact`.

`nexgile --continue` goes on with the newest chat of the folder. `--model`, `--mode`, `--effort`, `--max-cost` and `--source` are then for that chat too, before
anything is sent to it.

**When you leave, the chat stays.** An agent that still works goes on without the window, and `nexgile resume` shows you where it is. A message that you
wrote while the engine was away stays in the box or waits, and goes out when the engine answers again.

**A small window, no colours, a screen reader.** The chat works from 40 columns. It asks the terminal whether its background is dark or light. `NO_COLOR=1` turns
colours off. `--plain`, or a terminal that cannot place its cursor (`TERM=dumb`), writes plain lines one after the other, and questions are answered
with a number. A screen reader reads that well.

## Without a screen: `nexgile -p`

```sh
git log -20 | nexgile -p "Write the notes for this version" --json > notes.json
echo $?
```

What comes through the pipe goes along with the task: a short text in the message, a long one (up to 50 MB) as a file that the agent reads. The answer goes
to the output. What the agent does, and every warning, goes to the error output.

Nobody can be asked here, so what would need a yes is refused and the agent is told. Choose with `--mode` what it may do.

The agent also knows that its last message is the output. Asked for a text (notes, a message, a review), it writes that text and nothing around it; asked for JSON, no
code fence. It names files by their path in the folder, asks nothing at the end, and ends the programs that it started. Behind a pipe it does not write the text into
a file as well, so `nexgile -p "Write the notes" > NOTES.md` is all there is to say. A model can still get one of these wrong: check what a later step depends on.

| The number at the end | |
|---|---|
| 0 | done |
| 1 | the model, the engine or the program failed |
| 2 | the call was wrong |
| 3 | a limit was reached: `--max-steps <number>` or `--max-cost <US dollars>` |
| 4 | done, but something in it was not allowed |
| 5 | no model is set up |
| 130 | stopped, with Ctrl+C or a signal |

`--json` writes one JSON object on each line. New fields may come; these keep their names:

| `type` | Fields |
|---|---|
| `start` | `chat`, `folder`, `model`, `mode` |
| `tool` | `id`, `tool`, `title`, `input` |
| `tool_end` | `id`, `ok`, `output` (its first 20,000 signs) |
| `waiting` | `message`: the model did not answer and is asked again |
| `text` | `text`: one answer of the model. In `tool` and `text`, `in` names the step of a helper that it belongs to |
| `refused` | `what`, `why` |
| `error` | `message` |
| `end` | `outcome` (`done`, `failed`, `limit`, `refused`, `stopped`), `code`, `text` (the last answer), `steps`, `refused`, `cost_usd`, `tokens`, `chat` |

The chat is kept, and `nexgile resume <chat>` opens it. `--no-save` deletes it at the end. `--no-input` does not read the pipe. `--continue` and `--resume <chat>`
go on with a chat. `--trust` trusts a folder that you did not trust before, with its hooks and sources as they are now, and says which they are: write it only where
you know what is in the folder. What is new or changed later waits for your yes all the same, in a chat or with `nexgile config trust yes`.

## The other commands

| | |
|---|---|
| `nexgile resume [chat]` | go on with a chat, by its id or a part of its name; without one you choose |
| `nexgile sessions [--all]` | the chats of this folder, or of every folder |
| `nexgile config [name] [value]` | look at `model`, `mode`, `effort`, `trust` and `sandbox`, or set one |
| `nexgile mcp list`, `add`, `remove`, `test`, `login` | the sources, such as `nexgile mcp add tickets https://example.test/mcp` or `nexgile mcp add files -- npx some-server` |
| `nexgile cloud ssh`, `forward`, `ssh-config` | a shell in a workspace of Nexgile Cloud, and its ports on this computer: [the guide](../cloud/ssh.md) |
| `nexgile login`, `logout` | the key of a provider, or [Nexgile Cloud](#keys-and-the-sign-in) |
| `nexgile setup [what…]` | takes over instructions, commands, agents, skills, hooks, sources, keys and rules of other tools, from this folder and your home folder: a look first, then what you tick ([the guide](../../packages/agent-resources/resources/docs/bring-your-setup.md)). `--out <file>` writes them for a cloud workspace, without your keys; `setup keys` asks for the keys of a source |
| `nexgile cloud` | [threads in Nexgile Cloud](cloud.md): start one with the work of this folder, watch it, answer it, and bring its change here |
| `nexgile data` | [a number out of the company map](data.md) of your organisation: `nexgile data "turnover of December by country"` |
| `nexgile acp` | the agent [inside another editor](acp.md) (Zed, JetBrains, Xcode, Neovim …), through the open Agent Client Protocol over standard input and output |
| `nexgile doctor` | looks at the files, the engine, the keys, the model, the cloud, Git, the folder, the sandbox and the terminal, and says what to do about each fault |
| `nexgile update [version]` | the newest version, or [the way back](#update-the-way-back-and-removing-it) |

`sessions`, `config`, `mcp list`, `doctor` and `update` also take `--json`. `nexgile --help` lists every option.

## Keys and the sign-in

`nexgile login` asks for the key of a provider and tries it. The key is not shown, and it is never written into your shell's history. From a script it comes through the
pipe: `printf %s "$KEY" | nexgile login anthropic`. `nexgile login --url <address> --model <name>` sets up a model server of your own.

The keys lie in `~/.nexgile-opencode/credentials.enc`, protected by the store of the system: the Keychain on macOS, Windows' own protection, the keyring of the
desktop on Linux. Where there is none (a server, a container) the file is one that only you can read. `nexgile doctor` says which of the two it is.

- macOS asks once whether the program may use the entry of the desktop app.
- Over SSH the keyring of a Linux desktop can be locked. Open it on the screen of the computer, or give the terminal its own keys with
  `NEXGILE_CREDENTIAL_STORE=file` (this moves the keys into the file) or another folder in `NEXGILE_CONFIG_DIR`.

**What the agent's commands see of your shell.** They get the variables of the terminal that you use `nexgile` from, as your own commands do, except for those that
say which model answers (`CLAUDE…`, `ANTHROPIC_…`). Two things keep keys out of the chat, its file, the provider of the model and the log of
a build server:

- A key that `nexgile -p` took from the environment for the model, such as `DEEPSEEK_API_KEY`, is not given to the commands. When a command of your project needs one
  itself, set it under another name too.
- What a command prints is shown with `[secret NPM_TOKEN]` in the place of the value, for each variable whose name or value says that it is a secret: `…_TOKEN`,
  `…_PASSWORD`, `…_API_KEY`, a private key, an address with a password in it. The command itself has the real value, so a sign-in to a registry works.

This is against accidents, not against a command that wants to take a key away: it can write a value in another form or read it from another program of yours. Give a
build server no more keys than its task needs, and let commands run in the sandbox (`nexgile config sandbox`).

`nexgile login cloud` signs in to Nexgile Cloud with a code: it shows an address and a code, and you open the address in any browser, also on your phone, look
at the code and say yes. `nexgile login cloud <address>` takes the cloud of your own company. Its administrator turns the page on with the switch
`cloud.terminal_program`. The sign-in is the one of the desktop app on this computer: both use it, and `nexgile logout` ends it for both.

## What the agent may do

The modes are those of the app: `plan` (only look), `manual` (ask before each change and command), `edits` (files yes, commands ask), `auto` (a check decides what needs you)
and `bypass` (everything, without asking). The rules for commands, the sandbox, the limits, your organisation's settings and the record of what was done are the
app's own, in the same engine: the program has no way around any of them. Where commands run in a sandbox, `nexgile config sandbox` says so and turns it on.

What a model, a file, a command or a server wrote never steers your terminal: signs that would move the cursor, hide text, write your clipboard or turn a line around are
taken out of what you read. In what you are asked to allow they are written out instead, such as `\u{202e}`, so that you say yes to what runs. The answer of `nexgile -p`
goes into a pipe as it is.

When an agent runs `nexgile` itself, you are asked each time, except in `bypass`: with it the agent could trust a folder, choose a mode for itself or start
another agent. What only shows something (`nexgile sessions`, `doctor`, `config`, `mcp list`) does not ask.

## Update, the way back, and removing it

```sh
nexgile update --check     # only look
nexgile update             # the newest version
nexgile update 0.16.0      # this one, also when it is older
```

The new version is checked against the signed list of the release (the same key as for the app), unpacked beside the old one and started once before it takes its place. So a
download that breaks off changes nothing. The version before stays on the disk, and going back to it needs no download. An agent that works at that moment goes
on with the version that it began with. Chats, keys and settings are not touched.

Homebrew and winget update what they installed; `nexgile update` says so there. An organisation that installs versions itself (`appUpdates: off` in its
managed settings) turns the command off.

To remove the program, delete `~/.local/share/nexgile` and `~/.local/bin/nexgile` (Windows: the folder `nexgile` in `%LOCALAPPDATA%\Programs`, and its entry in the PATH). Chats,
keys and settings stay in `~/.nexgile-opencode`, which belongs to the desktop app as well.

## In a container

`nexgile -p` needs no terminal, no home folder and no system that can be written: it takes `/tmp`, `/dev/shm` or another folder that it may write, for this run only,
and says so. Give it a key in the environment; the agent's commands do not get that one ([why](#keys-and-the-sign-in)):

```sh
docker run --rm --read-only --tmpfs /tmp -e ANTHROPIC_API_KEY -v "$PWD:/work" -w /work <your image> nexgile -p "Repair the failing test" --mode auto --trust
```

Each run in a new container meets the folder for the first time. Without `--trust` the agent still reads and changes files, but commands that would need a question
are refused, and the hooks, sources, skills and instructions of the folder stay off. Write it only for a folder whose content you know.

To keep the chats, name a folder that stays with `NEXGILE_CONFIG_DIR`. The image needs glibc and the certificates of the usual authorities (`ca-certificates`).

## When something is wrong

`nexgile doctor` first: each line says what is broken and what to do.

| | |
|---|---|
| The engine does not start | its record is `~/.nexgile-opencode/logs/terminal-engine.log`; `nexgile doctor` names the file |
| "This program is older than the desktop app that runs" | the two are of versions that do not understand each other: `nexgile update` |
| "They could not be taken over" | the chats of a desktop app from before its new name could not be copied; the line says why, and [what to do](../desktop/files-that-break.md#when-an-earlier-version-is-taken-over) |
| The keys are locked | [Keys and the sign-in](#keys-and-the-sign-in) |
| Shift+Enter sends | the terminal does not tell it from Enter: use Alt+Enter, Ctrl+J, or `\` at the end of the line |
| The screen looks broken | Ctrl+L. If it stays so, `--plain`, and please write an issue with the name of the terminal |

## How it works

**One engine for each computer** ([ADR 0054](../adr/0054-one-engine-per-computer.md)). One process at a time writes the chats: the one that holds
`<config>/.server.lock`. It says in `<config>/.nexgile-engine/here.json` where it answers (127.0.0.1, with a token that is made anew at each start; only the person can
read the file). `nexgile` is a client of it.

- The app is open: `nexgile` uses the app's engine.
- Nothing runs: `nexgile` starts an engine as a process of its own. It ends 30 seconds after its last client is gone and no chat works. First it is no longer found, and a second later it looks once more: whoever was on the way to it keeps it.
- The app opens while such an engine runs: the engine makes room, and the terminal goes on as a client of the app. When a chat works there, the app asks whether to wait.
- `nexgile -p` ends its work together with itself; a chat on the screen goes on in the engine.

| Folder of `apps/terminal` | |
|---|---|
| `src/main.ts`, `args.ts`, `here.ts` | the call, and where it works |
| `src/engine/` | finds or starts the engine; the key store; what lies beside the program |
| `src/talk/`, `src/chat/` | the conversation, without any screen |
| `src/screen/`, `src/plain/`, `src/print/` | its three faces: the full screen, plain lines, `-p` |
| `src/commands/` | the other commands |
| `src/cloud/` | [`nexgile cloud`](cloud.md#how-it-works) |
| `src/data/` | [`nexgile data`](data.md#how-it-works) |
| `src/update/`, `src/npm/` | versions on this computer |
| `scripts/` | the build, the signing, the files for package managers |

## The files of a release

`bun apps/terminal/scripts/build.ts [<system>…|all]` makes `dist/terminal/nexgile-<system>.tar.gz` (`.zip` for Windows), for `darwin-arm64`, `darwin-x64`, `linux-x64`, `linux-arm64`,
`win32-x64` and `win32-arm64`. Any of them can be built on any system; `--release` also signs, which only the system itself can do for macOS and Windows. Each holds:

- `nexgile/bin/nexgile`: one file with the program, the engine and its runtime;
- `nexgile/lib/`: what the engine starts or reads beside itself: the agent, `rg`, `uv`, the commands for documents, the code graph, the reader for pictures, and the licences.

[release.md](../release.md#what-gets-published) says how they are signed and published, and how the list of checksums is checked.

## How it is tested

```sh
cd apps/terminal
bun test                                  # the drawing on a made-up terminal, the update against a made-up host, and the rest
bun test ./test/e2e/chat.e2e.ts           # the real program and its engine with a scripted model; one file for each area
bun scripts/build.ts && bun scripts/try.ts   # what a person gets: installs the archive into an empty home and tries it there
```

`NEXGILE_TERMINAL=<path of an installed nexgile>` runs the end-to-end tests with that program. `test/e2e/killed.e2e.ts` kills the program and the engine thirty times at random places;
`NEXGILE_KILL_SEED=<number>` repeats one such run. [`terminal.yml`](../../.github/workflows/terminal.yml) builds, installs and tries the program on Linux, macOS and Windows, and so does
each release before it publishes.
