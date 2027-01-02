# The agent in other editors: `nexgile acp`

Somebody who has worked in one editor for years does not have to leave it. `nexgile acp` brings the agent into the chat
panel of that editor, through the **Agent Client Protocol** (ACP), an open protocol that several editors speak. It is
the same agent with the same chats, rights, limits and audit log as in the desktop app and in the terminal. Issue CLI-3
(#2372) built it, on top of the terminal program (CLI-1, #2370).

- [Which editors](#which-editors) · [Set it up](#set-it-up) · [What you can do there](#what-you-can-do-there)
- [What an editor cannot show](#what-an-editor-cannot-show) · [When something does not work](#when-something-does-not-work)
- [For whoever looks after it](#for-whoever-looks-after-it) · [How it is tested](#how-it-is-tested)

> **Where it was tried so far.** By hand on 1 January 2027, on Linux, with the real program, the real engine and a made-up
> model: in **Zed 1.33.0** (also with the Claude engine), in **Emacs 29.3** (package `agent-shell` 1.1.21), in
> **Neovim 0.13** (plugin CodeCompanion) and in **VS Code 1.151.1** (extension *ACP Client* 0.2.0, with the Claude
> engine). In the tests: with an editor that they make up, which refuses every message that is not in the published schema. Nobody has used it from a JetBrains
> program or Xcode yet: those steps come from their guides, and doing them once is on the list of #2294. The cloud
> commands of the program are behind the switch `cloud.terminal_program`, which is **off** by default
> ([feature flags](../cloud/feature-flags.md)).

![Zed with the agent at the left: what it read, the change as a difference, and the question whether npm test may run, with four answers. At the right the file with the change in it](assets/acp-zed.webp)

## Which editors

Each editor starts a command and speaks the protocol with it. The words in its settings change with its versions; its own
guide is the one that counts.

| Editor | Where a command is entered | Its guide |
|---|---|---|
| Zed | Agent Settings → External Agents → Add Agent → Add Custom Agent | [External agents](https://zed.dev/docs/ai/external-agents) |
| JetBrains (IntelliJ IDEA, PyCharm, GoLand, …) with AI Assistant | AI Chat → ⋯ → Add Custom Agent, which opens `~/.jetbrains/acp.json`. Not for projects in WSL | [Agent Client Protocol](https://www.jetbrains.com/help/ai-assistant/acp.html) |
| Xcode 27 or later | Settings → Intelligence → Agents → Add an Agent | [Coding intelligence](https://developer.apple.com/documentation/xcode/setting-up-coding-intelligence) |
| Emacs 29 or later | the package `agent-shell`, see below | [agent-shell](https://github.com/xenodium/agent-shell) |
| Neovim | the plugin CodeCompanion, see below | [CodeCompanion](https://codecompanion.olimorris.dev) |
| VS Code | the extension *ACP Client*, see below. It is made by neither Microsoft nor us | [ACP Client](https://open-vsx.org/extension/formulahendry/acp-client) |
| Others | the protocol keeps a [list of clients](https://agentclientprotocol.com/get-started/clients) | that of the plugin |

## Set it up

1. [Install the terminal program](README.md#install-it) and set a model up with `nexgile login`. `nexgile doctor` says
   whether everything is there.
2. Enter the command in the editor. Give the full path when the editor does not find `nexgile`, which happens to
   programs that were started from the dock or the menu of a desktop (`which nexgile` says it, on Windows
   `where nexgile`).

   Zed, in its `settings.json`:

   ```json
   {
     "agent_servers": {
       "Nexgile": { "type": "custom", "command": "nexgile", "args": ["acp"], "env": {} }
     }
   }
   ```

   JetBrains, in `~/.jetbrains/acp.json`:

   ```json
   {
     "agent_servers": {
       "Nexgile": { "command": "nexgile", "args": ["acp"], "env": {} }
     }
   }
   ```

   Emacs, in its init file, then `M-x nexgile`:

   ```elisp
   (defun nexgile ()
     (interactive)
     (agent-shell-start
      :config (agent-shell-make-agent-config
               :identifier 'nexgile :mode-line-name "Nexgile" :buffer-name "Nexgile"
               :shell-prompt "Nexgile> " :shell-prompt-regexp "Nexgile> "
               :client-maker (lambda (buffer)
                               (acp-make-client :command "nexgile" :command-params '("acp") :context-buffer buffer)))))
   ```

   VS Code, in its `settings.json`, with the extension *ACP Client*:

   ```json
   {
     "acp.agents": {
       "Nexgile": { "command": "nexgile", "args": ["acp"], "env": {} }
     }
   }
   ```

   Neovim, in the set-up of CodeCompanion, then `:CodeCompanionChat adapter=nexgile`:

   ```lua
   require('codecompanion').setup({
     adapters = { acp = { nexgile = function()
       return {
         name = 'nexgile', formatted_name = 'Nexgile', type = 'acp',
         roles = { llm = 'assistant', user = 'user' },
         opts = { vision = true },
         commands = { default = { 'nexgile', 'acp' } },
         defaults = { mcpServers = {}, timeout = 20000 },
         parameters = {
           protocolVersion = 1,
           clientCapabilities = { fs = { readTextFile = true, writeTextFile = true } },
           clientInfo = { name = 'CodeCompanion.nvim', version = '1.0.0' },
         },
         handlers = {
           lifecycle = { setup = function() return true end, auth = function() return true end },
           request = { build_messages = require('codecompanion.adapters.acp.helpers').build_messages },
         },
       }
     end } },
     interactions = { chat = { adapter = 'nexgile' } },
   })
   ```

3. Open a folder, choose **Nexgile** in the chat panel, and write what should be done. In Zed that is the **+** of the
   agent panel (Ctrl+Shift+/, on a Mac Cmd+Shift+/), under **External Agents**; your earlier chats are under **⋯ → Toggle
   Threads Sidebar**.

Options of `nexgile` go behind `acp`: `["acp", "--mode", "plan"]` begins each chat with reading only, `--model`,
`--effort` and `--max-cost` work as in the terminal ([all options](README.md)).

## What you can do there

- **Work on a text that you have not saved.** Where the editor lets an agent read and write its files, the agent sees a
  file as it stands in the editor. Before it changes that file the editor saves it, and then the editor makes the change,
  so that you can take it back there. What you typed is never written over: if you and a command of the agent changed the
  same file, yours stays and the agent is told.
- **See each step** with what was read, run or found, and each **change as a difference** of the whole file. A task in the
  background says so, and what it does at the moment.
- **Watch a command while it runs**, in a terminal of the editor where it has some. Closing that terminal, or Ctrl+C in it,
  stops the command, and the agent is told that it was you.
- **Allow one command and refuse another.** The question shows the whole command or the whole change. *Always* covers
  what the question says and nothing else, as in the app.
- **Answer questions.** Where the editor shows forms, the questions of the agent and of a source are a form. Elsewhere a
  choice comes as buttons, and what needs words is asked in the chat: what you write next is the answer.
- **Read a plan and decide.** Yes goes on with it. No asks what should change, and your next message says it.
- **Send pictures, files and parts of files** with the `@` of the editor.
- **Use our commands.** Type `/` for the list: the commands of the terminal, your skills and your own commands. What the
  editor does itself (a new chat, the model, the mode, the list of chats, copying) is left to it.
- **Use the servers (MCP) that you entered in the editor.** The chat has their tools as long as the editor is open, beside
  the sources of the app. They are asked about like every other tool. One that does not start, or that your
  organisation does not allow, is named in the chat, and the chat works without it.
- **Choose the mode, the model and the effort** in the editor's own lists. A mode that your organisation does not allow is
  refused, and the editor goes back to the one that holds.
- **Stop** the work at any time.
- **Go on elsewhere.** The chats of the editor, the desktop app and the terminal are the same. What you began in the
  editor is in the app's list afterwards, `nexgile resume` opens it in a terminal, and the editor lists and opens chats
  that began elsewhere. Two of them may look at one chat at the same time: a question that was answered in one goes away
  in the other.

When you close the editor, its work ends with it, a command that runs too. The chat stays, and you go on when you like.
A chat in which nobody wrote anything is not kept. When the program or the computer stops in the middle of the work, open
the chat again: what was done stands there, and a message that the agent did not get to read goes along with your next one.

## What an editor cannot show

The protocol carries texts, differences, pictures, steps, lists and questions. For what has no place in it, the agent
sends a **link** that opens the thing in the Nexgile app: a creation (an artifact), a film of a browser, a chat that the
agent began beside this one.

An editor also cannot take back what it has shown. When somebody takes the chat back to an earlier message, or deletes it in
the app, the editor says so; open the chat again there to see it as it is now.

**Keys are never asked for in an editor**, because the protocol would carry them in plain text through a program that is not
ours. When a source needs a key, the agent says which one, and where to type it: in the app, or with
`nexgile resume <chat>` in a terminal. A sign-in at a source opens its page in your browser.

## When something does not work

| What you see | What to do |
|---|---|
| "No AI model is set up …" | `nexgile login` in a terminal, then send the message again. The editor does not need a restart |
| The editor says that the agent ended, or cannot find it | The full path of `nexgile` as `command`; on Windows also try the path of `nexgile.exe` |
| The agent asks whether you trust the folder | Yes lets it use what the folder itself brings: hooks, servers, instructions. No works without them |
| A mode jumps back, a model is not in the list, a server of yours is not there | Your organisation does not allow it. The chat names the server |
| Emacs asks "… has changed on file. Reload?" | A command, a formatter or the Claude engine wrote a file that you have open. Yes reads it again. `(global-auto-revert-mode 1)` in the init file does it by itself |
| VS Code: "Your editor still shows an older text of …" | The extension writes the file, and leaves a window with unsaved text as it was. The file has both, what you typed and the change. Run **File: Revert File** before you type on, or the change is lost when you save |
| VS Code: a question names only the file | The extension shows one line of a question and no difference. Say No when you want to see the change first, or look at it afterwards under Source Control |
| Neovim: the agent does not see what you just typed | CodeCompanion gives it the text on the disk. Save first (`:w`) |
| Neovim: *Always accept* at a command | CodeCompanion has words of its own for the answers. Here it means "Yes, and switch to auto mode" |
| Something else | `/doctor` in the chat. The editor keeps what the program says: in Zed `dev: open acp logs`, in JetBrains ⋯ → Get ACP Logs |

## For whoever looks after it

- **Version.** Version **1** of the protocol ([overview](https://agentclientprotocol.com/protocol/v1/overview),
  [schema](https://agentclientprotocol.com/protocol/v1/schema), [source](https://github.com/agentclientprotocol/agent-client-protocol)).
  An editor that asks for another version is answered with 1, and decides itself.
- **Transport.** JSON-RPC 2.0, one message a line, over the standard input and output. Nothing else goes to the standard
  output. Words for the log go to the error output and hold nothing that a person wrote.
- **Methods.** `initialize`, `authenticate`, `session/new`, `load`, `resume`, `list`, `close`, `set_title`, `prompt`,
  `cancel`, `set_mode`, `set_config_option`, and `$/cancel_request` in both directions. Asked of the editor, and only
  where it says that it can: `session/request_permission`, `elicitation/create`, `fs/read_text_file`,
  `fs/write_text_file`, `terminal/create`, `wait_for_exit`, `release`.
- **One folder for a chat.** More folders, or instructions of the editor for the agent, are refused with a sentence.
- **No new door.** The program uses the same engine over the same channels as the terminal. Rights, approvals, limits,
  rules of the organisation and the audit log are held in the engine, so an editor that answers wrongly changes nothing:
  an answer that is not one of those offered counts as no, and an editor cannot raise a mode over what is allowed.
- **Servers of the editor** (`mcpServers`): commands, and addresses that speak "streamable HTTP"; the older SSE is not
  offered. They are called `editor-<name>`, so that none passes for a source or a server of the app. The list of servers
  that the organisation allows, the rules of the chat, *Enable MCP Servers* and the switch for servers of this computer
  hold for them, when they start and at each call. What the editor sends of them (commands, environment, headers) is
  kept in memory only.
- **Who writes a file.** Our own engine gives the new text of a file to the editor, and looks at the disk afterwards: where
  the editor did not write it, the engine does. New files, files that are not UTF-8, and what the Claude engine or a
  command changes go to the disk first, and the editor gets the text then. Rights, the question, the way back and the
  review of a change are the same in both.
- **The terminals of the editor only show.** A command of the agent runs where it always does, as a child of the engine, with
  its sandbox, its time limit and its environment. What it writes also goes into a folder of its own under `/tmp` that
  only this person can read (`nexgile-command-…`, gone a few seconds after the turn), and the terminal runs a small
  script that shows it. So no command runs twice, whatever an editor does with a command line, and its text is never part
  of that line. Shown as text in the step instead, as without terminals: commands on Windows, commands in the background,
  longer ones than 32,000 signs, a sandbox that cannot write to that folder, chats under the organisation's rules for
  messages, and with the Claude engine chats that have secrets whose values are taken out of each answer.
- **Trust.** The question about a folder comes with the first message. The option `--trust` or `NEXGILE_ACP_TRUST=1` in the
  environment answers it with yes, for computers without a person.

## How it is tested

- `apps/terminal/test/acp.test.ts`: the program against a made-up engine and the strict editor
  (`test/support/acp/editor.ts`), which checks each message in both directions against the published schema
  (`test/support/acp/schema.json`), refuses fields that the schema does not know, and refuses what the protocol forbids
  in words, such as a question that the editor did not say it can show.
- `apps/terminal/test/acp-every-event.test.ts`: every kind of event, step and stored message of the engine, and what an
  editor shows of it, or why it shows nothing. A new kind does not pass the typecheck before it has its line there.
- `apps/terminal/test/e2e/acp-controls.e2e.ts`: the program and the engine as they are, one test for each control: the
  sign-in, the rules of the organisation (the highest mode, models, servers), the approvals, the limit for the cost, and
  the record for the audit. Each fails when its control is taken out.
- `apps/terminal/test/e2e/acp-killed.e2e.ts`: the program, its engine or both are killed at a random moment, 30 times:
  nothing is done twice or lost, and the chat goes on. `NEXGILE_KILL_SEED` repeats a run, `NEXGILE_KILL_RUNS` makes it
  shorter.
- `apps/terminal/test/e2e/acp.e2e.ts`: the program and the engine as they are, with a made-up model: a text that is not
  saved, questions, commands in terminals, a stop, an editor that is closed in the middle of a command, two chats, no
  model; the texts and the terminals also with the Claude engine.
- `apps/electron/e2e/terminal-program.e2e.ts`: a chat that began in another editor, beside the real desktop app and in it
  afterwards.
- `packages/shared/src/agent/editor/__tests__/`: both engines around a call, and the commands for the terminals in real
  shells.
- By hand, in the four editors that the box at the top names. What no made-up editor had shown was repaired after that, and
  the made-up one does the same now: a terminal that a step names after its release; a file that somebody else wrote while
  the editor has it open; a file that a model names twice in one call; a plan that waited for a program that is not there;
  a tick that went away when somebody also wrote words; a message in the wrong place of a chat that is opened again; a Stop
  after which the model was asked once more, and one that came before the work had begun; an editor that writes a file and
  keeps its old text in the window; an editor that joins all texts of an answer. JetBrains and Xcode: #2294.
