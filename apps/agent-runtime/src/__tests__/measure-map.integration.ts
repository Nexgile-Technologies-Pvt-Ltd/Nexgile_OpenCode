/**
 * The three ways of ONT-8 as one command, with the made-up company in a real PostgreSQL. Our own way is the real program. The library and the
 * coding agent are made up here, because a test needs neither the internet nor a key.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { SQL } from 'bun'
import { answer, companyProcedures, row, rule, value, type WayFile } from '@nexgile/agent-ontology/bench'
import { type SeenRequest, startVendors } from '@nexgile/agent-runtime/testing'
import { testAdminUrl } from '@nexgile/db/src/testing.ts'

setDefaultTimeout(120_000)
const SCRIPT = resolve(import.meta.dir, '../../scripts/measure-map.ts')
const KEY = 'made-up-key-of-the-agent'
let root: string
beforeAll(() => { root = mkdtempSync(join(tmpdir(), 'measure map ')) })
afterAll(() => rmSync(root, { recursive: true, force: true }))

async function measure(name: string, args: string[], env: Record<string, string> = {}) {
  const out = join(root, name)
  const { exited, stdout, stderr } = Bun.spawn(['bun', '--no-env-file', SCRIPT, '--out', out, ...args], { env: { ...process.env, ...env }, stdin: 'ignore', stdout: 'pipe', stderr: 'pipe' })
  const [said, error, exit] = await Promise.all([new Response(stdout).text(), new Response(stderr).text(), exited])
  const file = readdirSync(out).find((one) => one.endsWith('.json'))
  return { out, said, error, exit, way: file === undefined ? null : JSON.parse(readFileSync(join(out, file), 'utf8')) as WayFile }
}
/** Whether the database of an address is still there. */
async function isThere(address: string): Promise<boolean> {
  const sql = new SQL(testAdminUrl(), { max: 1 })
  try { return (await sql`select 1 from pg_database where datname = ${new URL(address).pathname.slice(1)}`).length > 0 } finally { await sql.close() }
}
/** A program of node, as somebody else would install it. */
function program(path: string, code: string): string {
  writeFileSync(path, `#!/usr/bin/env node\n${code}`)
  chmodSync(path, 0o755)
  return path
}

describe('our own drafts', () => {
  let ours: Awaited<ReturnType<typeof measure>>
  beforeAll(async () => { ours = await measure('ours', ['--way', 'ours', '--runs', '2']) })

  test('come from the program that a customer has, the same in each run', () => {
    const { way, exit, error, out } = ours
    expect({ exit, error }).toEqual({ exit: 0, error: '' })
    expect(way!.runs.map(({ why }) => why)).toEqual([undefined, undefined])
    expect(way!.runs[1]!.map).toEqual(way!.runs[0]!.map!)
    expect(way!.versions).toMatchObject({ 'model for the procedures': 'none', nexgile: expect.stringMatching(/^[0-9a-f]{7,}(-dirty)?$/), system: expect.stringContaining('Bun') })
    expect(existsSync(join(out, 'ours/run-1/package/ontology/objects'))).toBe(true)
    // of each schema that the account may see, and of the service
    const places = new Set(way!.runs[0]!.map!.objects.map(({ at }) => at.split(/[.:]/)[0]))
    expect([...places].sort()).toEqual(['archive', 'finance', 'public', 'service'])
  })
  test('are held against the right map, and the page has the minutes and what the check said', () => {
    expect(ours.said).toContain('| our drafts, without a model | 1 |')
    expect(ours.said).toMatch(/^Run 2: \d+ minutes for a person, after [\d.]+ seconds$/m)
    const state = JSON.parse(readFileSync(join(ours.out, 'ours/run-1/said.txt'), 'utf8').split('--json\n').at(-1)!) as { failed: number }
    const [, count, named] = /“map check” had something against (\d+) drafts: (.*)\.$/m.exec(ours.said)!
    expect(state.failed).toBeGreaterThan(0)
    expect([Number(count), named!.split(', ').length]).toEqual([state.failed, state.failed])
    // without a model nobody reads the procedures
    expect(ours.said).toContain('**Rules, missing (28):**')
    expect(readFileSync(join(ours.out, 'ours.md'), 'utf8')).toContain('| our drafts, without a model | 1 |')
  })
  test('with a model also have rules, and its tokens cost money', async () => {
    const vendors = await startVendors()
    try {
      const [returns, claims] = companyProcedures()
      const { quote } = returns!.rules.find(({ bounds }) => bounds?.includes('at_most 150 EUR'))!
      const desk = rule('Who decides', quote, { asks: [value('amount', 'Amount', 'amount:EUR')], gives: value('decides', 'Who decides', 'role'), rows: [row(['amount at_most 150'], 'desk agent')] })
      const says = (said: unknown) => ({ kind: 'text' as const, text: [JSON.stringify(said)] })
      // the two procedures are read side by side, and either of them can be the first
      const drafted = ({ body }: SeenRequest) => says(answer([JSON.stringify(body).includes(quote) ? desk : rule(claims!.rules[0]!.rule, claims!.rules[0]!.quote)]))
      vendors.plan(drafted, drafted, says({ same: [], against: [], exceptions: [] }))
      const { exit, way, said, error, out } = await measure('model', ['--way', 'ours', '--runs', '1', '--model', 'made-up-1', '--model-service', `${vendors.address}/v1`, '--model-key', 'MADE_UP_KEY', '--price', '1000000,2500000,EUR'], { MADE_UP_KEY: KEY })
      expect({ exit, error }).toEqual({ exit: 0, error: '' })
      expect(vendors.seen[0]!.headers.authorization).toBe(`Bearer ${KEY}`)
      expect(way).toMatchObject({ name: 'our drafts, with made-up-1', versions: { 'model for the procedures': 'made-up-1' } })
      expect(way!.runs[0]!.map!.rules).toHaveLength(2)
      // one euro for a token that it reads, and two and a half for one that it writes
      const { usage } = JSON.parse(readFileSync(join(out, 'ours/run-1/said.txt'), 'utf8').split('--yes\n')[1]!.split('\n$ ')[0]!) as { usage: { input: number; output: number } }
      expect([usage.input, usage.output].every((tokens) => tokens > 0)).toBe(true)
      expect(way!.runs[0]!.money).toEqual({ amount: (usage.input + 2.5 * usage.output).toFixed(4), currency: 'EUR' })
      expect(said + JSON.stringify(way)).not.toContain(KEY)
    } finally { await vendors.close() }
  })
  test('with a model that does not answer, a run counts as not finished', async () => {
    const { exit, way, said, error } = await measure('no model', ['--way', 'ours', '--runs', '1', '--model', 'made-up', '--model-service', 'http://127.0.0.1:1/v1', '--model-key', 'MADE_UP_KEY'], { MADE_UP_KEY: KEY })
    expect(exit).toBe(1)
    expect(way!.runs[0]).toMatchObject({ map: null, why: expect.stringContaining('ended with 4') })
    expect(said + error + JSON.stringify(way)).not.toContain(KEY)
  })
})

