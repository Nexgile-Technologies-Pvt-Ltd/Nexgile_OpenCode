# Cloud runner image

`infra/Dockerfile.runner` builds the image every cloud workspace runs (RUN-02): [`apps/cloud-runner`](../../apps/cloud-runner/README.md)
(RUN-01) with the engine, the Claude and Pi agent subprocesses, the bundled resources and the tools the agent
uses, for `linux/amd64` and `linux/arm64`. It starts as uid 10001 on a read-only root file system and holds no
secret: tokens and keys reach a runner at run time (the runner contract in `apps/cloud-runner/README.md`).

```sh
bun run runner:image                                # nexgile/cloud-runner:dev for this machine, loaded into Docker
bun run runner:smoke                                # builds it, runs it as a workspace would, checks it (below)
RUNNER_IMAGE=nexgile/cloud-runner:dev bun run runner:smoke   # an image already built
docker buildx build --platform linux/amd64,linux/arm64 -f infra/Dockerfile.runner .   # both platforms
bun infra/runner/check-image-size.ts linux/amd64=nexgile/cloud-runner:dev            # against image-size.json
```

Prerequisites: Docker Engine 24 or later with Buildx, Bun 1.4.4, about 15 GB of free disk. For arm64 on an
amd64 machine, QEMU: `docker run --privileged --rm tonistiigi/binfmt --install arm64`.

## What is in it, and why

| Part | Where | Why |
|---|---|---|
| Bun 1.4.4 (the base image) | `/usr/local/bin/bun` | runs the runner from its TypeScript source, as the repository pins Bun (`.github/workflows/validate.yml`) |
| The runner, the engine and their production install | `/app` | `apps/cloud-runner`, `packages/{core,server-core,shared,session-tools-core,ui,platform-client}` and the root, installed with `bun install --frozen-lockfile --production` for those workspaces only |
| The Pi agent server | `/app/packages/pi-agent-server/dist` | the Pi agent subprocess, built in the image (`server:build:subprocess`) |
| The Claude Code native binary | `/app/node_modules/@anthropic-ai/claude-agent-sdk-linux-<arch>/claude` | the Claude agent subprocess; the glibc build, which is why the base is Debian and never Alpine (the musl builds are removed) |
| The bundled resources | `/app/apps/electron/dist/resources` (`NEXGILE_BUNDLED_ASSETS_ROOT=/app/apps/electron/dist`) | the document tool wrappers (`resources/bin`), their Python scripts, the artifact kit with its built app modules, and the rest of what the desktop app ships, made by `copy-assets.ts --resources-only` from `apps/electron/resources` and `packages/agent-resources/resources` (no desktop licence collection: the image carries its own notices); the package's own folder is then removed, so the files are in the image once |
| Git, ripgrep, fd, bubblewrap, socat, curl | Debian 13 packages | Git for clones and commits; ripgrep for the engine's search (it falls back to `rg` on `PATH`); fd (Debian's `fdfind`) for the Pi agent's Find tool, which would download it otherwise; bubblewrap and socat for RUN-09's sandbox; curl for the `HEALTHCHECK` |
| tini | `/usr/bin/tini`, PID 1 | forwards `SIGTERM` to the runner and reaps the agents' subprocesses |
| The GitHub CLI 2.106.0 | `/usr/bin/gh` | pull requests from a session |
| uv 0.10.6 and Python 3.12 | `/usr/local/bin/uv`, `/opt/uv/python` | the document tools (`pdf-tool`, `docx-tool`, `xlsx-tool` and the others run `"$NEXGILE_UV" run --python 3.12 "$NEXGILE_SCRIPTS/<tool>.py"`) |
| micromamba 2.10.0 | `/usr/local/bin/micromamba` (19 MB), its licences in `/usr/share/doc/nexgile/micromamba.txt` | PHP and Ruby, which have no archive of their makers for Linux, and any other language, from conda-forge into the home folder: `micromamba create -y -p ~/.local/php -c conda-forge php`. It needs `conda.anaconda.org` among the allowed addresses |
| debugpy 1.8.22 | in that Python's packages (about 25 MB) | the editor's Run and Debug: its adapter debugs a Python program, also one whose own virtual environment has no debugpy (`packages/server-core/src/debug/runtimes.ts`) |
| The document tools' packages | `/opt/uv/cache` (a seed), locks next to the scripts | so the tools work with no network; see "Document tools" |
| Chromium from Playwright 1.63.0 | `/opt/ms-playwright` | RUN-06's browser host; `/opt/ms-playwright/chromium-executable` holds the path Playwright resolves |
| Xvfb, blackbox, GTK 3 and the libraries that programs with windows load | Debian 13 packages (about 30 MB); the look in `/opt/nexgile/etc/screen` | the workspace's screen for programs that are no web page (MCH-7, [docs/cloud/screen.md](../../docs/cloud/screen.md)). `dbus-launch` is left out on purpose: it would hold up every program that asks for a session bus |
| Docker 29.10.2 with Compose and Buildx, and the small machine that its engine runs in (amd64, about 390 MB) | `/opt/nexgile/engine`; `docker` and `docker-compose` in `/usr/local/bin` are links that lead somewhere only while a workspace has Docker | Docker for the commands of a workspace (MCH-5, [ADR 0050](../../docs/adr/0050-docker-in-a-workspace.md)); see "Docker" |
| fakeroot, and the programs behind `sudo`, `su`, `apt-get`, `dpkg` and the features of an environment | a Debian package; `/opt/nexgile/libexec/system` and `/opt/nexgile/libexec/feature`; the names in `/usr/local/bin` are links that lead somewhere only while a workspace has system packages | what a command installs stays in the workspace (MCH-5); see "System packages" |
| Playwright Test 1.63.0 | `/opt/nexgile/playwright` (`NEXGILE_PLAYWRIGHT_DIR`) | `run_journeys` reruns a recorded test with it in a repository that has none of its own |
| Node.js 24.24.0 (LTS) | `/opt/node` (the official build without its C headers), `node` linked as `/usr/local/bin/node` (`NEXGILE_PTY_NODE`) | the terminal's PTY host (RUN-07): node-pty cannot run an interactive shell under Bun 1.3.10, so one Node.js child process of the runner owns every terminal (`apps/cloud-runner/src/terminal/pty-host.mjs`). `/usr/local/bin` comes before the base image's Bun shim (`/usr/local/bun-node-fallback-bin/node`) on `PATH`, so `node` is Node.js for commands too |
| `LICENSE`, `NOTICE`, `TRADEMARK.md`, `THIRD_PARTY_LICENSES.txt` | `/app` (the first three) and `/usr/share/doc/nexgile` | the licence notices and the third-party list: every npm package of the production install with its licence texts (scripts/licenses/collect.ts) and the image's Debian packages (infra/notices/debian-packages.sh), OPS-14 |

