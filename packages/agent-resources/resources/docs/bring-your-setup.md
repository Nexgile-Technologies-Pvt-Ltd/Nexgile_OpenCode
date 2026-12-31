# Bring your setup

You have rules, commands, agents, skills, sources and habits in the files of another tool. This page of the app reads those files,
shows what each one becomes here, and takes over what you tick. You type nothing in again.

**Screens on this page:** **Settings, Bring your setup**. In the terminal: `nexgile setup`.

## Look first

Open **Settings, Bring your setup**. It looks in the repository of the chat and in your home folder. **During the look nothing
runs, nothing is written and nothing goes over the network.** Then you see a table:

| Column | What it says |
|---|---|
| **Found** | What there is, and its names. Press it to see each thing with its file |
| **Becomes** | What it is here: instructions of the repository, your own commands, a hook that is switched off |
| **Look at this** | What you should know before you tick it |

The lines without a switch are not taken over. Beside each one stands the reason, for example that it works here already, or that we
have nothing like it.

It knows the files of Claude Code, Codex, Cursor, Gemini CLI, OpenCode and GitHub Copilot. Rules, commands, skills, agents and
sources of Kiro, Windsurf, Roo Code, Cline, Kilo Code and Junie are read too.

## Take over what is ticked

Press **Take over what is ticked**. It is written into our own files: for you, or for the repository, as it was there.

- **Your old files stay as they are.** The other tool goes on working.
- **Doing it again makes no doubles.** If a file changes there later, only that one is offered again. If you changed our copy, it stays yours.
- **What exists here is kept.** A command with the same name is not ticked. A tick puts the other one beside yours.
- **What works here keeps its name.** A command, a skill or a source that this app reads where it is, such as a command in `.claude/commands` or a source in `.mcp.json`, stays as it is and stays switched on. Another tool's command of the same name gets the tool behind its name: `/bake-gemini`. So does a command with the name of one of ours, such as `/review`.
- What belongs to the repository is in its folder `.nexgile`. Commit it, and everybody who has the repository has it.

## What you have to look at

**Hooks and commands that run something** arrive switched off. Press **Read it**: you see word for word what would run. You switch a
hook on under **Settings, Hooks**. A command or a skill that runs something while it is read waits under **Waiting for you**, until
you have read it and pressed **Let them run**.

**Keys are not taken over.** A source comes with its address or its command, and is switched off. The page asks for its keys. They go
into the store for keys and into no file. Switch the source on under **Settings, MCP Servers**.

**Permissions never become more.** A rule without limits, such as "allow everything", becomes **ask**. What would still have more
rights here than there says so, and is not ticked.

**Keys of the keyboard** are taken over in the desktop app. One that has another use here is not ticked. A tick gives it the new
use, and the action that had it loses it.

**Notes that the other tool wrote for itself** about this repository become instructions that the agent reads when a task is about
them. Notes about other repositories are left alone.

## Into a cloud workspace

A cloud workspace cannot read your computer. Open **Settings, Bring your setup** in it. What the repository has is there already.
Your home folder comes in one of three ways:

| Where you are | What to do |
|---|---|
| In the browser | Press **Choose a folder** and pick the folder of a tool, such as `.claude` or `.codex`. Or drop the folders on the page, together with single files such as `.claude.json`. The folder of a tool is often hidden: press Cmd+Shift+. in the dialog of macOS, or Ctrl+H in the one of Linux |
| In the desktop app | Open the cloud workspace in it, and press **Look on this computer too** |
| In the terminal | `nexgile setup --out my-setup.json` writes a file. Pick it with **Choose a file of the terminal program** |

**Your keys stay on your computer.** They are taken out before anything is sent, also those in the middle of a settings file. A file
with a key inside its text is not sent at all: the table names it, and says so. Chats, sign-ins and caches of the tools are not read.

In a cloud workspace everything that is not in the repository is for all who work in the workspace. Only its owner can take something
over. Everybody else sees the table. The audit log of the organisation has an entry with who took over how much, and not what stood
in it.

## In the terminal

| Command | What it does |
|---|---|
| `nexgile setup` | The table. Write a number to change its tick, `?` and a number to read it word for word, `y` to take over |
| `nexgile setup --all` | Each thing by itself, with its file and the reason |
| `nexgile setup commands hooks` | Only these kinds, hooks ticked. The id of one thing works too |
| `nexgile setup --yes` | Takes over what is ticked, without a question |
| `nexgile setup keys` | Asks for the keys of sources. In a script: `printenv LINES \| nexgile setup keys tickets`, with `NAME=value` on each line |
| `nexgile setup allow standup` | Shows what this command runs, and lets it run after a yes |
| `nexgile setup --out my-setup.json` | Writes the setup of this computer without its keys, for a cloud workspace |

`--json` gives the same for a program. It ends with 0 when it is done, 1 when something could not be taken over, 2 when the command
was wrong.

## If something does not work

| What you see | What to do |
|---|---|
| **The file has a mistake in it and cannot be read** | Repair it in the other tool, then press **Look again** |
| **It has changed since you looked** | Somebody changed the file in between. Look at it again and tick it once more |
| **The folder … cannot be written** | The folder belongs to somebody else or is read-only. Change that, then take the entry over again |
| **The disk is full** | Make room, then take the entry over again. What was taken over before stays |
| **It is too big** | One file may have 1 MB |
| **It is a link that leads out of the folder** | What lies outside is not read. Put the file itself there |
| **This workspace runs an older version** | Stop the workspace and start it again |
| The app was closed in the middle | Open the page again. What is there is known, and the rest is offered |
