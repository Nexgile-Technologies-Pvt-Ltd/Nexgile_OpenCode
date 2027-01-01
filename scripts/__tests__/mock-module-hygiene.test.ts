/**
 * DSK-13: module mocks that leak into the rest of the `bun test` run.
 *
 * `bun test` runs every `*.test.ts(x)` file in one process, and a `mock.module()` there replaces the
 * module for every file that runs after it. The first mock of a module also fixes the names the module
 * exports: a later mock can change their values but cannot add a name. So a mock that leaves a name out
 * breaks every later importer of it, in whichever file happens to run next (`SyntaxError: Export named
 * 'shell' not found in module '…/electron/index.js'`). This guard keeps every such mock complete:
 *
 * - a mock of `electron` spreads the shared stub, `electronStub` from
 *   `apps/electron/src/main/__tests__/support/electron-stub.ts`, which names every value the main process
 *   imports from `electron` (the second test below keeps that list current);
 * - a mock of any other module spreads the real module, taken before the mock:
 *   `const actual = { ...(await import('x')) }` and then `mock.module('x', () => ({ ...actual, fn }))`;
 * - and puts it back when the file ends, `afterAll(() => { mock.module('x', () => actual) })`: a complete
 *   mock still hands its own functions to every later file (`getWorkspaceByNameOrId: () => null` hid every
 *   workspace from the files that ran after it in a random order). Only a copy taken before the mock can
 *   put it back: a namespace (`import * as`, `await import()`) shows the mock once it is in place.
 *   `electron` is not checked for this: under `bun test` it has no real module to put back (the package
 *   exports the path of the Electron binary), so every file that needs it mocks it; the files that do put
 *   the stub back.
 *
 * `*.isolated.ts` files run in a process of their own (the root `test` script) and may mock as they like.
 * A shared-process file that must break a rule is listed in ALLOWED with the reason, and says why where
 * it mocks, in a `// mock-module-hygiene: <reason>` comment just above the call. A leak this guard cannot
 * see shows as a file that passes alone and fails in the full run: docs/ci.md says how to find its cause.
 */
import { describe, expect, it } from 'bun:test'
import { readdirSync, readFileSync } from 'node:fs'
import { join, relative, sep } from 'node:path'
import ts from 'typescript'
import { electronStub } from '../../apps/electron/src/main/__tests__/support/electron-stub.ts'

const ROOT = join(import.meta.dir, '..', '..')

/** Shared-process test files allowed to mock a module without spreading it, and why. */
export const ALLOWED: Record<string, string> = {
  'packages/app-ui/src/renderer/components/app-shell/__tests__/sidebar-history-workstreams.test.ts':
    'the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob), so no file can import it',
  'packages/app-ui/src/renderer/components/app-shell/multi-select-project.test.tsx':
    "the worker '?url' import is Vite's, with no module behind it under bun test, the real pdfjs-dist cannot load there (it builds a DOMMatrix when it loads), and the real ThemeContext reads the bundled themes with import.meta.glob",
  'packages/app-ui/src/renderer/components/projects/threads/__tests__/stack-card.test.tsx':
    'the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob), so no file can import it',
  'packages/app-ui/src/renderer/host/__tests__/own-role-controls.test.tsx':
    'the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob), so no file can import it',
  'packages/app-ui/src/renderer/host/__tests__/role-menus.test.tsx':
    'the real ThemeContext cannot load under bun test (it reads the bundled themes with import.meta.glob), so no file can import it',
  'packages/app-ui/src/renderer/components/ui/__tests__/slash-command-menu.test.ts':
    "the worker '?url' import is Vite's, with no module behind it under bun test, and the real pdfjs-dist cannot load there (it builds a DOMMatrix when it loads)",
}

export interface SourceText {
  path: string
  text: string
}

export interface MockProblem {
  path: string
  line: number
  message: string
}

const STUB_MODULE = /(^|\/)support\/electron-stub(\.ts)?$/
const MARKER = /mock-module-hygiene:\s*\S/

/** `(x)`, `x as T`, `x satisfies T`, `x!` and `await x` are all `x` here. */
function unwrap(node: ts.Expression): ts.Expression {
  for (;;) {
    if (ts.isParenthesizedExpression(node) || ts.isAsExpression(node) || ts.isSatisfiesExpression(node) || ts.isNonNullExpression(node) || ts.isAwaitExpression(node)) node = node.expression
    else return node
  }
}

