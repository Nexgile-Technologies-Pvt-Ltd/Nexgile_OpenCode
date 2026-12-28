# The sealed box: where code runs

Some work needs a program: a sum over ten thousand rows, a chart, a file in another form. The Runtime never runs such a program beside itself. It hands it to a **sealed box**: a container that is made for this one call, has no network, no right, no secret and no word about the Runtime, and is thrown away afterwards. What can go wrong and what holds it is in the [threat model](../security/sealed-box-threat-model.md).

Without a service that makes boxes, code is refused. There is no other way for it to run.

## What a program finds

| In the box | |
| --- | --- |
| Languages | Python 3.12 and JavaScript (Node.js 22) |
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

## Install it

The service is the program of the Runtime with another command, `boxes serve`, and has settings of its own. It has no database and knows neither areas nor cases. Give it a machine or a pod of its own: whoever reaches a Docker Engine is an administrator of its machine, and the Runtime must not be that.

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

### Try a program

```sh
nexgile-agent-runtime boxes try sum.py --file prices.csv --out result
```

The program finds `prices.csv` in its folder. What it prints comes to the terminal, and the files that it writes come into `result`. `--site prices.example.com` lets it reach this site.

## Settings of the service

| Setting | Must | Meaning |
| --- | --- | --- |
| `listen` | no | Address and port (`127.0.0.1:4160`) |
| `key` | yes, secret | The Runtime sends it with each call. At least 32 random characters |
| `image` | yes | The image of the box, with its digest |
| `docker.address` | no | The Docker Engine (`unix:///var/run/docker.sock`). `http://` only for one that nobody else reaches |
| `docker.gvisor` | no | The name of gVisor among the runtimes of Docker (`runsc`). `false`: containers without rights, for code of your own people alone |
| `kubernetes` | in place of `docker` | The service runs in a cluster and makes pods there: `runtimeClass` (`gvisor`), `namespace` (its own), `nodeSelector` and `tolerations` for nodes that have gVisor, `pullSecrets`, and `requests` with `memoryMb` and `processors` for what a box asks a node for |
| `name` | no | When two services share a Docker Engine, each has its own (`agents`). At its start a service takes away the boxes that it left behind under this name |
| `most` | no | So many boxes work at the same time (10) |
| `warm` | no | So many boxes wait for the next call, so that it begins at once (2) |
| `waitSeconds` | no | So long a call waits for a free box, and is refused then (60) |
| `processors` | no | So much of a processor a box has (1) |
| `limits` | no | What one call may have at most: `seconds` (60), `memoryMb` (512), `processes` (64), `diskMb` (100), `outputKb` (1024) and `files` that come back (100) |
| `sitesInside` | no | Sites in your own network that a call may name, such as `*.intranet.example.com`. Without it, a name that leads into your network is refused also when a call names it |
| `unreachable` | no | More places for the trial at the start, each with `name`, `host` and `port`. Name your database, and what else must never be reached |

A box takes `memoryMb` and `diskMb` and 192 MB for itself: its folder lies in memory, not on the disk of the machine. Ten boxes with the usual limits need 8 GB when all of them take what they may.

The service answers `/health/live` without a key as long as it lives. Its log is one JSON object a line, as that of the Runtime: `boxes_work` and `boxes_do_not_work` with the reason, `box_not_made`, `box_not_taken_away`, and `boxes_of_before_taken_away` at the start after it was killed. It never says what a program was or printed.

## When something is wrong

| The service says | What helps |
| --- | --- |
| `Docker does not answer at …` | Is Docker running, and may the user of the service open its socket? It looks again every 15 seconds |
| `Docker has no runtime "runsc"` | Install gVisor, or name its runtime in `docker.gvisor` |
| `The image of the box is not there and cannot be loaded` | Load it by hand with `docker pull`, and look at what that says. A registry of your own may need a login |
| `The walls of the box have a hole` | It names what could be reached. In a cluster, the network does not keep the rules of pods: take a network that does |
| `The boxes are said to run in gVisor, and they do not` | The runtime of that name is another program |
| `All boxes are at work, and none became free in time` | More boxes (`most`) or a longer wait |

## For developers

`packages/agent-runtime/src/box` has both sides: `RemoteBoxes` asks the service, `BoxKeeper` makes boxes with `DockerBoxes` or `KubernetesBoxes`. `infra/agent-runtime/box` has the image. More than 60 written attacks stand in [`attacks.ts`](../../infra/agent-runtime/box/attacks.ts), and everybody can start them:

```sh
docker build -f infra/agent-runtime/box/Dockerfile -t nexgile/agent-box:dev .
sudo sh infra/agent-runtime/box/install-gvisor.sh
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-box bun test ./infra/tests/agent-box.test.ts
```

About half of them run a second time in a container without walls, where they have to work: an attack that can never work shows nothing.
