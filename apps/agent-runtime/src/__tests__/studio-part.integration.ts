/** The whole program with a made-up Studio beside it (STU-12), and the commands that connect and disconnect the two. */
import { listTroubles } from '@nexgile/agent-runtime/store'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { afterAll, afterEach, beforeAll, expect, test } from 'bun:test'
import type { PartsBase, Program } from '../program.ts'
import type { Settings } from '../settings.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { telemetryPart, type TelemetryPart } from '../telemetry-part.ts'
import { recordedRun } from './recorded-run.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

let t: TestInstallation
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let settings: Settings
beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation()
  settings = at(server.url)
  // the tables of the database are made by the first start
  await (await t.start()).stop()
})
afterAll(async () => {
  await t?.drop()
  await server?.stop()
})
let programs: Program[] = []
const start = async (own = settings) => {
  const program = await t.start({}, own)
  programs.push(program)
  return program
}
afterEach(async () => {
  studio.does = 'work'
  await Promise.all(programs.map((program) => program.stop()))
  programs = []
  await run('leave')
  t.lines.length = 0
})

const at = (address: string) => t.settings((text) => text.replace('https://studio.example.com', address))
async function run(line: string, own = settings) {
  const out: string[] = []
  const err: string[] = []
  const code = await studioCommand(readStudioCommand(line.split(' '))!, own, { out: (text) => out.push(text), err: (text) => err.push(text) }, t.env)
  return { code, out: out.join('\n'), err: err.join('\n') }
}
let codes = 0
const newCode = (organization = 'Acme GmbH') => {
  const code = `${1000 + ++codes}-BBBB-CCCC-DDDD`
  studio.codes.set(code, organization)
  return code
}
const isSaid = (event: string) => t.lines.some((line) => line.event === event)
const ready = async (program: Program) => ((await (await fetch(`${program.url}/health/ready`)).json()) as { ready: boolean }).ready

test('a Runtime that runs is connected by a command beside it, tells what it is and what it did, and names nobody', async () => {
  const program = await start()
  expect(studio.seen).toEqual([])
  expect(await run('status')).toEqual({ code: 1, out: `Not connected. Make a code in Studio at ${server.url}, then: studio pair --code <code>`, err: '' })
  // as somebody types it from a page
  expect(await run(`pair --code ${newCode().toLowerCase()} --by Otto`)).toEqual({
    code: 0, err: '',
    out: 'Connected: this Runtime is "Plant Nürnberg" of "Acme GmbH" now. Is that not your organisation? Then: studio leave\nA Runtime that runs begins to speak with Studio in the next seconds.',
  })
  await until('it is connected', () => isSaid('studio_connected'))
  await until('it asks with an open question', () => studio.open === 1)
  expect(studio.asked.at(-1)).toMatchObject({ takes: ['releases'], health: { ready: true, parts: [], troubles: [] }, areas: [{ id: 'finance', isTest: false }, { id: 'sales', isTest: false }], wait: true })

  await recordedRun(program)
  await recordedRun(program, { area: 'sales' })
  await until('its numbers are there', async () => {
    await program.runtime.studio!.tellDays()
    return studio.days.size === 2
  })
  expect([...studio.days.values()]).toMatchObject([{ area: 'finance', package: 'refunds', started: 1, done: 1, failed: 0 }, { area: 'sales', started: 1, done: 1 }])
  const sent = JSON.stringify(studio.seen)
  for (const word of ['Ada Example', 'INV-', 'Otto', '300.00', 'owner@acme.test', 'Finance', 'person-1', 'hidden-word', 'finance-lead']) expect([word, sent.includes(word)]).toEqual([word, false])

  const status = await run('status')
  expect(status).toMatchObject({ code: 0, err: '' })
  expect(status.out).toMatch(new RegExp(`^This Runtime is "Plant Nürnberg" of "Acme GmbH"\\. Connected on .{24} by Otto\\.\nIt speaks with ${server.url}, which may order: releases\\.\nStudio answered last on .{24}\\.$`))
  // a second code is of no use while it is connected, and it is not used up
  const other = newCode('Globex AG')
  expect(await run(`pair --code ${other}`)).toEqual({ code: 1, out: '', err: 'This Runtime is connected already: it is "Plant Nürnberg" of "Acme GmbH". A Runtime belongs to one organisation. To connect it with another one, first: studio leave' })
  expect(studio.codes.has(other)).toBe(true)
  await program.stop()
  expect(studio.open).toBe(0)
}, 60_000)

test('Studio is not there: the program starts, is ready, works and ends, and says it in its log and in the status', async () => {
  await run(`pair --code ${newCode()}`)
  studio.does = 503
  const program = await start()
  await until('the log says it', () => isSaid('studio_away'))
  expect(t.lines.find((line) => line.event === 'studio_away')).toMatchObject({ level: 'warn', code: 'http_503' })
  expect(await ready(program)).toBe(true)
  await recordedRun(program)
  // of this run, and of the area `sales` in the test before: a Studio that is new has none of them
  await until('the numbers wait here', async () => (await run('status')).out.endsWith('\nNot told yet: 2 lines of daily numbers.'))
  expect((await run('status')).out).toContain('Studio has not answered a signed request yet. Does the Runtime run?')
  const began = Date.now()
  await program.stop()
  expect(Date.now() - began).toBeLessThan(10_000)
}, 60_000)

