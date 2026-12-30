# A workbench for an agent

A workbench is a computer with a shell: an agent types commands, writes files, loads packages and starts tests on it, as a person does at a terminal.
It is a [sealed box](sealed-box.md) that stays open for the time of a step, so what happens in it reaches nothing but the addresses that the area
allows.

This page says what a workbench is made of, what it may reach, and how to install it. The part of the Runtime that gives it to an agent is being
built (#2153): until then, nothing uses a workbench.

## What it is made of

There are four images. Each has a shell, Git, `curl`, `jq`, `ripgrep`, `make`, SQLite and the usual small programs.

| Image | What it has beside them |
| --- | --- |
| `general` | Python without packages |
| `python` | Python with `pip` and `venv` |
| `node` | Node.js with `npm` and `npx` |
| `java` | A JDK and Maven |

- **It has walls of its own kernel.** A workbench runs in gVisor alone. On a server without it, it is refused.
- **Nobody in it is an administrator.** The commands run as a user without rights, and the programs of the image cannot be changed. An agent writes into its folder `/work` and into `/tmp`, and what it writes there can be started.
- **Each command has an end.** It ends when its time is over, when it needs more memory, processes or disk than the step allows, or when somebody stops it, with everything that it has started. The answer says which of these it was.
- **Of a long output the beginning and the end are kept**, and the answer says how much is missing between them.
- **It lives for one step.** Another step, another run and another agent get another one. When a box ends in the middle, the folder comes back in a new one as it was after the last command.

## What it may reach

Nothing, unless the area says so. There are two lists, and a step can only take less than its area has.

**Sites.** The hosts that commands may reach, over https alone. The service opens each line itself and looks at the name, the port and the address
behind the name, and at the name that the program says when it begins to encrypt. A line that hides this name is refused. What a program says to an
allowed host inside of its encrypted line is not read: name only sites that may hear the data of the case.

**Packages.** A mirror for npm, for PyPI or for Maven, with a list of the packages that may be loaded: `left-pad`, `@acme/*`,
`org.apache.commons:*`. What a package of the list needs to run is loaded with it. Everything else is refused with a sentence, and the agent can ask
people for it.

- Programs ask a door inside of their box, `http://packages.box`, and only the service asks the mirror. `npm`, `pip` and `mvn` know this door from the start.
- **The login of the mirror never enters the box.** The service adds it.
- Only questions for a package go through: nothing can be given to a mirror, and no other address of it can be read.
- What was loaded is written down with its name, its version and its SHA-256.
- For Maven, tests and optional parts of a package are left out, and the plugins of a build stand on the list like every other package.

A company that lets no line out names its own mirror, such as Artifactory or Nexus. The site of the mirror has to be allowed too.

Programs of Java reach allowed sites with the certificates of the image alone. When your company opens encrypted lines with an authority of its own,
`curl`, Python, Node.js, `npm`, `pip` and Git trust it in a workbench, and Java does not. Maven is not touched by this, because it asks the door.

## Install it

It needs the [service of the sealed boxes](sealed-box.md#install-it), and there gVisor. In a cluster, turn it on in `my-values.yaml`:

```yaml
boxes:
  enabled: true
workbenches:
  enabled: true
```

The chart of a release names the four images. Empty the `repository` of one that nobody needs. When your cluster takes images from your own registry
only, copy them and name them: `workbenches: { images: { node: { repository: registry.example.com/agent-workbench-node } } }`.

On a machine with Docker, write this into `boxes.yaml`:

```yaml
workbenches:
  images:
    general: registry.example.com/nexgile/agent-workbench-general@sha256:…
    node: registry.example.com/nexgile/agent-workbench-node@sha256:…
```

| Setting of `workbenches` | Meaning |
| --- | --- |
| `images` | The images that there are here, by their names. At least one |
| `most` | So many workbenches are open at the same time (4). Another step waits for one |
| `processors` | So much of a processor each may have at most (2) |
| `limits` | What one may have at most: `seconds` that it lives (86400, at most 604800), `memoryMb` (4096), `processes` (1024), `diskMb` (4096). A step names less |

The folder of a workbench lies in the memory of the machine and never on its disk. So plan for each what its step may have: its memory, its disk, and
1.3 GB for packages, for the memory that programs share, and for the box itself. `boxes state` says how many are open and which images there are.

A line of the company's proxy, its certificates and sites in your own network are settings of the service, as for
[every box](sealed-box.md#settings-of-the-service): `network` and `sitesInside`. A mirror in your own network has to stand in `sitesInside`.

Install the images in the same version as the Runtime.

## For developers

| Part | Place |
| --- | --- |
| What a caller can ask | [`contracts/benches.ts`](../../packages/agent-runtime/src/contracts/benches.ts) |
| The service that keeps them | [`box/benches.ts`](../../packages/agent-runtime/src/box/benches.ts) |
| The door for packages | [`box/packages.ts`](../../packages/agent-runtime/src/box/packages.ts) |
| The program in the box | [`workbench/bench.py`](../../infra/agent-runtime/workbench/bench.py) |
| More than 50 written ways out | [`workbench/attacks.ts`](../../infra/agent-runtime/workbench/attacks.ts) |

The program is tested on your own machine, and the ways out in boxes as at a customer's:

```sh
bun test ./packages/agent-runtime/src/box/__tests__/benches.test.ts
for one in general python node java; do docker build -f infra/agent-runtime/workbench/Dockerfile --build-arg TOOLS=$one -t nexgile/agent-workbench-$one:dev .; done
sudo sh infra/agent-runtime/box/install-gvisor.sh
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=agent-workbench bun test ./infra/tests/agent-workbench.test.ts
```

With `NEXGILE_BOX_CLUSTER=agents` the ways out are tried in pods of a [cluster](sealed-box.md#for-developers) too.
