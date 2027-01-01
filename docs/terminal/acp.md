# The agent in other editors: `nexgile acp`

Some people have worked in one editor for years and will not leave it. `nexgile acp` lets the Nexgile agent work inside
those editors, through the **Agent Client Protocol** (ACP), an open protocol that several editors already speak. You
get the same agent, the same chats, the same rights and the same audit trail as in the desktop app and in the terminal,
without leaving the editor you know. Issue CLI-3 (#2372) built it, on top of the terminal program (CLI-1, #2370).

- [What it is](#what-it-is) · [Which editors](#which-editors) · [Set it up](#set-it-up) · [What the agent can do there](#what-the-agent-can-do-there)
- [What the protocol does not carry](#what-the-protocol-does-not-carry) · [For the one who runs it](#for-the-one-who-runs-it) · [How it is tested](#how-it-is-tested)

> **Where it was tried so far.** Against a made-up editor that follows the published schema strictly, in the tests of
> `apps/terminal` (`test/acp.test.ts`), on Linux. A real editor (Zed, a JetBrains program) was **not** driven by hand
> yet, and the steps below were written from each editor's own documentation, not from a run here. The screenshots and
> the by-hand run with a real editor, a real account and the desktop app belong to #2294 and are marked _pending_ until
> somebody does them. It stands behind the switch `cloud.terminal_program`, **off** by default
> ([feature flags](../cloud/feature-flags.md)); when the switch is off, nothing below is offered and every other
> command works as before.

## What it is

The [Agent Client Protocol](https://agentclientprotocol.com) is a small, open protocol: an editor (the *client*) and
an agent (us) speak **newline-delimited JSON-RPC 2.0** over the agent's standard input and output. The editor starts
`nexgile acp` as a child process, says `initialize`, opens a session, and sends the person's messages. We stream the
work back — the agent's words, each step, a change as a difference the editor shows, a plan, a question for permission —
and the editor draws it in its own chat panel.

**Version.** We speak ACP **version 1** (the integer `protocolVersion: 1`). The protocol and the list of editors that
use it are at:

- The protocol and its schema: <https://agentclientprotocol.com> (schema: <https://agentclientprotocol.com/protocol/schema>).
- The specification and the reference libraries: <https://github.com/zed-industries/agent-client-protocol>.

Standard output carries only protocol messages; logs and errors go to standard error, so the editor never sees a log
line where it expects a message.

## Which editors

These editors speak ACP and can run any ACP agent, ours included. The exact menu wording changes between versions, so
follow the editor's own "external agent" or "custom agent" help if the steps below have moved.

| Editor | How it speaks ACP |
|---|---|
| **Zed** | Built in. Add an external agent that runs a command. |
| **JetBrains** (IntelliJ, PyCharm, GoLand, …) | Through the editor's AI / external-agent setting, where the build supports it. |
| **Neovim** | Through a plugin, such as one of the community ACP plugins. |
| **Emacs, Visual Studio Code and others** | Through a community ACP client for that editor. |

## Set it up

The same in every editor: you point it at the command `nexgile acp` and, the first time, you sign in.

1. **Install the terminal program** and sign in once, so a model is set up. See [the terminal guide](README.md#install-it)
   and [Keys and the sign-in](README.md#keys-and-the-sign-in). You can check it with `nexgile doctor`.
2. **Tell the editor to run `nexgile acp`** as an external ACP agent. Give the full path to `nexgile` if it is not on
   the editor's `PATH`.
3. **Open a folder** and start a chat with the agent in the editor's own panel.

The editor, not this guide, owns the screens for step 2, so the pictures live with the by-hand run in #2294 and are
_pending_ until a real editor has been driven here.

**Sign-in.** The protocol cannot sign you in for us. If no model is set up, `initialize` still answers, but the first
prompt is refused with an `auth_required` error and one sentence: run `nexgile login` in a terminal (or set a provider
key in the environment), then try again. The editor shows that sentence.

## What the agent can do there

Everything the terminal agent does, carried into the editor:

- **Ask for a change and see the difference there.** Each step the agent takes is a *tool call* in the editor; a change
  to a file is a *diff* (old text → new text) that the editor draws inline, so you read the change before it lands.
- **Allow one command, refuse another.** When a step needs a yes, the editor shows **Allow**, **Allow and do not ask
  again**, and **Reject**. Your answer goes straight to the same approval the desktop app uses.
- **Plans.** When the agent proposes a plan, the editor shows it and asks whether to go ahead or keep planning.
- **Modes, model and effort.** The editor can switch the permission mode (Plan, Ask first, Accept edits, Auto, Bypass),
  the model, and the thinking effort, through the session's modes and options. The editor **cannot** raise the mode
  above what your organisation allows — the engine holds that line, the same as everywhere else.
- **Stop.** Cancelling in the editor stops the turn at once.
- **Load a session again.** A session opened in the editor can be opened again later — in the editor, in the terminal,
  or in the desktop app — because all three use the same engine and the same files.
- **Files you are editing.** A path you send as a mention (or a file the editor attaches) is read the same way as on
  the screen.

## What the protocol does not carry

ACP version 1 carries text, changes, steps, plans and permission. A few things our agent makes have no place in it yet:
a **creation** (an artifact), a **film** (a recording) and a **workstream**. Rather than show half of one, the agent
sends a **link** that opens it in the Nexgile app or on the web, so you lose nothing — you open the real thing in one
click.

A question that is not a permission question, a form, a hook's confirmation and a source sign-in also have no baseline
place in ACP version 1. The agent does not invent a shape the editor would misread; it leaves them out and, where one
blocks the work (a sign-in), says so in words.

## For the one who runs it

- **Transport.** `nexgile acp` reads JSON-RPC 2.0 messages, one per line, from standard input, and writes them, one per
  line, to standard output. Nothing else goes to standard output. Logs go to standard error.
- **No new door.** `acp` drives the same engine as `nexgile -p`, over the same RPC channel (`terminalProgram:shell`). It
  adds no new RPC channel and no new platform route, so it inherits every limit, right and the audit log unchanged, and
  the cloud switch `cloud.terminal_program` gates it exactly as it gates the rest of the terminal program: with the
  switch off, the cloud routes answer `403 feature_disabled`.
- **Trust.** As with `nexgile -p`, a folder stays untrusted (hooks and sources off) unless it was trusted before, or the
  editor sets the environment variable `NEXGILE_ACP_TRUST=1`.
- **Older protocol.** A client that asks for a version below 1 is answered at version 1; a client that cannot speak 1
  cannot use the agent.

## How it is tested

- **Unit and end-to-end** (`apps/terminal/test/acp.test.ts`): the JSON-RPC peer; the bridge that turns one chat's turns
  and asks into protocol updates; and the whole agent driven against a made-up engine through a made-up editor — a turn
  with a step and its words, the permission round-trip to the engine, cancel, the modes, and the refusal when no model
  is set up.
- **By hand, with a real editor** (#2294, _pending_): drive Zed and a JetBrains program, open the same session in the
  desktop app afterwards, and pull the repository's clock out at random to prove nothing is lost and nothing happens
  twice.