describe('a library', () => {
  /** Answers as schema-automator does, and writes down how it was called. */
  const LIBRARY = `
const { appendFileSync, readFileSync, writeFileSync } = require('node:fs')
const args = process.argv.slice(2)
const values = args[0] === '-I'
appendFileSync('calls.txt', JSON.stringify([args, Object.keys(process.env)]) + '\\n')
const table = (name, slots) => '  ' + name + ': { attributes: { ' + slots + ' } }\\n'
let classes = ''
if (args[0] === 'import-sql') classes = args[1].includes('path%3Dservice') ? table('teams', 'id: { identifier: true }') + table('agents', 'id: { identifier: true }, team_id: { range: teams }') + table('shipments', 'id: { identifier: true }') : table('shipments', 'id: { identifier: true }')
if (values) { const file = args.find((one) => one.endsWith('service__request_items.tsv')); classes = table('service__request_items', 'rma: { range: service__requests }') + table('service__requests', 'rma: { identifier: true }'); writeFileSync('head.txt', readFileSync(file, 'utf8').split('\\n').slice(0, 2).join('\\n')) }
if (args[0] === 'import-json-schema') classes = table('Invoice', 'id: { identifier: true }')
writeFileSync(values ? args[2] : args[args.indexOf('-o') + 1], 'classes:\\n' + classes)
`
  const install = (name: string, code: string) => { const place = join(root, name, 'schema-automator-0.5.7', ...(process.platform === 'win32' ? ['Scripts'] : ['bin'])); mkdirSync(place, { recursive: true }); for (const one of ['schemauto', 'python']) program(join(place, process.platform === 'win32' ? `${one}.exe` : one), code) }

  test('gets each schema, each table with its values, and the service, and what it says is one map', async () => {
    install('library', LIBRARY)
    const { exit, way, error, out } = await measure('library', ['--way', 'library', '--runs', '1'])
    expect({ exit, error }).toEqual({ exit: 0, error: '' })
    expect(way!.name).toBe('schema-automator 0.5.7')
    const map = way!.runs[0]!.map!
    // the table of another schema counts only when that schema is asked
    expect(map.objects.map(({ at }) => at).sort()).toEqual(['archive."shipments"', 'finance:Invoice', 'public."shipments"', 'service."agents"', 'service."request_items"', 'service."requests"', 'service."teams"'])
    expect(map.links).toEqual([{ from: { at: 'service."agents"', columns: ['team_id'] }, to: { at: 'service."teams"', columns: ['id'] } }, { from: { at: 'service."request_items"', columns: ['rma'] }, to: { at: 'service."requests"', columns: ['rma'] } }])
    const run = join(out, 'library/run-1')
    const calls = readFileSync(join(run, 'calls.txt'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as [string[], string[]])
    expect(calls.map(([[command]]) => command)).toEqual(['import-sql', 'import-sql', 'import-sql', '-I', 'import-json-schema'])
    // it gets no variable of the developer, and of the company only what the reader may see
    expect(calls.flatMap(([, names]) => names)).not.toContain('TEST_DATABASE_URL')
    expect(calls[3]![0].filter((one) => one.endsWith('.tsv')).length).toBeGreaterThan(35)
    expect(readFileSync(join(run, 'head.txt'), 'utf8')).toMatch(/^rma\tpos\t.*\n\S+\t1\t/)
    expect(calls[0]![0][1]).toMatch(/^postgresql\+psycopg2:\/\/stockly_reader:/)
    expect(await isThere(calls[0]![0][1]!)).toBe(false)
  })
  test('without its look at the values gives only what the database and the file declare', async () => {
    install('declared', LIBRARY)
    const { way, out } = await measure('declared', ['--way', 'library-declared', '--runs', '1'])
    expect(way!.name).toBe('schema-automator 0.5.7, without its look at the values')
    expect(way!.runs[0]!.map!.links).toHaveLength(1)
    expect(existsSync(join(out, 'library-declared/run-1/values.yaml'))).toBe(false)
  })
  test('that breaks off leaves a run without a map, with its last words', async () => {
    install('broken library', `require('node:fs').writeFileSync('address.txt', process.argv[3]); console.error('Traceback\\nValueError: too many values to unpack'); process.exit(1)`)
    const { exit, way, out } = await measure('broken library', ['--way', 'library', '--runs', '1'])
    expect(exit).toBe(1)
    expect(await isThere(readFileSync(join(out, 'library/run-1/address.txt'), 'utf8'))).toBe(false)
    expect(way!.runs[0]).toMatchObject({ map: null, why: expect.stringContaining('ValueError: too many values to unpack') })
    // once more in the same folder: what the first time left is gone
    writeFileSync(join(out, 'library/old.txt'), 'old')
    expect((await measure('broken library', ['--way', 'library', '--runs', '1'])).way!.runs).toHaveLength(1)
    expect(existsSync(join(out, 'library/old.txt'))).toBe(false)
  })
  test.skipIf(process.platform === 'win32')('that cannot be installed is a wrong call, and leaves no half of it', async () => {
    const programs = join(root, 'programs')
    mkdirSync(programs)
    program(join(programs, 'uv'), `const [, , , command, ...rest] = process.argv; if (command === 'venv') require('node:fs').mkdirSync(rest.at(-1) + '/bin', { recursive: true }); else { console.error('No way to pypi.org'); process.exit(1) }`)
    const { exit, error, way, out } = await measure('not installed', ['--way', 'library'], { PATH: `${programs}:${process.env.PATH}` })
    expect({ exit, error, way }).toEqual({ exit: 2, error: 'uv pip did not work: No way to pypi.org\n', way: null })
    expect(readdirSync(out)).toEqual([])
  })
})

describe('a coding agent', () => {
  const run = (name: string, code: string, more: string[] = [], version = `console.log('made-up 1.0'); process.exit(0)`) => measure(name, ['--way', 'agent', '--runs', '1', '--key', 'MADE_UP_KEY', ...more, '--', program(join(root, `${name}.js`), `if (process.argv[2] === '--version') { ${version} }\n${code}`), '--quiet'], { MADE_UP_KEY: KEY, ANOTHER_SECRET: 'another-made-up-secret' })
  const WRITES = `
const { mkdirSync, readFileSync, readdirSync, writeFileSync } = require('node:fs')
const { spawnSync } = require('node:child_process')
const task = readFileSync(0, 'utf8')
writeFileSync('seen.json', JSON.stringify({ task, words: process.argv.slice(2), variables: Object.keys(process.env), key: process.env.MADE_UP_KEY.length, files: readdirSync('.', { recursive: true }) }))
for (const kind of ['objects', 'links']) mkdirSync('package/ontology/' + kind, { recursive: true })
const source = '{ kind: database, ref: company }'
writeFileSync('package/ontology/objects/team.yaml', 'id: team\\ntitle: Team\\nstate: draft\\ntable: service.teams\\nkey: [id]\\nfields: { id: { type: integer, title: Number } }\\nsource: ' + source + '\\n')
writeFileSync('package/ontology/objects/agent.yaml', 'id: agent\\ntitle: Person at the desk\\nstate: draft\\ntable: service.agents\\nkey: [id]\\nfields: { id: { type: integer, title: Number }, team_id: { type: integer, title: Team } }\\nsource: ' + source + '\\n')
writeFileSync('package/ontology/links/team-of-agent.yaml', 'id: team-of-agent\\ntitle: Team of a person\\nstate: draft\\nfrom: { object: agent, fields: [team_id] }\\nto: { object: team, fields: [id] }\\nmany: from\\nsource: ' + source + '\\n')
const { status, stdout, stderr } = spawnSync('node', ['nexgile-agents.mjs', 'map', 'check', 'package', '--from-sql', 'COMPANY', '--name', 'company', '--json'], { encoding: 'utf8' })
writeFileSync('checked.json', stdout || stderr)
`
  test('gets the task, the documents, the guide and the check as its tool, and its own files are what counts', async () => {
    const { exit, error, way, out, said } = await run('agent', `${WRITES}\nconsole.log(JSON.stringify({ total_cost_usd: 0.25 }))`)
    expect({ exit, error }).toEqual({ exit: 0, error: '' })
    const folder = join(out, 'agent/run-1')
    const seen = JSON.parse(readFileSync(join(folder, 'seen.json'), 'utf8')) as { task: string; words: string[]; variables: string[]; key: number; files: string[] }
    expect(seen.task).toStartWith('# Your task: the business map of the returns desk')
    expect(seen.words).toEqual(['--quiet'])
    expect(seen.files).toEqual(expect.arrayContaining(['nexgile-agents.mjs', 'documents/finance.yaml', 'documents/returns-procedure.md', 'documents/supplier-claims.txt', 'guide/package-format.md', 'package/agent-package.yaml'].map((path) => path.replaceAll('/', process.platform === 'win32' ? '\\' : '/'))))
    // nothing that has the answer
    expect(seen.files.filter((path) => /right|stockly|returns-desk/.test(path))).toEqual([])
    expect(seen.key).toBe(KEY.length)
    expect(seen.variables).toContain('COMPANY')
    for (const name of ['TEST_DATABASE_URL', 'ANOTHER_SECRET']) expect(seen.variables).not.toContain(name)

    expect(JSON.parse(readFileSync(join(folder, 'checked.json'), 'utf8'))).toMatchObject({ passed: 3, failed: 0 })
    expect(way).toMatchObject({ name: 'coding agent, agent.js', versions: { 'agent.js': 'made-up 1.0' }, runs: [{ money: { amount: '0.2500', currency: 'USD' }, map: { objects: [{ at: 'service.agents', key: ['id'] }, { at: 'service.teams', key: ['id'] }], links: [{ from: { at: 'service.agents', columns: ['team_id'] }, to: { at: 'service.teams', columns: ['id'] } }] } }] })
    expect(said).toContain('0.2500 USD')
    expect(said + JSON.stringify(way)).not.toContain(KEY)
  })
  test('that is not ready in time, or gives up, has not finished', async () => {
    // the second one gives up in its second run, and says why where others write their answer
    const [slow, gone] = await Promise.all([run('slow', 'setInterval(() => {}, 1000)', ['--seconds', '8']), run('gone', `if (process.cwd().endsWith('run-2')) { console.log('I cannot do that.'); process.exit(4) }`, ['--runs', '2'])])
    expect(slow).toMatchObject({ exit: 1, way: { runs: [{ map: null, why: 'it was not ready after 8 seconds.' }] } })
    expect(slow.said).toContain('Run 1: it was not ready after 8 seconds., after')
    expect(gone).toMatchObject({ exit: 1, way: { runs: [{ map: { objects: [] } }, { map: null, why: expect.stringMatching(/ended with 4: I cannot do that\.$/) }] } })
  })
  test('whose version nobody can ask is a wrong call', async () => {
    const { exit, error, way } = await run('no version', '', [], `console.error('Sign in first.'); process.exit(3)`)
    expect({ exit, error, way }).toEqual({ exit: 2, error: '“no version.js --version” ended with 3: Sign in first.\n', way: null })
  })
  test('that takes our drafts is not measured as one that made its own', async () => {
    const { exit, way } = await run('borrowed', `require('node:child_process').spawnSync('node', ['nexgile-agents.mjs', 'map', 'draft', 'package', '--from-sql', 'COMPANY', '--choose', 'service.teams'])`)
    expect(exit).toBe(1)
    expect(way!.runs[0]!.why).toContain('map draft')
  })
})

test('--compare puts the ways of one folder in order', async () => {
  const both = join(root, 'both')
  mkdirSync(both)
  for (const [folder, name] of [['ours', 'ours'], ['library', 'library'], ['agent', 'agent']] as const) writeFileSync(join(both, `${name}.json`), readFileSync(join(root, folder, `${name}.json`)))
  const { exit, said } = await measure('both', ['--compare'])
  expect(exit).toBe(0)
  expect(said).toMatch(/\*\*In order:\*\* our drafts, without a model \([\d,.]+ minutes\), /)
})
