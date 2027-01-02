/** `nexgile-agents dev` (ADK-3) as a process, with this program, a database and a made-up vendor of a model. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { startVendors, type MadeUpVendors } from '@nexgile/agent-runtime/testing'
import { SQL } from 'bun'
import { cpSync, existsSync, mkdirSync, readFileSync, renameSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:net'
import { join } from 'node:path'
import { comeIn, devFolders, type Dev, type DevFolders } from './dev-command.ts'

const LETTER = 'The lamp arrived broken. I want my money back.'
const ACTIVE = /^(\S+ \S+) is active(?:, after (\d+\.\d) s)?/
const LINK = /^Open (http:\/\/127\.0\.0\.1:(\d+)\/sign-in\/development\?key=\S+)$/
const READY = /^A saved file is in use for the next run\. Ctrl\+C ends everything\.$/

let folders: DevFolders
let vendors: MadeUpVendors
/** With a price for its calls, so that a budget means something. */
const priced = () => `models:
  connections:
    made-up: { kind: openai-compatible, address: ${vendors.address}/v1, key: { env: MADE_UP_KEY } }
  roles:
    main: { connection: made-up, model: made-up, prices: { input: "1.00", output: "5.00" } }
`
const KEY = { MADE_UP_KEY: 'hidden-word' }
beforeAll(async () => {
  folders = await devFolders()
  vendors = await startVendors()
}, 30_000)
afterAll(async () => {
  await vendors?.close()
  await folders?.remove()
})

const change = (path: string, from: string, to: string): void => {
  const text = readFileSync(path, 'utf8')
  if (!text.includes(from)) throw new Error(`${path} has no ${from}`)
  writeFileSync(path, text.replace(from, () => to))
}

/** Starts `dev`, waits until it is ready, and comes in as the developer. */
async function ready(folder: string, options: string[] = [], env = {}): Promise<{ dev: Dev; link: string; port: number; developer: Awaited<ReturnType<typeof comeIn>> }> {
  const dev = folders.start(folder, options, env)
  const [, link, port] = await dev.line(LINK)
  await dev.line(READY)
  return { dev, link: link!, port: Number(port), developer: await comeIn(link!, 'developer@localhost') }
}

async function run(developer: Awaited<ReturnType<typeof comeIn>>, letterId: string): Promise<{ id: string; state: string; release: { version: string }; isTest: boolean; error: { code: string } | null }> {
  vendors.plan({ kind: 'text', text: ['{"topic":', '"refund"}'] })
  const { status, body } = await developer.call('POST', '/workflows/sort-letter/runs', { input: { letterId, letter: LETTER } })
  if (status !== 201) throw new Error(JSON.stringify(body))
  for (const end = performance.now() + 20_000; ; await Bun.sleep(20)) {
    const { body: found } = await developer.call('GET', `/runs/${body.runId}`)
    if (['done', 'failed', 'canceled'].includes(found.state)) return found
    if (performance.now() > end) throw new Error(`The run does not end: ${JSON.stringify(found)}`)
  }
}

const isTaken = (port: number): Promise<boolean> =>
  new Promise((done) => {
    const server = createServer()
    server.once('error', () => done(true))
    server.listen(port, '127.0.0.1', () => server.close(() => done(false)))
  })

/** Nobody listens at the port, and nobody is in the database. It may take a moment when `dev` could say nothing any more. */
async function nothingRuns(folder: string, port: number): Promise<void> {
  const { id } = JSON.parse(readFileSync(join(folder, '.nexgile/dev/keys.json'), 'utf8')) as { id: string }
  const sql = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
  try {
    for (const end = performance.now() + 20_000; ; await Bun.sleep(50)) {
      const [{ inside }] = (await sql`select count(*)::int as inside from pg_stat_activity where datname = ${`nexgile_dev_${id}`}`) as [{ inside: number }]
      if (inside === 0 && !(await isTaken(port))) return
      if (performance.now() > end) throw new Error(`Something still runs: ${inside} are in the database`)
    }
  } finally {
    await sql.close()
  }
}

