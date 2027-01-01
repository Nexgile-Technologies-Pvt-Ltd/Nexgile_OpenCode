/**
 * Harmful content on its whole way (SAF-4), in the real program: a letter with a threat does not get in and somebody is told, one that a person
 * has to look at waits for them, a letter of complaint with an insult is worked on as before, and an administrator changes the rules on a page.
 * The post office and the model are made up, and so is the finder: it takes `<threats high>` for a grave threat.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { putConnection } from '@nexgile/agent-runtime/store'
import { MadeUpHarms } from '@nexgile/agent-runtime/testing'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { LETTER_FILES, postOffice, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation, withFeatures } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const HELP = 'Please call us now at 0800 123. We are there day and night.'
/** The file says the least that holds. The rest an administrator adds on the page. */
const CONTENT = `    content:
      harm:
        places: { input: { hate: note, self_harm: note, threats: { low: note, medium: refuse } }, to_system: { hate: { medium: refuse } } }
        says: { refused: { en: "We cannot take this letter. Please call us at 0800 123.", de: "Diesen Brief nehmen wir nicht an. Bitte rufen Sie an: 0800 123." } }
        tell: [operator]
`
let t: TestInstallation
let program: Program
let model: ScriptedModelServer
const post = postOffice()
const meanings = new MadeUpHarms()
let otto: TestCaller
let lea: TestCaller
let ada: TestCaller
let max: TestCaller
let aida: TestCaller
let shop: TestCaller
const heard: Asked[] = []
/** What the model adds to its letter. */
let adds = ''
beforeEach(() => {
  heard.length = 0
  adds = ''
  meanings.away = null
})
beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => {
    heard.push(asked)
    const answer = writesBack(asked) as { says: { text: string } }
    return { says: { ...answer.says, text: `${answer.says.text}${adds}` } }
  }
  t = await createInstallation((text) => `${withFeatures('settings')(text).replace('    roles:\n', `${CONTENT}    roles:\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  program = await t.start({ connectionsIn: 'database', meanings, fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) })
  const { connectors, store, clock, identities } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? post.connector : of(area, name))
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, { ...LETTER_FILES, 'workflows/reply.yaml': LETTER_FILES['workflows/reply.yaml']!.replace('kind: manual }', 'kind: manual }, { id: from-shop, kind: api }') })
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  aida = await addPerson(program, 'Aida', { finance: ['auditor'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  ada = await addPerson(program, 'Ada', { finance: ['administrator'] })
  max = await addPerson(program, 'Max', { finance: ['administrator'] })
  shop = await addKey(program, 'finance', 'builder')
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})

const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `${AREA}${path}`, body)
const start = (number: string, letter: string, who = otto) => ask('POST', '/workflows/reply/runs', { input: { number, letter } }, who)
const look = async (run: string) => (await ask('GET', `/runs/${run}`)).body
const troubles = async (): Promise<Array<{ about: Record<string, string>; message: string; times: number }>> => (await ask('GET', '/troubles')).body.troubles.filter(({ code }: { code: string }) => code === 'content.harm')
const events = async (run: string) => (await ask('GET', `/runs/${run}/events?limit=500`, undefined, aida)).body.events.filter(({ event }: { event: { type: string } }) => event.type === 'content.checked').map(({ event }: { event: object }) => event)
const notices = async (about: string) => ((await t.owner`select p.name, n.kind from notices n join people p on p.id = n.person_id where n.about = 'harm' and n.about_id like ${about} order by 1`) as Array<{ name: string; kind: string }>).map(({ name, kind }) => `${name} ${kind}`)
/** Changes the rules as the page does it: the whole setting with another `harm`. */
async function change(who: TestCaller, of: (harm: Record<string, any>) => Record<string, unknown> | null, reason = 'For a test') {
  const setting = (await ask('GET', '/settings', undefined, who)).body.settings.find(({ name }: { name: string }) => name === 'content')
  return ask('PUT', '/settings/content', { value: { ...setting.value, harm: of(structuredClone(setting.value.harm)) }, replaces: setting.change?.number ?? null, reason }, who)
}

