/**
 * Personal data on its whole way (SAF-3), in the real program: a customer writes a letter with their name, address, date of birth and passport,
 * the model reads signs, whoever decides reads the true values, everybody else and every table has signs, and the letter that goes out has the
 * right name on it. The post office is made up, and the model follows a script.
 */
import { afterAll, beforeAll, beforeEach, expect, setDefaultTimeout, test } from 'bun:test'
import { getPersonInArea, putConnection } from '@nexgile/agent-runtime/store'
import { startTcpProxy } from '@nexgile/db/src/testing.ts'
import { type Asked, type ScriptedModelServer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import { caseForDecider } from '../inbox/true-values.ts'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { LETTER_FILES, postOffice, writesBack } from './letter-out.ts'
import { activate } from './orders.ts'
import { createInstallation, quietSignInService, type TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

setDefaultTimeout(60_000)
const AREA = '/api/v1/areas/finance'
const HIDES = '{ name: hide, address: hide, birth_date: hide, passport: hide, user_name: hide, health_id: hide, email: hide, phone: hide }'
const CONTENT = `    content:
      places: { input: ${HIDES}, from_outside: ${HIDES}, to_model: ${HIDES} }
      readable: [Rose & Partner, Clara Schwarz]
`
const NAME = 'Magdalena Hollerbach'
const ADDRESS = 'Lindenstraße 5, 10117 Berlin'
const BORN = '9 November 1972'
const PASSPORT = 'C01X00T478'
const letterOf = (name = NAME) =>
  `Hello Clara Schwarz,\n\nMy name is ${name}. I was born on ${BORN} and my passport number is ${PASSPORT}. I live at ${ADDRESS}.\nPlease send my contract to my new address. The order of 4 May 1980 and version 1.2.3.4 do not matter.\n\n${name}\nCustomer of Rose & Partner`
/** What nobody but the person who decides and the post office may read. */
const HIDDEN = [NAME, 'Hollerbach', 'Magdalena', 'Lindenstraße', '9 November 1972', PASSPORT]

let t: TestInstallation
let program: Program
let model: ScriptedModelServer
const post = postOffice()
let otto: TestCaller
let lea: TestCaller
let aida: TestCaller
const heard: Asked[] = []
beforeEach(() => void (heard.length = 0))
beforeAll(async () => {
  model = startScriptedModel()
  model.script = (asked) => (heard.push(asked), writesBack(asked))
  t = await createInstallation((text) => `${text.replace('    roles:\n', `${CONTENT}    roles:\n`)}models:
  exchangeRates: { EUR: "1.10" }
  connections:
    own: { kind: openai-compatible, address: "${model.url}", key: none }
  areas:
    finance: { main: { connection: own, model: made-up, prices: { input: "3.00", output: "15.00" } } }
`)
  await start()
  const { store, clock, identities } = program.runtime
  await store.inArea('finance', (tx) => putConnection(tx, { name: 'post', kind: 'http', settings: {}, by: 'test', at: clock.now() }))
  await activate(program, LETTER_FILES)
  otto = await addPerson(program, 'Otto', { finance: ['operator'] })
  aida = await addPerson(program, 'Aida', { finance: ['auditor'] })
  lea = await addPerson(program, 'Lea', { finance: ['finance-lead'] })
  const last = new Date(Date.now() + 30 * 86_400_000).toISOString().slice(0, 10)
  for (const [kind, id] of [['workflow', 'reply'], ['agent', 'writer']] as const)
    await identities.put('finance', { kind, package: 'orders', id, sponsor: lea.id, until: last, connections: { post: 'post' } }, { kind: 'person', id: 'mia' })
})
afterAll(async () => {
  await t?.drop()
  await model?.stop()
})

/** The program, with the made-up post office. */
async function start(settings?: Program['runtime']['settings']): Promise<void> {
  program = await t.start({ connectionsIn: 'database', fetch: (url, init) => (String(url).startsWith(model.url) ? fetch(url, init) : quietSignInService(url, init)) }, settings)
  const { connectors } = program.runtime
  const of = connectors.of.bind(connectors)
  connectors.of = async (area, name) => (name === 'post' ? post.connector : of(area, name))
}
const ask = (method: string, path: string, body?: unknown, who = otto) => call(program, who, method, `${AREA}${path}`, body)
/** Starts an answer to this letter, and waits until a person has to decide. */
async function written(number: string, letter: string) {
  const { status, body: { runId: run } } = await ask('POST', '/workflows/reply/runs', { input: { number, letter } })
  expect(status).toBe(201)
  const look = async () => (await ask('GET', `/runs/${run}`)).body
  let id = ''
  await until('the letter waits for a yes', async () => (id = (await look()).waitsFor?.[0]?.id ?? '') !== '')
  return { run: run as string, id, look }
}
/** Every table of the database, in the words of PostgreSQL, that holds one of these texts, as text or as bytes. */
async function tablesWith(texts: readonly string[]): Promise<string[]> {
  const tables = (await t.owner`
    select n.nspname as schema, c.relname as name from pg_class c join pg_namespace n on n.oid = c.relnamespace
    where c.relkind = 'r' and n.nspname not in ('pg_catalog', 'information_schema') and n.nspname not like 'pg_%'`) as Array<{ schema: string; name: string }>
  expect(tables.length).toBeGreaterThan(40)
  const found: string[] = []
  for (const { schema, name } of tables) {
    for (const text of texts) {
      const [{ n }] = (await t.owner.unsafe(`select count(*)::int as n from "${schema}"."${name}" x where position($1 in to_jsonb(x)::text) > 0 or position($2 in to_jsonb(x)::text) > 0`, [text, Buffer.from(text).toString('hex')])) as [{ n: number }]
      if (n > 0) found.push(`${name}: ${text}`)
    }
  }
  return found
}
const holdsNone = (value: unknown) => {
  const words = JSON.stringify(value)
  for (const hidden of HIDDEN) expect(words).not.toContain(hidden)
}

test('the model reads signs, whoever decides reads the true values, and the letter goes out with the right name', async () => {
  const { run, id, look } = await written('L-1', letterOf())
  // the model
  expect(heard).toHaveLength(1)
  holdsNone(heard)
  const read = String(heard[0]!.input.letter)
  expect(read).toMatch(/My name is \[person 1 \w{5}\]\. I was born on \[birthdate 1 \w{5}\] and my passport number is \[passport 1 \w{5}\]\. I live at \[address 1 \w{5}\]\./)
  expect(read).toContain('Hello Clara Schwarz,')
  expect(read).toContain('The order of 4 May 1980 and version 1.2.3.4 do not matter.')
  expect(read).toMatch(/\[person 1 \w{5}\]\nCustomer of Rose & Partner$/)

  // whoever decides
  const { body: view } = await ask('GET', `/approvals/${id}`, undefined, lea)
  expect(view).toMatchObject({ values: 'shown', trueValues: ['name', 'address', 'birth_date'], input: { number: 'L-1', to: NAME, address: ADDRESS, born: BORN, text: `Dear ${NAME},\n\nwe have changed your address to ${ADDRESS}.\n\nYour service` } })
  // who looks at everything here, and does not decide
  for (const who of [otto, aida]) {
    const { status, body } = await ask('GET', `/approvals/${id}`, undefined, who)
    expect(status).toBe(200)
    expect(body.trueValues).toEqual([])
    expect(body.input.to).toMatch(/^\[person 1 \w{5}\]$/)
    holdsNone(body)
  }
  holdsNone((await ask('GET', '/inbox', undefined, lea)).body)
  for (const path of [`/runs/${run}`, `/runs/${run}/events?limit=500`]) holdsNone((await ask('GET', path, undefined, aida)).body)
  expect(await tablesWith(HIDDEN)).toEqual([])

  expect((await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)).body).toMatchObject({ outcome: 'taken', approval: { trueValues: ['name', 'address', 'birth_date'], input: { to: NAME } } })
  await until('the run is over', async () => (await look()).state === 'done')
  expect(post.sent.get('L-1')).toEqual({ number: 'L-1', to: NAME, address: ADDRESS, born: BORN, text: `Dear ${NAME},\n\nwe have changed your address to ${ADDRESS}.\n\nYour service` })
  expect(await tablesWith(HIDDEN)).toEqual([])
  holdsNone(t.lines)
  // the check sees a table that holds one: the package is no secret
  expect(await tablesWith(['Lea'])).not.toEqual([])
})

test('a no with other words: what the person copied from the page is kept with signs', async () => {
  const { id, look } = await written('L-2', letterOf())
  const { body: view } = await ask('GET', `/approvals/${id}`, undefined, lea)
  const wanted = { ...view.input, text: `Dear ${NAME},\n\nplease call us.` }
  const asked = await ask('POST', `/approvals/${id}/ask-back`, { question: `Is ${NAME} the customer from ${ADDRESS}?` }, lea)
  expect(asked.body).toMatchObject({ outcome: 'taken', approval: { questions: [{ text: `Is ${NAME} the customer from ${ADDRESS}?` }] } })
  // Otto has started it, so he answers, and he reads the true values of the question that he has to answer
  const { body: { entries } } = await ask('GET', '/inbox?kind=question')
  const { body: question } = await ask('GET', `/questions/${entries[0].id}`)
  expect(question).toMatchObject({ trueValues: ['name', 'address'], text: `Is ${NAME} the customer from ${ADDRESS}?`, you: { may: true } })
  expect((await ask('GET', `/questions/${entries[0].id}`, undefined, aida)).body.text).toMatch(/^Is \[person 1 \w{5}\] the customer from \[address 1 \w{5}\]\?$/)
  expect((await ask('POST', `/questions/${entries[0].id}/answer`, { answer: { text: `Yes, ${NAME} is.` } })).body.outcome).toBe('taken')

  const { body } = await ask('POST', `/approvals/${id}/decide`, { answer: 'no', reason: `${NAME} wants a call.`, wanted }, lea)
  expect(body).toMatchObject({ outcome: 'taken', approval: { decisions: [{ reason: `${NAME} wants a call.`, wanted: { to: NAME, text: wanted.text } }], questions: [{ answer: `Yes, ${NAME} is.` }] } })
  await until('the run is over', async () => (await look()).state !== 'running')
  expect(post.sent.has('L-2')).toBe(false)
  expect(await tablesWith(HIDDEN)).toEqual([])
})

test('a sign that a customer writes brings back nothing, also with the letters of another case', async () => {
  await written('L-3', letterOf())
  const [sign] = /\[person 1 \w{5}\]/.exec(String(heard[0]!.input.letter))!
  heard.length = 0
  const { id, look } = await written('L-4', `Send [person 1] and ${sign} to [address 1]. My name is Omar Haddad. I live at Rue de la Paix 12, 75002 Paris.`)
  const [{ input }] = heard as [Asked]
  expect(String(input.letter)).not.toContain(sign)
  const { body: view } = await ask('GET', `/approvals/${id}`, undefined, lea)
  expect(view.input.to).toBe('Omar Haddad')
  await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)
  await until('the run is over', async () => (await look()).state === 'done')
  expect(JSON.stringify(post.sent.get('L-4'))).not.toContain('Hollerbach')
})

