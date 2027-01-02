# Docker and system packages in a workspace

`docker`, Docker Compose, Buildx, `sudo` and `apt-get install` work in a cloud workspace as on a computer of your own: for an agent's commands, in the
terminal, in a dev server and in the steps of a workflow. So a project whose tests start a database with Testcontainers, or whose `compose.yaml` holds
the whole application, runs in a workspace. The switch is `cloud.containers` (MCH-5, #2330), off by default
([kill-switches.md](../runbooks/kill-switches.md#cloudcontainers)).

Why it is built this way stands in [ADR 0050](../adr/0050-docker-in-a-workspace.md), and what holds a hostile container in
[the threat model](../security/docker-in-a-workspace.md).

## Docker

Nothing has to be started. The first `docker` command starts the engine, which takes about two seconds, and ten minutes after the last container and
the last command it ends again. Containers that run keep it running.

```
$ docker compose up -d
 ✔ Container shop-db-1   Started
 ✔ Container shop-web-1  Started
$ npm test -- orders.testcontainers
```

- **Programs that look for an engine** find it at `/var/run/docker.sock`: Testcontainers for Java, .NET, Node, Python and Go, and every tool that uses
  Docker's API. `DOCKER_HOST` does not have to be set.
- **Ports.** A port that a container opens (`-p 8080:80`) is `localhost:8080` for every command of the workspace, and a tile in the
  [Browser panel](browser-and-terminal.md), as a dev server's is. Whoever is not in the workspace cannot reach it.
- **Files.** A container can use folders of the project (`-v ./site:/site`) and writes there with the workspace's own user, whoever it is inside the
  container. Other folders of the workspace cannot be given to it; `/tmp` neither, because each command has a `/tmp` of its own.
- **What stays.** Images, containers and volumes are on the workspace's disk. After the workspace stopped, they are there again. Containers with a
  restart policy (`restart: unless-stopped`) start with the next `docker` command; the others wait for `docker compose up`.
- **Several threads** share one Docker, as they share `localhost`. Two threads that start the same Compose project get the same containers. With
  `COMPOSE_PROJECT_NAME`, or `docker compose -p <name>`, each has its own; two containers cannot open the same port.
- **A thread on its own machine**, or a new workspace that begins as a copy of another one, begins without images and containers. A workspace that begins from an
  [environment](environments.md) has those that its build made.

### Memory and disk

An Owner or Admin sets both for the organisation: at first 2 GB of memory and 8 GB of disk for each workspace. The memory comes out of the workspace's
own, and is never more than 60 % of it. A container that wants more is ended by Docker with exit code 137, and the workspace goes on. When the commands of the
workspace take all its memory, the system ends commands first, and Docker with its containers only when that is not enough. A full disk of Docker
says `no space left on device` in the command; the files of the project are not touched. The same is said when the workspace's own disk has 512 MB left,
also where Docker may have more. `docker system prune` makes room, and **Delete everything** in the card begins again. New limits hold from Docker's next start. A smaller disk than the one that is there takes effect after "Delete everything".

### What is not allowed

A container runs without rights over the workspace's machine. What asks for them is refused with a sentence:

```
$ docker run --privileged alpine
docker: Error response from daemon: Not allowed in a workspace: --privileged. …
```

That is so for `--privileged`, more capabilities, devices, the processes of the others (`--pid=host`), and mounts outside of the
project. A volume is one of Docker's own, of the type `tmpfs`, or a folder of the project (`type=none`, `o=bind`). `--network host` works: the "host" is the small machine that holds the containers, and not the one of the workspace. The engine's socket can be
given to a container (`-v /var/run/docker.sock:/var/run/docker.sock`), and the same rules hold there.

### The network

Containers reach what the workspace may reach, and nothing else ([Network access](organisation-settings.md#network-access)). An Owner or Admin
allows the hosts of a registry with one press, under Settings, Network access: **Docker Hub**, **GitHub Container Registry**,
**Microsoft's images** and **Debian packages**. A workspace takes a change of this list when it starts next.
Each connection stands in the network record of the workspace.

- A program in a container does not have to know a proxy: names and connections just work, for ports that the list allows. What does not use TCP (ping, UDP) does not
  leave the workspace.
- On a machine with certificates of your company (the runner's `NODE_EXTRA_CA_CERTS`), `docker pull` and builds trust them too, for a registry of your own
  or a proxy. They are not put into the containers.
- Containers reach the systems in your company's network that somebody [opened for the workspace](inner-systems.md), by the same names. The record of use names
  the workspace there and no person, because a container belongs to none. The certificate of a system with `https://` comes from your relay: `docker pull` trusts it
  (from Docker's next start on), a program in a container needs the file:
  `cp /etc/ssl/certs/ca-certificates.crt company.crt`, then `docker run -v ./company.crt:/etc/ssl/certs/ca-certificates.crt:ro …`.

### Images that need a sign-in

In a workstream's settings, Environment, **Sign in to a registry** takes the address, a user name and a token, for up to
ten registries at once. They are kept as the workstream's secret `DOCKER_AUTH_CONFIG`, which `docker`, Compose, Buildx and
Testcontainers all read. Nobody can read it again, so **Sign in again** writes all of them anew. The same name works as a
secret of the organisation or of a workspace ([Secrets](organisation-settings.md#secrets)), with the content of a `config.json`:
`{"auths":{"registry.example.com":{"auth":"<user:token in Base64>"}}}`. A token that can only read is enough. `docker login` works too, and stays in this workspace.

### What is slower, and what does not work

- Programs that compute are as fast as outside of a container. Programs that make many small system calls take 2 to 5 times as long. A container with
  PostgreSQL, whose image is there, answers after three to four seconds.
- **Changes of files** are not told into a container: a watcher there has to look for them itself (`CHOKIDAR_USEPOLLING=1`, `usePolling` in Vite,
  `DOTNET_USE_POLLING_FILE_WATCHER=1`).
- **Images for other processors** (`linux/arm64`) do not run; the answer says so.
- **GPUs, KVM and kernel modules** are not there (an Android phone runs [without Docker](phone-apps.md)), and Kubernetes in Docker (kind, k3d, minikube) does not start.
- A chat that is [kept apart](security.md) has no Docker and no `sudo`.
- A workspace whose network is closed ("blocked") has containers, but nothing of the outside, and no ports in the Browser panel.
- Containers do not keep a workspace awake. When nobody uses it, it stops after its idle time, and so do they.

## System packages

```
$ sudo apt-get install -y libvips-dev postgresql-client
```

- `apt-get`, `apt`, `dpkg` and `sudo <command>` work in every command, without a password and also without the word `sudo`. The packages come from Debian 13 (trixie), and its host
  `deb.debian.org` has to be allowed: **Debian packages** under Network access.
- What was installed stays, in every terminal and for every agent of this workspace, also after a stop. The first installation takes about 700 MB of the workspace's disk, because
  the system folders become the workspace's own.
- The settings of a workstream, Environment, name the packages; there they are added and removed as well. **Put back** gives the image's folders again.
- For every new workspace, write them into the [environment](environments.md) of the repository: `packages: [libvips-dev]`. An agent that installs one
  for a project should propose that. Programs that Debian does not have come with [features](environments.md#features) of the open format.
- `sudo` is not an administrator of the machine. It changes `/usr`, `/etc`, `/var` and `/opt` as the workspace sees them, and nothing else. A program that needs the kernel
  (a file system, a network card, a service manager) does not work. Its home folder is `/root`, which is the workspace's own too. `su` and `runuser` work in scripts, and lead from
  `sudo` back to the workspace's user: there is no other.
- **Servers** from packages do not start by themselves, since there is no `systemd`. A command starts them (`/usr/sbin/nginx -g 'daemon off;'`), or, better, a container.
  What a server leaves in `/run` is seen by the command that started it only.
- When we give workspaces a newer image, the packages are installed again at the next start, in the background. Commands do not see them for that half minute. If one cannot be
  installed, the card and the next `apt-get` say which.

## Where it is set

- **Organisation**: Settings, Workspaces, **Docker and system packages**: Docker on or off, memory and disk. Every member reads it; Owners and Admins change it, which the
  [audit log](audit-log.md) keeps as `org.containers_changed`. While no machine of the organisation can have it, the switch cannot be turned on, and the page says why.
- **Workspace**: the settings of a workstream, Environment, **Docker and system packages**: Docker on or off in this workspace, what it uses now, **Delete everything**, and the
  packages. Whoever may change the workspace may change it (`workspace.containers_changed` in the audit log); viewers read it.
- **Use**: Settings, Usage and plan, **Docker and system packages** shows for each workspace of the month how long Docker ran, the most memory it had, and what images and packages take
  of the disk. It has no price of its own: it is part of the workspace's machine.

## Where it works

| Where runners run | Docker | System packages |
|---|---|---|
| Fly.io, Docker, Kubernetes, a customer's machine, with x86-64 | yes | yes |
| any of them with ARM (arm64) | no: Linux as a program exists for x86-64 only | yes |

Each machine tells what it can, and the settings show it.

## For who works on it

- The engine: `apps/cloud-runner/engine` (Go), its part of the image in `infra/Dockerfile.runner`, [how to update it](../../infra/runner/README.md#docker).
- The runner: `apps/cloud-runner/src/containers` (Docker) and `src/system` (packages); the channels `containers:*` in `packages/server-core/src/handlers/rpc/containers.ts`.
- The platform: `apps/platform-api/src/containers`. The runner gets the organisation's choice when it registers and with each heartbeat, and tells what was used with the
  events `containers.used` and `containers.changed` ([runner-control-channel.md](runner-control-channel.md)).
- Tests with a real image: `infra/runner/docker-smoke.ts`, `infra/runner/system-smoke.ts`, and check 43 of `infra/runner/breakout/run.sh`.
- In the browser: `apps/web/e2e/docker.e2e.ts`, and `docker-real.nightly.e2e.ts` with a real model ([its README](../../apps/web/e2e/README.md)).
