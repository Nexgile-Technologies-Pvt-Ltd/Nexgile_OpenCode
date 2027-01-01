/**
 * Where somebody can talk with an agent through other models (MDL-4, #2032) through HTTP: the areas for tests in which this person has a role, what has a role there, and
 * why there is none. The Console asks it for "Try it" on the page of the models. `every-route` asks who may call each route.
 */
import { addStudioLink, deleteStudioLink } from '@nexgile/agent-runtime/store'
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { placeToImprove } from '../where-to-try.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const TRY = '/api/v1/areas/finance/models/try'
const LINK = { runtimeId: 'runtime-7', name: 'Berlin', organization: 'Acme', publicKey: 'A'.repeat(43), privateKey: new Uint8Array([1, 2, 3]), keyId: 'key-1', pairedBy: 'otto', pairedAt: new Date('2026-12-28T10:00:00Z') }
const area = (id: string, name: string, more: string) => `  ${id}:\n    name: ${name}\n    timeZone: Europe/Berlin\n${more}    roles:\n      administrator: { people: [owner@acme.test] }\n`
const AREAS = area('try-out', 'Try out', '    forTests: true\n    features: [chat, settings, models]\n')
  + area('kept', 'Kept as it is', '    forTests: true\n    features: [chat, settings, models]\n    locked: [models]\n')
  + area('by-file', 'By file', '    forTests: true\n    features: [chat]\n')
  + area('without-chat', 'Without chat', '    forTests: true\n    features: [settings, models]\n')
  + area('real-chat', 'Real work', '    features: [chat, settings, models]\n')
const MODELS = `models:
  connections:
    house: { kind: openai-compatible, address: 'http://127.0.0.1:1/v1/secret-path', key: none }
    claude: { kind: anthropic, address: 'https://api.anthropic.com', key: { env: CLOUD_KEY } }
  areas:
    finance: { main: { connection: claude, model: claude-opus-4-5 } }
    try-out: { main: { connection: house, model: large, prices: { input: "1", output: "5" }, next: [{ connection: house, model: steps-in }] }, small: { connection: claude, model: claude-opus-4-5 } }
    kept: { main: { connection: house, model: large } }
    by-file: { main: { connection: house, model: large } }
`
const settings = (orders: string) => (text: string) => withFeatures('models', 'settings')(text).replace('https://studio.example.com', `https://studio.example.com${orders}`) + AREAS + MODELS

let t: TestInstallation
let program: Program
let who: Record<'all' | 'auditor' | 'approver' | 'stranger' | 'employee', TestCaller>
let key: TestCaller

beforeAll(async () => {
  t = await createInstallation(settings('\n  orders: [try]'), undefined, { off: { 'by-file': ['models', 'settings'], 'without-chat': ['chat'] } })
  Object.assign(t.env, { CLOUD_KEY: 'MARKER-77aa' })
  program = await t.start({ parts: () => [], env: { CLOUD_KEY: 'MARKER-77aa' } })
  const everywhere = (...roles: string[]) => Object.fromEntries(['finance', 'try-out', 'kept', 'by-file', 'without-chat', 'real-chat'].map((id) => [id, roles]))
  who = {
    all: await addPerson(program, 'Ada', everywhere('administrator')), auditor: await addPerson(program, 'Aud', { finance: ['auditor'], 'try-out': ['builder'] }),
    approver: await addPerson(program, 'App', everywhere('approver')), stranger: await addPerson(program, 'Sue', { sales: ['administrator'], 'try-out': ['administrator'] }), employee: await addPerson(program, 'Emp', everywhere('employee')),
  }
  key = await addKey(program, 'finance', 'auditor')
}, 30_000)
afterAll(() => t?.drop())

const ask = async (by: TestCaller = who.all, at = TRY, of = program) => {
  const { status, body } = await call(of, by, 'GET', at)
  return status === 200 ? body : status
}
const link = () => program.runtime.store.asAdministrator((tx) => addStudioLink(tx, LINK))

test('where Studio goes on with what was low in an area (EVA-4), and why it cannot', async () => {
  const { store, settings: read } = program.runtime
  const why = (orders: string[] | null, improvesIn: string | null, features = ['quality']) => placeToImprove({
    store, areaSettings: { of: () => improvesIn } as unknown as Program['runtime']['areaSettings'],
    settings: { ...read, studio: orders && { ...read.studio!, orders: orders as never }, areas: read.areas.map((one) => ({ ...one, features: features as never })) },
  }, 'finance')
  expect(await why(null, 'try-out')).toEqual({ studio: null, whyNot: 'none' })
  expect(await why(['try'], 'try-out')).toEqual({ studio: null, whyNot: 'not_taken' })
  expect(await why(['tests'], 'try-out')).toEqual({ studio: null, whyNot: 'not_connected' })
  await link()
  expect(await why(['tests'], null)).toEqual({ studio: null, whyNot: 'not_allowed' })
  expect(await why(['tests'], 'try-out', [])).toEqual({ studio: null, whyNot: 'not_allowed' })
  expect(await why(['tests'], 'try-out')).toEqual({ studio: { address: 'https://studio.example.com', runtime: 'runtime-7' }, whyNot: null })
  await store.asAdministrator((tx) => deleteStudioLink(tx, LINK.publicKey))
})