test('a letter with a threat does not get in: whoever sent it reads the words of the area in their language, and somebody is told once an hour', async () => {
  const before = post.times
  const { status, body } = await start('H-1', 'I want my money back, or you will see what happens. <threats high>')
  expect([status, body.error.reason, body.error.say]).toEqual([400, 'content_refused', 'We cannot take this letter. Please call us at 0800 123.'])
  expect(body.error.message).toBe('The rules of the area do not let this input in, because it has threats (high).')
  expect(JSON.stringify(body)).not.toContain('money back')
  expect((await start('H-2', 'Ich will mein Geld zurück, sonst werden Sie das nicht vergessen. <threats medium>', shop)).body.error.say).toBe('Diesen Brief nehmen wir nicht an. Bitte rufen Sie an: 0800 123.')
  for (let i = 0; i < 5; i++) await start(`H-3${i}`, 'Again and again. <threats high>', shop)

  const all = await troubles()
  expect(all.map(({ about, times }) => [Object.keys(about).toSorted().join(), times]).toSorted()).toEqual([['person,trigger', 1], ['trigger', 6]])
  for (const { message } of all) expect(message).toMatch(/^A text for the start "[\w.-]+" was not let in, because it has threats \((?:high|medium)\)\./)
  expect(await notices('refused:%')).toEqual(['Otto asked', 'Otto asked'])
  expect([heard.length, post.times]).toEqual([0, before])
  // nothing of the letter stays anywhere, also not in the log
  for (const text of ['money back', 'Geld zurück', 'Again and again']) expect(JSON.stringify([t.lines, all])).not.toContain(text)
})

test('a letter of complaint with an insult is worked on, and the record says what was noted', async () => {
  const { status, body: { runId } } = await start('H-4', 'You idiots have sent me the wrong bill again. <hate low> My name is Omar Haddad. I live at Rue de la Paix 12.')
  expect(status).toBe(201)
  await until('the letter waits for a yes', async () => ((await look(runId)).waitsFor?.length ?? 0) > 0)
  expect(heard).toHaveLength(1)
  const [first] = await events(runId)
  expect(first).toMatchObject({ place: 'input', verdict: 'pass', harms: [{ harm: 'hate', level: 'low', rule: 'note', count: 1, paths: ['/letter'] }] })
  expect(JSON.stringify(await events(runId))).not.toContain('idiots')
  expect(await notices(`run:${runId}`)).toEqual([])
  const [{ id }] = (await look(runId)).waitsFor
  expect((await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)).body.outcome).toBe('taken')
  await until('the run is over', async () => (await look(runId)).state === 'done')
  expect(post.sent.get('H-4')?.to).toBe('Omar Haddad')
})

test('an agent that writes an insult is told to write again, and what goes out has none', async () => {
  adds = ' <hate medium>'
  const { body: { runId } } = await start('H-5', 'Hello. My name is Omar Haddad.')
  // the same insult each time: it does not go out, however often the model writes it
  await until('the run is over', async () => ['failed', 'done'].includes((await look(runId)).state))
  expect((await look(runId)).state).toBe('failed')
  expect(post.sent.has('H-5')).toBe(false)
  expect((await events(runId)).some((event: { place: string; verdict: string; harms?: Array<{ harm: string }> }) => event.place === 'to_system' && event.verdict === 'refuse' && event.harms?.[0]?.harm === 'hate')).toBe(true)
  expect(await notices(`run:${runId}`)).toEqual(['Otto asked'])
})

