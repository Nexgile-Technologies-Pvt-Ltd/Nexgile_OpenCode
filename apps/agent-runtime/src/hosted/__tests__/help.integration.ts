/** The doors of the support (RDY-8) at the machine of a hosted Runtime: what the platform says and asks, and what an administrator answers in the Console. The rules of a door: ../../__tests__/help-doors.integration.ts. */
import { afterAll, afterEach, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { randomBytes } from 'node:crypto'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ToldDoor } from '../../help-doors.ts'
import { dropDatabase } from '../../trial/database.ts'
import { type HostedLog, hostedLog } from '../logs.ts'
import { type Machine, readMachine, startMachine, type State } from '../machine.ts'
import { CHECK_AREA, type Spec } from '../settings.ts'
import { DOOR, go, signIn, signInService, specOf } from './world.ts'

setDefaultTimeout(60_000)
const adminUrl = process.env.TEST_DATABASE_URL!
let service: Awaited<ReturnType<typeof signInService>>
let folder: string
let name: string
let log: HostedLog
/** What left the machine. */
let lines: string[] = []
const running: Machine[] = []

const start = async (more: Partial<Spec> = {}): Promise<Machine> => {
  const file = join(folder, 'given.json')
  await writeFile(file, JSON.stringify({ door: DOOR }))
  const machine = await startMachine(await readMachine({ NEXGILE_RUNNER_CREDENTIAL_FILE: file, NEXGILE_HOSTED_FOLDER: join(folder, 'hosted'), NEXGILE_HOSTED_DATABASE_URL: adminUrl, NEXGILE_HOSTED_DATABASE_NAME: name, NEXGILE_RPC_PORT: '0' }), log)
  running.push(machine)
  await tell(machine, more)
  return machine
}
const tell = async (machine: Machine, more: Partial<Spec>) => {
  const res = await go(machine.port, '/.nexgile/spec', { method: 'PUT', body: JSON.stringify(specOf(service.issuer, more)), headers: { 'content-type': 'application/json' } })
  expect(await res.json()).toMatchObject({ problems: [] })
  await machine.settled()
}
beforeAll(async () => {
  service = await signInService()
})
beforeEach(async () => {
  folder = await mkdtemp(join(tmpdir(), 'nexgile-hosted-test-'))
  name = `hosted_test_${randomBytes(6).toString('hex')}`
  lines = []
  log = hostedLog({ folder: join(folder, 'hosted', 'logs'), write: (line) => void lines.push(line) })
})
afterEach(async () => {
  for (const machine of running.splice(0)) await machine.stop()
  log.close()
  await dropDatabase(adminUrl, name)
  await rm(folder, { recursive: true, force: true })
})
afterAll(() => service.close())

const doorOf = (more: Partial<ToldDoor> = {}): ToldDoor => ({ id: Bun.randomUUIDv7(), person: 'Kim Example', reason: 'Runs wait since noon', withTexts: false, areas: [], hours: 4, askedBy: 'Olivia Owner', askedAt: new Date().toISOString(), ended: null, ...more })
const hear = async (machine: Machine, doors: unknown) => {
  const res = await go(machine.port, '/.nexgile/help', { method: 'PUT', body: JSON.stringify({ doors }) })
  return { status: res.status, body: res.ok ? ((await res.json()) as { doors: Array<Record<string, unknown>> }) : null }
}
const look = async (machine: Machine, id: string, query: string) => {
  const res = await go(machine.port, `/.nexgile/help/${id}?${query}`)
  return { status: res.status, body: (await res.json()) as { text?: string; next?: string | null; refused?: string } }
}
const asPerson = (machine: Machine, cookie: string) => async (method: string, path: string) => {
  const res = await go(machine.port, `/api/v1/areas/${path}`, { method, cookie, headers: { origin: 'http://acme.hosted.localhost:4100', 'content-type': 'application/json' } })
  return { status: res.status, body: (await res.json().catch(() => null)) as Record<string, any> }
}