describe('one folder', () => {
  let folder: string
  let link: string
  let first: string
  beforeAll(() => {
    folder = folders.init('letters')
    writeFileSync(join(folder, '.nexgile-dev.yaml'), priced())
  })

  test('from the folder to a finished run; a saved budget holds for the next run, and an error in a file leaves the last good version', async () => {
    const dev = folders.start(folder, [], KEY)
    const [, version] = await dev.line(ACTIVE)
    expect(version).toMatch(/^letters 0\.1\.0-dev\.\d+$/)
    link = (await dev.line(LINK))[1]!
    const developer = await comeIn(link, 'developer@localhost')
    const done = await run(developer, 'L-1')
    first = done.id
    expect(done).toMatchObject({ state: 'done', isTest: true })
    expect(`letters ${done.release.version}`).toBe(version!)
    expect(vendors.seen.at(-1)!.headers.authorization).toBe('Bearer hidden-word')

    const agent = join(folder, 'agents/reader.yaml')
    const saved = performance.now()
    change(agent, 'amount: "0.05"', 'amount: "0.0001"')
    const [, second, told] = await dev.line(ACTIVE)
    const active = performance.now() - saved
    // until it is in use, and not until its files were read
    expect(Number(told) * 1_000).toBeGreaterThan(active / 2)
    expect(second).not.toBe(version)
    const poor = await run(developer, 'L-2')
    expect({ state: poor.state, version: `letters ${poor.release.version}` }).toEqual({ state: 'failed', version: second! })
    console.log(`A saved limit is in use after ${Math.round(active)} ms`)
    expect(active).toBeLessThan(2_000)

    change(agent, 'max_model_calls: 3', 'most_model_calls: 3')
    await dev.line(/^letters\/agents\/reader\.yaml:\d+:1 unknown_field most_model_calls: /)
    await dev.line(new RegExp(`^1 error\\. New runs still take ${second}\\.$`))
    expect((await run(developer, 'L-3')).release.version).toBe(poor.release.version)

    // the same files as before the error: nothing is installed again
    change(agent, 'most_model_calls: 3', 'max_model_calls: 3')
    await dev.line(new RegExp(`^${second} is active, as before\\.$`))
    change(agent, 'amount: "0.0001"', 'amount: "0.05"')
    await dev.line(ACTIVE)
    expect((await run(developer, 'L-4')).state).toBe('done')

    dev.process.kill('SIGINT')
    expect(await dev.ended).toBe(0)
    // on Windows no program can send Ctrl+C to another one: what stands there then is an end without a word
    if (process.platform !== 'win32') await dev.line(/^Everything is stopped\. The next "nexgile-agents dev" goes on with these runs\.$/)
    expect(dev.read()).not.toContain('hidden-word')
    await nothingRuns(folder, Number(new URL(link).port))
  }, 90_000)

  test('the next start has the same address, the same key and the runs of before, and installs nothing again', async () => {
    const { dev, link: again, developer } = await ready(folder, [], KEY)
    expect(again).toBe(link)
    expect(dev.read()).toMatch(/^letters 0\.1\.0-dev\.\d+ is active, as before\.$/m)
    expect((await developer.call('GET', '/runs')).body.runs).toHaveLength(4)
    expect((await developer.call('GET', `/runs/${first}`)).body.state).toBe('done')
    // those that no run used are gone: 0.1.0-dev.1 to 3 have runs
    expect((await developer.call('GET', '/releases')).body.releases).toHaveLength(3)

    const twice = await folders.call(['dev', folder], KEY)
    expect(twice).toEqual({ exit: 1, error: '"dev" works in letters already, in another window. End it there with Ctrl+C.\n' })
    // killed without a word: what it started ends all the same
    dev.process.kill('SIGKILL')
    expect(await dev.ended).toBe(process.platform === 'win32' ? 0 : null)
    await nothingRuns(folder, Number(new URL(link).port))
  }, 90_000)

  test('settings: a mistake says its place and changes nothing, and other settings start the Runtime again', async () => {
    const file = join(folder, '.nexgile-dev.yaml')
    const { dev, developer } = await ready(folder, [], KEY)
    writeFileSync(file, `${priced()}timeZone: Mars/Nowhere\nconnections:\n  ledger: { kind: http, settings: { url: "http://192.0.2.1", sign_in: none } }\n`)
    await dev.line(/^letters\/\.nexgile-dev\.yaml:6:1 wrong_setting timeZone: is not a time zone/)
    await dev.line(/^letters\/\.nexgile-dev\.yaml:8:\d+ wrong_setting connections\.ledger\.settings\.url: This address is not encrypted/)
    await dev.line(/^2 errors\. The Runtime goes on with the settings of before\.$/)
    writeFileSync(file, `${priced()}timeZone: Asia/Tokyo\n`)
    await dev.line(/^The Runtime is back, after \d+\.\d s\.$/)
    await dev.line(/ is active, as before\.$/)
    // the session of before still holds
    expect((await developer.call('GET', '')).body).toMatchObject({ timeZone: 'Asia/Tokyo' })
    dev.process.kill('SIGTERM')
    expect(await dev.ended).toBe(0)

    writeFileSync(file, 'models: { roles: { main: { connection: gone, model: m } }, prices: 1 }\n')
    const ended = await folders.call(['dev', folder])
    expect(ended).toEqual({ exit: 1, error: expect.stringMatching(/^letters\/\.nexgile-dev\.yaml:1:60 wrong_setting models\.prices: There is no such setting here\. Possible are connections, exchangeRates, roles\.\n1 error\.\n$/) })
    writeFileSync(file, 'models: { roles: { main: { connection: gone, model: m } } }\n')
    expect(await folders.call(['dev', folder])).toEqual({ exit: 1, error: expect.stringMatching(/^letters\/\.nexgile-dev\.yaml:1:28 wrong_setting models\.roles\.main\.connection: there is no connection "gone"\n1 error\.\n$/) })
    writeFileSync(file, `key: hidden-word\nkey: [\n`)
    const broken = await folders.call(['dev', folder])
    expect(broken.exit).toBe(1)
    expect(broken.error).toContain('This is no YAML')
    expect(broken.error).not.toContain('hidden-word')
    writeFileSync(file, priced())
  }, 90_000)

  test('--forget deletes the database, its login and the keys', async () => {
    expect(await folders.left()).toHaveLength(2)
    expect(await folders.call(['dev', folder, '--forget', '--yes'])).toEqual({ exit: 0, error: 'Deleted. The next "nexgile-agents dev" begins anew.\n' })
    expect(await folders.left()).toEqual([])
    expect(existsSync(join(folder, '.nexgile/dev'))).toBe(false)
  })
})