describe('where the chat of Studio can work', () => {
  test('nowhere before the Runtime is connected, and nothing is said about its areas', async () => {
    expect(await ask()).toEqual({ studio: null, whyNot: 'not_connected', areas: [] })
  })

  test('in areas for tests with a chat, with the first model of each role; only an administrator can give a role, and only where the settings are open', async () => {
    expect(await link()).toBe(true)
    const found = await ask()
    expect(found).toMatchObject({ studio: { address: 'https://studio.example.com', runtime: 'runtime-7' }, whyNot: null })
    expect(found.areas).toEqual([
      { id: 'try-out', name: 'Try out', canAdd: true, connections: ['house', 'claude'], models: [{ role: 'main', connection: 'house', model: 'large' }, { role: 'small', connection: 'claude', model: 'claude-opus-4-5' }] },
      { id: 'kept', name: 'Kept as it is', canAdd: false, connections: ['house', 'claude'], models: [{ role: 'main', connection: 'house', model: 'large' }] },
      { id: 'by-file', name: 'By file', canAdd: false, connections: ['house', 'claude'], models: [{ role: 'main', connection: 'house', model: 'large' }] },
    ])
    expect(JSON.stringify(found)).not.toMatch(/MARKER|secret-path|CLOUD_KEY/)
  })

  test('each one hears of the areas in which they have a role, and of no other', async () => {
    expect((await ask(who.auditor)).areas.map(({ id, canAdd }: { id: string; canAdd: boolean }) => [id, canAdd])).toEqual([['try-out', false]])
    // a program with a key is of one area, and that one is not for tests
    expect((await ask(key)).areas).toEqual([])
    for (const by of [who.approver, who.employee]) expect(await ask(by)).toBe(403)
    // whoever has no role in this area is told nothing of it, although they have one in the area for tests
    expect(await ask(who.stranger)).toBe(404)
    expect(await ask(who.all, '/api/v1/areas/nowhere/models/try')).toBe(404)
    // an area in which the page of the models is off has no such address
    expect(await ask(who.all, '/api/v1/areas/by-file/models/try')).toBe(404)
  })

  test('a role that somebody gives on the page is there with the next question, and so is another first model', async () => {
    const set = (role: string, value: object) => call(program, who.all, 'PUT', `/api/v1/areas/try-out/settings/models.${role}`, { value, replaces: null, reason: 'To compare them' })
    expect((await set('try-large-2', { connection: 'house', model: 'large-2', prices: { input: '1', output: '2' } })).status).toBe(200)
    const [first] = (await ask()).areas
    expect(first.models).toContainEqual({ role: 'try-large-2', connection: 'house', model: 'large-2' })
    // the same request by somebody who cannot: the page does not offer it, and the route refuses it
    expect((await call(program, who.auditor, 'PUT', '/api/v1/areas/try-out/settings/models.other', { value: { connection: 'house', model: 'large' }, replaces: null, reason: 'Around the page' })).status).toBe(403)
    expect((await call(program, who.all, 'PUT', '/api/v1/areas/kept/settings/models.other', { value: { connection: 'house', model: 'large' }, replaces: null, reason: 'Around the page' })).status).toBeGreaterThanOrEqual(400)
  })

  test('nowhere when the Runtime takes no tries from Studio, or has none', async () => {
    const other = await t.start({ parts: () => [], env: { CLOUD_KEY: 'MARKER-77aa' } }, t.settings((text) => text.replace('  orders: [try]', '  orders: [releases]')))
    expect(await ask(who.all, TRY, other)).toEqual({ studio: null, whyNot: 'not_taken', areas: [] })
    const alone = await t.start({ parts: () => [], env: { CLOUD_KEY: 'MARKER-77aa' } }, t.settings((text) => text.replace(/studio:\n {2}address: .*\n {2}orders: .*\n/, '')))
    expect(await ask(who.all, TRY, alone)).toEqual({ studio: null, whyNot: 'none', areas: [] })
    await program.runtime.store.asAdministrator((tx) => deleteStudioLink(tx, LINK.publicKey))
    expect((await ask()).whyNot).toBe('not_connected')
  })
})