test('a key that Studio took back: the status and every area say what to do, and a new code is enough', async () => {
  await run(`pair --code ${newCode()}`)
  const program = await start()
  await until('it is connected', () => isSaid('studio_connected'))
  for (const id of studio.keys.keys()) studio.takeKeyBack(id)
  await until('the log says it', () => isSaid('studio_refused'))
  await until('every area says it', async () => (await program.runtime.store.inArea('sales', (tx) => listTroubles(tx))).some(({ code }) => code === 'studio.refused'))
  expect(await run('status')).toMatchObject({ code: 1, err: 'Studio does not know this Runtime any more: its key was taken back, or it was removed. Make a new code in Studio, then: studio pair Agents work on without it.' })
  expect(await ready(program)).toBe(true)
  t.lines.length = 0
  expect(await run(`pair --code ${newCode()}`)).toMatchObject({ code: 0 })
  await until('it is connected again', () => isSaid('studio_connected'))
  expect(await run('status')).toMatchObject({ code: 0, err: '' })
}, 60_000)

test('of two programs with one database, one counts and tells; when it ends, the other one does', async () => {
  const counters: TelemetryPart[] = []
  // without the engine, of which a process can have one
  const parts = (base: PartsBase) => {
    const part = telemetryPart(base)
    counters.push(part)
    return [part]
  }
  const [one, two] = [await t.start({ parts }, settings), await t.start({ parts }, settings)]
  const taken = () => counters.map(({ studioCounter }) => studioCounter.isTaken)
  await until('one counts', () => taken().includes(true))
  await Bun.sleep(3000)
  expect(taken()).toEqual([true, false])
  await one.stop()
  await until('the other one counts', () => taken()[1]!)
  await two.stop()
}, 60_000)

test('codes that do not work, and places where no Studio is: each says what to do', async () => {
  const refused = async (line: string, own = settings) => {
    const { code, out, err } = await run(line, own)
    expect({ code, out }).toEqual({ code: 1, out: '' })
    return err
  }
  expect(await refused('pair --code 1234')).toBe('This is no code of Studio. It looks like ABCD-EFGH-JKMN-PQRS.')
  expect(await refused('pair --code ZZZZ-ZZZZ-ZZZZ-ZZZZ')).toBe('Studio does not take this code. It is wrong, was used, or is older than 15 minutes. Make a new one in Studio.')
  const code = newCode()
  studio.does = () => Response.json({ error: { code: 'feature_disabled', message: 'x' } }, { status: 403 })
  expect(await refused(`pair --code ${code}`)).toBe('Studio is turned off there at the moment. The code can be used later, while it is fresh.')
  studio.does = () => Response.json({ error: { code: 'validation_failed', message: 'x', details: [{ path: 'version' }] } }, { status: 400 })
  expect(await refused(`pair --code ${code}`)).toBe('Studio refused it (bad_request). Is this version of the Runtime too old for it?')
  studio.does = () => new Response('<html>')
  expect(await refused(`pair --code ${code}`)).toBe(`Studio cannot be reached at ${server.url} (not_studio): something answered that is not Studio, such as a page of a proxy. The code can be used again.`)
  // the code stays at the one address of the settings, whoever wants to have it elsewhere
  let isAsked = false
  const elsewhere = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => ((isAsked = true), new Response()) })
  studio.does = () => new Response(null, { status: 307, headers: { location: `http://127.0.0.1:${elsewhere.port}/` } })
  expect(await refused(`pair --code ${code}`)).toBe(`Studio cannot be reached at ${server.url} (http_307). The code can be used again.`)
  expect(isAsked).toBe(false)
  await elsewhere.stop(true)
  expect(await refused(`pair --code ${code}`, at('http://127.0.0.1:1'))).toContain('Studio cannot be reached at http://127.0.0.1:1 (connection): no connection came to be.')
  expect(await refused('leave')).toBe('This Runtime is not connected with Studio.')
  const without = t.settings((text) => text.replace(/studio:\n.*\n/, ''))
  await expect(run(`pair --code ${code}`, without)).rejects.toThrow('studio.address: is missing')
  expect(await run('status', without)).toMatchObject({ code: 1, out: 'Not connected, and the settings name no Studio ("studio.address").' })
  // and the code is still good
  studio.does = 'work'
  expect(await run(`pair --code ${code}`)).toMatchObject({ code: 0 })
  expect((await run('status', without)).out).toContain('The settings name no Studio ("studio.address"), so it speaks with none.')
  expect(await run('leave')).toEqual({ code: 0, out: 'This Runtime left "Plant Nürnberg" of "Acme GmbH". Its key is deleted here. Take it back in Studio too, on the page of the Runtimes: a copy of this database would still have it.', err: '' })
}, 60_000)

test('without a Studio in the settings the program calls nobody, also when it was connected before', async () => {
  await run(`pair --code ${newCode()}`)
  studio.seen.length = 0
  const program = await start(t.settings((text) => text.replace(/studio:\n.*\n/, '')))
  expect(program.runtime.studio).toBeNull()
  await recordedRun(program)
  await Bun.sleep(3000)
  expect(studio.seen).toEqual([])
  expect(Number((await t.owner`select count(*) from receivers`)[0].count)).toBe(0)
}, 60_000)
