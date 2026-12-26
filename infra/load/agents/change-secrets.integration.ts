/**
 * The key of an installation is changed while cases are open, with the real programs and commands, as docs/agents/change-secrets.md says it (RTM-8, #1643).
 * A case waits at each place at which one can wait, and people, systems and workers go on with them meanwhile.
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { readFileSync, writeFileSync } from 'node:fs'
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
beforeAll(async () => {
  company = openCompany()
  const connections = `      ledger: { kind: http, settings: { url: "${company.url}/ledger", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }\n      own: { kind: worker }\n`
  const key = () => Buffer.from(crypto.getRandomValues(new Uint8Array(32))).toString('base64')
  world = await Installation.open({ programs: 2, files: everyKind(), around: { connections, modelUrl: `${company.url}/model/v1`, env: { SECOND_KEY: key(), THIRD_KEY: key() } } })
}, 120_000)
afterAll(async () => {
  await world?.close()
  await company?.stop()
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

interface Line { level: string; event: string; key?: string }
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
