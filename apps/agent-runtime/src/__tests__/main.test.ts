import { describe, expect, test } from 'bun:test'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import manifest from '../../package.json'
import { loginName } from '../login.ts'
import { main } from '../main.ts'
import { PEOPLE_USAGE } from '../people-command.ts'
import { RECORD_USAGE } from '../record-command.ts'
import { DEFAULT_PORT } from '../settings.ts'
import { readStopsCommand, STOPS_USAGE } from '../stops-command.ts'
import { readStudioCommand, STUDIO_USAGE } from '../studio-command.ts'
import { readTestCommand, TEST_USAGE } from '../test-command.ts'
import { DEVELOPMENT, ENV, SOUND } from './sound-settings.ts'

async function run(args: string[], env: Record<string, string> = {}) {
  const out: string[] = []
  const err: string[] = []
  return { code: await main(args, { out: (text) => out.push(text), err: (text) => err.push(text) }, env), out, err }
}

/** The usage stands last. What `help.test.ts` is about can stand before it. */
const usageOf = ({ code, out, err }: Awaited<ReturnType<typeof run>>) => ({ code, out, usage: err.at(-1) })

const file = (text: string): string => {
  const path = join(mkdtempSync(join(tmpdir(), 'agent-runtime-settings-')), 'runtime.yaml')
  writeFileSync(path, text)
  return path
}