/** The package of `init` in short, in code. */
const IN_CODE = `import { agent, agentPackage, money, oneOf, role, text, workflow } from '@nexgile/adk'
import { MONEY } from './limits.ts'

const reader = agent('reader', { role: 'You sort letters.', instructions: 'Say what the letter is about.', model: 'main', mode: 'read', tools: [], input: { letter: text({ maxLength: 2000 }) }, output: { topic: oneOf('refund', 'other') }, budget: { money: money(MONEY, 'EUR') }, maxModelCalls: 2 })
const sortLetter = workflow('sort-letter', { timeZone: 'UTC', case: { key: ({ input }) => input.letterId }, triggers: [{ id: 'by-hand', kind: 'manual' }], input: { letterId: text({ maxLength: 40 }), letter: text({ maxLength: 2000 }) }, deadline: '1h' }, (w) => {
  const read = w.agent('read', reader, { letter: w.input.letter })
  w.end('sorted', { message: \`It is about \${read.output.topic}.\` })
})
export default agentPackage({ name: 'letters', version: '0.1.0', title: 'Letters', description: 'Sorts letters.', owner: role('support-lead'), models: { main: {} }, contents: [sortLetter] })
`

test('a package in code: a saved file of the project is in use for the next run, and a mistake leads to its line', async () => {
  const folder = join(folders.root, 'in code')
  mkdirSync(join(folder, 'src'), { recursive: true })
  mkdirSync(join(folders.root, 'node_modules/@nexgile'), { recursive: true })
  symlinkSync(join(import.meta.dir, '../../../../packages/adk'), join(folders.root, 'node_modules/@nexgile/adk'), 'junction')
  writeFileSync(join(folder, 'package.json'), '{ "type": "module", "nexgile": { "entry": "src/index.ts" } }')
  writeFileSync(join(folder, 'src/index.ts'), IN_CODE)
  const limits = join(folder, 'src/limits.ts')
  writeFileSync(limits, "export const MONEY = '0.05'\n")
  writeFileSync(join(folder, '.nexgile-dev.yaml'), priced())
  const { dev, developer } = await ready(folder, [], KEY)
  expect((await run(developer, 'C-1')).state).toBe('done')

  // a file that the entry loads: each look runs the code anew, and nothing of the last one is left
  writeFileSync(limits, "export const MONEY = '0.0001'\n")
  const [, second] = await dev.line(ACTIVE)
  const poor = await run(developer, 'C-2')
  expect({ state: poor.state, version: `letters ${poor.release.version}` }).toEqual({ state: 'failed', version: second! })

  writeFileSync(limits, "export const MONEY = = '0.05'\n")
  await dev.line(/^in code\/src\/limits\.ts:1:22 project_failed SyntaxError: /)
  await dev.line(new RegExp(`^1 error\\. New runs still take ${second}\\.$`))
  writeFileSync(limits, "export const MONEY = '5 cents'\n")
  await dev.line(/^in code\/src\/index\.ts:4:\d+ wrong_value agents\/reader\.yaml budget\.money\.amount: /)
  writeFileSync(limits, "export const MONEY = '0.05'\n")
  await dev.line(ACTIVE)
  expect((await run(developer, 'C-3')).state).toBe('done')
  // what was installed is no change: a folder of thousands of files
  mkdirSync(join(folder, 'node_modules/something'), { recursive: true })
  writeFileSync(join(folder, 'node_modules/something/index.js'), '')
  await Bun.sleep(1_500)
  dev.process.kill('SIGINT')
  expect(await dev.ended).toBe(0)
  expect(dev.read().match(/ is active/g)).toHaveLength(3)
}, 90_000)

