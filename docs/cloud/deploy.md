# Deploying the cloud services and the web app

How a change to platform-api, the cloud runner or the web app gets from a pull request to staging and production
(OPS-03, #436). The pipeline lands in four milestones:

| Milestone | What | State |
|---|---|---|
| M1 | `cloud-ci.yml`: tests against the local stack, image builds with release rules, the image scan gate and SBOMs, migration checks (with the expand-and-contract rules below), the staging web build | in place; runs once GitHub Actions runs again (FND-02 billing) |
| M2 | `cloud-deploy.yml` on push to `main`: build once, push by digest, sign, migrate, deploy to staging, smoke tests, release manifest | targets AWS first (D2); waits on OPS-02 and OPS-11 applied to staging and on the GitHub OIDC deploy role in `nexgile-staging`, which waits for the AWS accounts (#378, item 1). The staging test accounts come from the account server (#378, item 7) |
| M3 | promotion of the exact staging manifest to production through the [promotion pull request](#production-promotion), and `cloud-rollback.yml` | after M2; the promotion ruleset needs GitHub Team, which Aryan buys (#378) |
| M4 | nightly drift job, staging clean-up, `docs/runbooks/deploy-and-rollback.md` | after M3 |

## Cloud CI (`cloud-ci.yml`)

Runs on pull requests that touch the cloud services, the web app, a workspace package any of them loads, `infra/`,
the stack and deploy scripts, the lockfile or the workflow itself, on every push to `main` (pushes to `main` are never
cancelled, and each has a concurrency group of its own commit, so none waits behind another and is dropped: gate G02 of
OPS-10 reads the last 10 runs there, and Main health opens "main is failing" when one fails), and by hand. Every job runs with `contents: read`; only `migrations` adds `deployments: read`.

| Job | What it runs | Fails when |
|---|---|---|
| `unit` | `bun run typecheck:platform`, then `bun test apps/platform-api apps/cloud-runner apps/web packages/db packages/platform-client` | a type error or a unit test fails |
| `stack` | `bun run cloud:dev --detach` (OPS-01: PostgreSQL, Mailpit and the S3-compatible server in Compose, the host services and the web dev server), `bun scripts/ci/stack-env.ts` (hands `TEST_DATABASE_URL` and `OBJECT_STORAGE_*` from `infra/.env.local` to the tests, secrets masked), `bun run test:platform`, then OPS-12's `bun run test:isolation` once that script exists; `bun run cloud:down` and the upload of `infra/.data/logs/` (kept 14 days) always run | the stack does not come up, or an integration test fails |
| `web-e2e` | WEB-11's `.github/workflows/web-e2e.yml` through `workflow_call` (`uses:`), so the suite and its bundle budgets are defined once | a test of WEB-11's suite fails |
| `images` | per image of `infra/images.json` (linux/amd64, no push, BuildKit cache): the release rules (`NEXGILE_IMAGE_TESTS=1 bun test ./infra/tests/`), the API image's smoke test (`infra/api/smoke-test.sh`), a CycloneDX SBOM (`sbom-<image>.cdx.json`, kept 90 days), then Trivy | a rule fails, the API does not turn healthy, or Trivy finds a CRITICAL vulnerability that has a fixed version (HIGH ones with a fix are listed in the job summary, to fix within OPS-05's SLA) |
| `migrations` | on a `postgres:16` service: every migration on an empty database; on a second one the base commit's migrations (with the base commit's runner) and then only this change's new files; then `bun run --cwd packages/db migrate:check` with `--base-dir` and `--production-releases` | a migration fails on either database, or the check finds a problem |
| `web` | `bun scripts/deploy/web-env.ts staging` (the values of `infra/deploy/web-env/staging.json` and `NEXGILE_WEB_PUBLIC_RELEASE` = the commit), then `bun run web:build` | the values break a rule, or the build fails |

The base commit of the `migrations` job is the pull request's base branch as it is now (`origin/<base>`), the commit
before the push for a push to `main`, and the parent commit for a run by hand. A new migration that works on an
empty database but not on the schema production has (one that adds a column the base already has, say) fails there.

Run the jobs locally:

```bash
bun run typecheck:platform && bun test apps/platform-api apps/cloud-runner apps/web packages/db packages/platform-client
bun run cloud:dev --detach && bun scripts/ci/stack-env.ts --github-env /tmp/stack.env && (set -a; . /tmp/stack.env; bun run test:platform); bun run cloud:down
docker build -f infra/Dockerfile.api --build-arg GIT_SHA=$(git rev-parse HEAD) -t nexgile/platform-api:dev .
NEXGILE_IMAGE_TESTS=1 NEXGILE_IMAGE_ONLY=platform-api bun test ./infra/tests/ && bash infra/api/smoke-test.sh
DATABASE_URL=postgres://nexgile:nexgile-dev@127.0.0.1:5442/postgres bun run --cwd packages/db migrate:check
bun scripts/deploy/web-env.ts staging --release $(git rev-parse HEAD)
```

## Image release rules

`infra/images.json` lists the images CI builds (later issues add theirs: OPS-06 the backup image, OPS-08 the fake
model image for staging). `infra/tests/image-rules.test.ts` checks each one:

- **On the Dockerfile** (always, no Docker needed): every workspace manifest is copied into the `deps` stage (a
  missing one breaks `bun install --frozen-lockfile`); every `FROM` names its image by tag and digest (Dependabot
  updates both, `.github/dependabot.yml`; the API and runner images use the same Bun digest); the final `USER` is a
  numeric uid that is not 0; no `ENV` or `ARG` is named like a secret; no `chmod 777`; the final stage has a
  `HEALTHCHECK` and the OCI `source`, `revision` (`${GIT_SHA}`, the build argument CI sets to the commit) and
  `licenses` labels. For the API image, the final stage copies the sources of every workspace package platform-api
  loads (followed through `workspace:` dependencies), or the service would fail at its first import.
- **On the built image** (`NEXGILE_IMAGE_TESTS=1`; otherwise skipped with the reason printed, so `bun test` needs no
  Docker): not root, a `HEALTHCHECK`, the three labels with a full commit as the revision (the one CI built, when
  `NEXGILE_IMAGE_REVISION` is set), and no larger than its budget. It tests the images named by `NEXGILE_IMAGE_API`
  and `NEXGILE_IMAGE_RUNNER` (defaults `nexgile/platform-api:dev`, `nexgile/cloud-runner:dev`);
  `NEXGILE_IMAGE_ONLY=<name>` limits it to one.
- **Budgets** are uncompressed sizes (the sum of the layers). platform-api: 740 MB measured plus 10 percent
  (814 MB). The issue proposed 400 MB; most of the image is the runtime dependencies `@nexgile/shared` brings in, so
  reaching that needs those trimmed or the service bundled. The runner: RUN-02's record in
  `infra/runner/image-size.json` and its 10 percent budget.
- **The API smoke test** (`infra/api/smoke-test.sh`) starts PostgreSQL 16 (the image `infra/compose.yaml` pins, with a
  password made for the run), runs the migrations as a one-off task of the image from its `WORKDIR apps/platform-api`
  (`bun ../../packages/db/src/migrate.ts up`), the way deploys run them, then the service with development settings:
  it must turn healthy by its own `HEALTHCHECK` within 60 s, answer `GET /healthz` with 200, run as a non-root uid,
  and report the image's revision as its version (`NEXGILE_VERSION` comes from `GIT_SHA`).

## Migration rules

Migrations only move forward; a rollback never runs a down migration. While a deploy runs, the previous release
keeps serving, and a rollback brings it back, so **each release must work with the schema before and after its own
migrations**: expand first (add the new column or table, write both), and contract in a later release, once no
running release reads the old one.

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

## What M2 to M4 add

The release manifest (`deploy/manifests/<sha>.json`: image digests, both web builds, migrations, SBOMs), images pushed
by digest and signed with cosign keyless signing, the migration task with `DATABASE_MIGRATOR_URL`, `lock_timeout = 5s`
and `statement_timeout = 15min`, rolling platform-api deploys, the web upload order and `_headers.json` check, the
runner canary through PLT-07's `runner_image` setting, smoke tests, GitHub deployments, promotion of the exact
staging manifest, rollback, the drift job and the staging clean-up are steps 1 and 4 to 9 of #436. Their owner
inputs: the OIDC deploy roles per environment (OPS-02; staging's is a GitHub OIDC trust in the AWS account
`nexgile-staging`), GitHub Team for the promotion ruleset, the staging test accounts (`NEXGILE_STAGING_TEST_USERS`, on
the account server) and the test GitHub organisation for SPC-18's staging run.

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
