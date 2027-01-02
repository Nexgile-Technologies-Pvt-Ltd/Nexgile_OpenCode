# Deploying the cloud services and the web app

How a change to platform-api, the cloud runner or the web app gets from a pull request to staging and production
(OPS-03, #436). The pipeline lands in four milestones:

| Milestone | What | State |
|---|---|---|
| M1 | `cloud-ci.yml`: tests against the local stack, image builds with release rules, the image scan gate and SBOMs, migration checks (with the expand-and-contract rules below), the staging web build | in place; runs once GitHub Actions runs again (FND-02 billing) |
| M2 | `cloud-deploy.yml` on push to `main`: build once, push by digest, sign, migrate, deploy to staging, smoke tests, release manifest | the scripts are in place and tested without the cloud ([below](#staging-deploys-m2)); the workflow file is a patch the owner pushes (#580 F: this repository's automation cannot write workflows). Runs against AWS (D2) once OPS-02 and OPS-11 are applied to staging and the GitHub OIDC deploy role exists in `nexgile-staging` (#580 A). The staging test accounts come from the account server (#580 A) |
| M3 | promotion of the exact staging manifest to production through the [promotion pull request](#production-promotion), and `cloud-rollback.yml` | the promotion check, the promotion and rollback plans are in place and tested against a fake GitHub API; the workflow files are in the same #580 F patch. The promotion ruleset needs GitHub Team (#580) |
| M4 | the nightly drift job, the staging test people and the daily staging clean-up, each deploy job's result for OPS-04's alerts, [`docs/runbooks/deploy-and-rollback.md`](../runbooks/deploy-and-rollback.md) | the scripts, the read-only drift roles and the runbook are in place and tested without the cloud ([below](#drift-staging-clean-up-and-the-test-people-m4)); `cloud-drift.yml`, `cloud-staging-cleanup.yml` and the new `cloud-deploy.yml` steps are a patch the owner pushes (#580 F). They run once OPS-02 is applied with the drift roles and the `<env>-drift` GitHub environments exist (#580 A) |

## Cloud CI (`cloud-ci.yml`)

Runs on pull requests that touch the cloud services, the web app, a workspace package any of them loads, `infra/`,
the stack and deploy scripts, the lockfile or the workflow itself, on every push to `main` (a running run on
`main` is never cancelled, and the newest push waits for it in place of the ones before it: gate G02 of
OPS-10 reads the last 10 runs there that were not replaced, and Main health opens "main is failing" when one fails), and by hand. Every job runs with `contents: read`; only `migrations` adds `deployments: read`.

| Job | What it runs | Fails when |
|---|---|---|
| `unit` | `bun run typecheck:platform`, then `bun test apps/platform-api apps/web packages/db packages/platform-client` | a type error or a unit test fails |
| `unit-runner (1/4)` to `unit-runner (4/4)` | `bun test apps/cloud-runner --shard=<n>/4`, a quarter of the files each: jobs of their own, because these tests start real runners and wait for real minutes. In one job they no longer came to their end in 30 minutes | a unit test of the runner fails |
| `stack (1/8)` to `stack (8/8)` | each `bun run cloud:dev --detach` (OPS-01: PostgreSQL, Mailpit and the S3-compatible server in Compose, the host services and the web dev server), `bun scripts/ci/stack-env.ts` (hands `TEST_DATABASE_URL` and `OBJECT_STORAGE_*` from `infra/.env.local` to the tests, secrets masked), `bun run test:platform --without=agent-runtime --shard=<n>/8` (an eighth of the integration files of the cloud product, about 75 minutes), then in the last OPS-12's `bun run test:isolation`; `bun run cloud:down` and the upload of `infra/.data/logs/` (kept 14 days) always run | the stack does not come up, or an integration test fails |
| `runtime (1/12)` to `runtime (12/12)` | a twelfth of the integration files of the agent Runtime (`apps/agent-runtime` and `packages/agent-runtime`), about an hour: `bun run test:platform agent-runtime --shard=<n>/12` with a PostgreSQL 16 as a service, Chromium and the built Console, and no stack. `LONG_FILES` in `scripts/run-platform-integration-tests.ts` holds the files that take long, so that the parts take the same time; `scripts/__tests__/cloud-ci-workflow.test.ts` fails when the files no longer fit into the time of their jobs | an integration test fails |
| `web-e2e` | WEB-11's `.github/workflows/web-e2e.yml` through `workflow_call` (`uses:`), so the suite and its bundle budgets are defined once | a test of WEB-11's suite fails |
| `images` | per image of `infra/images.json` (linux/amd64, no push, BuildKit cache): the release rules (`NEXGILE_IMAGE_TESTS=1 bun test ./infra/tests/`), the API image's smoke test (`infra/api/smoke-test.sh`), the reading of old Office files in the extract service's image (`infra/api/extract-smoke-test.sh`), a CycloneDX SBOM (`sbom-<image>.cdx.json`, kept 90 days), then Trivy | a rule fails, the API does not turn healthy, an old Office file is not read as it should be, or Trivy finds a CRITICAL vulnerability that has a fixed version (HIGH ones with a fix are listed in the job summary, to fix within OPS-05's SLA) |
| `migrations` | on a PostgreSQL 16 service with pgvector (`pgvector/pgvector`, by digest): every migration on an empty database; on a second one the base commit's migrations (with the base commit's runner) and then only this change's new files; then `bun run --cwd packages/db migrate:check` with `--base-dir` and `--production-releases` | a migration fails on either database, or the check finds a problem |
| `web` | `bun scripts/deploy/web-env.ts staging` (the values of `infra/deploy/web-env/staging.json` and `NEXGILE_WEB_PUBLIC_RELEASE` = the commit), then `bun run web:build` | the values break a rule, or the build fails |

The base commit of the `migrations` job is the one the pull request's merge commit was made with (`HEAD^1`; not the base
branch as it is now, whose newer migrations would count as deleted here), the commit before the push for a push to
`main`, and the parent commit for a run by hand. A new migration that works on an
empty database but not on the schema production has (one that adds a column the base already has, say) fails there.

Run the jobs locally:

```bash
bun run typecheck:platform && bun test apps/platform-api apps/cloud-runner apps/web packages/db packages/platform-client
bun run cloud:dev --detach && bun scripts/ci/stack-env.ts --github-env /tmp/stack.env && (set -a; . /tmp/stack.env; bun run test:platform); bun run cloud:down
docker build -f infra/Dockerfile.api --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/platform-api:dev .
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=platform-api bun test ./infra/tests/ && bash infra/api/smoke-test.sh
docker build -f infra/Dockerfile.api --build-arg OFFICE=libreoffice --build-arg SPEECH=parakeet --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/knowledge-extract:dev .
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=knowledge-extract bun test ./infra/tests/ && bash infra/api/extract-smoke-test.sh
DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run --cwd packages/db migrate:check
bun scripts/deploy/web-env.ts staging --release $(git rev-parse HEAD)
```

## Image release rules

`infra/images.json` lists the images CI builds: platform-api, `knowledge-extract` (the same Dockerfile with LibreOffice and the
speech models of [ADR 0029](../adr/0029-recorded-meetings.md), by its `buildArgs`; no release names it yet, because no environment runs the extract service), the runner and OPS-06's backup image (the daily dump
job and the drill's check, [backups.md](backups.md#the-daily-dump)), and the image of the agent Runtime, which no environment of ours
runs, because customers run it in their own cloud ([its page](../agents/runtime.md#the-image)); later issues add theirs (OPS-08 the fake model
image for staging). `infra/tests/image-rules.test.ts` checks each one:

- **On the Dockerfile** (always, no Docker needed): every workspace manifest is copied into the `deps` stage (a
  missing one breaks `bun install --frozen-lockfile`); every `FROM` names its image by tag and digest (Dependabot
  updates both, `.github/dependabot.yml`; the API and runner images use the same Bun digest); the final `USER` is a
  numeric uid that is not 0; no `ENV` or `ARG` is named like a secret; no `chmod 777`; the final stage has a
  `HEALTHCHECK` and the OCI `source`, `revision` (`${GIT_SHA}`, the build argument CI sets to the commit) and
  `licenses` labels. For the API image, the final stage copies the sources of every workspace package platform-api
  loads (followed through `workspace:` dependencies), or the service would fail at its first import.
- **On the built image** (`NEXGILE_IMAGE_TESTS=1`; otherwise skipped with the reason printed, so `bun test` needs no
  Docker): not root, a `HEALTHCHECK`, the three labels with a full commit as the revision (the one CI built, when
  `NEXGILE_IMAGE_REVISION` is set), and no larger than its budget. It tests the images named by `NEXGILE_IMAGE_API`,
  `NEXGILE_IMAGE_EXTRACT` (default `nexgile/knowledge-extract:dev`), `NEXGILE_IMAGE_RUNNER`, `NEXGILE_IMAGE_AGENT_RUNTIME` (default `nexgile/agent-runtime:dev`) and `NEXGILE_IMAGE_BACKUP` (defaults `nexgile/platform-api:dev`, `nexgile/cloud-runner:dev`,
  `nexgile/backup:dev`); `NEXGILE_IMAGE_ONLY=<name>` limits it to one.
- **Budgets** are uncompressed sizes (the sum of the layers). platform-api: 1,618 MB measured on 1 January 2027 plus 10
  percent (1,780 MB). 347 MB of it are the model of the search by meaning (LNG-1.2), 97 MB the library of DuckDB, which puts the parts of a question
  over several sources together (ACR-2), 750 MB the other packages, most of which
  `@nexgile/shared` brings in, 107 MB Bun and 90 MB our sources. The issue proposed 400 MB; reaching that needs the packages
  trimmed or the service bundled. `knowledge-extract`: 2,856 MB measured on 1 January 2027 plus 10 percent (3,142 MB), 733 MB of it the
  speech models and 470 MB LibreOffice. The runner: RUN-02's record in
  `infra/runner/image-size.json` and its 10 percent budget. The backup image: 911 MB measured on 10 December 2026
  plus 10 percent (1,002 MB). The agent Runtime: 665 MB measured on 1 January 2027 plus 10 percent (731 MB), and with LibreOffice 1,273 MB (1,400 MB).
- **The API smoke test** (`infra/api/smoke-test.sh`) starts PostgreSQL 16 (the image `infra/compose.yaml` pins, with a
  password made for the run), runs the migrations as a one-off task of the image from its `WORKDIR apps/platform-api`
  (`bun ../../packages/db/src/migrate.ts up`), the way deploys run them, then the service with development settings:
  it must turn healthy by its own `HEALTHCHECK` within 60 s, answer `GET /healthz` with 200, run as a non-root uid,
  compute one vector with the model it holds,
  and report the image's revision as its version (`NEXGILE_VERSION` comes from `GIT_SHA`).

## Migration rules

Migrations only move forward; a rollback never runs a down migration. While a deploy runs, the previous release
keeps serving, and a rollback brings it back, so **each release must work with the schema before and after its own
migrations**: expand first (add the new column or table, write both), and contract in a later release, once no
running release reads the old one.

The same holds for what stands inside a `jsonb` setting (the limits of a plan, the rules of a feature flag, an approval
policy). Read one with `readSetting` (`apps/platform-api/src/stored-setting.ts`): a field that only a later release
knows is left out, and the rest of the setting holds. So a new field that only narrows what the others allow is read by
one release before the next one writes it.
The payload of a job is read in the same way: its schema is a `z.object`, never a `z.strictObject`.
And for the questions and answers of the API: [a field that an answer had](rest-api.md#versioning-and-deprecation) is
sent on for the pages that are open.

`migrate:check` (`bun src/migrate.ts verify`, PLT-02's lint of row-level security, grants and global tables) also
checks the files this change adds (`packages/db/src/migration-rules.ts`):

1. On a table or column that already exists, these fail unless the file has a `-- contract: <git sha>` line naming the
   release where the code stopped using it, and that release has a successful production deployment:
   - `DROP TABLE`, `ALTER TABLE … DROP [COLUMN]`;
   - `ALTER … RENAME` (a table, column, constraint, index, type value or any other object) and `ALTER … SET SCHEMA`;
   - `ALTER TABLE … ALTER [COLUMN] … [SET DATA] TYPE`;
   - `ALTER TABLE … ALTER [COLUMN] … SET NOT NULL`.

   "Already exists" means created outside this change: what the same file, or an earlier new file of the same change,
   creates is free to change. Statements inside `DO` blocks count; function bodies (which run later) and SQL built at
   run time (`EXECUTE '…'`) are not read, so reviewers check those.
2. `CREATE INDEX` on an existing table must be `CREATE INDEX CONCURRENTLY`, so writes go on during the build. That
   cannot run inside a transaction, so it goes in its own file whose first line is `-- migrate: no-transaction`. Such
   a file holds only `CREATE INDEX CONCURRENTLY`, `DROP INDEX CONCURRENTLY` and `REINDEX … CONCURRENTLY`, names every
   index it creates, and drops each one first, because a failed concurrent build leaves an invalid index behind and
   the runner starts the file again from the top:

   ```sql
   -- migrate: no-transaction
   drop index concurrently if exists memberships_user_created_idx;
   create index concurrently memberships_user_created_idx on memberships (user_id, created_at);
   ```

   The runner applies such a file one statement at a time with the same 5 s `lock_timeout`, and records it only when
   every statement succeeded. `migrate up` refuses a no-transaction file that breaks these rules (exit 2).
3. A file the base commit has may not change, and none may disappear (exit 2).

The rules check files numbered 0016 and later (0001 to 0015 were on `main` before them and are applied everywhere),
and with `--base-dir` only the files the base commit does not have: a merged file passed when it merged.

A contract release is confirmed against `--production-releases <file>`, which
`scripts/deploy/production-releases.ts` writes in CI from the GitHub deployments of the `production` environment
(every commit that ever had a `success` status; a superseded deployment is `inactive`, still deployed). An empty list
is a list: until the first production deployment no contract migration can merge. An API error fails the job, never
reads as "nothing deployed". Run locally without the list, a contract line prints a `note:` instead (CI confirms it).

An example: release A reads `users.display_name`; release B stops reading it and ships; once B is in production, a
later change adds `0042_drop_display_name.sql`:

```sql
-- contract: 4f3a2b1c9d0e
alter table users drop column display_name;
```

## Web build values

The web app reads its `NEXGILE_WEB_PUBLIC_*` values at build time (WEB-01's `envPrefix`), so each environment has its
own build. `infra/deploy/web-env/<env>.json` (staging and production, the same keys) holds them; every value is
public, so a key that names a secret is refused, as is any key outside `NEXGILE_WEB_PUBLIC_*` and
`NEXGILE_FRAMES_APP_ORIGINS` (WEB-13's frames build). Two placeholders name OPS-02's domains of the environment
(`domain` and `frames_domain` in `infra/tofu`), each a repository variable once OPS-02 names it:

| Placeholder | Variable | Used for | A pull request build without it |
|---|---|---|---|
| `{domain}` | `NEXGILE_STAGING_DOMAIN`, `NEXGILE_PRODUCTION_DOMAIN` | the app, `https://app.{domain}` | `staging.invalid` |
| `{frames_domain}` | `NEXGILE_STAGING_FRAMES_DOMAIN`, `NEXGILE_PRODUCTION_FRAMES_DOMAIN` | WEB-13's frames, `https://frames.{frames_domain}`, a separate site | `staging-frames.invalid` |

A missing domain is replaced by a name that never resolves, with a note saying so. A frames domain equal to the app's
domain, or under it, is refused. `NEXGILE_WEB_PUBLIC_RELEASE` is always the commit.

The files hold:

- `NEXGILE_WEB_PUBLIC_FRAMES_ORIGIN` and `NEXGILE_FRAMES_APP_ORIGINS` (WEB-13).
- `NEXGILE_WEB_PUBLIC_SENTRY_DSN`, empty: crash reports are off until OPS-04 sets up the error tracker.

WEB-03, WEB-10, OPS-04, OPS-09 and OPS-10 add their keys to both files. A test fails when `apps/web` declares a
`NEXGILE_WEB_PUBLIC_*` value that the files lack.

## Staging deploys (M2)

Every push to `main` builds one release and deploys it to staging. `cloud-deploy.yml` is a thin list of jobs; what
each step does is in `scripts/deploy/`, so the same commands run on a laptop, and `deploy.ts plan` prints a deploy
without touching the cloud.

| Step of #436 | Script | What it does |
|---|---|---|
| 1 | `manifest.ts build` | the release manifest `deploy/manifests/<sha>.json`: the three images by digest (platform-api, the runner, and OPS-06's backup image, which each environment's `backups.image` takes), both web builds (their prefix, the SHA-256 of `index.html` and the `NEXGILE_WEB_PUBLIC_*` values), the frames builds, the migration files in order, the SBOM file names |
| 4.1 | `web-publish.ts stage` | uploads the staging and production web and frames builds into their release folders (`web/<sha>/<env>/`, `frames/<sha>/<env>/`); nothing users load changes. Promotion copies the production build; nothing is rebuilt |
| 4.2 | cosign | keyless signing through GitHub OIDC, the CycloneDX SBOM attached as an attestation (cosign and oras are built from their Go modules at pinned versions by `scripts/deploy/install-tools.sh`) |
| 4.3 to 4.8 | `deploy.ts apply deploy --env staging` | the deploy itself, below |
| 5 | `migrations-forward.ts` | the migrations from the previous release's schema, [below](#migrations-forward-from-the-previous-release) |

`deploy.ts deploy` runs these steps in order and stops at the first that fails:

1. **Signatures.** `cosign verify` of each image with this repository's `cloud-deploy.yml` on `main` as the
   identity, so an image the pipeline did not build never runs.
2. **Migrations.** A one-off Kubernetes Job of the new platform-api image, from its `WORKDIR apps/platform-api`:
   `bun ../../packages/db/src/migrate.ts up` (JSON lines in staging and production), with `DATABASE_URL` read from the `platform-api-migrator` secret
   (OPS-02's `DATABASE_MIGRATOR_URL`, the role with DDL rights; the API's own role has none). `migrate.ts` takes the
   advisory lock (two migrations never run at once) and sets `lock_timeout = 5s` and `statement_timeout = 15min` for
   each file. The Job never retries (`backoffLimit: 0`); a failure stops the deploy here at once with the Job's log
   (`deploy.ts wait-job`), and platform-api keeps serving the previous digest.
3. **platform-api.** A rolling update to the new digest with `maxUnavailable: 0` and `maxSurge: 1`: a new pod must
   pass readiness before an old one stops. `kubectl rollout status` waits up to 10 minutes, then `check-available`
   confirms that at least `minAvailable` pods serve (2 in production).
4. **Web and frames.** `web-publish.ts live`: the release's hashed assets are copied to the bucket root first
   (`public, max-age=31536000, immutable`), then the other files, then `index.html` (or `frame.html`, `no-cache`)
   last, after its SHA-256 is checked against the manifest. `releases.json` at the root lists the releases that went
   live; assets none of the last 10 releases use are removed, so open tabs and rollbacks keep working. Then
   `web-publish.ts check-headers` fetches the entry through the CDN and fails when a header differs from the build's
   `_headers.json`.
5. **Runner canary.** PLT-07's `runner_image` setting, written from a pod of the new platform-api (`bun
   scripts/settings.ts set`): `{ image: <stable digest>, canaryImage: <new digest>, canaryPercent: 10 }`. A
   run of `deploy.ts runner-promote` moves every wake to the new image after 24 hours without a runner alert:
   `infra/observability/apply.ts runner-alerts` asks the metrics backend whether any rule of OPS-04's
   `alerts/runners.yaml` or `alerts/slo-runners.yaml` fired in those 24 hours, and a fired alert, or a backend it
   cannot ask, stops the promotion there and changes nothing.
6. **Smoke tests.** `/healthz` and `/readyz` inside a platform-api pod (the CDN routes only `/api/*`, `/mcp` and
   `/.well-known/*` to the API), the web app's `index.html` through the CDN, `/api/v1/orgs` answering a JSON 401
   (the API is behind the CDN), and `bun scripts/storage.ts check --replication` in a pod (PLT-17's bucket settings and
   OPS-06's copy of `objects` in the backup region). The synthetic workspace
   (OPS-04) and staging's fake-model task (OPS-08) print what they wait for until those exist.
7. **Record.** A GitHub deployment of the commit to the environment, with the manifest, the number of migrations
   applied, the storage check's result and the steps that still wait for other work in its payload
   (`github-deployments.ts`); a failed deploy records a `failure` status. The promotion check reads these records,
   and refuses a release whose staging deployment still had waiting steps: until the synthetic workspace, the
   staging test accounts and the fake model exist, promotion stays blocked.

Where each environment lives (the cluster, namespace, deployment, buckets and domains) is
`infra/deploy/environments/<env>.json`: names only, no secrets. The values only the AWS account knows are variables
of the GitHub environment, named in the file as `{NEXGILE_STAGING_REGISTRY}` and the like (#580 A).

To see a deploy without the cloud:

```bash
bun scripts/deploy/manifest.ts check deploy/manifests/<sha>.json
NEXGILE_STAGING_REGISTRY=… NEXGILE_STAGING_WEB_BUCKET=… NEXGILE_STAGING_FRAMES_BUCKET=… \
NEXGILE_STAGING_DOMAIN=… NEXGILE_STAGING_FRAMES_DOMAIN=… \
  bun scripts/deploy/deploy.ts plan deploy --env staging --manifest deploy/manifests/<sha>.json --runner-stable <ref@sha256:…>
bun scripts/deploy/web-publish.ts live --manifest deploy/manifests/<sha>.json --env staging --site web --dry-run
```

`bun test scripts/deploy` runs every step against a folder for a bucket, a local server for the CDN and a fake
GitHub API.

### Migrations forward from the previous release

`migrate verify` (M1) applies every migration to an empty database. A deploy meets a database the previous release
left, so before staging, `migrations-forward.ts` checks that path too:

```bash
TEST_DATABASE_URL=<admin url> bun scripts/deploy/migrations-forward.ts --base-ref <sha of the release staging runs>
```

1. A scratch database gets the previous release's migrations (`git archive <ref> packages/db/migrations`).
2. This release's `migrate up` runs on it: only the new files may apply, and a second run applies nothing.
3. The previous release reads the newer schema, as during a rolling update and after a rollback: nothing of its own
   is pending or changed, and it accepts the newer files as a newer release's.
4. The expand-and-contract rules hold between the two (`migrate verify --base-dir`).
5. The pages that are open while the release goes out can go on asking and reading: `open-pages.ts` compares the routes
   of both releases. It needs no database, so it also runs alone and before a push:

   ```bash
   bun scripts/deploy/open-pages.ts --base-ref origin/main
   ```

   A field that the older release needs in an answer and that is not sent any more, a field that a question needs from
   now on, and a route that is gone without having been `deprecated` stop the deploy. The
   [rules for the routes](rest-api.md#versioning-and-deprecation) say how each is done in two steps.

The scratch database is dropped at the end, also on failure. Its test is
`scripts/deploy/__tests__/migrations-forward.integration.ts` (`bun run test:platform`).

## Production promotion and rollback (M3)

### Production promotion

The owner chose the promotion pull request (decision on
[#436](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/436#issuecomment-7363073764),
2 December 2026). The organisation's plan is GitHub Team: it gives rulesets and environments with deployment branch
limits on a private repository, but not environment required reviewers, which need Enterprise. So no `production`
environment reviewer approves a deploy. Instead:

1. Promoting a manifest that passed staging means a pull request that adds
   `deploy/promotions/production/<sha>.json` and nothing else.
2. A ruleset on `main` requires Aryan's review of that pull request: `.github/CODEOWNERS` names him as the owner of
   `/deploy/promotions/**` (`@nexgileweb`, like the other security lines: the owner's decision on #436), and the
   ruleset requires a code owner's review.
3. The production deploy job runs only from the merge of that pull request. It reads the pull request's reviews
   through the REST API and stops when Aryan's approval of its last commit is missing, so a change to the ruleset
   alone cannot let a promotion through.
4. The `production` environment allows only `main`, so no other branch can reach its secrets.

Until Team is bought, the ruleset cannot be set and gate G04 (OPS-10) cannot pass: promotion stays blocked.

`promotion-check.ts` is the check of point 3. Run on the merge commit, it reads the GitHub REST API and refuses the
promotion unless:

- the commit is the merge of a pull request into `main`;
- that pull request adds one file, `deploy/promotions/production/<sha>.json`, holding `{ "sha": "<sha>" }`;
- a code owner of that file (from `.github/CODEOWNERS`, the last matching line) approved the pull request's last
  commit and is not its author, and no code owner's latest review asks for changes;
- staging has a successful deployment of that release whose manifest has the same image digests, web builds and
  migrations, and that skipped no step waiting for other work.

Then `deploy.ts promote` runs the pre-promotion checks other issues register in
[`infra/deploy/promotion-checks/`](../../infra/deploy/promotion-checks/README.md) (OPS-12 adds its isolation run),
verifies the staging images' signatures, copies each image by digest from the staging registry to production's with
`oras copy --recursive` (the image's referrers, which are cosign's signature and SBOM attestation, come along), and
runs the deploy's steps against production with the copies: their signatures, migrations,
the rolling update with at least 2 pods, the production web build staged in the staging run, the runner canary,
the smoke tests without the fake model, and the record. `deploy.ts deploy --env production` is refused: production
is reached only through `promote`.

Why not `cosign copy`: cosign v3 keeps signatures and attestations in its new bundle format, as OCI referrers of the
image, and its own `copy` is deprecated. Between two local registries, a `cosign copy` of a signed and attested
image kept the digest, but `cosign verify` and `cosign verify-attestation` found nothing on the copy; after
`oras copy --recursive` both verified. A copy that loses its signature still cannot deploy: production's first step
verifies it.

### Rollback

`cloud-rollback.yml` (`workflow_dispatch` with `environment` and `manifest`, an earlier release's SHA) runs
`deploy.ts apply rollback`: the signatures, platform-api back to the earlier digest, the earlier `index.html` and
`frame.html` (their assets are still on the bucket: they are among the last 10 releases), the runners pinned to the
earlier runner image with `canaryPercent: 0`, the smoke tests and a record. It never runs migrations: the
expand-and-contract rules keep the earlier code working on the newer schema.

### The workflow files

This repository's automation cannot write `.github/workflows/`, so `cloud-deploy.yml` and `cloud-rollback.yml` reach
`main` as a patch the owner pushes (#580, section F). Their jobs call the scripts above; nothing in them deploys
on its own. On a push to `main`, `deploy.ts route` reads the files the push changed: a push that adds only
`deploy/promotions/production/<sha>.json` promotes that release, any other push builds and deploys itself to staging.
The promotion job takes the release's manifest and production web build from the artefacts of the staging run of
that commit (kept 90 days), so only a release built in the last 90 days can be promoted.

No third-party action gets a deploy job's token. `scripts/deploy/aws-oidc.ts` exchanges the job's GitHub OIDC
token for the environment's deploy role with STS (the role's trust policy names this repository, `main` and the
environment), and `scripts/deploy/install-tools.sh` builds cosign and oras from their Go modules at pinned
versions, checked against Go's checksum database. Until the repository variable `NEXGILE_CLOUD_DEPLOY` is `on`
(#580 A: staging applied and its deploy role in place), a push to `main` builds nothing and every job is
skipped without a machine, so `main` stays green and the other workflows do not wait for it.

Every job that targets `staging` or `production` sets `deployment: false`, so GitHub makes no deployment of its own for
it: the records `github-deployments.ts` writes, each with its release's manifest, are the only ones. A deployment
GitHub made for a job would carry no manifest and, once it succeeded, mark the release's own record inactive, and both
the promotion check and the next deploy's migrations forward read those records.

### What waits for the owner

The OIDC deploy roles per environment (OPS-02; staging's is a GitHub OIDC trust in the AWS account `nexgile-staging`),
the GitHub environments' variables from OPS-02's outputs, a runner that reaches each cluster's Kubernetes API (below),
GitHub Team for the promotion ruleset, the staging test
accounts (`NEXGILE_STAGING_TEST_USERS`, on the account server) and the test GitHub organisation for SPC-18's staging
run (#580). M4's are [below](#what-m4-reads).

What `cloud-deploy.yml` and `cloud-rollback.yml` read for M2 and M3. All of it is GitHub variables; the only secrets
are M4's (the staging test people and the metrics token).

| Where | Variable | What |
|---|---|---|
| `staging` environment | `NEXGILE_STAGING_DEPLOY_ROLE` | the ARN of the GitHub OIDC deploy role in `nexgile-staging` |
| | `NEXGILE_STAGING_REGISTRY` | the ECR registry host and prefix the images are pushed to |
| | `NEXGILE_STAGING_WEB_BUCKET`, `NEXGILE_STAGING_FRAMES_BUCKET` | the `web-static` and `web-frames` buckets |
| | `NEXGILE_STAGING_OPS_BUCKET` (optional) | where each release's manifest is kept besides the workflow artefact |
| `production` environment (deployment branch `main` only) | `NEXGILE_PRODUCTION_DEPLOY_ROLE`, `NEXGILE_PRODUCTION_REGISTRY`, `NEXGILE_PRODUCTION_WEB_BUCKET`, `NEXGILE_PRODUCTION_FRAMES_BUCKET` | as staging's; production's deploy role must also pull from staging's registry, because promotion copies the images (the manifest comes from the staging run's artefact, so production needs no ops bucket) |
| repository | `NEXGILE_STAGING_DOMAIN`, `NEXGILE_STAGING_FRAMES_DOMAIN`, `NEXGILE_PRODUCTION_DOMAIN`, `NEXGILE_PRODUCTION_FRAMES_DOMAIN` | the domains the web builds are made for (Cloud CI already reads the staging two) |
| repository | `NEXGILE_CLOUD_DEPLOY` | `on` once the rows above are set; until then a push to `main` deploys nothing |
| repository | `NEXGILE_CLUSTER_RUNNER` (optional) | the runner label of the jobs that talk to a cluster's Kubernetes API (`staging`, `promote`, `runner-promote`, the rollback and the drift check); GitHub's `ubuntu-24.04` when unset. The API answers only inside the network and from `cluster_api_allowed_cidrs`, so it names either a self-hosted runner in the network (with Docker, for the staging job's Postgres service) or GitHub larger runners whose fixed addresses `terraform.tfvars` lists in `cluster_api_allowed_cidrs` (#580) |

## Drift, staging clean-up and the test people (M4)

M4 keeps the environments honest between deploys. What to do when one of these jobs fails is in
[docs/runbooks/deploy-and-rollback.md](../runbooks/deploy-and-rollback.md).

### Nightly drift (`cloud-drift.yml`)

Each night, and on demand, one job per environment (staging, production) plans `infra/tofu/envs/<env>` against its
state with `tofu plan -lock=false -detailed-exitcode` and hands the exit code and the plan to
`scripts/deploy/drift.ts`:

| Plan | Result |
|---|---|
| 0, no changes | the issue "Infrastructure drift in &lt;env&gt;", if open, gets a comment and is closed; the job passes |
| 2, the cloud differs from `infra/tofu` | that issue is opened, or gets a comment when it is still open, with the plan's summary and each resource it would change (addresses and actions, never a value); the job fails, so a night with drift never counts as passed |
| anything else, the plan failed | the issue is left as it is; the job fails |

The job never holds a role that can change anything. It runs in the GitHub environment `<env>-drift` and takes two
roles with its OIDC token (`aws-oidc.ts --profile`, each into a named profile of one credentials file under
`$RUNNER_TEMP`, removed at the end):

- `nexgile-<env>-drift` in the environment's account (ci-access, OPS-02): AWS's `ReadOnlyAccess` with an explicit
  deny on reading what the stores hold (objects, secret values, parameters, decryption, logs, queues, tables and the
  like). It reads settings, which is all `tofu plan` needs. Its trust names this repository and the `<env>-drift`
  environment only, so neither the deploy jobs nor any other workflow can take it.
- `nexgile-ops-<env>-state-reader` in the ops account (`infra/tofu/envs/ops/state-readers.tf`): reads
  `<env>/terraform.tfstate` and decrypts it through S3, nothing else. It cannot write, so the plan takes no lock and
  never blocks an engineer's apply.

In the cluster, the `access` module lets the drift role in as the Kubernetes group `nexgile:drift`, bound to the
ClusterRole `nexgile-drift-reader`: get, list and watch on exactly the kinds the environment's modules keep there (a
static test in `scripts/__tests__/tofu-modules.test.ts` compares the list with the modules), never a Secret.

### The staging test people and SPC-18's journey

The development sign-in never runs in staging, so every automated run signs its people in through the real sign-in
page: `scripts/deploy/staging-sign-in.ts` reads `NEXGILE_STAGING_TEST_USERS` (the `staging` environment's secret, from
the account server, #580 A: a JSON list of `{ "name", "email", "password" }`, each name the part of its email before
`@`), drives Chromium through the account server's page (one-step, two-step and passwordless pages, and the legal
documents of a first sign-in), and writes each person's browser state, the web origin's cookies only, to a folder
(mode 0700, files 0600). The passwords are masked in the log and never written anywhere. `docs-review` is never signed
in: it is the person who has not accepted the documents.

Once the repository variable `NEXGILE_STAGING_PHASE4` is `on`, `deploy.ts deploy` runs SPC-18's multi-person journey
(`@phase4`) as a step after the smoke tests and before it records the deployment: `scripts/deploy/staging-journey.ts`
signs the four `specs-*` people in, runs `bun run test:e2e:web -- --project=chromium --grep @phase4` against staging's
web app with OPS-08's staging fake model (`NEXGILE_PHASE4_MODEL_URL`), without handing the journey any password, and
removes the browser states whatever happened. A failed journey is a failed deploy, so that release cannot be promoted.
A journey that ran no step fails the step too: Playwright exits 0 when it skips, and on staging the journey skips until
the test GitHub App and repository exist (#580 B), so the step reads the journey's step log
(`apps/web/e2e/reports/phase4-journey.json`) and needs every step there passed. Until the variable is on, the
deployment records the journey as waiting, which keeps promotion blocked.

### Staging clean-up (`cloud-staging-cleanup.yml`)

Each day `scripts/deploy/staging-cleanup.ts` signs each test person in the same way and deletes the organisations they
own whose name starts with "E2E " and that are older than 24 hours, oldest first, through the public API. OPS-07's
deletion steps run for them as for any customer's. At most 200 go in one run; the API allows each person 10
deletions an hour, so a `429` leaves the rest for the next day. The script refuses any address but staging's app URL
(`https://app.<staging domain>`, or loopback for tests), and prints counts per person by position, never a name or an
email. `--dry-run` lists what it would delete.

### Each job's result for OPS-04

The last step of the deploy, drift and clean-up jobs runs `scripts/deploy/ci-job-metric.ts`, whatever happened
before it: one OTLP counter, `nexgile_ci_job_runs_total{job, conclusion, env}`, sent to OPS-04's collector.
`DeployFailed` and `DriftOrCleanupFailed` (`infra/observability/alerts/infrastructure.yaml`) count its failures and
raise tickets. The step never fails a job: without the collector's address (#580 D) it prints what it waits for.

To try M4 without the cloud:

```bash
bun test scripts/deploy                               # every script against fake servers and a real Chromium
tofu -chdir=infra/tofu/envs/staging plan -lock=false -detailed-exitcode -no-color > plan.txt; echo $?
bun scripts/deploy/drift.ts --env staging --exit-code <that code> --plan plan.txt   # GITHUB_TOKEN and GITHUB_REPOSITORY set
bun scripts/deploy/staging-cleanup.ts --base-url http://localhost:5180 --dry-run    # NEXGILE_STAGING_TEST_USERS set
```

### What M4 reads

| Where | Name | What |
|---|---|---|
| `staging-drift` and `production-drift` environments (deployment branch `main` only) | `NEXGILE_DRIFT_ROLE_ARN` | `infra/tofu/envs/<env>`'s output `drift_role_id` |
| | `NEXGILE_STATE_READER_ROLE_ARN` | `infra/tofu/envs/ops`'s output `state_reader_role_ids["<env>"]` |
| `staging` environment | `NEXGILE_STAGING_TEST_USERS` (secret) | the test people, above (#580 A); the deploy hands it only to the deploy step and the clean-up job |
| `staging`, `production`, `staging-drift` and `production-drift` environments | `NEXGILE_OBS_OTLP_URL`, `NEXGILE_OBS_OTLP_USER`, and the secret `NEXGILE_OBS_CI_TOKEN` | OPS-04's collector and a token that may only write metrics (#580 D); optional |
| repository | `NEXGILE_CLOUD_DRIFT` | `on` once the drift environments are set; until then the nightly job is skipped with a note |
| repository | `NEXGILE_STAGING_PHASE4` | `on` once OPS-08's staging fake model, the test people and the test GitHub App and repository exist (#580 A, B, D) |
| repository | `NEXGILE_PHASE4_MODEL_URL`, `NEXGILE_PHASE4_MODEL_ID` | OPS-08's staging fake model, for the `@phase4` journey |
