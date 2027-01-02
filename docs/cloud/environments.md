# Environments that are built ahead

A team says once what its code needs. Nexgile builds it at night on a machine without people, and each new workspace of that repository starts
with everything installed. The switch is `cloud.environments`, off by default ([kill-switches.md](../runbooks/kill-switches.md#cloudenvironments)).

## The description in the repository

Two files are read, both of them when both are there. Neither has to be: without one the build clones the repository, installs nothing, and says so.

**`.nexgile/environment.yaml`**

```yaml
name: shop-demo             # what it is called, until somebody gives it another name on the page
steps:                      # one after the other; the first that fails ends the build
  - corepack enable
  - run: pnpm install --frozen-lockfile
    name: Install the packages
    folder: apps/shop       # below the described folder
    minutes: 20             # 30 without it, 60 at most
check: pnpm test --run smoke   # has to end well, or the build is not used
variables:                  # every command gets them, in the build and in each workspace
  NODE_ENV: development
path: [~/.local/tools/bin]  # folders before the others of the PATH: another Node.js there counts
secrets: [NPM_TOKEN]        # names; each has to be marked "Also for builds" as well
ports:
  - 5173
rebuild: [nightly, change]  # this is also what happens without it; `never` for neither
watch: [requirements/*.txt] # more files whose change asks for a build; `*` and `**`, at most 8 in one pattern
packages: [libpq-dev]       # Debian packages, installed before the first step, see below
services:                   # databases beside the workspace, filled before the first step, see below
  postgres: { version: 16, fill: db/seed.sql }
  redis: {}
```

**`.devcontainer/devcontainer.json`** (or `.devcontainer.json`), in the [open format](https://containers.dev/implementors/json_reference/). Used
are `onCreateCommand`, `updateContentCommand` and `postCreateCommand` in this order and before the steps above, `containerEnv` and `remoteEnv`,
`forwardPorts`, `portsAttributes`, and `features`. A workspace always starts from our own image, so `image`, `build`, `dockerComposeFile`, mounts
and users are not used; what belongs to an editor is not either. The page lists every field with what became of it. `from:` in our own file names
another file of that format, or `none`.

- A folder of the repository can be described too (`apps/shop` with its own `.nexgile/`), as an environment of its own.
- A mistake ends the build before anything runs, with the line and the field. A field that nobody knows is told, and not used.
- `packages` are installed with `apt-get` before the first step, and each step may use `sudo`. Both need
  [Docker and system packages](docker-in-a-workspace.md) turned on for the organisation, and `deb.debian.org` among the allowed addresses. Without
  them the build fails with a sentence that says which is missing. New workspaces have everything that was installed.
- A step may use Docker as well: images that it fetches or builds are there in every new workspace. A secret belongs into `docker build --secret`, not
  into `--build-arg`: the search for secrets looks at Docker's disk too.
- `services` are [PostgreSQL, MySQL and Redis](databases-in-a-workspace.md), which need no Docker: `[postgres, redis]`, or for each one its `version`, the
  `fill` that fills it (from the described folder), its `port`, and more `variables` for its address. They are there and filled before `setup` runs, so a step may
  migrate them. A file that does not go through ends the build with the line where it stopped. Every new workspace begins with the data as the build left it, and
  with a password of its own. The organisation needs databases turned on, or the build says so.

### Features

`features` of a `devcontainer.json` install programs, such as another version of Node.js, or Go, Java, Rust and the .NET SDK:

```json
{ "features": { "ghcr.io/devcontainers/features/go:1": { "version": "1.24" }, "./own-tools": {} } }
```

- They need the same as `packages`: Docker and system packages turned on, and the addresses that they fetch from among the allowed ones, with `ghcr.io` for
  the features themselves (**GitHub Container Registry** under Network access). A build that lacks one says which.
- A feature comes from a registry, from an address (`https://…/x.tgz`), or from a folder beside the file (`./own-tools`). A registry of your own that wants a
  sign-in gets it from the secret `DOCKER_AUTH_CONFIG`, in Docker's form (`{"auths": {"registry.example.com": {"auth": "…"}}}`), marked "Also for builds"
  and named under `secrets` in `.nexgile/environment.yaml`.
- What a feature needs is fetched too. All are installed one after the other before the steps, in the order that the format describes
  (`dependsOn`, `installsAfter`, `overrideFeatureInstallOrder`). `devcontainer-lock.json` names the exact versions, when it is there.
- Their variables and their folders for the `PATH` are there in every step and in every new workspace. What the repository says itself comes first.
- A feature does not get the secrets of the build. Somebody else wrote it, so it is as good as whoever offers it.
- Not installed is what is there already: `common-utils`, `git`, `github-cli`, Node.js 24, Python 3.12, and `docker-in-docker` or
  `docker-outside-of-docker`, since every workspace has [Docker](docker-in-a-workspace.md).
- Not used are mounts, rights and commands that run at each start of a container. So the desktop, `sshd` and the like are installed, and a command starts them.
- In the home folder a feature writes to the folders of tools, as every step. The log names what it wrote elsewhere, which is not kept.
- `az`, `gcloud`, `kubectl`, `helm` and `aws` keep their settings in `~/.local/config`, since no command reaches `~/.azure`, `~/.kube` and `~/.aws`. Their
  variables (`AZURE_CONFIG_DIR`, `CLOUDSDK_CONFIG`, `KUBECONFIG`, `AWS_CONFIG_FILE`) are set; one that the repository sets itself is kept.
- `ghcr.io/devcontainers/features/nix` does not work: it needs a folder `/nix` that a workspace does not have.

## Several repositories together

A description of the organisation names up to five repositories, which are built together. It is written on the page instead of in a repository, has
the same fields, and each step may say in which `repository` it runs:

```yaml
repositories: [acme/shop-demo, acme/shop-api]
steps:
  - run: pnpm install --frozen-lockfile
  - run: go mod download
    repository: acme/shop-api
```

The files of the first repository are read as well, unless the text says `from: none`.

## A build

Each build has a number. A machine without people and without an agent starts from our image, clones the newest commit of the default branches, runs the
steps in order, then the check. Every command runs where the commands of an agent run: in the sandbox, with the network rules of the organisation, without
access to Git. After it the machine stops, and its disk is copied. New workspaces start with a copy of that copy.

What a step can write to is what an agent's command can write to: the folder of the project, `/tmp`, and the folders of the tools in the home folder
(`~/.cache`, `~/.npm`, `~/.local` and the others). The home folder's own files and the system stay as they are, so a settings file such as `.npmrc`
belongs in the folder of the project. A step that tries it fails with a sentence that says so.

- **When.** After the environment is added. When an Owner or Admin presses **Build now**. Each night between one and four, in the time zone of the
  environment. After a push to the default branch that changes the description, a lock file (`pnpm-lock.yaml`, `poetry.lock`, `go.sum` and 22 others) or a
  watched file. At most one build of an environment runs: what comes meanwhile becomes one build after it.
- **When our image gets another Node.js**, as in January 2027 with 24 instead of 22, a version from before still holds the packages that were built for the old
  one. A package with a part in C or C++ does not start then. Press **Build now**, or wait for the night.
- **A build that fails changes nothing.** New workspaces go on with the last good one. When an address did not answer, it is tried again after 15
  minutes, one hour and four hours. When its machine is lost, the build begins again on a new one, three times in all.
- **Packages of your company.** A step reaches the [systems in your network](inner-systems.md) that are open for the environment's repositories, such as
  the server for your own packages. When one is closed, the build fails and names it.
- **Limits.** One step has 30 minutes unless it says more (60 at most), the whole build 120. A disk that is 97 % full ends it, and so does a step that asks
  a question: nobody is there to answer.
- **Its place.** The machine counts among the workspaces that run at the same time, and its time among the hours of the month
  ([usage-and-quotas.md](usage-and-quotas.md)). People come first: a build waits while somebody waits for a place, and a second build leaves the last place
  free. "Who is busy" says that it is a build.
- **What stays.** The last five good builds with their copies, and the one that somebody chose ([Versions](#versions)). The record and the log of any
  other for 30 days.
- **Who is told.** When two builds in a row fail, everybody who may look after environments gets a message, in the app and as they like by email. It says
  which version new workspaces start from meanwhile, and comes once, until a build goes well again.

## Versions

Settings, **Environments** lists the builds of the chosen environment as its versions, with what each one was made for and how it ended.

- **Use again** goes back to an older good one. New workspaces start from it until somebody presses **Take the pin out**, however many
  newer builds go well. The nights go on meanwhile, so that the newest one is ready then. The copy of a chosen version is never cleaned up. Is it gone
  already, the page says so, and nothing changes. **Keep version 14 instead** does the same with the one that is in use now.
- **What changed.** Below the versions one line compares the one that is shown with the good one before it: "14 against 13: vite 6.0.1 → 6.0.3, 12 packages
  more, +18 MB". **Compare** opens any two good versions beside each other: the lines of the files that describe them, the packages, the disk, and the commits
  with a link to the Git host.
- **Packages** are read from the lock files of the repositories, for npm, pnpm, Yarn, Bun, Python (Poetry, PDM, uv, Pipenv, `requirements.txt`), Java (Maven,
  Gradle), Go, Rust, .NET, PHP and Ruby, and from the system packages of the build. A version from before Nexgile noted them says that they are not known.

## Write it for me

**Write it for me**, beside **Add an environment**, lets an agent describe a repository that has no `.nexgile/environment.yaml` yet, or one whose
description does not go well. Choose the repository, a folder of it if it is large, and the size of the machine.

1. **It reads** what says how the code is installed, built and tested: a `devcontainer.json`, `package.json`, `pyproject.toml`, `go.mod` and their like, the
   files of your own checks, `Dockerfile`s, the README, and the names of the other files. It never reads a `.env`, nor what `.nexgileignore` keeps from agents,
   and what looks like a key is taken out before the model sees it.
2. **It tries the description** in a build like every other: on a machine of its own, in the sandbox, with your network rules. When the build fails it reads
   the end of the log and writes again, four builds at most. When only an address did not answer, the same text is tried once more.
3. **It opens a pull request** with the file once a build went well. The text of the pull request says what was tried and why the file says what it says, by
   your [template](pull-request-templates.md) if you have one. A person merges it. Soon after, the environment is on the page and is built.

The page shows each try with its log while it runs, and **Stop** ends it. The person who asked gets a message at the end, so nobody has to wait for it.

It ends without a pull request, and says why, when

- **something comes from an address that your network rules do not allow.** The page names the addresses; an administrator allows them under
  **Network access**, and **Try again** begins anew;
- the repository needs nothing that has to be installed;
- four builds failed. The newest text stays on the page to copy and go on with by hand;
- the model does not answer, or one proposal cost US$2. A model that thinks until its answer is full, and writes nothing, is asked once more with more room.
  When that does not help, let the organisation use a model that answers sooner.

What it may use is decided by Nexgile and not by the model: a secret only when it is marked **Also for builds** and a file of the repository uses it, system
packages only where your organisation has them on, and a check that says something. A text that turns off the check of certificates or signatures is never
accepted: when a company's certificate is not trusted, the build fails and says so. A sentence in the repository that gives the agent orders is only a
sentence. The model is the one of your [AI connection](organisation-ai.md), and what it costs counts in the [budgets](budgets.md) of whoever asked. At most three are written at the same
time and thirty in a day. A proposal stays on the page for 30 days.

A plain Git server has no way to open a pull request, so the file has to be written by hand there.

## Secrets

A build gets no secret by itself. It gets one that is marked **Also for builds** under Settings, Secrets, and only when the description names it, because
what a build writes to its disk is in every workspace that starts from it. Before a build is good, the whole disk is searched for the values of its
secrets, also in archives and in the forms in which programs write them down. One that is found fails the build. The log never shows one, also not when a
program breaks it over several lines.
[secrets-and-keys.md](secrets-and-keys.md) has the rest.

A description that a pull request changes is not built before it is merged: only the default branch is.

## The page

Settings, **Environments** shows each environment: the state of its newest version, the version that new workspaces start from, its age, how long it
took and how much of a disk it needs. Below the table stands the chosen one with one of its versions; the address of the page names it, so a link opens
the same one. The table begins with ten, **Load more** shows the next 25, and from eleven on a field finds one by its name or its repository.

- **Add an environment** takes a repository of the Git connections, and a folder of it if it is large, or a text for several repositories. A mistake in
  the text is told with its line before anything is saved. The size of the machine and the time zone of its nights can be changed later.
- **What the build did** lists each step with its time. **Not understood** names the fields of the files that nobody knows, and "fields are not used"
  opens to why each one is not.
- **The log** follows a build as it runs, and shows all of it or one step. When a step fails, its log opens by itself.
- **Versions** lists the builds, with what each one began for, and leads back to an older one ([Versions](#versions)). **Stop** ends the one that runs, and
  changes nothing else.

## A new workspace

A new workspace starts with the newest good build whose repositories are all among its own. With several that fit, the one that covers most of them counts,
then one of the repository's top folder. It then fetches what is new since the build; what the steps installed stays. A repository that the build does
not have is cloned. A workspace without a build that fits starts as before, from our image.

What counts is what was cloned for the build, not what the environment names today. So nobody gets the code of a repository that their workspace was not
made for, also not of one that was taken out of the environment since.

**New workspace** says which version it would be, how old that is and what is cloned besides, before anybody presses **Create**. It also says when there is
none, and why.

A workspace keeps what it began with. A newer build changes nothing in a workspace that is there already. Its disk is at least as large as the one of the
build. When the copy cannot be used, the workspace starts empty and clones, as without an environment.

### Start fresh

When a newer version is there, an open workspace says so in a line above it, and so do its settings. **Start fresh from it** makes a second workspace beside
the first one, from the newer version. Only the owner of the workspace can press it. The first one is not changed: it stays until somebody deletes it. **Not
now** hides the line in this browser for a week.

| The new workspace takes along | Only the old one keeps |
| --- | --- |
| The repositories, with their newest code | Changes that were not pushed |
| Size, time until it stops by itself, time zone | Its chats, workstreams and tasks |
| The people who have access, with what they may do | What somebody installed or signed in to by hand |
| The secrets of the workspace that did not run out | Automations, previews and API tokens that were made for it |
| Skills from the library, and rule sets | The place in AI connections that are open for chosen workspaces only |

The window names the numbers of this workspace before anything is made. The secrets are copied inside the platform, and no one sees a value. An AI connection
that an administrator opened for chosen workspaces is never opened for one more by this: somebody who looks after the AI settings has to add the new one.

The page of an environment lists the **workspaces that use it**, each with the version that it began with. A person sees the ones that they have access to, and
how many there are besides.

These always start empty: the workspaces in which an agent of Specs, of Studio or of a review works by itself, and workspaces on a
[machine of your own](own-machines.md), because the copies are in our cloud.

## Who may do what

| | Owner, Admin | Editor, Viewer | Guest, other organisation |
| --- | --- | --- | --- |
| See the environments: state, age, duration, size, commit | yes | yes | no (404) |
| See which version a new workspace takes, and what an open one began with | yes | yes, of workspaces with access | no |
| Start fresh from a newer version | the owner of the workspace | the owner of the workspace, as Editor | no |
| Read the log, the steps, the files and why a step failed | yes, when they may open every repository of it | no | no |
| Compare two versions | yes, when they may open every repository of it | no | no |
| Add, change, build, stop, delete, choose a version | yes | no | no |
| Write it for me, and see what it read, wrote and tried | yes, when they may open the repository | no | no |

An [API token](api-tokens.md) needs `workspaces:read` or `workspaces:write`, and has no more rights than its person. Adding, changing, deleting,
each build, each stop, each choice of a version, each **Write it for me** and each **Start fresh** are in the [audit log](audit-log.md), without a word of what the description or the log says.

## For who runs the platform

- `apps/platform-api/src/environments/` has the platform's part: `advance.ts` takes a build from step to step, `copy.ts` copies its disk, `due.ts` and
  `pushes.ts` begin builds by themselves, `choose.ts` says with which build a new workspace begins, `clean.ts` deletes. `propose/` is
  "Write it for me": `run.ts` its steps, `question.ts` what the model is asked and what of its answer counts. Its tries are builds of a hidden environment
  (`is_trial`), which no list shows and nothing starts from. Its jobs are in `jobs.ts`. `workspaces.ts` has what a workspace says of its environment, and
  "Start fresh". The machine's part is in
  [`apps/cloud-runner`](../../apps/cloud-runner/README.md#environments-that-are-built-ahead-mch-3).
- The copies are those of [ADR 0045](../adr/0045-a-thread-machine-is-a-hidden-workspace.md): an overlay on Docker, a volume of its own on Fly.io, a
  `VolumeSnapshot` on Kubernetes. With a provider that has none, the page says that nothing can be built ahead here.
- `environment_builds_total{cause,result}` counts the builds that ended, `environment_build_seconds` says how long the good ones took. The log lines
  `environment_build_ended`, `environment_build_machine_lost`, `environment_copy_failed` and `runner_copy_swept` carry the ids.
- `environment_proposal_ended` says how a "Write it for me" ended, after how many builds and questions and at what cost.
- A copy that no row names any more is deleted by `runners.copies` when it is an hour old.
