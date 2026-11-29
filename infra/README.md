# infra

Deployment files for the cloud products (cloud and collaborative specs). The desktop app does not use anything here.

Planned contents:

- `Dockerfile.runner`: the image of `apps/cloud-runner` (engine, agent resources, Git, Chromium for `packages/browser-host`);
- `Dockerfile.api`: the image of `apps/platform-api`;
- `compose.yaml`: a local stack (platform-api, database, one runner) for development and end-to-end tests;
- deployment manifests for the chosen hosting.

## Status

- `Dockerfile.api` is in place (PLT-01); see [docs/cloud/platform-api.md](../docs/cloud/platform-api.md#image).
- The rest is tracked in GitHub issues; see [the platform restructure plan](../docs/platform-restructure-plan.md),
  sections 5 and 7.2.