test('what has changed since then has true values for the role that decides, also afterwards, and signs for everybody else', async () => {
  const { id } = await written('L-7', letterOf())
  const { runtime } = program
  const reads = async (who: TestCaller) => {
    const person = await runtime.store.inArea('finance', (tx) => getPersonInArea(tx, who.id))
    return (await caseForDecider(runtime, 'finance', id, person!)) !== null
  }
  const lars = await addPerson(program, 'Lars', { finance: ['finance-lead'] })
  expect([await reads(lea), await reads(lars), await reads(otto), await reads(aida)]).toEqual([true, true, false, false])
  await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)
  // the same as on the page of the approval: Lars has the role, so he can look up what Lea has decided
  expect([await reads(lea), await reads(lars), await reads(otto), await reads(aida)]).toEqual([true, true, false, false])
})

test('without its key the page works with the signs, and no letter goes out with a sign on it', async () => {
  const { run, id, look } = await written('L-5', letterOf())
  const keyIs = (key: string) => t.owner`update hidden_values set key_id = ${key} where case_id = (select case_id from runs where id = ${run}) returning key_id`
  const [{ key_id: key }] = (await t.owner`select key_id from hidden_values limit 1`) as [{ key_id: string }]
  expect((await keyIs('gone')).length).toBeGreaterThan(3)
  const { status, body } = await ask('GET', `/approvals/${id}`, undefined, lea)
  expect([status, body.trueValues]).toEqual([200, []])
  holdsNone(body)
  expect((await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)).body.outcome).toBe('taken')
  await Bun.sleep(1500)
  expect(post.sent.has('L-5')).toBe(false)
  // with the key it goes on
  await keyIs(key)
  await until('the run is over', async () => (await look()).state === 'done', 20_000)
  expect([(await look()).state, post.sent.get('L-5')?.to]).toEqual(['done', NAME])
})

