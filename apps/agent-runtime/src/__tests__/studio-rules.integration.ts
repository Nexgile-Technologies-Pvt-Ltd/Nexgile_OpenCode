/**
 * What the units of the organisation say in Studio (ORG-3, docs/agents/units.md#in-a-runtime), in the running program: a made-up Studio tells it over
 * the connection, and an agent in a chat, the content checks, the settings of the Console and the budgets follow it. Each part alone is tested in
 * packages/agent-runtime/src.
 */
import { afterAll, afterEach, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { systemClock } from '@nexgile/agent-runtime/clock'
import { newRulesKey, rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { MadeUpStudio } from '@nexgile/agent-runtime/studio-link/testing'
import type { StudioLinkBudget, StudioLinkRuleSet } from '@nexgile/agent-spec/studio-link'
import type { Program } from '../program.ts'
import { readStudioCommand, studioCommand } from '../studio-command.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

const EUROPE = '0190aaaa-0000-7000-8000-000000000001'
const world = new HelpdeskWorld()
const studio = new MadeUpStudio(systemClock)
let server: ReturnType<MadeUpStudio['serve']>
let t: TestInstallation
let program: Program
let ada: TestCaller
let nora: Talker

/** `orders`: what the Runtime takes from Studio. `finance` has the part `budgets`, and `sales` has not. */
const settings = (orders: string) => (text: string): string => world.settings(text)
  .replace('    features: [chat]\n', '    features: [budgets, chat, settings]\n')
  .replace('https://studio.example.com', `${server.url}\n  orders: [${orders}]`)
beforeAll(async () => {
  server = studio.serve()
  t = await createInstallation(settings('rules'))
  program = await t.start({ fetch: world.fetch })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  nora = new Talker(() => program, await addPerson(program, 'Nora', { finance: ['employee'] }))
  studio.codes.set('1000-BBBB-CCCC-DDDD', 'Acme GmbH')
  const said: string[] = []
  await studioCommand(readStudioCommand(['pair', '--code', '1000-BBBB-CCCC-DDDD'])!, t.settings(), { out: () => {}, err: (text) => said.push(text) }, t.env)
  expect(said).toEqual([])
  await until('it asks for the rules', () => studio.asked.some(({ takes, rules }) => takes.includes('rules') && rules === null))
  await helpdeskIn(program)
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
  await server?.stop()
})
afterEach(() => says([]))

const set = (more: Partial<StudioLinkRuleSet> = {}): StudioLinkRuleSet => ({ unit: null, packages: null, models: null, connections: { only: null, not: [] }, content: [], ...more })
const europe = (more: Partial<StudioLinkRuleSet> = {}): StudioLinkRuleSet => set({ unit: 'Europe', packages: ['helpdesk'], ...more })
const month = new Date().toISOString().slice(0, 7)
const budget = (monthUsd: string, more: Partial<StudioLinkBudget> = {}): StudioLinkBudget => ({ id: EUROPE, unit: 'Europe', month, monthUsd, elsewhereUsd: '0', packages: ['helpdesk'], ...more })
/** The units say this now, and the program has read it. */
async function says(sets: StudioLinkRuleSet[], budgets: StudioLinkBudget[] = []): Promise<void> {
  studio.rule(sets, budgets)
  await until('the program has the rules', async () => {
    const [row] = (await t.owner`select rules_digest as digest from studio_link`) as Array<{ digest: string | null }>
    if (row?.digest !== studio.rules!.digest) return false
    await program.runtime.studioRules!.look()
    return true
  })
}
const at = (path: string, area = 'finance') => `/api/v1/areas/${area}${path}`
const get = async (path: string, area?: string, caller = ada) => (await call(program, caller, 'GET', at(path, area))).body
const ask = async (text: string) => {
  const took = await nora.begin(text)
  return { ...took, answer: await nora.answer(took) }
}

test('nothing is said: everything is as the settings have it', async () => {
  const { answer } = await ask('Good morning')
  expect([answer.state, wordsOf(answer)]).toEqual(['answered', 'Good morning.'])
  expect((await get('')).content).toMatchObject({ fromStudio: false })
  expect(await get('/budgets')).toMatchObject({ budgets: [] })
})

test('a model that the unit does not allow is not asked, the operators read why, and another package goes on', async () => {
  await says([europe({ models: ['another-one'] })])
  world.heard.length = 0
  const { answer, run } = await ask('Is INV-1 paid?')
  expect(answer.state).toBe('failed')
  expect(world.heard).toEqual([])
  expect((await get(`/runs/${run}`)).error).toMatchObject({ code: 'not_for_agent' })
  expect((await get('/troubles')).troubles).toEqual(expect.arrayContaining([expect.objectContaining({ message: expect.stringContaining('The rules of "Europe" in Studio do not allow it.') })]))
  // the same rule for the packages of another unit is none for this one
  await says([europe({ packages: ['letters'], models: ['another-one'] }), set({ models: ['made-up'] })])
  expect((await ask('Is INV-1 paid?')).answer.state).toBe('answered')
})

test('the content checks do what the unit asks for in the areas where it works, at once, and the Console cannot make them looser', async () => {
  const before = (await get('')).content
  expect(before.places.to_model.email).not.toBe('refuse')
  await says([europe({ content: [{ kind: 'email', place: 'to_model', rule: 'refuse' }] })])
  const content = (await get('')).content
  expect(content).toMatchObject({ fromStudio: true, places: { to_model: { email: 'refuse' } } })
  expect({ ...content.places.to_model, email: null }).toEqual({ ...before.places.to_model, email: null })
  // the unit has no package in this area
  expect((await get('', 'sales')).content).toMatchObject({ fromStudio: false, places: { to_model: { email: before.places.to_model.email } } })
  world.heard.length = 0
  expect((await ask('Write to nora.example@example.com')).answer.state).not.toBe('answered')
  expect(JSON.stringify(world.heard)).not.toContain('nora.example')
  const looser = await call(program, ada, 'PUT', at('/settings/content'), { value: { places: { to_model: { email: 'note' } } }, replaces: null, reason: 'For a test' })
  expect([looser.status, looser.body.error.reason]).toEqual([400, 'looser'])
  expect(looser.body.error.message).toContain('the rules of the organisation in Studio')
  await says([])
  expect((await get('')).content).toEqual(before)
})

test('the budget of the unit holds back what comes, with what other Runtimes have used, and nobody here gives more', async () => {
  await says([], [budget('10', { elsewhereUsd: '10' })])
  const took = await nora.begin('Is INV-2 paid?')
  const waits = await nora.answer(took, ['in_line'])
  expect(waits.waitsFor).toMatchObject({ for: 'unit', unit: 'Europe', per: 'month', isHeld: false, message: expect.stringMatching(/^The budget of "Europe" in Studio for this month is used up\. This run waits\. It begins by itself on .*, or when somebody gives it more in Studio\.$/) })
  expect((await get(`/runs/${took.run}`)).budget).toMatchObject({ for: 'unit', unit: 'Europe' })
  const { budgets, locked } = await get('/budgets')
  // what the tests before have used here, 1,000 tokens in and 50 out for each answer, stands on top
  expect(Number(budgets[0].all.used)).toBeGreaterThan(10)
  expect([locked, budgets]).toMatchObject([false, [{ id: `studio:${EUROPE}`, for: 'unit', unit: 'Europe', package: null, per: 'month', what: 'money', limit: '10', atEnd: 'wait', locked: true, twoPeople: false, all: { isFull: true, waiting: 1 }, each: null }]])
  const [{ id, end }] = budgets
  expect(await call(program, ada, 'POST', at(`/budgets/${id}/more`), { amount: '5', reason: 'Easter sale', limit: '10', until: end })).toMatchObject({ status: 403, body: { error: { reason: 'of_unit' } } })
  // nor makes one with its name, to have another limit
  expect((await call(program, ada, 'PUT', at(`/settings/budgets.${id}`), { value: { for: 'area', per: 'month', money: '99', atEnd: 'warn' }, replaces: null, reason: 'For a test' })).status).toBeGreaterThanOrEqual(400)
  await says([], [budget('20', { elsewhereUsd: '10' })])
  expect((await nora.answer(took)).state).toBe('answered')
  expect(Number((await get('/budgets')).budgets[0].all.used)).toBeCloseTo(Number(budgets[0].all.used) + 0.00375, 9)
})

test('an area without the part "budgets" holds the budget too, and has no page for it', async () => {
  await says([], [budget('10', { id: 'company', unit: null, packages: null, elsewhereUsd: '10' })])
  expect(program.runtime.budgets.isOn('sales')).toBe(true)
  const { budgets } = (await program.runtime.budgets.list('sales'))!
  expect(budgets).toMatchObject([{ id: 'studio:company', all: { isFull: true } }])
  // what the other area used counts here too
  expect(Number(budgets[0]!.all!.used)).toBeGreaterThanOrEqual(10)
  expect((await call(program, ada, 'GET', at('/budgets', 'sales'))).status).toBe(404)
})

test('a program that starts holds what was said last from its first run on; one whose settings take no rules has none', async () => {
  await says([europe({ models: [], content: [{ kind: 'iban', place: 'input', rule: 'refuse' }] })])
  await program.stop()
  studio.does = 'away'
  program = await t.start({ fetch: world.fetch })
  expect((await get('')).content).toMatchObject({ fromStudio: true, places: { input: { iban: 'refuse' } } })
  expect((await ask('Is INV-1 paid?')).answer.state).toBe('failed')
  studio.does = 'work'
  await program.stop()
  const own = t.settings((text) => text.replace('orders: [rules]', 'orders: [releases]'))
  program = await t.start({ fetch: world.fetch }, own)
  expect(program.runtime.studioRules).toBeUndefined()
  expect((await get('')).content).toMatchObject({ fromStudio: false })
  expect((await ask('Is INV-1 paid?')).answer.state).toBe('answered')
  await program.stop()
  program = await t.start({ fetch: world.fetch })
})

test('the content rules of the organisation hold beside those of a unit, of the settings and of a page: of all four the strictest, whichever comes last', async () => {
  const key = await newRulesKey('Acme')
  const own = t.settings()
  await program.stop()
  program = await t.start({ fetch: world.fetch }, { ...own, releases: { ...own.releases, keys: [...own.releases.keys, key.trusted] } })
  const to = async () => (await get('')).content.places.to_model
  const before = await to()
  expect([before.email, before.phone, before.iban]).not.toContain('refuse')
  const page = await call(program, ada, 'PUT', at('/settings/content'), { value: { places: { to_model: { phone: 'refuse', email: 'note' } } }, replaces: null, reason: 'For a test' })
  expect(page.status).toBe(200)
  await says([europe({ content: [{ kind: 'email', place: 'to_model', rule: 'hide' }, { kind: 'iban', place: 'to_model', rule: 'refuse' }] })])
  expect(await to()).toMatchObject({ email: 'hide', phone: 'refuse', iban: 'refuse' })
  const taken = await program.runtime.organizationRules.take(await rulesFile(key.signer, 1, { content: { places: { to_model: { email: 'ask', phone: 'hide', iban: 'note' } } } }), { kind: 'server', name: 'made-up' })
  expect(taken.kind).toBe('taken')
  expect(await to()).toMatchObject({ email: 'ask', phone: 'refuse', iban: 'refuse' })
  // the unit says something else after it
  await says([europe({ content: [{ kind: 'email', place: 'to_model', rule: 'refuse' }] })])
  expect(await to()).toMatchObject({ email: 'refuse', phone: 'refuse', iban: before.iban })
  await says([])
  expect(await to()).toMatchObject({ email: 'ask', phone: 'refuse' })
})
