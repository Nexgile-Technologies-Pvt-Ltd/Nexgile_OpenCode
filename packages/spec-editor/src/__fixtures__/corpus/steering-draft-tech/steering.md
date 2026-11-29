---
inclusion: always
---

# Technology

<!-- Draft written by Nexgile Code from the project files. Edit freely: this file is included in every chat in this project. -->

## Stack

- Languages: TypeScript (4773 files), JavaScript (44 files), Python (17 files), Shell (5 files), SQL (5 files), PowerShell (4 files)
- Frameworks and libraries: ESLint, Electron, GraphQL, Jotai, Playwright, React, Tailwind CSS, TypeScript compiler, Vite, Zod, esbuild
- Package manager / build tool: bun
- Project files: package.json, tsconfig.json, .github

## Commands

- `test` (package.json): `bun test && for f in $(find . -name '*.isolated.ts' -not -path './node_modules/*'); do bun test "$f" || exit 1; done`
- `typecheck` (package.json): `bun run typecheck:shared`
- `typecheck:shared` (package.json): `cd packages/shared && bun run tsc --noEmit`
- `typecheck:all` (package.json): `cd packages/core && bun run tsc --noEmit && cd ../shared && bun run tsc --noEmit && cd ../server-core && bun run tsc --noEmit && cd ../server && bun run tsc --noEmit && cd ../session-tools-core && bun run tsc --noEmit && cd ../pi-agent-server && bun run typecheck && cd ../../apps/electron && bun run typecheck && cd ../../packages/app-ui && bun run typecheck && cd ../ui && bun run tsc --noEmit && cd ../.. && bun run typecheck:platform && bun run typecheck:pages-worker && bun run typecheck:e2e`
- `typecheck:electron` (package.json): `cd apps/electron && bun run typecheck`
- `typecheck:app-ui` (package.json): `cd packages/app-ui && bun run typecheck`
- `typecheck:platform` (package.json): `cd apps/web && bun run typecheck && cd ../cloud-runner && bun run typecheck && cd ../platform-api && bun run typecheck && cd ../../packages/browser-host && bun run typecheck && cd ../platform-client && bun run typecheck && cd ../db && bun run typecheck && cd ../spec-model && bun run typecheck`
- `typecheck:e2e` (package.json): `tsc --noEmit -p apps/electron/e2e/tsconfig.json`
- `typecheck:pages-worker` (package.json): `if [ -d workers/pages ]; then cd workers/pages && bun run typecheck; else echo 'workers/pages not present (OSS export) - skipping'; fi`
- `test:shared:llm-connections` (package.json): `cd packages/shared && bun test tests/llm-connections.test.ts`
- `test:shared:models-pi` (package.json): `cd packages/shared && bun test tests/models-pi.test.ts`
- `test:shared:config` (package.json): `cd packages/shared && bun test src/config/__tests__/llm-connections.test.ts src/config/__tests__/storage-migrations.test.ts src/config/__tests__/storage-startup-migration.test.ts src/config/__tests__/default-thinking-level.test.ts`
- `test:shared:all` (package.json): `bun run test:shared:llm-connections && bun run test:shared:models-pi && bun run test:shared:config`
- `test:e2e` (package.json): `playwright test --config apps/electron/e2e/playwright.config.ts`
- `test:doc-tools` (package.json): `python3 -m unittest apps.electron.resources.scripts.tests.test_pdf_tool_smoke apps.electron.resources.scripts.tests.test_xlsx_tool_smoke apps.electron.resources.scripts.tests.test_docx_tool_smoke apps.electron.resources.scripts.tests.test_pptx_tool_smoke apps.electron.resources.scripts.tests.test_img_tool_smoke apps.electron.resources.scripts.tests.test_ical_tool_smoke apps.electron.resources.scripts.tests.test_doc_diff_smoke apps.electron.resources.scripts.tests.test_markitdown_smoke`

## Conventions

_Coding style, testing expectations and libraries to prefer or avoid._
