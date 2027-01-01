/**
 * AFD-2 (ADR 0033): the folders of the agent plan import only what scripts/ci/agent-packages-scope.ts allows, so that the Runtime at a
 * customer never loads the coding agent. First the repository, then made-up ones, where each case breaks one rule.
 */
import { afterEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { builtInto, INNER_RULES, isTest, posixPath, readFile, RULES, scopeProblems, SELF_CONTAINED, splitName, type ScopeOptions } from '../ci/agent-packages-scope'

const ROOT = resolve(import.meta.dir, '..', '..')
const roots: string[] = []
afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true })
})

const manifest = (name: string, more: object = {}) => JSON.stringify({ name, version: '1.0.0', exports: { '.': './src/index.ts', './*': './src/*/index.ts' }, ...more })
const uses = (...names: string[]) => Object.fromEntries(names.map(name => [name, 'workspace:*']))

/** A small repository with the six folders, in which every rule holds. */
const SOUND: Record<string, string> = {
  'package.json': JSON.stringify({ name: 'made-up', workspaces: ['packages/*', 'apps/*'] }),
  'packages/agent-spec/package.json': manifest('@nexgile/agent-spec', { dependencies: { zod: '4.6.7' } }),
  'packages/agent-spec/src/index.ts': "import { z } from 'zod'\nexport const schema = z.string()\n",
  'packages/agent-ontology/package.json': manifest('@nexgile/agent-ontology', { dependencies: uses('@nexgile/agent-spec') }),
  'packages/agent-ontology/src/index.ts': "export { schema } from '@nexgile/agent-spec'\n",
  'packages/data-across/package.json': manifest('@nexgile/data-across', { dependencies: uses('@nexgile/agent-spec') }),
  'packages/data-across/src/index.ts': "export { schema } from '@nexgile/agent-spec'\n",
  'packages/agent-connectors/package.json': manifest('@nexgile/agent-connectors', { dependencies: uses('@nexgile/agent-spec') }),
  'packages/agent-connectors/src/index.ts': "export { schema } from '@nexgile/agent-spec'\n",
  'packages/agent-picture/package.json': manifest('@nexgile/agent-picture', { dependencies: uses('@nexgile/agent-spec') }),
  'packages/agent-picture/src/index.ts': "export { schema } from '@nexgile/agent-spec'\n",
  'packages/agent-runtime/package.json': manifest('@nexgile/agent-runtime', { dependencies: uses('@nexgile/agent-spec', '@nexgile/db') }),
  'packages/agent-runtime/src/index.ts': "import { SQL } from 'bun'\nimport { connect } from '@nexgile/db'\nexport const open = () => connect(SQL)\n",
  'packages/agent-runtime/src/__tests__/a.test.ts': "import { test } from 'bun:test'\nimport { readFileSync } from 'node:fs'\nimport { company } from '../../../../infra/acceptance/company.ts'\nimport { start } from '../../../../infra/dev/fake.ts'\ntest('a', () => { start(readFileSync, company) })\n",
  'packages/adk/package.json': manifest('@nexgile/adk', { dependencies: uses('@nexgile/agent-spec') }),
  'packages/adk/src/index.ts': "import { readFileSync } from 'node:fs'\nexport { schema } from '@nexgile/agent-spec'\nexport const read = () => readFileSync(process.argv[2]!)\n",
  'apps/agent-runtime/package.json': manifest('@nexgile/agent-runtime-server', { dependencies: uses('@nexgile/agent-runtime') }),
  'apps/agent-runtime/src/main.ts': "import manifest from '../package.json'\nimport { open } from '@nexgile/agent-runtime'\nopen()\nconsole.log(manifest.version)\n",
  'apps/agent-console/package.json': manifest('@nexgile/agent-console', { dependencies: { react: '18.3.1' }, devDependencies: uses('@nexgile/agent-runtime', '@nexgile/ui') }),
  'apps/agent-console/src/main.tsx': "import { createElement } from 'react'\nimport type { open } from '@nexgile/agent-runtime'\nimport './index.css'\nexport const page = (_: typeof open) => createElement('main')\n",
  'apps/agent-console/src/index.css': "/* @import '@nexgile/shared'; */\n@import '@nexgile/ui/tokens.css';\n",
  'packages/db/package.json': JSON.stringify({ name: '@nexgile/db', version: '1.0.0', main: 'src/index.ts', dependencies: uses('@nexgile/redaction') }),
  'packages/db/src/index.ts': "import { hide } from '@nexgile/redaction'\nexport { connect } from './connect.ts'\nexport { hide }\n",
  'packages/db/src/connect.ts': 'export const connect = (sql: unknown) => sql\n',
  'packages/redaction/package.json': manifest('@nexgile/redaction'),
  'packages/redaction/src/index.ts': 'export const hide = (text: string) => text\n',
  'packages/ui/package.json': JSON.stringify({ name: '@nexgile/ui', version: '1.0.0', exports: { '.': './src/index.ts', './tokens.css': './src/tokens.css' }, dependencies: uses('@nexgile/shared') }),
  'packages/ui/src/index.ts': "export { session } from '@nexgile/shared'\n",
  'packages/ui/src/tokens.css': ':root { --a: 1px }\n',
  'packages/shared/package.json': manifest('@nexgile/shared', { dependencies: { '@anthropic-ai/claude-agent-sdk': '0.3.0' } }),
  'packages/shared/src/index.ts': 'export const session = 1\n',
  'infra/acceptance/company.ts': 'export const company = {}\n',
  'infra/dev/fake.ts': 'export const start = (..._: unknown[]) => {}\n',
  'node_modules/zod/package.json': '{"name":"zod","version":"4.6.7"}',
  'node_modules/react/package.json': '{"name":"react","version":"18.3.1"}',
  'node_modules/@anthropic-ai/claude-agent-sdk/package.json': '{"name":"@anthropic-ai/claude-agent-sdk","version":"0.3.0"}',
}

