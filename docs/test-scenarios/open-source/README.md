# The whole product, tested with real systems

The product's own tests use small made-up repositories. Here it is tested with 14 large open-source systems of many services,
as a company would use it: from signing up to merged code, and to the day the old system is closed. Each of 14 people works alone,
on a machine of their own, with another system and another story. **Everybody goes through every feature.** One of the 14 groups of
features is theirs *in depth*: that group they test to its last corner case.

| Who | The company's system | The older system it replaces | In depth |
| --- | --- | --- | --- |
| dev209 | [juspay/hyperswitch](https://github.com/juspay/hyperswitch) (Rust; 5,065 files) | [aws-samples/aws-mainframe-modernization-carddemo](https://github.com/aws-samples/aws-mainframe-modernization-carddemo) (COBOL, JCL, BMS) | Approval and rules: signatures, publishing, labels, personal data, controls, audit |
| dev39 | [spinnaker/spinnaker](https://github.com/spinnaker/spinnaker) (Java, Kotlin, Groovy, TypeScript; 15,791 files) | [Netflix/asgard](https://github.com/Netflix/asgard) (Groovy, GSP) | Cloud workspaces: chats, terminal, browser, files, AI connections |
| dev168 | [dotnet/eShop](https://github.com/dotnet/eShop) (C#, Razor; 1,111 files) | [dotnet-architecture/eShopModernizing](https://github.com/dotnet-architecture/eShopModernizing) (C# WebForms, WCF, WinForms) | Connecting code: Git hosts, uploads, templates, specs in a repository |
| dev6 | [FudanSELab/train-ticket](https://github.com/FudanSELab/train-ticket) (Java (over 40 services), JavaScript, Python, Go; 2,829 files) | [cicsdev/cics-genapp](https://github.com/cicsdev/cics-genapp) (COBOL for CICS, JCL) | From spec to merged code: work items, trackers, cloud runs, pull requests, releases |
| dev170 | [opencrvs/opencrvs-core](https://github.com/opencrvs/opencrvs-core) (TypeScript; 3,168 files) | [oracle-samples/db-sample-schemas](https://github.com/oracle-samples/db-sample-schemas) (PL/SQL) | Several projects and products: programmes, requests, forks, variants, places, goals |
| dev18 | [cortexproject/cortex](https://github.com/cortexproject/cortex) (Go; 10,851 files) | [ganglia/monitor-core](https://github.com/ganglia/monitor-core) (C, Python) | What Nexgile knows of the code: index, graph, history, search, owners, findings |
| dev24 | [StackStorm/st2](https://github.com/StackStorm/st2) (Python; 3,005 files) | [IBM/IBM-Z-zOS](https://github.com/IBM/IBM-Z-zOS) (REXX, JCL, assembler, Python) | The agent: Ask the agent, drafting, skills, automations, MCP, questions for people |
| dev12 | [macrozheng/mall-swarm](https://github.com/macrozheng/mall-swarm) (Java, with Chinese comments and documents; 782 files) | [macrozheng/mall](https://github.com/macrozheng/mall) (Java) | Replacing an old system: batch jobs, lost programs, parity, data, switch-over |
| dev111 | [magda-io/magda](https://github.com/magda-io/magda) (Scala, TypeScript; 3,201 files) | [GetDKAN/dkan](https://github.com/GetDKAN/dkan) (PHP) | Knowledge: files, document systems, sources, feedback, designs in Figma, old specs |
| dev223 | [delimitrou/DeathStarBench](https://github.com/delimitrou/DeathStarBench) (C++, Thrift, Lua, Go, Python; 3,777 files) | [sitemule/noxDB](https://github.com/sitemule/noxDB) (RPG and C for IBM i) | Test cases, test runs and bugs; plans, limits, operation of the cloud |
| dev172 | [eclipse-ditto/ditto](https://github.com/eclipse-ditto/ditto) (Java (Pekko), JavaScript; 7,692 files) | [fluisgirardi/pascalscada](https://github.com/fluisgirardi/pascalscada) (Pascal (Lazarus)) | Writing specs together: documents, designs, contracts, templates, versions, files |
| dev177 | [egovernments/DIGIT-OSS](https://github.com/egovernments/DIGIT-OSS) (Java, JavaScript (React); 21,567 files) | [abapGit/abapGit](https://github.com/abapGit/abapGit) (ABAP) | Reading existing code: reverse engineering, features, rules and their evidence |
| dev149 | [open-telemetry/opentelemetry-demo](https://github.com/open-telemetry/opentelemetry-demo) (Go, Java, C#, C++, Python, Ruby, Rust, PHP, Elixir, Kotlin, TypeScript; 664 files) | [SalesforceFoundation/NPSP](https://github.com/SalesforceFoundation/NPSP) (Apex, Lightning) | The desktop app and what it shares with the web app: editor, artifacts, pages, settings |
| dev200 | [magma/magma](https://github.com/magma/magma) (C, C++, Go, Python; 9,271 files) | [2600hz/kazoo](https://github.com/2600hz/kazoo) (Erlang) | Accounts, organisations, roles and sign-in |

The code is cloned to the tester's machine at a pinned commit and put into the local stack's made-up GitHub. **Nothing of it is ever
committed here**, quoted in an issue at more than a line, or shown in a picture: it belongs to its authors, under their licence.

## Start

`DEEPSEEK_API_KEY` has to be in the environment of the session. It is read from there and written nowhere.

```sh
bun install
bun run oss:harness up              # Docker, the runner image (5 minutes the first time), the stack, DeepSeek, the recorder
bun run oss:harness start <dev>     # both systems, an organisation, a project for each: under 3 minutes
bun run oss:harness status <dev>    # what runs, what was spent, which answers failed or were slow, what is left
bun run oss:harness missing <dev> workspace     # each page, route and channel of a group that is not tested yet
```

Sign in at http://localhost:5180 as `owner@acme.test`; the page of the development sign-in has seven more people. E-mail arrives at
http://localhost:8025. The commands of the made-up Git hosts and document systems are in [local-stack.md](../../cloud/local-stack.md).
Read what the product is told about a system's code in the checkout under `infra/.data/oss/<name>`.

- **The model** is DeepSeek, behind the stack's fake model, because a runner may reach nothing else: `scripted-0dee5eef` is
  `deepseek-flash` (it also reads pictures), `scripted-0dee5eff` is `deepseek-v4-pro`. `start` connects both. A second organisation
  uses the same address, `http://host.docker.internal:4120/v1`, with any key.
- **The budget** is 60 US dollars for each person (`NEXGILE_OSS_BUDGET_USD`). Then the model answers 402, which is worth seeing once.
- **The recorder** reads the stack's logs and counts each route and channel that was called. It loses nothing when a runner stops. `check` and
  `report` write what it counted into the results, so a new machine goes on where the last one ended.
- **Another Git host:** `bun run oss:harness load <dev> main --host=gitlab` (or `azure`, `bitbucket`, `bitbucket-server`). A
  runner clones from the made-up GitHub and GitLab; the other three answer the platform only, so a workspace cannot open them here.
- **The desktop app** runs without a screen: `bun run electron:build`, then `xvfb-run -a bun run test:e2e <file> --trace off`. For
  a test of your own with a real system, open its checkout as the project's folder ([the suite](../../../apps/electron/e2e/README.md)).
- **Changed code:** `up` builds the runner image again when something it is made of changed. A stack that runs and answers stays as it
  is; one that does not run is started, and one of which a part does not answer is stopped and started again. The API starts itself
  again when a file is saved. The web app is served as it was built: `bun run oss:harness down`, then `up`, builds it again.
  When the image cannot be built (Docker Hub refuses a machine at times: 403), `up` says so and starts with the image that is there; what
  changed in the runner since is then not in the workspaces. Run `up` again later.
- **Memory:** a cloud session has 16 GB and no swap, and building the web app takes 8 GB of it. `down` stops the workspaces too, so do
  that before a build, and run one build, type check or test suite at a time. A machine that runs out of memory starts again: the files
  stay, but Docker and the stack are gone until `up`. Push to your own branch often, so that nothing is lost with the machine.
- **Never staging.** `infra/dev/staging-db.env` and `bun run local:dev` without `--local-db` stay out of this: real people use that
  database.

## The story, in twelve parts

The parts follow one company through its year, so each uses what the one before made. A person's issue says what is different in theirs:
who works there, which hosts and systems they use, what they build. The groups are those of `bun run oss:harness missing`.

1. **The company signs up** (`accounts`). By hand, in a new organisation: sign-in by e-mail and by account, the legal pages, single
   sign-on, members with each role, a guest, a deputy, a person who leaves, API tokens, an OAuth program, every notification.
2. **It connects its code** (`connect-code`). The system on the first Git host, the older one on another, the rest once each: a token
   that ends, an App that is uninstalled, a repository that is renamed, a default branch that is not `main`, an upload without Git.
3. **Developers move in** (`workspace`). Cloud workspaces on the real code: chats with DeepSeek, files, the terminal, a build of one
   service, the browser panel, schedules, sources, secrets, the AI policy of the organisation; sleep, wake, and two people at once.
4. **Nexgile learns the code** (`code-knowledge`, `old-code`). Index and graph of the whole system, search, owners, unused code, who
   calls the API; then features and rules read from the code, a long recovery run, and rules sent to the people who know.
5. **The company's documents arrive** (`knowledge`). Files of each kind in a realistic number, a document system connected and
   synchronised, restricted ones, feedback of customers, old specs that contradict today's.
6. **A change to the system is specified** (`writing`, `agent`). From one sentence to requirements, design, contracts and tasks, with the
   agent and with three people writing at once; skills, automations and a coding agent over MCP.
7. **It is approved** (`review`). Approval in order, a signature, labels, personal data, the demands of a tender and the controls of
   a regulation; then a change after the approval.
8. **It is built and shipped** (`delivery`). Work items, the ticket system in both directions, runs in the cloud that write real code
   in the real repository, pull requests, a drift check that must find something, a release, an urgent fix.
9. **It is tested** (`tests-and-operation`). Test cases from the requirements, runs by people and by the agent, bugs; limits, plans, quotas.
10. **The old system goes** (`old-system`). Its jobs, screens and data, parity with the new one, differences of parallel runs, the
    rehearsal, the switch-over and the close.
11. **The company grows** (`portfolio`). A second product, a fork for another country, variants, a programme over several projects.
12. **The desktop app** (`desktop`). The same system opened on a computer: editor, terminal, review, hooks, steering, artifacts, settings.

## How a page is tested

A page of the documentation is a promise. For each one:

1. **Read the page**, and list what it says a person can do, see and not do.
2. **Do it on the screen**, in Chromium, as a person would: open the page from the menu and not by its address, with the real system
   and realistic amounts. Playwright drives the browser; look at a screenshot of each new screen and judge it as a user.
3. **Try to break it.** Empty, one, very many; 10,000 characters, emoji, Arabic, Chinese, `<script>`, a name with a slash; twice in a
   hurry; back, reload and a second tab in the middle; two people on the same thing; the network gone; the runner asleep, stopped or
   killed; the model slow, refusing (402, 429, 500) or answering nonsense; a file that is too large, empty, broken or of another kind.
4. **Try it as everyone:** owner, admin, editor, viewer, guest, a person of another organisation, nobody signed in. What a person may
   not do has no button, and the API refuses it as well.
5. **On a phone** (390 px) and with the keyboard alone; dark and light.
6. **Compare what the agent says with the code.** An answer, a rule or a design is right only when the file and line it names say so.
   Check at least ten claims for each kind of answer and write down how many hold. A fluent answer that is wrong is a defect.
7. **Record it**: `bun run oss:harness check <dev> <page> pass "<what was done and seen>"`. Name the project, the people and the
   numbers, so that somebody else can do it again.

Then `bun run oss:harness missing <dev> <group>` names the routes and channels nobody has called yet. Each stands for something a person can
do: find its screen and use it. Only what has no screen is called through the API. What cannot answer on a local stack is written down with its
reason: `bun run oss:harness unreachable <dev> <route> "<why>"`.

## When something is wrong

A defect is anything that would make a paying customer write to support: a wrong or lost result, an error, a button that does nothing, a text
nobody understands, a wait of more than 2 seconds without a sign, an answer of 500 or above in `status`, a promise of the page that is not kept.

1. **Look first**: `gh api -X GET search/issues -f q='repo:Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode is:open <words>'`. Somebody may have it already.
2. **Open an issue** with the labels `bug`, `area: testing`, `source: claude`, a priority and your `dev:` label: what you did, what happened, what
   the page promises, and why it matters. A small thing that is repaired within minutes needs no issue; its commit says it all.
3. **Repair the cause**, not the sign of it, wherever it is, and look for the same mistake elsewhere.
4. **Add a test** that fails without the repair. With a small made-up example: never the open-source system's own code.
5. **Push it to `main`** after the checks below, close the issue, and record the page as `fixed` with `--commit=<sha>`.
6. **Do the page again** from its start.

What only somebody outside can do (a real account at another company, a lawyer, a payment provider) goes into #1104, not into a new issue. A
change to `.github/workflows` cannot be pushed from a cloud session: put the patch into an issue.

## Before each push

Fourteen people push to `main` every day, so each push has to be whole.

1. `bun run test:guards`; `bun run typecheck` and `bun run lint` in each package that changed.
2. `bun test ./<package folder>` for each of them, `bun run test:platform <part of a path>` for each module of platform-api.
3. The browser tests of the pages that changed, in Chromium.
4. `git fetch origin main && git rebase origin/main`; the checks again for what the rebase touched; `git push origin HEAD:main`.
   Refused because `main` moved: again. Never force, never a half-finished change, never a skipped or weakened test.

Results are pushed the same way, once at the end of each part: `bun run oss:harness report <dev>`, then a commit of the two files of
that person in [results](results/). Nobody else changes them.

## Finished

All of this is true:

- `bun run oss:harness status <dev>` says 0 pages, 0 routes and 0 channels left, and no answer of 500 or above without an issue.
- Every page `blocked` names an open issue that says who can do what is missing.
- Every defect found is repaired on `main`, or has an issue that says why it could not be.
- The report is on `main`, and the closing comment has: the defects found and repaired, the numbers below, and what was **not** checked.

| Number | For the system in question |
| --- | --- |
| Time until a new organisation has the repository connected, cloned, indexed and the first answer | in minutes |
| First and tenth answer of the agent about the code | in seconds, and how many of its claims hold |
| From the idea to merged code | in minutes, in dollars, and how many corrections by a person it took |
| The slowest pages and routes with the real amounts | in seconds |
| Memory and disk of the runner at its highest | in GB |
