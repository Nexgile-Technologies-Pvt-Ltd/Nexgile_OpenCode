/** A package in code as the source of a command: `"nexgile": { "entry": "src/index.ts" }` in `package.json`. The built command runs it in Node.js and in Bun. */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { spawnSync } from 'node:child_process'
import { cpSync, mkdirSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { digestPackage } from '@nexgile/agent-spec/release'
import { build } from '@nexgile/adk'
import refund from '../../../examples/refund/src/index.ts'
import { openProject } from '../project.ts'
import { buildCli, type TestCli } from './cli.ts'
import { edit, FIXTURES } from './exit-codes.ts'

// the command line starts anew for each command, and a machine can be busy
setDefaultTimeout(60_000)

const KIT = resolve(import.meta.dir, '../../..')
const EXAMPLE = join(KIT, 'examples/refund')
const onUnix = test.skipIf(process.platform === 'win32')

let cli: TestCli
let cwd: string
let n = 0
beforeAll(async () => {
  cli = await buildCli()
  // where a project finds the kit after its installation. A junction: Windows lets everybody make one
  mkdirSync(join(cli.folder, 'node_modules/@nexgile'), { recursive: true })
  symlinkSync(KIT, join(cli.folder, 'node_modules/@nexgile/adk'), 'junction')
})
afterAll(() => cli.remove())
beforeEach(() => {
  cwd = join(cli.folder, `project ${++n} (new)`)
  mkdirSync(cwd)
})

function put(files: Record<string, string>): void {
  for (const [name, text] of Object.entries(files)) {
    mkdirSync(dirname(join(cwd, name)), { recursive: true })
    writeFileSync(join(cwd, name), text)
  }
}
const project = (code: string, more: Record<string, string> = {}) => put({ 'package.json': JSON.stringify({ name: 'a-project', type: 'module', nexgile: { entry: 'src/index.ts' } }), 'src/index.ts': code, ...more })
const refundProject = () => cpSync(EXAMPLE, cwd, { recursive: true })

const node = (...args: string[]) => cli.call(args, { cwd })
/** The same file, started with Bun. */
const bun = async (...args: string[]) => {
  const { status, stdout, stderr } = spawnSync(process.execPath, [cli.program, ...args], { cwd, encoding: 'utf8', env: { ...process.env, HOME: cli.folder } })
  return { exit: status, out: stdout, error: stderr, json: stdout.startsWith('{') ? JSON.parse(stdout) : null }
}
const ENGINES = [['Node.js', node], ['Bun', bun]] as const

const HEAD = `import { agent, agentPackage, money, oneOf, policy, read, role, text, workflow } from '@nexgile/adk'
const owner = role('support-lead')
`
/** A package that works, from line 3 on. */
const SMALL = `${HEAD}const sorter = agent('sorter', { role: 'You sort.', instructions: 'Sort the letter.', model: 'main', mode: 'read', tools: [], input: { letter: text({ maxLength: 100 }) }, output: { topic: oneOf('refund', 'other') }, budget: { money: money('0.05', 'EUR') }, maxModelCalls: 2 })
const sort = workflow('sort', { timeZone: 'Europe/Berlin', case: { key: ({ input }) => input.id }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { id: text({ maxLength: 10 }), letter: text({ maxLength: 100 }) }, deadline: '1h' }, (w) => {
  const sorted = w.agent('look', sorter, { letter: w.input.letter })
  w.end('sorted', { message: \`It is about \${sorted.output.topic}.\` })
})
export default agentPackage({
  name: 'sort-letters', version: '1.0.0', title: 'Sort letters', description: 'Says what a letter is about.', owner, connections: {}, models: { main: {} }, contents: [sort],
})
`

describe.each(ENGINES)('a package in code, with %s', (_, call) => {
  test('check, build, sign, verify and diff take it as they take a folder of files', async () => {
    refundProject()
    expect((await call('check')).out).toBe('refund 1.0.0: 14 files, no findings.\n')
    const written = build(refund)
    if (!written.ok) throw new Error('The example has a mistake')
    const digest = await digestPackage(written.files)

    const built = await call('build', '--json')
    expect(built.json).toMatchObject({ ok: true, digest: digest.ok && digest.digest, archive: '.nexgile/refund-1.0.0.tar.gz' })
    await call('keygen', 'mine.pem')
    const signed = await call('sign', '--released-by', 'person:mia@acme.test', '--key-file', 'mine.pem', '--out', 'dist/refund.tar.gz')
    expect(signed).toMatchObject({ exit: 0, out: 'dist/refund.tar.gz\n' })
    expect((await call('verify', 'dist/refund.tar.gz', '--public-key', 'mine.pem.pub', '--json')).json).toMatchObject({ ok: true, digest: digest.ok && digest.digest })
    expect((await call('diff', join(FIXTURES, 'refund'), '--json')).json).toMatchObject({ ok: true, changes: [] })
    // six programs, and each starts a second one
  }, 30_000)

  test('a finding of the check, and a change, lead to the line of the code', async () => {
    refundProject()
    const line = (what: string) => readFileSync(join(cwd, 'src/index.ts'), 'utf8').split('\n').findIndex((text) => text.includes(what)) + 1
    await call('build')
    edit(join(cwd, 'src/index.ts'), "max: money('5000.00', 'EUR')", "max: money('8000.00', 'EUR')")
    const { out } = await call('diff', '.nexgile/refund-1.0.0.tar.gz')
    expect(out).toMatch(new RegExp(`^src/index\\.ts:${line("action('book-refund'")}:\\d+ riskier action\\.limit changed in book-refund: max .*"5000\\.00" -> "8000\\.00"\\n$`))

    edit(join(cwd, 'src/refund.cedar'), 'Action::"book-refund"', 'Action::"book-refunds"')
    const { exit, json } = await call('check', '--json')
    expect(exit).toBe(1)
    const cedar = json.findings.find(({ written }: { written: string }) => written.startsWith('policies/'))
    expect(cedar).toMatchObject({ file: 'src/index.ts', line: line("policy('"), severity: 'error' })
    expect(cedar.written).toMatch(/^policies\/[a-z-]+\.cedar:\d+$/)
  })

  test('mistakes that build() names, and one of the head', async () => {
    project(SMALL.replace("deadline: '1h'", "deadline: '1 h'").replace("version: '1.0.0'", "version: '1.0'"))
    const { exit, out, error } = await call('check')
    expect({ exit, error }).toEqual({ exit: 1, error: '2 errors.\n' })
    expect(out).toMatch(/^src\/index\.ts:4:\d+ wrong_value workflows\/sort\.yaml deadline: .+$/m)
    expect(out).toMatch(/^src\/index\.ts:8:\d+ wrong_value agent-package\.yaml version: .+$/m)
    expect((await call('build')).exit).toBe(1)
  })

  test('what the code prints is not in the answer, and what it leaves open holds nothing up', async () => {
    project(`${SMALL}console.log('said by the code')\nconsole.error('and this')\nsetInterval(() => {}, 1_000)\n`)
    const plain = await call('check')
    expect(plain).toMatchObject({ exit: 0, out: 'sort-letters 1.0.0: 5 files, no findings.\n' })
    expect(plain.error.split('\n').sort()).toEqual(['', 'and this', 'said by the code'])
    expect(await call('check', '--json')).toMatchObject({ exit: 0, error: '', json: { ok: true, files: 5 } })
  })

  const failures: Array<[what: string, code: string, reads: RegExp]> = [
    ['a file that is no code', `${HEAD}const a = = 1\n`, /^src\/index\.ts(:3:11 project_failed \S.+| project_failed SyntaxError: Expression expected, in line 3 of a file that Node\.js 22\.\d+\.\d+ does not name: const a = = 1)$/m],
    // Bun names each of them, and Node.js the first one
    ['a file with several mistakes in its form', `${HEAD}const a = { x: 1 }, y: 2 }, z: 3 }\nconst b = = 2\nfunction ( {\n`, /^src\/index\.ts(:3:\d+ project_failed (SyntaxError: .+|.+ Bun names \d+ more after this one, .+)| project_failed SyntaxError: .+, in line 3 of a file that Node\.js 22\.\d+\.\d+ does not name: const a = .+)$/m],
    ['an option that nobody knows', `${HEAD}const input = {\n  amount: text({ maxLenght: 40 }),\n}\nexport default input\n`, /^src\/index\.ts:4:\d+ project_failed text\(\) has no field "maxLenght"\. Did you mean "maxLength"\? .+$/m],
    ['a role from a variable that is not set', `${HEAD}export const lead = role(process.env.NO_SUCH_ROLE as string)\n`, /^src\/index\.ts:3:\d+ project_failed undefined cannot be a role\. .+$/m],
    ['an error while it runs', `${HEAD}const nothing: any = globalThis\nexport default nothing.a.b\n`, /^src\/index\.ts:4:\d+ project_failed TypeError: .+$/m],
    ['an error that is only a text', "throw 'only this'\n", /^src\/index\.ts project_failed only this$/m],
    ['a head that is none', `${HEAD}\nexport default agentPackage('refund' as never)\n`, /^src\/index\.ts:4:\d+ project_failed agentPackage\(\) takes an object .+$/m],
    ['a file that is not there', "import './nowhere.ts'\n", /^src\/index\.ts project_failed Cannot find module .+$/m],
    ['a library that is not installed', "import 'not-installed'\n", /^src\/index\.ts project_failed Cannot find package 'not-installed'.+\n {4}Install what the project needs, .+$/m],
    ['no default export', 'export const x = 1\n', /^src\/index\.ts no_package This file has no default export\. .+ export default agentPackage\(\{ \.\.\. \}\)\.$/m],
    ['another default export', 'export default { name: "refund" }\n', /^src\/index\.ts no_package This file exports something else as its default\. .+$/m],
    ['an end of the program', "console.error('no room'); process.exit(3)\n", /^src\/index\.ts project_failed The code of the project ended the program itself \(exit code 3\) before it gave a package\. It said: no room$/m],
  ]
  test('each way in which the code can fail is a finding with its place', async () => {
    for (const [what, code, reads] of failures) {
      project(code)
      const { exit, out, error } = await call('check')
      // before it stands what the engine prints itself
      expect({ what, exit, out, error }).toEqual({ what, exit: 1, out: expect.stringMatching(reads), error: expect.stringMatching(/(^|\n)1 error\.\n$/) })
    }
  }, 60_000)

  test('an error in another file of the project is said there', async () => {
    project("import { wrong } from './deeper/map.ts'\nexport default wrong()\n", { 'src/deeper/map.ts': 'export function wrong(): never {\n  throw new Error("This is wrong")\n}\n' })
    expect((await call('check')).out).toMatch(/^src\/deeper\/map\.ts:2:\d+ project_failed This is wrong\n$/)
  })

  test('an error in a library is said at the line of the project that called it', async () => {
    project("import { load } from 'a-library'\n\nexport default load()\n", { 'node_modules/a-library/package.json': '{ "name": "a-library", "type": "module", "exports": "./index.js" }', 'node_modules/a-library/index.js': 'export function load() {\n  throw new Error("No room")\n}\n' })
    expect((await call('check')).out).toMatch(/^src\/index\.ts:3:\d+ project_failed No room\n$/)
  })

  test('a kit that is newer than the command is said, and nothing of it is used', async () => {
    project("export default { [Symbol.for('nexgile.adk.writes')]: () => ({ form: 2, files: [], problems: [], places: [] }) }\n")
    const { exit, out, error } = await call('check')
    expect({ exit, out, error }).toEqual({ exit: 1, out: '', error: 'This project has a newer version of the kit than this command knows. Take the command of the same version.\n' })
  })

  test('the code stands in its own folder, and does not see the keys of the command', async () => {
    project(`import { readFileSync } from 'node:fs'\nthrow new Error([readFileSync('note.txt', 'utf8'), ...['NEXGILE_SIGNING_KEY', 'NEXGILE_ACCESS_KEY', 'MINE'].map((name) => process.env[name] ?? 'nothing')].join(', '))\n`, { 'note.txt': 'read' })
    const env = { NEXGILE_SIGNING_KEY: 'hidden-word', NEXGILE_ACCESS_KEY: 'hidden-word', MINE: 'mine' }
    const { stdout } = spawnSync(call === node ? 'node' : process.execPath, [cli.program, 'check', cwd], { cwd: cli.folder, encoding: 'utf8', env: { ...process.env, ...env } })
    expect(stdout).toContain('project_failed read, nothing, nothing, mine')
  })
})

describe('a package in code', () => {
  test('Node.js takes the names of files as they are, and says what to write', async () => {
    project("import { x } from './map'\nexport default x\n", { 'src/map.ts': 'export const x = 1\n', 'src/more/index.ts': 'export {}\n' })
    const says = '    Node.js wants the whole name of the file, such as "./map.ts". Or start the command with Bun.'
    expect((await node('check')).out).toContain(says)
    writeFileSync(join(cwd, 'src/index.ts'), "import './map.js'\n")
    expect((await node('check')).out).toContain(says)
    writeFileSync(join(cwd, 'src/index.ts'), "import './more'\n")
    expect((await node('check')).out).toMatch(/project_failed/)
    writeFileSync(join(cwd, 'src/index.ts'), "import { x } from './map'\nexport default x\n")
    expect((await bun('check')).out).toContain('exports something else')
  })

  test('what only Bun reads as TypeScript is said so in Node.js', async () => {
    project(`enum Topic { Refund = 'refund' }\n${SMALL}console.error(Topic.Refund)\n`)
    const { exit, out } = await node('check')
    expect({ exit, out }).toEqual({ exit: 1, out: expect.stringMatching(/^src\/index\.ts(:1:1)? project_failed SyntaxError: .*enum.*\n {4}Node\.js takes the types out of TypeScript, .+ start the command with Bun\.\n$/) })
    expect((await bun('check')).exit).toBe(0)
  })

  test('JavaScript with a kit from npm works too: one that is built, and no part of this repository', async () => {
    const kit = join(cwd, 'node_modules/@nexgile/adk')
    const made = await Bun.build({ entrypoints: [join(KIT, 'src/kit/index.ts')], target: 'node', format: 'esm', outdir: kit, naming: 'index.mjs' })
    expect(made.success).toBe(true)
    writeFileSync(join(kit, 'package.json'), JSON.stringify({ name: '@nexgile/adk', type: 'module', exports: { import: './index.mjs' } }))
    put({ 'package.json': JSON.stringify({ nexgile: { entry: './index.mjs' } }), 'index.mjs': SMALL })
    for (const [, call] of ENGINES) {
      expect((await call('check')).out).toBe('sort-letters 1.0.0: 5 files, no findings.\n')
    }
    writeFileSync(join(cwd, 'index.mjs'), SMALL.replace("deadline: '1h'", "deadline: '1 h'"))
    for (const [, call] of ENGINES) expect((await call('check')).out).toMatch(/^index\.mjs:4:\d+ wrong_value workflows\/sort\.yaml deadline: /)
  })

  test('a package.json that names nothing, a wrong one, and one beside agent-package.yaml', async () => {
    const calls: Array<[text: string, exit: number, says: string]> = [
      ['{ "name": "x" }', 2, 'There is no package in .: it has no agent-package.yaml, and package.json does not name the file that exports one in code: "nexgile": { "entry": "src/index.ts" }.\n'],
      ['null', 2, 'There is no package in .: '],
      ['{ "nexgile": { "entry": 3 } }', 2, 'There is no package in .: '],
      ['{ "nexgile": ', 1, 'package.json is no JSON: '],
      ['{ "nexgile": { "entry": "src/nowhere.ts" } }', 1, 'package.json names "src/nowhere.ts" as the entry of the package, and there is no such file.\n'],
      ['{ "nexgile": { "entry": "src" } }', 1, 'there is no such file.\n'],
    ]
    mkdirSync(join(cwd, 'src'))
    for (const [text, exit, says] of calls) {
      writeFileSync(join(cwd, 'package.json'), text)
      expect({ text, ...(await node('check')) }).toMatchObject({ text, exit, out: '', error: expect.stringContaining(says) })
    }
    // the files of a package stand there, so package.json is one that does not belong to it
    cpSync(join(FIXTURES, 'refund'), cwd, { recursive: true })
    project('throw new Error("not this one")\n')
    const { out } = await node('check')
    expect(out).toContain('package.json wrong_value')
    expect(out).not.toContain('not this one')
  })

  test('a command that changes the files of a package says that there are none', async () => {
    project(SMALL)
    await node('keygen', 'x')
    for (const args of [['tests', 'make'], ['map', 'types', '--typescript', 'map.ts'], ['map', 'draft', '--from-openapi', 'x.json'], ['map', 'approvals', '--public-key', 'x.pub']]) {
      const { exit, error } = await node(...args)
      expect({ args, exit, error }).toEqual({ args, exit: 2, error: 'The package of . is written in code (src/index.ts). This command changes the files of a package, and here the code would write them again. Change the code instead.\n' })
    }
  })

  test('code that never comes to an end is ended', async () => {
    project('console.log(process.pid)\nawait new Promise(() => setInterval(() => {}, 1_000))\n')
    const lines: string[] = []
    const around = { cwd, env: process.env, ask: null, listen: null, windows: false, untilStopped: () => new AbortController().signal, tell: (line: string) => void lines.push(line) }
    const { files, findings } = await openProject(join(cwd, 'src/index.ts'), cwd, () => 'src/index.ts', around, 1)
    expect({ files, findings }).toEqual({ files: null, findings: [{ file: 'src/index.ts', code: 'project_failed', severity: 'error', place: '', message: 'The code of the project did not come to an end within 1 seconds before it gave a package.' }] })
    expect(() => process.kill(Number(lines[0]), 0)).toThrow('ESRCH')
  })

  onUnix('the code ends with the command, also when the command is killed', async () => {
    project('console.error(process.pid)\nawait new Promise(() => setInterval(() => {}, 1_000))\n')
    let started: Parameters<NonNullable<NonNullable<Parameters<TestCli['call']>[1]>['started']>>[0]
    const ended = cli.call(['check'], { cwd, started: (process) => (started = process) })
    const pid = await new Promise<number>((resolve) => started.stderr!.once('data', (text: string) => resolve(Number(text))))
    process.kill(pid, 0)
    started!.kill('SIGKILL')
    await ended
    const isThere = () => { try { return process.kill(pid, 0) } catch { return false } }
    for (let round = 0; round < 50 && isThere(); round++) await Bun.sleep(100)
    expect(isThere()).toBe(false)
  })

  onUnix('a folder behind a link: the paths are those that somebody typed', async () => {
    project(SMALL.replace("deadline: '1h'", "deadline: '1 h'"))
    const link = join(cli.folder, `link ${n}`)
    symlinkSync(cwd, link)
    const { out } = await cli.call(['check', `link ${n}`], { cwd: cli.folder })
    expect(out).toStartWith(`link ${n}/src/index.ts:4:`)
    rmSync(link)
  })
})
