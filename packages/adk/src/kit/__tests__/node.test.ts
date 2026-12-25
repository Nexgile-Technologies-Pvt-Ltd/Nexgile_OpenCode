/**
 * The kit in Node.js, and what it depends on (ADK-1). Built as one ES module, the kit writes the same files in Node.js as in Bun, and
 * names the line of a mistake there too. Its own files import nothing but the format (@nexgile/agent-spec) and each other.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { build } from '@nexgile/adk'
import refund from '../../../examples/refund/src/index.ts'

const KIT = resolve(import.meta.dir, '..')
const EXAMPLE = resolve(import.meta.dir, '../../../examples/refund/src')

describe('what the kit depends on', () => {
  const files = readdirSync(KIT).filter((name) => name.endsWith('.ts'))
  /** Everything that a file loads: "from '…'" of an import or an export, import('…') and require('…'). */
  const loaded = (code: string) => [...code.matchAll(/\bfrom\s+['"]([^'"]+)['"]|\b(?:import|require)\s*\(\s*['"]([^'"]+)['"]\s*\)|^\s*import\s+['"]([^'"]+)['"]/gm)].map((match) => match[1] ?? match[2] ?? match[3]!)

  test('the look finds every way to load a file', () => {
    expect(loaded("import a from 'x'\nexport * from \"./y.ts\"\nconst b = await import('z')\nconst c = require('node:fs')\nimport 'side'\n")).toEqual(['x', './y.ts', 'z', 'node:fs', 'side'])
  })

  test('its files load the format and each other, and nothing else: no module of Bun, of Node.js or of npm', () => {
    expect(files.length).toBeGreaterThanOrEqual(10)
    const others = files.flatMap((name) => loaded(readFileSync(join(KIT, name), 'utf8')).filter((from) => !/^\.\/[a-z-]+\.ts$/.test(from) && !/^@nexgile\/agent-spec(\/[a-z-]+)?$/.test(from)).map((from) => `${name}: ${from}`))
    expect(others).toEqual([])
    // and it loads the format at all, so the look above is not blind
    expect(files.some((name) => loaded(readFileSync(join(KIT, name), 'utf8')).includes('@nexgile/agent-spec/schema'))).toBe(true)
  })

  test('it uses nothing that only Bun has', () => {
    for (const name of files) expect([name, /\bBun\.|\bimport\.meta\.(dir|path|file|main)\b/.test(readFileSync(join(KIT, name), 'utf8'))]).toEqual([name, false])
  })
})

const version = Bun.which('node') ? Bun.spawnSync(['node', '--version']).stdout.toString().trim() : 'none'

