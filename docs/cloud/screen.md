# The screen of a workspace

Code: the runner's part `apps/cloud-runner/src/screen/`, the channels in `packages/server-core/src/handlers/rpc/screen.ts`,
what both sides share in `packages/protocol/src/screen.ts`, the X server's start `apps/cloud-runner/bin/screen`, the
window manager's look `infra/runner/screen/`. Behind the switch `cloud.desktop_screen` (MCH-7, #2332), which is off until
the owner opens it.

A web page is looked at in the [browser](browser-and-terminal.md), an app for Android on a [phone](phone-apps.md). A program that is no web page (a till in Java, a tool
in GTK or Qt, an Electron app, LibreOffice) opens windows, and a workspace has one screen for them. Everybody in the
workspace shares it, as they share the files.

## Starting a program on it

Nothing has to be set up. A command in a terminal, a dev server, a workflow's step and an agent's Bash command find
`DISPLAY=:0`, so `./gradlew run`, `python till.py` or `npx electron .` opens its window there. The screen itself starts with
the first window, in a fifth of a second, and takes about 60 MB of the workspace's memory. Until then nothing of it runs:
`bin/screen` only holds the X server's socket and becomes the server when the first program connects.

- **Memory.** A workspace of size `medium` (4 GB) or larger has a screen. In a smaller one the panel says so, and programs
  find no display.
- **Size.** 1440 × 900, or 1280 × 800, 1680 × 1050 or 1920 × 1080 by choice, also while programs run.
- **The end.** Ten minutes after its last use the screen ends, and with it the programs on it. Use is somebody who looks at
  it, an input, an agent's action, a film, and a window that opens, closes or moves. A program that computes without a
  window is not on the screen and goes on.
- **Settings of programs** are kept in `~/.local/config` (`XDG_CONFIG_HOME`), because commands cannot write the home folder's
  own `.config`, which the runner reads.
- **No session bus.** A program that needs D-Bus starts with `dbus-run-session <program>`. The image has no `dbus-launch`: it
  would hold every program up for seconds.
- **Terminals that were open** when the switch was turned on do not know the screen; a new one does.

Checked in the image with Java (Swing), GTK 3, Qt 6, Electron and LibreOffice, each as its makers publish it, and with
Tk in the image's own Python.

## Who drives it

The rules are the Browser panel's:

- Everybody in the workspace sees the picture. An editor takes it over with **Take over** and has it until they press
  **Give back**, close the panel, write to the chat whose agent used it, or do nothing for 10 minutes.
- While a person has it, an agent's actions on the screen wait, and everybody else's input is refused.
- Only the workspace's owner takes it from another member. Viewers only watch.
- What was copied or marked on the screen comes to the person's own clipboard with **Copy text**, and what they paste goes
  to the program that has the keyboard. Both only for the person who may drive it.
- While somebody's connection is away, the panel says so over the last picture, and what they click or type then goes nowhere,
  also not later. They still have the screen when they are back.

## The screen of a thread's own machine