/** What is wrong in the sound repository with these files changed or added. */
function problemsWith(files: Record<string, string>, options?: ScopeOptions): string[] {
  const root = mkdtempSync(join(tmpdir(), 'agent-scope-'))
  roots.push(root)
  for (const [path, text] of Object.entries({ ...SOUND, ...files })) {
    mkdirSync(dirname(join(root, path)), { recursive: true })
    writeFileSync(join(root, path), text)
  }
  return scopeProblems(root, { inner: [], selfContained: [], ...options })
}

const RUNTIME_MAY = 'packages/agent-runtime may import only @nexgile/agent-spec, @nexgile/agent-ontology, @nexgile/agent-connectors, @nexgile/data-across, @nexgile/db, @nexgile/diagram-source, @nexgile/document-systems, @nexgile/file-readers, @nexgile/protect, @nexgile/redaction, @nexgile/sheet-cells, @nexgile/text-recognition, @nexgile/text-vectors'
const SPEC_MAY = 'packages/agent-spec may import nothing of this repository'

describe('the repository', () => {
  // it reads every file of the plan's folders: 3 seconds alone, and more beside other checks
  test('every folder of the agent plan imports only what it may', () => {
    expect(scopeProblems(ROOT)).toEqual([])
  }, 60_000)

  test('the folders have their row, and the paths of the inner borders are spelled like the folders of the plan', () => {
    expect(Object.keys(RULES).sort()).toEqual(['apps/agent-console', 'apps/agent-runtime', 'packages/adk', 'packages/agent-connectors', 'packages/agent-ontology', 'packages/agent-picture', 'packages/agent-runtime', 'packages/agent-spec', 'packages/data-across'])
    for (const { what, by } of INNER_RULES) for (const path of [what, ...by].filter(one => /^(?:packages|apps)\//.test(one))) expect(existsSync(join(ROOT, path.split('/').slice(0, 3).join('/')))).toBe(true)
    for (const { path } of SELF_CONTAINED) expect(existsSync(join(ROOT, path))).toBe(true)
  })

  test('no package of the desktop, the cloud or Specs depends on a new one, so none of them gets larger', () => {
    const folders = new Set(Object.keys(RULES))
    const names = [...folders].map(folder => (JSON.parse(readFileSync(join(ROOT, folder, 'package.json'), 'utf8')) as { name: string }).name)
    const root = JSON.parse(readFileSync(join(ROOT, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
    expect(Object.keys({ ...root.dependencies, ...root.devDependencies }).filter(name => names.includes(name))).toEqual([])
    for (const folder of ['apps/electron', 'apps/test-client', 'apps/cloud-runner', 'packages/shared', 'packages/server-core', 'packages/server', 'packages/app-ui', 'packages/ui', 'packages/core', 'packages/db']) {
      const { dependencies, devDependencies, peerDependencies, optionalDependencies } = JSON.parse(readFileSync(join(ROOT, folder, 'package.json'), 'utf8')) as Record<string, Record<string, string> | undefined>
      expect({ folder, takes: Object.keys({ ...dependencies, ...devDependencies, ...peerDependencies, ...optionalDependencies }).filter(name => names.includes(name)) }).toEqual({ folder, takes: [] })
    }
  })
})

describe('made-up repositories', () => {
  test('a sound one has no problem', () => {
    expect(problemsWith({})).toEqual([])
  })

  test('an import of a forbidden package names the file, the line and the rule', () => {
    expect(problemsWith({ 'packages/agent-runtime/src/run.ts': "// a note\n\nimport { session } from '@nexgile/shared'\nexport { session }\n" })).toEqual([
      `packages/agent-runtime/src/run.ts:3: imports "@nexgile/shared", but ${RUNTIME_MAY}`,
    ])
  })

  test('the same import two packages away is found, with the way to it', () => {
    expect(problemsWith({ 'packages/redaction/src/index.ts': "import { session } from '@nexgile/shared/deep'\nexport const hide = () => session\n" })).toEqual([
      'apps/agent-runtime/src/main.ts:2 > packages/agent-runtime/src/index.ts:2 > packages/db/src/index.ts:1 > packages/redaction/src/index.ts:1: imports "@nexgile/shared/deep", but apps/agent-runtime may import only @nexgile/agent-spec, @nexgile/agent-ontology, @nexgile/agent-connectors, @nexgile/agent-runtime, @nexgile/adk, @nexgile/data-across, @nexgile/db, @nexgile/diagram-source, @nexgile/document-systems, @nexgile/file-readers, @nexgile/protect, @nexgile/redaction, @nexgile/sheet-cells, @nexgile/text-recognition, @nexgile/text-vectors',
      `packages/agent-runtime/src/index.ts:2 > packages/db/src/index.ts:1 > packages/redaction/src/index.ts:1: imports "@nexgile/shared/deep", but ${RUNTIME_MAY}`,
    ])
  })

  test('import type is refused too, in each of its forms', () => {
    const text = "import type { A } from '@nexgile/shared'\nexport type { B } from '@nexgile/shared'\nexport type C = import('@nexgile/shared').C\nexport type { A }\n"
    expect(problemsWith({ 'packages/agent-spec/src/types.ts': text })).toEqual([1, 2, 3].map(line => `packages/agent-spec/src/types.ts:${line}: imports the types of "@nexgile/shared", but ${SPEC_MAY}`))
  })

  test('the console takes types of the Runtime, and nothing else of it', () => {
    const console = (text: string) => problemsWith({ 'apps/agent-console/src/a.ts': text })
    expect(console("import type { open } from '@nexgile/agent-runtime'\nexport type Open = typeof open\n")).toEqual([])
    const may = 'apps/agent-console may import only @nexgile/agent-spec, @nexgile/agent-connectors, @nexgile/agent-picture, @nexgile/ui, types of @nexgile/agent-runtime'
    // With this repository's compiler settings, `import { type a }` still loads the module
    for (const statement of ["import { open } from '@nexgile/agent-runtime'", "import { type open } from '@nexgile/agent-runtime'", "import '@nexgile/agent-runtime'"]) expect(console(`${statement}\n`)).toEqual([`apps/agent-console/src/a.ts:1: imports "@nexgile/agent-runtime", but ${may}`])
  })

  test('the console takes a file of @nexgile/ui that reaches nothing forbidden, not its index, and names it only in devDependencies', () => {
    expect(problemsWith({ 'apps/agent-console/src/a.ts': "import { session } from '@nexgile/ui'\nexport { session }\n" })).toEqual([
      'apps/agent-console/src/a.ts:1 > packages/ui/src/index.ts:1: imports "@nexgile/shared", but apps/agent-console may import only @nexgile/agent-spec, @nexgile/agent-connectors, @nexgile/agent-picture, @nexgile/ui, types of @nexgile/agent-runtime',
    ])
    const [first] = problemsWith({ 'apps/agent-console/package.json': manifest('@nexgile/agent-console', { dependencies: { react: '18.3.1', ...uses('@nexgile/ui') } }) })
    expect(first).toBe('apps/agent-console/package.json: brings @anthropic-ai/claude-agent-sdk, a coding agent (@nexgile/agent-console > @nexgile/ui > @nexgile/shared > @anthropic-ai/claude-agent-sdk)')
  })

  test('a style sheet is read too, without its comments', () => {
    expect(problemsWith({ 'apps/agent-console/src/index.css': "/* one\n two */\n@import url('@nexgile/shared/a.css');\n" })).toEqual([
      'apps/agent-console/src/index.css:3: imports "@nexgile/shared/a.css", but apps/agent-console may import only @nexgile/agent-spec, @nexgile/agent-connectors, @nexgile/agent-picture, @nexgile/ui, types of @nexgile/agent-runtime',
    ])
  })

  test('a dynamic import is followed when its name is a constant, and refused when it is not', () => {
    const text = [
      "await import('@nexgile/shared')",
      'await import(`@nexgile/shared`)',
      "const name = '@nexgile/' + 'shared'",
      'await import(name)',
      'await import(`@nexgile/${name}`)',
      'require(name)',
      "import { createRequire } from 'node:module'",
      'createRequire(import.meta.url)(name)',
    ].join('\n')
    const at = 'packages/agent-runtime/src/load.ts'
    const nobody = 'the name is not a constant, so nobody can tell what it loads'
    expect(problemsWith({ [at]: text })).toEqual([
      `${at}:1: imports "@nexgile/shared", but ${RUNTIME_MAY}`,
      `${at}:2: imports "@nexgile/shared", but ${RUNTIME_MAY}`,
      `${at}:4: import(name): ${nobody}`,
      `${at}:5: import(\`@nexgile/\${name}\`): ${nobody}`,
      `${at}:6: require(name): ${nobody}`,
      `${at}:8: createRequire(import.meta.url): ${nobody}`,
    ])
  })

  test('a path around the name of a package is refused, also to an allowed one, with a backslash, from a worker and from a reference', () => {
    const at = 'packages/agent-runtime/src/around.ts'
    const out = `a path out of packages/agent-runtime. Import a package by its name; ${RUNTIME_MAY}`
    const text = ["import '../../shared/src/index.ts'", "import '../../db/src/index.ts'", "import '..\\\\..\\\\shared\\\\src\\\\index.ts'", "new Worker(new URL('../../shared/src/index.ts', import.meta.url))", "export * from '../../../infra/dev/fake.ts'", "import '../../../infra/acceptance/company.ts'"].join('\n')
    expect(problemsWith({ [at]: text })).toEqual([
      `${at}:1: imports "../../shared/src/index.ts", ${out}`,
      `${at}:2: imports "../../db/src/index.ts", ${out}`,
      `${at}:3: imports "..\\\\..\\\\shared\\\\src\\\\index.ts", ${out}`,
      `${at}:4: imports "../../shared/src/index.ts", ${out}`,
      `${at}:5: imports "../../../infra/dev/fake.ts", ${out}`,
      `${at}:6: imports "../../../infra/acceptance/company.ts", ${out}`,
    ])
    expect(problemsWith({ [at]: '/// <reference path="../../shared/src/index.ts" />\nexport {}\n' })).toEqual([`${at}:1: imports the types of "../../shared/src/index.ts", ${out}`])
    // From a package on the way, too
    expect(problemsWith({ 'packages/db/src/connect.ts': "import '../../shared/src/index.ts'\nexport const connect = 1\n" })).toContain(
      `packages/agent-runtime/src/index.ts:2 > packages/db/src/index.ts:2 > packages/db/src/connect.ts:1: imports "../../shared/src/index.ts", a path out of packages/db. Import a package by its name; ${RUNTIME_MAY}`,
    )
  })

  test('a comment and a text that look like an import are none', () => {
    expect(problemsWith({ 'packages/agent-spec/src/words.ts': "// import '@nexgile/shared'\nexport const text = \"import '@nexgile/shared'\"\n/** `await import(name)` */\nexport const other = `require('@nexgile/shared')`\n" })).toEqual([])
  })

  test('the pure packages run without Bun and Node.js, and the kit without Bun; their tests and measurements may use both', () => {
    const at = 'packages/agent-spec/src/a.ts'
    const without = (program: string) => `but packages/agent-spec has to run without ${program}`
    expect(problemsWith({ [at]: "import 'node:fs'\nimport 'path/posix'\nimport 'bun'\nimport { test } from 'bun:test'\nBun.version\nprocess.env.HOME\nglobalThis.Buffer.from('')\n" })).toEqual([
      `${at}:1: imports "node:fs", ${without('Node.js')}`,
      `${at}:2: imports "path/posix", ${without('Node.js')}`,
      `${at}:3: imports "bun", ${without('Bun')}`,
      `${at}:4: imports "bun:test", ${without('Bun')}`,
      `${at}:5: uses Bun, ${without('Bun')}`,
      `${at}:6: uses process, ${without('Node.js')}`,
      `${at}:7: uses Buffer, ${without('Node.js')}`,
    ])
    expect(problemsWith({ 'packages/adk/src/b.ts': "import 'node:fs'\nimport 'bun:sqlite'\n" })).toEqual(['packages/adk/src/b.ts:2: imports "bun:sqlite", but packages/adk has to run without Bun'])
    const free = "import 'bun:test'\nimport 'node:fs'\nBun.version\n"
    expect(problemsWith({ 'packages/agent-spec/src/__tests__/a.test.ts': free, 'packages/agent-spec/src/x.test.ts': free, 'packages/agent-ontology/bench/run.ts': free })).toEqual([])
    // A name of its own that is spelled like a global one
    expect(problemsWith({ [at]: 'export function run(process: { id: string }) {\n  return process.id\n}\n' })).toEqual([])
  })

  test('the program does not load a test or what lies beside src, and not what is not there', () => {
    const at = 'packages/agent-runtime/src/b.ts'
    expect(problemsWith({ [at]: "import '../bench/run.ts'\nimport './__tests__/helper.ts'\nimport './gone.ts'\nimport '@nexgile/agent-spec/gone'\nimport '@nexgile/gone'\n", 'packages/agent-runtime/bench/run.ts': '', 'packages/agent-runtime/src/__tests__/helper.ts': '' })).toEqual([
      `${at}:1: imports "../bench/run.ts", which is a test or lies beside src, so it is not part of the program`,
      `${at}:2: imports "./__tests__/helper.ts", which is a test or lies beside src, so it is not part of the program`,
      `${at}:3: imports "./gone.ts", which is not there`,
      `${at}:4: imports "@nexgile/agent-spec/gone", which is not there`,
      `${at}:5: imports "@nexgile/gone", which is not a package of this repository`,
    ])
  })

  test('a package of npm has to stand in the dependencies, and a model is reached only through Pi', () => {
    const at = 'packages/agent-runtime/src/c.ts'
    expect(problemsWith({ [at]: "import 'zod/v4'\nimport 'openai'\nimport type { Tool } from '@anthropic-ai/sdk/resources'\nimport '@earendil-works/pi-coding-agent'\nexport type { Tool }\n" })).toEqual([
      `${at}:1: imports "zod/v4", which is not in the dependencies of packages/agent-runtime/package.json`,
      `${at}:2: imports "openai", but packages/agent-runtime reaches a model only through @earendil-works/pi-ai`,
      `${at}:3: imports the types of "@anthropic-ai/sdk/resources", but packages/agent-runtime reaches a model only through @earendil-works/pi-ai`,
      `${at}:4: imports "@earendil-works/pi-coding-agent", but packages/agent-runtime reaches a model only through @earendil-works/pi-ai`,
    ])
  })
})

describe('what package.json brings', () => {
  const runtime = (dependencies: Record<string, string>, more: object = {}) => ({ 'packages/agent-runtime/package.json': manifest('@nexgile/agent-runtime', { dependencies: { ...uses('@nexgile/agent-spec', '@nexgile/db'), ...dependencies }, ...more }) })

  test('a forbidden package of this repository, in each list, and two packages away, although nothing imports it', () => {
    expect(problemsWith(runtime(uses('@nexgile/shared')))).toContain(`packages/agent-runtime/package.json: depends on @nexgile/shared, but ${RUNTIME_MAY}`)
    expect(problemsWith(runtime({}, { devDependencies: uses('@nexgile/shared') }))).toEqual([`packages/agent-runtime/package.json: has @nexgile/shared in devDependencies, but ${RUNTIME_MAY}`])
    expect(problemsWith({ 'packages/redaction/package.json': manifest('@nexgile/redaction', { dependencies: uses('@nexgile/shared') }) })).toContain(
      `packages/agent-runtime/package.json > packages/db/package.json > packages/redaction/package.json: depends on @nexgile/shared, but ${RUNTIME_MAY}`,
    )
  })

  test('a file of an installed package that nobody imports yet', () => {
    expect(problemsWith({ 'packages/db/src/jobs.ts': "import { session } from '@nexgile/shared'\nexport { session }\n" })).toContain(
      `packages/agent-runtime/package.json > packages/db/src/jobs.ts:1: imports "@nexgile/shared", but ${RUNTIME_MAY}`,
    )
  })

  test('a package of npm that itself brings a coding agent is found in what is installed, not by its name', () => {
    const files = {
      ...runtime({ 'harmless-helper': '1.0.0' }),
      'node_modules/harmless-helper/package.json': '{"name":"harmless-helper","version":"1.0.0","dependencies":{"@earendil-works/pi-coding-agent":"1.11.0"}}',
      'node_modules/@earendil-works/pi-coding-agent/package.json': '{"name":"@earendil-works/pi-coding-agent","version":"1.11.0"}',
    }
    expect(problemsWith(files)).toEqual([
      'apps/agent-runtime/package.json: brings @earendil-works/pi-coding-agent, a coding agent (@nexgile/agent-runtime-server > @nexgile/agent-runtime > harmless-helper > @earendil-works/pi-coding-agent)',
      'packages/agent-runtime/package.json: brings @earendil-works/pi-coding-agent, a coding agent (@nexgile/agent-runtime > harmless-helper > @earendil-works/pi-coding-agent)',
    ])
  })

  test('the packages of vendors come through Pi, and not beside it', () => {
    const pi = {
      'node_modules/@earendil-works/pi-ai/package.json': '{"name":"@earendil-works/pi-ai","version":"1.11.0","dependencies":{"openai":"7.0.0"}}',
      'node_modules/openai/package.json': '{"name":"openai","version":"7.0.0"}',
      'node_modules/wrapper/package.json': '{"name":"wrapper","version":"1.0.0","dependencies":{"openai":"7.0.0"}}',
    }
    expect(problemsWith({ ...runtime({ '@earendil-works/pi-ai': '1.11.0' }), ...pi })).toEqual([])
    expect(problemsWith({ ...runtime({ '@earendil-works/pi-ai': '1.11.0', wrapper: '1.0.0' }), ...pi })).toContain(
      'packages/agent-runtime/package.json: brings openai, a package of a model vendor, not through @earendil-works/pi-ai (@nexgile/agent-runtime > wrapper > openai)',
    )
  })

  test('the coding agent of this repository would be found, whatever brings it', () => {
    // The real packages: this is what the Runtime would get with the package that runs Pi for the desktop
    const problems = scopeProblems(ROOT, { rules: { 'packages/pi-agent-server': { may: [] } }, inner: [], selfContained: [] })
    expect(problems).toContain('packages/pi-agent-server/package.json: brings @earendil-works/pi-coding-agent, a coding agent (@nexgile/pi-agent-server > @earendil-works/pi-coding-agent)')
  })
})

describe('borders within the Runtime', () => {
  const connectors = 'packages/agent-runtime/src/connectors'
  const files = { [`${connectors}/http/index.ts`]: "import '../shared.ts'\n", [`${connectors}/shared.ts`]: '' }

  test('only the gateway and the program import a connector, by its path or by its name', () => {
    const inner = INNER_RULES.filter(({ what }) => what === connectors)
    expect(inner).toHaveLength(1)
    const statement = "import '@nexgile/agent-runtime/connectors/http'\n"
    expect(problemsWith({ ...files, 'packages/agent-runtime/src/gateway/index.ts': "import '../connectors/http/index.ts'\n", 'apps/agent-runtime/src/parts.ts': statement, 'packages/agent-runtime/src/other/__tests__/a.test.ts': statement }, { inner })).toEqual([])
    const why = `but only the gateway calls a business system. Only packages/agent-runtime/src/gateway and apps/agent-runtime/src may import ${connectors}`
    expect(problemsWith({ ...files, 'packages/agent-runtime/src/agent-step/index.ts': `import '../connectors/http/index.ts'\n${statement}` }, { inner })).toEqual([
      `packages/agent-runtime/src/agent-step/index.ts:1: imports "../connectors/http/index.ts", ${why}`,
      `packages/agent-runtime/src/agent-step/index.ts:2: imports "@nexgile/agent-runtime/connectors/http", ${why}`,
    ])
    // of the memory services two files may, and not the ones beside them
    const memory = 'packages/agent-runtime/src/agent-memory/service'
    expect(problemsWith({ ...files, [`${memory}/http.ts`]: statement, [`${memory}/mcp/server.ts`]: statement, [`${memory}/mcp/door.ts`]: statement }, { inner })).toEqual([
      `${memory}/mcp/door.ts:1: imports "@nexgile/agent-runtime/connectors/http", ${why}`,
    ])
  })

  test('a test double does not get into the Runtime, but the tests may use it', () => {
    const testing = 'packages/agent-runtime/src/testing'
    const inner = INNER_RULES.filter(({ what }) => what === testing)
    expect(inner).toHaveLength(1)
    const statement = "import '@nexgile/agent-runtime/testing'\n"
    const doubles = { [`${testing}/index.ts`]: "import './clock.ts'\n", [`${testing}/clock.ts`]: '' }
    expect(problemsWith({ ...doubles, 'packages/agent-runtime/src/other/__tests__/a.test.ts': statement }, { inner })).toEqual([])
    expect(problemsWith({ ...doubles, 'apps/agent-runtime/src/parts.ts': statement }, { inner })).toEqual([
      `apps/agent-runtime/src/parts.ts:1: imports "@nexgile/agent-runtime/testing", but a double must not get into the Runtime. Only tests may import ${testing}`,
    ])
  })

  test('a library of npm can be kept to one folder', () => {
    const inner = [{ what: 'zod', by: ['packages/agent-spec/src/schema'], why: 'schemas lie in one folder' }]
    expect(problemsWith({ 'packages/agent-spec/src/schema/index.ts': "import 'zod/mini'\n" }, { inner })).toEqual(['packages/agent-spec/src/index.ts:1: imports "zod", but schemas lie in one folder. Only packages/agent-spec/src/schema may import zod'])
  })

  test('code that stands for itself imports its own files and what is named', () => {
    const path = 'packages/agent-runtime/src/interpreter/next.ts'
    const text = "import '../clock.ts'\nimport 'node:fs'\nimport { schema } from '@nexgile/agent-spec'\nexport { schema }\n"
    const all = { [path]: text, 'packages/agent-runtime/src/clock.ts': '' }
    expect(problemsWith(all, { selfContained: [{ path, may: ['@nexgile/agent-spec'], why: 'it only computes' }] })).toEqual([
      `${path}:1: imports "../clock.ts", but it only computes. Beside its own files, ${path} may import only @nexgile/agent-spec`,
      `${path}:2: imports "node:fs", but it only computes. Beside its own files, ${path} may import only @nexgile/agent-spec`,
    ])
  })
})

describe('the scanner', () => {
  test('takes a path of Windows as one of Linux', () => {
    expect(posixPath('packages\\agent-runtime\\src\\__tests__\\a.ts')).toBe('packages/agent-runtime/src/__tests__/a.ts')
    expect(isTest('packages\\agent-runtime\\src\\__tests__\\a.ts')).toBe(true)
    expect(isTest('packages/agent-runtime/src/latest.ts')).toBe(false)
    expect(isTest('packages/agent-runtime/security/world.ts')).toBe(true)
    // only beside `src`: a part of the program with this name is no test
    expect(isTest('packages/agent-runtime/src/security/headers.ts')).toBe(false)
  })

  test('counts lines the same with the line ends of Windows', () => {
    expect(readFile('a.ts', "import 'a'\r\n\r\nimport 'b'\r\n").imports.map(({ name, line }) => [name, line])).toEqual([['a', 1], ['b', 3]])
  })

  test('knows the parts of a name and what belongs to a program', () => {
    expect(splitName('@nexgile/agent-runtime/connectors/sql')).toEqual({ package: '@nexgile/agent-runtime', part: 'connectors/sql' })
    expect(splitName('zod')).toEqual({ package: 'zod', part: '' })
    expect(['bun', 'bun:sqlite', 'node:fs/promises', 'fs', 'fs/promises', 'zod', 'bunyan'].map(builtInto)).toEqual(['bun', 'bun', 'node', 'node', 'node', null, null])
  })
})