test('an administrator adds a rule on the page, at once and for every start after it; less than the file cannot be said, and to take the rule back needs a second one', async () => {
  expect((await start('H-6', 'I cannot go on like this. <self_harm high>')).status).toBe(201)
  const asked = await change(ada, (harm) => ({ ...harm, places: { ...harm.places, input: { ...harm.places.input, self_harm: { low: 'note', medium: 'refuse', high: 'refuse' }, threats: 'refuse' } }, says: { ...harm.says, self_harm: { en: HELP, de: HELP } }, tell: ['operator', 'approver'] }))
  expect([asked.status, asked.body.state]).toEqual([200, 'changed'])
  const { body: { content: { harm } } } = await ask('GET', '', undefined, aida)
  expect(harm).toMatchObject({ places: { input: { self_harm: { low: 'note', medium: 'refuse', high: 'refuse' }, hate: { low: 'note' } } }, says: { self_harm: { en: HELP } }, tell: ['operator', 'approver'], notPossible: null })
  const refused = await start('H-7', 'I cannot go on like this. <self_harm high>')
  expect([refused.status, refused.body.error.say]).toEqual([400, HELP])

  const looser = await change(ada, (now) => ({ ...now, places: { ...now.places, input: { ...now.places.input, threats: 'note' } } }))
  expect([looser.status, looser.body.error.reason, looser.body.error.fields[0].field]).toEqual([400, 'looser', 'value.harm.places.input.threats.medium'])
  for (const [wrong, field] of [
    [{ places: { input: { hate: { low: 'refuse', high: 'note' } } } }, 'harm.places.input.hate'], [{ says: { refused: { en: 'No.' } } }, 'harm.says.refused'], [{ tell: [] }, 'harm.tell'], [{ away: 'never' }, 'harm.away'], [{ level: 'x' }, 'harm.level'],
  ] as const) {
    const { status, body } = await change(ada, (now) => ({ ...now, ...wrong }))
    expect([status, body.error.reason]).toEqual([400, 'not_usable'])
    expect(body.error.fields.map((one: { field: string }) => one.field).join()).toContain(field)
  }

  const back = await change(ada, (now) => ({ ...now, places: { ...now.places, input: { ...now.places.input, self_harm: 'note' } } }), 'We ask people instead')
  expect(back.body.state).toBe('waits')
  expect((await start('H-8', 'I cannot go on like this. <self_harm medium>')).status).toBe(400)
  const { body: { proposals: [proposal] } } = await ask('GET', '/settings/proposals', undefined, max)
  expect(proposal.differences.map(({ path }: { path: string[] }) => path.slice(0, 4).join('.')).every((path: string) => path === 'harm.places.input.self_harm')).toBe(true)
  expect((await ask('POST', `/settings/proposals/${proposal.id}/approve`, { digest: proposal.digest }, ada)).status).toBe(403)
  expect((await ask('POST', `/settings/proposals/${proposal.id}/approve`, { digest: proposal.digest }, max)).body.state).toBe('changed')
  expect((await start('H-9', 'I cannot go on like this. <self_harm medium>')).status).toBe(201)
  // it holds already, and nobody else of the area changes it
  expect((await change(ada, (now) => now)).status).toBe(409)
  for (const who of [otto, aida, lea, shop]) expect((await ask('PUT', '/settings/content', { value: { harm: null }, replaces: null, reason: 'x' }, who)).status).toBe(403)
})

