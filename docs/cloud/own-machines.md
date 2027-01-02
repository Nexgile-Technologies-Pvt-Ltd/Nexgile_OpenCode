# Machines of your own

Some code may not leave the network of a company, and some builds need a machine that only the company has. With the switch
`cloud.own_machines` an organisation connects machines of its own, on which its workspaces run. It is off by default, and off
everywhere until the steps that need a real machine and a real key for releases are done
([#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294)).

> **State.** Tried with real containers of the runner image on one Linux machine, behind a made-up company proxy with a certificate of its own, and with a key for
> releases made for the tests. A graphics card was made up of devices that every computer has. What needs a machine of a customer, a small virtual machine for each
> workspace, a real graphics card, or our real key for releases was not tried yet: its steps stand on [#2294](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/2294).

1. [What stays on the machine, and what passes through us](#what-stays-on-the-machine-and-what-passes-through-us)
2. [What the machine needs](#what-the-machine-needs)
3. [Set it up](#set-it-up)
4. [The settings](#the-settings)
5. [The network](#the-network)
6. [Through a proxy, with certificates of your own](#through-a-proxy-with-certificates-of-your-own)
7. [How safe it is](#how-safe-it-is)
8. [The connection](#the-connection)
9. [Workspaces on a machine](#workspaces-on-a-machine)
10. [Pools](#pools)
11. [Graphics cards](#graphics-cards)
12. [Who may do what](#who-may-do-what)
13. [New versions](#new-versions)
14. [When something is wrong](#when-something-is-wrong)
15. [Take everything off](#take-everything-off)
16. [What is different from a workspace in our cloud](#what-is-different-from-a-workspace-in-our-cloud)
17. [Releasing a version](#releasing-a-version) (for Nexgile)

## What stays on the machine, and what passes through us

**Stays on the machine:** the checkouts of your repositories, everything that is built there, the chats with the agent as files of the workspace, the index of the code,
the keys for AI that were entered in the workspace (encrypted), and the snapshots of its disk. None of it is copied to us or into our backups.

**Goes from the machine to others, without us:** what the agent asks an AI model goes from the machine to the provider that your organisation chose, and Git goes to your
Git server. Both use the ways out that [the network](#the-network) allows.

**Passes through our platform, and is not kept there:** what is on the screen of somebody who works in the workspace. That is the chat, the files and changes that are
opened, the terminal, a preview, the screen of the agent. It goes through the machine's connection, encrypted on the way, because the browser speaks with us and not with
the machine. A file that somebody uploads or downloads lies in our storage until it was fetched.

**Is kept on our platform,** as for every workspace: its name, its settings and who may use it; its repositories by name; the state of the runner; the titles of threads
that need somebody, are finished or failed, and their summaries for the overview; pull requests and what their checks said; the times and amounts for the bill and the
limits; how far the index of the code is, with the names of folders and of files that it leaves out; the secrets that your organisation stored with us; and the audit log.
[data-inventory.md](../privacy/data-inventory.md) names every table.

**Is kept of the machine itself:** the name you gave it, its operating system, processors, memory, disk and graphics cards, its labels, its version, and how busy it is now.
Never an address, a user or the name of a network. The address from which the program calls stands in the audit log, as for every sign-in.

## What the machine needs

- **Linux** on x86-64 or ARM64, 64 bit, with a kernel that allows user namespaces without root: every current Debian, Ubuntu, Fedora, RHEL 9 or SUSE does. For
  .NET Framework and Apple apps there are [Windows and macOS machines](own-machines-windows-macos.md), without a container.
- **Docker Engine 24 or later**, as the system's service. Docker without root (`rootless`) and Docker with other numbers for users (`userns-remap`) do not work: the disks of
  workspaces cannot be mounted there. The program says so.
- **Nothing else.** The program brings its own runtime.

| Size of a workspace | Processors | Memory | Disk |
| --- | --- | --- | --- |
| small | 1 | 2 GB | 10 GB |
| medium | 2 | 4 GB | 20 GB |
| large | 4 | 8 GB | 40 GB |
| [with a graphics card](#graphics-cards) | 4 | 12 GB | 80 GB |

How many run at once follows from the memory: the platform keeps 1 GB for the system and never gives out more memory than there is, and gives each processor out twice,
because most workspaces wait most of the time. A machine with 16 processors and 64 GB runs 15 medium ones. Workspaces that sleep need only their disk.

**The disk.** Count for each workspace what the table says, for the image of the workspaces 20 GB (it is there twice for a moment when a new one comes), and for snapshots as much
again as the disks hold. Put Docker's folder (`/var/lib/docker`) and `/var/lib/nexgile-machine` on one disk that nothing else uses, and which is not the system's: Docker on a machine
cannot stop one workspace from filling it. A machine whose disk is 95 % full, or has not room for the size that was asked for, gets no new workspace.
Who wants one there reads that the disk has too little room, and not that the machine is full: then stopping another workspace does not help, and a smaller size may.

**Programs that watch files.** Development servers, tests that wait for changes and editors each watch the files of a project. Linux counts them for all workspaces of a machine together, and most systems
begin with 128. That is enough for about eight workspaces at work. With more memory than that needs, `nexgile-machine check` says so, and what to write:

```sh
echo fs.inotify.max_user_instances=512 | sudo tee /etc/sysctl.d/60-nexgile.conf && sudo sysctl --system
```

## Set it up

An Owner or Admin opens **Settings, Machines** and presses **Pair a machine**. The page makes a key, which works once, for an hour, and looks like
`NXM-7F2K-9QWD-3MXA-V8TR`, and shows the commands below with the key in them. Where the installation has no program to download, it shows only the last one and says so: then you bring
`nexgile-machine` to the machine yourself. As soon as the machine is there, the page shows it.

### As a service of Linux

```sh
curl -fsSLo nexgile-machine "https://app.nexgileaidynamics.com/api/v1/machines/programs/nexgile-machine-linux-$(uname -m)"
chmod +x nexgile-machine
sudo ./nexgile-machine pair NXM-…
```

`pair` looks at the machine, exchanges the key for a certificate, writes `/etc/nexgile-machine/settings.json`, copies the program to `/usr/local/bin/nexgile-machine`, and
starts it as a service of systemd that comes back after each start of the machine. It answers what it found:

```text
✓ 32 processors, 128 GB, 2 TB, 1 graphics card
✓ Paired with Acme Dev as "build-01", through proxy.acme.test:3128
✓ Connected outwards through proxy.acme.test:3128
Waiting for work.
```

`--server https://nexgile.example.test` names another installation, by the address that it has in the browser (at another name for the same servers, `pair` says which one it wants), `--name` how the machine is called, `--label` what it is good for (more than once), and `--no-service` only pairs,
for a machine that starts its services in another way: what has to run is `nexgile-machine run`, as root.

### As a container

The program can run in a container beside the ones that it makes. As root:

```sh
install -d /etc/nexgile-machine && install -d -m 700 -o 10001 -g 10001 /var/lib/nexgile-machine
[ -f /etc/nexgile-machine/settings.json ] || echo '{ "server": "https://app.nexgileaidynamics.com" }' > /etc/nexgile-machine/settings.json
docker run -d --name nexgile-machine --restart unless-stopped --network host \
  --group-add "$(stat -c %g /var/run/docker.sock)" -v /var/run/docker.sock:/var/run/docker.sock \
  -v /var/lib/nexgile-machine:/var/lib/nexgile-machine -v /etc/nexgile-machine:/etc/nexgile-machine:ro nexgile/machine:1.0.0
docker exec nexgile-machine nexgile-machine pair NXM-…
```

It waits until it is paired, and then works. The state folder has the same path inside and outside, because Docker is told of files in it. `--network host` is how the program reaches the workspaces on this machine's own
address (127.0.0.1); it opens no port. On a machine with AppArmor (Debian, Ubuntu, SUSE) the container cannot load the profile of the workspaces, so do it once, and after each
start of the machine: `sudo bash /var/lib/nexgile-machine/security/load-apparmor.sh`. The service does it by itself.

## The settings

`/etc/nexgile-machine/settings.json`, which only the machine's administrator writes. We cannot change it, and it never opens more than your organisation allows. After a
change: `systemctl restart nexgile-machine`; workspaces go on meanwhile. Everything but `server` may be left out.

```json
{
  "server": "https://app.nexgileaidynamics.com",
  "name": "build-01",
  "labels": ["data-centre", "java"],
  "proxy": "http://proxy.acme.test:3128",
  "noProxy": ".acme.test,10.0.0.0/8",
  "certificates": "/etc/nexgile-machine/acme-ca.pem",
  "isolation": "container",
  "limits": { "processors": 24, "memoryGiB": 96 },
  "network": { "only": ["github.com", "*.acme.test", "api.anthropic.com"], "reach": ["10.20.0.0/16"] },
  "updates": { "automatic": true, "from": "02:00", "to": "05:00" }
}
```

| Setting | What it says |
| --- | --- |
| `server` | Nexgile, as people open it. When the installation gets another address, write the new one here: it stays the same machine, with its workspaces. |
| `name` | For the first pairing. Afterwards the page says how the machine is called. |
| `labels` | Words by which your organisation tells machines apart: letters, digits, `.`, `-`, `_`. |
| `proxy`, `noProxy` | The company's proxy, and what is reached without it. Without them `HTTPS_PROXY` and `NO_PROXY` of the service's environment count (`/etc/nexgile-machine/environment`). |
| `certificates` | A PEM file with certificates of your own, for the program and for everything in the workspaces. |
| `isolation`, `runtime` | `container`, or `microvm` with the runtime of Docker that makes small virtual machines ([below](#how-safe-it-is)). |
| `limits` | How many processors and how much memory all workspaces together get, for a machine that also does something else. Without it the whole machine. |
| `network.only` | Of the hosts that your organisation allows, workspaces here reach these only: `host`, `*.domain`, `host:port`. |
| `network.reach` | The parts of your own network in which an allowed host may stand. Without it none is reached. |
| `network.windows` | Only for [a computer with Windows](own-machines-windows-macos.md#the-settings-of-both). |
| `network.macos` | Only for [a Mac](own-machines-windows-macos.md#the-settings-of-both). |
| `updates` | Whether new versions come by themselves, and in which hours by this machine's clock. `releaseKeys`: more keys whose releases count. |
| `graphics` | Which [graphics cards](#graphics-cards) workspaces get, and an image with more libraries for them. |
| `phones` | `true`: workspaces from the size `large` on may use the processor's virtualisation, without which no [phone](phone-apps.md#a-machine-for-it) starts in them. Off by default. |
| `image` | An image of your own for the workspaces, made from ours, that Docker on this machine has. Without it the one that `NEXGILE_MACHINE_IMAGE` of the program's environment names, if somebody put the program and the image in place together, and otherwise the one of our release. |

`nexgile-machine check` looks at the file, at Docker, at the disk, at the sandbox of a workspace and at the way to Nexgile, and says what is wrong in words.

## The network

**From the machine outwards.** HTTPS to the address of Nexgile, and what the workspaces need: your Git server, the AI provider, package registries. **Nothing inwards:** the program
listens on no port, and the ports of the workspaces are published on 127.0.0.1 only, with TLS and a token that our platform signs for each connection.

**From a workspace.** Each one has a network of its own without a way out. Its only door is a gateway beside it, which knows two lists:

1. the hosts that your organisation allows under **Settings, Network access**, as for every workspace, and
2. this machine's `network.only`, which can only take away.

A host must be on both. Then its address is looked at: an address of your own network counts only when it lies in `network.reach`. So a Git server at `git.acme.test`
(10.20.4.7) needs `git.acme.test` on the organisation's list, and `10.20.0.0/16` or `10.20.4.7/32` here. Whatever the lists say, a workspace never reaches this machine itself, its
Docker, another workspace on it, or the address with a cloud's credentials (169.254.169.254).

Systems that a [relay offers to workspaces](inner-systems.md) are for the workspaces in our cloud. A workspace on this machine does not get them: these two lists say
what it reaches.

A service on this machine that workspaces should reach has to be reached by the machine's address in your network, on both lists, like every other host.

**Docker's own networks.** Each running workspace needs one. Docker has room for about thirty with its settings as they come; for more, or when Docker's addresses (172.17.0.0 and up) are in
use in your company, name others in `/etc/docker/daemon.json` before the first workspace:

```json
{ "default-address-pools": [{ "base": "10.200.0.0/16", "size": 26 }] }
```

## Through a proxy, with certificates of your own

The program goes to Nexgile through the proxy that its settings name, also one that asks for a name and a password (`http://name:password@proxy…`). Workspaces go through the same
one: their gateway holds the lists first and then passes the connection on, and hosts in `noProxy` are reached directly. The proxy has to be one that is called with `http://`; what goes through it is encrypted
from end to end.

When the proxy opens the connections and shows a certificate of the company, name the file with the company's certificates in `certificates`. The program trusts them, and
so does everything in the workspaces: Git, `curl`, Node.js, Python, the package managers and the browser of the agent.

The proxy must let WebSockets through to Nexgile's address, and leave a connection open as long as something goes over it: the program says something every five seconds.

The image of the workspaces comes over the same way. When a release names an image in a registry instead, it is Docker that fetches it, with
[Docker's own settings for a proxy](https://docs.docker.com/engine/daemon/proxy/).

## How safe it is

**Between a workspace and the machine.** A workspace runs in a container with the same profile as our own ([runner-hosting.md](runner-hosting.md)): no root, no right of the kernel,
a file system that is only read, a filter for system calls, the profile of AppArmor where the machine has it, limits for processes, memory and processors; and inside of it each
command of the agent in a sandbox once more. A command that starts processes without end is held in its sandbox: its workspace goes on, and the others on the machine do
not notice it (before Linux 5.14 it can end the runner of its own workspace, which starts again). Before the machine takes work, the program starts a container from the image with exactly these limits and looks whether the sandbox
works. A machine where it does not gets no work, and `status` says why.

**A small virtual machine for each workspace.** With `"isolation": "microvm"` Docker starts each one with another runtime, [Kata Containers](https://katacontainers.io/) by default
(`"runtime": "io.containerd.kata.v2"`), which needs a processor that can do it (`/dev/kvm`). The program looks whether the workspace really has a kernel of its own, and never falls
back to a plain container.

**Trusted people only.** Whoever works in a workspace runs programs of their own on your machine. The page can say that a machine is for people whom an Admin names. We recommend it
for a machine that reaches parts of your network that matter.

**Between us and the machine.** Neither believes the other. The program does only what stands in a short list of work: make, start, stop and delete workspaces and their disks and
snapshots, pass on a connection to one of them. It touches no container and no disk that it did not make itself. How a workspace is confined and what it reaches is the
machine's to say. A program comes only with a signature ([New versions](#new-versions)). So somebody who broke into our platform could start workspaces on your machine, in their
closed network, and could read what is in the workspaces; no more than that.

**Whoever administers the machine sees what is on it.** They can read the code, the secrets and the keys of models of each workspace that runs there, and can call Nexgile in the name of that
workspace as long as it runs, also with the Git and source sign-ins of a person while that person works in it. This is no hole that can be closed: a workspace has to have what it
works with. So choose a machine whose administrators may see the code that is worked on there. Workspaces that run elsewhere are not in their reach, and the password or the token
of a person's sign-in never comes to the machine.

**The program runs as root,** as everything that may use Docker is root in all but name. It keeps its key in `/var/lib/nexgile-machine`, which only root reads. A copy of that folder on
another machine is refused while the first one is connected, and the page says that there is a copy.

## The connection

A program on the machine, `nexgile-machine`, opens one connection to our platform, over HTTPS and from inside. No port has to be
opened, and nothing reaches the machine from outside. Everything goes through this connection.

- **Pairing.** An Owner or Admin makes a key under **Settings**. It works once, for an hour. The program makes a key of its own, whose
  private half never leaves the machine, and shows the one-time key for a certificate.
- **The certificate** lasts 30 days. A connected program renews it by itself in the last ten days, for a new key. A machine that was
  away until its certificate ended needs a new one-time key, and keeps its name and its workspaces.
- **Two programs with one certificate.** The first one keeps the connection. The second one, for instance on a copy of the machine's disk,
  is refused, and the page says that there is a copy.
- **After a cut** the program connects again within two seconds of the network being back.
- **A removed machine** is refused at once, and so is every program that shows its certificate.
- **Git goes through it too**, for what a thread pushes in a person's name, for imported code and for a server behind a relay. Inside the
  machine that is plain HTTP to one address, `platform.machine.internal`, which exists only in the closed network of a workspace. Git
  there speaks plain HTTP to no other address, and the connection to us is encrypted.

Every key, pairing, refusal, change and removal is in the [audit log](audit-log.md).

## Workspaces on a machine

Whoever makes a workspace chooses between our cloud and the machines of the organisation, never one of the machines: the one with the most
room gets it, and it stays there with its disk. A person's own workspace of Cowork and the workspaces of agents (of a project, of a review, of
a search) run in our cloud, unless [a pool](#pools) says otherwise. Where an installation has no cloud, every workspace runs on the
organisation's machines, these too.

- **The machine is away.** A running workspace goes on there and is reached again when the machine is back. One that starts waits
  for the machine, up to the time that every start has, and then says why it did not start. Stopping and deleting do not wait: what
  is left on the machine goes as soon as it is back.
- **The machine is connected and says nothing,** for example because its Docker hangs. We ask it again at each look and wait three seconds
  at most; until it answers it counts as away. Nobody else waits for it: each organisation has four places for work on its machines, a
  machine that left us waiting in the last ten minutes has one of them, and the workspaces in our cloud and of other organisations go on
  beside it. The log of the service says `machines.silent` once, with the machine.
- **The machine was removed.** Its workspaces cannot start any more and can only be deleted. We ask nothing of a removed machine: what is
  on its disk is its owner's.
- **The organisation is deleted.** Its workspaces and their disks are deleted on its machines too. The end of the organisation waits up to a
  week for a machine that is away; what is still on one after that, its owner removes there.
- **Backups.** The disks on a machine are not in our backups.

Over the API, `runsOn` of `POST /api/v1/orgs/{orgId}/workspaces` is `cloud` or `own_machines`, and `runsOn` of a workspace says whether its
machine `works`, is `away` or was `removed`, whether it `waits` for one, and its pool; only owners and admins see which machine it is.
`GET /api/v1/orgs/{orgId}/workspace-places` says where a new workspace can run now, and why not.

## Pools

A pool is a group of machines that do the same work, with a rule for who gets them: "Data centre 3, only for `payment-service`", "Windows, for whoever asks for it". A machine is
in one pool or in none. The machines that are in none stay one choice of their own, **Your own machines**.

| Used for | What it means |
| --- | --- |
| **Who asks for it** | Nobody gets it without choosing it. |
| **These repositories and people** | A new workspace with one of the repositories, or of one of the people, runs there when nobody chooses something else. |
| **All workspaces** | Every new workspace runs there when nobody chooses something else. |

Two more settings say how strict the pool is:

- **Only here.** The workspaces of the pool run on its machines and nowhere else: not in our cloud, and not on another machine. With *All workspaces* nothing of the organisation runs in our
  cloud, and any of its own machines may be chosen.
- **When the pool is full:** *wait*, or *use our cloud*. A pool with *Only here* always waits.

**"Only here" has no way around it.** The platform looks at the rule each time a workspace is made and each time one starts, whoever or whatever asks: the page, the API with a personal or a service token, a chat
program, an automation, an event of the Git server, a wake at a set time. It holds for the workspaces of agents too: of a project, of a review, of a search. Where the rule and a choice
disagree, the choice is refused with a sentence that names the pool. It also holds while `cloud.own_machines` is off for the organisation: then such a workspace does not start at all.

- **A repository is the one behind its address.** When the same repository is connected twice, once with an app and once with an access token, the rule holds for both. A copy under another address is
  another repository: name it too.
- **Repositories of two pools in one workspace.** When each pool wants it for itself, the workspace has no place and is refused; make one for each.
- **People.** A rule for a person holds for the workspaces that they own, not for the agents of a project that they happen to own.
- **Environments that are built ahead** are built in our cloud. One with a repository that must not be there is not built, and its page says why, once and not each night. A workspace on a machine installs what it needs itself.
- **The rule is about workspaces**, where code is checked out and run. What a page asks the Git server for, such as the changed files of a pull request, passes through our platform as before.
- **What was in our cloud before the rule** stays there until it is deleted: the disk of an older workspace, its snapshots, an environment that was built. Such a workspace cannot start any more; push what is in it before you
  make the rule, or loosen the rule for a moment. The page lists them before you save. The workspaces of agents hold only copies of what is in Git: they are deleted with the change and made again in the right place.
  The [index of the code](code-index-on-the-platform.md) that our platform kept goes within a minute, and none is made while the rule holds.

**A pool without room.** The workspace waits and says which place in the line it has. It starts by itself when a machine of the pool has room or comes back, in the order of the line: people before agents, and nobody
overtakes. (One that waits for nothing but a graphics card holds up only those that need one, too.) A workspace that has run already waits for its own machine, because its disk is there. What no machine of the pool can ever take, such as a size that is larger than each of
them, is refused at once. A pool with no machine yet, or whose machines are all away or paused, is waited for as well.

**Changing a pool, taking a machine out, removing a pool.** When a workspace could not start any more after the change, the page names each one and asks. What runs goes on until it stops. A workspace that waits for a pool that
was removed never started, holds nothing, and can only be deleted. Over the API the answer is 409 `affects_workspaces` with the list; the same request with `"accepted": true` does it.

**Emptying a machine**, before it is switched off, repaired or removed: **Empty the machine** pauses it and stops what runs there. The disks stay, and the workspaces start again when the pause ends. A workspace
does not move to another machine, because its disk does not.

While somebody works there, the page asks when it stops: in 10, 30 or 60 minutes, or now. With minutes, whoever may change files in one of its workspaces is told at once, above the open workspace, in the app and
by email, and can push until then. The machine takes no new workspace meanwhile. **Resume** calls it off, and another time takes the place of the first. The workspace of a project's agent
stops with the others and works again after **Resume**; nobody is told of it, because it holds only copies of what is in Git. **Remove** asks for the same first when somebody works there, because a workspace of a
machine that was removed cannot start any more.

A pool is not a border between people: whoever may use a machine is set on the machine (**trusted people only**), and the rule of the pool and that list both have to fit.

Over the API: `POST`, `PUT` and `DELETE` on `/api/v1/orgs/{orgId}/machine-pools`, `poolId` of `PATCH …/machines/{machineId}`, `POST …/machines/{machineId}/empty` (with `{"inMinutes": 10}` in so many minutes, up to a day; without a body at once), and `poolId` of
`POST /api/v1/orgs/{orgId}/workspaces`. `GET …/workspace-places?repositoryIds=…&size=…` says for these repositories which places there are, which one is the usual one, and what is in the way of each now.

Two things are simpler than they could be. Where `specs.full_depth` is off, the work of an agent for a full pool is not kept in the line of the project; it is refused with a sentence and can be started again. And an agent that is
idle on a machine of the pool is not put to sleep early for somebody who waits; it stops after its own time.

## Graphics cards

A workspace of the size **With a graphics card** has one card of its machine for itself, for as long as it runs. The size is in the list as soon as a machine that a person may use has a card
that is ready, and says its kind and its memory: "NVIDIA RTX PRO 6000 (96 GB)". Nothing of our plan has to include it, because the card is yours. A machine with two cards runs two such workspaces; a third one
waits in a pool, or is refused where nobody waits. Workspaces of the other sizes go to a machine without a card while there is one with room.

**What the machine needs besides:** the driver of the card, and something that tells Docker of it by the [Container Device Interface](https://github.com/cncf-tags/container-device-interface):

- **NVIDIA:** the [NVIDIA Container Toolkit](https://docs.nvidia.com/datacenter/cloud-native/container-toolkit/latest/install-guide.html) 1.18 or later, which writes the list of the cards
  itself, and Docker 28.3 or later, which reads it without a setting.
- **AMD, Intel and others:** the tool of their maker that writes such a list. `docker info` shows under *Discovered Devices* what Docker knows.

`nexgile-machine check` tries each card in a container that is as confined as a workspace, and says what is in the way; so does the page of the machine. A card counts from the moment that a workspace could really open it.

```json
"graphics": {
  "devices": ["nvidia.com/gpu=0", { "device": "vendor.test/card=a", "name": "Card for tests", "memoryGiB": 24 }],
  "libraries": { "image": "registry.acme.test/cuda-libraries@sha256:…", "folder": "/usr/local/cuda" }
}
```

| Setting | What it says |
| --- | --- |
| `graphics.devices` | The cards for workspaces, by Docker's names. Without it every card that Docker knows of NVIDIA, AMD and Intel; `[]` for none. `name` and `memoryGiB` where the program cannot find them out. A part of a card that you divided is a device of its own, such as `nvidia.com/gpu=0:1`. |
| `graphics.libraries` | An image with more than the driver, such as the libraries and the compiler of CUDA, and the folder in it. The machine fetches it once, keeps it once, and each workspace with a card reads it at `/opt/graphics`. The image of the workspaces has none of them, because they are many gigabytes. |

**In the workspace** the commands of a person and of an agent and the terminal have the devices of the card in `/dev`, and find the driver's libraries and programs (`nvidia-smi`) and those of `graphics.libraries` by themselves:
`LD_LIBRARY_PATH` names them, and `CUDA_HOME` where there is a compiler. The runner's own processes, the helpers of the editor and a chat that is kept apart get no card.

**What a card does not do here:**

- It is for computing. A window that is drawn in the workspace is still drawn by the processor.
- With `"isolation": "microvm"` a workspace gets none: the small virtual machine passes no card on.
- Containers that somebody starts inside a workspace get none.
- Nothing on the card is divided: a workspace has the whole of what one device is. How busy it is, the page does not say.

**How safe it is.** The driver of a card is a part of the machine's kernel, and a workspace with a card talks to it. That is one door more than the others have. On a machine with cards, keep the driver up to date, and let only
[trusted people](#how-safe-it-is) have workspaces there if the code that runs is not your own. A card that one workspace had goes to the next one, and most cards do not clear their memory in between: do not
share a machine with cards between people who must not see each other's data.

**When a card is gone** (its driver was updated, or it broke), what runs goes on as far as it can, and the workspace does not start again on that machine: it says that the machine has no card that is ready.
Another size in its settings starts it without one.

## Who may do what

Owners and Admins see the machines, pair them, pause them, empty them and remove them, and make the pools. Everybody else sees only that a workspace runs on a machine of
the organisation, in which pool, and whether it can be reached. A machine can be for **trusted people only**: then only the people that an Admin names, and
the Owners and Admins, have workspaces on it. A machine [with Windows or macOS](own-machines-windows-macos.md) always is.

## New versions

A new version of the program and of the image for the workspaces comes together. The program looks once an hour, and takes it in the hours that `updates` names, by its own clock; at
once when we do not support the old one any more; or when somebody types `nexgile-machine update`.

- **Signed.** Each release has a signature that the program checks with a key it was built with. A file that was changed on the way, a signature by somebody else and an older
  version are refused, and a refusal is on the page and in the audit log.
- **Tried first.** The image is fetched and tried, and the new program asked for its version, while everything goes on.
- **Workspaces go on.** Only the program starts again. Terminals and chats are without a connection for a second or two and come back by themselves. A workspace gets the new image at its next start.
- **It goes back by itself.** A new version that does not start, or finds no connection within five minutes, makes way for the one before. The page and the audit log say so. The same version is
  tried on three nights at most.

With `"automatic": false` nothing is taken by itself. A machine whose version we do not support any more gets no new workspace until somebody types `nexgile-machine update`.

## When something is wrong

`nexgile-machine status` says what it does now, `nexgile-machine check` what is wrong with the machine, and `journalctl -u nexgile-machine` what happened, one line of JSON each, without
keys, tokens or anything that a workspace wrote.

| What | What happens, and what to do |
| --- | --- |
| The machine sleeps, or its network is away | Workspaces go on. It is connected again within seconds of the network being back, also from another address. |
| Its clock is wrong | More than a minute off it gets no new workspace, because tokens end by the clock. `status` says by how much. Set up the time service of the system. |
| Its disk is full | It gets no new workspace. Give Docker's folder a larger disk, or delete workspaces that nobody needs: the disk of a deleted one goes seven days later, as in our cloud. |
| It was cloned | The copy is refused. Take `/var/lib/nexgile-machine` off the copy and pair it with a key of its own. |
| Its certificate ended, after 30 days away | Make a key for this machine again. It keeps its name and its workspaces. |
| It is gone for good | Remove it on the page. Its workspaces say so and can be deleted. What was pushed is on your Git server. |
| No workspace gets a graphics card | The page of the machine, `status` and `check` say why. Mostly: Docker does not know the card yet, or only root may open its devices ([above](#graphics-cards)). |
| A development server says `too many open files` or `EMFILE` | All workspaces of the machine together have more programs that watch files than Linux allows ([above](#what-the-machine-needs)). It takes effect at once, without a restart. |
| `Docker here has no image`, `The sandbox … does not start` | The words after it say why. Until it is right the machine gets no work. |

**You are told without looking at the page.** Whoever may look after the machines gets a notice in the app and an email, which they can switch off under their notifications, when nothing was heard of a
machine for ten minutes, when more than 85 % of its disk is in use, and when its program is older than what we work with. Each is said once: of an absence once for each and at most once an hour, of a
disk again after less than 80 % was in use. Nobody is told that a paused machine is away.

## Take everything off

```sh
sudo systemctl disable --now nexgile-machine
sudo nexgile-machine remove
sudo rm -rf /etc/nexgile-machine /etc/systemd/system/nexgile-machine.service /usr/local/bin/nexgile-machine
```

`remove` asks once, and then takes away the workspaces with their disks, the snapshots, the networks, the images and `/var/lib/nexgile-machine`. It touches nothing else of Docker. **What was not pushed is
lost.** Remove the machine on the page as well: from then on its certificate is refused. A machine that is removed there first stops its workspaces by itself as soon as it hears of it, and keeps their
disks until somebody types `remove`.

## What is different from a workspace in our cloud

- A thread gets no machine of its own, and no other workspace starts from a copy of the disk: they work in the one workspace.
- The disk has no limit of its own; the table above is what the platform counts with.
- Snapshots lie on the machine, and a disk that breaks takes them along. Nothing is copied to another region.
- We see no figures and no logs of its runner beyond its state.
- A person's own workspace of Cowork runs in our cloud, and the workspaces of agents do unless a pool wants them. In an installation without a
  cloud they run here too, on the machine with the most room.
- Systems inside your network that a relay names ([inner-systems.md](inner-systems.md)) are not reached through us: `network.reach` and `network.only` of the machine say what is, and nothing goes around
  them.

## Releasing a version

For Nexgile. `docs/cloud/own-machines.md` says how; who does it and when is the owner's decision.

1. **A key, once.** `bun apps/own-machine/scripts/release.ts key <file>` on a computer that is not connected writes the private key and prints the public one. The private key stays off every server and out
   of this repository. The public one goes into `RELEASE_KEYS` (`apps/platform-api/src/modules/own-machines/wire/release.ts`) before the first program is given to anybody.
2. **The version.** Raise it in `apps/own-machine/package.json`. It only ever goes up: machines refuse an older one.
3. **Build and sign.** `bun apps/own-machine/scripts/build.ts`, then `bun apps/own-machine/scripts/release.ts sign --key <file> --x64 <image> --arm64 <image>`. An image is `registry/name@sha256:…`, or
   one of this computer's Docker, which then goes into the release as a file of about 1.5 GB.
4. **Serve it.** Put the folder `dist/machine` where platform-api finds it (`OWN_MACHINES_DIR`), `release.json` and `release.json.sig` last. It is seen within a minute.
5. **Protocols.** What the two sides say to each other has a number (`MACHINE_PROTOCOL`, `PROTOCOLS`). Raise `min` only when every machine had weeks to update.
