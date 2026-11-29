# infra

Deployment files for the cloud products (cloud and collaborative specs). The desktop app does not use anything here.

Planned contents:

- `Dockerfile.runner`: the image of `apps/cloud-runner` (engine, agent resources, Git, Chromium for `packages/browser-host`);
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

- `Dockerfile.api` is in place (PLT-01); see [docs/cloud/platform-api.md](../docs/cloud/platform-api.md#image).
- The local development stack is in place (OPS-01): `compose.yaml`, `.env.example` and `dev/`, above.
- The rest is tracked in GitHub issues; see [the platform restructure plan](../docs/platform-restructure-plan.md),
  sections 5 and 7.2.
