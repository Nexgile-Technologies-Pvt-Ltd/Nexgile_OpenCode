# The sealed box: where code runs

Some work needs a program: a sum over ten thousand rows, a chart, a file in another form. The Runtime never runs such a program beside itself. It hands it to a **sealed box**: a container that is made for this one call, has no network, no right, no secret and no word about the Runtime, and is thrown away afterwards. What can go wrong and what holds it is in the [threat model](../security/sealed-box-threat-model.md).

Without a service that makes boxes, code is refused. The one other way is [an account at another company](outside-places.md) that an administrator of the area connects, with a reason: then code and files leave your network.

## What a program finds

| In the box | |
| --- | --- |
| Languages | Python 3.12 and JavaScript (Node.js 24) |
| Folder | It starts in a folder with the files of its call. Every file that is new or changed at its end comes back, also from folders in it. A link does not |
| Output | What it prints, and its errors |
| Network | None. When the call names sites, it reaches those by `https` and `http`, and nothing else |
| Clock | The time, in UTC. The time zones of the world are there |
| Not there | A shell, `pip`, `npm`, other programs, and what an earlier call left behind |

A program ends at the first limit that it reaches. Then nothing of its files is used, and the reason stands in the answer: it took too long, needed too much memory, started too many processes, wrote too much, printed too much, or wrote too many files.

What a program does in a box changes nothing outside of it. So a call that was lost is made again, and nothing happens twice.

### The packages

The image has these packages for Python, each with its number and the digest of its files. Their licences are in the image, in `/usr/share/doc/nexgile/THIRD_PARTY_LICENSES.txt`. JavaScript has what Node.js brings.

| Package | Version | Licence | For |
| --- | --- | --- | --- |
| contourpy | 1.4.0 | BSD-3-Clause | One of the others needs it |
| cycler | 0.12.1 | BSD-3-Clause | One of the others needs it |
| et-xmlfile | 2.0.0 | MIT | One of the others needs it |
| fonttools | 4.69.1 | MIT | One of the others needs it |
| kiwisolver | 1.5.1 | BSD-3-Clause | One of the others needs it |
| lxml | 6.2.1 | BSD-3-Clause | One of the others needs it |
| matplotlib | 3.11.2 | PSF-2.0 | Charts as PNG, SVG and PDF |
| numpy | 2.5.5 | BSD-3-Clause AND 0BSD AND MIT AND Zlib AND CC0-1.0 | Numbers, series and matrices |
| openpyxl | 3.1.5 | MIT | Reads and writes Excel files |
| packaging | 26.4 | Apache-2.0 OR BSD-2-Clause | One of the others needs it |
| pandas | 3.1.2 | BSD-3-Clause | Tables: CSV, Excel, groups and sums |
| pillow | 13.0.0 | MIT-CMU | One of the others needs it |
| pyparsing | 3.3.3 | MIT | One of the others needs it |
| pypdf | 7.4.0 | BSD-3-Clause | Reads PDF files, takes pages out and puts them together |
| python-dateutil | 4.0.0 | BSD-3-Clause | One of the others needs it |
| python-docx | 1.2.0 | MIT | Reads and writes Word files |
| typing-extensions | 4.16.0 | PSF-2.0 | One of the others needs it |
| tzdata | 2026.6 | Apache-2.0 | One of the others needs it |
| xlsxwriter | 3.3.6 | BSD-2-Clause | Writes Excel files with charts |

## Two kinds of walls

| Way | What stands between the program and your machine | For |
| --- | --- | --- |
| **gVisor** | A kernel of its own for each box, on Docker or Kubernetes | All code, also code that an agent has written |
| **Container without rights** | The kernel of your machine, which takes only the calls that a program for numbers and files needs. Docker only | Code that people of your company have written. Code of an agent is refused |

At each start and once a day, the service lets a program of ours try to get out: to the internet, to where a cloud machine asks for its rights, to the socket of Docker, to other processes, to rights that it does not have. When only one of these ways is open, no code runs, and the service says which one it was. So a cluster whose network does not keep its rules, or a runtime that is only called gVisor, is found before it does harm.

