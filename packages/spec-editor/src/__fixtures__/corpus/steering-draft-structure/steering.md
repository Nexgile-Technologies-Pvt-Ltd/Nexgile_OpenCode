---
inclusion: always
---

# Project structure

<!-- Draft written by Nexgile Code from the project files. Edit freely: this file is included in every chat in this project. -->

## Top-level layout

- `apps/`: applications (monorepo) (1220 files)
- `docs/`: documentation (49 files)
- `infra/`: infrastructure (118 files)
- `packages/`: packages (monorepo) (4037 files)
- `scripts/`: build and maintenance scripts (96 files)

Workspace packages: `packages/*`, `apps/*`

## Tree

```
.dockerignore
.env.example
.gitattributes
.gitignore
apps/
  cli/
  cloud-runner/
  electron/
  platform-api/
  web/
bun.lock
bunfig.toml
CODE_OF_CONDUCT.md
CONTRIBUTING.md
docs/
  adr/
  artifacts.md
  audit-export.md
  ci.md
  cli.md
  cloud/
  nexgile-account.md
  opentelemetry.md
  platform-restructure-plan.md
  quality.md
  release.md
  runbooks/
  security/
  test-scenarios/
  upstream-merges.md
infra/
  .env.example
  compose.yaml
  db/
  dev/
  Dockerfile.api
  README.md
  tofu/
LICENSE
NOTICE
package.json
packages/
  app-ui/
  browser-host/
  core/
  db/
  pi-agent-server/
  platform-client/
  server/
  server-core/
  session-mcp-server/
  session-tools-core/
  shared/
  spec-editor/
  spec-model/
  ui/
PRIVACY.md
README.md
scripts/
  __tests__/
  artifact-kit-app.ts
  benchmark-artifacts.ts
  browser-tool.ts
  build-artifact-theme.ts
  build-benchmark-comparison.ts
  build-design-kit.ts
  build-lucide-icon-names.ts
  build-nexgile-site.ts
  build.ts
  check-bundle-budgets.ts
  check-i18n-coverage.ts
  check-i18n-parity.ts
  check-i18n-prefixes.ts
  check-version.ts
  cloud-dev/
  cloud-dev.ts
  decisions-report.ts
  electron-build-main.ts
  electron-build-preload.ts
  electron-build-renderer.ts
  electron-build-resources.ts
  electron-clean.ts
  electron-dev.ts
  install-app.ps1
  install-app.sh
  licenses/
  nexgile-site/
  release/
  release.ts
  run-platform-integration-tests.ts
  sort-locales.test.ts
  sort-locales.ts
  sync-artifacts-guide.ts
  test-preload.ts
  test-workflow-local.sh
  upstream-merge-check.ts
SECURITY.md
TRADEMARK.md
tsconfig.base.json
tsconfig.json
```

## Where things go

_Naming conventions, where new modules, tests and assets belong, and import rules._