describe('two folders', () => {
  test('work at the same time with an address, a database and a key of their own', async () => {
    const both = ['red', 'blue'].map((name) => folders.init(name))
    const options = ['--model', 'made-up', '--model-service', `${vendors.address}/v1`]
    const started = await Promise.all(both.map((folder) => ready(folder, options)))
    const [red, blue] = started as [typeof started[0], typeof started[0]]
    expect(red.port).not.toBe(blue.port)
    // one after the other, because they share the made-up vendor
    for (const { developer } of started) expect((await run(developer, 'L-1')).state).toBe('done')
    for (const [at, { developer }] of started.entries()) expect((await developer.call('GET', '/runs')).body.runs.map((one: { package: string }) => one.package)).toEqual([['red', 'blue'][at]])
    // the key of one does not open the other
    const other = await fetch(red.link.replace(`:${red.port}/`, `:${blue.port}/`), { redirect: 'manual' })
    expect(other.status).toBe(403)
    red.dev.process.kill('SIGINT')
    expect(await red.dev.ended).toBe(0)
    expect((await run(blue.developer, 'L-2')).state).toBe('done')
    blue.dev.process.kill('SIGINT')
    expect(await blue.dev.ended).toBe(0)
  }, 90_000)

  test('a copy begins anew, and a folder that was moved keeps its runs', async () => {
    const red = join(folders.root, 'red')
    const keysOf = (folder: string) => JSON.parse(readFileSync(join(folder, '.nexgile/dev/keys.json'), 'utf8')) as { id: string; development: string }
    const { id, development } = keysOf(red)
    const options = ['--model', 'made-up', '--model-service', `${vendors.address}/v1`]
    const copy = join(folders.root, 'green')
    cpSync(red, copy, { recursive: true })
    const copied = await ready(copy, options)
    expect((await copied.developer.call('GET', '/runs')).body.runs).toEqual([])
    copied.dev.process.kill('SIGINT')
    expect(await copied.dev.ended).toBe(0)
    expect(keysOf(copy).id).not.toBe(id)
    expect(keysOf(copy).development).not.toBe(development)

    const moved = join(folders.root, 'brown')
    renameSync(red, moved)
    const { dev, developer } = await ready(moved, options)
    expect(keysOf(moved).id).toBe(id)
    expect((await developer.call('GET', '/runs')).body.runs).toHaveLength(1)
    dev.process.kill('SIGINT')
    expect(await dev.ended).toBe(0)
  }, 90_000)
})