## Allow it in an area

Code runs in an area only when three things are so. Whatever is missing, a program is refused with the reason, and never runs without a box.

1. The settings of the Runtime name the service ([install it](#install-it)), or the area has connected [an account outside](outside-places.md#connect-e2b).
2. An administrator [turns the part on on the page **New parts**](new-parts.md#turn-a-part-on-and-off), or the settings of the area do: `features: [sealed_box]` ([runtime.md](runtime.md#new-parts-of-an-area)).
3. An administrator of the area has allowed it, with a reason: on the page **Sealed box** of the [Console](console.md#sealed-box), or with `PUT /api/v1/areas/<area>/box` with `{ "isOn": true, "reason": "For the sums of the month" }`. A key cannot do it. Nobody has allowed it at the beginning.

A release with a script cannot be installed in an area without a box. One whose only programs are [judges](judges.md#a-program-of-your-own) can, because the work of its agents does not wait for them: there its judges say "not judged, no box here".

Who allowed it, who forbade it again, when and why stands in the record of the area (`code.turned_on`, `code.turned_off`). Forbidding it holds from the next program on; one that is at work comes to its end. The page, and `GET /api/v1/areas/<area>/box`, says to administrators, operators and auditors whether code may run, how strong the walls are, what the trial from the inside found, how many boxes are at work, and how many programs of the area came to a limit today.

## A program in a run

A program that a run needs has the same protection as an action, although it changes nothing outside:

- **A stop** holds it. A [stop](stops.md) of the run, the workflow, the agent, the release or the area lets no new program begin, and the run goes on by itself when the stop is taken away. One that ends the run takes the box away at once.
- **The rules for content** ([content-checks.md](content-checks.md)) look at everything that it prints and writes, as at every text from outside. When a program may reach a site, they also look at its text and its files before it begins, because it could send them out. What a rule hides has a sign in its place. A picture or another file that is no text goes through, and the record says that nobody has looked into it.
- **The record** has the whole program, the names, sizes and digests of its files, how it ended, and what it printed. Who may not see personal data sees only that it ran and how it ended.
- **After a stop in the middle** of the Runtime the run goes on: a program whose end is written down does not run again, and one whose answer was lost runs once more in a new box.
- **When all boxes are at work**, it waits for one, at most for an hour. When the service does not answer, or goes away while the program runs, it waits for five minutes. Then it is refused. When its box breaks, it gets another one, three times.

## Install it

The service is the program of the Runtime with another command, `boxes serve`, and has settings of its own. It has no database and knows neither areas nor cases. Give it a machine or a pod of its own: whoever reaches a Docker Engine is an administrator of its machine, and the Runtime must not be that.

- [In a cluster](#in-a-cluster), with the chart of the Runtime
- [On a machine with Docker](#on-a-machine-with-docker)
- [To try it on one machine](#to-try-it-on-one-machine), with Docker Compose

### In a cluster

The [chart of the Runtime](install.md) brings the service. A box is a pod in a name space for boxes alone, in which the network is closed and Kubernetes takes no pod with rights. The service may make and delete pods there and has no right anywhere else.

1. The cluster needs **gVisor** on some of its nodes, and a RuntimeClass that leads to it. Google GKE has it as "GKE Sandbox". On other clusters, [put it on a group of nodes](https://gvisor.dev/docs/user_guide/containerd/quick_start/). `kubectl get runtimeclass` then names `gvisor`. Leave the swap space of these nodes off, as Kubernetes wants it unless told otherwise: what a node puts aside on its disk does not count against the memory of a pod, so a box could hold more than it has.
2. The **network** of the cluster has to keep the rules of pods (NetworkPolicy). Calico and Cilium do, others only when that is turned on. You need not take our word for it: when the network does not, no code runs, and the service says so.

   Some networks close a new pod only a moment after it has started, and let everything through until then. So each box looks for itself: it tries to reach the cluster, the internet and the address where a cloud machine asks for its rights, and says that it is ready only when nothing has come through for two seconds. No program and no file of a case is in it before. On Amazon EKS, let new pods [start closed](https://docs.aws.amazon.com/eks/latest/userguide/cni-network-policy-configure.html) all the same (`NETWORK_POLICY_ENFORCING_MODE: strict`), because the other pods of the cluster do not look for themselves. In that mode each pod of the cluster needs a rule for what it may reach.
3. Make a key, and put it into the Secret with the files of the Runtime:

   ```sh
   openssl rand -hex 32 > boxes-key
   kubectl create secret generic agents-files --from-file=ledgerly-key --from-file=release.pub --from-file=boxes-key --dry-run=client -o yaml | kubectl apply -f -
   ```

4. Name the service in `runtime.yaml`. `agents` is the name of the installation:

   ```yaml
   boxes:
     address: http://agents-boxes:4160
     # inside of the cluster, and only the Runtime reaches this port
     requireTls: false
     key: { file: /run/secrets/agents/boxes-key }
   ```

5. Turn it on in `my-values.yaml`:

   ```yaml
   boxes:
     enabled: true
     keySecret: { name: agents-files }
     runtimeClass: gvisor
     # the nodes that have gVisor. On GKE: sandbox.gke.io/runtime: gvisor
     nodeSelector: { boxes: "true" }
     settings:
       most: 10
       # what no box may ever reach: the service tries it at each start
       unreachable:
         - { name: the database, host: database.example.com, port: 5432 }
   ```

6. `helm upgrade agents ./nexgile-agents --values my-values.yaml --set-file settings=runtime.yaml --wait`, and look at it:

   ```sh
   kubectl exec deployment/agents -- nexgile-agent-runtime boxes state
   ```

   It says which walls there are and what the trial from the inside found.

When programs may reach sites, `boxes.targets` opens the network of the service for them, as `network.targets` does for the Runtime. The programs themselves have no network even then: the service takes their requests, and lets through what the call names. When your company reaches the internet through a proxy, name it in `boxes.settings.network`, and open `boxes.targets` for the proxy alone.

There is one service, and while a new one takes its place, programs wait. Whoever has a machine for the boxes alone takes the way with Docker: the service then runs outside of the cluster.

### On a machine with Docker

1. Install [gVisor](https://gvisor.dev/docs/user_guide/install/), and run `sudo runsc install`. `docker info` then names `runsc` among its runtimes.
2. Make a key for the Runtime and the service: `openssl rand -hex 32`.
3. Write `/etc/nexgile-agents/boxes.yaml`:

   ```yaml
   listen: 0.0.0.0:4160
   key: { file: /etc/nexgile-agents/boxes-key }
   # with its digest, from the list of images of the release
   image: registry.example.com/nexgile/agent-box@sha256:…
   docker: {}
   # what no box may ever reach: the service tries it at each start
   unreachable:
     - { name: the database, host: db.example.com, port: 5432 }
   ```

4. Start it: `nexgile-agent-runtime boxes serve`. The user that it runs as has to reach `/var/run/docker.sock`.
5. Name it in the settings of the [Runtime](runtime.md#settings), and start the Runtime again:

   ```yaml
   boxes:
     address: https://boxes.example.com
     key: { file: /etc/nexgile-agents/boxes-key }
   ```

   The key opens the service to whoever has it. Between two machines it goes over `https`, with a proxy in front of the service. `http://` is only for the same machine, or for a closed network when you write `requireTls: false`.

6. Try it: `nexgile-agent-runtime boxes state` says which walls there are and what the trial from the inside found.

### To try it on one machine

With a copy of this repository and Docker, the [made-up company](install.md#try-it-on-one-machine) also has sealed boxes:

```sh
docker compose -f infra/agent-runtime/compose.yaml -f infra/agent-runtime/compose.boxes.yaml up
```

Sign in as Ida, open the page **Sealed box**, and allow code in the area. The boxes are containers without rights. With gVisor on your machine, put `NEXGILE_TRY_BOXES=gvisor` in front of the command. The same two files with `down -v` take everything away.

Whoever works on the Runtime itself takes `bun run agents:dev --boxes` ([local-stack.md](local-stack.md)).

### Try a program

`boxes try` asks the service as the Runtime does, with its settings:

```sh
nexgile-agent-runtime boxes try sum.py --file prices.csv --out result
```

The program finds `prices.csv` in its folder. What it prints comes to the terminal, and the files that it writes come into `result`. `--site prices.example.com` lets it reach this site.

## Settings of the service

| Setting | Must | Meaning |
| --- | --- | --- |
| `listen` | no | Address and port (`127.0.0.1:4160`) |
| `key` | yes, secret | The Runtime sends it with each call. At least 32 random characters |
| `oldKey` | no, secret | The one before. It counts as well, [while the key is changed](change-secrets.md#the-keys-of-the-services-beside-the-runtime) |
| `image` | yes | The image of the box, with its digest |
| `docker.address` | no | The Docker Engine (`unix:///var/run/docker.sock`). `http://` only for one that nobody else reaches |
| `docker.gvisor` | no | The name of gVisor among the runtimes of Docker (`runsc`). `false`: containers without rights, for code of your own people alone |
| `kubernetes` | in place of `docker` | The service runs in a cluster and makes pods there: `runtimeClass` (`gvisor`), `namespace` (its own), `nodeSelector` and `tolerations` for nodes that have gVisor, `pullSecrets`, and `requests` with `memoryMb` and `processors` for what a box asks a node for |
| `name` | no | When two services share a Docker Engine, each has its own (`agents`). At its start a service takes away the boxes that it left behind under this name |
| `most` | no | So many boxes work at the same time (10) |
| `warm` | no | So many boxes wait for the next call, so that it begins at once (2) |
| `waitSeconds` | no | So long a call waits for a free box, and is refused then (60) |
| `processors` | no | So much of a processor a box has (1). When all processors of the machine have work, a box of Docker gets a quarter of what the Runtime gets, so people wait no longer for a page or an answer |
| `limits` | no | What one call may have at most: `seconds` (60), `memoryMb` (512), `processes` (64), `diskMb` (100), `outputKb` (1024) and `files` that come back (100) |
| `endsWithInput` | no | `true`: it stops when its standard input ends. For a program that starts it, as `nexgile-agents dev` does |
| `sitesInside` | no | Sites in your own network that a call may name, such as `*.intranet.example.com`. Without it, a name that leads into your network is refused also when a call names it |
| `unreachable` | no | More places for the trial at the start, each with `name`, `host` and `port`. Name your database, and what else must never be reached |
| `browser` | no | Boxes with a browser, in which an agent opens pages of allowed sites: their `image`, and `most`, `warm`, `processors` and `limits` ([web.md](web.md#install-the-browser)). `readers`: so many browsers that read [websites for knowledge bases](knowledge-bases.md#websites-that-need-their-scripts). Only with gVisor |
| `computers` | no | Computers that stay open for an agent, made from the image of `browser`: `most`, `processors` and `limits` ([computer.md](computer.md#install-it)). Only with gVisor |
| `workbenches` | no | Computers with a shell that stay open for an agent: their `images`, and `most`, `processors` and `limits` ([workbench.md](workbench.md#install-it)). Only with gVisor |
| `network` | no | How the service reaches the sites that a call names: `proxy`, `noProxy`, `otherProxies`, `only` and `certificates`, as in the [settings of the Runtime](runtime.md#settings). A program in a box trusts these certificates too when it may reach a site |

A box takes `memoryMb` and `diskMb` and 192 MB for itself: its folder lies in memory, not on the disk of the machine. Ten boxes with the usual limits need 8 GB when all of them take what they may.

The service answers `/health/live` without a key as long as it lives. Its log is one JSON object a line, as that of the Runtime: `boxes_work` and `boxes_do_not_work` with the reason, `box_not_made`, `box_not_taken_away`, and `boxes_of_before_taken_away` at the start after it was killed. It never says what a program was or printed: of a browser, a desktop or a shell that wrote errors, it has their kind, the place in our program and how much was written (`browser_said`). [What to do with each line](log.md#sealed-boxes-browsers-and-computers).

## How fast it is

A box that is kept warm (`warm`) begins at once. When more programs come at the same moment than boxes wait, each of the others waits for a box to be made. The page **Sealed box** shows the time that 95 of 100 programs of the last hour needed for their start, and the numbers `nexgile.code.*` go to [your own dashboards](telemetry.md).

Measured on 28 December 2026 on a machine with 4 processors, with Docker and nothing else at work, 95 of 100 starts were faster than:

| | gVisor | Container without rights |
| --- | --- | --- |
| A box that is kept warm | 0.03 s | 0.01 s |
| One program after the other without a pause, two boxes warm | 0.17 s | 0.12 s |
| A new box for each | 0.18 s | 0.13 s |
| 50 programs at the same moment (`most: 50`), each at work for some seconds | 5.7 s | 3.1 s |

While these 50 programs took all processors, the Runtime on the same machine answered each request within 10 ms. In a cluster a new box is a new pod, and it looks at its network for two seconds before it takes a program, so it is there after about three seconds. So let some wait there: `warm: 5`.

## When something is wrong

| The service says | What helps |
| --- | --- |
| `Docker does not answer at …` | Is Docker running, and may the user of the service open its socket? It looks again every 15 seconds |
| `The service of the sealed boxes does not take the key of this Runtime` | `boxes.key` of the Runtime and `key` of the service are not the same. To [change the key](change-secrets.md#the-keys-of-the-services-beside-the-runtime) the service takes both for a while |
| `The service of the sealed boxes gave no answer that makes sense` | Take the Runtime and the service from the same release, and look whether something else answers at that address, such as a proxy |
| `Docker has no runtime "runsc"` | Install gVisor, or name its runtime in `docker.gvisor` |
| `The image of the box is not there and cannot be loaded` | Load it by hand with `docker pull`, and look at what that says. A registry of your own may need a login |
| `The disk of Docker is full` | Make room, for example with `docker system prune`. The service looks again every 15 seconds and goes on by itself |
| `The walls of the box have a hole` | It names what could be reached, or says that the network of a new box stayed open. In a cluster, look first whether the rule is there: `kubectl get networkpolicy --all-namespaces --selector app.kubernetes.io/part-of=nexgile-agents` names it beside the boxes. When it is, the network does not keep the rules of pods: take a network that does |
| `The box does not say whether its network is closed` | The image of the box is older than the service. Take both from the same release |
| `The boxes are said to run in gVisor, and they do not` | The runtime of that name is another program |
| `All boxes are at work, and none became free in time` | More boxes (`most`) or a longer wait |

## For developers

`packages/agent-runtime/src/box` has both sides: `RemoteBoxes` asks the service, `BoxKeeper` makes boxes with `DockerBoxes` or `KubernetesBoxes`. `infra/agent-runtime/box` has the image. More than 60 written attacks stand in [`attacks.ts`](../../infra/agent-runtime/box/attacks.ts), and everybody can start them:

```sh
docker build -f infra/agent-runtime/box/Dockerfile -t nexgile/agent-box:dev .
sudo sh infra/agent-runtime/box/install-gvisor.sh
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-box bun test ./infra/tests/agent-box.test.ts
```

In pods of a cluster of [kind](https://kind.sigs.k8s.io), behind the rules of the chart:

```sh
kind create cluster --name agents --config infra/agent-runtime/kind/cluster.yaml --wait 180s
sh infra/agent-runtime/kind/gvisor.sh agents
NEXGILE_BOX_CLUSTER=agents NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-box bun test ./infra/tests/agent-box.test.ts
```

The box with a browser has its image in `infra/agent-runtime/browser`, and the pages that attack it in [`attacks.ts`](../../infra/agent-runtime/browser/attacks.ts):

```sh
docker build -f infra/agent-runtime/browser/Dockerfile -t nexgile/agent-browser:dev .
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-browser bun test ./infra/tests/agent-browser.test.ts ./infra/tests/agent-computer.test.ts
```

With `NEXGILE_BOX_CLUSTER=agents` they run in pods of the cluster too. The box with a shell has a [guide of its own](workbench.md#for-developers).

About half of the attacks on the box for programs run a second time in a container without walls, where they have to work: an attack that can never work shows nothing.
