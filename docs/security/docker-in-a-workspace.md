# The threat model of Docker in a workspace

[Docker in a workspace](../adr/0050-docker-in-a-workspace.md) lets the commands of an agent and of a person start containers, from images that somebody on the internet made. What
is in a container is treated as hostile, to the platform, to the workspace beside it and to other workspaces. Written for MCH-5 (#2330).

## What must hold

| Nr. | Nobody in a container can | Held by | Test |
|---|---|---|---|
| 1 | get a right on the machine that runs the workspace | the engine and every process inside it are programs of uid 10001 without a capability, under the runner's seccomp and AppArmor profiles; nothing was added to them | `infra/runner/breakout` (43), `docker-smoke.ts` part 4 |
| 2 | see or change another workspace | as 1; and the network has no way to one | the same |
| 3 | read the runner's credentials, its memory or its files | the engine is in the same kind of sandbox as a command, which hides them, also what comes after the engine began: the folders of the databases, the phones and the chats are there, empty and closed, before the first sandbox; its variables hold nothing secret | the same, and `infra/runner/breakout` (48: a container, a window, a database and a phone at the same moment) |
| 4 | reach a host that the organisation did not allow, the cloud's metadata, the gateway, the platform's inner addresses or a port of the runner | the small machine has one network card, whose other end is a program that hands every connection to the workspace's own proxy, by name; names are asked there too; other protocols go nowhere. A system of the company's network is reached only when it is open for the workspace, as for a command | the same |
| 5 | do so by asking for more: `--privileged`, capabilities, devices, the processes of the others, mounts of other folders | the filter in front of the engine refuses the call, and behind it 1 to 4 hold without the filter | `rules_test.go`, `docker-smoke.ts`, `infra/runner/breakout` (43, which also tries every setting that the filter lets through) |
| 6 | get past the filter through the socket in a container, `docker build`, Compose, another version of the API or a symbolic link | every call goes through the same filter, also one that follows on the same connection; a body that it cannot read the way Docker does is refused; a volume is of Docker's own, of the type `tmpfs` or a folder of the project; a folder is looked up where the link leads, when the container is made and again when it starts | `rules_test.go`, `api_test.go` |
| 7 | write the workspace's own folders beside the checkouts, or its Git hooks and settings that the runner reads | containers see `/data/home` and the runner's folders read-only | `docker-smoke.ts` |
| 8 | use up the machine | memory, processes and disk have limits: the machine's memory is fixed and comes out of the workspace's, its disk is one file with a size, and stops growing while 512 MB of the workspace's disk are still free, 4000 threads; the whole runner has its own limits around it | `docker-smoke.ts` part 5 |
| 9 | stay when the switch, the workspace or the right to it is gone | the switch ends the machine; the disk is on the workspace's volume and goes with it | `docker-smoke.ts` part 7 |

## System packages

`sudo`, `su`, `apt-get`, `dpkg` and the features of an [environment](../cloud/environments.md#features) change the system folders of the workspace, `/data/system` on its volume. Every command of the workspace may do that: the agent's, a person's, and a script of any package that they
install. So these folders belong to the same trust as the checkouts, and nothing that must not be changed by a command may look into them.

| Nr. | Nobody with `sudo` can | Held by | Test |
|---|---|---|---|
| 10 | get a right that the command did not have | user 0 of a user namespace, made by bubblewrap inside the command's own sandbox, under `no_new_privs`, the seccomp and the AppArmor profile of the runner; no socket and no program of the runner takes part. It has one capability, `CAP_DAC_OVERRIDE`, to write its own files that are read-only: in this namespace the kernel counts it for files of the workspace's user alone, who could change their mode as well | `system-smoke.ts` part 3, `infra/runner/breakout` (44) |
| 11 | write anything but `/data/system` and what the command could write before, or see what is hidden from it | the mounts are the command's own with four folders and a home for root, all below `/data/system`, added | the same |
| 12 | reach a host that the organisation did not allow | the network is the command's own; `apt-get` asks deb.debian.org through the workspace's proxy, and Debian's signatures are checked as everywhere | the same |
| 13 | change what the runner, its Git or its helpers run | they are started without these folders (`WITHOUT_SECRETS` and `runnersOwn` in `sandbox-launcher.ts`) | `sandbox-launcher.test.ts` |
| 14 | reach a session that is kept apart | such a session has the image's folders and no `sudo` | `system-tree.test.ts`, `files.test.ts` |
| 15 | make the workspace useless for good | the runner looks at the folders and tries a command in them at each start; damaged ones are made anew from the image | `system-smoke.ts` part 7, `packages.test.ts` |

What a package does with its scripts is what any command can do: read the project, and use the network that is open. It is no reason to trust a package more than a line that somebody pasted into the terminal.
A feature of an environment is a script of somebody else too. It is fetched by a program of ours, which checks it against the digest of the registry or of the repository's lock file, and it gets none
of the secrets that the build has. The sign-in to a private registry goes to the program that fetches, not to the feature (`feature-program.test.ts`, `build.test.ts`).
What was installed in a build of an environment reaches every workspace that starts from it, as everything else that a build made.

## Who attacks, and how

**An image from the internet** can hold anything. It runs as root in its container, and may break out of it: the kernel it talks to is the small machine's. There it can read and
change the other containers and volumes of this workspace, and the folders of the project, which the person gave to containers anyway. The next wall is the one between a process of
uid 10001 and the host, which every command of the agent stands at already: row 1.

**The small machine's kernel** is not a wall that we count on. It is Linux as an ordinary program, and its documentation says that a process inside can take it over. Then the attacker
has what a command of the workspace has: its files, its way out with the organisation's list, no credentials.

**An agent that was talked into something** by a text it read asks for a container that shows it the machine. The filter answers with the reason. Even an agent that finds a way
around the filter has gained nothing over a plain command.

**Whoever reads the network** sees the names of the registries that the organisation allowed. A pull is a connection like others: it stands in the network record with its host and
its size, and the image is checked against its digest by Docker.

**A registry's password** is a secret of the organisation or the person. It is a file in the home folder of the commands, as `docker login` writes it: a command of the workspace can read it, like
every secret that a workspace gets as a variable. It is not in the copies that threads get.

**The disk of Docker** is a file system that containers can damage. Only the small machine ever mounts it. The host reads it as bytes.

## What remains

- **A hole in the host's kernel** that a program of uid 10001 can use under the runner's profile. Containers make it easier to bring such a program, no more: an agent can compile it.
- **The filter is no wall.** Docker mounts a folder by its path, a moment after the filter has looked where the path leads, and it starts a container with `--restart` again by itself. Who changes
  a link in that moment shows the container the small machine. Rows 1 to 4 and 7 hold without the filter, and the containers of the workspace have no other secrets than the commands beside them.
- **Containers of one workspace are not walled off from each other** beyond what Docker does. They belong to the same project.
- **A container can change the project's files** in every checkout and worktree of the workspace, also of another thread. So can a command that is told to.
- **Nobody looks into images.** The workspace has no scanner for them. What a project ships is checked by its own pipeline ([Security findings](../cloud/security-findings.md)).
- **We carry changes to Linux** (`infra/runner/engine/linux`). They are small and tested, and they are looked at again with each new version.