describe.skipIf(!(Number.parseInt(version.slice(1)) >= 22))(`the kit in Node.js (needs 22 or later, here is ${version})`, () => {
  let folder: string
  const node = (file: string, project = 'project') => spawnSync('node', [file], { cwd: join(folder, project), encoding: 'utf8' })

  beforeAll(async () => {
    folder = mkdtempSync(join(tmpdir(), 'adk-node-'))
    // the kit as a package of its own, the way a project has it in its node_modules
    const kit = join(folder, 'node_modules/@nexgile/adk')
    const built = await Bun.build({ entrypoints: [join(KIT, 'index.ts')], target: 'node', format: 'esm', outdir: kit, naming: 'index.mjs' })
    if (!built.success) throw new AggregateError(built.logs, 'The kit does not build for Node.js.')
    writeFileSync(join(kit, 'package.json'), JSON.stringify({ name: '@nexgile/adk', type: 'module', exports: './index.mjs' }))
    // the project: the refund example, with the two files that it reads next to it
    const project = join(folder, 'project')
    const example = await Bun.build({ entrypoints: [join(EXAMPLE, 'index.ts')], target: 'node', format: 'esm', external: ['@nexgile/adk'], outdir: project, naming: 'refund.mjs' })
    if (!example.success) throw new AggregateError(example.logs, 'The example does not build for Node.js.')
    for (const name of ['refund.cedar', 'refund-letters.md']) copyFileSync(join(EXAMPLE, name), join(project, name))
    writeFileSync(
      join(project, 'run.mjs'),
      `import { build } from '@nexgile/adk'
import refund from './refund.mjs'
const built = build(refund)
console.log(JSON.stringify(built.ok ? { ok: true, files: [...built.files].map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]) } : built))
`,
    )
    // a mistake at a known line: the sign ">" on a value of the case stands in line 14
    writeFileSync(
      join(project, 'wrong.mjs'),
      `import { agentPackage, build, read, role, workflow } from '@nexgile/adk'
const getInvoice = read('get-invoice', {
  connection: 'ledgerly',
  call: { method: 'GET', path: '/invoices/{invoiceId}' },
  input: { invoiceId: 'text' },
  output: { amount: 'decimal' },
  state: 'approved',
  owner: role('finance-head'),
  valid: { from: '2027-01-01', until: null },
  source: { kind: 'service', ref: 'ledgerly' },
})
const wrong = workflow('wrong', { timeZone: 'UTC', case: { key: ({ input }) => input.invoiceId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { invoiceId: 'text' }, deadline: '1d' }, (w) => {
  const found = w.read('invoice', getInvoice, { invoiceId: w.input.invoiceId })
  if (found.output.amount > 500) {
    w.end('large')
  }
  w.end('done')
})
const built = build(agentPackage({ name: 'wrong', version: '1.0.0', title: 'Wrong', description: 'A mistake.', owner: role('finance-head'), connections: { ledgerly: { kind: 'http', access: 'itself' } }, models: {}, contents: [wrong] }))
console.log(JSON.stringify(built.ok ? { ok: true } : built.problems))
`,
    )
    // the same project as a checkout on Windows has it: every file with the line ends of Windows
    const windows = join(folder, 'windows')
    mkdirSync(windows)
    for (const name of ['index.ts', 'refund.cedar', 'refund-letters.md']) writeFileSync(join(windows, name), readFileSync(join(EXAMPLE, name), 'utf8').replaceAll('\r\n', '\n').replaceAll('\n', '\r\n'))
    const onWindows = await Bun.build({ entrypoints: [join(windows, 'index.ts')], target: 'node', format: 'esm', external: ['@nexgile/adk'], outdir: join(folder, 'project-windows'), naming: 'refund.mjs' })
    if (!onWindows.success) throw new AggregateError(onWindows.logs, 'The example with the line ends of Windows does not build for Node.js.')
    for (const name of ['refund.cedar', 'refund-letters.md']) copyFileSync(join(windows, name), join(folder, 'project-windows', name))
    copyFileSync(join(project, 'run.mjs'), join(folder, 'project-windows/run.mjs'))
  })
  afterAll(() => rmSync(folder, { recursive: true, force: true }))

  test('the kit is one ES module that loads nothing from outside but modules of Node.js', () => {
    const code = readFileSync(join(folder, 'node_modules/@nexgile/adk/index.mjs'), 'utf8')
    const from = [...code.matchAll(/^import\s[^'"]*['"]([^'"]+)['"]/gm)].map((match) => match[1]!)
    expect(from.filter((name) => !name.startsWith('node:'))).toEqual([])
    expect(code).not.toContain('bun:')
  })

  test('the refund example gives the same files in Node.js as in Bun, byte for byte', () => {
    const here = build(refund)
    if (!here.ok) throw new Error(JSON.stringify(here.problems))
    const run = node('run.mjs')
    expect(run.stderr).toBe('')
    expect(run.status).toBe(0)
    const there = JSON.parse(run.stdout) as { ok: boolean; files: [string, string][] }
    expect(there.ok).toBe(true)
    expect(there.files.length).toBe(14)
    expect(there.files).toEqual([...here.files].map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]))
  })

  test('a checkout with the line ends of Windows gives the same files: the code, the policy and the skill all end their lines with CR LF', () => {
    for (const name of ['index.ts', 'refund.cedar', 'refund-letters.md']) expect(readFileSync(join(folder, 'windows', name), 'utf8').split('\r\n').length).toBeGreaterThan(5)
    expect(readFileSync(join(folder, 'project-windows/refund.cedar'), 'utf8')).toContain('\r\n')
    const here = build(refund)
    if (!here.ok) throw new Error(JSON.stringify(here.problems))
    const run = node('run.mjs', 'project-windows')
    expect(run.stderr).toBe('')
    const there = JSON.parse(run.stdout) as { ok: boolean; files: [string, string][] }
    expect(there.ok).toBe(true)
    expect(there.files).toEqual([...here.files].map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]))
    for (const [, bytes] of there.files) expect(Buffer.from(bytes, 'base64').includes(13)).toBe(false)
  })

  test('a sign of JavaScript on a value of the case is found in Node.js too, with the file and the line of the sign', () => {
    const run = node('wrong.mjs')
    expect(run.stderr).toBe('')
    const problems = JSON.parse(run.stdout) as { message: string; source: { file: string; line: number } | null }[]
    expect(problems.length).toBe(1)
    expect(problems[0]!.message).toContain('above')
    expect(problems[0]!.source?.file.replaceAll('\\', '/')).toEndWith('/project/wrong.mjs')
    expect(problems[0]!.source?.line).toBe(14)
  })
})
