/**
 * 200 marked values in one company, and everybody who may not read them (END-3, #2213). Eight customers are talked about in 25 places each: what starts a
 * case, what people, systems, files and other companies say in it, a conversation, a chat program, what agents remember. Every part of the area is on. Then
 * the test looks for each value in the log, the traces, the record that is sent out and the emails, asks every route that reads as everybody without the
 * right to it, and deletes one customer. `every-place-world.ts` has the places.
 */
import { afterAll, beforeAll, expect, setDefaultTimeout, test } from 'bun:test'
import { readdir, readFile } from 'node:fs/promises'
import { join } from 'node:path'
import { startReceiver, type TestReceiver } from '@nexgile/agent-runtime/telemetry/testing'
import { addKey, addPerson, call, NOBODY, type TestCaller } from '../src/__tests__/callers.ts'
import { everyPlace, type Way, WAYS } from '../src/__tests__/every-place-world.ts'
import { everyRow } from '../src/__tests__/killed-letters.ts'
import { until } from '../src/__tests__/test-runs.ts'
import { ROUTES } from '../src/routes/index.ts'

setDefaultTimeout(180_000)

/** One for each customer. No name is a part of another one. */
const CUSTOMERS = ['Falkenhorst', 'Birkenstein', 'Rosenbruch', 'Lindwurmer', 'Tannhuber', 'Eschenfeld', 'Ulmengrund', 'Weidenbach'] as const
const mark = (way: Way, round: number): string => `q${way}q${round}q`
const MARKS = CUSTOMERS.flatMap((_, at) => WAYS.map((way) => mark(way, at + 1)))
const found = (text: string): string[] => MARKS.filter((one) => text.includes(one))

let [traces, record]: TestReceiver[] = []
let w: Awaited<ReturnType<typeof everyPlace>>
beforeAll(async () => {
  ;[traces, record] = [startReceiver(), startReceiver()]
  w = await everyPlace({
    word: (way, round) => `${CUSTOMERS[round - 1]} ${mark(way, round)}`,
    change: (text) => text.replace('areas:\n', `telemetry:\n  record: { url: '${record!.url}' }\n  openTelemetry: { url: '${traces!.url}' }\nareas:\n`),
  })
  for (const at of CUSTOMERS.keys()) {
    w.goOn(at + 1)
    await w.allTheWays()
  }
})
afterAll(async () => {
  await w?.drop()
  await Promise.all([traces?.stop(), record?.stop()])
})

/** Every row of the database that holds one of these marks, as "table: mark". */
async function inTables(marks: readonly string[]): Promise<string[]> {
  const seen = new Set<string>()
  for await (const { table, text } of everyRow(w.t.owner)) for (const one of marks) if (text.includes(one)) seen.add(`${table}: ${one}`)
  return [...seen].sort()
}

test('S5 200 marked values went through the area: none of them stands in the log, a trace, the record that is sent out, an email or an object', async () => {
  // each of them is there, so a search that finds none has looked for the right ones
  expect(new Set((await inTables(MARKS)).map((one) => one.split(': ')[1])).size).toBeGreaterThan(150)
  await until('everything has left', async () => (await w.t.owner`select 1 from unsent_events limit 1`).length === 0, 30_000)
  expect(record!.got.length).toBeGreaterThan(0)
  await until('the traces are there', () => traces!.got.length > 0, 30_000)
  const places: Record<string, string> = { log: JSON.stringify(w.t.lines), traces: traces!.got.map(({ body }) => body).join('\n'), record: record!.got.map(({ body }) => body).join('\n') }
  for (const folder of ['mail', 'objects']) {
    for (const file of await readdir(join(w.t.folder, folder), { recursive: true, withFileTypes: true }).catch(() => [])) {
      if (file.isFile()) places[`${folder} ${file.name}`] = (await readFile(join(file.parentPath, file.name))).toString('latin1')
    }
  }
  expect(Object.entries(places).flatMap(([place, text]) => found(text).map((one) => `${place}: ${one}`))).toEqual([])
})