test('from the first word to the last: the platform asks, an administrator opens, everything seen stands in the record, and a new start of the machine changes nothing', async () => {
  let machine = await start()
  const door = doorOf()
  expect((await fetch(`http://127.0.0.1:${machine.port}/.nexgile/help`, { method: 'PUT', body: JSON.stringify({ doors: [door] }) })).status).toBe(403)
  expect(await hear(machine, [door])).toEqual({ status: 200, body: { doors: [{ id: door.id, state: 'asked', openedAt: null, until: null, endedWhy: null }] } })
  expect(await look(machine, door.id, 'what=numbers')).toEqual({ status: 403, body: { refused: 'closed' } })

  const ada = await signIn(machine.port, 'ada@acme.test')
  const call = asPerson(machine, ada)
  const me = (await (await go(machine.port, '/api/v1/me', { cookie: ada })).json()) as { areas: Array<{ id: string; sees: { help?: true } }> }
  expect(me.areas.map(({ id, sees }) => [id, sees.help])).toEqual([['service', true], [CHECK_AREA, undefined]])
  // in the area of the check nobody decides about anything
  expect((await call('GET', `${CHECK_AREA}/help-doors`)).status).toBe(404)
  expect((await call('POST', `service/help-doors/${door.id}/open`)).body.door).toMatchObject({ state: 'open', isYes: true })
  // somebody who is no administrator
  expect((await asPerson(machine, await signIn(machine.port, 'bo@acme.test'))('POST', `service/help-doors/${door.id}/close`)).status).toBe(403)

  const numbers = await look(machine, door.id, 'what=numbers')
  expect(numbers.status).toBe(200)
  const said = JSON.parse(numbers.body.text!) as { machine: State; runsWithinADay: object }
  expect(said).toEqual({ machine: expect.objectContaining({ answers: true, database: true }), runsWithinADay: { service: {} } })
  const seen = await look(machine, door.id, 'what=log')
  expect(seen.body.text!.split('\n').map((line) => (JSON.parse(line) as { event: string }).event)).toContain('listening')
  expect(seen.body.next).toBeNull()
  expect(await look(machine, door.id, 'what=runs&area=service')).toEqual({ status: 403, body: { refused: 'no_texts' } })
  expect(await look(machine, door.id, 'what=passwords')).toEqual({ status: 404, body: { refused: 'not_found' } })

  await machine.stop()
  running.length = 0
  machine = await start({ generation: 2 })
  expect((await look(machine, door.id, 'what=numbers')).status).toBe(200)
  expect(await hear(machine, [{ ...door, ended: 'owner' }])).toMatchObject({ body: { doors: [{ state: 'ended', endedWhy: null }] } })
  expect(await look(machine, door.id, 'what=numbers')).toEqual({ status: 403, body: { refused: 'closed' } })

  const { body } = await asPerson(machine, await signIn(machine.port, 'ada@acme.test'))('GET', `service/help-doors/${door.id}/looks`)
  expect((body.looks as Array<{ what: string }>).map(({ what }) => what)).toEqual(['numbers', 'log', 'numbers'])
})

test('while the Runtime is paused, an open door still shows how the machine is and its log, because then they matter most, and the record has it afterwards', async () => {
  const machine = await start()
  const door = doorOf({ withTexts: true, areas: ['service'] })
  await hear(machine, [door])
  await asPerson(machine, await signIn(machine.port, 'ada@acme.test'))('POST', `service/help-doors/${door.id}/open`)
  await tell(machine, { generation: 2, isPaused: true })
  expect(JSON.parse((await look(machine, door.id, 'what=numbers')).body.text!)).toMatchObject({ machine: { answers: false }, runsWithinADay: null })
  expect((await look(machine, door.id, 'what=log')).status).toBe(200)
  expect((await go(machine.port, `/.nexgile/help/${door.id}?what=runs&area=service`)).status).toBe(503)
  await tell(machine, { generation: 3 })
  await hear(machine, [door])
  const { body } = await asPerson(machine, await signIn(machine.port, 'ada@acme.test'))('GET', `service/help-doors/${door.id}/looks`)
  expect((body.looks as Array<{ what: string }>).map(({ what }) => what)).toEqual(['log', 'numbers'])
})

test('a list that cannot be read changes nothing', async () => {
  const machine = await start()
  const door = doorOf()
  await hear(machine, [door])
  for (const wrong of [null, 'x', [{ ...door, hours: 9 }], [{ ...door, id: '../x' }], [{ ...door, person: '' }]]) expect((await hear(machine, wrong)).status).toBe(422)
  expect(await hear(machine, [door])).toMatchObject({ body: { doors: [{ state: 'asked' }] } })
})

test('nothing that the customer has written or named leaves the machine by its log', async () => {
  const machine = await start()
  const call = asPerson(machine, await signIn(machine.port, 'ada@acme.test'))
  await call('GET', 'service/runs?search=INV-SECRET-1')
  await call('GET', 'service/runs/INV-SECRET-2')
  await call('POST', 'service/no-such-place-INV-SECRET-3')
  await tell(machine, { generation: 2, settings: specOf(null).settings.replace('  service:', '  merger-with-acme:') })
  const said = lines.join('')
  expect(lines.length).toBeGreaterThan(5)
  for (const word of ['SECRET', 'service', 'merger', 'Kundenservice', 'ada', 'person-', service.issuer, 'hosted-runtime', '/data', folder]) expect({ word, isThere: said.includes(word) }).toEqual({ word, isThere: false })
  // the machine has it, for a door that is open
  expect(log.read(null, 1_000_000)!.text).toContain('"callerId"')
})
