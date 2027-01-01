# SSH into a workspace, and its ports

The terminal and the editor of your own computer work in a workspace of Nexgile Cloud, and its databases and apps answer on your computer. CLI-4 (#2373), behind the switch
`cloud.tunnels` ([kill-switches.md](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/runbooks/kill-switches.md#cloudtunnels)).

```
$ nexgile cloud ssh-config
✓ ~/.ssh/config knows shop-demo.nexgile

$ ssh shop-demo.nexgile
nexgile@shop-demo:/data/workspace/acme/shop-demo$

$ nexgile cloud forward 5432
✓ localhost:5432 → Shop Demo, PostgreSQL. Ends with Ctrl+C
```

## Once on each computer

1. [Install `nexgile`](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/terminal/README.md#install-it) and sign in: `nexgile login cloud`.
2. `nexgile cloud ssh-config`. It makes a key for this computer and writes the names of your workspaces into `~/.ssh/nexgile/config`, and one line at the top of
   `~/.ssh/config` that reads it. Nothing else in that file is touched. Run it again after a new workspace was made; `nexgile cloud ssh` does it by itself.
   `nexgile cloud ssh-config --remove` takes everything away again.

OpenSSH has to be there. macOS, Linux and Windows 10 or later have it.

## The commands

| | |
|---|---|
| `nexgile cloud ssh [workspace]` | a shell in the workspace |
| `nexgile cloud ssh [workspace] -- npm test` | one command; its number at the end is the number of `nexgile` |
| `nexgile cloud forward [workspace] 5432` | the port 5432 of the workspace as `localhost:5432`, until Ctrl+C. `15432:5432` takes another port here. More than one at once works too |
| `nexgile cloud ssh-config` | `ssh`, `scp`, `sftp`, `rsync` and editors know each workspace as `WORKSPACE.nexgile` |

- Without a name it is the workspace that has the repository of the folder you are in, or your only one. A name, its form for a host (`shop-demo`) and its id all work. Two workspaces
  with the same name have the end of their id behind it: `shop-demo-93a4b2.nexgile`.
- A workspace that sleeps wakes up when you connect. That takes about a minute.
- A workspace that is stopped stays stopped, although an editor connects again and a program looks at its database every few seconds. Start it in the app or with `nexgile cloud ssh`. The first
  connection after nobody tried for two minutes starts it too. A forwarded port stays yours meanwhile, and works again when the workspace is back.
- `--json` writes lines for a script: `{"event":"open","port":5432,…}`, `waking`, `away`, `back`.
- Whoever loses the right, or signs out with `nexgile logout`, loses the connection within five seconds, and what still runs there in their name ends with it. What goes on without a connection
  ends within half a minute ([Who gets in](#who-gets-in)).
- The number at the end is 0 when everything went well, 1 when it did not work or the right was lost, and 2 for a wrong call. `ssh` has its own: 255 when there is no connection.

### In your editor

- **VS Code** needs its extension "Remote - SSH". In the app, **Open in VS Code on your computer** in the menu of a file, a folder, a chat or a thread opens the same place there. VS Code
  copies a part of itself into the workspace at the first start. When the organisation's [network list](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/workspaces-and-runners.md) does not have Microsoft's hosts, set
  `"remote.SSH.localServerDownload": "always"` and `"remote.downloadExtensionsLocally": true` in VS Code: then your computer fetches them and sends them over the same connection.
- **Every other editor with SSH** works the same way with the host `shop-demo.nexgile`. What it puts into `~/.vscode-server`, `~/.zed_server` or `~/.config/JetBrains` is yours alone and stays there.

### A database of the workspace

```sh
nexgile cloud ssh -- 'echo $DATABASE_URL'     # its address, name and password in the workspace
nexgile cloud forward 5432                    # in another terminal
psql "postgres://app:…@localhost:5432/app"    # the same, with localhost
```

The [databases beside a workspace](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/databases-in-a-workspace.md), what runs in [its containers](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/docker-in-a-workspace.md) and what you started yourself are found by their port. Ports below 1024 and
the workspace's own ones are not.

### Work that goes on without you

The line between you and the workspace can end at any time: a laptop that closes, another Wi-Fi, an update of Nexgile Cloud. A forwarded port comes back by itself, and so does your editor. In a shell,
use `tmux`, which is there:

```sh
ssh -t shop-demo.nexgile tmux new -A -s main
```

What runs in it goes on without you for up to 12 hours, as long as the workspace is awake and you may still be there. Without tmux a command ends with its connection.

### In a build

Without a person at the keyboard an [API token](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/api-tokens.md) signs in, with the scopes `org:read`, `workspaces:read` and
`workspaces:write`:

```sh
export NEXGILE_API=https://app.example.com NEXGILE_ORG=acme NEXGILE_TOKEN=…   # the organisation's name in the address, or its id; the token from the secrets of the build
nexgile cloud ssh shop-demo -- ./deploy-preview.sh
```

A service token needs the role editor. Its shells are its own, and in nobody's name.

## What is there

A shell is the same as a terminal in the app: the user `nexgile`, the workspace's folders, variables, Git sign-in ([in your own name](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/personal-sign-ins.md), where the organisation chose that),
[secrets of your own](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/personal-secrets.md), network list and limits. The prompt says the workspace's name; `hostname` is the one of its container. Each person has shells of their own; other people of the workspace see your files, as always, and not your shells, your history or your editor's settings.

It is slower than a cable and as fast as the web terminal: every key goes through Nexgile Cloud once.

## Who gets in

Whoever may change files **and** use the terminal in this workspace. For each connection it is asked again, and every three seconds while it is open:

- the sign-in of the program, or the token, still holds;
- the person is in the organisation and in the workspace, with these two rights;
- they come from a network that the organisation [lets in](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/allowed-addresses.md), and signed in the way that it asks for;
- the organisation has it switched on.

When one of these ends, the connection ends within five seconds, and what the person left running there with it.

**What goes on without a connection**, in `tmux`, has nobody whom the platform could cut off. So the workspace asks the platform every 30 seconds whether its person may still be there, in every
way but the network they come from, and ends it when they may not. Somebody who came from two computers, or with a token too, has two sign-ins: what they left running goes on as long as one of them
holds. While the platform cannot be reached it goes on, and is asked about again.

**Keys.** The program makes a key on your computer, which never leaves it, and names it each time it asks for a connection. The workspace takes it for this one connection only, within two
minutes. So there is no list of keys to look after, and a key that somebody took from your computer opens nothing without your sign-in. With `--identity ~/.ssh/id_ed25519` the program uses a key of yours,
also one on a security token or in an SSH agent, where the organisation allows that.

## For an Owner or Admin

Under **Settings, SSH access**:

- **SSH into workspaces** is on when Nexgile Cloud has the feature. Switched off, every open connection ends at once.
- **Allow SSH keys of people's own** is off. It is a rule for the program and for honest people: whoever writes their own program can say of any Ed25519 key that the program made it. What a
  key opens is the same either way: one connection, for a person who may be there.

The [audit log](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/audit-log.md) has an entry for each SSH connection and each port that was forwarded (`workspace.tunnel_opened`): who, which workspace, which port, and whether with a key of their own.
What they typed is not written down. `workspace.tunnel_rules_changed` says who changed these settings. A refused try is there as `authz.denied`.
When somebody was last in a workspace this way is kept for two days: for 24 hours after it the workspace gets what is theirs, as after a visit with the browser.

People can copy files to their computer this way, as they can with Git and the app. Where that is not wanted, switch it off.

## How it works

1. `ssh`, `scp` or your editor starts `nexgile cloud ssh-line`, which asks platform-api for a ticket, with your sign-in.
2. With the ticket it opens one WebSocket to platform-api, over HTTPS.
3. platform-api opens another one to the runner of the workspace, with a token for this one call.
4. The runner leads it to an SSH server in your own sandbox, or to a port in a sandbox of the workspace.

- **No port is open to the internet.** Everything is one HTTPS connection to the address of the web app, which a company's proxy lets through (`HTTPS_PROXY` counts).
- **The ticket** (`POST /api/v1/orgs/:orgId/workspaces/:workspaceId/tunnels`) is signed, kept nowhere, and says who, where to, and the public key. One for SSH opens one connection within two minutes,
  one for a port opens connections for 12 hours. Each is asked about again when it is used.
- **The line** (`/api/v1/tunnels/line`) carries bytes, with a window in both directions, so a slow reader takes no memory of the platform. What goes through it is encrypted by SSH from your computer to
  the sandbox; a forwarded port is encrypted to the platform and from there to the runner. Nothing of it is in a log.
- **The SSH server** runs in the sandbox of the person's terminal, where the runner's own files, keys and ports do not exist. Its host key belongs to this person and workspace. The platform says it to the
  program with each connection, so there is no "are you sure" and no stranger in between.
- **When it is idle:** 30 minutes after the last connection, with nothing running, the shells give their memory back. Somebody who works keeps the workspace awake; an editor that is only open does not.

| | |
|---|---|
| The platform | `apps/platform-api/src/modules/tunnels/`, `packages/platform-client/src/tunnel-line.ts` |
| The workspace | `apps/cloud-runner/src/tunnels/`, `packages/server-core/src/tunnels/pipe.ts` |
| The program | `apps/terminal/src/cloud/`: `ssh.ts`, `forward.ts`, `line.ts`, `place.ts`, `naps.ts`, `ssh-files.ts` |
| The web app | `apps/web/src/cloud/tunnels/` |

## When something is wrong

| | |
|---|---|
| `Could not resolve hostname shop-demo.nexgile` | SSH does not know the workspace: `nexgile cloud ssh-config` |
| "Sign in to Nexgile Cloud" | `nexgile login cloud` |
| "This organisation lets nobody reach its workspaces with SSH" | an Owner or Admin switched it off, under Settings, SSH access |
| "still runs a version from before this" | stop the workspace and start it again |
| "Nothing listens on port …" | the program in the workspace is not started yet, or listens on another port |
| "was stopped, and a program that connects again by itself does not start it" | start the workspace in the app or with `nexgile cloud ssh`, then let the editor connect again |
| The port is taken here | `nexgile cloud forward 15432:5432` |
| "fork: retry: Resource temporarily unavailable" | your shells use all the processes that you may have there ([Limits](#limits)). End all your connections to it: the shells then end within half a minute, and the next one begins anew |
| VS Code fetches its part for minutes, or fails | its hosts are not on the network list: see [In your editor](#in-your-editor) |
| More | `ssh -v shop-demo.nexgile` shows each step |

## Limits

- Ports of TCP only, and only from the workspace to your computer. `ssh -R` and a graphical screen (`ssh -X`) are off; a [browser with a screen](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/screen.md) is in the app.
- 48 connections of one person to one workspace at the same time, and 16 people with shells in one workspace.
- One person's shells can have all the processes that [the workspace allows](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/workspaces-and-runners.md) but 256, and never less than half of them. So a program that starts
  itself again and again stops its own person and nobody else. When nobody is connected and nine tenths of them are used, these shells end, because nobody could come in to stop it.
- A thread that works on [a machine of its own](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/blob/main/docs/cloud/workspaces-and-runners.md) is not reached this way; its workspace is.