/** The ids of what is there, by the names that the addresses of the routes have for them. */
async function known(): Promise<Record<string, string[]>> {
  const ids = async (query: string): Promise<string[]> => ((await w.t.owner.unsafe(query)) as Array<{ id: string | number }>).map(({ id }) => String(id))
  const of = (table: string, column = 'id', most = 12) => ids(`select distinct ${column}::text as id from ${table} where area_id = 'finance' order by 1 desc limit ${most}`)
  return {
    run: await of('runs', 'id', 400), conversation: await of('conversations'), file: [...(await of('files', 'id', 24)), ...(await of('run_files'))], memory: await of('agent_memories'), approval: await of('approvals'), question: await of('questions'),
    attempt: await of('action_attempts'), release: await of('releases'), digest: await of('releases', 'digest'), connection: ['desk', 'freight'], base: await of('knowledge_bases'), id: await of('alert_messages'), channel: ['telegram'],
    package: ['orders'], agent: ['talker', 'writer'], action: ['send-note'], kind: ['agent', 'action', 'read', 'connection', 'workflow', 'database', 'model'], name: ['desk', 'freight', 'orders', 'talker', 'ways'], place: ['orders', 'ways', 'finance'], step: ['ask', 'think', 'send'],
    entry: ['1', 'talker', 'writer'], number: ['1', '2'], part: ['chat', 'files'], start: ['by-hand', 'orders.ways.by-hand'], schedule: ['orders.ways.by-hand'], address: ['orders.ways.by-event'], arrival: await of('event_arrivals'), policy: ['default'], kept: await of('kept_values'),
    task: await of('a2a_tasks', 'run_id'), talk: await of('conversations'), test: await of('case_tests'), set: await of('case_sets'), round: await of('quality_rounds'), request: ['1'], tool: ['1'], sheet: ['1'], version: ['1'], page: ['1'], change: ['1'],
  }
}

/** What a route says, also of a stream that never ends: what it has said after a moment. */
async function said(who: TestCaller, path: string): Promise<{ status: number; text: string }> {
  const response = await fetch(`${w.program.url}${path}`, { headers: who.headers, redirect: 'manual' })
  if (!response.headers.get('content-type')?.startsWith('text/event-stream')) return { status: response.status, text: Buffer.from(await response.arrayBuffer()).toString('utf8') }
  const reader = response.body!.getReader()
  let text = ''
  for (const end = Date.now() + 400; Date.now() < end; ) {
    const piece = await Promise.race([reader.read(), Bun.sleep(end - Date.now())])
    if (!piece || piece.done) break
    text += new TextDecoder().decode(piece.value)
  }
  await reader.cancel().catch(() => {})
  return { status: response.status, text }
}