Not in it: the desktop app's Electron, renderer and build tools, `apps/{cli,platform-api,web}`, `packages/{app-ui,db}`
(emptied to their `package.json`, which `bun install --frozen-lockfile` needs), any `.env*` file, `.git`, tests,
`infra/` and every `dist/` from the build machine (`.dockerignore`). The build stage checks that every import
in the code the runner loads resolves from the production install
([`apps/cloud-runner/scripts/check-imports.ts`](../../apps/cloud-runner/scripts/check-imports.ts); its
`declared` mode runs in `bun test`, so an import that only a devDependency provides fails there first).

## Versions

| What | Version | Pinned in | Checked how |
|---|---|---|---|
| Base image | `oven/bun:1.4.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4` (Debian 13) | `ARG BUN_IMAGE` | the multi-platform index digest, read with `docker buildx imagetools inspect oven/bun:1.4.4-slim`; it lists linux/amd64 and linux/arm64 |
| GitHub CLI | 2.106.0, `gh_2.106.0_linux_{amd64,arm64}.deb` | `GH_VERSION`, `GH_DEB_SHA256_{AMD64,ARM64}` | see "GitHub CLI" |
| uv | 0.10.6 (`scripts/build/common.ts`) | `UV_VERSION`, `UV_SHA256_{AMD64,ARM64}` | each value equals the release's `uv-<target>.tar.gz.sha256`; the build runs `sha256sum -c` and `uv --version` |
| micromamba | 2.10.0-0, `micromamba-linux-{64,aarch64}` | `MICROMAMBA_VERSION`, `MICROMAMBA_SHA256_{AMD64,ARM64}` | each value equals the release's `micromamba-linux-<arch>.sha256`; the build runs `sha256sum -c` and `micromamba --version` |
| Playwright and Chromium | 1.63.0 (`@playwright/test` in `package.json`), Chromium build 1243 | `PLAYWRIGHT_VERSION` | `playwright install --with-deps chromium` at that version; the build renders `about:blank` headless |
| Python | 3.12 (3.12.12 at the time of writing) | `PYTHON_VERSION` | `uv python install` (uv's managed builds, checked by uv against its own hashes) |
| debugpy | 1.8.22, the wheel with speedups on amd64 and the pure Python one elsewhere | `DEBUGPY_VERSION`, `DEBUGPY_SHA256_{AMD64,ANY}` | the hashes PyPI lists for the release's wheels; `uv pip install --require-hashes`, and the build imports it. MIT; its licence is beside it (`debugpy-*.dist-info/licenses`) |
| Node.js | 24.24.0, `node-v24.24.0-linux-{x64,arm64}.tar.xz` | `NODE_VERSION`, `NODE_SHA256_{AMD64,ARM64}` | see "Node.js"; the build runs `sha256sum -c`, `node --version` and `apps/cloud-runner/scripts/pty-check.mjs` |
| npm, npx, yarn, pnpm | npm 11; yarn and pnpm through corepack, in the version a project names | `infra/runner/bin/npm` | not in the image: Bun fetches each at its first use; see "Building projects" |
| Claude Code | 2.1.354, from `@anthropic-ai/claude-agent-sdk` 0.3.354 | `bun.lock` | the smoke test runs `claude --version` |
| Docker | Engine and CLI 29.10.2, containerd 2.4.3 with its runc, Buildx 0.39.1, Compose 5.8.1, amd64 | `DOCKER_VERSION`, `CONTAINERD_VERSION`, `BUILDX_VERSION`, `COMPOSE_VERSION` and a SHA-256 for each | see "Docker" |
| Linux for the small machine | 7.3.11, built in the image with the changes in `engine/linux` | `LINUX_VERSION`, `LINUX_SHA256` | see "Docker"; the build runs `linux --version` |
| Go, which builds `apps/cloud-runner/engine` and is not in the image | 1.27.5 | `GO_VERSION`, `GO_SHA256` | the value on https://go.dev/dl/; the engine's modules are in its `go.sum` |
| Debian packages | git 2.47.3, git-lfs 3.6.1, OpenSSH's client 10.0 (`ssh-keygen` checks the signatures of commits, PRQ-7; Git itself uses HTTPS only), ripgrep 14.1.1, fd 10.2.0, bubblewrap 0.12.0, socat 1.8.0.3, tini 0.19.0, vim 9.1 (the terminal's editor, RUN-07), and to build projects gcc and g++ 14.2.0, make, jq, less, ps, zip, unzip, bzip2 and ICU 76 (for .NET) | Debian 13's archive at build time | apt's signed archive; the smoke test prints each version |