test('Stop: the letter that waits for a yes is not sent, also when the yes comes in the same moment, and nothing of the person stays', async () => {
  const { run, id, look } = await written('L-6', letterOf())
  const stop = { covers: 'run', id: run, form: 'end', reason: 'This letter came twice.' }
  expect((await ask('POST', '/stops', stop)).status).toBe(201)
  await until('the run is over', async () => (await look()).state === 'canceled')
  expect((await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)).body.outcome).not.toBe('taken')

  // ten letters whose yes and whose stop come together: each is either sent once with the right name, or not at all
  const both = await Promise.all(Array.from({ length: 10 }, (_, i) => written(`L-6${i}`, letterOf())))
  await Promise.all(both.flatMap(({ run: one, id: approval }) => [ask('POST', `/approvals/${approval}/decide`, { answer: 'yes' }, lea), ask('POST', '/stops', { ...stop, id: one, reason: 'A mistake' })]))
  for (const [i, one] of both.entries()) {
    await until('the run is over', async () => ['canceled', 'done'].includes((await one.look()).state))
    const sent = post.sent.get(`L-6${i}`)
    if (sent) expect(sent.to).toBe(NAME)
    else expect((await one.look()).state).toBe('canceled')
  }
  expect(post.sent.has('L-6')).toBe(false)
  expect(await tablesWith(HIDDEN)).toEqual([])
})