describe('the program', () => {
  test('says its version', async () => {
    expect(await run(['version'])).toEqual({ code: 0, out: [manifest.version], err: [] })
  })

  test('refuses a command that it does not know, and no command, and says which there are', async () => {
    expect(await run(['fly'])).toEqual({ code: 2, out: [], err: ['Unknown command "fly". There are: run, check, migrate, record, stops, keys, settings, recovery, areas, people, rules, studio, report, test, simulate, improve, boxes, office, draft-map, check-map, try-read, try-models, version'] })
    expect(await run([])).toEqual({ code: 2, out: [], err: ['Name a command: run, check, migrate, record, stops, keys, settings, recovery, areas, people, rules, studio, report, test, simulate, improve, boxes, office, draft-map, check-map, try-read, try-models, version'] })
    for (const args of [['run', '--setting', 'x'], ['run', '--settings'], ['check', 'x'], ['check', '--settings', 'x', 'y']]) expect(usageOf(await run(args))).toEqual({ code: 2, out: [], usage: `Usage: ${args[0]} [--settings <file>]` })
    for (const args of [['migrate', 'x'], ['migrate', '--indexes', '--settings'], ['migrate', '--indexes', '--indexes']]) expect(usageOf(await run(args))).toEqual({ code: 2, out: [], usage: 'Usage: migrate [--indexes] [--settings <file>]' })
    expect(await run(['check', '--indexes'])).toEqual({ code: 2, out: [], err: ['There is no option --indexes.', 'Usage: check [--settings <file>]'] })
  })

  test('record: refuses what it does not know or what lacks something, and says how it is used', async () => {
    const wrong = [[], ['fly'], ['toString'], ['check'], ['check', '--area', ''], ['check', '--area'], ['check', '--area', 'finance', '--out', 'x'], ['check', 'finance'], ['export', '--area', 'finance'], ['forget', '--area', 'finance', '--case', 'c'], ['forget', '--area', 'finance', '--case', 'c', '--case', '', '--reason', 'r'], ['key', '--area', 'finance'],
      // days: both, in their order, in the calendar, and not together with one run or one case
      ...[['2026-12-01'], ['2026-12-31', '2026-12-01'], ['2026-11-01', '2026-11-31'], ['1 Dec', '31 Dec']].map(([from = '', to]) => ['export', '--area', 'finance', '--out', 'x', '--from', from, ...(to === undefined ? [] : ['--to', to])]),
      ['export', '--area', 'finance', '--out', 'x', '--to', '2026-12-31'], ...['--run', '--case'].map((one) => ['export', '--area', 'finance', '--out', 'x', '--from', '2026-12-01', '--to', '2026-12-31', one, 'r']),
      ['find', 'Ada Example'], ['find', '--text', ''], ['find', '--case', 'c'], ['forget', '--area', 'finance', '--case', 'c', '--reason', 'r', '--documents', 'maybe'], ['find', '--text', 'a', '--documents', 'keep'], ['export', '--area', 'finance', '--out', 'x', '--run', 'r', '--case', 'c'],
      // the files belong to one case, and their names are personal data
      ['export', '--area', 'finance', '--out', 'x', '--with-personal-data', '--files', 'f'], ['export', '--area', 'finance', '--out', 'x', '--case', 'c', '--files', 'f']]
    for (const args of wrong) expect([args, usageOf(await run(['record', ...args]))]).toEqual([args, { code: 2, out: [], usage: RECORD_USAGE }])
  })

  test('people: refuses what it does not know, and says how it is used', async () => {
    for (const args of [[], ['addresses'], ['fly', 'list.csv'], ['addresses', 'list.csv', '--force']]) expect([args, usageOf(await run(['people', ...args]))]).toEqual([args, { code: 2, out: [], usage: PEOPLE_USAGE }])
  })

  test('stops: refuses what is not said clearly, and says how it is used, before it opens anything', async () => {
    const why = ['--form', 'pause', '--reason', 'x']
    const wrong = [
      [], ['fly'], ['list', '--run', 'r'], ['set'], ['set', ...why], ['set', '--area', '', ...why], ['set', '--area', 'finance'], ['set', '--area', 'finance', '--form', 'pause'], ['set', '--area', 'finance', '--form', 'stop', '--reason', 'x'],
      ['set', '--area', 'finance', '--form', 'pause', '--reason', '  '], ['set', '--area', 'finance', '--tool', 'a', '--run', 'b', ...why], ['set', '--area', 'finance', '--tool', '', ...why],
      ['set', '--everything', '--area', 'finance', ...why], ['set', '--everything', '--tool', 'a', ...why], ['set', '--everything', '--allows-reserve', ...why],
      ['lift', '--reason', 'x'], ['lift', '--stop', 's'], ['lift', 's', '--reason', 'x'], ['lift', '--stop', 's', '--reason', 'x', '--area', 'finance'],
      // an end is a moment, and one without its zone could be anybody's
      ...['', 'tomorrow', '2027-01-10', '2027-01-10T06:00', '06:00'].map((until) => ['set', '--area', 'finance', '--until', until, ...why]), ['lift', '--stop', 's', '--reason', 'x', '--until', '2027-01-10T06:00:00Z'],
    ]
    for (const args of wrong) expect([args, usageOf(await run(['stops', ...args]))]).toEqual([args, { code: 2, out: [], usage: STOPS_USAGE }])
    expect(readStopsCommand(['set', '--area', 'finance', '--model', 'glm-4', '--allows-reserve', '--by', 'Otto', ...why])).toEqual({ what: 'set', everything: false, area: 'finance', by: 'Otto', stop: { covers: 'model', id: 'glm-4', form: 'pause', allowsReserve: true, reason: 'x', until: null } })
    expect(readStopsCommand(['set', '--area', 'finance', '--connection', 'ledger', '--until', '2027-01-10T06:00:00+01:00', ...why])).toMatchObject({ stop: { covers: 'connection', until: new Date('2027-01-10T05:00:00Z') } })
    expect(readStopsCommand(['set', '--everything', '--until', '2027-01-10T06:00:00Z', ...why])).toMatchObject({ everything: true, until: new Date('2027-01-10T06:00:00Z') })
    expect(readStopsCommand(['set', '--area', 'finance', '--release', 'r-1', '--by', 'Otto', ...why])).toMatchObject({ stop: { covers: 'release', id: 'r-1' } })
    expect(readStopsCommand(['set', '--area', 'finance', ...why])).toMatchObject({ stop: { covers: 'area', id: null, allowsReserve: false }, by: expect.stringMatching(/./) })
  })

  test('who works on the machine has a name in the record, also where the environment has none', () => {
    expect(loginName({ USER: 'otto' })).toBe('otto')
    expect(loginName({ USERNAME: 'Otto on Windows' })).toBe('Otto on Windows')
    if (process.platform !== 'win32') expect(loginName({})).toBe(Bun.spawnSync(['id', '-un']).stdout.toString().trim())
    expect(loginName({}, 4_000_000_001)).toBe('user 4000000001')
  })

  test('studio: refuses what it does not know or what lacks something, and says how it is used', async () => {
    const wrong = [[], ['fly'], ['toString'], ['pair'], ['pair', '--code'], ['pair', '--code', ''], ['pair', 'AAAA-BBBB-CCCC-DDDD'], ['pair', '--code', 'x', '--by', ''], ['status', '--code', 'x'], ['status', '--by', 'x'], ['leave', '--code', 'x'], ['leave', 'now']]
    for (const args of wrong) expect([args, usageOf(await run(['studio', ...args]))]).toEqual([args, { code: 2, out: [], usage: STUDIO_USAGE }])
    expect(readStudioCommand(['pair', '--code', 'c', '--by', 'Otto', '--settings', 'x.yaml'])).toEqual({ what: 'pair', code: 'c', by: 'Otto', settings: 'x.yaml' })
    expect(readStudioCommand(['leave'])).toEqual({ what: 'leave', by: expect.stringMatching(/./) })
    expect(readStudioCommand(['status'])).toEqual({ what: 'status' })
  })

  test('test: refuses what it does not know, what lacks something and a number that says nothing', async () => {
    const one = ['--package', 'a.tar.gz']
    const wrong = [
      [], ['a.tar.gz'], ['--package'], ['--package', ''], [...one, 'more'], [...one, '--fly'], [...one, '--settings', ''], [...one, '--only', ''], [...one, '--only', 'a', '--only', ''],
      ...['0', '-1', '1.5', '101', 'many', ''].map((number) => [...one, '--runs', number]), [...one, '--at-once', '101'], [...one, '--minutes', '1441'],
      // a release needs every test, and the others stand in its report alone
      [...one, '--release', '--only', 'a'], [...one, '--before', 'b.tar.gz'], [...one, '--locked', 'c.json'], [...one, '--area', ''], [...one, '--by', 'person:mia@acme.test'],
      [...one, '--against', 'nobody'], [...one, '--against', ''], [...one, '--release', '--against', 'one-agent'],
      ...['', 'tomorrow', '2028-02-29', '2027-02-29T12:00:00Z', '2028-02-29T12:00:00'].map((time) => [...one, '--at', time]), [...one, '--release', '--at', '2028-02-29T12:00:00Z'],
    ]
    for (const args of wrong) expect([args, usageOf(await run(['test', ...args]))]).toEqual([args, { code: 2, out: [], usage: TEST_USAGE }])
    expect(readTestCommand([...one, '--only', 'a', '--only', 'b', '--runs', '5', '--at-once', '1', '--minutes', '10', '--settings', 'x.yaml'])).toEqual({ package: 'a.tar.gz', only: ['a', 'b'], runs: 5, atOnce: 1, longestMs: 600_000, settings: 'x.yaml', release: null })
    expect(readTestCommand([...one, '--with', 'c.tar.gz', '--with', 'd.tar.gz'])).toEqual({ package: 'a.tar.gz', with: ['c.tar.gz', 'd.tar.gz'], release: null })
    expect(readTestCommand([...one, '--with', ''])).toBeNull()
    expect(readTestCommand([...one, '--at', '2028-02-29T23:58:00+01:00'])).toEqual({ package: 'a.tar.gz', at: '2028-02-29T23:58:00+01:00', release: null })
    expect(readTestCommand([...one, '--against', 'one-agent', '--only', 'a'])).toEqual({ package: 'a.tar.gz', only: ['a'], againstOneAgent: true, release: null })
    expect(readTestCommand([...one, '--release', '--before', 'b.tar.gz', '--by', 'person:mia@acme.test'])).toEqual({ package: 'a.tar.gz', release: { before: 'b.tar.gz', locked: null, by: 'person:mia@acme.test' } })
    expect(readTestCommand([...one, '--release'])).toMatchObject({ release: { before: null, by: 'agent-runtime test' } })
    expect(readTestCommand([...one, '--release', '--locked', 'c.json', '--area', 'try-out'])).toMatchObject({ area: 'try-out', release: { locked: 'c.json' } })
    expect(readTestCommand([...one, '--release', '--first-models'])).toMatchObject({ release: { before: null, firstModels: true } })
    expect(readTestCommand([...one, '--first-models'])).toBeNull()
    expect(readTestCommand([...one, '--area', 'try-out', '--pages-on-input'])).toEqual({ package: 'a.tar.gz', area: 'try-out', pagesOnInput: true, release: null })
    expect(readTestCommand([...one, '--pages-on-input'])).toBeNull()
  })

  test('test: beside a Runtime with real work, only in an area for tests and with a server for its databases. What is wrong is said to a program too', async () => {
    const settings = (more: string) => file(SOUND.replace("  sales:\n", `  try-out: { name: Try out, timeZone: Europe/Berlin, forTests: true, roles: { administrator: { people: [owner@acme.test] } } }\n  sales:\n`).replace('studio:\n', `studio:\n${more}`))
    const said = async (path: string, area: string, env = {}) => {
      const { code, out, err } = await run(['test', '--package', 'a.tar.gz', '--area', area, '--settings', path], { ...ENV, ...env })
      expect(out).toEqual([JSON.stringify({ problem: err.join('\n') })])
      expect(code).toBe(2)
      return err.join('\n')
    }
    expect(await said(settings(''), 'finance')).toBe('The area "finance" is for real work. Tests of a draft run only in one that the settings mark with "forTests".')
    expect(await said(settings(''), 'nowhere')).toBe('This Runtime has no area "nowhere".')
    expect(await said(settings(''), 'try-out')).toBe('The settings of this Runtime have no "studio.testDatabase".')
    const away = settings('  testDatabase: { url: { env: TESTS_URL }, ownerUrl: { env: TESTS_URL } }\n')
    expect(await said(away, 'try-out', { TESTS_URL: 'postgres://owner:hidden-word@127.0.0.1:1/postgres' })).toBe('The server of "studio.testDatabase" cannot be reached, or it makes no database.')
  })

  test('test: only in a Runtime for development, and only a package that can be read', async () => {
    const production = file(SOUND)
    const { code, out, err } = await run(['test', '--package', 'a.tar.gz', '--settings', production], ENV)
    expect({ code, out }).toEqual({ code: 2, out: [] })
    expect(err.join('\n')).toContain('development')
    const path = file(DEVELOPMENT)
    expect(await run(['test', '--package', 'gone.tar.gz', '--settings', path], ENV)).toEqual({ code: 2, out: [], err: ['gone.tar.gz: cannot be read (ENOENT)'] })
    writeFileSync(join(dirname(path), 'text.tar.gz'), 'no archive')
    expect(await run(['test', '--package', 'text.tar.gz', '--settings', path], ENV)).toEqual({ code: 2, out: [], err: [expect.stringMatching(/^text\.tar\.gz: \S/)] })
  })

  test('record key: prints the public key of the settings, the same each time, and never the key itself', async () => {
    const path = file(SOUND)
    const { code, out, err } = await run(['record', 'key', '--settings', path], ENV)
    expect({ code, err }).toEqual({ code: 0, err: [] })
    expect(Buffer.from(out[0]!, 'base64')).toHaveLength(32)
    expect(await run(['record', 'key'], { ...ENV, NEXGILE_AGENTS_SETTINGS: path })).toEqual({ code, out, err })
    expect((await run(['record', 'key', '--settings', path], { ...ENV, ENCRYPTION_KEY: Buffer.alloc(32, 8).toString('base64') })).out).not.toEqual(out)
    expect(out[0]).not.toBe(ENV.ENCRYPTION_KEY)
  })

  test('its port is not one of the local stack', () => {
    expect(DEFAULT_PORT).toBe(4150)
  })

  test('check: reads the file that is named, or the one of the environment', async () => {
    const path = file(SOUND)
    const good = { code: 0, out: [`${path}: every setting can be read. 2 areas: finance, sales.`], err: [] }
    expect(await run(['check', '--settings', path], ENV)).toEqual(good)
    expect(await run(['check'], { ...ENV, NEXGILE_AGENTS_SETTINGS: path })).toEqual(good)
  })

  test('check and run: a wrong setting ends with 2 and names its field, and so does a file that is not there', async () => {
    const path = file(SOUND.replace('listen: 127.0.0.1:0', 'listen: nowhere'))
    for (const command of ['check', 'run', 'migrate']) {
      const { code, out, err } = await run([command, '--settings', path], ENV)
      expect({ code, out }).toEqual({ code: 2, out: [] })
      expect(err[0]).toStartWith(`${path}: a setting is wrong.\nlisten (line 3): is not an address with a port`)
    }
    const { code, err } = await run(['run', '--settings', '/not/there.yaml'])
    expect(code).toBe(2)
    expect(err[0]).toContain('/not/there.yaml: cannot be read (ENOENT)')
  })

  test('run: a certificate that the settings name and that is not there is told by its field, and is not taken for the one of the database', async () => {
    const path = file(`${SOUND}network: { certificates: [./gone/authority.pem] }\n`)
    expect(await run(['run', '--settings', path], ENV)).toEqual({
      code: 2, out: [], err: [`${path}: a setting is wrong.\nnetwork.certificates.0: the file ./gone/authority.pem cannot be read`],
    })
  })

  test('migrate: needs the login of the owner', async () => {
    const settings = file(SOUND.replace(/ {2}ownerUrl.*\n/, ''))
    const { code, err } = await run(['migrate', '--settings', settings], ENV)
    expect(await run(['migrate', '--indexes', '--settings', settings], ENV)).toEqual({ code, out: [], err })
    expect(code).toBe(2)
    expect(err[0]).toContain('database.ownerUrl: is missing')
    expect(err[0]).toContain('The variable NEXGILE_AGENTS_DATABASE_OWNER_URL can hold it too')
  })

  test('migrate: says which machine does not answer and why, without a part of the login', async () => {
    const { code, out, err } = await run(['migrate', '--settings', file(SOUND)], { ...ENV, DB_OWNER_URL: 'postgres://owner:hidden-word@127.0.0.1:1/agents' })
    expect({ code, out, err }).toEqual({ code: 1, out: [], err: [expect.stringMatching(/^The database does not answer \(.+\)\. It is the one at 127\.0\.0\.1:1\. The machine is there, and nothing listens at this port\.$/)] })
  })

  test('says the version that an image names', () => {
    const say = (version: string) => Bun.spawnSync([process.execPath, join(import.meta.dir, '../main.ts'), 'version'], { env: { ...process.env, NEXGILE_AGENTS_VERSION: version } }).stdout.toString().trim()
    expect([say('1.2.3'), say('')]).toEqual(['1.2.3', manifest.version])
  }, 30_000)
})
