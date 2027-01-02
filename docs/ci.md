# Continuous integration

What each GitHub Actions workflow in [`.github/workflows/`](../.github/workflows/)
does, how to re-run a job, how to read the end-to-end report, which checks are
required, and what only the repository owner can change. Issue FND-02 (#392)
set this up. The accessibility and performance budgets the jobs check are in
[`docs/quality.md`](quality.md); releases are in [`docs/release.md`](release.md).

> **Status (2026-12-15).** GitHub Actions runs again since 30 November (the owner
> fixed billing), and the times, images and cache numbers below are from GitHub runs.
> The organisation's plan is **GitHub Team** (the owner's decision of
> 2 December on FND-02, #392); until Aryan buys it, nothing is required (see
> [Required checks](#required-checks)).

## Workflows at a glance

| Workflow | File | Runs on | Jobs |
|---|---|---|---|
| Validate | `validate.yml` | every pull request, push to `main`, by hand | `validate` (type checks, shared and document-tool tests, i18n), `lint` (ESLint, CI guards) |
| Tests | `test.yml` | every pull request, push to `main`, nightly 03:41 UTC on `main`, by hand | six parts of `unit` on each of Linux, macOS and Windows; `e2e-build` and 10 `e2e` shards per OS, on macOS only in the nightly run and by hand (DSK-12 step 8); `windows-spaced-profile` (DSK-08); `merge-reports` per OS; `search-score` nightly and by hand (LNG-1) |
| Main health | `main-health.yml` | after Validate, Tests or Cloud CI on `main`, after a scheduled Linux packages run or the nightly Tests run, by hand | `report`: opens, comments on or closes the "main is failing" issue |
| Flag expiry | `flag-expiry.yml` | Mondays 06:41 UTC, by hand (inputs `today`, `dry_run`) | `report`: opens, rewrites or closes the "Feature flags past their expiry" issue (OPS-16, [`docs/cloud/feature-flags.md`](cloud/feature-flags.md)) |
| Runbook review | `runbook-review.yml` | the 1st of each month 06:17 UTC, by hand (inputs `today`, `dry_run`) | `report`: opens, rewrites or closes the "Runbooks due for review" issue, listing the runbooks whose last review is more than 90 days old (OPS-09, [`docs/runbooks/README.md`](runbooks/README.md#reviews)) |
| Release | `release.yml` | a `v*` tag, by hand (dry run; inputs `only`, `notes`, `edition`, `force`, `rollout_percent`) | `prepare` (version policy, release notes, the release gate on Validate and Tests, the newest nxgraph, the matrix), `build` (6 platform and architecture pairs, `scripts/release/matrix.ts`), `terminal` (the program for the terminal on the same 6, built, signed, installed and tried; not for the TAA edition), `linux-packages` (calls `linux-packages.yml`), `publish` (a stable release starts at `NEXGILE_ROLLOUT_START_PERCENT`, 10 when unset; signs `SHA256SUMS.sig` with `NEXGILE_UPDATE_SIGNING_KEY`, DSK-15), `github-release`, `update-e2e` (a release candidate starts Update end-to-end); see `docs/release.md` |
| Terminal | `terminal.yml` | pull requests and pushes to `main` that change `apps/terminal`, the engine's start or the install scripts, Tuesdays 05:23 UTC, by hand | `try` on Linux x64 and arm64, macOS and Windows: builds the program for the terminal as a release does (without a signature), installs it with its install script from a made-up host, and starts it: a chat in a terminal with a scripted model, `nexgile -p`, `nexgile doctor`; on Linux and macOS every end-to-end test of `apps/terminal/test/e2e` that needs no keyring. No secret, no real model |
| Own computer | `own-computer.yml` | pull requests and pushes to `main` that change what a chat in the cloud may reach on a person's own computer, or the sandbox, by hand | `folders` on Linux, macOS and Windows: the paths, files, commands and rules of [Let the cloud use a folder](desktop/share-a-folder.md), with links, short names, other letters and streams made for real; a failure on Windows fails the run |
| Phone apps | `phone-apps.yml` | pull requests and pushes to `main` that change the phones of a workspace or their test app, Wednesdays 04:41 UTC, by hand | `phone`: Google's real emulator in the real runner image, on a machine that passes virtualisation on ([phone-apps.md](cloud/phone-apps.md#operating-it)): an Android app is built with Gradle, both systems start (the start is measured), a scripted agent walks through the app in 25 steps, and the app's own tests run on the phone. No key, no secret |
| Rollout | `rollout.yml` | by hand only (inputs `version`, `percent`, `point_latest_to`, `channel`, `edition`) | `rollout`: raises, halts (0) or takes back (`point_latest_to`) a release on the live feed with `scripts/release/rollout.ts`, in the `release` environment and concurrency group, within 10 minutes (DSK-05); see `docs/release.md` "Staged rollout" and "A bad release" |
| Update end-to-end | `update-e2e.yml` | after each release candidate (started by Release), by hand (inputs `signed`, `wrong_publisher`, `only`) | `plan` (the runners, `scripts/release/update-e2e.ts`); `update` on `macos-15`, `macos-15-intel`, `windows-latest` and `windows-11-arm`: builds A and B (signed; B's `SHA256SUMS` signed with a throwaway update key A trusts, DSK-15), installs A and runs `installed-package.e2e.ts` to update it to B (DSK-05); see `docs/release.md` "Update tests on macOS and Windows" |
| Windows signing | `windows-signing.yml` | Tuesdays 04:37 UTC, pushes to `main` that change the signing code, by hand | `sign` on `windows-latest` and `windows-11-arm`: a self-signed code-signing certificate made in the job and trusted on that runner only signs a build through the release's certificate-store method; `verify-signature.ts --require-signed`, `signtool verify /pa` (a copy with one byte changed must fail), a silent per-user install and `installed-package.e2e.ts` (DSK-02); `update` on the same runners: A and B signed with that certificate, published to a local release site (`scripts/release/local-release-site.ts`), the staged rollout test (10%, 50%, 100%, the way back) and a build expecting another publisher refusing B (DSK-05); no environment, no secret; see `docs/release.md` "Windows: Authenticode" and "Update tests on macOS and Windows" |
| Linux packages | `linux-packages.yml` | Mondays 03:23 UTC, by hand, from Release | `build` (A and B, and a throwaway update key that signs B's `SHA256SUMS`, DSK-15), `install` (19 distribution, format and architecture cells; from Release, A must refuse B's foreign signature), `appimage`, `apparmor` (build A's `.deb` on the `ubuntu-24.04` hosts with user namespaces blocked for programs without a profile: the app runs in its profile with Chromium's sandbox, DSK-03), `signatures`, `update-refusals` (an installed `.deb` refuses a B with one byte changed and a list copied from another release, DSK-15; not from Release), `unit-arm64`; see `docs/release.md` "Linux packages" |
| Validate Server (Integration) | `validate-server.yml` | by hand only | `--validate-server` on three OSes; needs the `CRAFT_ANTHROPIC_API_KEY` secret |
| Cloud CI | `cloud-ci.yml` | pull requests that change the cloud services, the web app, a package they load or `infra/`, every push to `main`, by hand | `unit`, `unit-runner` (four jobs: a quarter of the runner's unit tests each), `stack` (eight jobs: local stack and an eighth of the cloud product's part of `test:platform` each), `runtime` (twelve jobs: a twelfth of the agent Runtime's part each), `web-e2e` (WEB-11), `images` (rules, smoke test, SBOM, Trivy), `migrations` (empty and base schema, `migrate:check`), `web` (staging build); see [`docs/cloud/deploy.md`](cloud/deploy.md) |
| Cloud deploy | `cloud-deploy.yml` | every push to `main`; by hand for a runner promotion (inputs `runner_promote`, `environment`) | `route` (staging, a promotion when the push only adds `deploy/promotions/production/<sha>.json`, or nothing until the variable `NEXGILE_CLOUD_DEPLOY` is `on`, #580 A), `images` (the newest nxgraph for the runner image, build, Trivy gate, push by digest, cosign keyless signature and SBOM attestation), `web` (the staging and production builds), `staging` (manifest, migrations forward, `deploy.ts apply deploy`, with SPC-18's `@phase4` journey once `NEXGILE_STAGING_PHASE4` is `on`, in the `staging` environment and the `deploy-staging` group), `promote` (`promotion-check.ts`, then `deploy.ts apply promote`, in the `production` environment and the `deploy-production` group), `runner-promote` (OPS-03; see [`docs/cloud/deploy.md`](cloud/deploy.md)) |
| Cloud rollback | `cloud-rollback.yml` | by hand only (inputs `environment`, `manifest`) | `rollback`: `deploy.ts apply rollback` to an earlier release, no migrations, in that environment's `deploy-<environment>` group, with its start and end times in the summary (OPS-03; see [`docs/cloud/deploy.md`](cloud/deploy.md#rollback)) |
| Cloud drift | `cloud-drift.yml` | nightly 03:11 UTC, by hand (input `environment`: `both`, `staging` or `production`); nothing runs until the repository variable `NEXGILE_CLOUD_DRIFT` is `on` (#580 A) | `drift`, one job per environment in its `<env>-drift` environment, with the read-only drift role and ops' state reader only: `tofu plan -lock=false -detailed-exitcode` of `infra/tofu/envs/<env>`, then `drift.ts` opens, comments on or closes "Infrastructure drift in &lt;env&gt;"; drift or a failed plan fails the job (OPS-03; see [`docs/cloud/deploy.md`](cloud/deploy.md#nightly-drift-cloud-driftyml)) |
| Staging clean-up | `cloud-staging-cleanup.yml` | daily 04:41 UTC, by hand (input `dry_run`); nothing runs until `NEXGILE_CLOUD_DEPLOY` is `on` | `cleanup`, with the `staging` environment's test people and no cloud role: `staging-cleanup.ts` deletes their "E2E " organisations older than 24 hours through the public API (OPS-03; see [`docs/cloud/deploy.md`](cloud/deploy.md#staging-clean-up-cloud-staging-cleanupyml)) |
| Cloud runner image | `cloud-runner.yml` | pull requests that change the runner's files, push to `main`, by hand (input `jobs`: `all`, or `security`, `breakout` or `kill-switch` alone) | `security`: the runner security profile on Ubuntu 24.04 with AppArmor (`infra/runner/security/README.md`); `breakout`: the break-out suite against the image (`infra/runner/breakout/run.sh`); `kill-switch`: the local stack with workspaces in containers of the image (`NEXGILE_DEV_RUNNERS=provider`) and the web app's task kill switch case in Chromium (OPS-16); `image` for amd64 and arm64: build, smoke test, secret and vulnerability scans, SBOM, size budget; see `infra/runner/README.md` |
| Security | `security.yml` | every pull request, nightly 02:23 UTC, by hand | `sast`, `custom-rules`, `dependencies`, `secrets`, `workflows`, `iac`; `report` (nightly and manual runs on `main`) keeps the "Security scan findings" issue; see [Security scans](#security-scans-securityyml) |
| Agents end-to-end | `agents-e2e.yml` | pull requests and pushes to `main` that change the Console, the agent Runtime or their packages (Chromium), nightly 19:07 UTC (Firefox and WebKit), by hand (input `browser`: `all`, or one of the three) | `console`: twelve jobs per browser with the built Console on the real Runtime, a PostgreSQL and the development sign-in, and three for the tests that measure a page (`@speed`), at most four at a time; the report and the traces of a failure as an artifact; see [Agents end-to-end](#agents-end-to-end-agents-e2eyml) and [`docs/agents/console.md`](agents/console.md) |
| Every part on | `every-part-on.yml` | nightly 21:37 UTC, by hand | the same tests once more with every new part on (`NEXGILE_TEST_PARTS=all`): `runtime` (ten jobs, `test:platform apps/agent-runtime/`), `console` (fifteen jobs, Chromium), `studio` (six jobs, Chromium, on the local stack), and after the first and the last of these `cowork` (ten jobs, Chromium, on the local stack, `NEXGILE_TEST_PARTS=cowork`: the browser tests of Cowork and Settings with every switch `cloud.…` on); at most ten jobs at a time; see [Tests with every part on](agents/new-parts.md#tests-with-every-part-on) (RDY-2) |
| Settings as code | `settings-as-code.yml` | pull requests and pushes to `main` that change `integrations/terraform-provider-nexgile`, the settings API or what its kinds are made of, by hand | `without-a-platform` (Linux, macOS, Windows: format, vet and tests of the provider), `with-a-platform` (one job with OpenTofu and one with Terraform: each kind of setting is made, changed, imported and deleted on a platform with a PostgreSQL, and every example runs), `files` (the zips of a version for eight systems with their checksums, kept for two weeks; nothing is published); see [`docs/cloud/settings-as-code.md`](cloud/settings-as-code.md) (CLI-11) |
| Agents, gRPC | `agents-grpc.yml` | pull requests and pushes to `main` that change `sdks/proto`, `sdks/grpc` or the gRPC interface of the Runtime, by hand | `examples`: the example programs of `sdks/grpc` in Go, Java, C# and Python make their clients out of `sdks/proto` with the commands of its README, and each does the same with the real Runtime and a PostgreSQL (`apps/agent-runtime/src/grpc/__tests__/examples.integration.ts`, BLD-11, [`docs/agents/grpc.md`](agents/grpc.md#make-a-client)) |
| Agents, kits | `agents-kits.yml` | by hand only | `examples`: installs LangGraph and the Microsoft Agent Framework from PyPI with the versions of `packages/agent-runtime/examples/refund-clerk-langgraph` and `refund-clerk-agent-framework`, and runs both example agents against the real Runtime with a PostgreSQL and a made-up business system (`apps/agent-runtime/src/__tests__/kits.integration.ts`, ADK-7, [`docs/agents/open-door.md`](agents/open-door.md#two-example-agents)). Their models follow a script: no key, no cost |
| Agents, ready code | `agents-ready-code.yml` | pull requests and pushes to `main` that change the Runtime, the libraries, `packages/agent-spec` or `scripts/agent-clients`, by hand | `examples` (`bun run test:ready-code`): every example of code that the Console and Studio show for an agent or a workflow, in cURL (`sh` and PowerShell), Python, TypeScript, Java and C#, goes unchanged into a file and runs against a real Runtime with a key that can do what the page says and nothing else; see [`docs/agents/ready-code.md`](agents/ready-code.md) (TLK-3) |
| Agents, programs from the API | `agents-made-programs.yml` | pull requests and pushes to `main` that change the routes of the Runtime, `packages/agent-spec/src/api-file` or `scripts/made-programs`, by hand (there also with everything in the file) | `programs` (`bun run test:made-programs`): eight generators of others make a client from the description of the API of a real Runtime, for TypeScript, Python, Go, Java and C#; each one is built, does real work there, and goes on with a Runtime of a later version. Redocly's checker and the one for Python take the file in each version; see [`docs/agents/programs-from-the-api.md`](agents/programs-from-the-api.md) |
| Agents, libraries | `libraries-publish.yml` | pull requests and pushes to `main` that change a library, a kit or what goes into them, the tags `agents-v*`, by hand | `build` (each of the six packages for npm, PyPI, Maven Central and NuGet, checked like its registry does), `try` (Linux, macOS, Windows: sent to registries on the machine of the job, installed from there, first example against `agents:dev`), `scenarios` (`bun run test:libraries`), `proof` (an attestation of where the files were built, and its check; pushes only), `publish` (only for a tag, in the environment `libraries` after an approval, and only while the variable `LIBRARIES_PUBLISH` is `on`); see [`docs/agents/publish-libraries.md`](agents/publish-libraries.md) (RDY-5) |
| Web end-to-end | `web-e2e.yml` | by hand, and as a part of Cloud CI, which calls it for its pull requests and for every push to `main` (until 1 January 2027 it also ran by itself, so its jobs ran twice) | `dev-runner` (the development-runner suite in Chromium, Firefox and WebKit), `stack` (one job per browser and sixteenth of the suite, `apps/web/e2e/scripts/stack-part.ts <n>/16`, which shares the files out by the time they take in that browser (`scripts/long-files.json` beside it) and ends a part that says nothing for 20 minutes, with the names of what it waited for: the local stack with a build of the app for the tests, `cloud:dev --detach --web=tests`, and its suite, `@smoke` first) `security` (WEB-10), `speed` (five jobs: the budgets of time, `@perf` and `@speed`, in Chromium on the built app, one test at a time) and `phase4` (SPC-18's Phase 4 acceptance journey, `@phase4`, in Chromium on the local stack with runner containers; its step log `phase4-journey.json` is uploaded too); each job's report, traces and stack logs as an artifact; see [`apps/web/e2e/README.md`](../apps/web/e2e/README.md) |
| Web end-to-end nightly | `web-e2e-nightly.yml` | nightly 02:00 UTC, by hand | the `@nightly` and `@smoke` journeys against real GitHub and a real model (they need the `NEXGILE_E2E_*` secrets the owner sets, see [Nightly run](../apps/web/e2e/README.md#nightly-run); until then the `secrets` job names the missing ones and the `nightly` job is skipped, #580) |
| Web end-to-end, workspaces | `web-e2e-workspaces.yml` | nightly 22:19 UTC, by hand | `workspaces` (ten jobs, Chromium): the files of the web suite whose tests need a workspace that runs, on a stack with runner containers, the made-up GitLab, and the made-up Azure DevOps, Bitbucket and search engine under their names. The stack jobs of `web-e2e.yml` have none of them, so there these tests skip themselves |
| Specs in depth nightly | `specs-depth-nightly.yml` (the owner adds it from the patch in #2235; until then no night runs) | nightly 01:00 UTC, by hand | `secrets` says in one sentence that the night is skipped while the secret `DEEPSEEK_API_KEY` is not set; `night` lets a real model write two made-up products on the local stack, counts what it wrote, writes the numbers into the run's summary and keeps the page of numbers of the last 30 nights (`specs-depth-nights`) and the texts for 30 days (`specs-depth-exports`). It is red when a part failed, and names it. `prepare` of `release.yml` reads the newest night (**Specs in depth**); see [The numbers, night by night](test-scenarios/depth/nights.md) |
| Cloud conformance | `cloud-conformance.yml` | Mondays 04:37 UTC, by hand (input `cloud`: `all`, `gcp`, `azure` or `oci`) | `conformance`, one job per cloud in the `conformance` environment: logs in with the job's OIDC token, applies `infra/tofu/envs/conformance-<cloud>`, runs the suites, destroys even after a failure, checks that the cloud lists nothing of the run and attaches the reports (OPS-17); see [`docs/cloud/infrastructure.md`](cloud/infrastructure.md#conformance-runs) |
| Cloud conformance clean-up | `cloud-conformance-clean-up.yml` | daily 06:17 UTC, by hand (inputs `cloud`, `dry_run`) | `clean-up`, one job per cloud in the `conformance` environment and in the conformance job's concurrency group: keeps the account's budget, then deletes what conformance runs left once their `nexgile:expires` has passed (OPS-17); see [`docs/cloud/infrastructure.md`](cloud/infrastructure.md#the-clean-up-job) |
| Database export | `db-export.yml` | pull requests and pushes to `main` that change `scripts/db-export/`, its reader (`packages/shared/src/db-export/`) or the workflow, the 3rd of each month 05:47 UTC, by hand | `export`, one job per database (PostgreSQL 17 and 11, MySQL, SQL Server, Oracle, Db2): starts the vendor's or the community's container image, makes a made-up shop in it and runs the export script as a login with few rights (DBR-1.1); see [`docs/cloud/database-export.md`](cloud/database-export.md#how-it-is-tested) |
| First week of agents | `agent-first-week.yml` | every night at 03:23 UTC, pushes to `main` and pull requests that change its test, by hand | `First week`: a new organisation makes two agents in Studio, connects them in the Console, a customer without an account asks one of them on a website, and an employee works on with the other one. The local stack with runner containers, the Runtime and the Console, with every part on; see [Company G](agents/acceptance.md#company-g). It also runs with every push to `main`, in `web-e2e.yml` |
| The long walks of Cowork | `cowork-walks.yml` | every night at 02:41 UTC, pushes to `main` that change a walk, by hand | `From a message outside to a merged pull request`: a message in Slack, a ticket of Jira and a call to the API, each followed to the merge, three times in a row and with trouble. `A day with the machines`: an environment is built, a workspace starts from it, five threads work on machines of their own, it sleeps and is woken, and everything is thrown away. Three times in a row, once with everything in its way, once on a connected machine, with real workspace containers ([walks.md](cloud/walks.md)). `The first day of somebody new`, in English and in German. `A strict company`, in three parts: everybody tries what its rules forbid, at every door, and the rules are set as a page sets them, by the API for settings and with clicks ([doors-and-rules.md](security/doors-and-rules.md#the-long-walk)) |
| Databases that agents read | `agent-databases.yml` | pull requests and pushes to `main` that change the connector for databases, the readers for the map, the databases of an organisation in Cowork, or their tests, the 4th of each month 05:17 UTC, by hand | `read`, one job per database (MySQL, MariaDB, Oracle, SQL Server, MongoDB, DynamoDB, and a PostgreSQL that wants to see a certificate) with the oldest version that a connection takes (SQL Server: 2017 and 2022), and four with the newest one: starts the vendor's or the community's container image, makes a made-up shop in it and runs `bun run test:databases <name>`; see [`docs/agents/databases.md`](agents/databases.md). `postgres`, only monthly and by hand: the Runtime's own tests on PostgreSQL 18 and 19 |
| The company map in a customer's own house | `company-map-house.yml` | pull requests and pushes to `main` that change how a Runtime asks over several systems or the made-up company, every night at 03:23 UTC, by hand | `house`: the tests in which an agent of a Runtime asks over several systems with its own copy of the map, in a container without any network, with PostgreSQL in the same container. So whatever asks for something outside fails ([docs/cloud/walks.md](cloud/walks.md#the-company-map)) |
| Indexes of a company | `agent-indexes.yml` | every night at 01:41 UTC, pushes to `main` that change a store of vectors or the facts in Neo4j, pull requests that change the workflow or its script, by hand | `passes`, one job for each store in which a company can keep the index of a knowledge base, and for each older version that its vendor still looks after: starts the container image of the vendor and runs `bun run test:indexes <name>`. `many`, only at night and by hand: 100,000 parts in each of the databases, written in less than 15 minutes, searched in less than 300 ms, and compared one by one. `facts`, for each version of Neo4j: the [facts of a knowledge base](agents/knowledge-facts.md#in-a-neo4j-of-your-own) in it, with 40 known questions, 50 kills and 200,000 facts; see [`docs/agents/company-index.md`](agents/company-index.md#try-it-against-the-programs) |
| Two weeks of an agent | `agent-two-weeks.yml` | every night at 02:53 UTC, pushes to `main` and pull requests that change its tests, by hand | `Two weeks`: an agent gets worse on the eighth day, somebody is told, and the mistake is found, judged, repaired and released; on the last day it is there again. platform-api and the Runtime are the real programs, and their clock is moved. `Bad days`: the same company while its Runtime is killed 60 times and its database is away; see [Two weeks, played each night](agents/improve.md#two-weeks-played-each-night) (END-2) |
| DR drill | `dr-drill.yml` | Mondays 04:00 UTC, by hand; nothing runs until the repository variable `NEXGILE_DR_DRILL` is `on` (#580 A) | `drill`, in the `staging-dr-drill` environment: restores staging's database to 5 minutes ago into a new instance, the in-network `dr-drill` job checks the copy and pushes `dr_restore_seconds`, then the copy is deleted (OPS-06, [`docs/cloud/backups.md`](cloud/backups.md#the-weekly-drill)) |
| DR clean-up | `dr-cleanup.yml` | hourly at :17, by hand (input `dry_run`); nothing runs until the repository variable `NEXGILE_DR_CLEANUP` is `on` (#580 A) | `cleanup`, in the `dr-cleanup` environment: deletes the DR account's `nexgile:drill` database copies and snapshots older than 24 hours (OPS-06, [`docs/cloud/backups.md`](cloud/backups.md#the-dr-accounts-clean-up)) |
| Load weekly | `load-weekly.yml` | Mondays 05:17 UTC, by hand (input `scale`) | `regression`, in the `staging` environment: L1 and L2 at 20 percent of the beta load against staging, each checked against `infra/load/budgets.json` and the median of the last four weekly runs (this workflow's `load-weekly-results` artifacts, kept 90 days); a regression or a missed threshold opens an issue. Until staging has the load people and the load generators (#580 A) it notes that in its summary and passes (OPS-08, [`infra/load/README.md`](../infra/load/README.md#regressions)). `agents`: the same for the Agent Runtime, with the scenario A1 on the runner and a PostgreSQL beside it, compared with the artifacts `load-weekly-agents-results` (SHP-5, [`infra/load/README.md`](../infra/load/README.md#the-agent-runtime)) |

Every workflow starts with `permissions: contents: read` (Main health has
`issues: write` and `actions: read` instead; Flag expiry and Runbook review add `issues: write`, and Load weekly adds `issues: write` and `actions: read`, to read its earlier results; in Security only `sast` adds
`security-events: write` and `report` adds `issues: write`; in Release `github-release` adds `contents: write`
and `update-e2e` has only `actions: write`, to start Update end-to-end; the jobs of Cloud conformance and its clean-up add `id-token: write`, and so do the jobs of DR drill and DR clean-up and the deploy jobs of Cloud deploy and
Cloud rollback (`images`, `staging`, `promote`, `runner-promote`, `rollback`, which also add `deployments: write`
or `actions: read` as they need): the only jobs that ask for an OIDC token, to log in to the clouds without a stored key) and every job has a
`timeout-minutes`. Pull requests and pushes cancel the older run of the same
branch (`cancel-in-progress: true`); Release, Rollout (both in the `release` group, so a rollout
never changes a feed while a release publishes it), the deploy jobs of Cloud deploy and Cloud rollback (one
`deploy-<environment>` group each, shared, so a rollback never runs beside a deploy), Update end-to-end, Main health, Cloud conformance and its clean-up (one group per cloud, shared,
so the clean-up never runs beside a live run; a cancelled job could leave its run undestroyed), DR drill and DR clean-up
(a cancelled drill could leave its copy behind) and Load weekly (a cancelled run would leave load on staging) never cancel. Tests, Cloud CI,
Cloud runner image, Web end-to-end, Agents end-to-end and Security cancel only on pull requests: on `main` the running run
finishes and the newest push waits for it (Web end-to-end takes up to an hour and Tests
longer, so with several people pushing a cancelling run never finished, and the trend
report had no `main` baseline). GitHub keeps only one
waiting run per concurrency group and cancels the older one, so not every push to `main` has a
Cloud CI run of its own; the next one that runs holds its code. A Cloud CI run by hand
has a group of its own and is never replaced. A run by the clock has a group of its own in
every workflow that also runs for a push (rule `own-place-for-the-clock` of `scripts/ci/workflow-rules.ts`,
31 December 2026): in one group the next push had cancelled the run of the night, and nobody saw it.

## Agents end-to-end (`agents-e2e.yml`)

- **`console`** (`ubuntu-latest`, 80 minutes, `fail-fast: false`): a twelfth of the Console's browser tests in each job, two at a time in it. Four
  at a time took twice as long for each, so a job of its own is what helps.
- **What measures a page runs alone** (1 January 2027): about 90 tests hold a page to a time, such as "a thousand runs are there within a
  second". They have `{ tag: '@speed' }` and run in the jobs `speed-1` to `speed-3`, one at a time; the twelve others leave them out. With another
  test on the same machine, a page that takes 0.7 seconds took 1.8, and the run was red for a page that is quick. `scripts/__tests__/speed-tests.test.ts`
  fails for such a test without the tag. On your own machine they run with all others; what is red there, run once more with `--workers=1`.
- **Chromium on a push, Firefox and WebKit each night** (31 December 2026). Until then one job of 35 minutes for each browser was to run all 3,371
  tests, and GitHub stopped it after 497 of them in Chromium and 170 in the two others ([run 52874702748](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/actions/runs/52874702748)),
  so nobody saw the rest. By those runs all of them need about 4 hours of machines in Chromium, and 7 in each of the others, where a test takes
  twice as long. A push takes four machines for about an hour, and the night the rest.
- **It stops at 40 failures:** so many have one reason. On 31 December each test failed because the Runtime for the tests did not start, and three
  machines said so for 35 minutes, again and again.
- The nightly run and one by hand have a concurrency group of their own, so a push never takes their place. Before a change that a browser may do
  in its own way, run it on the branch: `gh workflow run "Agents end-to-end" --ref <branch> -f browser=firefox`.

## Validate (`validate.yml`)

- **`validate`** (Ubuntu, 20 minutes): rejects file names that are illegal on
  Windows, installs the dependencies, then `bun run validate:ci`:
  `typecheck:all` (every package, see [CI guards](#ci-guards)),
  `test:shared:all`, `test:doc-tools` (Python; uv is installed) and the three
  i18n lints.
- **`lint`** (Ubuntu, 15 minutes): `bun run lint` (`lint:electron`,
  `lint:app-ui`, `lint:shared`, `lint:ui` and `lint:platform`, which lints the
  cloud, specs and agent Runtime packages, most with [`eslint.platform.mjs`](../eslint.platform.mjs);
  `apps/platform-api`, `packages/db` and `packages/platform-client` use
  `packages/shared`'s config instead, and `apps/web` the desktop renderer's, as `packages/app-ui` does).
  An error fails the job; the error and warning counts go to the job summary.
  `bun run lint` stops at the first package with errors, so the counts then
  cover the packages up to that one. The job then runs the CI guards
  (`ci-coverage.test.ts`, `workflow-rules.test.ts`), also when lint failed.
- Run time: 7.7 to 10.8 minutes for the whole workflow (target: under 15), with
  `validate` 6.7 to 8.3 minutes and `lint` 1.5 to 1.6, in runs 49387669974,
  49405988854, 49420759234 and 49434652635, pushes to `main` on 14 and 15 December 2026.

## Tests (`test.yml`)

Each job that installs packages (`unit`, `e2e-build`, `e2e`) gives `bun install --frozen-lockfile` 10 minutes and,
when that try fails or runs out, a second one: Bun 1.3.10's install has hung at "Resolving dependencies" until the
job's own limit (two macOS e2e shards on 3 Dec 2026, runs 47016844775 and 47039238647).

- **`unit`** (`ubuntu-latest`, `macos-latest`, `windows-latest`, in six parts each, `fail-fast: false`; a
  part has 60 minutes on Linux and 90 on the others, since two parts of the Mac were stopped at 60 on 2 Jan 2027): uv (for the Office export tools), then `bun scripts/ci/unit-part.ts <part>/6`, which
  builds the Pi agent bundle and runs `bun test --parallel --shard=<part>/6`: each processor takes a file at a time,
  and each file has its own globals. Part 1 then also runs `scripts/run-isolated-tests.ts` (each `*.isolated.ts`
  file in its own `bun test ./<file>` process), also when a file before was red. A red file of the parallel run runs
  once more alone, and that counts: some tests measure how long something takes, and beside three others on a busy
  machine they can be red for that alone. On the Mac and Windows machines, which take several times as long for the same test, a
  test that names no time of its own has 20 seconds instead of Bun's five (`longerOn`). Such a file is named in a warning of the run, since a test can also have
  found two things that meet; look at one that comes back. With more than 60 red files none runs again. A run
  that says nothing for ten minutes is ended, with the list of the programs it was waiting for (`scripts/ci/watched-run.ts`), so
  the red tests before it are still named. Of a line
  longer than 10,000 bytes the log shows the beginning alone: GitHub looked for 16 minutes at each line of a million
  letters, which a test had for its name. In one job, one file after the
  other, the suite came to no end any more: on 31 Dec 2026 the Linux job was stopped at 60 minutes with 956 of 6,811
  files done (run 52878227212), and `main` had red tests behind them that nobody saw. To see what one part of GitHub
  did, run the same command here; `bun run test` still runs everything in one process. When the parts come near
  their limit, raise the count in `test.yml` and `linux-packages.yml` (the job's name, the list and the step;
  `scripts/__tests__/tests-workflow.test.ts` keeps them the same). The Linux and macOS jobs fail the run (macOS since
  3 Dec 2026, after three runs in a row passed, DSK-12); the Windows job has
  `continue-on-error: true` until DSK-06 is done and it passes on Bun 1.4.4
  (Bun 1.3.10 crashed there partway through the suite). When the job fails it
  lists the failing test files in
  the job summary and uploads them (`unit-failures-<os>-<part>`, 14 days), read
  from the output by `scripts/ci/failing-test-files.ts`. In the nightly run and
  runs by hand part 2 on Windows then runs `bun run typecheck:all`, also when the
  tests failed: `bun run` goes through Bun Shell on Windows (see
  [Scripts that run on Windows](#ci-guards)). A run started by hand
  with the **unit-os** input (`macos-15-intel` for DSK-12's Intel run,
  `windows-11-arm` for DSK-06's; `all` is the usual run) runs only this job, on
  that runner image, and skips the e2e jobs and reports:
  `gh workflow run Tests --ref main -f unit-os=macos-15-intel`.
- **macOS end-to-end is nightly** (DSK-12 step 8, decided on 2 Dec 2026 under the owner's go-ahead): `e2e-build`, `e2e`,
  `merge-reports` and `perf-report` run on Linux and Windows for every pull request and push, and on macOS as
  well only in the nightly run on `main` (`schedule`, 03:41 UTC) and in runs by hand. A macOS minute costs about
  ten Linux minutes and the macOS shards take about 210 of them a run (see [Owner actions](#owner-actions),
  "Cost"). The macOS `unit` job still runs for every pull request and push. The nightly run has a concurrency
  group of its own (`…-nightly`), so a push waiting on `main` never drops it, and Main health watches it as it
  watches the push runs. Run macOS end-to-end on a branch by hand:
  `gh workflow run Tests --ref <branch>` (optionally `-f e2e-files="<file> …"`).
- **`e2e-build`** (each OS, 30 minutes): builds the app once
  (`bun run electron:build`), packs `apps/electron/dist` and
  `packages/pi-agent-server/dist` into a tar (zips lose the executable bit of
  `dist/resources/bin/*`) and uploads it (`e2e-build-<os>`, 1 day, about 270 MB).
- **`e2e`** (each OS × shards 1 to 10, 45 minutes, `fail-fast: false`): unpacks
  the build and runs `bun run test:e2e -- --shard=<n>/10` (under `xvfb-run` on
  Linux). In CI the Playwright config writes a blob report
  (`apps/electron/e2e/blob-report/`), uploaded as `blob-report-<os>-<n>` (1 day).
  Linux shard 1 also measures the bundle before its tests (`bundle.json` for the
  trend report) and checks its budgets (`bun run perf:bundle`) after them, also
  when they failed. Shard 1 of each OS first runs `performance.e2e.ts` on its
  own ("Measure runtime performance"), which writes `performance.json`, so the
  numbers exist even when the shard then runs out of time (the whole suite does
  not fit in 45 minutes yet); the sharded run leaves that file out
  (`NEXGILE_E2E_SKIP_PERFORMANCE`), and a failure of it still fails the job, at
  the end. Each shard uploads what it wrote as `perf-parts-<os>-<n>`
  (1 day), also when it ran out of time. A run started by hand can run only
  some test files (the **e2e-files** input, for example `performance.e2e.ts`;
  the shards that get none of them pass). A failed shard uploads its
  `test-results/` (`e2e-test-results-<os>-<n>`, 14 days).
- **`windows-spaced-profile`** (Windows, 30 minutes, DSK-08; #580 E keeps the
  check on a real Windows 11 machine): takes the Windows `e2e-build`, makes the
  Windows user `Asha Rao` (a random, masked password that lives only in the job)
  and runs `privacy.e2e.ts`'s "under a Windows profile whose user name has a
  space" as that user through a scheduled task. The app's log and crash folders
  must be under `C:\Users\Asha Rao`, and the events of a main error, a renderer
  error and a renderer crash must name neither the user nor `C:\Users\`. It
  fails when the case is skipped. A failure uploads `test-results/` and the
  task's log (`e2e-test-results-windows-spaced-profile`, 14 days).
- **`merge-reports`** (one per OS, 10 minutes, runs unless the run was
  cancelled): downloads that OS's blobs, merges them with
  `npx playwright@<version in package.json> merge-reports --reporter html,json`
  and, when a test failed (or no shard produced a report), uploads the HTML
  report as `playwright-report-<os>` (14 days).
- **`search-score`** (nightly on `main` and by hand, 20 minutes; LNG-1) asks 60 made-up questions over 20 made-up
  files with the real model and pgvector, prints how many find their passage first and among the first five into the
  job summary, and fails below 85 % or when meaning adds less than 20 points
  (`bun scripts/knowledge-search-eval.ts --check`). The model is downloaded once by revision and checksum and kept in
  the cache.
- **`perf-report`** (one per OS, 10 minutes, `actions: read`; runs unless the
  run was cancelled or the e2e shards never started): the trend table of
  [`docs/quality.md`](quality.md#trend-report). It finds the newest `main` run
  with a `perf-<os>` artifact (`scripts/ci/perf-baseline.ts`), downloads it
  (`continue-on-error`, 5 minutes), runs `scripts/perf-report.ts` into the job
  summary, and uploads this run's files as `perf-<os>` (14 days). A missing
  baseline is a notice; only a missing or unreadable file of this run fails it.

### Shards

With `fullyParallel: false` Playwright hands out whole files, balanced by test
count. On `main` at 2ec77f47a,
`CI=1 NEXGILE_E2E_SKIP_PERFORMANCE=1 bun run test:e2e -- --list --shard=<n>/10` gives
(780 tests in 334 files; `performance.e2e.ts` runs on its own first in shard 1):

| Shard | Tests | Files |
|---|---|---|
| 1 | 86 | 30 |
| 2 | 73 | 18 |
| 3 | 93 | 25 |
| 4 | 60 | 25 |
| 5 | 78 | 41 |
| 6 | 78 | 31 |
| 7 | 78 | 25 |
| 8 | 81 | 45 |
| 9 | 75 | 43 |
| 10 | 78 | 51 |

Target: the slowest shard of each OS finishes in under 35 minutes (10 minutes
under the 45-minute job timeout). The last runs with 8 shards, once the failing
tests were fixed, every shard passing:

| OS | Slowest shard (8 shards) | Runs |
|---|---|---|
| Linux | 21 to 29 min (shard 7) | Tests runs 49189216962 (22), 49338660517 (29), 49387501479 (28), 49405988981 (21) and 49420758817 (22), pushes to `main` on 14 December 2026 |
| macOS | 31 min (shards 6 and 7) | nightly Tests run 49012792493 on 4e38fcd49 (12 December) |
| Windows | 33 to 36 min, always shard 7 | the same five runs, in that order: 32.9, 36.2, 35.5, 35.4 and 36.0 |

Windows shard 7 was over the target in four of the five runs: 28.1 minutes of tests (Playwright's own
count in run 49420758817) after about 7 minutes of setup (`playwright install --with-deps` installs
Media Foundation, about 200 s, and restoring the Bun cache takes about 2 minutes), with uploads after.
So the count went from 8 to 10. From the time of each file in those Windows logs (the
`--list` split above, with the files that are skipped on Windows counted as nothing), the
slowest Windows shard runs about 22 minutes of tests with 10 shards (shard 8), about 30 minutes
with setup; the same sum gives 27.9 minutes for shard 7 with 8 shards, against the 28.1 measured.
A shard adds its setup to the run's minutes: about 1 minute on Linux, 2 on macOS and 7 on Windows.

History: with 4 shards (Tests run 46730050153 on 2a915374, 1 Dec) every shard reached 45 minutes,
and with 8 (run 46784581908 on be6ed021, 2 Dec) the slowest shards still took 42 to 45 minutes,
because each test that fails waits out its timeout and runs once more (`retries: 1` in CI): a
failing test can add up to four minutes. With failures, fix the tests before adding shards. When a
shard goes over 35 minutes with few failures, raise the shard count in `test.yml` (the `shard` list,
the job name and the `/10` in both run steps, which `tests-workflow.test.ts` keeps equal) and update
these tables.

## Bun version

CI pins Bun 1.4.4 (`bun-version` in `.github/workflows/*.yml`, `BUN_VERSION` in `security.yml`). The app bundles
the same release (`BUN_VERSION` in `scripts/build/common.ts`, with its licence text in
`scripts/licenses/texts/bun-LICENSE.md`), and the cloud images start from `oven/bun:1.4.4-slim` by digest
(`infra/Dockerfile.api`, `infra/Dockerfile.runner`, `infra/load/fake-llm/Dockerfile`). Change them together:
`scripts/__tests__/bun-version-pins.test.ts` fails when one of them names another release.
Dependabot sees the cloud images only, so it offers no other release of Bun for them (`.github/dependabot.yml`):
somebody moves all of them by hand, after the tests have run on the new release.

### Before the pin goes to 1.5

On 30 December 2026 four of the cloud images ran on 1.5.0 for a few hours, and went back because no test had run on it. On
1 January 2027 all 4,571 test files that need no database ran on 1.5.0, on Linux: every
program of `agents:dev` starts, the Console is built, and what was red there and green with 1.4 stands here. Of the files of the Runtime that need
a database, 180 of some 1,100 ran, and none of the cloud service. What was found, and what is left to do for whoever raises the pin:

| What | With 1.5 | State |
| --- | --- | --- |
| A packed answer (gzip, deflate, Brotli, Zstandard) that ends too early, though its length or its last part says that it was all | `fetch` gives the half that came, without an error. Up to 1.4 it fails. A connection that only reads a list, a page or an export would take half of it for the whole | **Open.** `packages/agent-runtime/src/http/__tests__/cut-short.test.ts` fails with 1.5 until the Runtime looks at the end of the packing itself: `fetch` with `decompress: false`, and a `DecompressionStream`, which fails for such an end in both versions. Every other caller of `fetch` needs the same look, `safeFetch` of platform-api first |
| `expect(…).rejects` and `expect(…).resolves` without `await` | The test goes on before the answer is there. Up to 1.4 it stood still at that line | Done: every one has its `await`, and `scripts/__tests__/waited-for-refusals.test.ts` keeps it so |
| A line to MySQL or SingleStore that is given up | It says only a moment later that it is over, so a search that nobody waited for any more was ended twice at the customer's database. Up to 1.4 that was a matter of luck | Done: it is ended once, and `packages/agent-runtime/src/connectors/company-index/__tests__/pool.test.ts` keeps it so |
| The newer tables of languages (ICU 79, Unicode 18) | A time in Bulgarian has the sign for "o'clock" behind it (`14:30 ч.`) | Done: whoever reads such a table of a customer takes both (`packages/agent-spec/src/make-tests/past/read-cell.ts`) |

Until 3 December 2026 the pin was 1.3.10. On Windows it crashed partway through the unit run (a segmentation fault
in its garbage collector, DSK-06), its `bun install` hung at "Resolving dependencies" until the job's limit, and the
unit tests below were skipped there, each while `Bun.version` was older than the first release that passes it. On
1.4.4 they all run, and the skips are gone.

The app runs this code in Electron's Node, which has none of these bugs. The headless server (`packages/server`,
`bun run src/index.ts`) runs on Bun, so on a Bun older than 1.4.0 its file watchers (file hooks, mode and skill
folders) can miss changes in the same way.

| File | Tests skipped on 1.3.10 | Run from | Bun bug |
| --- | --- | --- | --- |
| `apps/electron/src/main/chrome-extension/__tests__/chrome-extension.test.ts` | the 13 that connect a fake extension (all but "says how to connect…" and "normalizes addresses…") | 1.4.4 | What a `node:http` server writes to an upgraded socket never reaches the client, so `ws` cannot answer the WebSocket handshake. The origin-check test is skipped with them: without a connection it would pass without checking anything. |
| `packages/server-core/src/office/__tests__/office.test.ts` | the 11 office bridge tests that call it over HTTPS ("reports a port that is taken" still runs) | 1.3.11 | The HTTPS client refuses the bridge's certificate for 127.0.0.1 and localhost although it names both (`ERR_TLS_CERT_ALTNAME_INVALID`; curl, Node and Bun 1.3.11 accept it). |
| `packages/shared/src/file-events/__tests__/file-hook-dispatcher.test.ts` | "runs File Create / Save / Delete hooks…" | 1.4.0 | A recursive `fs.watch` misses changes in a subfolder just after it starts. |
| same file | "starts an agent session for agent actions…", "skips ignored files" | 1.3.14 | `fs.watch` drops events that arrive close together. |
| `packages/shared/src/file-events/__tests__/project-file-watcher.test.ts` | "reports create, save and delete", "skips node_modules and ignored paths" | 1.3.14 | `fs.watch` drops events that arrive close together, and in about one run in five the first file written in a subfolder just after the watch starts. |
| `packages/server-core/src/handlers/rpc/mode-file-watcher.test.ts` | "notifies on agent files, .roomodes, rules folders and custom_modes.yaml…" | 1.3.14 | `fs.watch` drops events that arrive close together. |
| `packages/server-core/src/handlers/rpc/skill-file-watcher.test.ts` | "waits for a skills folder that does not exist yet in its parent" | 1.4.0 | `fs.watch` drops events that arrive close together. |
| `packages/server-core/src/debug/__tests__/node-adapter.test.ts` | "turns a Windows script URL into a Windows path" off Windows, and on Windows the POSIX URL of "turns script URLs into paths" | 1.4.0 | `fileURLToPath(url, { windows })` ignores the `windows` option, so it reads a URL as the OS it runs on does. |
| `apps/electron/src/main/__tests__/browser-pane-manager.test.ts` | "a script that does not compile names its syntax error: nothing ran" | 1.4.0 | `new vm.Script(code)` compiles only when the script runs, so it never throws a `SyntaxError` and the agent's `evaluate` cannot tell a script that does not compile from one that threw. |
| `apps/electron/src/main/browser-cookie-import/__tests__/cookie-import.test.ts` | the 11 that open a cookie database | 1.4.0 | No `node:sqlite` (`process.getBuiltinModule('node:sqlite')` is `undefined`). The tests that check it is loaded only when a database is opened still run. |
| `apps/cloud-runner/src/__tests__/disk-watch.test.ts` | "reads a real folder with the default statfs", on macOS x64 only | 1.4.0 | On macOS x64 `statfs` reads the legacy structure, so its fields come out shifted (block size 0, block counts that make no sense); Bun commit 753f1c4 calls `statfs64` there. The runner itself runs on Linux. |

Seven differences were fixed in the tests instead, so they run on every Bun:

- `office.test.ts` "makes a CA and a localhost certificate that verify": `X509Certificate.checkIssued` answers
  `true`/`false` in Node and Bun 1.4.0 or later, but the issuer or `undefined` before; the test checks it both ways
  with `toBeTruthy()`/`toBeFalsy()`.
- `packages/shared/src/sandbox/__tests__/session-sandbox.test.ts` "chains allowed tunnels through an upstream
  proxy": its `CONNECT` requests now carry `Host`, as HTTP/1.1 clients send it; Bun before 1.4.0 answers 400
  without one.
- The browser tests of the artifacts (13 files that draw pages in Chromium with Playwright, such as
  `packages/server-core/src/artifacts/__tests__/app-starters.test.ts`): Bun before 1.3.14 sometimes drops a child
  process's exit on Linux when another child exits at the same time. Once an earlier file had closed its browser,
  the next file's `browser.close()` could wait for good (its `afterAll` timed out), and later launches and tests in
  the same `bun test` process hung or failed (`spawn` "Failed to connect", ENOENT). They now share one browser per
  process: `launchTestBrowser()` launches it for the first file that asks, `releaseTestBrowser()` closes only the
  contexts a file opened (`packages/shared/src/artifacts/__tests__/test-browser.ts`), and Playwright kills it when
  the process exits.
- `apps/electron/src/main/handlers/__tests__/session-watcher.test.ts` "cleans up previous watcher when same client
  watches a different session" and `packages/server-core/src/handlers/rpc/mode-file-watcher.test.ts` "stops after
  stopWatchingModeFiles": on Bun before 1.3.13, an `fs.watch` closed in the same task that opened it can make every
  later `Bun.build` in the process wait for good, so the build tests of later files
  (`scripts/__tests__/build-nexgile-site.test.ts`, `build-edition.test.ts`,
  `packages/platform-client/test/browser-safe.test.ts`) timed out after 5 s whenever `--randomize` put them after
  one of these. Both tests now let a timer run between starting a watcher and closing it.
- The web dev-runner suite (`apps/web/e2e/dev-runner`) in Cloud CI's `web-e2e` job, about one run in two since
  2026-12-01: in whichever browser ran last, `files.e2e.ts`, `frames.e2e.ts`, `host-methods.e2e.ts` and
  `security.e2e.ts` timed out on runner calls (`sessions:getFiles`, `artifacts:list`, `sessions:sendMessage`,
  30 s). On Bun 1.3.10 a recursive `fs.watch` closed soon after it opened (even a task later), while folders are
  made or removed under it, stops every file system call of the process for good; the Session files card watches
  and unwatches the chat's folder each time it opens and closes, several times a second in those tests, while the
  chat writes its files. A chat folder now has one watcher, shared by every client and closed only after
  `SESSION_FOLDER_WATCH_IDLE_MS` (10 s) without one (`packages/server-core/src/handlers/rpc/sessions.ts`).
  `session-file-watch.test.ts` "the card opened and closed 600 times…" stalled the old code in 5 of 6 runs.
- `packages/shared/src/file-events/__tests__/project-file-watcher.test.ts` "treats an atomic rename-over save as a
  save, and debounces bursts": on Bun before 1.4.0 a recursive `fs.watch` now and then reports nothing at all from
  a subfolder (about one run in twenty), so the test failed with no event. A watcher that reports nothing is
  replaced by a new one, at most twice. The test debounces with the app's own 300 ms: with 50 ms a busy macOS
  runner once reported the burst as two saves (DSK-12).
- `apps/test-client/src/client.test.ts` "connects over wss": once a TLS connection has read
  `NODE_TLS_REJECT_UNAUTHORIZED=0`, Bun 1.3.10 accepts any certificate for the rest of the process, even after the
  variable is deleted (1.4.4 refuses again), so a later file's "an unknown CA is refused"
  (`apps/platform-api/src/__tests__/server.test.ts`) failed. The client now connects from a child process of its own.
- `apps/cloud-runner/src/__tests__/check-imports.test.ts` "every import the runner loads is a production
  dependency": on Bun 1.3.10, once a worker that imported Tailwind has ended (the app compiler's, ART-71), parsing
  some 900 files with `Bun.Transpiler.scanImports` on the main thread makes the next `new Worker` crash the process
  (a segfault) or fail with "Cannot find package 'tailwindcss'"; with `--randomize --seed=20261128` the app tests
  after it failed by the dozen. The check of the whole runner now runs in a process of its own.

Two differences are worked around for the whole run, by `scripts/test-preload.ts` before any test file runs:

- Bun 1.3.10 closes an ended child's extra pipe numbers (fd 3 and up, as Playwright's Chromium has) a second time
  when it collects the child, and by then a number may belong to another file's pipe or socket. RUN-06 found it in
  the runner's browser host (`keepBunChildPipes`, `packages/browser-host/src/bun-child-pipes.ts`, which keeps such
  children for the life of the process). In the full run,
  `packages/browser-host/src/__tests__/manager.integration.test.ts` (which launches and closes its own Chromium) saw
  its Chromium stop answering partway through the file in 3 of 8 runs before RUN-06 M3, and later files of the same
  process failed (a `git show` of `action-pins.test.ts`, a runner's exit code in `credentials-boot.test.ts`); it
  never failed alone. The preload calls `keepBunChildPipes()`.
- The Tailwind worker bug above struck without a scan too, once two RUN-15 files
  (`packages/browser-host/src/__tests__/export-host.test.ts`, `render-check.integration.test.ts`) started and ended
  an app compiler early in the run: in the first full run after they landed, every later app build (the app
  tests of `packages/server-core`, the app render check of `apps/electron`, 9 files) failed with "Module not
  found" and a name of NUL bytes or spaces. The preload calls `keepAppBuildWorkers()`
  (`packages/server-core/src/artifacts/app-build-keep.ts`): the compiler keeps each worker it starts for the life
  of the process, and `builtKitReader()` is one reader for the run, so the run starts one worker and ends none.

The fixes in the tests and the two workarounds stay on 1.4.4: they cost nothing, and they keep the tests right on
the older Bun of a machine that has not moved yet.

## Windows (DSK-06)

The `unit` job and the e2e shards run on `windows-latest` (see [Tests](#tests-testyml)); until
DSK-06 is done the Windows unit job has `continue-on-error`. To run the suites on a Windows machine,
see [CONTRIBUTING.md](../CONTRIBUTING.md#running-the-tests-on-windows).

**Stand-ins that run on every OS.** Tests no longer depend on a Linux helper to play the browser or
the GitHub CLI:

- **The browser** (`apps/electron/e2e/support/fake-browser.ts`): with `NEXGILE_E2E=1` and
  `NEXGILE_E2E_BROWSER` the absolute path of an existing `.ts` or `.js` file, an unpackaged app opens
  a URL with `bun <script> <url>` instead of the browser (`openUrl` in
  `packages/shared/src/utils/open-url.ts`, and the main process's `__shell:openExternal` bridge the
  preload's sign-ins use). The script is started without a shell and gets the URL as one argument,
  so `&`, `|` and `"` in it are only characters; a packaged app (`app.isPackaged`) never does this
  (`open-url.test.ts`). `oauth.e2e.ts`, the Nexgile account test of `enterprise.e2e.ts` and MCP-06
  in `mcp-servers.e2e.ts` use it on every OS, in place of a fake `xdg-open` that ran only on Linux.
- **`gh`** (`project-create-threads.e2e.ts`): a shell script on Linux and macOS; on Windows a Bun
  script compiled into `gh.exe` (`bun build --compile`). The app runs `gh` without a shell, and
  without a shell Windows finds only `gh.exe` or `gh.com`, never a `gh.cmd` wrapper. The test sets
  PATH under the name the environment has it (`Path` on Windows), so it replaces it.

**Tests that run only on Windows** (skipped elsewhere): `computer-use-cursor.e2e.ts` (the native
Windows input driver; needs an interactive desktop), `credentials-crash.e2e.ts` (a key saved just
before the app is ended), `title-row-tooltips.e2e.ts` (the caption buttons over the title row), and
the unit tests listed in DSK-06 (#456) under "Tests that run only on Windows".

**Tests skipped on Windows, and why.** A skip is kept only where Windows lacks the feature:

| Test | Reason |
|---|---|
| `sandbox.e2e.ts` | Needs bubblewrap; Windows' sandbox is WSL 2 with bubblewrap inside it, which the hosted runner does not have: run by hand on Windows 11 with WSL 2 |
| `credentials-keychain.e2e.ts` | Needs a keychain the test can switch off (the Linux test keyring) |
| `updates.e2e.ts`, `release-pipeline.e2e.ts` | The install step is exercised through the Linux AppImage updater (DSK-05) |
| `office-addins.e2e.ts` | Windows' certificate Security Warning needs a person to choose Yes: run by hand with `NEXGILE_E2E_OFFICE_TRUST=1` |
| `sensitive-files.test.ts` "follows a symbolic link", `script-executor.test.ts` "blocks symlinks", the linked folder of `sentry-sourcemaps.test.ts` | Making a symbolic link needs a privilege Windows does not grant by default |
| `smoke.test.ts` "shuts down cleanly on SIGTERM", platform-api `server.test.ts` (SIGTERM, SIGINT and the worker's exit code), `scripts/cloud-dev` `services.test.ts` "stops the whole process group on SIGTERM", the cloud runner's dev-mode SIGTERM tests in `runner-boot.test.ts` | Windows has no signals between processes (`kill('SIGTERM')` is TerminateProcess) and no process groups |
| `project-folder-check.test.ts` "a folder that cannot be listed", `docker-args.test.ts` (modes), the 0600 and 0700 checks of the cloud runner (`events-outbox`, `fake-platform`, `volume`, `terminal`, `tool-env`), the read-only credential folder of `secrets.test.ts`, the 0600 `.eml` file of platform-api `providers.test.ts` and the 0600 export zip of its `export.test.ts`, the cloud runner's 0600 policy file (`org-ai-settings.test.ts`), the pentest seed's users-file warning (`seed-staging.test.ts`) | POSIX permission bits, which Windows does not have |
| The cloud runner's platform-mode starts (`providers-run`, `telemetry-run`, `runner-channels`, `credentials-boot`, `runner-boot` in `apps/cloud-runner`) | Platform mode refuses to start where it cannot make itself non-dumpable (`prctl`): it runs only in the Linux runner image |
| The cloud runner's Chromium tests (`artifacts`, `artifact-hosts`, `browser-host.integration`, `dev-server-ports.integration`) and `packages/browser-host`'s (its probes in `sealed-helpers.ts` and five integration files) | The runner's Chromium is the Linux image's; off Linux the probe reports it unavailable without waiting for a launch (under Bun on Windows a launch waits out playwright-core's 3-minute timeout) |
| `cloud-path-guard.test.ts` "the deny list" and two `cloudFileToolRefusal` tests | The guard runs only in the cloud runner's Linux image, and its deny list is Linux paths (`/proc`, `/data/...`), which Windows resolves to `D:\data` and the like |
| `host-parts.test.ts`'s link to `/proc/self/environ` | `/proc` exists only on Linux |
| Two `spec-agent-jobs.test.ts` tests that pass a working folder | `specs:runAgentJob` runs only on the cloud runner (Linux) and takes a POSIX folder; a Windows temporary folder is refused as not absolute |
| `apps/test-client` `client.test.ts` "connects over wss:// with TLS" | The openssl on the runner's PATH cannot write its certificate to `/dev/stdout`, so the test returned at its first line on every Windows run; once that failing openssl took 8.6 s and the test timed out |
| `@img/sharp-win32-*` in the licence check of the cloud entries (`scripts/licenses/collect.test.ts`) | The images are Linux. sharp's Windows build carries libvips inside it (Apache-2.0 AND LGPL-3.0-or-later); no image installs it, and the Linux build loads libvips from `@img/sharp-libvips-*`, which the policy covers. `bun run licenses:check` on a Windows checkout still reports it |
| The gzip budgets of `browser-safe.test.ts` (the minified budgets still hold) | Bun's gzip on Windows packs the same bundle about 5% less (350,117 bytes: 83,132 gzip on Linux, 87,125 on Windows); the budgets were measured on Linux |
| `install-tool.test.ts` | Tests `install-tool.sh`, a POSIX shell script that runs only on Linux and macOS |
| The cloud runner's Git credential socket (`credential-socket.test.ts`, the `Checkouts` tests of `checkouts.test.ts`) | A Unix socket that the runner's helper scripts reach by its path; the runner runs only in its Linux image |
| `port-router.test.ts` (the router and `connectThroughInbound` against fake bridges, and "with the real bridge script"); the bridge's own tests (`bridge-inbound.test.ts` "the inbound socket" and its 0700 folders, `bridge-runtime.test.ts`); `session-sandbox.test.ts` "the process cap in front of bubblewrap" | The bridge runs only inside bubblewrap's sandbox, with a POSIX shell for its command, and its runtime and process cap are the cloud runner's (Linux): Unix sockets, POSIX modes and `/var/tmp`. The router connects only to a path `lstat()` reports as a socket (RUN-22), which a Unix socket on Windows is not |
| The Chromium tests that use `test-browser.ts` (in `packages/shared`, `packages/server-core`, `packages/ui` and the desktop app), `packages/ui`'s `browser-sandbox.ts` (its Markdown, SVG, icon and preview checks), `mount.browser.test.ts`, the web app's `crash-fallback.browser.test.ts`, browser-host's `browser-features.integration.test.ts` and the journeys' `run-journeys-sandbox.test.ts` | Under Bun on Windows Playwright's Chromium launch never connects and waits out its 3-minute timeout; the launch now fails at once and those tests return early, as where no Chromium is installed. The app draws its pages in Electron's Chromium |

The tests that were POSIX only in their own code now run on Windows too (DSK-06, #456): the hook and skill
command tests give cmd.exe its own commands or run a Bun script from a file (`runner.test.ts`, `confirm.test.ts`,
`spec-task-hooks.test.ts`, `skill-shell.test.ts`), the stand-in `gh` and `git` of `github-cli-check.test.ts`
and `upstream-merge-check.test.ts` are Bun scripts compiled into an `.exe` there
(`packages/shared/src/__tests__/fake-command.ts`), `hook-env-bash.test.ts` runs in Git Bash as Pi does, and
fake-github's "without openssl" puts the folders of Git and Bun on PATH. Two more rows of the table above:

| Test | Reason |
|---|---|
| `profile-shell.test.ts`'s four POSIX shims (a Command Prompt and a WSL profile, their timeout, and `/bin/sh` as a profile) | They run the Windows code paths off Windows with `#!/bin/sh` stand-ins for cmd.exe and wsl.exe. On Windows the real cmd.exe and PowerShell run in "native Windows shell profiles"; the real wsl.exe needs a Linux distribution, which the hosted runner does not have; and Windows has no `/bin/sh`: Git's `sh.exe` runs Git's bash, the shell Pi runs anyway, so a test there cannot tell a POSIX profile's shell from Pi's own |
| `host-parts.test.ts` "an ended child's extra pipes never close a later socket" | `keepBunChildPipes` is for the browser host's Chromium, which runs only in the cloud runner's Linux image (see the Chromium row above) |

**Run in a process of its own:** `services.test.ts` "a health probe reads the status line" starts a
`bun` for its sockets. In the whole run Bun 1.3.10 crashed there on macOS (a socket poll used after it
was freed, `us_internal_dispatch_ready_poll`) and, before its non-HTTP listener stopped ending at once,
on Windows; alone it never has. `packages/spec-editor`'s `imports.test.ts` builds the package for the
browser with `Bun.build` in a Bun of its own (`browser-bundle.ts`): on Windows, Bun 1.3.10's bundler
panicked there inside `bun test` ("Expected pretty file path to have only forward slashes", on a
spec-model file reached through the workspace link `node_modules\@nexgile\spec-model`), which ended
the whole unit run after 11 minutes (runs 46563891032 and 46570710604). The build now names workspace
packages by their real path.

**Awaited, not `expect().rejects`.** Under Bun 1.3.10 on Windows, `expect(promise).rejects` on a promise
that waits for a socket's reply did not see the reply: `apps/test-client`'s `client.test.ts` got the server's error
only after the request's own timeout, and the Node inspector's answer to evaluating `missingName` in
`debug-session.integration.test.ts` never came before the adapter's 15 s timeout, while plain `await`s just
before it in the same tests worked. A 20 ms timer kept running did not help. Both tests now await the rejection
(`.then(() => null, e => e)`) and check its message; written that way the CLI test passed on Windows (branch
run 46687238133). The CLI is not shipped, and the desktop app runs the debug adapter in Electron's Node.js.

**Line endings.** `.gitattributes` checks text out with LF on every OS (`*.cmd` and `*.bat` with
CRLF), so the tests that read the repository's docs, Dockerfiles, workflows and scripts see the same
bytes on Windows as on Linux. Paths that tests compare as text are joined with the OS's separator,
or written with `/` where the code reports them that way.

**Measured on Windows** (Tests runs on every push): the `windows-latest` unit job ended in a Bun
1.3.10 crash after 8 minutes on 0982af3d (run 46462074996) and reached the job's 30-minute limit on
bcdda9b7 (run 46474363259). Until a852b1c1 (`tar --force-local` on Windows) the Windows e2e build
stopped at its `tar` step, so no e2e shard ran on any OS. A diagnostic branch run on 30 Nov (run
46517386342) did not crash: in its 30 minutes it ran 3,513 tests, of which 170 failed in 31 files
(line endings, path separators, file modes, signals and the Linux-only cloud runner); DSK-06 M2 fixes
those, and the job still needs more than 30 minutes to reach the rest. On 1 Dec a branch run (46625491729) ended
after 4 minutes in another Bun 1.3.10 crash ("panic: integer overflow") as `object-storage-buckets.test.ts`
started, a file the run before passed. Git is slow on Windows, so the fake GitHub's `server.test.ts`, `install-page.test.ts` and the
`github-fixtures` seed's tests, which build fixture repositories with it, wait 30 s, not 5. The closing comment of #456 links the three
green runs of each job, the `windows-11-arm` unit run and the by-hand logs.

The first Windows unit job to reach the end (branch run 46687238133, with the 60-minute limit) ran 25,701 tests
in 1,843 files in 52 minutes, and 16 tests in 7 files failed. Eight of its files had each waited 3 minutes for a
Chromium launch that never connects; they now give up at once, as the table above says. With that, branch run 46704692848 ran the
whole Windows unit suite (25,786 tests in 1,852 files) in 18 minutes with no failure. On the e2e side,
`artifacts-app-edges.e2e.ts` failed on Windows and macOS: an app opened after a hung app stayed blank there,
because Chromium (on those two OSes only) keeps a closed frame's process for 10 s and gave it to the next app
frame, the hung one too (#555). The app now starts with `SubframeProcessShutdownDelay:delay_seconds/0`
(`apps/electron/src/main/chromium-features.ts`), so the process ends with its last frame as on Linux; branch run
46721188796 passed the file on all three OSes, the app after the looping one running in 310 ms on Windows,
1.3 s on macOS and 320 ms on Linux.

## macOS (DSK-12)

The `unit` job (every pull request and push) and the e2e shards (nightly on `main` and by hand, see
[Tests](#tests-testyml)) run on `macos-latest` (Apple silicon); since 3 Dec 2026 a macOS unit failure fails
the run as a Linux one does. **Push or nightly** (DSK-12 step 8): macOS end-to-end runs nightly, because required
checks are not available on the current plan (see [Required checks](#required-checks)) and a run of the macOS
shards costs about $22 against about $7 for everything else in a Tests run; a macOS regression in end-to-end
shows up in Main health the morning after the push, and a pull request that touches macOS code can run it by
hand. To run the suites on a Mac, see
[CONTRIBUTING.md](../CONTRIBUTING.md#running-the-tests-on-a-mac).

**Measured on macOS.** On 3df073b6 (CI branch run 46563891032, image `macos26` 20261123.0526.1) the unit job ran
the whole suite, 24,871 tests in 1,793 files, in 22 minutes (`bun test` 1,328 s): 24,246 passed, 586 were
skipped and 39 failed, with 6 errors between tests. DSK-12 fixes all of them; every failure had one of these causes:

| Cause | Tests | Fix |
|---|---|---|
| `/var` and `/tmp` are links into `/private`, and a path that did not exist yet kept the link while its folder was resolved | the permission checks (`always-ask`, `claude-code-permission-modes`, `plan-asks`, `folder-trust-scope`, `thread-approvals`, `dev-server-mode-rules`, `export-artifact-permissions`): a new file in a working folder under `/var/folders` asked "Writes outside the connected folders" | App: `normalizeFolderPath` resolves the nearest folder that exists |
| The same, elsewhere in the app | `extension-host.test.ts` (an extension in a linked folder got no API of its own, so no providers and no prompts), `host-parts.test.ts` (a link into the runner's config folder was given to a page), `run-journeys.test.ts` (Playwright reports real paths: the grid lost its rows), `licenses-collect.test.ts` | App: compare real paths with real folders |
| A test compared a temp path with the real path the code reports | `sentry-sourcemaps`, `ui-preview-save`, `debug-session`, `mcp11-skill-servers`, `github-host-hooks`, cloud runner `overrides` | Tests: `realpathSync` of the temp folder |
| macOS routes only 127.0.0.1 on loopback | the egress proxy tests of `session-sandbox.test.ts` (127.0.0.2) | Tests: 127.0.0.1 on macOS |
| macOS's own conventions | `components.test.ts` Select (the arrow keys open the list instead of picking), `terminal.test.ts` (dev servers run `/bin/bash` on macOS) | Tests: pick from the list; expect `/bin/bash` |
| Timing | `components.test.ts` Accordion (the other part closed after 30 ms); `code-tokens.test.ts` (one or two of 100 chunks took 145 ms, the others about 6 ms) | Tests: wait for the state; the median chunk under 20 ms and at most 5 of 100 at 50 ms or more, after a garbage collection |
| macOS's TMPDIR is a folder of `/var/folders`, not `/tmp` | `pre-tool-use-checks.isolated.ts` (a script's `/tmp/…` path asked "Writes outside the connected folders" in Execute) | App: `/tmp` counts as a temp folder off Windows, as `thread-own-cleanup.ts` already counted it |
| Linux-only | cloud runner `namespace-smoke` (platform mode needs `prctl`), `breakout-compose` (no `docker` on the runner: `Bun.spawnSync` threw) | Tests: Linux only; look for `docker` first |
| The host | the prompt budgets of `system.test.ts` (macOS's ## Environment has a line for the BSD tools) | Tests: measured with Linux's ## Environment on every OS |
| The runner's PATH | `workspace-secrets.test.ts` (the Android SDK's `platform-tools` folder matched the word `platform-`) | Tests: look for each value |

**End to end.** The e2e app starts with Chromium's mock keychain (`--use-mock-keychain`, as Electron's own
tests do, electron/electron#53790): an e2e profile's home is a temp folder with no login keychain, so the
unsigned development build asked the Keychain in a dialog nobody can answer on a runner, and
`electron.launch` waited out its timeout. The first test of `credentials-keychain.e2e.ts` therefore checks the
app's `safeStorage` path against the mock keychain on CI; `NEXGILE_E2E_REAL_KEYCHAIN=1` keeps the login
Keychain for a run by hand. `sandbox.e2e.ts` runs with the macOS sandbox (`sandbox-exec`) as with bubblewrap;
there the allowed host is `localhost` and the refused one 127.0.0.1 (the egress proxy decides by the name in
the request). Seatbelt matches resolved paths, so the profile names each path and, when it differs, its real
path (`seatbeltPaths` in `packages/shared/src/sandbox/backends.ts`). Under the Claude Agent SDK backend a
command on macOS reaches a local port directly (the test expects `DIRECT-OK` there): the SDK's Seatbelt
profile allows localhost while local binding is on (`allowLocalBinding` in `claude-sdk.ts`, so a dev server a
command starts can listen and be reached), and macOS has no network namespace to keep that loopback apart.
Every other host still goes through the egress proxy and the network setting. On Linux the SDK's bubblewrap
has a loopback of its own, and the Pi backend's own Seatbelt profile allows only the egress port. On macOS the app takes its login
shell's environment (`shell-env.ts`), asked with the profile's home, and that shell's PATH has no Bun: the
development build then ran the Pi server with Electron (`__require is not a function`) and onboarding's
connection test timed out at "Validating..." (run 46594213083). The app now keeps the entries of the PATH it
was started with that the shell's lacks, after the shell's (`shell-path.ts`); a packaged app runs its own Bun.

**Skipped on macOS, and why.** Besides the Windows-only tests and the tools a hosted runner lacks (the same
on Linux):

| Tests | Reason |
|---|---|
| The cloud runner's platform-mode starts (`credentials-boot`, `providers-run`, `runner-boot`, `runner-channels`, `telemetry-run`, `namespace-smoke`), `harden-process`, `tool-env`, `telemetry-overhead` | The runner is the Linux image: platform mode needs `prctl` |
| The Chromium tests of the cloud runner and of `packages/browser-host` | The runner's Chromium is the Linux image's |
| `session-sandbox.test.ts` (bubblewrap), `bridge-inbound`, `bridge-runtime`, `cloud-spawns`, `extra-paths`, the cloud runner's sandbox tests (`sandbox-launcher`, `sandbox-start`, `terminal.integration`, `editor-services.integration`, `durable-threads`, `trust-threads`, `github-fake`, `sandbox-github`) | bubblewrap and Linux namespaces; macOS's own sandbox is checked end to end by `sandbox.e2e.ts` |
| `docker-egress`, `docker-profile`, `breakout-compose`'s compose checks, fake-github's `gh-cli` | Docker is not on the macOS runner |
| `installers`, `install-app`, `linux-packages-workflow`, `server-lock` | Linux packages and Linux-only locks |
| `credentials-keychain.e2e.ts` second test | Needs a keychain the test can switch off (the Linux test keyring) |
| `updates.e2e.ts`, `release-pipeline.e2e.ts` | The install step is the Linux AppImage updater (DSK-05) |
| `background.e2e.ts` "closing the window quits the app" | By design: macOS apps stay open without windows |
| `mcp-config.e2e.ts` argv links | By design: macOS delivers links through `open-url`, which the same file tests |
| The desktop part of `computer-use.e2e.ts` | Needs Accessibility and Screen Recording granted: by hand with `NEXGILE_E2E_COMPUTER_USE=1` |

**The Intel Mac** (`unit-os=macos-15-intel`, DSK-12 step 7, #560) is about a third slower than the runners of
every push. `hostile` and `doc-contents` double their time limit on macOS x64; `checks-timing`
(SPC-08's limit for the Linux runner) doubles it on every macOS runner, since the Apple silicon runner's p50 has
been anywhere from 62 to 129 ms from one run to the next, and measures a round over the limit again, at most three
rounds. The Apple silicon runner shares its machine too, so on every macOS runner `raw-html-policy` and SPC-06's
512 KB compare double their limit (2.04 ms and 306 ms measured), the cloud secret protector's 1 MB store gets
three times its 10 ms (1 to 14.7 ms from one run to the next), and `auto-resolve.test.ts` waits 30 s as on Windows
(a test that takes 1 to 2 s once passed 5 s). The tests with heavy work (the Pi bundle build, reading the Claude CLI binary, the main
process's imports, the codebase index's watcher) name a timeout past Bun's 5 s. The TLS tests with a private
authority (`client-tls.test.ts`, `call-runner.test.ts`) make their certificates from a configuration file of
their own: with the system's configuration and `-addext`, the Intel image's `openssl` (OpenSSL 1.1.1 in
`/usr/local/bin`) wrote `basicConstraints` into the authority twice (its configuration's `v3_ca` one and the one
asked for; OpenSSL 3 replaces it), and Bun refuses a certificate with an extension twice.

The closing comment of #417 links the three green runs of each macOS job, the `macos-15-intel` unit run and
the by-hand logs.

## CI guards

These checks keep CI covering the repository as it grows. They run in plain
`bun test`, and the first two in the `lint` job too.

- **Every package is type-checked and linted**
  (`scripts/ci/ci-coverage.ts`, `scripts/__tests__/ci-coverage.test.ts`). It
  follows the root `typecheck:all` and `lint` scripts (`cd`, `&&`, `bun run`
  in the root or a package, `tsc`, `eslint`) and fails when a package in
  `apps/*` or `packages/*` is not type-checked, when a package with a `lint`
  script is not linted, or when a `bun run` names a missing script. A package
  with no TypeScript goes on the `NO_TYPESCRIPT` list in that file, with the
  reason. **Adding a package:** give it a `typecheck` script (and a `lint`
  script) and add it to `typecheck:platform` / `lint:platform` in the root
  `package.json`; `bun scripts/ci/ci-coverage.ts` says what is missing.
- **The large packages are type-checked with TypeScript 7**: `apps/web` and `apps/platform-api` have so many types that
  TypeScript 5 needed 14 minutes for the first and ended without memory in the second, also with 14 GB
  (29 December 2026). TypeScript 7 is the same check as a native program: 85 and 45 seconds, with 8 GB. It is installed
  beside the other one as `typescript-7` and called by its file, because ESLint and the tools that read our code need
  the library of TypeScript 5. So `bun run typecheck` in the package is the command that counts, and `npx tsc` is
  not. To check a part only is no longer worth it. The four of the Runtime (`packages/agent-runtime`,
  `apps/agent-runtime`, `apps/agent-console`, `packages/agent-connectors`) are checked with it too: 17, 23, 7 and 2
  seconds in place of up to three minutes each.
  Since 30 December 2026 also `packages/shared`, `packages/server-core` and `packages/server` (with TypeScript 5 they
  had come to 4 to 5 GB, and Node takes 4 GB by itself on GitHub's machine, so Validate ended there), and what was slow:
  `apps/electron` with its end-to-end tests, `apps/test-client`, `apps/cloud-runner`, `apps/relay`, `packages/app-ui`,
  `packages/protocol`, `packages/platform-client`, `packages/spec-editor`, `packages/browser-host` and
  `packages/pi-agent-server`. `packages/ui` stays with TypeScript 5 and gets 8 GB: it uses almost 4,
  and TypeScript 7 would need more settings there (`types`, `rootDir`, imports of CSS). TypeScript 7 knows no
  `baseUrl`: write each of the `paths` from the folder of its `tsconfig.json`, with `./` or `../` in front.
- **What the agent Runtime may import**
  (`scripts/ci/agent-packages-scope.ts`,
  `scripts/__tests__/agent-packages-scope.test.ts`, ADR 0033). The Runtime
  runs alone at a customer and must never load the coding agent. The file has
  a row for each folder of the agent plan with the packages that it may
  import, and follows every import and every `package.json` to the end.
  `INNER_RULES` keeps something to a few folders (only the gateway imports a
  connector), and `SELF_CONTAINED` names code that may import nothing else.
  `bun scripts/ci/agent-packages-scope.ts` prints what is wrong.
- **Workflow rules** (`scripts/ci/workflow-rules.ts`,
  `scripts/__tests__/workflow-rules.test.ts`): top-level `permissions`, a
  `timeout-minutes` on every job, no `pull_request_target`, no self-hosted
  runner in a workflow triggered by `pull_request`, every action and reusable
  workflow pinned to a full commit SHA with the version in a comment
  (`uses: oven-sh/setup-bun@<sha> # v2.2.0`, GitHub's own `actions/*` and
  `github/*` too, OPS-05) and a `docker://` image to its digest, and no
  `workflow_run` job that checks out the triggering run's code. Only a local
  `./` action or workflow is exempt. `bun scripts/ci/workflow-rules.ts` prints
  the problems; the `workflows` job of [Security scans](#security-scans-securityyml)
  runs it too.
  [`.github/dependabot.yml`](../.github/dependabot.yml) updates the pins once a week.
- **Scripts that run on Windows** (`findWindowsShellProblems` in
  `ci-coverage.ts`): on Windows `bun run` uses Bun Shell, which has no `for`,
  `if` or `[` and no `$(…)`. The scripts reached from `test`, `typecheck:all`,
  `test:doc-tools`, `lint`, `electron:build` and `test:e2e` must not use them;
  put such logic in a Bun script (as `scripts/run-isolated-tests.ts`,
  `scripts/typecheck-pages-worker.ts` and `scripts/run-python.ts` do).

### Guard tests before a push

`bun run test:guards` runs the tests that read the whole repository (`scripts/run-guard-tests.ts` lists them, each with
what it keeps in step): the lists of tables, personal data, audit events, storage classes, kill switches, limits and
notifications, the OpenAPI and MCP snapshots, the wording rules for strings, the size of the English strings, and the
rules for scripts and workflows. A new table, route, string or switch turns one of them red although the tests of its
own module pass. They run in groups, one after the other, so that a machine of 16 GB has enough memory for them, and
take two to three minutes. Run them before every push to `main`.

## Security scans (`security.yml`)

OPS-05 (#481) step 2. Every job fails when its tool reports a finding **and
when the tool cannot be installed or run**: a missing report, a download that
does not match its checksum or a scanner error never reads as a clean result.
What a finding means and the deadline to fix it are in
[`docs/security/vulnerability-management.md`](security/vulnerability-management.md).

| Job | Tool | On a pull request | Nightly on `main` | Fails on |
|---|---|---|---|---|
| `sast` | Semgrep, registry rules `p/typescript` | only findings new since the base commit (`--baseline-commit`) | the whole tree | an `ERROR` (high or critical) finding |
| `custom-rules` | Semgrep, the rules in [`security/semgrep/`](../security/semgrep/) | the rule tests, then the whole tree | the same | any finding, or a rule test that fails |
| `dependencies` | `bun audit` and OSV-Scanner, then `scripts/security/audit-deployables.ts` | only findings the base commit does not have (the base is installed and scanned too) | every finding | a high or critical advisory with a fixed version in a production dependency of a program that others run (`DEFAULT_ENTRIES`), in a Go program of ours, or in the artifact kit |
| `secrets` | gitleaks with [`.gitleaks.toml`](../.gitleaks.toml) | the pull request's commits | the tree and the commits of the last 8 days | any finding not allowed there |
| `workflows` | `scripts/security/check-workflows.ts` (the rules of [CI guards](#ci-guards)) | the same | the same | any problem |
| `iac` | `trivy config infra/` with the checks built into the pinned Trivy | the same | the same | HIGH or CRITICAL not waived in `infra/tofu/.trivyignore.yaml` (each waiver names its files) |

The custom rules: no shell command built from a non-constant string in
`apps/platform-api` (`child-process-shell-string`); no SQL built by joining or
interpolating strings in `apps/platform-api` and `packages/db`
(`sql-built-from-strings`; an identifier that cannot be a bound parameter is
checked against a fixed pattern and marked `// nosemgrep: sql-built-from-strings`
with the reason on the line above, as in `packages/db/src/migrate.ts`); no
`dangerouslySetInnerHTML` in `apps/web` without `DOMPurify.sanitize(...)` in the
attribute (`html-without-sanitiser`); no token, secret, password or API key passed
to a logger in the cloud code (`secret-in-log-call`).

**Why the dependency audit compares with the base.** Bun 1.3.10's `bun audit`
has no flag that leaves out development dependencies, and OSV-Scanner reads the
whole `bun.lock`, so `audit-deployables.ts` keeps only what the deployables run
with (the walk of `scripts/licenses/collect.ts`, `productionDependencies()`).
On 2026-11-29 `bun audit` alone found 82 of them on `main` (one critical), so
a pull request fails only for findings it adds; the nightly issue lists the rest until they are
fixed or have an exception in `security/dependency-exceptions.json` (owner,
reason, Aryan's approval, expiry at most 90 days ahead).

**What stands in none of their lists.** The Go programs (the provider for Terraform and OpenTofu, the engine for containers in a workspace, the
example for gRPC) have a `go.mod` of their own, which `scan-dependencies.sh` gives to OSV-Scanner as well. Go's own database gives most of its
entries no severity, so for these programs an entry without one counts too. The libraries that travel as files inside the pages which the agent makes
are development dependencies in `bun.lock`; `audit-deployables.ts` reads their names and versions from the manifest of the artifact kit. A new Go
program belongs in `GO_MODULES` and in the script, and a test says so when it is missing.

**What neither of them sees.** A package that `bun.lock` names as a packed file in
the repository has no entry in their lists. There are two: our own code graph
engine, and the reader of old workbooks from SheetJS, whose maker publishes new
versions on his own site only. `packages/server-core/vendor/README.md` says how to
look for a newer one, once a month.

**Pinned tools.** The versions are in the `env:` block of `security.yml`.
gitleaks, OSV-Scanner and Trivy are downloaded from their GitHub releases by
`scripts/security/install-tool.sh`, which refuses the download unless its
SHA-256 equals the one recorded in `security.yml` **and** the one in the
release's checksum file, and unless the program then reports the pinned version.
Semgrep is installed by `scripts/security/install-semgrep.sh` into a virtual
environment, only from [`security/semgrep/requirements.txt`](../security/semgrep/requirements.txt),
where every package has its hashes. To move a tool to a new version:

- gitleaks, OSV-Scanner or Trivy: change `<TOOL>_VERSION` and set
  `<TOOL>_SHA256` to the asset's line in the release's checksum file
  (`gitleaks_<v>_checksums.txt`, `osv-scanner_SHA256SUMS`, `trivy_<v>_checksums.txt`;
  assets `gitleaks_<v>_linux_x64.tar.gz`, `osv-scanner_linux_amd64`, `trivy_<v>_Linux-64bit.tar.gz`).
- Semgrep: change `security/semgrep/requirements.in` and `SEMGREP_VERSION`,
  then `uv pip compile security/semgrep/requirements.in --universal --generate-hashes --python-version 3.12 --no-header -o security/semgrep/requirements.txt`.

**The nightly issue.** After the nightly run, and a manual run on `main`, the
`report` job (`scripts/security/scan-report.ts`, `issues: write`, nothing else)
opens one issue titled **"Security scan findings"** (label `security: scan`),
rewrites its list after each run, comments when an entry is new, and closes it
after a run with no findings. A job that failed without findings is listed as
`job failure`, so an outage shows. The issue and the job summaries show only
the job, the rule and the file; gitleaks runs with `--redact=100`, so no secret
is printed anywhere.

**Full-history secret scan.** Actions → Security → Run workflow on `main` with
`full_history` checked runs `gitleaks git --log-opts="--all"`. Every real
finding is rotated by the security incident runbook
([`docs/runbooks/security-incident.md`](runbooks/security-incident.md), "A
leaked secret"); a test value in an old commit gets a fingerprint line in
`.gitleaksignore` with its reason on the line above.

**Run them locally** (the same versions; `semgrep` from `install-semgrep.sh`):

```bash
semgrep scan --test --metrics=off --config security/semgrep security/semgrep/tests
semgrep scan --config security/semgrep --error --metrics=off --exclude security/semgrep/tests .
semgrep scan --config p/typescript --severity ERROR --metrics=off --exclude security/semgrep/tests .
bash scripts/security/scan-dependencies.sh . /tmp/deps && \
  bun scripts/security/audit-deployables.ts --bun-audit /tmp/deps/bun-audit.json --osv /tmp/deps/osv.json
gitleaks git --redact=100 --config .gitleaks.toml --log-opts="--all" .
bun scripts/security/check-workflows.ts
trivy config --skip-check-update --severity HIGH,CRITICAL --ignorefile infra/tofu/.trivyignore.yaml infra/
bun test ./scripts/security
```

**Code scanning.** `sast` uploads its SARIF to the Security tab only when the
repository variable `CODE_SCANNING` is `on`, because code scanning on a private
repository needs GitHub Code Security. With that licence, the owner may switch
`sast` to CodeQL instead (OPS-05 step 2).

## Main health (`main-health.yml`)

There are no required checks on `main` today (see
[Required checks](#required-checks)), so this workflow is the signal that a push
broke it.

- After a Validate or Tests run of a **push to `main`**, a **scheduled** Linux
  packages run (it tests `main` once a week) or the **nightly** Tests run (the only
  run with macOS end-to-end, DSK-12 step 8) ends in failure
  (`failure`, `timed_out`, `startup_failure`), it opens one issue titled
  **"main is failing"** with the label `ci: main-health`, listing the run, the
  failing jobs and the commit. If that issue is already open it adds a comment
  instead, so there is never a second one.
- After a successful run it closes the issue, but only when the latest `main`
  run of every watched workflow and event passed (a green Tests run does not close it
  while Validate, the last scheduled Linux packages run or the last nightly Tests run
  is red; the nightly run and the push runs of Tests count apart). Cancelled and
  skipped runs, and Linux packages or Tests runs started by hand or by Release,
  change nothing.
- **Rule: whoever pushed the failing commit fixes or reverts it the same day.**
- It runs one at a time (`concurrency: main-health`, never cancelled), has
  `permissions: { issues: write, actions: read }` only and a 5-minute timeout.
  It checks out only `scripts/ci/` of its own commit (`github.workflow_sha`),
  installs nothing and reads the triggering run through the API; it never runs
  the triggering run's code. The decision is the pure function `decide()` in
  `scripts/ci/main-health.ts` (tests in `scripts/__tests__/main-health.test.ts`).
- **Test it** without breaking `main`: Actions → Main health → Run workflow with
  `simulate: failure` (opens the issue), again with `failure` (comments), then
  `simulate: success` (closes it). Locally, read-only:
  `GITHUB_TOKEN=<token> GITHUB_REPOSITORY=<owner>/<repo> MAIN_HEALTH_SIMULATE=failure MAIN_HEALTH_DRY_RUN=1 bun scripts/ci/main-health.ts`.

## Caches

| Cache | Path | Key | Jobs |
|---|---|---|---|
| Bun packages | `~/.bun/install/cache` | `bun-<os>-<hash of bun.lock>` (falls back to the newest `bun-<os>-`) | all Validate and Tests jobs except `merge-reports` |
| Electron | `~/.cache/electron`, `~/Library/Caches/electron`, `~\AppData\Local\electron\Cache` | `electron-<os>-<hash of bun.lock>` | `e2e-build`, `e2e` |
| Playwright browsers | `~/.cache/ms-playwright`, `~/Library/Caches/ms-playwright`, `~\AppData\Local\ms-playwright` | `playwright-<os>-<hash of bun.lock>` | `e2e` |

The Bun cache of this lockfile is about 3.1 GB on disk and 1.1 GB compressed
(Linux), so the three OSes use about 3.5 GB of the repository's 10 GB cache
allowance; GitHub evicts the least recently used entries above that. Delete
every cache with `gh cache delete --all` if a stale one is suspected.

`bun install --frozen-lockfile` times:

| Where | Cold (empty cache) | Warm (cache restored) | Saving |
|---|---|---|---|
| Linux container, 4 cores (2026-11-29, local) | 12.5 s | 3.9 s | 69% |
| GitHub `ubuntu-latest`, Validate's `validate` job | 16.99 s (run 46268240795 on 887b404ff, 29 Nov: "Cache not found", 1,769 packages; the same run's `lint` job 13.94 s) | 2.34 to 5.57 s (the exact key restored, 1,801 packages: runs 49132139061, 49171987460, 49420759234 and 49434652635, 13 to 15 Dec) | 67% to 86% |

The cold and warm GitHub runs had different lockfiles (the 32 packages added
since then make the warm runs install more, not less). The target was under
2 minutes warm and at least 30% under cold.

## Runner images

The `-latest` labels move to new images without notice. Each `unit` and
`e2e-build` job prints its image (`Runner image <ImageOS> <ImageVersion>`) in
its log and job summary; record them here from the first runs. If an image
change breaks a run, replace the label with the fixed one that names the image
the job printed (for example `ubuntu-24.04`, `macos-15`, `windows-2025`).

| Label | Image and version | Run |
|---|---|---|
| `ubuntu-latest` | `ubuntu26` 20261129.15.1 | Tests run 49420758817 (unit, 14 Dec 2026) |
| `macos-latest` | `macos26` 20261207.0551.1 (macOS 26, arm64); earlier `macos26` 20261123.0526.1 | 49420758817 (unit, 14 Dec 2026); 46563891032 (1 Dec) |
| `windows-latest` | `win25-vs2026` 20261207.335.1 | 49420758817 (unit, 14 Dec 2026) |
| `windows-11-arm` (Release, Windows signing) | started on this plan | Windows signing run 49156191321: jobs 151214196163 ("Sign, verify and install (arm64)") and 151214196101 |
| `ubuntu-24.04-arm` (Release, Linux packages) | started on this plan | Linux packages run 49375264084: job 151958728609 ("Builds A and B (arm64)") and the other arm64 jobs |

Both arm64 labels start on this repository's plan, so neither needs larger or
self-hosted runners. If one stops starting, say so on DSK-04.

## Re-running and reading results

```bash
gh run list --workflow test.yml --limit 5          # recent runs
gh run view <run-id> --log-failed                   # logs of the failed steps
gh run rerun <run-id> --failed                      # re-run only the failed jobs
gh workflow run validate.yml --ref <branch>         # start a workflow by hand
gh workflow run main-health.yml -f simulate=failure # test main-health
gh cache delete --all                               # drop every cache
```

**The end-to-end report.** When a test failed on an OS, the run has a
`playwright-report-<os>` artifact: one HTML report merged from that OS's
shards. Download and open it:

```bash
gh run download <run-id> -n playwright-report-ubuntu-latest -D report
npx playwright show-report report
```

Each failed test shows its error, a screenshot of every app window, the main
process log and the trace. The per-shard blobs (`blob-report-<os>-<n>`) stay
for one day; to merge them yourself, download them into one folder and run
`npx playwright merge-reports --reporter html <folder>`.

## Required checks

Required status checks on a private repository need GitHub Team or Enterprise
Cloud for this organisation (the branch-protection and rulesets APIs answer 403
"Upgrade to GitHub Pro or make this repository public to enable this feature").
**The plan is GitHub Team** (the owner's decision on
[FND-02](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/392#issuecomment-7363074082),
2 December 2026); buying it is Aryan's. **Until then nothing is required**, and
Main health is the signal.

Once Team is on, Aryan adds a branch ruleset on `main` (Settings → Rules →
Rulesets → New branch ruleset, target `main`, "Require status checks to pass")
that requires these checks, picked by the names GitHub lists:

- `Validate / validate` and `Validate / lint`
- `Tests / Unit tests (ubuntu-latest, part 1/6)` to `part 6/6`
- `Tests / End-to-end (ubuntu-latest, shard 1/10)` to `shard 10/10`

Team also gives the two other rulesets this plan relies on: the promotion pull
request of OPS-03 (`deploy/promotions/**` needs Aryan's review, see
[`docs/cloud/deploy.md`](cloud/deploy.md)) and the `v*` tag ruleset of the
`release` environment (DSK-04, see [`docs/release.md`](release.md#owner-checklist)).
Environment required reviewers on a private repository need Enterprise, which is
not bought, so no workflow relies on them.

The Windows and macOS jobs become required when DSK-06 and DSK-12 are done; on macOS that is the unit job
only, since macOS end-to-end runs nightly, not on pull requests (DSK-12 step 8).
OPS-05 adds the five scan jobs of Security: `Security / sast`,
`Security / custom-rules`, `Security / dependencies`, `Security / secrets` and
`Security / workflows` (OPS-05 leaves `iac` advisory).
OPS-14 adds `Cloud CI / licenses` (`bun run licenses:check`: every package of
the web app, the API image, the runner image, the relay, the program for own machines and the agent Runtime against
`scripts/licenses/policy.json`, and that the kit for Python has no other package).

## Owner actions

These need the organisation's billing or admin rights (Aryan or a billing
manager):

1. **Keep Actions running.** Organisation settings → Billing and plans: keep the
   payment and the Actions spending limit current (in November a failed payment
   stopped every job; **Cost** below is what a run uses).
2. **Buy GitHub Team** for the organisation (chosen on FND-02, #392), then add
   the ruleset of [Required checks](#required-checks) and record on #392 that it
   is on.
3. **Security (OPS-05, #481):** say which licences the organisation has.
   With GitHub Secret Protection, turn on secret scanning and push protection
   (Settings → Advanced Security); gitleaks runs either way. With GitHub Code
   Security, set the repository variable `CODE_SCANNING` to `on` (Settings →
   Secrets and variables → Actions → Variables). Turn on Dependabot security
   updates (Settings → Advanced Security). Then run Security by hand on `main`
   with `full_history` checked once.
4. **Cloud conformance (OPS-17, #570):** a GCP project, an Azure subscription and an OCI compartment for the
   runs, each with its budget, and the `conformance` environment's variables and secret, as
   [`docs/cloud/infrastructure.md`](cloud/infrastructure.md#conformance-runs) lists them. Until then each run, and each
   daily clean-up, skips a cloud that has none of its variables with a notice and passes; a cloud set up in part fails
   and names what is missing.

**Cost.** GitHub's runner prices (read 2026-11-28, check the current ones):
Linux 2-core $0.006 a minute, Windows $0.010, macOS $0.062, so a macOS minute
costs about ten Linux minutes. A run of Tests uses one unit job, one build and
ten shards per OS (eight until 15 December 2026). Measured with 8 shards and every test passing: Linux and
Windows on Tests run 49420758817 (49a9b2170, 14 Dec 2026), macOS on the nightly run 49012792493
(4e38fcd49, 12 Dec):

| OS | Unit | Build | 8 shards | Minutes | Cost |
|---|---|---|---|---|---|
| Linux | 36 | 2 | 129 | 167 | about $1.00 |
| Windows | 29 | 6 | 208 (and 4 for the spaced profile) | 247 | about $2.50 |
| macOS | 32 | 4 | 207 | 243 | about $15.10 |

Ten shards add two jobs' setup per OS (see [Shards](#shards)): about 2 Linux, 4 macOS and 14 Windows
minutes, some $0.40 a run with macOS. So a run with every job costs about $19, and a push without the
macOS build and shards (the nightly choice, DSK-12 step 8) about $5.60; the nightly macOS end-to-end adds
about $13 a night, some $400 a month. On 2 December, when failing tests made shards run to the 45-minute limit,
the same run cost about $29.

## A test that passes alone and fails in the full run

`bun test` runs every `*.test.ts(x)` file in one process, so a file can fail because of what an earlier file left
behind: a module mock, an environment variable, a global, a module cache. The mocks are checked by
`scripts/__tests__/mock-module-hygiene.test.ts` (and `CONTRIBUTING.md`, "Writing tests that mock modules", says how
to write them); anything else is found by halving the files that ran before the failing one:

```bash
env -u CLAUDECODE bun test 2>&1 | tee full.log   # without CLAUDECODE, Bun prints every file, not only failures
grep -E '^[^ (].*\.test\.(ts|tsx):$' full.log | sed 's/:$//' > order.txt   # the files in the order they ran
bun test ./F                                    # passes alone
# take the files before F in order.txt, run the first half followed by F, keep the half that still makes F fail,
# and halve again until one file P is left; Bun runs the files in the order the command line gives them
bun test ./A ./B ./C ... ./F
```

`P -> F` is the pair: fix it in `P` (put back what it changes), or in `F` when `F` relies on state it never set up.
One `P` often explains several failing files, so try each new `P` with the other failing files first.

A failure that only a random order shows (`bun test --randomize --seed=<n>`) is either such a pair or a test that
needs another test of its own file to run first: `--randomize` also shuffles the tests and describes inside each
file. Run the failing file alone with a few seeds, `bun test --randomize --seed=1 ./F` (then 2, 3, ...). When it
fails alone, the cause is inside the file: make each test set up what it reads and put back what it changes
(`CONTRIBUTING.md`). When it passes alone with every seed, take the seeded run's file order (as above, from its
log) and halve it without `--randomize`.

Tests that are one story on one runner (each works on what the one before it left: a branch, a trusted checkout, a
restart) are written as steps of `storySteps()` (`apps/cloud-runner/src/__tests__/helpers/story.ts`): whatever order
`--randomize` picks, each step first runs the steps before it in the file's order, once each.

The runner's integration tests start the Pi agent from its bundle, `packages/pi-agent-server/dist/index.js`, which
git ignores. `bun run test` builds it first (`bun run server:build:subprocess`), so the CI `unit` job, whose checkout
has none, runs them too: without it every turn of RUN-03's and RUN-16's runner failed and they asked nothing. When you
run `bun test` yourself, build it again after a pull, or they run an older Pi than the code beside them.