const stringOf = (node: ts.Node | undefined) => (node && (ts.isStringLiteral(node) || ts.isNoSubstitutionTemplateLiteral(node)) ? node.text : undefined)

/** The specifier of `import('x')` or `require('x')`, else undefined. */
function loadedSpecifier(node: ts.Expression): string | undefined {
  const call = unwrap(node)
  if (!ts.isCallExpression(call)) return undefined
  const isImport = call.expression.kind === ts.SyntaxKind.ImportKeyword
  const isRequire = ts.isIdentifier(call.expression) && call.expression.text === 'require'
  return isImport || isRequire ? stringOf(call.arguments[0]) : undefined
}

/** The module an expression holds as a whole: `import('x')`, `require('x')` or `{ ...(await import('x')) }`. */
function moduleHeldBy(node: ts.Expression): string | undefined {
  const inner = unwrap(node)
  if (ts.isObjectLiteralExpression(inner)) {
    for (const property of inner.properties) {
      if (ts.isSpreadAssignment(property)) {
        const spec = loadedSpecifier(property.expression)
        if (spec) return spec
      }
    }
    return undefined
  }
  return loadedSpecifier(inner)
}

/** The module an expression copies: `{ ...(await import('x')) }` or `{ ...require('x') }`, else undefined. */
function moduleCopiedBy(node: ts.Expression): string | undefined {
  const inner = unwrap(node)
  if (!ts.isObjectLiteralExpression(inner)) return undefined
  for (const property of inner.properties) {
    if (ts.isSpreadAssignment(property)) {
      const spec = loadedSpecifier(property.expression)
      if (spec) return spec
    }
  }
  return undefined
}

/** Whether `node` runs inside a function given to `afterAll()`. */
function insideAfterAll(node: ts.Node): boolean {
  for (let at = node.parent; at; at = at.parent) {
    if ((ts.isArrowFunction(at) || ts.isFunctionExpression(at)) && ts.isCallExpression(at.parent) && ts.isIdentifier(at.parent.expression) && at.parent.expression.text === 'afterAll') return true
  }
  return false
}

/** The objects a mock factory returns, or the expression it returns when that is not an object literal. */
function returnedValues(factory: ts.Expression): ts.Expression[] | undefined {
  const fn = unwrap(factory)
  if (!ts.isArrowFunction(fn) && !ts.isFunctionExpression(fn)) return undefined
  if (!ts.isBlock(fn.body)) return [unwrap(fn.body)]
  const values: ts.Expression[] = []
  const visit = (node: ts.Node) => {
    if (ts.isFunctionLike(node)) return // a nested function's returns are its own
    if (ts.isReturnStatement(node) && node.expression) values.push(unwrap(node.expression))
    ts.forEachChild(node, visit)
  }
  ts.forEachChild(fn.body, visit)
  return values
}

/** The comments just above the statement that holds `node`. */
function commentsAbove(node: ts.Node, sourceFile: ts.SourceFile): string {
  let statement: ts.Node = node
  while (statement.parent && !ts.isSourceFile(statement.parent) && !ts.isBlock(statement.parent)) statement = statement.parent
  const ranges = ts.getLeadingCommentRanges(sourceFile.text, statement.getFullStart()) ?? []
  return ranges.map(range => sourceFile.text.slice(range.pos, range.end)).join('\n')
}

/** What is wrong with one `mock.module()` call of a shared-process file, if anything. */
function problemOf(call: ts.CallExpression, stubNames: Set<string>, realModules: Map<string, string>): string | undefined {
  const target = stringOf(call.arguments[0])
  if (target === undefined) return 'mock.module() names its module with something other than a string, so this guard cannot check it'
  const values = call.arguments[1] ? returnedValues(call.arguments[1]) : undefined
  const fix = target === 'electron'
    ? "spread the shared stub: import { electronStub } from '…/__tests__/support/electron-stub' and return { ...electronStub, … }"
    : `spread the real module: const actual = { ...(await import('${target}')) } before the mock, then return { ...actual, … }`
  if (!values || values.length === 0) return `mock.module('${target}') has a factory this guard cannot read; ${fix}`
  for (const value of values) {
    if (!ts.isObjectLiteralExpression(value)) return `mock.module('${target}') returns something other than an object literal; ${fix}`
    const spreads = value.properties.filter(ts.isSpreadAssignment).map(spread => unwrap(spread.expression))
    const complete = spreads.some(spread => {
      if (ts.isIdentifier(spread)) return target === 'electron' ? stubNames.has(spread.text) : realModules.get(spread.text) === target
      return target !== 'electron' && moduleHeldBy(spread) === target
    })
    if (!complete) {
      return target === 'electron'
        ? `mock.module('electron') does not spread the shared stub, so it leaves out names that later files import; ${fix}`
        : `mock.module('${target}') replaces the module with an object that does not spread the real one, so later importers lose its other exports; ${fix}`
    }
  }
  return undefined
}

