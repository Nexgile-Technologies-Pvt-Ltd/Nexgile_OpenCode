/**
 * The key of an installation is changed while cases are open, with the real programs and commands, as docs/agents/change-secrets.md says it (RTM-8, #1643).
 * A case waits at each place at which one can wait, and people, systems and workers go on with them meanwhile.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { OpenCases } from '../../agent-runtime/every-kind/cases.ts'
import { type Company, openCompany } from '../../agent-runtime/every-kind/company.ts'
import { ALL_PLACES, everyKind } from '../../agent-runtime/every-kind/package.ts'
import { AREA, Installation, until } from './installation.ts'

/** The line of orders takes them one after the other: it belongs to the test of the load. */
const PLACES = ALL_PLACES.filter((place) => place !== 'line')
const WORDS = { words: () => 'Ada Example says so' }

let company: Company
let world: Installation
/** Where the keys of the finance system and of the model lie. */
const folder = mkdtempSync(join(tmpdir(), 'change-secrets-'))
const giveKey = (of: 'ledger' | 'model', key: string) => writeFileSync(join(folder, of), key)
beforeAll(async () => {
  company = openCompany()
  for (const one of ['ledger', 'model'] as const) {
    giveKey(one, `first-key-of-${one}`)
    company.takeKeys(one, `first-key-of-${one}`)
  }
  const connections = `      ledger: { kind: http, settings: { url: "${company.url}/ledger", sign_in: bearer }, secret: { file: ${join(folder, 'ledger')} } }\n      own: { kind: worker }\n`
  const key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')
  world = await Installation.open({ programs: 2, files: everyKind(), around: { connections, modelUrl: `${company.url}/model/v1`, modelKey: `{ file: ${join(folder, 'model')} }`, env: { SECOND_KEY: key(), THIRD_KEY: key() } } })
}, 120_000)
afterAll(async () => {
  await world?.close()
  await company?.stop()
  rmSync(folder, { recursive: true, force: true })
}, 60_000)

const FIRST = '{ id: load, key: { env: LOAD_KEY } }'
const FIRST_LOST = '{ id: load, lost: true }'
const SECOND = '{ id: second, key: { env: SECOND_KEY } }'
const THIRD = '{ id: third, key: { env: THIRD_KEY } }'

/** Gives one program these keys, and starts it again: the others go on. */
async function giveKeys(at: number, ...keys: string[]): Promise<void> {
  const file = join(world.folder, `runtime-${at + 1}.yaml`)
  writeFileSync(file, readFileSync(file, 'utf8').replace(/encryptionKeys:\n( {2}- .*\n)+/, `encryptionKeys:\n${keys.map((key) => `  - ${key}\n`).join('')}`))
  await world.restart(at)
}

interface Line { level: string; event: string; key?: string; code?: string }
const lines = (): Line[] => world.programs.flatMap(({ logFile }) => readFileSync(logFile, 'utf8').split('\n').filter((line) => line.startsWith('{')).map((line) => JSON.parse(line) as Line))
const errors = () => lines().filter(({ level }) => level === 'error')
const has = (event: string, key: string) => until(`${event} ${key}`, async () => lines().some((line) => line.event === event && line.key === key))

/** What each key has encrypted, in the database itself. */
const encrypted = async (): Promise<Record<string, number>> => {
  const rows = (await world.owner`
    select key, count(*)::int as count from (
      select convert_from(substring(data_key from 1 for position('\\x00'::bytea in data_key) - 1), 'UTF8') as key from cases where data_key is not null
      union all select key_id from hidden_values union all select key_id from secrets where key_id is not null
      union all select input_key from worker_calls union all select output_key from worker_calls where output_key is not null
    ) x group by 1`) as Array<{ key: string; count: number }>
  return Object.fromEntries(rows.map(({ key, count }) => [key, count]))
}