### GitHub CLI

The issue proposed adding GitHub's apt repository with its signing key checked against a fingerprint. The image
instead installs the release `.deb` pinned by SHA-256, which pins the exact bytes rather than whoever holds the
key, and needs no repository or key in the image. The two SHA-256 values were checked twice: against
`gh_2.106.0_checksums.txt` of the GitHub release, and against the `Packages` index of
`https://cli.github.com/packages` (its `InRelease` file verified with the key whose fingerprint is
`7F38BBB59D064DBCB3D84D725612B36462313325`, from `https://cli.github.com/packages/githubcli-archive-keyring.gpg`).
Do the same for a new version.

### Node.js

The two SHA-256 values are the release's `SHASUMS256.txt` lines for the `linux-x64` and `linux-arm64` `.tar.xz`.
That file was checked against its signature, `SHASUMS256.txt.asc`, made with the key
`5BE8A3F6C8A5C01D106C0AD820B1A390B168D356` (Antoine du Hamel), which is one of the release keys listed in the
README of Node.js v24.24.0 (`gpg --verify SHASUMS256.txt.asc` says "Good signature"). Do the same for a new
version: the signing key must be in that release's own list.

The build then runs `apps/cloud-runner/scripts/pty-check.mjs` on each platform (an arm64 build under QEMU): the
PTY host loads `@lydell/node-pty` from the production install, starts `bash -i`, and checks the echo, job
control and the terminal's size. The smoke test runs it again as the runner's user.

### Building projects

What the image carries for a project's own build, and what it leaves to the workspace:

- **A C and C++ compiler and make**, because native add-ons (node-gyp, Python's wheels without a build for this
  platform, Go's cgo, Rust's linker) need them and nobody can run `apt` in a workspace. `/opt/node` keeps the headers of
  this Node.js, and the runner links them into node-gyp's cache (`~/.cache/node-gyp`, from `/opt/nexgile/node-gyp`),
  since a workspace does not reach nodejs.org. A project that runs another Node.js needs that host allowed.
- **Python under its usual names** (`python`, `python3`, `python3.12`, `pip`, `pip3`): uv's Python, which the document
  tools use. The image's folders are read-only, so `pip install` outside a virtual environment writes to `~/.local`.
  `uv python install` puts another version in `~/.local/share/uv/python`, where the runner links the image's own.
- **npm, npx, yarn and pnpm as one small script** (`infra/runner/bin/npm`, under each name in `/usr/local/bin`). The
  image has none of them: npm's own dependencies failed the image scan. Bun fetches the one asked for once from the npm
  registry and keeps it in the workspace's `~/.bun`. For pnpm it also names the store in the home folder
  (`~/.local/share/pnpm/store`): a chat's commands see the home folder and the project as two mounts, and across mounts
  pnpm would keep all packages in the project, once for each worktree.
- **`node` without a warning at every start** (`infra/runner/bin/node`, for commands only): Node.js 22 called the setting
  that takes it through the workspace's proxy experimental each time it started. 24 does not, and the option keeps it so.
- **No Java, Go, Rust, .NET, PHP or Ruby.** Each unpacks into the home folder's tool folders
  (`apps/cloud-runner/src/tool-folders.ts`) without an administrator, in the version the project wants. ICU, a
  library that every .NET program looks for when it starts, is in the image, since it only comes as a Debian package.
- **`/opt/nexgile/etc/commands.sh`**, which every bash of the agent's commands and of a terminal reads: the workspace's
  helpers first on `PATH`, the tool folders' `bin` last, and the secrets of the person whose command it is, from the
  folder that `NEXGILE_OWN_SECRETS` names ([personal secrets](../../docs/cloud/personal-secrets.md)).

### Docker

Nothing in a workspace may have the rights that a container engine asks for, so the engine runs in a machine of its own:
Linux as an ordinary program (User-mode Linux), started by `apps/cloud-runner/engine` as uid 10001 under the same seccomp
profile as every command. [ADR 0050](../../docs/adr/0050-docker-in-a-workspace.md) says why, and
[the threat model](../../docs/security/docker-in-a-workspace.md) what is in the way of a container that wants out. User-mode
Linux exists for x86-64 only: the arm64 image has none of this, and `docker` says so there.

| Where | What |
|---|---|
| `/opt/nexgile/engine/bin` | `linux` (the machine), `nexgile-engine` (starts it, is its network and its first program), `dockerd`, `containerd`, its shim and `runc` |
| `/opt/nexgile/engine/client` | `docker` with the plugins for Compose and Buildx |
| `/opt/nexgile/engine/disk` | an empty folder, where the machine puts its disk |
| `/usr/share/doc/nexgile/docker` | the licences and notices, and for Linux (GPL-2.0) the changes, the settings and where the source is |

`engine/linux` holds the settings and the changes to Linux, each with its reason and what was measured. Two of them are
repairs of User-mode Linux itself (`0005`); `engine/memory-test.c` shows what goes wrong without them. Two make each system
call and page fault cheaper (`0001`, `0006`): a database starts in a container within seconds because of them.

**A new version.** Docker's packages: the versions and SHA-256 values are in
`https://download.docker.com/linux/debian/dists/trixie/stable/binary-amd64/Packages`, which the signed `InRelease` beside it
names. Linux: a stable release from https://kernel.org with the value in its signed `sha256sums.asc`; stay on one release
line, and when a change no longer applies, look first whether that Linux has it by now. Then build the image, and run
`bun infra/runner/docker-smoke.ts` and `bash infra/runner/breakout/run.sh`.

### Databases

