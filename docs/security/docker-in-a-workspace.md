# The threat model of Docker in a workspace

[Docker in a workspace](../adr/0050-docker-in-a-workspace.md) lets the commands of an agent and of a person start containers, from images that somebody on the internet made. What
is in a container is treated as hostile, to the platform, to the workspace beside it and to other workspaces. Written for MCH-5 (#2330).

## What must hold

| Nr. | Nobody in a container can | Held by | Test |
|---|---|---|---|
| 1 | get a right on the machine that runs the workspace | the engine and every process inside it are programs of uid 10001 without a capability, under the runner's seccomp and AppArmor profiles; nothing was added to them | `infra/runner/breakout` (43), `docker-smoke.ts` part 4 |
| 2 | see or change another workspace | as 1; and the network has no way to one | the same |
| 3 | read the runner's credentials, its memory or its files | the engine is in the same kind of sandbox as a command, which hides them; its variables hold nothing secret | the same |
| 4 | reach a host that the organisation did not allow, the cloud's metadata, the gateway, the platform's inner addresses or a port of the runner | the small machine has one network card, whose other end is a program that hands every connection to the workspace's own proxy, by name; names are asked there too; other protocols go nowhere | the same |
| 5 | do so by asking for more: `--privileged`, capabilities, devices, namespaces of the machine, mounts of other folders | the filter in front of the engine refuses the call, and behind it 1 to 4 hold without the filter | `rules_test.go`, `docker-smoke.ts` |
| 6 | get past the filter through the socket in a container, `docker build`, Compose, another version of the API or a symbolic link | every call goes through the same filter; it reads unknown settings as a refusal; a folder is looked up where the link leads | `rules_test.go`, `api_test.go` |
| 7 | write the workspace's own folders beside the checkouts, or its Git hooks and settings that the runner reads | containers see `/data/home` and the runner's folders read-only | `docker-smoke.ts` |
| 8 | use up the machine | memory, processes and disk have limits: the machine's memory is fixed and comes out of the workspace's, its disk is one file with a size, 4000 threads; the whole runner has its own limits around it | `docker-smoke.ts` part 5 |
| 9 | stay when the switch, the workspace or the right to it is gone | the switch ends the machine; the disk is on the workspace's volume and goes with it | `docker-smoke.ts` part 7 |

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
- **Containers of one workspace are not walled off from each other** beyond what Docker does. They belong to the same project.
- **A container can change the project's files** in every checkout and worktree of the workspace, also of another thread. So can a command that is told to.
- **Nobody looks into images.** The workspace has no scanner for them. What a project ships is checked by its own pipeline ([Security findings](../cloud/security-findings.md)).
- **We carry changes to Linux** (`infra/runner/engine/linux`). They are small and tested, and they are looked at again with each new version.