test('a new key: one program after the other gets it while people and systems go on with their cases, and then the old one goes', async () => {
  const cases = new OpenCases(world, company, WORDS)
  await cases.begin('before', PLACES, 2)
  await cases.settle(['before'])

  await giveKeys(1, SECOND, FIRST)
  await has('first_key_waits', 'second')
  // both programs begin cases and go on with them, whoever of them began
  await cases.begin('beside', PLACES, 2)
  await cases.move(['before'])
  await cases.settle(['beside'])
  expect(Object.keys(await encrypted())).toEqual(['load'])
  expect(world.command(['keys', 'renew'])).toMatchObject({ status: 1, said: expect.stringContaining('do not have the first key "second"') })

  await giveKeys(0, SECOND, FIRST)
  await has('first_key_encrypts', 'second')
  await cases.begin('after', PLACES, 2)
  await cases.settle(['after'])
  expect(Object.keys(await encrypted()).sort()).toEqual(['load', 'second'])
  // while all goes on
  const going = cases.move(['beside'])
  const renewed = world.command(['keys', 'renew'])
  expect(renewed).toMatchObject({ status: 0, said: expect.stringMatching(/^\d+ encrypted anew with the key "second"\.\nload: nothing is encrypted with it any more\. .*\n {4}\d+ signed lists? of the record\n$/) })
  await going
  expect(Object.keys(await encrypted())).toEqual(['second'])

  // the programs have only its name now, so nothing of these cases can need it
  await giveKeys(0, SECOND, FIRST_LOST)
  await giveKeys(1, SECOND, FIRST_LOST)
  await cases.finish(['before', 'beside', 'after'])
  expect(await cases.mistakes()).toEqual({})
  // the signatures of the record need it for good
  await giveKeys(0, SECOND, FIRST)
  await giveKeys(1, SECOND, FIRST)
  expect(await cases.unreadable('the version that wrote it')).toEqual([])
  expect(world.command(['record', 'check', '--area', AREA])).toMatchObject({ status: 0, said: expect.stringContaining('Nothing was changed, added or taken away.') })
  expect(errors()).toEqual([])
}, 240_000)

test('the login of the database: programs that are not let in any more wait, and a second login takes over without a pause', async () => {
  const cases = new OpenCases(world, company, WORDS)
  await cases.begin('login', PLACES, 4)
  await cases.settle(['login'])
  // a connection lives until it was idle for a minute: the engine still has its own, and the steps whose time comes get none, for longer than a step is tried again
  await world.letIn(false, 'agent-engine')
  await Bun.sleep(40_000)
  await world.letIn(false)
  await until('the programs notice it', async () => (await Promise.all(world.programs.map(({ address }) => fetch(`${address}/health/ready`)))).every(({ status }) => status === 503))
  for (const _ of world.programs) expect(await world.call('lead', 'GET', '/inbox')).toMatchObject({ status: 503, body: { error: { code: 'unavailable', message: expect.stringContaining('refuses the login of the Runtime, as after its password was changed') } } })
  await world.letIn(true)
  await until('both are ready again', async () => (await Promise.all(world.programs.map(({ address }) => fetch(`${address}/health/ready`)))).every(({ ok }) => ok))
  await cases.move(['login'])

  const takeAway = await world.anotherLogin()
  await cases.begin('second', PLACES, 2)
  await world.restart(1)
  await cases.settle(['second'])
  await world.restart(0)
  await takeAway()
  await cases.finish(['login', 'second'])
  expect(await cases.mistakes()).toEqual({})
  // nobody read of an error that is ours
  expect(errors().filter(({ code }) => code !== 'login_refused' && code !== 'unreachable')).toEqual([])
}, 240_000)

const troubles = async (): Promise<string[]> => ((await world.call('operator', 'GET', '/troubles')).body as { troubles: Array<{ code: string }> }).troubles.map(({ code }) => code)