/**
 * The `mock.module()` calls of shared-process test files that would leak into later files, with file and
 * line. `*.isolated.ts` files are skipped; a file in `allowed` is skipped where its call carries the
 * `// mock-module-hygiene: <reason>` comment, and reported where it does not.
 */
export function findMockModuleProblems(files: SourceText[], allowed: Record<string, string> = ALLOWED): MockProblem[] {
  const problems: MockProblem[] = []
  for (const [path, reason] of Object.entries(allowed)) {
    if (!reason.trim()) problems.push({ path, line: 1, message: 'is allow-listed without a reason' })
  }
  for (const { path, text } of files) {
    if (path.endsWith('.isolated.ts') || !text.includes('mock.module')) continue
    const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true, path.endsWith('x') ? ts.ScriptKind.TSX : ts.ScriptKind.TS)
    const stubNames = new Set<string>()
    const realModules = new Map<string, string>()
    const realCopies = new Map<string, string>()
    const calls: ts.CallExpression[] = []
    const visit = (node: ts.Node) => {
      if (ts.isImportDeclaration(node) && !node.importClause?.isTypeOnly) {
        const spec = stringOf(node.moduleSpecifier)
        const bindings = node.importClause?.namedBindings
        if (spec && bindings && ts.isNamedImports(bindings) && STUB_MODULE.test(spec)) {
          for (const element of bindings.elements) if ((element.propertyName ?? element.name).text === 'electronStub') stubNames.add(element.name.text)
        }
        if (spec && bindings && ts.isNamespaceImport(bindings)) realModules.set(bindings.name.text, spec)
      }
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer) {
        const spec = moduleHeldBy(node.initializer)
        if (spec) realModules.set(node.name.text, spec)
        const copied = moduleCopiedBy(node.initializer)
        if (copied) realCopies.set(node.name.text, copied)
      }
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'module' && ts.isIdentifier(node.expression.expression) && node.expression.expression.text === 'mock') {
        calls.push(node)
      }
      ts.forEachChild(node, visit)
    }
    visit(sourceFile)
    // `mock.module('x', () => actual)` with a copy of the real module (or the stub for electron) puts it back
    const putsBack = (call: ts.CallExpression) => {
      const target = stringOf(call.arguments[0])
      const values = call.arguments[1] ? returnedValues(call.arguments[1]) : undefined
      if (target === undefined || values?.length !== 1 || !ts.isIdentifier(values[0])) return false
      return target === 'electron' ? stubNames.has(values[0].text) : realCopies.get(values[0].text) === target
    }
    const putBack = new Set(calls.filter(call => putsBack(call) && insideAfterAll(call)).map(call => stringOf(call.arguments[0])))
    for (const call of calls) {
      if (putsBack(call)) continue
      const target = stringOf(call.arguments[0])
      const values = call.arguments[1] ? returnedValues(call.arguments[1]) : undefined
      const held = values?.length === 1 && ts.isIdentifier(values[0]) ? values[0].text : undefined
      let message = held && target !== undefined && realModules.get(held) === target
        ? `mock.module('${target}', () => ${held}) puts back a namespace of the module, which shows the mock once it is in place; take a copy before the mock: const ${held} = { ...(await import('${target}')) }`
        : problemOf(call, stubNames, realModules)
      if (!message && target !== undefined && target !== 'electron' && !putBack.has(target)) {
        message = `mock.module('${target}') is never put back, so every later file gets its functions; take a copy before the mock, const actual = { ...(await import('${target}')) }, and add afterAll(() => { mock.module('${target}', () => actual) })`
      }
      if (!message) continue
      const line = sourceFile.getLineAndCharacterOfPosition(call.getStart(sourceFile)).line + 1
      if (path in allowed) {
        if (MARKER.test(commentsAbove(call, sourceFile))) continue
        problems.push({ path, line, message: `is allow-listed (${allowed[path]}) but has no "// mock-module-hygiene: <reason>" comment above this mock` })
        continue
      }
      problems.push({ path, line, message })
    }
  }
  return problems
}

