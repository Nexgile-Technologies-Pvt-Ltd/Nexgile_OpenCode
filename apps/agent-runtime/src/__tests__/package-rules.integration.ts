/**
 * The rules that a package brings for its own runs (SAF-1, #2033), in the whole program: a start, a case that waits, a repeat and a conversation
 * keep to them, the runs of the package beside it do not, and nothing that a package says lets a text through that the area or the organisation
 * holds back. The model of the help desk is made up and says what it was given.
 */
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, setDefaultTimeout, spyOn, test } from 'bun:test'
import { rulesFile } from '@nexgile/agent-runtime/organization-rules/testing'
import { packageOf, workflow } from '@nexgile/agent-runtime/triggers/testing'
import { AREA_FEATURES } from '../features.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { HELPER, helpdeskIn, HelpdeskWorld, Talker, wordsOf } from './helpdesk.ts'
import { installedRelease } from './installed-release.ts'
import { createInstallation, RELEASE_KEY, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const EMAIL = 'ada@customer.test'
const IBAN = 'DE59647436734820990788'
const PHONE = '+49 170 5551234'

const world = new HelpdeskWorld()
let t: TestInstallation
let program: Program
let otto: TestCaller
let ada: TestCaller
let shop: TestCaller
let mia: Talker
beforeAll(async () => {
  t = await createInstallation((text) => world.settings(text).replaceAll('features: [chat]', `features: [${AREA_FEATURES.join(', ')}]`).replace('    connections:\n', '    content: { places: { input: { iban: refuse } } }\n    connections:\n'))
  program = await t.start({ fetch: world.fetch })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'], sales: ['administrator'] })
  shop = await addKey(program, 'finance', 'builder')
  mia = new Talker(() => program, await addPerson(program, 'Mia', { finance: ['employee'] }))
})
afterAll(async () => {
  await t?.drop()
  await world.stop()
})
beforeEach(() => {
  world.script = () => 'Good morning.'
  world.heard.length = 0
})

const at = (path: string) => `/api/v1/areas/finance/${path}`
const ask = async (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, at(path), body)
/** A package whose one workflow waits for the word of a bank, with these rules in its head. A new version each time. */
async function active(name: string, rules: string | null, { waits = false, more = '' }: { waits?: boolean; more?: string } = {}): Promise<string> {
  const files = workflow({ id: name, more, triggers: '- { id: desk, kind: manual }\n  - { id: from-shop, kind: api }' })
  const path = `workflows/${name}.yaml`
  if (waits) files[path] = files[path]!.replace('steps:\n', 'steps:\n  - { id: told, title: The bank says it, kind: wait, event: bank-told, key: "${input.order}", deadline: 5h, output: { type: object, properties: { words: { type: string } }, required: [words] } }\n')
  const releaseId = await installedRelease(program, { files: packageOf(files, name, rules === null ? '' : `content_rules: ${rules}\n`) })
  const result = await program.runtime.releases.activate({ areaId: 'finance', releaseId, actor: { kind: 'person', id: 'test' }, reason: 'For a test' })
  if (result.kind === 'refused') throw new Error(result.message)
  return releaseId
}
let count = 0
const start = (name: string, note: string, { order = `O-${++count}`, who = otto }: { order?: string; who?: TestCaller } = {}) => ask('POST', `workflows/${name}/runs`, { input: { order, note } }, who)
const look = async (runId: string) => (await ask('GET', `runs/${runId}`)).body
const isOver = async (runId: string) => {
  await until(`${runId} is over`, async () => (await look(runId)).endedAt !== null)
  return look(runId)
}
const events = async (runId: string): Promise<any[]> => (await ask('GET', `runs/${runId}/events?limit=500`)).body.events.map(({ event }: any) => event)
const begunWith = async (runId: string): Promise<any> => (await events(runId)).find(({ type }) => type === 'run.started').input

describe('a start', () => {
  beforeAll(async () => {
    await active('strict', '{ data: [{ kinds: [email], places: [input], then: refuse }, { kinds: [phone], places: [input], then: hide }], own: [{ name: Project names, words: [Falkenhorst], then: refuse }] }')
    await active('plain', null)
  })

  test('by a person and by a program is held to the rules of its package, and one of the package beside it is not', async () => {
    for (const who of [otto, shop]) {
      const { status, body } = await start('strict', `Write to ${EMAIL}.`, { who })
      expect([status, body.error?.reason]).toEqual([400, 'content_refused'])
      expect(JSON.stringify(body)).not.toContain(EMAIL)
      expect((await start('strict', 'It is about Falkenhorst.', { who })).body.error?.reason).toBe('content_refused')
      expect((await start('plain', `Write to ${EMAIL} about Falkenhorst.`, { who })).status).toBe(201)
    }
    expect((await start('strict', 'Nothing special.')).status).toBe(201)
  })

  test('what the package hides stands as a sign in the run and in the record, and is itself in the other one', async () => {
    const [strict, plain] = [(await start('strict', `Call ${PHONE}.`)).body.runId, (await start('plain', `Call ${PHONE}.`)).body.runId]
    await Promise.all([isOver(strict), isOver(plain)])
    expect((await begunWith(strict)).note).toMatch(/^Call \[phone 1 \w+\]\.$/)
    expect((await begunWith(plain)).note).toBe(`Call ${PHONE}.`)
    expect((await events(strict)).find(({ type }) => type === 'content.checked')).toMatchObject({ place: 'input', found: [{ kind: 'phone', rule: 'hide', count: 1 }] })
  })

  test('nobody finds what it hides in the name of a case', async () => {
    const [strict, plain] = [(await start('strict', 'x', { order: PHONE })).body.runId, (await start('plain', 'x', { order: PHONE })).body.runId]
    expect([(await look(strict)).caseKey === PHONE, (await look(plain)).caseKey]).toEqual([false, PHONE])
  })

  test('a name that one field gives away stands in no other field, no list and no line of the record (#2410)', async () => {
    for (const [name, rules] of [['named', '{ data: [{ kinds: [name], places: [input], then: hide }] }'], ['unnamed', null]] as const) await active(name, rules, { more: '    about: { type: string }\n' })
    const input = { about: 'Summer Rain, 4 pieces', note: 'My name is Summer Rain.' }
    const [named, unnamed] = await Promise.all(['named', 'unnamed'].map(async (name) => (await ask('POST', `workflows/${name}/runs`, { input: { ...input, order: 'O-NAME' } })).body.runId as string))
    const run = await isOver(named!)
    const { order, about, note } = await begunWith(named!)
    const [sign] = /\[person 1 \w+\]/.exec(note)!
    expect({ order, about, note }).toEqual({ order: 'O-NAME', about: `${sign}, 4 pieces`, note: `My name is ${sign}.` })
    expect(JSON.stringify([run, await events(named!), await t.owner`select e::text from run_events e where run_id = ${named!}`])).not.toContain('Summer Rain')
    expect(await begunWith(unnamed!)).toMatchObject(input)
    // as the key of a case it would stand in every list
    expect((await start('named', input.note, { order: input.about })).body.error).toMatchObject({ reason: 'case_key_hidden' })
    expect((await start('named', 'Nothing special.', { order: input.about })).status).toBe(201)
  })

  test('a package loosens nothing: what the area refuses is refused, whatever the package says of it', async () => {
    await active('mild', '{ data: [{ kinds: [iban], places: [input], then: note }] }')
    for (const name of ['mild', 'strict', 'plain']) expect([name, (await start(name, `Pay ${IBAN}.`)).body.error?.reason]).toEqual([name, 'content_refused'])
  })
})

describe('a case that goes on', () => {
  test('keeps to the rules of the release that it began with; a new start has the new ones', async () => {
    await active('pay', '{ own: [{ name: Project names, words: [Falkenhorst], then: hide }], data: [{ kinds: [email], places: [from_outside], then: hide }] }', { waits: true })
    const old = (await start('pay', 'x', { order: 'B-1' })).body.runId
    await active('pay', null, { waits: true })
    const next = (await start('pay', 'x', { order: 'B-2' })).body.runId
    for (const runId of [old, next]) await until('it waits', async () => (await look(runId)).state === 'waiting')
    const words = `Paid by ${EMAIL} for Falkenhorst.`
    for (const key of ['B-1', 'B-2']) expect((await ask('POST', 'events', { event: 'bank-told', key, value: { words } }, shop)).status).toBeLessThan(300)
    await Promise.all([isOver(old), isOver(next)])
    const told = async (runId: string) => JSON.stringify(await events(runId))
    expect(await told(old)).not.toMatch(/ada@customer|Falkenhorst/)
    expect(await told(next)).toContain('Falkenhorst')
  })

  test('repeated with a new release, what it began with is looked at by the new rules', async () => {
    await active('again', null)
    const runId = (await start('again', `Write to ${EMAIL}.`)).body.runId
    await isOver(runId)
    await active('again', '{ data: [{ kinds: [email], then: refuse }] }')
    const { releases } = (await ask('GET', `runs/${runId}/repeat?step=done`)).body
    const repeat = async (wanted: boolean) => ask('POST', `runs/${runId}/repeat`, { step: 'done', reason: 'Once more', release: releases.find(({ isSame }: { isSame: boolean }) => isSame === wanted).digest })
    expect((await repeat(false)).body.error?.reason).toBe('content_refused')
    // the release that it began with says nothing of it
    expect((await repeat(true)).status).toBe(200)
  })
})

describe('a topic that the package does not want', () => {
  const TOPIC = '{ topics: [{ name: Legal advice, about: "Advice about a lawsuit.", places: [input], then: refuse }] }'

  test('is looked for by the model that judges, and a release says that this one is missing', async () => {
    const releaseId = await active('advice', TOPIC).catch((err: Error) => err.message)
    expect(releaseId).toContain('judge')
  })
})

describe('a conversation', () => {
  const HIDES = 'content_rules: { data: [{ kinds: [phone], then: hide }, { kinds: [email], places: [to_system], then: refuse }], own: [{ name: Project names, words: [Falkenhorst], places: [to_model], then: hide }] }\n'
  const withRules = (rules: string) => ({ change: { 'agent-package.yaml': ['owner: role:finance-head\n', `owner: role:finance-head\n${rules}`] as [string, string] } })

  test('the model gets signs in the place of what the package keeps from it, and an answer with an address does not reach the person', async () => {
    await helpdeskIn(program, withRules(HIDES))
    let times = 0
    world.script = () => (++times === 1 ? `Write to ${EMAIL}.` : 'They call back.')
    const took = await mia.begin(`Please call me at ${PHONE} about Falkenhorst.`)
    const answer = await mia.answer(took)
    expect([answer.state, wordsOf(answer)]).toEqual(['answered', 'They call back.'])
    expect(world.heard).toHaveLength(2)
    expect(world.heard[0]!.asked[0]).toMatch(/^Please call me at \[phone 1 \w+\] about \[own 1 \w+\]\.\n/)
    expect(JSON.stringify(await events(took.run))).not.toContain(EMAIL)
  })

  test('a word that the package does not let in is refused in the first message and in a later one, and no model reads it', async () => {
    await helpdeskIn(program, withRules('content_rules: { own: [{ name: Closed project, words: [Sperberhof], places: [input], then: refuse }] }\n'))
    const text = 'What about Sperberhof?'
    const said = async (path: string) => {
      const { status, body } = await mia.ask('POST', path, { ...(path === '/conversations' && HELPER), text })
      return [status, body.error?.message]
    }
    expect(await said('/conversations')).toEqual([400, expect.stringContaining('do not let this message in')])
    const took = await mia.begin('Good morning.')
    await mia.answer(took)
    expect(await said(`/conversations/${took.conversation}/messages`)).toEqual([400, expect.stringContaining('do not let this message in')])
    expect(world.heard).toHaveLength(1)
  })

  test('and the same words go through with a release that does not say so', async () => {
    await helpdeskIn(program)
    world.script = () => `Write to ${EMAIL}.`
    const took = await mia.begin(`Please call me at ${PHONE} about Falkenhorst.`)
    expect(wordsOf(await mia.answer(took))).toBe(`Write to ${EMAIL}.`)
    expect(world.heard[0]!.asked[0]).toStartWith(`Please call me at ${PHONE} about Falkenhorst.\n`)
  })
})

describe('with the rules of the organisation above', () => {
  afterEach(async () => {
    await t.owner`truncate organization_rules`
    await t.owner`update areas set organization_rules = 0`
    // it looks every two seconds, and knows a change by its number: the first one of the next test would be the one that it has already
    await until('the program has seen that none is there', async () => (await call(program, ada, 'GET', at('organization-rules'))).body.version === null)
  })

  test('the strictest of the three holds, whoever says it, and a package cannot take it back', async () => {
    const rules = { content: { places: { input: { email: 'hide' as const, card: 'refuse' as const } } } }
    const sent = await call(program, ada, 'POST', at('organization-rules/versions'), new Blob([await rulesFile(RELEASE_KEY.signer, 3, rules) as never], { type: 'application/json' }))
    expect(sent.status).toBe(200)
    await active('lax', '{ data: [{ kinds: [email, card, iban], places: [input], then: note }] }')
    await active('hard', '{ data: [{ kinds: [email], places: [input], then: refuse }] }')
    const CARD = '4006 7346 9252 3202'
    const said = async (name: string, note: string) => {
      const { status, body } = await start(name, note)
      if (status !== 201) return body.error.reason
      await isOver(body.runId)
      return (await begunWith(body.runId)).note
    }
    // organisation: hide, area: nothing, package: note or refuse
    expect(await said('lax', `Write to ${EMAIL}.`)).toMatch(/^Write to \[email 1 \w+\]\.$/)
    expect(await said('hard', `Write to ${EMAIL}.`)).toBe('content_refused')
    // organisation: refuse, and area: refuse
    expect([await said('lax', `Take ${CARD}.`), await said('lax', `Pay ${IBAN}.`)]).toEqual(['content_refused', 'content_refused'])
  })

  test('a run that waits keeps to a version that came while it waited, and what it had read before stays as it was', async () => {
    await active('long', null, { waits: true })
    const words = `Write to ${PHONE}.`
    const { body: { runId } } = await start('long', words, { order: 'L-1' })
    await until('it waits', async () => (await look(runId)).state === 'waiting')
    const sent = await call(program, ada, 'POST', at('organization-rules/versions'), new Blob([await rulesFile(RELEASE_KEY.signer, 4, { content: { places: { from_outside: { phone: 'hide' } } } }) as never], { type: 'application/json' }))
    expect(sent.status).toBe(200)
    expect((await ask('POST', 'events', { event: 'bank-told', key: 'L-1', value: { words: `Or to ${PHONE.replace('1234', '9876')}.` } }, shop)).status).toBeLessThan(300)
    await isOver(runId)
    const told = JSON.stringify(await events(runId))
    expect([told.includes(PHONE), told.includes(PHONE.replace('1234', '9876')), told.includes('Or to [phone ')]).toEqual([true, false, true])
  })
})

describe('whoever reads the rules of the area', () => {
  const packages = async (who = otto, area = 'finance') => (await call(program, who, 'GET', `/api/v1/areas/${area}`)).body.content.packages
  const named = async (name: string) => (await packages()).find((one: any) => one.name === name)

  test('sees what the active release of a package adds, and nothing that holds there anyway', async () => {
    await active('adds', '{ data: [{ kinds: [iban, email], then: refuse }], own: [{ name: Project names, words: [Falkenhorst], places: [to_system], then: ask }] }')
    const { title, version, ...adds } = await named('adds')
    expect([title, version]).toEqual(['Orders', expect.stringMatching(/^1\.0\.\d+$/)])
    expect(adds).toEqual({
      name: 'adds',
      data: [{ kinds: ['iban'], places: ['from_outside', 'to_model', 'to_system'], then: 'refuse' }, { kinds: ['email'], places: ['input', 'from_outside', 'to_model', 'to_system'], then: 'refuse' }],
      own: [{ name: 'Project names', places: ['to_system'], then: 'ask' }],
      topics: [], harm: [], ordersWait: false, onlyTopics: [], sense: null, waits: null, hiddenAs: { date: null, link: null },
      judged: { questions: [], own: [] }, severity: { of: [], then: [] },
    })
    // the words that it looks for are for whoever writes the package
    expect(JSON.stringify(await packages())).not.toContain('Falkenhorst')
    expect((await packages()).map((one: any) => one.name)).not.toContain('plain')
    // another area has none of it
    expect(await packages(ada, 'sales')).toEqual([])
    // and the next release decides anew
    await active('adds', '{ data: [{ kinds: [iban], places: [input], then: note }] }')
    expect(await named('adds')).toBeUndefined()
  })

  test('sees what the agents of a package do with a text without sense (GRD-5)', async () => {
    await active('sense', '{ sense: { least: "0.9", then: refuse, says: { de: "Wie bitte?", any: "Pardon?" } } }')
    expect(await named('sense')).toMatchObject({ data: [], onlyTopics: [], sense: { least: '0.9', then: 'refuse', says: { de: 'Wie bitte?', any: 'Pardon?' } } })
    expect((await call(program, otto, 'GET', '/api/v1/areas/finance')).body.content).toMatchObject({ onlyTopics: [], sense: null })
    await active('sense', null)
  })

  test('hears why the runs of a package wait that needs the small model, and only of that one', async () => {
    await active('names', '{ data: [{ kinds: [name], places: [to_model], then: hide }] }')
    await active('adds', '{ data: [{ kinds: [phone], then: hide }] }')
    const { meanings } = program.runtime
    const whyNot = spyOn(meanings, 'whyNot').mockResolvedValue('too_little_memory')
    expect([(await named('names')).waits, (await named('adds')).waits]).toEqual(['too_little_memory', null])
    whyNot.mockResolvedValue(null)
    expect((await named('names')).waits).toBeNull()
    whyNot.mockRestore()
    await active('names', null)
  })

  test('hears that nobody can say it while the files of the releases are away, and the rest of the page stands', async () => {
    const away = spyOn(program.runtime.releases, 'activeReleases').mockRejectedValue(new Error('The object store does not answer.'))
    const { status, body } = await call(program, otto, 'GET', '/api/v1/areas/finance')
    away.mockRestore()
    expect([status, body.name, body.content.packages]).toEqual([200, 'Finance', null])
    expect(body.content.places.input.iban).toBe('refuse')
  })
})
