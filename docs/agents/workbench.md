# A workbench for an agent

A workbench is a computer with a shell: an agent types commands, writes files, loads packages and starts tests on it, as a person does at a terminal.
It is a [sealed box](sealed-box.md) that stays open for the time of a step, so what happens in it reaches nothing but the addresses that the area
allows.

People see every command while it runs, stop it, or take the workbench over and go on with their own hands.

This page says how a project gives one to an agent, what it may reach, and how to install it.

## How it is written

A step of the kind `workbench` lets one agent work until something is there:

```yaml
- id: repair
  title: Repair the files
  kind: workbench
  agent: data-clerk
  goal: Unpack the delivery, repair the files that do not fit with a script, and hand out a table of them and the script.
  with: { archive: "${input.archive}" }
  workbench:
    image: python
    network:
      connection: computers
      packages: { pypi: [charset-normalizer] }
    commands: 200
    command_seconds: 300
    memory_mb: 2048
    disk_mb: 1024
    keep: 14d
    ask: { to: role:data-team, deadline: 4h, stand_in: role:data-head }
  budget: { money: { amount: "2.00", currency: USD } }
  timeout: 30m
```

| Field | What it says |
| --- | --- |
| `agent` | Who works there. Its file says how it works, and the shape of the result is its `output`. It keeps its own tools, and has no helpers |
| `goal` | What has to be there at the end. What comes from outside stands in `with`, never here |
| `workbench.image` | What is installed: `general`, `python`, `node` or `java` ([below](#what-it-is-made-of)) |
| `workbench.network` | A connection for [the web](web.md) whose settings allow it, and the `sites` and `packages` that this step may use of it. Left out: the commands reach nothing |
| `workbench.repositories`, `checks` | [Git repositories](repositories.md) of the company, of which copies lie in the folder, and how long the agent waits for what the server checks |
| `workbench.commands`, `command_seconds` | The most commands of the step (200), and the longest time of one (600) |
| `workbench.processors`, `memory_mb`, `disk_mb` | What it is made of (2, 2048 and 1024). The server of the boxes can allow less |
| `workbench.keep` | How long people can open its folder at the case after the step |
| `workbench.ask` | Who says yes to a package that is not named here, and who may take the workbench over beside the operators. Left out: nobody is asked, and such a package is refused |
| `budget`, `timeout` | For the whole step. The time in which it waits for a person or for a free workbench, and the time in which a person works on it, do not count |

`${steps.repair.output.result}` is what the agent answers in the shape of its `output`, and `${steps.repair.output.files}` are the numbers of the files that it
handed out.

An agent can also have the same `workbench` in its own file. Then it has the tools in every step of the kind `agent` that it does, and its box begins with
the first command.

## What the agent can do there

| Tool | What it does |
| --- | --- |
| `run` | Runs a command and waits for its end. The next command begins in the folder in which this one ended |
| `start_in_background`, `look_at`, `stop` | A command that goes on, such as a server or a long test; its output so far; its end |
| `read_file`, `write_file`, `change_file`, `list`, `find` | Files of its folder `/work` |
| `bring_in` | Lays a file of the case into the folder. The files of the input are in `/work/given` from the start |
| `hand_out` | Makes a file of the folder a [file of the case](files.md). People get only what is handed out |
| `ask_for_package` | Asks the people of `ask` for one more package, for this run |
| `make_branch`, `commit`, `push`, `open_pull_request`, `read_checks`, `answer_review` | With `repositories`: [work in Git](repositories.md#on-the-workbench) |

- **It does nothing twice.** Each command has a key. When the Runtime is ended in the middle and asks again, it gets the answer of the first time.
- **A box can end, the work does not.** After each command the folder is kept, encrypted with the key of the case. When the box ends, another one goes on with
  the folder as it was after the last command. A command that was at work in that moment is not run again: the agent hears that nobody knows how far it came.
- **What a command prints is data.** The model reads it with a mark around it that no program can know, and nothing in it gives the agent a tool, an address or
  a right. The same holds for the name of a file, and for what Git and its server say when a repository does not come.
- **The rules of the area hold.** The [content rules](content-rules.md) read what a command prints before the agent does. What the area hides is a sign for the
  agent and the true value in its files. When commands can reach a site, the rules for what goes to other systems read each command and each file too, and
  what the connection hides (`hide`) holds the command back.
- **An amount that a command printed** counts as calculated, like one from a [small program](calculate.md), when a rule wants to know where an amount comes from.
- **Every command is in the [record](record.md)**: who ran it, the beginning and the end of what it printed, how it ended, which addresses it reached and which
  were refused, and each package with its version and its SHA-256.

A command that can reach a site can also send something there. So an agent with `sites` needs `mode: act`, and nobody is asked before a command is run: name
only sites that may get what the agent has. For something that needs a yes, such as an order or a booking, use an [action](approvals.md).

## Watch it, stop it, take it over

The page of the run in the Console has a card for each workbench, and the card opens the page **Workbench**. It shows each command and what it printed as it
runs, how much of the time, the commands, the money and the folder is used, the files that go out, and what was refused and why. Below stands everything that
was done there, one line for each command, file and package. In a long list you can look for a command, a file or a word that a command printed at its end.

- **Stop** ends the command that is at work, and the box. When somebody presses **Go on**, another box goes on with the same folder.
- **Take over** gives you a terminal in the same folder. The agent waits. Give it back, and the agent hears that a person has worked there and looks before it
  goes on. What you did is in the record with your name. A workbench that nobody touches for 30 minutes goes back by itself.
- **The folder** can be opened at the run until its time is over (`keep`). Then it is deleted. What was handed out stays with the case.

Who sees the values of the cases sees the commands and the folder. Taking over is for operators and for the people of `ask`. An administrator who sees no values
gets neither. When the run has read something [with the access of a person](person-access.md), operators do not see it, and then its workbench is only for the
people of `ask`.

## In Studio

**Add a step** has "Work on a workbench". The side page asks for the agent, its goal, the image, what may be reached and how long the folder stays, and says
at once when a site stands outside of what the connection allows. For an agent, the switch **A workbench with a shell** gives it one in every step in which it
works. The card of the step says what is on it and what it reaches, such as "Sealed · Python · packages only · 30 minutes · USD 2.00". While somebody tries
the workflow, the step shows the commands as they run, with **Watch** and **Stop**.

## Turn it on

An administrator [turns on **Workbenches for agents**](new-parts.md#turn-a-part-on-and-off) on the page **New parts**, with **The web** beside it, and **Files** for what is handed out. In the settings file the same is
`features: [sealed_box, web, workbench]`, and `files`. Without them, a release that has a workbench is
not activated there, and nothing else changes.

What commands may reach stands in a connection of the kind `web`, in the settings or in the Console under **Connections**:

```yaml
kind: web
settings:
  sites: [files.example.com]
  programs: true
  packages:
    pypi: { address: https://pypi.org/simple }
    npm:
      address: https://npm.example.com/all
      only: [typescript, "@acme/*"]
      login: { name: agents }
secrets:
  packages.npm: { env: NPM_PASSWORD }   # or `stored`: an administrator gives it on the page
```

| Setting | Meaning |
| --- | --- |
| `programs` | `true`: commands may reach `sites` too. Without it, `sites` are only for pages that an agent opens |
| `packages` | From where packages come: `npm`, `pypi` or `maven`, each with the `address` of the registry or of your mirror |
| `packages.….only` | Only these, with what they need themselves. Left out: every package that is there |
| `packages.….hosts` | Other hosts to which the mirror sends for the files. For the usual registries they are known |
| `packages.….login` | With which account the Runtime asks there. The password is a secret of the area, and it goes to this address only |

In the Console all of this stands in the form of the connection: **Commands of agents may reach these sites, too**, and one group for each place of packages.

A connection with `packages` alone needs no `sites` (`sites: []`). A project names what it needs of all this. The area is the wider border: what it does not
allow is reached by no project, and people are not even asked for a package that the area refuses. A connection that allows more than before needs the yes of
a [second administrator](connections.md#which-kinds-there-are).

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

Nothing, unless the area and the project say so. There are two lists, and a step can only take less than its area has.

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

## After a restore

When the database [came back from a backup](restore.md), a site still knows what a command has sent since then, and the Runtime does not. So before the first
command of such a run that can reach a site, an operator gets a question: whether the commands go on, or what they were to do is done already, or is not to be
done at all. They are asked once for each step. A workbench that reaches no site goes on without a question.

The folder is the one of the backup. When the objects of that time were already replaced by newer ones, it cannot be opened any more, and the step fails with
`data_deleted`.

## Tests

A [test](tests.md) of a package with a workbench runs its commands in a true box of the area, so the area needs one. In a test:

- the commands reach no site, whatever the package names,
- packages come from the mirror of the area, and without its login: a mirror that wants one gives nothing in a test,
- a question for a package is answered as the test says, and nobody is asked,
- what lies in an archive stands in the test:

```yaml
input:
  archive:
    name: delivery.zip
    files:
      - { name: prices/north.csv, text: "article;price\n1001;12.40" }
      - { name: prices/south.csv, text: "article,price\n1001,12.40" }
```

A try in Studio works in the same way with made-up systems. With the connections of a test area, commands reach the sites that the area allows. Whoever tries
it reads the commands in Studio and answers for a package there. Nobody can take the workbench over in a try.

## What it does not do

- **It has no screen.** For work on a page there is [a computer with a browser](computer.md).
- **It reaches only https.** No database, no SSH, no mail and no other port. For those there are [connections](connections.md), which know their rights.
- **It keeps no secret for a command.** Nobody can give a password or a key to a workbench: what a command needs one for goes over a connection.
- **It is not looked at for viruses.** What it hands out is a file from outside like every other.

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
| The step: every command once, the folder, stop, take over | [`workbenches/`](../../packages/agent-runtime/src/workbenches) |
| The service that keeps the boxes | [`box/benches.ts`](../../packages/agent-runtime/src/box/benches.ts) |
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