/** Every `*.test.ts(x)` and `*.isolated.ts` file of the repository, outside node_modules and build output. */
function testFiles(): SourceText[] {
  const files: SourceText[] = []
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name.startsWith('.') || entry.name === 'node_modules' || entry.name === 'dist' || entry.name === 'release') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) walk(full)
      else if (/\.(test\.tsx?|isolated\.ts)$/.test(entry.name)) files.push({ path: relative(ROOT, full).split(sep).join('/'), text: readFileSync(full, 'utf-8') })
    }
  }
  for (const top of ['apps', 'packages', 'scripts']) walk(join(ROOT, top))
  return files
}

/** The values (not types) the main process and the packages take from `electron`, with a file that takes each. */
function valuesImportedFromElectron(): Map<string, string> {
  const names = new Map<string, string>()
  const walk = (dir: string) => {
    for (const entry of readdirSync(dir, { withFileTypes: true })) {
      if (entry.name === 'node_modules' || entry.name === '__tests__' || entry.name === 'dist') continue
      const full = join(dir, entry.name)
      if (entry.isDirectory()) { walk(full); continue }
      if (!/\.(ts|tsx|mts|cts)$/.test(entry.name) || /\.(test|isolated)\.|\.d\.ts$/.test(entry.name)) continue
      const text = readFileSync(full, 'utf-8')
      if (!text.includes('electron')) continue
      const path = relative(ROOT, full).split(sep).join('/')
      const sourceFile = ts.createSourceFile(path, text, ts.ScriptTarget.Latest, true)
      const namespaces = new Set<string>()
      const add = (name: string) => { if (!names.has(name)) names.set(name, path) }
      const isElectron = (node: ts.Expression) => loadedSpecifier(node) === 'electron' || (ts.isIdentifier(unwrap(node)) && namespaces.has((unwrap(node) as ts.Identifier).text))
      const visit = (node: ts.Node) => {
        if (ts.isImportDeclaration(node) && stringOf(node.moduleSpecifier) === 'electron' && node.importClause && !node.importClause.isTypeOnly) {
          const bindings = node.importClause.namedBindings
          if (bindings && ts.isNamedImports(bindings)) for (const element of bindings.elements) if (!element.isTypeOnly) add((element.propertyName ?? element.name).text)
          if (bindings && ts.isNamespaceImport(bindings)) namespaces.add(bindings.name.text)
        }
        // const { shell } = await import('electron'), require('electron') likewise
        if (ts.isVariableDeclaration(node) && node.initializer && ts.isObjectBindingPattern(node.name) && loadedSpecifier(node.initializer) === 'electron') {
          for (const element of node.name.elements) {
            const key = element.propertyName ?? element.name
            if (ts.isIdentifier(key)) add(key.text)
          }
        }
        // electron.webContents, (await import('electron')).shell, (require('electron') as typeof import('electron')).safeStorage
        if (ts.isPropertyAccessExpression(node) && isElectron(node.expression)) add(node.name.text)
        ts.forEachChild(node, visit)
      }
      visit(sourceFile)
    }
  }
  walk(join(ROOT, 'apps', 'electron', 'src', 'main'))
  walk(join(ROOT, 'packages'))
  return names
}