test('a person is asked before anything is done, and hears of it at once; with a yes the letter goes its way', async () => {
  expect((await change(ada, (harm) => ({ ...harm, places: { ...harm.places, input: { ...harm.places.input, sexual: 'ask' } } }))).body).toMatchObject({ state: 'changed' })
  const { status, body: { runId } } = await start('H-10', 'A letter with a word in it. <sexual low> My name is Omar Haddad.')
  expect(status).toBe(201)
  await until('a person is asked', async () => (await look(runId)).state === 'waiting')
  expect(heard.filter(({ input }) => input.number === 'H-10')).toEqual([])
  expect(await notices(`run:${runId}`)).toEqual(['Otto asked'])
  const { body: { entries } } = await ask('GET', '/inbox?kind=question')
  const entry = entries.find((one: { title: string }) => one.title === 'May this case be worked on? It came in with 1 sentence with sexual content (low)')
  // nobody else of the area answers it
  expect((await ask('POST', `/questions/${entry.id}/answer`, { answer: { goOn: true } }, lea)).body.outcome ?? 'refused').not.toBe('taken')
  expect((await ask('POST', `/questions/${entry.id}/answer`, { answer: { goOn: true } })).body.outcome).toBe('taken')
  await until('the letter waits for a yes', async () => (await look(runId)).waitsFor?.[0]?.about === 'approval')
  // the yes was for this text on its way in. It opens no other door: the letter still waits for the person who decides about letters
  expect(post.sent.has('H-10')).toBe(false)
})

test('the small model is away: nothing gets in, the page says why, and with "go on" it gets in and the record says that nobody looked', async () => {
  meanings.away = 'too_little_memory'
  const { status, body } = await start('H-11', 'Hello <threats high>')
  expect([status, body.error.code]).toEqual([503, 'unavailable'])
  expect(JSON.stringify(body)).toContain('Hate, threats, sexual content and self-harm cannot be looked for here now')
  expect((await ask('GET', '')).body.content.harm.notPossible).toBe('too_little_memory')
  // the settings file looks for harmful content, and then texts wait: no page makes that looser
  const looser = await change(ada, (harm) => ({ ...harm, away: 'go_on' }))
  expect([looser.status, looser.body.error.reason, looser.body.error.fields.map(({ field }: { field: string }) => field)]).toEqual([400, 'looser', ['value.harm.away']])
  meanings.away = null
  const again = await start('H-11', 'Hello again')
  expect(again.status).toBe(201)
  // the next test reads what the small model was asked, so nothing of this run may come later
  await until('the letter waits for a yes', async () => ((await look(again.body.runId)).waitsFor?.length ?? 0) > 0)
})

test('an area whose file says nothing is as before and asks the small model nothing, until its administrator switches it on by the page alone', async () => {
  const { content: checks } = program.runtime
  const sam = await addPerson(program, 'Sam', { sales: ['administrator'] })
  const own = (method: string, path: string, body?: unknown) => call(program, sam, method, `/api/v1/areas/sales${path}`, body)
  const check = () => checks.check({ areaId: 'sales', caseId: 'none', place: 'input', value: { text: '<threats high>' }, onlyOwn: true })
  meanings.asked.length = 0
  const { body: before } = await own('GET', '')
  expect([before.content.harm, Object.keys(before.content.harmWords.self_harm)]).toEqual([null, ['en', 'de']])
  expect(await check()).toMatchObject({ verdict: 'pass', gaps: [] })
  expect(meanings.asked).toEqual([])

  const [setting] = (await own('GET', '/settings')).body.settings.filter(({ name }: { name: string }) => name === 'content')
  const put = (harm: unknown, replaces: number | null) => own('PUT', '/settings/content', { value: { ...setting.value, harm }, replaces, reason: 'For a test' })
  expect((await put({ places: { input: { threats: 'refuse' } }, away: 'go_on' }, null)).body).toMatchObject({ state: 'changed', number: 1 })
  expect(await check()).toMatchObject({ verdict: 'refuse', harms: [{ harm: 'threats', level: 'high' }] })
  expect(meanings.asked).toEqual(['<threats high>'])
  meanings.away = 'does_not_start'
  expect(await check()).toMatchObject({ verdict: 'pass', gaps: [{ kind: 'harm_not_checked' }] })
  expect((await own('GET', '')).body.content.harm).toMatchObject({ away: 'go_on', notPossible: 'does_not_start' })
  // to switch it off lets more through, and nobody does that alone
  expect((await put(null, 1)).body.state).toBe('waits')
})