const READS = ROUTES.filter(({ method, path }) => method === 'GET' && path.includes(':area'))
/** What some routes have to be asked with. */
const WITH: Record<string, string[]> = {
  'quality.days': ['package=orders&agent=talker', 'package=orders&agent=writer'], 'runs.step_input': ['step=think', 'step=send'], 'runs.repeat_look': ['step=think'], 'runs.workbench_acts': ['step=think'], 'runs.workbench_folder': ['step=think'],
  'runs.workbench_file': ['step=think&path=letter.txt'], 'memory.find': CUSTOMERS.map((name) => `search=${name}`), 'memory_entries.find': CUSTOMERS.map((name) => `search=${name}`), 'memory.findings': ['what=same', 'what=no_source'],
  'ready_code.get': ['kind=workflow&package=orders&name=ways'], 'asked.card': ['kind=workflow&package=orders&name=ways'], 'person_requests.days': [`what=delete&came=2026-12-01`], 'conversations.sheet_file': ['as=docx'], 'conversations.read_sheet_file': ['as=docx'],
}
/** Each route with everything that is there. The first with the first, the second with the second: what belongs together is asked for by the routes that list it. */
const addressesOf = (ids: Record<string, string[]>) => READS.flatMap(({ id, path }) => {
  const names = [...path.matchAll(/:(\w+)/g)].map(([, name]) => name!).filter((name) => name !== 'area')
  const queries = WITH[id] ?? ['']
  const count = Math.max(queries.length, ...names.map((name) => ids[name]?.length ?? 0), names.length === 0 ? 1 : 0)
  return Array.from({ length: count }, (_, at) => ({
    id, path: `${path.replaceAll(/:(\w+)/g, (_all, name: string) => (name === 'area' ? 'finance' : encodeURIComponent(ids[name]?.[at % (ids[name]!.length || 1)] ?? 'none')))}${queries[at % queries.length] && `?${queries[at % queries.length]}`}`,
  }))
})
/** Asks for all of them as somebody. What was found, as "route: mark", and which routes gave an answer. */
async function readsAll(who: TestCaller, asks: Array<{ id: string; path: string }>): Promise<{ marks: string[]; routes: Set<string> }> {
  const marks = new Set<string>()
  const routes = new Set<string>()
  const next = asks[Symbol.iterator]()
  await Promise.all(Array.from({ length: 8 }, async () => {
    for (const { id, path } of { [Symbol.iterator]: () => next }) {
      const { status, text } = await said(who, path)
      if (status === 200) routes.add(id)
      for (const one of found(text)) marks.add(`${id}: ${one}`)
    }
  }))
  return { marks: [...marks].sort(), routes }
}

const person = (name: string, ...roles: string[]) => addPerson(w.program, name, { finance: roles })
let others: Record<string, TestCaller>
test('S4 every route that reads is asked for every run, conversation, file and memory by eleven who may not read them: none of the 200 values is in an answer', async () => {
  const asks = addressesOf(await known())
  // whoever may read the cases finds them this way, and Mia what they said to an agent
  const may = await Promise.all([await person('Olga', 'operator'), await person('Rita', 'auditor'), w.mia].map((who) => readsAll(who, asks)))
  const read = new Set(may.flatMap(({ marks }) => marks.map((one) => one.split(': ')[1]!)))
  others = {
    'an administrator': await person('Nina', 'administrator'), 'a builder': await person('Bert', 'builder'), 'an approver': await person('Paul', 'approver'), 'an employee': await person('Emma', 'employee'), 'all of these at once': await person('Alma', 'administrator', 'builder', 'approver', 'employee'),
    'whoever runs another area': await addPerson(w.program, 'Gus', { sales: ['administrator', 'operator', 'auditor'] }), 'a person without a role': await addPerson(w.program, 'Nora'), nobody: NOBODY,
    'the key of a builder': await addKey(w.program, 'finance', 'builder'), 'the key of a program that reads costs': await addKey(w.program, 'finance', 'costs'), 'the key of an operator of another area': await addKey(w.program, 'sales', 'operator'),
  }
  for (const [name, who] of Object.entries(others)) {
    const { marks } = await readsAll(who, asks)
    // the question of the workflow is for every employee: the one who has answered, and the ones who could have
    const isTheirs = (one: string) => name.startsWith('a') && ['an employee', 'all of these at once'].includes(name) && /^questions\.get: q(?:start|question|address)q/.test(one)
    expect([name, marks.filter((one) => !isTheirs(one))]).toEqual([name, []])
  }
})