describe('mock.module() hygiene (DSK-13)', () => {
  const files = testFiles()

  it('every shared-process mock keeps the module complete', () => {
    const problems = findMockModuleProblems(files).map(p => `${p.path}:${p.line} ${p.message}`)
    expect(problems).toEqual([])
  })

  it('the electron stub names every value the main process imports from electron', () => {
    const imported = valuesImportedFromElectron()
    // A sanity check that the scan reads imports at all (`app` is imported by index.ts)
    expect(imported.get('app')).toBeDefined()
    const missing = [...imported].filter(([name]) => !(name in electronStub)).map(([name, path]) => `${name} (imported by ${path})`)
    expect(missing).toEqual([])
    // Reading the main process's imports took more than Bun's 5 s on an Intel Mac (#560)
  }, 30_000)

  it('each allow-listed file exists and still needs its entry', () => {
    for (const path of Object.keys(ALLOWED)) {
      const file = files.find(f => f.path === path)
      expect({ path, exists: Boolean(file) }).toEqual({ path, exists: true })
      expect({ path, needed: findMockModuleProblems([file!], {}).length > 0 }).toEqual({ path, needed: true })
    }
  })
})

describe('findMockModuleProblems', () => {
  const stubImport = "import { electronStub } from './support/electron-stub'\n"

  it('(a) reports a partial electron mock in a shared-process file, with its file and line', () => {
    const problems = findMockModuleProblems([{ path: 'x.test.ts', text: "import { mock } from 'bun:test'\n\nmock.module('electron', () => ({ app: {} }))\n" }], {})
    expect(problems).toHaveLength(1)
    expect(problems[0]).toMatchObject({ path: 'x.test.ts', line: 3 })
    expect(problems[0].message).toContain('electronStub')
  })

  it('(b) allows the same mock in an *.isolated.ts file', () => {
    expect(findMockModuleProblems([{ path: 'x.isolated.ts', text: "mock.module('electron', () => ({ app: {} }))\n" }], {})).toEqual([])
  })

  it('(c) allows an electron mock that spreads the imported stub', () => {
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: `${stubImport}mock.module('electron', () => ({ ...electronStub, app: {} }))\n` }], {})).toEqual([])
  })

  it('(d) reports an allow-listed file whose mock lacks the comment, with its file and line', () => {
    const allowed = { 'x.test.ts': 'there is no real module' }
    const text = "import { mock } from 'bun:test'\nmock.module('virtual:thing', () => ({ value: 1 }))\n"
    const problems = findMockModuleProblems([{ path: 'x.test.ts', text }], allowed)
    expect(problems).toEqual([{ path: 'x.test.ts', line: 2, message: expect.stringContaining('mock-module-hygiene') }])
    const commented = text.replace("mock.module", '// mock-module-hygiene: there is no real module\nmock.module')
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: commented }], allowed)).toEqual([])
  })

  it('reports an electron mock that spreads something other than the stub, or a stub that is not imported', () => {
    const notImported = findMockModuleProblems([{ path: 'x.test.ts', text: "const electronStub = {}\nmock.module('electron', () => ({ ...electronStub }))\n" }], {})
    expect(notImported).toMatchObject([{ path: 'x.test.ts', line: 2 }])
    const otherSpread = findMockModuleProblems([{ path: 'x.test.ts', text: `${stubImport}const extra = {}\nmock.module('electron', () => ({ ...extra, app: {} }))\n` }], {})
    expect(otherSpread).toMatchObject([{ path: 'x.test.ts', line: 3 }])
  })

  it('accepts the stub under another local name, a multi-line call, double quotes and a block-bodied factory', () => {
    const text = [
      'import { electronStub as stub } from "../../__tests__/support/electron-stub.ts"',
      'mock.module(',
      '  "electron",',
      '  () => {',
      '    const app = { getPath: () => "/tmp" }',
      '    return { ...stub, app }',
      '  },',
      ')',
    ].join('\n')
    expect(findMockModuleProblems([{ path: 'x.test.ts', text }], {})).toEqual([])
  })

  it('accepts a mock of another module that spreads the real one, taken in any of the usual ways', () => {
    const putBack = "\nconst saved = { ...(await import('./config')) }\nafterAll(() => { mock.module('./config', () => saved) })"
    const ways = [
      "const actual = { ...(await import('./config')) }\nmock.module('./config', () => ({ ...actual, load: () => 1 }))",
      "import * as actual from './config'\nmock.module('./config', () => ({ ...actual, load: () => 1 }))",
      "const actual = await import('./config')\nmock.module('./config', () => ({ ...actual, load: () => 1 }))",
      "const actual = require('./config')\nmock.module('./config', () => ({ ...actual, load: () => 1 }))",
      "mock.module('./config', async () => ({ ...(await import('./config')), load: () => 1 }))",
    ]
    for (const way of ways) {
      const text = way + putBack
      expect({ text, problems: findMockModuleProblems([{ path: 'x.test.ts', text }], {}) }).toEqual({ text, problems: [] })
    }
  })

  it('(e) reports a mock that is never put back, with its file and line, and accepts one put back from a copy in afterAll', () => {
    const mocked = "import { afterAll, mock } from 'bun:test'\nconst actual = { ...(await import('./config')) }\nmock.module('./config', () => ({ ...actual, load: () => null }))\n"
    const never = findMockModuleProblems([{ path: 'x.test.ts', text: mocked }], {})
    expect(never).toEqual([{ path: 'x.test.ts', line: 3, message: expect.stringContaining('never put back') }])
    const inAfterAll = `${mocked}afterAll(() => {\n  mock.module('./config', () => actual)\n})\n`
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: inAfterAll }], {})).toEqual([])
    // async afterAll and a describe-level afterAll put it back too
    const described = `${mocked}describe('x', () => {\n  afterAll(async function () { mock.module('./config', () => actual) })\n})\n`
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: described }], {})).toEqual([])
  })

  it('does not count a put-back outside afterAll, of another module, or from a namespace that shows the mock', () => {
    const mocked = "const actual = { ...(await import('./config')) }\nmock.module('./config', () => ({ ...actual, load: () => null }))\n"
    const atTop = `${mocked}mock.module('./config', () => actual)\n`
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: atTop }], {})).toMatchObject([{ line: 2, message: expect.stringContaining('never put back') }])
    const otherModule = `${mocked}const other = { ...(await import('./other')) }\nafterAll(() => { mock.module('./other', () => other) })\n`
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: otherModule }], {})).toMatchObject([{ line: 2 }])
    const namespace = "import * as actual from './config'\nmock.module('./config', () => ({ ...actual, load: () => null }))\nafterAll(() => { mock.module('./config', () => actual) })\n"
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: namespace }], {})).toMatchObject([
      { line: 2, message: expect.stringContaining('never put back') },
      { line: 3, message: expect.stringContaining('take a copy before the mock') },
    ])
  })

  it('needs no put-back for electron, which has no real module under bun test', () => {
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: `${stubImport}mock.module('electron', () => ({ ...electronStub, app: {} }))\n` }], {})).toEqual([])
    const putBack = `${stubImport}mock.module('electron', () => ({ ...electronStub, app: {} }))\nafterAll(() => { mock.module('electron', () => electronStub) })\n`
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: putBack }], {})).toEqual([])
  })

  it('reports a mock of another module that spreads a different module, or returns a variable', () => {
    const wrongModule = "const actual = { ...(await import('./other')) }\nmock.module('./config', () => ({ ...actual, load: () => 1 }))"
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: wrongModule }], {})).toMatchObject([{ line: 2 }])
    const variable = "const fake = { load: () => 1 }\nmock.module('./config', () => fake)"
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: variable }], {})[0].message).toContain('other than an object literal')
    const anyReturn = "mock.module('./config', () => { if (x) return { ...(require('./config')) }; return { load: () => 1 } })"
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: anyReturn }], {})).toHaveLength(1)
  })

  it('ignores mock.module in comments and strings, and files without it', () => {
    const text = "// mock.module('electron', () => ({}))\nconst s = \"mock.module('electron', () => ({}))\"\n"
    expect(findMockModuleProblems([{ path: 'x.test.ts', text }, { path: 'y.test.ts', text: 'export {}' }], {})).toEqual([])
  })

  it('reports a target that is not a string literal, and an allow-list entry without a reason', () => {
    expect(findMockModuleProblems([{ path: 'x.test.ts', text: "const name = 'electron'\nmock.module(name, () => ({}))" }], {})).toMatchObject([{ line: 2 }])
    expect(findMockModuleProblems([], { 'x.test.ts': ' ' })).toEqual([{ path: 'x.test.ts', line: 1, message: 'is allow-listed without a reason' }])
  })

  it('reads .tsx files', () => {
    const text = "const C = () => <div />\nmock.module('electron', () => ({ app: {} }))\n"
    expect(findMockModuleProblems([{ path: 'x.test.tsx', text }], {})).toMatchObject([{ path: 'x.test.tsx', line: 2 }])
  })
})
