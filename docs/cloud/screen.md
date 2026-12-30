# The screen of a workspace

Code: the runner's part `apps/cloud-runner/src/screen/`, the channels in `packages/server-core/src/handlers/rpc/screen.ts`,
what both sides share in `packages/protocol/src/screen.ts`, the X server's start `apps/cloud-runner/bin/screen`, the
window manager's look `infra/runner/screen/`. Behind the switch `cloud.desktop_screen` (MCH-7, #2332), which is off until
the owner opens it.

A web page is looked at in the [browser](browser-and-terminal.md). A program that is no web page (a till in Java, a tool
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

Checked in the image with Java (Swing), GTK 3, Qt 6, Electron and LibreOffice, each as its makers publish it.

## Who drives it

The rules are the Browser panel's:

- Everybody in the workspace sees the picture. An editor takes it over with **Take over** and has it until they press
  **Give back**, close the panel, write to the chat whose agent used it, or do nothing for 10 minutes.
- While a person has it, an agent's actions on the screen wait, and everybody else's input is refused.
- Only the workspace's owner takes it from another member. Viewers only watch.
- What was copied or marked on the screen comes to the person's own clipboard with **Copy text**, and what they paste goes
  to the program that has the keyboard. Both only for the person who may drive it.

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
`not_started`, `not_offered`), `screen.window_manager`, `screen.picture` and `screen.takeover` (`result`, `holderSub`); never
what was typed or copied. A server that fails three times in a row is not started again by programs, only by a person's
**Start**. How to turn it off: [kill-switches.md](../runbooks/kill-switches.md#clouddesktop_screen).

The container test is `infra/runner/screen-smoke.ts`; its first lines say how to run it.
