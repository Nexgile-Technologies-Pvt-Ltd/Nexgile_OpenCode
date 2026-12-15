# infra

Deployment files for the cloud products (cloud and collaborative specs). The desktop app does not use anything here.

Planned contents:

- `Dockerfile.runner`: the image of `apps/cloud-runner` (engine, agent resources, Git, Chromium for `packages/browser-host`), see [runner/README.md](runner/README.md);
- `Dockerfile.api`: the image of `apps/platform-api`;
- `compose.yaml`: a local stack (platform-api, database, one runner) for development and end-to-end tests;
- deployment manifests for the chosen hosting.

## Local development stack

`compose.yaml` holds the backing services of the local stack (PostgreSQL 16, Mailpit and
SeaweedFS as S3-compatible object storage); `.env.example` lists every variable the stack sets;
`dev/` holds its development-only helpers. Start it with `bun run cloud:dev` from the repository
root, never with `docker compose` alone: see [docs/cloud/local-stack.md](../docs/cloud/local-stack.md).
Its data and logs go to the git-ignored `.data/`, its generated secrets to `.env.local`.

## Status

- `Dockerfile.api` is in place (PLT-01); see [docs/cloud/platform-api.md](../docs/cloud/platform-api.md#image). Its
  smoke test is [`api/smoke-test.sh`](api/smoke-test.sh).
- Release rules for every image (OPS-03): [`images.json`](images.json) lists the images and their size budgets,
  [`tests/image-rules.test.ts`](tests/image-rules.test.ts) checks them (`dockerfile-rules.ts` and `image-rules.ts`),
  and `cloud-ci.yml` builds, checks and scans them on each change; [`deploy/web-env/`](deploy/web-env/) holds the
  build-time values of each environment's web build, [`deploy/environments/`](deploy/environments/) where each
  environment's release is deployed (names only) and [`deploy/promotion-checks/`](deploy/promotion-checks/README.md)
  the checks a release passes before production. See [docs/cloud/deploy.md](../docs/cloud/deploy.md).
- `Dockerfile.runner` is in place (RUN-02): the cloud runner image for linux/amd64 and linux/arm64, its smoke test, size
  record and CI workflow; see [runner/README.md](runner/README.md).
- The local development stack is in place (OPS-01): `compose.yaml`, `.env.example` and `dev/`, above.
- [`tofu/`](tofu/README.md): infrastructure as code for staging and production (OPS-02). How an environment is built and changed, who has which role, how each secret is set and rotated, and the egress addresses: [docs/cloud/infrastructure.md](../docs/cloud/infrastructure.md). Every module has its contract and a folder for each cloud D2 supports ([ADR 0002](../docs/adr/0002-runner-hosting.md)), and `envs/staging` and `envs/production` compose them; all are tested on mocked providers, and applying them waits on the accounts ([#580](https://github.com/Nexgile-Technologies-Pvt-Ltd/Nexgile_OpenCode/issues/580)). The `runner-hosts` module (OPS-11) is among them ([runner-hosting.md](../docs/cloud/runner-hosting.md)).
- `observability/` (OPS-04): the local `otel` profile's collector configuration (`collector/local.yaml`), alert rules as
  code with their promtool tests (`alerts/`), `check-alerts.ts` (owners, severities, runbooks), `scan-logs.ts` (no email,
  secret, seeded chat content or canary in log lines and spans; OPS-07 runs it over the local CI run) and `local-check.ts` (a request's span, log line and metric in the local Grafana); see
  [docs/cloud/observability.md](../docs/cloud/observability.md). The collector per environment comes with OPS-04 M2.
- [`db/bootstrap-roles.sql`](db/bootstrap-roles.sql): creates PLT-02's three database roles and the application database in a new environment before the first migration (OPS-02 step 7); passwords are set afterwards with psql's `\password`, so none is ever in a file, a command line or the server log.
- The rest is tracked in GitHub issues; see [the platform restructure plan](../docs/platform-restructure-plan.md),
  sections 5 and 7.2.