test('the keys of a business system, of a model and of an agent of another kit: a stop holds what would fail, and open cases go on with the new ones', async () => {
  const cases = new OpenCases(world, company, WORDS)
  await cases.begin('keys', PLACES, 3)
  await cases.settle(['keys'])
  // the finance system takes one key at a time, so nothing may ask it between
  const goOn = await cases.stop()
  // an agent of another kit reads at once that a person has stopped it
  await cases.begin('held', PLACES.filter((place) => place !== 'door'), 1)
  company.takeKeys('ledger', 'second-key-of-ledger')
  await Bun.sleep(3_000)
  giveKey('ledger', 'second-key-of-ledger')
  await goOn()
  // the one of the model was taken back at once, because it had leaked. Its agents wait
  company.takeKeys('model', 'second-key-of-model')
  await cases.begin('model', ['agent'], 1)
  await until('an operator reads of it', async () => (await troubles()).includes('model.not_allowed'))
  giveKey('model', 'second-key-of-model')
  await cases.changeDoorKey()
  await cases.finish(['keys', 'held', 'model'])
  expect(await cases.mistakes()).toEqual({})
  expect(await troubles()).not.toContain('connection.refused')
}, 240_000)

test('a key that a business system does not take any more: an operator reads which connection it is, and the steps go on with a new one', async () => {
  const cases = new OpenCases(world, company, { ...WORDS, isBadDay: true })
  company.takeKeys('ledger', 'third-key-of-ledger')
  await cases.begin('refused', PLACES.filter((place) => place !== 'door'), 1)
  await until('an operator reads of it', async () => (await troubles()).includes('connection.refused'))
  await Bun.sleep(3_000)
  giveKey('ledger', 'third-key-of-ledger')
  await cases.finish(['refused'])
  expect(await cases.mistakes()).toEqual({})
  expect(cases.failures.filter((failure) => failure.endsWith(': sign_in_needed')).length).toBeGreaterThan(0)
  // one entry, however many cases met it
  expect((await world.owner`select about::text as about from troubles where code = 'connection.refused' and times <= 2`) as unknown[]).toEqual([{ about: '{"connection": "ledger"}' }])
  const said = lines().map((line) => JSON.stringify(line)).join(' ')
  expect(said).not.toMatch(/-key-of-(ledger|model)/)
}, 240_000)

test('a key that nobody has any more: its open cases go to their end or say why not, and new ones work as ever', async () => {
  const [lost, other] = [new OpenCases(world, company, WORDS), new OpenCases(world, company, WORDS)]
  await world.leave(1)
  await giveKeys(0, SECOND, FIRST)
  await lost.begin('lost', PLACES, 2)
  await lost.settle(['lost'])
  await expect(giveKeys(0, THIRD, FIRST_LOST)).rejects.toThrow('start_failed')
  expect(readFileSync(world.programs[0]!.logFile, 'utf8')).toMatch(/encryptionKeys: lacks the key "second"\. \d+ cases/)
  await giveKeys(0, THIRD, '{ id: second, lost: true }', FIRST_LOST)

  await other.begin('new', PLACES, 2)
  await Promise.all([lost.finish(['lost']), other.finish(['new'])])
  expect(await other.mistakes()).toEqual({})
  // the one that somebody let go again was over before that, too
  await until('the end of the last one', async () => ((await world.owner`select 1 from runs where ended_at is null`) as unknown[]).length === 0)
  const ends = (await world.owner`select workflow, state, error->>'message' as why from runs where state <> 'done' order by 1`) as Array<{ workflow: string; state: string; why: string }>
  // what they pay stood in a value that nobody can open
  const why = 'Nobody has the key "second" of the Runtime any more that opens the data of this case, so nothing was done.'
  expect(ends).toEqual([{ workflow: 'changed', state: 'failed', why }, { workflow: 'failed', state: 'failed', why }])
  expect([...company.paid.values()].filter((amounts) => amounts.length !== 1)).toEqual([])
  // every page opens. Of the record alone nobody can say that it is whole: the lists of before were signed with a lost key
  const wrong = await lost.unreadable('the version that wrote it')
  expect(wrong.filter((line) => !/^\/runs\/\S+\/check: 200 .*"code":"key_unknown"/.test(line))).toEqual([])
  expect(world.command(['record', 'check', '--area', AREA])).toMatchObject({ status: 1, said: expect.stringMatching(/the public key [0-9a-f]{16} was not given, so its signature cannot be checked\.\n$/) })
}, 240_000)