PostgreSQL, MySQL and Redis for the commands of a workspace ([databases-in-a-workspace.md](../../docs/cloud/databases-in-a-workspace.md)) are programs of
the image, so they need no Docker, no network and no download. The stage `databases` of the Dockerfile runs [`databases/build.sh`](databases/build.sh),
which fetches them, takes only what a server or a client needs, and makes each program look into its own `lib` first.

| Where | What |
|---|---|
| `/opt/nexgile/databases/lib/postgresql/{16,17,18}` | the servers of PostgreSQL, from its own Debian packages, with its extensions |
| `/opt/nexgile/databases/mysql` | MySQL 8.4, from its maker's archive |
| `/opt/nexgile/databases/libexec/valkey-server` | Valkey, which is "Redis 7" here |
| `/opt/nexgile/databases/bin` | `psql`, `mysql`, `redis-cli` and the others. `/usr/local/bin` has a link of each name into a folder that the runner fills while the database is on |
| `/usr/share/doc/nexgile/databases` | the licences and notices |

**A new version.** Repairs of PostgreSQL and Valkey come by themselves with each build of the image, from signed archives (PostgreSQL's own, whose key is
`databases/pgdg.asc`, and Debian's). MySQL's file stands at the head of `databases/build.sh` with its SHA-256; stay on the long-term line. A new main
version of PostgreSQL goes into `POSTGRES` there and into `SIDE_SERVICE_VERSIONS` of `packages/protocol/src/side-services.ts`, and the older ones stay as
long as somebody may have data in them. Then build the image, and run `bun infra/runner/databases-smoke.ts` and `bash infra/runner/breakout/run.sh`.

### System packages

The image is read-only and nothing in a runner is root, so a workspace has a `/usr`, `/etc`, `/var` and `/opt` of its own on
its disk, in `/data/system`. [`system/system.sh`](system/system.sh) makes them and is `sudo`, `su`, `apt-get`, `apt` and
`dpkg` there; its first lines say how. [`system/feature.sh`](system/feature.sh) fetches a feature of Dev Containers for the
build of an environment, and `system feature` installs it. The runner (`apps/cloud-runner/src/system`) starts it, and
`packages/shared/src/sandbox/system-tree.ts` puts the folders into the sandbox of each command. The runner's own processes,
its Git and sessions that are kept apart keep the image's folders.

At first the folders hold links into the image. The first command that changes the system copies the image's `/usr` and `/var`
(about 700 MB, two seconds), without libraries over 4 MB, which stay links. A newer image brings its own files along; when its
Debian packages differ, the workspace's are installed again.

So `/opt/nexgile/image/{usr,etc,var}` are empty folders in the image: a command sees the image's own there. A new top folder in
`/opt` appears in every workspace by itself; one in `/usr/local` as well.

## Running it

The runner contract (`apps/cloud-runner/README.md`) lists the variables; the image sets the paths:

| Path | What | Mount |
|---|---|---|
| `/data` | `NEXGILE_CONFIG_DIR=/data/config`, `HOME=/data/home`, `NEXGILE_WORKSPACE_ROOT=/data/workspace`, uv's cache `/data/home/.cache/uv` | the workspace volume (owned by 10001, mode 0700) |
| `/tmp` | `TMPDIR` | tmpfs |
| `/run/nexgile` | the runner's private run-time files | tmpfs, `uid=10001,gid=10001` |

Nothing else is written: run it with `--read-only`. Without a volume on `/data` the runner stops at once with
exit code 78 and names `NEXGILE_CONFIG_DIR`. Ports: RPC 9100 and health 9101 (`/health`, `/ready`). The image's
`HEALTHCHECK` calls `/health`. `docker stop` sends `SIGTERM`; the runner logs `Shutting down (SIGTERM)...` and
exits 0. A development run (what the smoke test does):

```sh
openssl rand -hex 24 > /tmp/runner-token && chmod 0644 /tmp/runner-token
docker volume create runner-dev
docker run --rm --read-only --tmpfs /tmp:rw,size=1g --tmpfs /run/nexgile:rw,size=1m,uid=10001,gid=10001 \
  -v runner-dev:/data -v /tmp/runner-token:/run/nexgile-dev/token:ro \
  -e NEXGILE_RUNNER_MODE=dev -e NEXGILE_ENV=development -e NEXGILE_RUNNER_DEV_TOKEN_FILE=/run/nexgile-dev/token \
  -p 127.0.0.1:9100:9100 -p 127.0.0.1:9101:9101 nexgile/cloud-runner:dev
```

### Document tools

At build time each script in `packages/agent-resources/resources/scripts` is locked (`uv lock --script`, which writes
`<tool>.py.lock` next to the copy in `/app/apps/electron/dist/resources/scripts`) and run once, so the locked
packages are in `/opt/uv/cache`. With a lock, `uv run` asks no package index: without one, uv revalidates its
cached index pages once they are ten minutes old, and the tools would need the network after all.

uv cannot use a read-only cache (it fails with "Failed to initialize cache"), so `/opt/uv/cache` is a seed:
`UV_CACHE_DIR` is `/data/home/.cache/uv`, and the runner copies the seed there on its first start
(`seedUvCache` in `apps/cloud-runner/src/tool-env.ts`; `cp -a`, which keeps uv's hard links; the log says
`runner.uv_cache`). `/opt/uv/cache/.nexgile-seed` names the seed (a hash of the locks, uv's version and the
Python); a volume whose cache names another seed (an older image) gets this image's cache instead, so a new
image never runs a tool against packages its locks do not name. A cache is only ever downloads, so nothing is
lost by replacing it.

### Sandbox (RUN-09)

No file in the image has a setuid or setgid bit: bubblewrap runs unprivileged inside a user namespace. Docker's
default seccomp and AppArmor profiles forbid creating one, and its masked `/proc` paths forbid mounting a new
`/proc` in one (bubblewrap's `--proc /proc`, which the engine's sandbox probe uses), so the smoke test starts its
bubblewrap container with `--security-opt seccomp=unconfined --security-opt apparmor=unconfined
--security-opt systempaths=unconfined`. Runners start with RUN-09's profile instead
([`security/README.md`](security/README.md): `dockerRunArgs()`, a seccomp profile and the AppArmor profile
`nexgile-runner`, whose `userns,` rule covers Ubuntu 23.10's `kernel.apparmor_restrict_unprivileged_userns`).

## Smoke test

`infra/runner/smoke-test.sh` (`bun run runner:smoke`) starts the image as above with a throwaway token and checks,
one `PASS`, `FAIL` or `SKIP` line each: `/ready` within 90 s; uid 10001; nothing writable but `/data`, `/tmp` and
`/run/nexgile`, and a read-only root; each tool's version; no setuid file, no managed settings, no `.env*`, key or
certificate file, no `.git`; the licence files equal the repository's; the artifact kit module; Chromium headless;
the Claude binary; sharp; the terminal's PTY host under Node.js (`pty-check.mjs`, as uid 10001); the working folder; the uv cache copied; the five OCI labels; no token or key value in
the history, environment or labels; `HEALTHCHECK` healthy; bubblewrap in a user namespace; `pdf-tool`,
`docx-tool` and `xlsx-tool` with `--network none`; RPC through the engine's own client
([`smoke-no-key.ts`](smoke-no-key.ts): handshake, credential store, the runner's own workspace, a session made and deleted,
an XLSX export of a sheet artifact); with `ANTHROPIC_API_KEY` (or `DEEPSEEK_API_KEY`) set,
`apps/test-client --validate-server` against the container; `docker stop` within 30 s with exit code 0; and the starts the
runner must refuse (no volume, root, dev mode in production), each with exit code 78. It exits 1 on any `FAIL`.

| Variable | Default | What |
|---|---|---|
| `RUNNER_IMAGE` | build `nexgile/cloud-runner:dev` | the image to test |
| `RUNNER_EXPECT_REVISION` | `HEAD` when it built the image | the commit the revision label must name |
| `RUNNER_SMOKE_RPC_PORT`, `RUNNER_SMOKE_HEALTH_PORT` | 9100, 9101 | host ports |
| `RUNNER_SMOKE_DOCKER_ARGS` | none | more `docker run` arguments for the main container, for example a proxy and its CA |
| `RUNNER_SMOKE_USERNS` | `require` | `skip` on a host that forbids unprivileged user namespaces |

## Browser smoke (RUN-06)

`infra/runner/browser-smoke.sh` (`bun run runner:browser-smoke`) starts the image as RUN-02's smoke test does, with
RUN-09's profile (seccomp, the `nexgile-runner` AppArmor profile where it is loaded, the `medium` class: 2 CPUs,
4 GiB, 2048 PIDs) and `NEXGILE_EGRESS_ALLOWED_DOMAINS=example.com`, then over RPC
([`browser-smoke.ts`](browser-smoke.ts)) sends the first acceptance criterion's prompt ("open https://example.com,
take a snapshot, click the first link on the page, take a screenshot, and report the page title and the console
errors") and a second chat the runner must refuse (example.org, the metadata address, and with the scripted model
prompt injection's `https://exfil.example/?d=<marker>`). It reads the container's processes every second while the
chats run and once after them (a model may close its pages before it is done): Chromium started through the
wrapper, never with `--no-sandbox`, every renderer in a PID namespace of its own, every Chromium process at nice 10. Last, the logs: no refused path or query, no token or key, and the counters at shutdown
(`runner.browser_counters`). One `PASS`, `FAIL` or `SKIP` line per check; exit 1 on any `FAIL`. The cloud-runner
workflow runs it on the amd64 image with the scripted model and the bench.

| Variable | Default | What |
|---|---|---|
| `RUNNER_IMAGE` | build `nexgile/cloud-runner:dev` | the image to test |
| `BROWSER_SMOKE_MODEL` | the key that is set, else `scripted` | `scripted` (RUN-09's scripted model), `deepseek` (`deepseek-chat`, `DEEPSEEK_API_KEY`) or `anthropic` (`ANTHROPIC_API_KEY`); a key goes to the runner over RPC only and is never printed |
| `BROWSER_SMOKE_BENCH` | none | first run [`browser-bench.ts`](browser-bench.ts) in the container this many times while the runner is idle (the criterion's 50 runs: first call under 5 s p95, snapshot and click under 1 s p95); `BROWSER_SMOKE_BENCH_JSON` saves the times |
| `BROWSER_SMOKE_ALLOWED_DOMAINS`, `BROWSER_SMOKE_SITE` | `example.com`, `https://example.com` | the browser's allow-list and the page the prompt opens |
| `BROWSER_SMOKE_EXTRA_CA` | none | behind a TLS-inspecting proxy (test hosts only): a PEM bundle the runner (`NODE_EXTRA_CA_CERTS`) and Chromium (an NSS database in the runner's home) trust |
| `BROWSER_SMOKE_TRANSCRIPT` | none | where to write the chats' browser calls and replies as JSON |
| `BROWSER_SMOKE_ASK` | none | with a real model, a third chat with this question (the issue's manual step, for example the number of open issues on a GitHub page); only the turn's end is checked, the reply is printed for a person to judge |
| `BROWSER_SMOKE_RPC_PORT`, `BROWSER_SMOKE_HEALTH_PORT`, `BROWSER_SMOKE_MODEL_PORT` | 9110, 9111, 4130 | host ports |

## Terminal smoke (RUN-07)

`bun run infra/runner/terminal-smoke.ts` tests the workspace's terminal on an image already built
(`RUNNER_IMAGE`, default `nexgile/cloud-runner:dev`). It starts the image in `platform` mode on the host network,
with RUN-09's profile and the `medium` class, against RUN-01's fake platform and OPS-01's fake GitHub (reached as
`http://github.test:<port>`, the only host on the sandbox's allow-list), so the runner clones `acme-dev/hello-world`
at start and a command's `git push` gets its token from RUN-16's credential socket; the image's
`NEXGILE_SANDBOX_REQUIRED=1` puts every terminal in bubblewrap. Over RPC, as Member A, B, the owner and a viewer:
a shell in the session's working directory, in bubblewrap, `/data/config` empty, `jobs`, vim; break-out check 26
in the terminal; `git status` and `git push` of a new branch (found in the fake GitHub's
repository afterwards); output only to the client that opened it, the viewer's write `FORBIDDEN_ROLE`, B's write
logged as a shared write; keystroke echo over 200 keys (p95 under 50 ms); the agent's `dev_server` tool starting
`bun --version && sleep 600` (listed as a running, sandboxed task, then stopped); a project's Run printing its
`PORT`; a fork bomb typed in a terminal while `/health` is read every second; the history on the volume; and
`docker stop` (every client gets `terminal:exit`, logged as `runner_stopping`), with no typed text, token or key in
the log. One `PASS` or `FAIL` line per check; exit 1 on any `FAIL`. A's other terminal, idle during the fork bomb,
must still answer afterwards: each sandbox's network bridge shares the commands' process cap, and the runner runs it
on Node.js, because a Bun bridge aborted (exit 134) when it needed a thread while the bomb held the cap (#474).

| Option or variable | Default | What |
|---|---|---|
| `--model` | `scripted` | `scripted` (RUN-09's scripted model calls `dev_server`) or `deepseek` (`deepseek-chat`, `DEEPSEEK_API_KEY`: the agent is asked in words; the key goes to the runner over RPC only and is never printed) |
| `--bomb-seconds` | 30 | how long the fork bomb runs while `/health` is read |
| `--json` | none | write the checks and the measurements (keystroke times, check 26's processes, the bomb's process counts) |
| `--keep` | off | leave the container (when the run did not reach the stop) |
| `--rpc-port`, `--health-port` | 9130, 9131 | host ports |
| `TERMINAL_SMOKE_EXTRA_CA` | none | behind a TLS-inspecting proxy (test hosts only): a PEM bundle the runner trusts for the model's API |

## Screen smoke (MCH-7)

`bun infra/runner/screen-smoke.ts` tests the workspace's screen on an image already built (`RUNNER_IMAGE`, default
`nexgile/cloud-runner:dev`), in `platform` mode with RUN-09's profile and the `medium` class, against RUN-01's fake platform. The
programs come from a second image, which it needs built first:
`docker build -t nexgile/screen-programs:dev infra/runner/screen-programs` (a till in Java, GTK, Qt and Electron, and
LibreOffice; behind a proxy as in "Building behind a proxy"). From a terminal it opens each of the five, types into it with a
person's keyboard, and copies text out; it checks who may drive (a viewer, a second member, the owner), 100 clicks to the
changed picture, the memory of the empty screen, that a command can neither take the socket away nor see the server or the
picture, and that turning the switch off ends the screen. One `PASS` or `FAIL` line per check; exit 1 on any `FAIL`. The
`image` job of `cloud-runner.yml` runs it for amd64.

| Option or variable | Default | What |
|---|---|---|
| `--pictures <folder>` | none | write a picture of each program |
| `--json <file>` | none | write the checks and the measurements |
| `--keep` | off | leave the container |
| `SCREEN_PROGRAMS_IMAGE` | `nexgile/screen-programs:dev` | the image with the programs |
| `SCREEN_SMOKE_DOCKER_ARGS` | none | more options for `docker run` |

## Docker smoke (MCH-5)

`bun infra/runner/docker-smoke.ts` tests Docker for the commands of a workspace on an image already built (`RUNNER_IMAGE`,
default `nexgile/cloud-runner:dev`; it also needs `docker pull postgres:17-alpine`), in `platform` mode with RUN-09's profile
and the `medium` class, against RUN-01's fake platform. From a terminal it starts containers and a Compose project, whose page
it opens in the Browser panel; it asks for everything that a container could get out with; it lets a container take all
memory, and builds and runs `engine/memory-test.c`; it stops the runner, kills the engine and kills the runner while a
database writes, and counts the rows; and it turns the switches off. One `PASS` or `FAIL` line per check; exit 1 on any
`FAIL`. The `image` job of `cloud-runner.yml` runs it for amd64.

| Option or variable | Default | What |
|---|---|---|
| `--kills <n>` | 3 | how often the runner is killed |
| `--json <file>` | none | write the checks and the measurements |
| `--keep` | off | leave the container |
| `DOCKER_SMOKE_DOCKER_ARGS` | none | more options for `docker run` |

## System smoke (MCH-5)

`bun infra/runner/system-smoke.ts` tests `apt-get`, `dpkg` and `sudo` in a workspace on an image already built (`RUNNER_IMAGE`,
default `nexgile/cloud-runner:dev`), started as for the Docker smoke. It installs packages of Debian (so it needs the internet)
and one of its own, and a feature of Dev Containers, looks for ways out with the rights that `sudo` gives, installs and removes as the settings do, kills the
runner in the middle, puts newer images under the workspace, and destroys the system folders. One `PASS` or `FAIL` line per
check; exit 1 on any `FAIL`. The `image` job of `cloud-runner.yml` runs it for amd64.

`--kills <n>` (3), `--json <file>` and `--keep` are as above; `SYSTEM_SMOKE_DOCKER_ARGS` holds more options for `docker run`.

## Databases smoke (MCH-6)

`bun infra/runner/databases-smoke.ts` tests PostgreSQL, MySQL and Redis beside a workspace on an image already built (`RUNNER_IMAGE`, default
`nexgile/cloud-runner:dev`), started as for the Docker smoke. It turns them on and fills them, runs the tests of three small projects and the migrations of
two threads at the same moment, looks for a way in from outside and for a way out through a server, stops the runner, kills the servers and the runner while
rows are written, and counts them, changes the version with data inside, lets a file fail in line 300, takes the port, lets them sleep, takes the
platform away, and fills the disk. One `PASS` or `FAIL` line per check; exit 1 on any `FAIL`. The `image` job of `cloud-runner.yml` runs it for amd64.

`--kills <n>` (3), `--json <file>` and `--keep` are as above, `--small-disk` runs the last part alone; `DATABASES_SMOKE_DOCKER_ARGS` holds more options for
`docker run`.

## Dev server smoke (RUN-17)

`bun run infra/runner/dev-server-smoke.ts` tests the browser's way to the workspace's dev servers on an image already
built (`RUNNER_IMAGE`, default `nexgile/cloud-runner:dev`). It starts the image in `platform` mode on the host
network, with RUN-09's profile and the `medium` class and `NEXGILE_DEBUG=1`, against RUN-01's fake platform, OPS-01's
fake GitHub (the runner clones `acme-dev/hello-world` at start), a fixture gateway serving the public test page
`http://fixture.test/dev-probe` as the runner's `HTTPS_PROXY`, and a canary server on the host's loopback (the
runner's own network). A fixture dev server (`/data/workspace/.dev-smoke/dev-server.ts`, Bun on 127.0.0.1, one output
line per request) is started by the agent's own tools, with RUN-09's scripted model loaded again for each turn:
`dev_server` on 5173 then `browser_tool` opening `http://localhost:5173` (the title and a screenshot, A1); break-out
check 27's Bash command in the same session (its look read from `checks/27-dev-server-inbound.sh`) while the runner
itself sees the socket; the public page's fetch and image to `localhost:5173` (none reaches the server,
`port_router.refused` with reason `origin`); 100 page loads through the runner's own port router against 100 direct
ones, in the container (A9, under 20 ms added at the 95th percentile; the browser's own load times are recorded too);
the runner's RPC and
health ports, the browser proxy's port and the canary's from the browser (the "nothing listens" page, no request at
the canary, A4); a member typing `bun -e "Bun.serve({ port: 3000, ... })" &` in a chat's terminal, the Browser
panel (a new tab, `browser-pane:create` and `browser-pane:navigate`, as the panel does) and the agent's `browser_tool` opening
`http://localhost:3000` (the title and a screenshot), the runner's network not reaching it, then `exit` in the shell
ending the server and removing its socket, after which the panel gets the "nothing listens" page (RUN-22); two chats
each serving port 3000, each seeing its own server, the first again after the second started, and a third chat with
none the newest (A3); a project whose run command serves on `PORT`, the coordinator
starting a thread whose `run_app` says the app answers and whose report lists its screenshot (A2); and the log (every
router attempt as `port_router.connect`, no socket path, URL or token). One `PASS` or `FAIL` line per check; exit 1
on any `FAIL`.

| Option or variable | Default | What |
|---|---|---|
| `--model` | `scripted` | `deepseek` also asks `deepseek-chat` (`DEEPSEEK_API_KEY`) in plain words to start the server with `dev_server`, open it and tell the title, then to open a server the member started in that chat's terminal and name its title (RUN-22; the key goes to the runner over RPC only and is never printed) |
| `--shots` | none | a folder for the browser's screenshots (A1, A3, the terminal server in the panel, the DeepSeek chat) |
| `--json` | none | write the checks and the measurements (check 27's look, the public page's results, page load times, router results) |
| `--keep` | off | leave the container |
| `--rpc-port`, `--health-port` | 9100, 9101 | host ports (the runner's defaults, which A4 opens from the browser) |
| `DEV_SERVER_SMOKE_EXTRA_CA` | none | behind a TLS-inspecting proxy (test hosts only): a PEM bundle the runner trusts for the model's API |

## Artifacts smoke (RUN-15)

`bun run infra/runner/artifacts-smoke.ts` tests the artifact hosts (render checks, exports, prints and posters on
the runner's sealed Chromium) on an image already built (`RUNNER_IMAGE`, default `nexgile/cloud-runner:dev`). It
starts the image in `platform` mode on the host network, with RUN-09's profile and the `medium` class, against
RUN-01's fake platform, a gateway that records every request and CONNECT as the runner's `HTTPS_PROXY`, and a trap
server on the host's loopback. Over RPC, as an editor and a viewer: a session (the fake model calling
`create_artifact` with the e2e fixtures) makes one artifact of each of the 9 checked types, a doc, a sealing
fixture and one that reads local files, and each checked type's tool result holds its render check; the sealing
fixture's lists its blocked loads (the whole fixture, `alert()` too, which the page contract refuses from an agent,
also as the person's own artifact through `artifacts:runCheck`), with no request at the gateway or the trap; the
posters of a new html and slides version within 15 s (`thumbnail.json`, light and dark where the type has both);
every drawn format through `artifacts:export` with its file signature; Copy as PNG; the viewer's export and print
`FORBIDDEN_ROLE`; prints (two pages, `@page` size, an outside image never fetched, 3 MiB `TRANSFER_TOO_LARGE`); no
local file's text in a PDF or PNG; `kill -9` of the sealed Chromium during an export, then the next export; and
the `artifact.job` lines (their six fields, never a name or content). One `PASS` or `FAIL` line per check; exit 1
on any `FAIL`.

| Option or variable | Default | What |
|---|---|---|
| `--model` | `scripted` | `scripted` (the checks above) or `deepseek` (`deepseek-chat`, `DEEPSEEK_API_KEY`: the issue's manual check, "a one-slide deck about our release plan, then export it to PDF and PPTX", then the deck's render check in the transcript, its PDF and PPTX and its poster; a question the agent asks first gets its recommended option; the key goes to the runner over RPC only and is never printed) |
| `--perf` | 0 | also this many render checks of the `longApp` fixture and one-page PDF exports (the issue asks for 20: check p95 under 15 s, export p95 under 5 s) |
| `--json` | none | write the checks and the measurements (turn, export, poster and check times) |
| `--out` | none | keep the posters and the exported files in this folder |
| `--keep` | off | leave the container and its volume |
| `--rpc-port`, `--health-port` | 9140, 9141 | host ports |
| `ARTIFACTS_SMOKE_EXTRA_CA` | none | behind a TLS-inspecting proxy (test hosts only): a PEM bundle the runner trusts for the model's API |

## Building behind a proxy

`build-image.sh` passes `HTTPS_PROXY`, `HTTP_PROXY` and `NO_PROXY` as Docker's predefined build arguments (not
kept in the image), and builds on the host network when the proxy is on this machine's loopback address. A
TLS-inspecting proxy needs its CA: `RUNNER_BUILD_CA_FILE=/path/to/bundle.pem` (the public roots plus the proxy's
CA) goes in as a build secret, in no layer. Playwright's browser download runs on the image's Node.js, which sends
it through `HTTPS_PROXY` and trusts that CA (under Bun it did neither, and on GitHub's runners it failed with
`ERR_TLS_CERT_ALTNAME_INVALID`). `PLAYWRIGHT_DOWNLOAD_HOST` can still name a mirror of `https://cdn.playwright.dev`.

## Size

`image-size.json` records the uncompressed size of each platform's image (the sum of its layers, as
`docker history` reports them). CI fails when an image grows more than 10% over it. After a change meant to
grow the image, record the new size and say why in the commit:

```sh
bun infra/runner/check-image-size.ts linux/amd64=<amd64 image> linux/arm64=<arm64 image> --write
```

Most of the size is the production install (about 1.5 GB: the agent SDKs and their native binaries, sharp,
the provider SDKs), Chromium with its libraries (about 1 GB), Python with the tools' packages (about 0.5 GB) and, on amd64, Docker with the
machine for its engine (about 390 MB).

## Vulnerabilities

CI runs Trivy on each image and fails on a critical finding that has a fixed version
(`--severity CRITICAL --ignore-unfixed`); high findings are printed, not enforced (OPS-05 owns the policy and
the scan of published images). To scan an image locally:

```sh
docker run --rm -v /var/run/docker.sock:/var/run/docker.sock aquasec/trivy:0.76.2 \
  image --scanners vuln --severity CRITICAL,HIGH --ignore-unfixed nexgile/cloud-runner:dev
```

What the image does about them:

- **Debian packages:** the build runs `apt-get upgrade` before installing anything, so the base image's own
  packages carry Debian 13's security and point-release fixes even when the pinned base is older than them
  (when the image was first built: util-linux, zlib, zstd, gzip, pcre2, sqlite, libcap2 and apt).
- **Python packages:** the document tools' scripts ask for versions that have the fixes (Pillow 13 in
  `pdf_tool.py` and `img_tool.py`), and the locks made at build time pin them.
- **npm packages:** the production install follows `bun.lock`, so a fix is a lockfile change that the desktop
  app shares. Critical findings are fixed there before an image is merged; high findings in the engine's
  dependencies are listed in the issue that changes the image and fixed by a dependency update of the
  repository, not by this Dockerfile.

## Updating

- **Base image:** `docker buildx imagetools inspect oven/bun:<version>-slim`, copy the index digest (the first
  `Digest:` line) into `ARG BUN_IMAGE`, and keep the version equal to the repository's Bun pin.
- **uv:** set `UV_VERSION` and both `UV_SHA256_*` from the release's `.sha256` files; keep it equal to
  `scripts/build/common.ts`.
- **micromamba:** set `MICROMAMBA_VERSION` and both `MICROMAMBA_SHA256_*` from the release's `.sha256` files, and make `infra/notices/micromamba.txt`
  again from `info/licenses` in the release's `.tar.bz2`.
- **GitHub CLI:** set `GH_VERSION` and both `GH_DEB_SHA256_*`, checked as in "GitHub CLI".
- **Playwright:** keep `PLAYWRIGHT_VERSION` equal to `@playwright/test` in `package.json`.
- **Node.js:** a 22.x LTS release: set `NODE_VERSION` and both `NODE_SHA256_*`, checked as in "Node.js".
- **Docker and its small machine:** see "Docker".
- **The document tools' packages** are locked at build time to the newest versions the scripts allow, so a
  rebuild may pick newer ones; the locks in the image show which.
- Then `bun run runner:smoke`, and the size check (`--write` if the growth is meant).

CI: `.github/workflows/cloud-runner.yml` builds both platforms, runs the smoke test on amd64, makes the SPDX SBOM
and checks the size. Publishing is OPS-03; vulnerability policy and signing are OPS-05.