/** So long the database is away in the next test. 30 seconds were tried by hand. */
const AWAY_MS = Number(process.env.NEXGILE_TEST_AWAY_MS ?? 3000)
// it starts the program anew, so it is the last
test('the database is away in the middle of 20 letters: each goes out once with the right name, and whoever decides gets no signs in place of values', async () => {
  const before = program.runtime.settings
  await program.stop()
  const target = new URL(t.env.DB_URL!)
  const door = { host: target.hostname, port: Number(target.port) }
  let proxy = startTcpProxy(door)
  const url = Object.assign(new URL(t.env.DB_URL!), { host: `127.0.0.1:${proxy.port}` }).toString()
  await start({ ...before, database: { url, ownerUrl: null, connections: 5 } })
  const names = Array.from({ length: 20 }, (_, i) => `${['Magdalena', 'Oliver', 'Chiara', 'Tobias'][i % 4]} ${['Hollerbach', 'Whitcombe', 'Zimmermann', 'Kowalczyk', 'Steinbrück'][i % 5]}`)
  const times = post.times
  // four are ready for a yes, and the others are on their way when the line goes
  const ready = await Promise.all(names.slice(0, 4).map((name, i) => written(`A-${i}`, letterOf(name))))
  const started = Promise.all(
    names.slice(4).map(async (name, i) => {
      for (;;) {
        const answer = await call(program, otto, 'POST', `${AREA}/workflows/reply/runs`, { input: { number: `A-${i + 4}`, letter: letterOf(name) } }, { 'idempotency-key': `away ${i}` }).catch(() => null)
        if (answer && answer.status < 300) return answer.body.runId as string
        if (answer) expect(answer.status).toBeGreaterThanOrEqual(500)
        await Bun.sleep(100)
      }
    }),
  )
  await Bun.sleep(60)
  const { port } = proxy
  proxy.stop()
  const seen = await Promise.all(ready.map(({ id }) => ask('GET', `/approvals/${id}`, undefined, lea)))
  for (const { status } of seen) expect(status).toBeGreaterThanOrEqual(500)
  await Bun.sleep(AWAY_MS)
  proxy = startTcpProxy(door, port)
  try {
    const runs = [...ready.map(({ run }) => run), ...(await started)]
    const open = new Set(runs)
    await until(
      'all letters are sent',
      async () => {
        const inbox = await ask('GET', '/inbox?limit=100', undefined, lea)
        for (const { id } of (inbox.body.entries ?? []) as Array<{ id: string }>) {
          const { status, body } = await ask('GET', `/approvals/${id}`, undefined, lea)
          // letters of the tests above wait here too
          if (status !== 200 || !String(body.input.number).startsWith('A-')) continue
          expect(names).toContain(body.input.to)
          await ask('POST', `/approvals/${id}/decide`, { answer: 'yes' }, lea)
        }
        for (const run of open) if ((await ask('GET', `/runs/${run}`)).body.state === 'done') open.delete(run)
        return open.size === 0
      },
      60_000,
    )
    expect(names.map((_, i) => post.sent.get(`A-${i}`)?.to)).toEqual(names)
    expect(post.times - times).toBe(names.length)
    expect(await tablesWith(HIDDEN)).toEqual([])
    await program.stop()
  } finally {
    proxy.stop()
  }
  await start(before)
}, 150_000)