A thread that works on [a machine of its own](workspace-machines.md#a-machine-for-each-thread) has the screen of that machine, and the
workspace keeps its own. The panel beside such a thread's chat shows the thread's, says so under the picture, and opens by itself when the
thread's agent begins to use it. Whoever comes later, or closed it, opens it with **Screen** on the card **Its own machine** above the
chat. Who may watch and who may drive is the same as above, and the thread's agent waits while a person has it.

- **The size of the machine.** A screen needs 4 GB there as well. A thread on a machine of size Small is told to choose Medium or larger
  under **Threads work on**.
- **The machine sleeps** when the thread is done or has to wait, and its screen ends with it. The panel says that it sleeps. To look does not
  wake it; **Start** does, for an editor, and takes up to a minute. The programs that were on it have to be started again.
- **A resolved thread**, or one whose machine was deleted, has no screen any more, and nothing starts a machine for it.

How it goes: each call of the panel names the chat beside which it stands, and the workspace hands it on to the thread's machine as it does
with the files, the browser and the terminal (`THERE` in `packages/server-core/src/threads/far/router.ts`). The machine's state comes back as
`screen:thread-state-changed` with the thread and its chats, so no page takes it for the workspace's.

## What an agent does on it

Agents use the programs on the screen with the desktop's tool `computer_use`: the same actions, rules, blocked programs and
questions (`packages/shared/src/computer-use/`), on this screen instead of a person's computer
(`apps/cloud-runner/src/screen/computer-use-host.ts`). An agent never sees the computer of the person who writes to it.

- **On and off.** While the workspace has a screen, every chat and thread in a mode that may run commands has the tool. The
  owner turns it off for the workspace, and names programs that are always allowed or always blocked, under Settings,
  Computer use; the others see the settings there and cannot change them.
- **Questions.** Before an agent uses a program for the first time in a chat, and before it looks at the whole screen, the
  chat asks. A program's dialogs are the program's. **Allow** is for this chat. A thread that runs without a person is refused instead, unless the program is on
  the owner's list. Terminals, password managers and password windows are always refused.
- **One at a time.** A second chat's agent waits until the first one's turn ends or it has done nothing for two minutes, and
  a person who takes the screen over goes before both. After a person had it, the agent's next click is not done: it looks
  first, since the windows may have moved.
- **The film.** `start_film` and `stop_film` keep what the programs show as a WebM film without the time in which nothing
  moves, and a picture for each step (`film.ts`, with the browser's film recorder of `packages/browser-host`). They are
  files of the chat, in `screen-films/`, and stand under the answer with the steps in words. What a person does in between
  is not in the film. A film that still runs when the turn ends is not kept.
- **In a thread's report.** A cloud run whose `.nexgile/start.json` (or whose agent) says `"kind": "window"` starts the
  program apart from the agent that built it, waits for its window, and lets another agent try each "Done when" line on the
  screen ([run-in-cloud.md](../specs/run-in-cloud.md)). That agent has `computer_use` and no browser, may use the programs
  whose windows opened since the start and no others, and is asked nothing: `tryOutScreen` in
  `packages/server-core/src/sessions/session-manager/computer-use.ts`. Its film and the picture of each line go into the run's
  report, as those of a web page do.

## How the picture comes

Xvfb keeps its pixels in a file that only the runner reads. While somebody watches, the runner looks at it ten times a
second, and at once after an input, and sends a JPEG of at most 1280 × 800 when something changed; each watcher gets the
next one after it has drawn the last (`BrowserLiveView`, as for a browser). From a click to the changed picture 95 of 100
take less than 100 ms on the runner's own machine.

The runner has its own connection to the X server for the mouse, the keyboard, the windows and the clipboard
(`x11.ts`, `driver.ts`): the server's XTEST input is what a real mouse and keyboard would send, so programs cannot tell them
apart. The screen's keyboard is a US one. A character that it lacks gets a key of its own for a moment, and text with
several of them is pasted.

## What a command can reach

- A command's sandbox has the socket's folder read-only: it can open windows, and it cannot take the socket away.
- The X server and the window manager run in a sandbox of their own, without network, without the workspace's secrets and
  without its files. Commands do not see their processes, and the file with the picture is hidden from them.
- Programs on one screen can see each other, as on every X11 screen: a program that a member starts could read what is
  typed into another. They all run in the same workspace, for the same people.
- A chat that is kept apart from the others (the Specs agent's) does not get the screen.

## Operating it

The runner's log has `screen.started` (`ms`, `width`, `height`), `screen.ended` (`result`: `unused`, `stopped`, `failed`,
`not_started`, `not_offered`), `screen.window_manager`, `screen.picture`, `screen.film` (`result`, `seconds`, `bytes`) and
`screen.takeover` (`result`, `holderSub`); never what was typed or copied. A server that fails three times in a row is not started again by programs, only by a person's
**Start**. How to turn it off: [kill-switches.md](../runbooks/kill-switches.md#clouddesktop_screen).

The container test is `infra/runner/screen-smoke.ts`; its first lines say how to run it. In the browser, against real
workspaces: `apps/web/e2e/screen-panel.e2e.ts` (the panel and the agent), `thread-screen.e2e.ts` (a thread on a machine of its own), `screen-recovery.e2e.ts` (a connection, a screen, a
runner that goes away) and `screen-real.nightly.e2e.ts` (a real model repairs a label and shows the film).
