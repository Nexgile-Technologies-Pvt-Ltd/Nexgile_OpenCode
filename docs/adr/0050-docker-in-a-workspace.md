# 0050. Docker in a workspace runs in a small machine without rights inside the runner

- Status: Accepted
- Date: 2026-12-31
- Decision: D50
- Decided by: dev12, in MCH-5, as the plan #2293 of the owner asks for this choice; the owner can change it until the issue's criteria are signed off
- Decision record: https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2330

## Context

Many projects start their database, their queue or their whole test environment with Docker. In a cloud workspace there was none, so an agent could not run those tests. A container engine asks for the rights of an administrator: it mounts file systems, makes networks and starts processes as any user. Commands in a workspace have none of these rights on purpose (`infra/runner/security/README.md`): they run as uid 10001 without a capability, with `no_new_privs`, under a seccomp profile, in a sandbox of their own. The runner beside them holds the credentials of the workspace.

Runners run in five places: on Fly.io in a microVM each, in Docker (a developer's machine and small installations), on a customer's machine (ADR 0046) and in Kubernetes with the pod security level `restricted`. In all but the first the kernel is shared with other workspaces or with the customer's machine.

## Options

What was tried stands with its numbers. They are from a container of the runner's image with its own profile, on a machine with 4 CPUs at 2.1 GHz.

| Option | What it costs | What it gives | Risk |
|---|---|---|---|
| A. An engine without root inside the runner | Nothing to start beside it. Tried: the engine is up after 1 s, and then unpacks no usual image, `failed to Lchown "etc/shadow"`, since a user without rights has one uid. Memory limits and overlay mounts are refused too | Native speed | To make it work, the runner needs a setuid program or `CAP_SETUID`, and mounts of overlay and cgroup file systems. Each container's processes then talk to the kernel that all workspaces of the machine share |
| B. An engine in a machine beside the runner that only this workspace reaches | A second machine for each workspace with containers: on Fly.io about US$0.02 an hour and some seconds to start; its files have to be copied or shared over the network | Native speed, a wall between the runner and the containers | In Docker and Kubernetes the machine beside it is a privileged container, which is root on the host. A customer's machine and `restricted` pods refuse it |
| C. An engine as root inside the microVM | Nothing | Native speed | Only on Fly.io. A container that gets out is root beside the runner, with its credentials and its firewall |
| D. An engine in a small machine that is itself a program without rights: Linux compiled as a program (User-mode Linux) | 390 MB in the image, about 90 MB of memory without containers. Tried: first command 2.0 s, a PostgreSQL container answers after 3.7 to 4.2 s (1.1 s on the host), a system call takes 3.6 µs instead of 0.07, a page fault 10.5 µs instead of 0.8 | The same everywhere. The kernel of the host sees one more program of uid 10001 that uses the system calls the profile allows already. No new right for the runner | Slower than native, above all for programs that make many small system calls. x86-64 only. We carry five changes to Linux |
| E. As D with gVisor instead of Linux | 60 MB | As D | Docker's engine needs nested mounts, nftables and cgroups that gVisor has only in part |

## Recommendation

D. Safety comes first in the issue, and only D adds no right anywhere. It is also the only one that works in every place. What it costs is speed, and what tests of a project do with a database stays below the limits that the issue sets.

## Decision

Accepted on 2026-12-31.

- **The engine is a program like every other command.** `apps/cloud-runner/engine` starts `linux`, one process for the kernel and one for each process inside, all as uid 10001, in a sandbox of the same kind as a command's: the same seccomp profile, the workspace's files as a command sees them, a network of its own that leads nowhere. It cannot see the runner's credentials, since no command can.
- **Root in a container is root of that small machine only.** Whoever gets out of a container is where a command of the agent is already.
- **The network of the containers is a program too.** Every connection goes through the workspace's own way out, with the organisation's list, and is written down as a command's is. There is no address of a gateway, a runner or a cloud's metadata inside.
- **The API is filtered.** `docker` talks to a socket of the runner. `--privileged`, more capabilities, devices, the processes of the others and mounts outside the workspace's folders are refused with a sentence that says why. This is not the wall, it is the sign in front of it: it keeps an agent from settings that would not work or would confuse the containers of the others.
- **Images, containers and volumes are one file on the workspace's volume**, with a limit. It is there after a stop, it is deleted with the workspace, and it is not in the copies that threads get.
- **The memory comes out of the workspace's own.** 192 MB of the engine's part are out of reach for containers, so one that takes everything ends alone.
- **`apt-get install` works, and `sudo` too, without root anywhere** (What to build, 5: of the two ways the first). The workspace has a `/usr`, `/etc`, `/var` and `/opt` of its own on its volume. A command sees them read-only, and `sudo` runs a command as user 0 of a user namespace inside the command's own sandbox, where only these four folders become writable. The kernel gives such a user no right on anything outside. An overlay over the image would have saved the copy of 700 MB; the runner's AppArmor profile refuses that mount, and it stays so. The runner and its own Git never use these folders, so a package that somebody installed cannot change what holds the credentials.
- **Features of the open format of Dev Containers are installed the same way** when an environment is built. They are scripts that count on root in an image build, so `sudo` gives what they look for and nothing that the kernel would have to trust: files with owners (fakeroot, over System V messages, since `xz` forbids itself every connection), `su` to the person and back, a home folder of its own, read-only files that root may change (`CAP_DAC_OVERRIDE`, for files of this one user only), and keys from a key server through the workspace's way out. Tools that a feature gives to the person lie beside the system folders, where a command may write without `sudo`.
- **A place that cannot do it says so.** The image for arm64 has no engine. A runner tells the platform what it can, and the switch says why it cannot be turned on.

## Consequences

- Programs with many small system calls are 2 to 5 times slower in a container than outside of one. A program that needs its full speed can run in the workspace without a container.
- Linux has to be kept up to date by us, like every other part of the image (`infra/runner/README.md`, "Docker"). A hole in it is a hole between a workspace's containers and the workspace's commands, not between workspaces.
- `sudo` gives files of one owner. A package that needs a user of its own for a server is installed, and its server runs as the workspace's user. Services do not start by themselves: there is no init. A command starts them.
- A newer image with other Debian packages installs the workspace's packages again at the first start, which took 30 s for 13 packages. Commands see the image's folders until then.
- Images for other processors do not run. The answer says it.
- `inotify` does not reach across the shared folder: a program in a container that waits for changes of the project's files has to look for them (`usePolling` and its like). The guide says so.

## Issues this unblocks

MCH-6 (#2331): databases beside the workspace.

## Until accepted

Nothing waits: the choice is made. It is behind the switch `cloud.containers`, which is off.

## How to revisit

When all runners are in microVMs that can start another one inside, or when Fly.io offers a machine beside a workspace that starts in under a second. The switch, the commands and the page stay the same then; only what `apps/cloud-runner/src/containers/engine.ts` starts changes.
