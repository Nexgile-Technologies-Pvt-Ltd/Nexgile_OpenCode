/**
 * The rule that every sentence of an answer needs a source, written for an area or for the whole organisation (SAF-5 with SAF-1), in the real program: it
 * holds for agents that ask for nothing by themselves, and no package gets out of it.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { OrganizationRules } from '@nexgile/agent-spec/content-rules'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { asksForAsks, asksFor, asksForDeeds, asksForSources, deedsFor, verdictsFor } from '@nexgile/agent-runtime/testing'
import { putConnection } from '@nexgile/agent-runtime/store'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { activate } from './orders.ts'
import { officeWithRules, sourcedLetters, writesFromSources } from './sourced-letters.ts'
import { createInstallation, quietSignInService, RELEASE_KEY, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
const office = officeWithRules()
let admin: TestCaller
/** Whoever starts a run does not decide about its actions. */
let lea: TestCaller
const heard: Asked[] = []

/** `finance` has the part, and `sales` has not. */
async function begin(): Promise<void> {
  program = await t.start({ connectionsIn: 'database', fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) })
  const { store, clock, connectors } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? office.connector : of(area, name))
  for (const area of ['finance', 'sales']) await store.inArea(area, (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
}

beforeAll(async () => {
  model = startScriptedModel()
  t = await createInstallation((text) => `${withFeatures('organization_rules', 'settings')(text).replace('features: [organization_rules, settings]', 'features: [answer_sources, organization_rules, settings]')}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
    sales: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  await begin()
  admin = await addPerson(program, 'Ada', { finance: ['administrator', 'operator', 'approver'], sales: ['administrator', 'operator', 'approver'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})
beforeEach(() => {
  heard.length = 0
  const script = writesFromSources()
  model.script = (asked) => (heard.push(asked), script(asked))
})

/** The package with this word of its agent, active in the area. */
async function works(files: Record<string, string>, area = 'finance'): Promise<void> {
  await activate(program, files, area)
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const) await program.runtime.identities.put(area, { kind, package: 'orders', id, sponsor: admin.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
}
let number = 7
const takes = async (rules: OrganizationRules): Promise<void> => {
  const file = await rulesFile(RELEASE_KEY.signer, ++number, rules)
  const { status, body } = await call(program, admin, 'POST', '/api/v1/areas/finance/organization-rules/versions', new Blob([file as never], { type: 'application/json' }))
  expect({ status, body }).toMatchObject({ status: 200 })
}
let letters = 0
async function asked(area = 'finance') {
  const ask = (method: string, path: string, body?: unknown, who = admin) => call(program, who, method, `/api/v1/areas/${area}${path}`, body)
  const { status, body: { runId: run } } = await ask('POST', '/workflows/reply/runs', { input: { number: `R-${++letters}`, letter: 'My order 4711 did not come.', to: 'Ada Example', address: 'Example Street 1, 24103 Kiel' } })
  expect(status).toBe(201)
  /** For whom it waits first. */
  const waits = async (): Promise<{ about: string; id: string }> => {
    let found: { about: string; id: string } | undefined
    await until('it waits for a person', async () => {
      const { body } = await ask('GET', `/runs/${run}`)
      if (['done', 'failed', 'overdue', 'canceled'].includes(body.state)) throw new Error(JSON.stringify(body))
      found = body.waitsFor?.[0]
      return found !== undefined
    })
    return found!
  }
  const checked = async (): Promise<unknown[]> =>
    (await ask('GET', `/runs/${run}/events?limit=500`)).body.events.filter(({ event }: any) => event.type === 'sentences.checked').map(({ event: { became, least, below, claims, held, deeds, asks } }: any) => ({ became, least, below, claims, held, deeds, asks }))
  const ends = async (): Promise<string> => {
    let state = ''
    await until('the run is over', async () => ['done', 'failed', 'overdue', 'canceled'].includes((state = (await ask('GET', `/runs/${run}`)).body.state)))
    return state
  }
  return { ask, waits, checked, ends }
}
const looked = () => heard.filter(({ system }) => asksForSources(system)).length

describe('the organisation wants it', () => {
  test.each([
    ['says nothing about it', sourcedLetters(null), { least: '0.8', below: 'person' }],
    ['switches it off', sourcedLetters('{ every_sentence: false }'), { least: '0.8', below: 'person' }],
    ['would only say so, for half of them', sourcedLetters('{ every_sentence: true, least: "0.5", below: say_so }'), { least: '0.8', below: 'person' }],
  ])('an agent that %s: a person decides all the same', async (_, files, holds) => {
    await works(files)
    await takes({ content: { sources: {} } })
    const letter = await asked()
    const { about, id } = await letter.waits()
    expect(about).toBe('question')
    expect(await letter.checked()).toEqual([{ became: 'asks', ...holds, claims: 3, held: 2 }])
    expect(looked()).toBe(1)
    expect((await letter.ask('POST', `/questions/${id}/answer`, { answer: { answer: 'stop' } })).body).toMatchObject({ outcome: 'taken' })
    expect(await letter.ends()).toBe('failed')
  })

  test('the step switches off what the agent says, and not what the organisation says', async () => {
    const files = sourcedLetters()
    await works({ ...files, 'workflows/reply.yaml': files['workflows/reply.yaml']!.replace('agent: writer,', 'agent: writer, sources: { every_sentence: false },') })
    await takes({ content: { places: { input: { card: 'hide' } } } })
    const free = await asked()
    expect((await free.waits()).about).toBe('approval')
    expect([await free.checked(), looked()]).toEqual([[], 0])
    await takes({ content: { sources: { below: 'say_so' } } })
    const held = await asked()
    expect((await held.waits()).about).toBe('approval')
    expect(await held.checked()).toEqual([{ became: 'said', least: '0.8', below: 'say_so', claims: 3, held: 2 }])
  })

  test('an area without the part answers as before, and its page says that the rule does not hold there', async () => {
    await works(sourcedLetters(null), 'sales')
    await takes({ content: { sources: {} } })
    const of = async (area: string) => (await call(program, admin, 'GET', `/api/v1/areas/${area}/organization-rules`)).body.notHeld
    expect([await of('finance'), await of('sales')]).toEqual([[], [{ what: 'content.sources', why: 'no_part' }]])
    const letter = await asked('sales')
    expect((await letter.waits()).about).toBe('approval')
    expect([await letter.checked(), looked()]).toEqual([[], 0])
    // the page of an area says only what holds there
    const content = async (of: string) => (await call(program, admin, 'GET', `/api/v1/areas/${of}`)).body.content
    expect([(await content('finance')).sources, (await content('finance')).organization.from]).toEqual([{ least: '0.8', below: 'person' }, ['sources']])
    expect((await content('sales')).sources).toBeNull()
  })
})

describe('the organisation wants to know whether it is true what an answer says was done', () => {
  const DEEDS = { 'We have sent': ['did', 'Send it'], 'A colleague will': ['will', null] } as const
  const promises = () => {
    model.script = (asked) => {
      heard.push(asked)
      if (asksForDeeds(asked.system)) return { says: deedsFor(asked.asked[0]!, DEEDS as never) }
      if (asksForSources(asked.system)) return { says: verdictsFor(asked.asked[0]!, { '': null }) }
      return asked.answers.length === 0 ? { calls: [{ tool: 'get-order', input: { number: '4711' } }] } : { says: { text: 'We have sent this to you. A colleague will call you tomorrow.' } }
    }
  }
  const asksForWork = () => heard.filter(({ system }) => asksForDeeds(system)).length

  test.each([
    ['says nothing about it', sourcedLetters(null)],
    ['switches it off', sourcedLetters('{ every_sentence: false, what_was_done: false }')],
  ])('an agent that %s: a person decides about the promise that nobody keeps, and no sentence needs a source', async (_, files) => {
    promises()
    await works(files)
    await takes({ content: { whatWasDone: {} } })
    const letter = await asked()
    const { about, id } = await letter.waits()
    expect(about).toBe('question')
    expect(await letter.checked()).toMatchObject([{ became: 'asks', below: 'person', claims: 2, held: 1 }])
    // the promise alone is looked for in what was read too: a system could say that somebody calls
    expect([looked(), asksForWork()]).toEqual([1, 1])
    expect(heard.find(({ system }) => asksForSources(system))!.asked[0]).not.toContain('1. We have sent')
    expect((await letter.ask('POST', `/questions/${id}/answer`, { answer: { answer: 'stop' } })).body).toMatchObject({ outcome: 'taken' })
    expect(await letter.ends()).toBe('failed')
  })

  test('with the rule about sources beside it both are asked, and the stricter word holds', async () => {
    promises()
    await works(sourcedLetters(null))
    await takes({ content: { sources: { below: 'say_so' }, whatWasDone: { below: 'person' } } })
    const letter = await asked()
    expect((await letter.waits()).about).toBe('question')
    expect(await letter.checked()).toMatchObject([{ became: 'asks', below: 'person', claims: 2, held: 1 }])
    expect(asksForWork()).toBe(1)
  })

  test('an area without the part answers as before, and its page says that the rule does not hold there', async () => {
    promises()
    await works(sourcedLetters(null), 'sales')
    await takes({ content: { whatWasDone: { below: 'say_so' } } })
    const of = async (area: string) => (await call(program, admin, 'GET', `/api/v1/areas/${area}/organization-rules`)).body.notHeld
    expect([await of('finance'), await of('sales')]).toEqual([[], [{ what: 'content.whatWasDone', why: 'no_part' }]])
    const letter = await asked('sales')
    expect((await letter.waits()).about).toBe('approval')
    expect([await letter.checked(), asksForWork()]).toEqual([[], 0])
    const content = async (of: string) => (await call(program, admin, 'GET', `/api/v1/areas/${of}`)).body.content
    expect([(await content('finance')).whatWasDone, (await content('finance')).organization.from, (await content('finance')).sources]).toEqual([{ below: 'say_so' }, ['whatWasDone'], null])
    expect((await content('sales')).whatWasDone).toBeNull()
  })
})

describe('the organisation wants everything that was asked to be in the answer', () => {
  const leavesOut = () => {
    model.script = (asked) => {
      heard.push(asked)
      if (asksForAsks(asked.system)) return { says: asksFor(asked.asked[0]!, { 'My order': [['where the order is', 'The parcel'], ['whether the postage is paid back', 'postage']] }) }
      if (asksForDeeds(asked.system)) return { says: deedsFor(asked.asked[0]!, {}) }
      if (asksForSources(asked.system)) return { says: verdictsFor(asked.asked[0]!, { '': 'lost by the parcel service' }) }
      return asked.answers.length === 0 ? { calls: [{ tool: 'get-order', input: { number: '4711' } }] } : { says: { text: 'The parcel is lost.' } }
    }
  }
  const asksForLetter = () => heard.filter(({ system }) => asksForAsks(system)).length

  test.each([
    ['says nothing about it', sourcedLetters(null)],
    ['switches it off', sourcedLetters('{ every_sentence: false, every_question: false }')],
  ])('an agent that %s: a person decides about the answer that leaves something out, and no sentence needs a source', async (_, files) => {
    leavesOut()
    await works(files)
    await takes({ content: { everyQuestion: {} } })
    const letter = await asked()
    const { about, id } = await letter.waits()
    expect(about).toBe('question')
    expect(await letter.checked()).toMatchObject([{ became: 'asks', below: 'person', claims: 0, held: 0, asks: { asked: 2, answered: 1 } }])
    expect([looked(), asksForLetter()]).toEqual([0, 1])
    expect((await letter.ask('POST', `/questions/${id}/answer`, { answer: { answer: 'stop' } })).body).toMatchObject({ outcome: 'taken' })
    expect(await letter.ends()).toBe('failed')
  })

  test('with the two other rules beside it each is looked at once, and the stricter word holds', async () => {
    leavesOut()
    await works(sourcedLetters(null))
    await takes({ content: { sources: { below: 'say_so' }, whatWasDone: { below: 'say_so' }, everyQuestion: { below: 'person' } } })
    const letter = await asked()
    expect((await letter.waits()).about).toBe('question')
    expect(await letter.checked()).toMatchObject([{ became: 'asks', below: 'person', claims: 1, held: 1, deeds: { said: 0, held: 0 }, asks: { asked: 2, answered: 1 } }])
    expect([looked(), heard.filter(({ system }) => asksForDeeds(system)).length, asksForLetter()]).toEqual([1, 1, 1])
  })

  test('an area without the part answers as before, and its page says that the rule does not hold there', async () => {
    leavesOut()
    await works(sourcedLetters(null), 'sales')
    await takes({ content: { everyQuestion: { below: 'say_so' } } })
    const of = async (area: string) => (await call(program, admin, 'GET', `/api/v1/areas/${area}/organization-rules`)).body.notHeld
    expect([await of('finance'), await of('sales')]).toEqual([[], [{ what: 'content.everyQuestion', why: 'no_part' }]])
    const letter = await asked('sales')
    expect((await letter.waits()).about).toBe('approval')
    expect([await letter.checked(), asksForLetter()]).toEqual([[], 0])
    const content = async (of: string) => (await call(program, admin, 'GET', `/api/v1/areas/${of}`)).body.content
    expect([(await content('finance')).everyQuestion, (await content('finance')).organization.from, (await content('finance')).sources]).toEqual([{ below: 'say_so' }, ['everyQuestion'], null])
    expect((await content('sales')).everyQuestion).toBeNull()
  })
})

test('what holds when an agent begins holds to its end: another version and another program change nothing for an answer that is there', async () => {
  await works(sourcedLetters(null))
  await takes({ content: { places: { input: { card: 'hide' } } } })
  const before = await asked()
  const approval = await before.waits()
  expect(approval.about).toBe('approval')

  await takes({ content: { sources: { least: '0.95' } } })
  const after = await asked()
  const question = await after.waits()
  expect(question.about).toBe('question')

  await takes({ content: { places: { input: { card: 'hide' } } } })
  await program.stop()
  await begin()
  // the letter of before was never looked at, and nobody is asked about it now
  expect((await before.ask('POST', `/approvals/${approval.id}/decide`, { answer: 'yes' }, lea)).body).toMatchObject({ approval: { state: 'given' } })
  expect(await before.ends()).toBe('done')
  expect(await before.checked()).toEqual([])
  // and that of the version between still waits for its answer, and takes it
  expect((await after.ask('POST', `/questions/${question.id}/answer`, { answer: { answer: 'without', take_out: ['1'] } })).body).toMatchObject({ outcome: 'taken' })
  const send = await after.waits()
  expect(send.about).toBe('approval')
  await after.ask('POST', `/approvals/${send.id}/decide`, { answer: 'yes' }, lea)
  expect(await after.ends()).toBe('done')
  expect(await after.checked()).toEqual([{ became: 'asks', least: '0.95', below: 'person', claims: 3, held: 2 }, { became: 'taken_out', least: '0.95', below: 'person', claims: 2, held: 2 }])
  expect(office.sent.get(`R-${letters}`)!.text).not.toContain('two days')
})

test('an area writes it on its page: nobody makes it looser there than the file, and it holds for the next run', async () => {
  await works(sourcedLetters(null))
  await takes({ content: { places: { input: { card: 'hide' } } } })
  const setting = async (area: string) => (await call(program, admin, 'GET', `/api/v1/areas/${area}/settings`)).body.settings.find(({ name }: { name: string }) => name === 'content')
  const put = async (area: string, sources: unknown) => {
    const { value, version } = await setting(area)
    return call(program, admin, 'PUT', `/api/v1/areas/${area}/settings/content`, { value: { ...value, sources }, replaces: version ?? null, reason: 'Each letter needs its sources' })
  }
  expect((await put('sales', {})).body).toMatchObject({ error: { reason: 'not_usable', fields: [{ field: 'value.sources', message: expect.stringContaining('"answer_sources"') }] } })
  expect((await put('finance', { below: 'say_so' })).status).toBe(200)
  const letter = await asked()
  expect((await letter.waits()).about).toBe('approval')
  expect(await letter.checked()).toEqual([{ became: 'said', least: '0.8', below: 'say_so', claims: 3, held: 2 }])
})
