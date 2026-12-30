/**
 * Two years of an installation, with the real programs and a clock that is put forward (#1680). The last days of the business map, of an
 * approved document, of who answers for an agent, of access keys and of a release key come one after the other. Somebody hears of each one in
 * time and once, and when they do what they read, no case fails, also none that was open in that night.
 *
 *     bun test ./infra/load/agents/two-years.integration.ts     needs TEST_DATABASE_URL, and takes less than a minute
 */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { existsSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { OpenCases } from '../../agent-runtime/every-kind/cases.ts'
import { type Company, openCompany } from '../../agent-runtime/every-kind/company.ts'
import { ALL_PLACES, everyKind } from '../../agent-runtime/every-kind/package.ts'
import { AREA, Installation, until } from './installation.ts'

const DAY = 86_400_000
/** The line of orders takes them one after the other: it belongs to the test of the load. */
const PLACES = ALL_PLACES.filter((place) => place !== 'line')

let company: Company
let world: Installation
/** At six in the morning (UTC) of the day after today: what ends with a day must not end sooner because somebody runs this test in the evening. */
let start: number
/** How many days have gone by. */
let now = 0
/** The day of the calendar so many days after the start. */
const day = (count: number) => new Date(start + count * DAY).toISOString().slice(0, 10)

/** A package with a case at each place where one can wait. Its business map holds until the end of the day `last`. */
const files = (last: number, version: string) =>
  new Map([...everyKind()].map(([path, bytes]) => [path, new TextEncoder().encode(new TextDecoder().decode(bytes).replace('until: null }', `until: ${day(last)} }`).replace('version: "1.0.0"', `version: "${version}"`))]))

beforeAll(async () => {
  company = openCompany()
  start = new Date(Date.now() + DAY).setUTCHours(6, 0, 0, 0)
  const connections = `      ledger: { kind: http, settings: { url: "${company.url}/ledger", sign_in: bearer }, secret: { env: LOAD_SYSTEM } }\n      own: { kind: worker }\n`
  world = await Installation.open({ programs: 2, movesClock: true, mails: true, files: files(380, '1.0.0'), around: { connections, modelUrl: `${company.url}/model/v1`, env: {} } })
  await world.forward((start - world.now()) / DAY)
  await world.signInAgain()
}, 120_000)
afterAll(async () => {
  await world?.close()
  await company?.stop()
}, 60_000)

// ── What the administrator does ────────────────────────────────────────────────────────────────────────────────────────

async function said(method: string, path: string, body?: unknown): Promise<any> {
  const answer = await world.call('operator', method, path, body)
  if (answer.status >= 300) throw new Error(`${method} ${path}: ${answer.status} ${JSON.stringify(answer.body)}`)
  return answer.body
}

/** The key of the program that starts the runs. The one of before is taken back. */
let key: string | null = null
async function changeKey(): Promise<void> {
  const before = key
  const made = await said('POST', '/access-keys', { name: 'Build server', role: 'operator', endsAt: new Date(world.now() + 364.5 * DAY).toISOString() })
  world.useKey(made.key)
  key = made.id
  if (before) await said('DELETE', `/access-keys/${before}`)
}

/** Otto answers for every agent and every workflow until this day. */
async function answersUntil(last: number): Promise<void> {
  const { identities } = await said('GET', '/identities')
  for (const { kind, package: name, id, connections } of identities) await said('PUT', `/identities/${kind}/${name}/${id}`, { sponsor: 'otto', until: day(last), connections })
}

/** Lea approves a document until this day. The program would read it from the system for documents first, which this company does not have. */
const approve = (last: number) =>
  world.owner`
    insert into approved_pages (area_id, connection, page, version, title, address, owner, valid_from, valid_until, holds_for, approved_by, approved_at)
    values (${AREA}, 'handbook', 'returns', '1.0', 'Returns', 'https://acme.test/returns', 'finance-head', ${day(now)}::date, ${day(last)}::date, '{}', 'lea', ${new Date(world.now())})
    on conflict (area_id, connection, page) do update set valid_until = excluded.valid_until, approved_at = excluded.approved_at, told = null, message_id = null`

// ── What people hear ───────────────────────────────────────────────────────────────────────────────────────────────────

type Trouble = { id: string; code: string; message: string; times: number }
const troubles = async (which = ''): Promise<Trouble[]> => (await said('GET', `/troubles${which}`)).troubles
/** The entries with this code that are not over, also those that somebody has noted. */
const stand = async (code: string) => (await troubles('?withNoted=true')).filter((one) => one.code === code)

/** So many days after the start, at the same time of the day, also when some hours went by in `soon`. Everybody signs in again, and the program that starts the runs uses its key. */
async function goTo(count: number): Promise<void> {
  await world.forward((start + count * DAY - world.now()) / DAY)
  now = count
  await world.signInAgain()
  await world.call('program', 'GET', '/runs?limit=1')
}

/** The programs look once an hour, one part of them after another: some hours go by until `look` finds it. */
async function soon<T>(what: string, look: () => Promise<T | null | false>): Promise<T> {
  for (let hours = 0; ; hours++) {
    try {
      return await until(`${what} on day ${now}`, look, 3_000)
    } catch (err) {
      if (hours === 6) throw err
      await world.forward(1 / 24)
    }
  }
}

/** The operators read entries with these codes, and no others. Then they note them. */
async function read(...codes: string[]): Promise<Trouble[]> {
  const found = await soon(codes.join(', ') || 'nothing', async () => {
    const all = await troubles()
    return Bun.deepEquals([...new Set(all.map(({ code }) => code))].sort(), codes.toSorted()) && all
  }).catch(async (err: Error) => {
    throw new Error(`${err.message}. It is: ${JSON.stringify([...new Map((await troubles()).map((one) => [one.code, one.message.slice(0, 300)]))])}`)
  })
  await Promise.all(found.map(({ id, times }) => said('POST', `/troubles/${id}/note`, { times })))
  return found
}
/** It went away by itself, also from the list of those that somebody noted. */
const isOver = (code: string) => soon(`${code} going away`, async () => (await stand(code)).length === 0)

let mailsRead = 0
function mails(): string[] {
  const folder = join(world.folder, 'mail')
  return existsSync(folder) ? readdirSync(folder).filter((name) => name.endsWith('.txt')).sort().map((name) => readFileSync(join(folder, name), 'utf8')) : []
}
/** The emails since the last time say this and nothing else, each thing once: `who: words that stand in it`. */
async function getMails(...expected: string[]): Promise<void> {
  const holds = (mail: string, one: string) => mail.startsWith(`To: ${one.slice(0, one.indexOf(':'))}@`) && mail.includes(one.slice(one.indexOf(':') + 2))
  const news = await soon(`${expected.length} emails`, async () => {
    const all = mails().slice(mailsRead)
    return expected.every((one) => all.some((mail) => holds(mail, one))) && all
  }).catch((err: Error) => {
    throw new Error(`${err.message}. They are: ${JSON.stringify(mails().slice(mailsRead))}`)
  })
  mailsRead += news.length
  expect(news.filter((mail) => !expected.some((one) => holds(mail, one)))).toEqual([])
  expect(expected.map((one) => news.filter((mail) => holds(mail, one)).length)).toEqual(expected.map(() => 1))
}

const failedRuns = () => world.owner<Array<{ workflow: string; error: string }>>`select workflow, error::text as error from runs where state = 'failed'`

test('whoever does what they read loses no case in two years', async () => {
  const cases = new OpenCases(world, company, {})
  /** Everything that these cases ask is answered. Their emails are none of those that this test looks for. */
  const finish = async (group: string) => {
    await cases.finish([group])
    mailsRead = mails().length
  }

  // Lea owns the business map and the documents
  await world.owner`insert into area_roles (area_id, person_id, role, source, given_by, given_at) values (${AREA}, 'lea', 'finance-head', 'hand', 'load', now())`
  await approve(380)
  await changeKey()
  await cases.begin('first', PLACES, 2)
  await finish('first')
  // all agents of this package have one account in the system
  await read('identity.shared_account')
  // nobody can look at the made-up system and its rules, and after three days people hear of it
  await soon('the first look', async () => (await world.owner`select 1 from source_looks where failures > 0`).length === 2)
  await goTo(4)
  await soon('both sources', async () => (await stand('map.no_look')).length === 2)
  await read('map.no_look')
  await getMails('lea: Nobody could look at a source', 'otto: Nobody could look at a source')

  await goTo(200)
  await read('release.tests')

  // who answers for the agents and the workflows: 300 days
  await goTo(287)
  const answers = await read('identity.ends_soon')
  expect(answers).toHaveLength((await said('GET', '/identities')).identities.length)
  await answersUntil(640)
  // whoever gives access reads again what is shared
  await read('identity.shared_account')

  // the access key of a program: a year
  await goTo(352)
  // what somebody noted 90 days ago and what is still so comes again, such as the tests
  const [ofKey] = (await read('key.ends_soon', 'release.tests')).filter(({ code }) => code === 'key.ends_soon')
  expect(ofKey!.message).toContain('"Build server"')
  await changeKey()
  await cases.changeDoorKey()
  await isOver('key.ends_soon')
  await cases.begin('second', PLACES, 2)
  await finish('second')

  // the business map and the document: day 380
  await goTo(367)
  const [ofMap] = await read('map.ends_soon')
  expect(ofMap!.message).toStartWith(`${day(380)} is the last day of these entries of the business map`)
  await getMails('lea: The last day of these entries of the business map is near', 'lea: The last day of approved documents is near')
  await approve(720)
  await goTo(380)
  await cases.begin('night', PLACES, 2)
  await cases.settle(['night'])
  // what rests for two seconds goes on by itself, and a day must not go by while it pays: that action would have taken a day
  await until('nobody at work', async () => (await world.owner`select 1 from run_steps where state = 'running' and kind = 'action' or state = 'waiting' and step = 'rest'`).length === 0)
  await world.release(files(1100, '1.0.1'), '1.0.1')
  await goTo(381)
  // one of them waits for a worker of the company, which nobody has started
  await soon('the missing worker', async () => (await stand('worker.missing')).length === 1)
  await finish('night')
  await isOver('map.ends_soon')
  await read('identity.shared_account', 'worker.missing')
  expect([...(await failedRuns())]).toEqual([])

  // the release key gets an end, in the settings
  await goTo(640)
  await read('release.tests')
  await world.changeSettings((settings) => settings.replace('release-key.pem }', `release-key.pem }, validUntil: "${day(700)}T00:00:00Z"`))
  await goTo(668)
  // the new version of day 380 gave them another 300 days
  await read('identity.ends_soon')
  await answersUntil(968)
  await read('identity.shared_account')
  await goTo(687)
  const [ofRelease] = await read('release.key_ends_soon')
  expect(ofRelease!.message).toContain('Nobody else has signed the newest version of: every-kind.')
  writeFileSync(join(world.folder, 'release-key-2.pem'), await world.anotherReleaseKey('Second'))
  await world.changeSettings((settings) => settings.replace('  keys:\n', '  keys:\n    - { name: Second, publicKey: { file: ./release-key-2.pem } }\n'))
  await world.release(files(1100, '1.0.2'), '1.0.2')
  await isOver('release.key_ends_soon')
  await read('identity.shared_account')

  // the next access key, and a document that nobody approves again
  await goTo(707)
  await read('key.ends_soon')
  await changeKey()
  await cases.changeDoorKey()
  await getMails('lea: The last day of approved documents is near')

  await goTo(731)
  await getMails('lea: The last day of approved documents is over')
  await isOver('key.ends_soon')
  await cases.begin('last', PLACES, 2)
  await finish('last')
  await read()
  expect([...(await failedRuns())]).toEqual([])
  expect(await cases.mistakes()).toEqual({})
  expect(await cases.unreadable('the version that wrote it')).toEqual([])
  const lines = world.programs.flatMap(({ logFile }) => readFileSync(logFile, 'utf8').split('\n'))
  expect(lines.filter((line) => line.includes('"level":"error"'))).toEqual([])
}, 180_000)