test('S4 whoever may not read the texts learns nothing with a search: a customer who is there and one who never was give the same answer', async () => {
  const searches = READS.filter(({ path }) => !path.replace(':area', '').includes(':')).flatMap(({ id, path, query }) => {
    const names = Object.keys((query as { shape?: object } | undefined)?.shape ?? {}).filter((name) => ['search', 'find', 'name', 'person', 'case', 'text', 'tag'].includes(name))
    return names.map((name) => ({ id, path: `${path.replace(':area', 'finance')}?${name}=` }))
  })
  expect(searches.length).toBeGreaterThan(20)
  const plain = (text: string, word: string) => text.replaceAll(word, '…').replaceAll(encodeURIComponent(word), '…').replace(/"requestId":"[^"]*"/, '').replace(/"(?:at|now|to|from|until)":"[^"]*"/g, '')
  const tells: string[] = []
  for (const [name, who] of Object.entries(others)) {
    for (const { id, path } of searches) {
      // as long as each other, and one of them stands in 25 places
      const [there, never] = await Promise.all(['Tannhuber', 'Tennhaber'].map(async (word) => plain((await said(who, `${path}${word}`)).text, word)))
      if (there !== never) tells.push(`${name}: ${id}`)
    }
  }
  expect(tells).toEqual([])
})

test('S4 a customer who asks for it is deleted in every place at once: not one of the 25 marks is left in a table, and the others keep theirs', async () => {
  const max = await person('Max', 'operator')
  const before = new Set((await inTables(MARKS)).map((one) => one.split(': ')[1]!))
  const first = MARKS.filter((one) => one.endsWith('q1q'))
  const path = '/api/v1/areas/finance/person-requests'
  const must = async (method: string, to: string, body?: unknown): Promise<any> => {
    const answer = await call(w.program, max, method, `${path}${to}`, body)
    if (answer.status >= 300) throw new Error(`${method} ${to}: ${answer.status} ${JSON.stringify(answer.body)}`)
    return answer.body
  }
  // what is open is deleted when it is over, and the case that an event began waits for an answer still
  const [{ id: open }] = (await w.t.owner`select id::text from runs where area_id = 'finance' and ended_at is null order by id limit 1`) as unknown as [{ id: string }]
  await w.ask(w.mia, 'POST', `/questions/${await w.waitsFor(open, 'question')}/answer`, { answer: { words: 'Nothing more.' } })
  await w.waitsFor(open, 'event')
  await w.ask(w.shop, 'POST', '/events', { event: 'bank-told', key: 'N-1-event', value: { words: 'Nothing more.' } })
  await w.ask(w.lea, 'POST', `/approvals/${await w.waitsFor(open, 'approval')}/decide`, { answer: 'no', reason: 'It is over.' })
  await w.isOver(open)

  const today = new Date().toLocaleDateString('en-CA', { timeZone: 'Europe/Berlin' })
  const { number } = await must('POST', '', { key: crypto.randomUUID(), what: 'delete', laws: ['gdpr'], came: today, by: 'email', name: 'A customer', contact: 'post@customer.test', texts: [CUSTOMERS[0]] })
  await must('POST', `/${number}/proof`, { version: 1, how: 'paper' })
  let now: any
  const isStill = async () => ((now = await must('GET', `/${number}`)).work === null && now.places.looked.every(({ state }: { state: string }) => state === 'looked'))
  await until('it was looked for', isStill, 60_000)
  for (const { place, found: it } of now.places.looked) {
    if (it.found > 0) await must('POST', `/${number}/decisions`, { version: (await must('GET', `/${number}`)).version, place, ids: null, as: 'delete' })
  }
  await until('it is deleted', async () => (await isStill()) && now.places.looked.every(({ found: it }: { found: { found: number; delete: number } }) => it.found + it.delete === 0), 60_000)
  expect(now.places.looked.map(({ place, found: it }: { place: string; found: { gone: number } }) => [place, it.gone])).toEqual([['cases', 5], ['memory', 1], ['kept', 0], ['bases', 0], ['channels', 0], ['messages', 1], ['starts', 0]])
  expect(await inTables(first)).toEqual([])
  const after = new Set((await inTables(MARKS)).map((one) => one.split(': ')[1]!))
  // a talk is deleted as a whole, and the one in the chat program was one talk about all eight
  expect([...before].filter((one) => !first.includes(one) && !after.has(one) && !one.startsWith('qtelegramq'))).toEqual([])
})
