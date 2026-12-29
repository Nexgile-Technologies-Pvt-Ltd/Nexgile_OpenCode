/**
 * Links to a file in the real program (FIL-5, docs/agents/files.md#links-to-a-file): the archive of the example `signed-contract` takes no bytes here. It
 * gets an address with the call and fetches the contract by itself. The link opens this one file for some minutes, and stands nowhere but in that call.
 */
import { afterAll, afterEach, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { exampleFiles } from '@nexgile/agent-runtime/releases/testing'
import { sha256 } from '@nexgile/agent-runtime/store'
import { type FakeBusiness, type FilelyState, startFakeBusiness, type World } from '../../../../infra/dev/fake-business.ts'
import type { Program } from '../program.ts'
import { activated, AREA, atDesk, contract, type Desk, type FilesChange, FOLDER, forContracts, inTray, KEYS, people } from './contract-desk.ts'
import { freePort } from './free-port.ts'
import { everyRow } from './killed-letters.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

/** Which of them has a word that a rule hides. */
const SECRET = 19
const CONTRACTS = Array.from({ length: 20 }, (_, n) => contract(n === SECRET ? 'The project Falkenhorst begins in May.' : `Contract number ${n}`))
const ACTION = 'ontology/actions/file-contract.yaml'
const usual = new TextDecoder().decode(exampleFiles('signed-contract').get(ACTION))
/** The action files a contract with an address in place of the bytes. */
const byLink: FilesChange = { [ACTION]: [usual, usual
  .replace(/^call:\n(?: .*\n)+/m, 'call: { method: POST, path: /fetches, body: { folder: "${input.folder}", name: "Contract ${input.id} signed.pdf", source: "${input.contract.link}" } }\n')
  .replace(/^( {4}name: .*Its name there.*\n)/m, '$1    source: { type: string, title: Where it came from }\n')] }
/** The signature is asked for by the digest of the contract, so nothing of it leaves before it is filed. */
const BY_DIGEST: FilesChange = { 'ontology/reads/check-signature.yaml': ['call: { method: POST, path: /signatures/check, as: file, body: "${input.document}" }', 'call: { method: GET, path: /signatures, query: { sha256: "${input.document.sha256}" } }'] }
const LINKS = '    files: { links: { minutes: 5 } }\n'
const OWN_RULE = '    content: { own: [{ name: Code names, words: [Falkenhorst], then: note, places: { to_system: hide } }] }\n'

let business: FakeBusiness
let world: World
let t: TestInstallation
let program: Program
let desk: Desk
let port: number
let next = 0
const at = atDesk(() => program, () => desk, () => world)
/** Each test has a contract of its own. */
const another = () => ({ id: `doc-${1001 + next}`, bytes: CONTRACTS[next++]! })
const fetches = () => (world.state().filely as FilelyState).fetches
const settled = async (count: number) => {
  await until('the archive has fetched', () => Promise.resolve(fetches().length >= count && fetches().every(({ state }) => state !== 'waiting')))
  return fetches().at(-1)!
}
const typeOf = (runId: string, type: string) => at.eventsOf(runId).then((events) => events.filter((event) => event.type === type))
const open = async (address: string, init?: RequestInit) => {
  const answer = await fetch(address, init)
  return { status: answer.status, bytes: new Uint8Array(await answer.arrayBuffer()), headers: answer.headers }
}
/** What everybody hears whose link opens nothing, whatever the reason is. */
const NOTHING = { status: 404, says: 'There is no file here. The time of the link may be over.' }
const saysOf = async (address: string) => {
  const answer = await fetch(address)
  return { status: answer.status, says: ((await answer.json()) as { error: { message: string } }).error.message }
}

beforeAll(async () => {
  business = await startFakeBusiness({ port: 0 })
  world = business.openWorld({ filely: { files: CONTRACTS.map((bytes, n) => inTray(`Contract ${n}.pdf`, bytes)) } })
  port = await freePort()
  t = await createInstallation(forContracts(world, { at: port, content: LINKS + OWN_RULE }))
  t.env.ARCHIVE_KEY = KEYS.clerk
  program = await t.start({ env: t.env, fetch: undefined })
  desk = await people(program)
  expect(await activated(program, t, { ...byLink, ...BY_DIGEST })).toBeNull()
})
afterAll(async () => {
  await t?.drop()
  await business?.stop()
})
afterEach(() => at.fault(null))

/** Files one contract, and gives the run and its link. */
async function filed(): Promise<{ runId: string; id: string; bytes: Uint8Array; source: string }> {
  const { id, bytes } = another()
  const before = fetches().length
  const runId = await at.begin(id)
  expect((await at.toTheEnd(runId)).state).toBe('done')
  return { runId, id, bytes, source: (await settled(before + 1)).source }
}

test('a system fetches the file by itself, byte for byte, and the record says that it got a link, until when, and that it came', async () => {
  const { runId, id, bytes, source } = await filed()
  expect(fetches().at(-1)).toMatchObject({ state: 'done', status: null })
  expect(at.filed()).toContainEqual(expect.objectContaining({ name: `Contract ${id} signed.pdf`, sha256: sha256(bytes), size: bytes.length, type: 'application/pdf' }))
  const sent = (await typeOf(runId, 'file.sent')).filter(({ until: end }) => end !== undefined)
  expect(sent).toMatchObject([{ connection: 'archive', name: expect.stringMatching(/^Contract \d+\.pdf$/), digest: sha256(bytes) }])
  expect(Date.parse(sent[0].until) - Date.now()).toBeWithin(4 * 60_000, 5 * 60_000)
  // the look before it, for the size, is no fetch
  expect(await typeOf(runId, 'file.fetched')).toEqual([expect.objectContaining({ connection: 'archive', file: sent[0].file, requestKey: sent[0].requestKey })])
  // the address says nothing about the case
  expect(source).toMatch(new RegExp(`^http://127\\.0\\.0\\.1:${port}/agents/api/v1/file-links/finance\\.[A-Za-z0-9_-]{43}/file\\.pdf$`))
})

test('the link stands in no table, no log, no record and no answer, also when the system says it back', async () => {
  const { runId, source } = await filed()
  const token = /finance\.([^/]+)/.exec(source)![1]!
  const [done] = (await typeOf(runId, 'action.done')).filter(({ output }) => output?.source !== undefined)
  expect(done.output.source).toBe('[link]')
  await saysOf(source.replace(token, `${token.slice(0, -2)}xx`))
  for await (const { table, text } of everyRow(t.owner)) if (text.includes(token)) throw new Error(`The link stands in ${table}`)
  expect(JSON.stringify(t.lines)).not.toContain(token.slice(0, 20))
  expect(JSON.stringify(t.lines)).toContain('file_link_opened')
  expect(JSON.stringify([await at.eventsOf(runId), await at.ask(desk.olga, 'GET', `/runs/${runId}`)])).not.toContain(token.slice(0, 20))
})

describe('what a link opens', () => {
  test('the file with its type, its name and its digest, as often as a cut connection needs it, and then no more', async () => {
    const { bytes, source } = await filed()
    const look = await open(source, { method: 'HEAD' })
    expect([look.status, look.headers.get('content-length'), look.bytes.length]).toEqual([200, String(bytes.length), 0])
    // the archive has fetched it once
    for (let times = 1; times < 20; times++) {
      const answer = await open(source)
      expect([answer.status, sha256(answer.bytes)]).toEqual([200, sha256(bytes)])
      expect(Object.fromEntries(['content-type', 'cache-control', 'x-content-type-options', 'repr-digest'].map((name) => [name, answer.headers.get(name)]))).toEqual({
        'content-type': 'application/pdf', 'cache-control': 'no-store', 'x-content-type-options': 'nosniff', 'repr-digest': `sha-256=:${Buffer.from(sha256(bytes), 'hex').toString('base64')}:`,
      })
      expect(answer.headers.get('content-disposition')).toMatch(/^attachment; .*Contract%20\d+\.pdf/)
    }
    expect(await saysOf(source)).toEqual(NOTHING)
  })

  test('nothing after its time', async () => {
    const { source } = await filed()
    expect((await open(source)).status).toBe(200)
    await t.owner`update file_links set ends_at = now()`
    expect(await saysOf(source)).toEqual(NOTHING)
    expect((await open(source, { method: 'HEAD' })).status).toBe(404)
  })

  test('nothing once a person has ended the run, whatever became of the stop', async () => {
    const { runId, source } = await filed()
    expect((await open(source)).status).toBe(200)
    await t.owner`update runs set state = 'canceled' where id = ${runId}`
    expect(await saysOf(source)).toEqual(NOTHING)
  })

  test('nothing in another area, with another token, or without one', async () => {
    const { source } = await filed()
    const [, token] = /finance\.([^/]+)/.exec(source)!
    for (const other of [source.replace('finance.', 'sales.'), source.replace('finance.', 'nowhere.'), source.replace(token!, `${token!.slice(1)}A`), source.replace(token!, token!.toLowerCase()), source.replace(`.${token}`, ''), source.replace(token!, `${token}%00`), source.replace(token!, '%2e%2e'), source.replace('finance.', '*.')]) {
      expect([other, await saysOf(other)]).toEqual([other, NOTHING])
    }
    expect((await open(source.replace('file.pdf', 'other.txt'))).status).toBe(200) // the last part is only for systems that go by it
    expect((await open(source, { method: 'POST' })).status).toBe(405)
  })

  test('only its own file: the link of one case never gives the file of another one', async () => {
    const [one, two] = [await filed(), await filed()]
    expect([sha256((await open(one.source)).bytes), sha256((await open(two.source)).bytes)]).toEqual([sha256(one.bytes), sha256(two.bytes)])
    expect(one.source).not.toBe(two.source)
  })

  test('nothing while somebody holds the connection, and nothing any more when the area has taken links away', async () => {
    const { source } = await filed()
    const { stop } = await at.ask(desk.olga, 'POST', '/stops', { covers: 'connection', id: 'archive', form: 'pause', reason: 'Odd answers' })
    await until('the stop is known', async () => (await open(source)).status === 404, 10_000)
    await at.ask(desk.olga, 'DELETE', `/stops/${stop.stopId}`, { reason: 'It is repaired' })
    await until('it is over', async () => (await open(source)).status === 200, 10_000)
    await program.stop()
    program = await t.start({ env: t.env, fetch: undefined }, t.settings((text) => text.replace(LINKS, '')))
    try {
      expect(await saysOf(source)).toEqual(NOTHING)
      const { id } = another()
      const before = fetches().length
      const runId = await at.begin(id)
      await at.toTheEnd(runId)
      expect(await at.whyFailed(runId)).toContain('no_links: The package gives the system a link to a file ("link"), and this area gives none.')
      expect(fetches()).toHaveLength(before)
      expect((await typeOf(runId, 'file.sent')).filter(({ until: end }) => end !== undefined)).toEqual([])
    } finally {
      await program.stop()
      program = await t.start({ env: t.env, fetch: undefined })
    }
  })
})

test('a lost answer: the repeat has the same link, so the system knows it again and files the contract once', async () => {
  const { id, bytes } = another()
  const before = fetches().length
  const runId = await at.begin(id)
  const { waitsFor } = await at.atRest(runId)
  await at.fault({ fault: 'lost_answer', times: 1, path: '/fetches' })
  await at.ask(desk.lea, 'POST', `/approvals/${waitsFor[0].id}/decide`, { answer: 'yes' })
  expect((await at.toTheEnd(runId)).state).toBe('done')
  await settled(before + 1)
  expect(at.filed().filter(({ sha256: digest }) => digest === sha256(bytes))).toHaveLength(1)
  expect(await at.whyFailed(runId)).toBe('')
})

test('what a rule would hide does not leave by a link either: a person decides, and hears which file it is', async () => {
  next = SECRET
  const { id, bytes } = another()
  const before = fetches().length
  const runId = await at.begin(id)
  const run = await at.atRest(runId)
  const approval = await at.ask(desk.lea, 'GET', `/approvals/${run.waitsFor[0].id}`)
  expect(JSON.stringify(approval)).toContain('Code names')
  expect(fetches()).toHaveLength(before)
  await at.toTheEnd(runId)
  expect((await settled(before + 1)).state).toBe('done')
  expect(at.filed().some(({ sha256: digest }) => digest === sha256(bytes))).toBe(true)
})

test('the address of the route is not told by anything that an area shows', async () => {
  expect((await fetch(`${program.url}${AREA}/file-links`, { headers: desk.olga.headers })).status).toBe(404)
  expect(FOLDER).toBe('Contracts 2027')
})
