# VS Code in the browser

The editor that developers know, with their extensions, on the files of a workspace and beside its chats. SHW-6 (#2344), behind the switch
`cloud.web_editor` ([kill-switches.md](../runbooks/kill-switches.md#cloudweb_editor)). Why it is built this way, and the licences of the editor and of its
store, stand in [ADR 0051](../adr/0051-vs-code-in-the-browser.md).

## How to use it

- **Open in VS Code** is in the menu of a file in a chat, of a file or folder in the tree, of a chat, a thread and the Source Control panel. Below a file in the code
  editor stands **Open this file in: VS Code in the browser**, which saves the file and goes to the line where you are.
- It opens beside the app. Drag the edge between them, or press **Fill the window** in its bar. In a narrow window one of the two is on the page, with a line that
  leads to the other.
- The first time in a workspace it is fetched (about 215 MB) and starts after about 15 seconds; from then on in about 5. In a workspace with little memory the panel
  says first what it needs, about 450 MB while it is open.
- **Alt+Shift+F6** leads out of it with the keyboard.
- Close it with **✕**. The files that were open come back when you open it again, and what you typed and did not save is there too.
- It is light or dark as the app is. The theme that you choose in it for light, and the one for dark, stay yours.
- **Your settings, keyboard shortcuts, snippets and extensions belong to you**, not to the workspace. In another workspace of the same organisation they come along; an
  extension is fetched there again from the store.
- Each person has their own editor. When two people change the same file, the second one to save is asked: VS Code compares both and overwrites nothing in silence.
- It uses the workspace's Git sign-in, in your own name where the organisation chose that ([personal sign-ins](personal-sign-ins.md)), its variables, its folders of
  threads, and the format settings of the app's code editor until you choose your own.

What does not work: extensions of the Visual Studio Marketplace that are not in Open VSX (Microsoft allows them only in its own programs), pictures of other sites in
the description of an extension, and signing in to other services through a page that calls `vscode://`.

## Who can open it

Who may change files and use the terminal of the workspace. A viewer has no menu entry and gets no address. A thread that works on
[a machine of its own](workspaces-and-runners.md) has no entry yet, because the editor runs in the workspace. The desktop app has none: there VS Code itself is one click
away. VS Code on your own computer reaches the workspace [with SSH](ssh.md): **Open in VS Code on your computer** stands below it in the same menus.

With an API token one can ask how one's editor is and close it (`GET` and `DELETE /api/v1/orgs/:orgId/workspaces/:workspaceId/editor`). Opening one needs a browser.

## For an Owner or Admin

1. **The store.** Extensions come from Open VSX (`open-vsx.org`, which sends downloads on to `openvsx.eclipsecontent.org`). Add both under **Settings, Network access**;
   the button **Extensions of VS Code (Open VSX)** does it. Without them the editor opens, says that the store is not on the list, and works with what is installed.
2. **What an extension may do** is what its person may do in a terminal of the workspace. Each extension has the licence and the author that its page names.
3. The audit log has who opened and closed an editor and in which workspace (`web_editor.opened`, `web_editor.closed`), and who deleted their settings.

## What it can reach

| | |
|---|---|
| The files of the workspace, its variables, its Git sign-in | yes, as every command |
| The hosts of the organisation's list | yes, no other |
| Apps that run in the workspace, by their port | as from a terminal |
| The runner, its token, its state | no: it runs as a command, in a sandbox where they do not exist |
| Another person's editor, their settings, their extensions | no: their folder is not in the sandbox |
| The page of the platform, your sign-in there | no: the editor has an address of its own, on another domain |

One thing remains: **a program in a workspace can change the settings of a person whose editor is open there**, because the editor keeps them in a file, as on every
computer. A setting can start a program (a formatter, a terminal profile), and settings come along into that person's next workspace of the same organisation. So open the
editor only in workspaces whose content you trust as much as your own computer. Workspace settings of a repository count only after you said in the app that you trust it.

## When it ends

- When its person closes it, or no window of it was open for 30 minutes.
- When the person may not change files there any more: an open window ends within seconds, the program with the next look, at most five minutes later.
- When the workspace stops, or the switch goes off. The panel says so.

VS Code in the browser saves a file one second after the last key. What it cannot save, because the file was changed meanwhile, or because you switched **Auto Save** off, lies on
the workspace's volume and is there at the next start.

When the workspace starts again by itself, after a failure or an update, VS Code opens again with the files that were open (it writes that down once a
minute, so a file that you opened just before may be missing). If you typed in the last seconds before
that, the page stays and says so, because those words may be in no file: copy them, then press **Open VS Code again**.

An editor in use keeps the workspace awake, as typing in a chat does; one that is only
open does not.

## Where settings are kept

In the platform's database, one row for each person and organisation, encrypted with the organisation's key (`web_editor_profiles`): the settings files (`settings.json`,
`keybindings.json`, `tasks.json`, snippets; each at most 256 KB, together at most 512 KB) and the names and versions of the extensions (at most 200). They are deleted when the person leaves the
organisation, with the organisation, and when the person asks for it: **Delete my settings** in the menu (**⋯**) of the panel. They are in the copy of a person's data that they can ask for.

Passwords that an extension keeps in VS Code's own secret store stay in that workspace and do not come along.

## Operating it

### Switch it on

1. [Previews need their address](previews.md#switch-it-on): `PLATFORM_PREVIEWS_ADDRESS`. The editor has a name below it. The switch `cloud.previews` can stay off.
2. Build the web app with `NEXGILE_WEB_PUBLIC_PREVIEWS_ADDRESS` set to the same address, so the page may show it. Without it the editor opens in a tab of its own.
3. `bun run admin flags set cloud.web_editor --enabled true --allow-org <slug> --reason "…" --operator you@example.com`, then for everybody.

A workspace whose runner is older than the feature says so, and gets the new runner at its next start.

### Settings

| Setting of platform-api | |
|---|---|
| `RUNNER_LAYERS_URL` | A mirror of the large programs that workspaces fetch, for an installation that does not reach GitHub, or Google for the Android tools of [phones](phone-apps.md): `<address>/<file name>`. The sums are checked all the same. Its host has to be reachable for runners |
| `RUNNER_EXTENSION_STORE_URL` | Another store in the form of Open VSX, such as one of your own with only the extensions that you allow. Its host belongs on the organisation's list |

### On a developer's machine

The Docker stack takes the editor from a copy on the machine (`infra/.data/layers`, fetched once) and extensions from a made-up store with two of them
(`infra/dev/fake-editor-store.ts`). For the real store set `RUNNER_EXTENSION_STORE_URL=https://open-vsx.org` in `infra/.env.local`. The network list of the organisation has to
name `host.docker.internal` for the made-up one.

### What it writes down

The runner writes `web_editor.start`, `web_editor.end`, `web_editor.settings` and `layer.fetch` with the person's id, results, times and sizes. Never a path, a setting or the name of an extension.

### Another version

1. Take the version from the releases of [code-server](https://github.com/coder/code-server/releases), and read what changed.
2. In `apps/cloud-runner/src/web-editor/version.ts` set the version, both sizes and both SHA-256 sums (`sha256sum` of the two archives), and look whether `leaves` still
   names everything that is not under an open licence: `find lib/vscode/extensions -name package.json | xargs grep -L '"license": "MIT"'`.
3. Run `bun test ./apps/cloud-runner/src/web-editor`, then the tests with a real one: `apps/web/e2e/web-editor.e2e.ts` in the Docker stack. They show whether `editor.js`
   still finds what it relies on: `prefers-color-scheme` for the colours, that the editor writes its state when `window.confirmBeforeClose` holds its page back, and that
   a line which comes back has `reconnection=true` in its address.

A workspace fetches the new version when somebody opens the editor there next, and removes the old one when nothing runs from it.

## How it works

```mermaid
flowchart LR
  B[Browser: panel beside the app] -->|name.preview domain| D[Previews door, platform-api]
  D -->|only its person, asked again while it is open| R[Runner]
  R -->|a key of this start| F[front.mjs]
  subgraph S[Sandbox of one person, as a terminal's]
    F --> C[code-server and extensions]
  end
  F -->|the workspace's list of hosts| O[Open VSX]
  R -->|what changed in the settings| P[(web_editor_profiles)]
```

1. The app asks `POST …/editor` with a folder, a file and a line. The platform asks the runner, which fetches the program if it is not there, checks its sum, and starts it.
2. The answer holds an address with a code for one use. The panel shows it in a frame; the door exchanges the code for a cookie of that address.
3. The page asks each second how far it is, until the editor says that it is there.
4. `front.mjs` stands before the editor: it checks the key, sets the page up without telemetry, passes the store's texts and pictures on, and tells the runner when a settings
   file or the list of extensions changed. The runner gives that to the platform and tries again until it was kept.
5. `editor.js` (`apps/platform-api/src/modules/previews/frame.ts`) in the editor's page says to the app how far it is. It hears from the app whether it is light or dark, and
   when the panel closes: the editor writes which files are open only once a minute, so it is asked to write them before its page goes.
6. `whole-saves.cjs` is loaded into VS Code's server before its own code. VS Code empties a file and then writes it, so a workspace that was killed in that moment, or a full disk,
   left an empty file. Now the new text is written beside the file (`.<name>.<letters>.half`) and takes its place when it is whole. What a killed run left is taken away at the next
   start. New files, links with several names and files of another user are written in place, as VS Code does it.
   VS Code also keeps typed text that is not saved yet (`User/Backups`), and takes it away a moment after the save. It goes together with the save here, or a workspace that was killed in
   between would show the older text again and refuse to save it.

Where the parts are: `apps/cloud-runner/src/web-editor/` (the program), `apps/cloud-runner/src/layers/` (how it is fetched), `apps/platform-api/src/modules/web-editor/` (routes and
kept settings), `apps/platform-api/src/modules/previews/` (the door), `apps/web/src/cloud/web-editor/` (the panel), `packages/app-ui/src/renderer/components/files/OpenInVsCode.tsx`
(the menu entries).