describe('what stands in the way', () => {
  let folder: string
  beforeAll(() => {
    folder = folders.init('ways')
  })

  test('without a model and without the address of a business system it says what to write, goes on, and takes the file at once', async () => {
    const refund = join(folders.root, 'refund')
    cpSync(join(import.meta.dir, '../../../../packages/agent-spec/fixtures/v1/refund'), refund, { recursive: true })
    const dev = folders.start(refund, [])
    await dev.line(/^There is no model for the role main\. Set ANTHROPIC_API_KEY or OPENAI_API_KEY and start again, or name one with --model and --model-service\.$/)
    await dev.line(/^The package uses the connection ledgerly\. Say in refund\/\.nexgile-dev\.yaml where to find it, for example:$/)
    const [, example] = await dev.line(/^(connections:\n {2}ledgerly: .+)$/)
    await dev.line(/^Nothing is active yet\.$/)
    const [, link] = await dev.line(LINK)
    // what it says works as it is
    writeFileSync(join(refund, '.nexgile-dev.yaml'), `${priced()}${example}\n`)
    await dev.line(/^refund 1\.0\.0-dev\.\d+ is active, after \d+\.\d s: 14 files, no findings\.$/)

    // everybody here may approve, and no agent waits for somebody who answers for it
    const developer = await comeIn(link!, 'developer@localhost')
    expect((await developer.call('GET', '/identities')).body.missing).toEqual([])
    const { body: who } = await developer.call('GET', '/people?role=finance-head')
    expect(who.people.map(({ name }: { name: string }) => name).sort()).toEqual(['Colleague', 'Developer', 'Second colleague'])
    dev.process.kill('SIGINT')
    expect(await dev.ended).toBe(0)
  }, 90_000)

  test('a port that is taken: one that was named is refused, and else the next free one is used', async () => {
    const server = createServer()
    const port = await new Promise<number>((done) => server.listen(0, '127.0.0.1', () => done((server.address() as { port: number }).port)))
    try {
      expect(await folders.call(['dev', folder, '--port', String(port)])).toEqual({ exit: 1, error: `The port ${port} is taken by another program. Give another one with --port, or none: then "dev" takes one that is free.\n` })
      // the port of the last time is taken now
      const options = ['--model', 'made-up', '--model-service', `${vendors.address}/v1`]
      writeFileSync(join(folder, '.nexgile/dev/state.json'), JSON.stringify({ port }))
      const { dev, port: other } = await ready(folder, options)
      expect(other).not.toBe(port)
      dev.process.kill('SIGINT')
      expect(await dev.ended).toBe(0)
    } finally {
      server.close()
    }
  }, 60_000)

  test('Ctrl+C before it is ready leaves nothing either', async () => {
    const settings = join(folder, '.nexgile/dev/runtime.yaml')
    rmSync(settings)
    const dev = folders.start(folder, ['--model', 'made-up', '--model-service', `${vendors.address}/v1`])
    // its settings are written, and its process begins
    for (const end = performance.now() + 20_000; !existsSync(settings); await Bun.sleep(5)) if (performance.now() > end) throw new Error(dev.read())
    dev.process.kill('SIGINT')
    expect(await dev.ended).toBe(0)
    await nothingRuns(folder, JSON.parse(readFileSync(join(folder, '.nexgile/dev/state.json'), 'utf8')).port)
  }, 60_000)

  test.skipIf(process.platform === 'win32')('the Runtime that ends by itself ends the command, with the reason', async () => {
    const { dev } = await ready(folder, ['--model', 'made-up', '--model-service', `${vendors.address}/v1`])
    const children = Bun.spawnSync(['ps', '-eo', 'pid=,ppid=,args=']).stdout.toString().split('\n').map((line) => line.trim().split(/\s+/)).filter(([, parent, ...words]) => Number(parent) === dev.process.pid && words.includes('run'))
    expect(children).toHaveLength(1)
    process.kill(Number(children[0]![0]), 'SIGKILL')
    expect(await dev.ended).toBe(1)
    await dev.line(/^The Runtime ended by itself: .*All of its log is in ways\/\.nexgile\/dev\/runtime\.log\.$/)
  }, 60_000)

  test('a server where the login may make nothing, and one that is not there', async () => {
    const server = new SQL(process.env.TEST_DATABASE_URL!, { max: 1 })
    const name = `nexgile_test_poor_${crypto.randomUUID().slice(0, 8)}`
    await server.unsafe(`create role ${name} login password 'made-up'`)
    try {
      const url = new URL(process.env.TEST_DATABASE_URL!)
      Object.assign(url, { username: name, password: 'made-up' })
      expect(await folders.call(['dev', folder, '--database', 'POOR'], { POOR: url.href })).toEqual({ exit: 1, error: `The login "${name}" at ${url.host} may not make a database of its own for this folder. As an administrator there: alter role "${name}" createdb createrole;\n` })
      expect(await folders.call(['dev', folder, '--database', 'POOR'], { POOR: 'postgres://mia:hidden-word@127.0.0.1:9/x' })).toEqual({ exit: 1, error: 'Cannot reach the database at 127.0.0.1:9: nothing listens there (ECONNREFUSED).\n' })
    } finally {
      await server.unsafe(`drop role ${name}`)
      await server.close()
    }
  }, 60_000)

  test('its keys are for their owner alone, and git and the package do not see them', () => {
    const root = join(folder, '.nexgile/dev')
    if (process.platform !== 'win32') for (const name of ['keys.json', 'runtime.yaml', 'runtime.log']) expect({ name, mode: statSync(join(root, name)).mode & 0o077 }).toEqual({ name, mode: 0 })
    expect(readFileSync(join(root, '.gitignore'), 'utf8')).toBe('*\n')
    const { development, encryption, database, signing } = JSON.parse(readFileSync(join(root, 'keys.json'), 'utf8')) as Record<string, any>
    for (const secret of [development, encryption, database, signing.private_key]) for (const name of ['runtime.yaml', 'runtime.log']) expect(readFileSync(join(root, name), 'utf8')).not.toContain(secret)
  })

  test('a folder that is gone in the meantime ends it', async () => {
    const { dev, port } = await ready(folder, ['--model', 'made-up', '--model-service', `${vendors.address}/v1`])
    const { id } = JSON.parse(readFileSync(join(folder, '.nexgile/dev/keys.json'), 'utf8')) as { id: string }
    rmSync(folder, { recursive: true, force: true })
    expect(await dev.ended).toBe(1)
    await dev.line(/^The folder ways is gone\.$/)
    expect(await isTaken(port)).toBe(false)
    expect(id).toMatch(/^[0-9a-f]{12}$/)
  }, 60_000)
})
