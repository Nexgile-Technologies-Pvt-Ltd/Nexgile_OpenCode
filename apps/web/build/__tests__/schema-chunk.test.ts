/** The schemas that every page loads are one file; one that a page calls later stays out of it. */
import { afterAll, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { build } from 'vite'
import { SHELL_SCHEMAS_CHUNK, SHELL_SCHEMAS_GROUP } from '../schema-chunk'

const dir = realpathSync(mkdtempSync(join(tmpdir(), 'schema-chunk-')))
afterAll(() => rmSync(dir, { recursive: true, force: true }))

test('a built page: one file with the schemas of the first page, also of those that a later page needs too', async () => {
  const files: Record<string, string> = {
    'apps/web/src/main.ts': "import { me } from '../../../packages/platform-client/src/schemas/me'\nconsole.log(me, [() => import('./one'), () => import('../../../packages/platform-client/src/schemas/specs')])\n",
    'apps/web/src/one.ts': "import { me } from '../../../packages/platform-client/src/schemas/me'\nimport { roles } from '../../../packages/platform-client/src/schemas/roles'\nexport default [me, roles]\n",
    'packages/platform-client/src/schemas/me.ts': "import { roles } from './roles'\nexport const me = { is: 'the-me-schema', roles }\n",
    'packages/platform-client/src/schemas/roles.ts': "export const roles = { is: 'the-roles-schema' }\n",
    'packages/platform-client/src/schemas/specs.ts': "import { roles } from './roles'\nexport const specs = { is: 'the-specs-schema', roles }\n",
  }
  for (const [file, text] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, file)), { recursive: true })
    writeFileSync(join(dir, file), text)
  }
  const outDir = join(dir, 'dist')
  await build({
    root: join(dir, 'apps/web/src'),
    configFile: false,
    logLevel: 'silent',
    build: { outDir, minify: false, modulePreload: false, rollupOptions: { input: join(dir, 'apps/web/src/main.ts'), output: { codeSplitting: { groups: [SHELL_SCHEMAS_GROUP] }, entryFileNames: '[name].mjs', chunkFileNames: '[name].mjs' } } },
  })
  const holds = Object.fromEntries(readdirSync(outDir).filter((name) => name.endsWith('.mjs')).map((name) => [name, [...readFileSync(join(outDir, name), 'utf8').matchAll(/is: "the-(\w+)-schema"/g)].map((match) => match[1]).sort()]))
  expect(holds[`${SHELL_SCHEMAS_CHUNK}.mjs`]).toEqual(['me', 'roles'])
  expect(holds['specs.mjs']).toEqual(['specs'])
  expect(Object.values(holds).flat().sort()).toEqual(['me', 'roles', 'specs'])
}, 60_000)
