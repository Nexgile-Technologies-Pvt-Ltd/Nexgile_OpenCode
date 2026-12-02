/**
 * Fixture repositories for scripts/__tests__/licenses-collect.test.ts and check-notices.test.ts (DSK-14).
 * A tree is written into a temporary folder by the tests: `node_modules` and `dist` cannot be committed
 * (.gitignore), so the fixture is kept as data. No network is used.
 */
import { mkdirSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export type FixtureTree = Record<string, string | object>

const MIT = (holder: string) => `MIT License\n\nCopyright (c) ${holder}\n\nPermission is hereby granted, free of charge, to any person obtaining a copy of this software.\n`

/** A small monorepo: one app, three bundled packages (plain, scoped, nested), and odd licences. */
export const REPO: FixtureTree = {
  'package.json': { name: 'fixture-root', private: true, workspaces: ['apps/*', 'packages/*'] },
  'LICENSE': 'Apache License\nVersion 2.0, January 2004\n',
  'NOTICE': 'Fixture NOTICE\n',
  'TRADEMARK.md': '# Fixture trademarks\n',
  'apps/electron/package.json': { name: '@fixture/electron', version: '1.0.0', dependencies: { 'plain-pkg': '1.0.0', '@scope/scoped': '2.0.0', 'lib-a': '1.0.0', '@fixture/shared': 'workspace:*' } },
  'apps/electron/electron-builder.yml': [
    'electronVersion: "39.2.7"',
    'files:',
    '  - dist/**/*',
    '  - "!node_modules/**/*"',
    '  - resources/helper/**/*',
    'linux:',
    '  extraResources:',
    '    - from: dist/licenses',
    '      to: licenses',
    '    - from: node_modules/resource-pkg',
    '      to: app/node_modules/resource-pkg',
    '    - from: node_modules/@tools',
    '      to: app/node_modules/@tools',
    '',
  ].join('\n'),
  'apps/electron/resources/helper/node_modules/helper-dep/package.json': { name: 'helper-dep', version: '0.1.0', license: 'BSD-3-Clause' },
  'apps/electron/resources/helper/node_modules/helper-dep/LICENSE': 'BSD 3-Clause License\nCopyright (c) helper\n',
  'packages/shared/package.json': { name: '@fixture/shared', version: '1.0.0', dependencies: { 'odd-licences': '1.0.0' } },
  'packages/shared/src/index.ts': 'export const shared = 1\n',
  'node_modules/@fixture/shared/package.json': { name: '@fixture/shared', version: '1.0.0' },
  'node_modules/plain-pkg/package.json': { name: 'plain-pkg', version: '1.2.3', license: 'MIT' },
  'node_modules/plain-pkg/LICENSE': MIT('Plain Author'),
  'node_modules/plain-pkg/index.js': 'module.exports = 1\n',
  'node_modules/@scope/scoped/package.json': { name: '@scope/scoped', version: '2.0.0', license: 'Apache-2.0' },
  'node_modules/@scope/scoped/LICENSE.txt': 'Apache License 2.0 (scoped)\n',
  'node_modules/@scope/scoped/NOTICE': 'Scoped NOTICE: includes software by Scope Inc.\n',
  'node_modules/@scope/scoped/dist/index.js': 'export default 2\n',
  'node_modules/lib-a/package.json': { name: 'lib-a', version: '1.0.0', license: 'ISC', dependencies: { 'nested-pkg': '2.0.0', 'agpl-pkg': '1.0.0' } },
  'node_modules/lib-a/LICENSE': 'ISC License\nCopyright (c) lib-a\n',
  'node_modules/lib-a/node_modules/nested-pkg/package.json': { name: 'nested-pkg', version: '2.0.0', license: 'MIT' },
  'node_modules/lib-a/node_modules/nested-pkg/LICENSE': MIT('Nested Two'),
  'node_modules/lib-a/node_modules/nested-pkg/index.js': 'module.exports = 2\n',
  'node_modules/nested-pkg/package.json': { name: 'nested-pkg', version: '1.0.0', license: 'MIT' },
  'node_modules/nested-pkg/LICENSE': MIT('Nested One'),
  'node_modules/agpl-pkg/package.json': { name: 'agpl-pkg', version: '1.0.0', license: 'AGPL-3.0' },
  'node_modules/agpl-pkg/LICENSE': 'GNU AFFERO GENERAL PUBLIC LICENSE\nVersion 3\n',
  'node_modules/agpl-pkg/index.js': 'module.exports = 3\n',
  'node_modules/odd-licences/package.json': { name: 'odd-licences', version: '1.0.0', license: 'SEE LICENSE IN README.md' },
  'node_modules/odd-licences/README.md': '# Odd\n\nUse of this package is subject to the Odd Terms.\nÜnïcødé ✓ and right-to-left: שלום\r\nEnd.\n',
  'node_modules/resource-pkg/package.json': { name: 'resource-pkg', version: '3.0.0', licenses: [{ type: 'MIT' }, { type: 'Apache-2.0' }] },
  'node_modules/resource-pkg/LICENSE-MIT': MIT('Resource'),
  'node_modules/resource-pkg/LICENSE-APACHE': 'Apache License 2.0 (resource)\n',
  'node_modules/@tools/tool-core/package.json': { name: '@tools/tool-core', version: '1.0.0', license: { type: 'MIT' } },
  'node_modules/@tools/tool-core/LICENSE': MIT('Tools'),
  'node_modules/@tools/tool-linux-x64/package.json': { name: '@tools/tool-linux-x64', version: '1.0.0', license: 'MIT' },
  'node_modules/@tools/tool-linux-x64/LICENSE': MIT('Tools binary'),
  'node_modules/electron/package.json': { name: 'electron', version: '39.2.7', license: 'MIT' },
  'node_modules/electron/LICENSE': MIT('Electron contributors'),
  'node_modules/electron/dist/LICENSE': MIT('Electron contributors'),
  'node_modules/electron/dist/LICENSES.chromium.html': '<html><body>Chromium credits</body></html>\n',
  'scripts/build/common.ts': "export const BUN_VERSION = 'bun-v1.3.10';\nexport const UV_VERSION = '0.10.6';\n",
  'scripts/licenses/binaries.json': [
    { name: 'bun', versionFrom: 'scripts/build/common.ts#BUN_VERSION', licence: 'MIT', textFile: 'scripts/licenses/texts/bun.txt', sourceUrl: 'https://github.com/oven-sh/bun' },
    { name: 'uv', versionFrom: 'scripts/build/common.ts#UV_VERSION', licence: 'MIT OR Apache-2.0', textFile: ['scripts/licenses/texts/uv-MIT', 'scripts/licenses/texts/uv-APACHE'], sourceUrl: 'https://github.com/astral-sh/uv' },
  ],
  'scripts/licenses/texts/bun.txt': 'Bun itself is MIT-licensed.\n',
  'scripts/licenses/texts/uv-MIT': MIT('Astral'),
  'scripts/licenses/texts/uv-APACHE': 'Apache License 2.0 (uv)\n',
  'scripts/licenses/policy.json': {
    status: 'Proposed',
    allow: ['MIT', 'ISC', 'Apache-2.0', 'BSD-3-Clause'],
    deny: ['AGPL-*', 'SSPL-*'],
    exceptions: [],
  },
}

/**
 * The main bundle's metafile: three packages (plain, scoped, a nested node_modules), the app's own
 * files and a workspace package, written as esbuild writes it (paths relative to the repository root).
 */
export const MAIN_META = {
  inputs: {
    'apps/electron/src/main/index.ts': { bytes: 10, imports: [] },
    'packages/shared/src/index.ts': { bytes: 10, imports: [] },
    'node_modules/plain-pkg/index.js': { bytes: 10, imports: [] },
    'node_modules/@scope/scoped/dist/index.js': { bytes: 10, imports: [] },
    'node_modules/lib-a/node_modules/nested-pkg/index.js': { bytes: 10, imports: [] },
    '(disabled):fs': { bytes: 0, imports: [] },
    '<define:process.env.X>': { bytes: 0, imports: [] },
  },
  outputs: {},
}

/**
 * The cloud entries (OPS-14), written over REPO: the platform-api (its tree has a NOTICE package, a "SEE LICENSE IN"
 * package through a workspace package, and a devDependency that never ships), the runner (with pi-agent-server and
 * the root package, whose dependency has no licence at all) and the web app (whose tree holds more than its bundle).
 */
export const CLOUD: FixtureTree = {
  'package.json': { name: 'fixture-root', private: true, workspaces: ['apps/*', 'packages/*'], dependencies: { 'sdk-pkg': '1.0.0' } },
  'apps/platform-api/package.json': { name: '@fixture/platform-api', version: '1.0.0', dependencies: { 'plain-pkg': '1.0.0', '@scope/scoped': '2.0.0', '@fixture/core': 'workspace:*' }, devDependencies: { 'dev-only': '1.0.0' } },
  // Not linked into node_modules: found as a workspace package
  'packages/core/package.json': { name: '@fixture/core', version: '1.0.0', dependencies: { 'odd-licences': '1.0.0' }, devDependencies: { 'dev-only': '1.0.0' } },
  'apps/cloud-runner/package.json': { name: '@fixture/cloud-runner', version: '1.0.0', dependencies: { 'plain-pkg': '1.0.0', '@fixture/pi-agent-server': 'workspace:*' } },
  'packages/pi-agent-server/package.json': { name: '@fixture/pi-agent-server', version: '1.0.0', dependencies: { 'no-licence': '1.0.0' } },
  'apps/web/package.json': { name: '@fixture/web', version: '1.0.0', dependencies: { 'plain-pkg': '1.0.0', '@scope/scoped': '2.0.0', 'lib-a': '1.0.0' } },
  'apps/web/src/main.tsx': 'export {}\n',
  'node_modules/dev-only/package.json': { name: 'dev-only', version: '1.0.0', license: 'AGPL-3.0' },
  'node_modules/no-licence/package.json': { name: 'no-licence', version: '0.0.1' },
  'node_modules/no-licence/index.js': 'module.exports = 0\n',
  'node_modules/sdk-pkg/package.json': { name: 'sdk-pkg', version: '0.3.0', license: 'SEE LICENSE IN LICENSE.md' },
  'node_modules/sdk-pkg/LICENSE.md': 'Use of this SDK is governed by the Commercial Terms of Service.\n',
}

/** The web bundle: two of the tree's packages and a nested copy, not lib-a itself nor agpl-pkg (Rollup ids are absolute). */
export const WEB_BUNDLE_FILES = [
  'apps/web/src/main.tsx',
  'node_modules/plain-pkg/index.js',
  'node_modules/lib-a/node_modules/nested-pkg/index.js',
]

export function writeTree(base: string, tree: FixtureTree): void {
  for (const [path, content] of Object.entries(tree)) {
    const file = join(base, ...path.split('/'))
    mkdirSync(dirname(file), { recursive: true })
    writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content, null, 2) + '\n')
  }
}
