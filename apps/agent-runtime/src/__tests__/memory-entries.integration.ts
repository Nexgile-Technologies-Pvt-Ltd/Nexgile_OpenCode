/**
 * What programs do with the memory of agents, through HTTP (REM-4, #2168): a made-up CRM fills it, corrects it and cleans up, an agent reads it in its next
 * case, and an access key can do what its right says and nothing else. The rules themselves: packages/agent-runtime/src/agent-memory/__tests__/programs.integration.ts.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { type KeyMemory, listAreaEvents } from '@nexgile/agent-runtime/store'
import { type ScriptAnswer, startScriptedModel } from '../package-tests/__tests__/scripted-model.ts'
import type { Program } from '../program.ts'
import { addKey, addPerson, call, type TestCaller } from './callers.ts'
import { memoryLetters } from './proposing-letters.ts'
import { lettersIn } from './quality-world.ts'
import { createInstallation, type TestInstallation, withFeatures } from './test-program.ts'

const AREA = '/api/v1/areas/finance'
const ENTRIES = `${AREA}/memory-entries`
const DAY = 86_400_000
const CUSTOMERS = { read: ['customer'], write: ['customer'] }
/** What the agent was told, by the letter. */
const told = new Map<string, string>()
const model = startScriptedModel()
let t: TestInstallation
let program: Program
let crm: TestCaller
let olga: TestCaller
let adam: TestCaller
beforeAll(async () => {
  model.script = ({ system, input, answers: [memory] }): ScriptAnswer => {
    if (system.startsWith('An agent has just worked on a case.')) return { says: { facts: [] } }
    if (memory === undefined) return { tool: 'recall', input: { words: 'How long may this customer take to pay?' } }
    told.set(String(input.letter), memory)
    return { says: { answer: 'Thank you.' } }
  }
  t = await createInstallation((text) => `${withFeatures('memory')(text)
    // of the first area alone
    .replace(/^( {4})timeZone: Europe/m, '$1memory: { people: { employee_email: email }, owners: { vendor: vendorNumber }, kinds: [Delivery terms] }\n$1timeZone: Europe')
    .replace(/^( {4})timeZone: America/m, '$1memory: { programs: { ask: true, days: 30 } }\n$1timeZone: America')}models:\n  exchangeRates: { EUR: "1.10" }\n  connections:\n    own: { kind: openai-compatible, address: "${model.url}", key: none }\n  areas:\n    finance: { main: { connection: own, model: made-up, prices: { input: "1.00", output: "2.00" } } }\n`)
  program = await t.start()
  crm = await addKey(program, 'finance', 'memory', { memory: CUSTOMERS, name: 'crm' })
  olga = await addPerson(program, 'Olga', { finance: ['operator'], sales: ['operator'] })
  adam = await addPerson(program, 'Adam', { finance: ['administrator'], sales: ['administrator'] })
}, 60_000)
afterAll(async () => {
  await t?.drop()
  await model.stop()
})

const keyWith = (memory: KeyMemory, area = 'finance') => addKey(program, area, 'memory', { memory })
const entry = (more: object = {}) => ({ owner: { customer: 'cus-1' }, kind: 'agreement', text: '30 days to pay', key: `crm-${crypto.randomUUID()}`, source: 'CRM', ...more })
const put = async (entries: unknown[], caller = crm, path = ENTRIES) => {
  const { status, body } = await call(program, caller, 'POST', path, { entries })
  if (status !== 200) throw new Error(`${status} ${JSON.stringify(body)}`)
  return body.entries as Array<{ is: string; key: string | null; entry: { id: string; version: number } | null; hidden: string[]; why: string | null; message: string | null }>
}
/** What an agent has kept by itself in a case. */
async function agentRemembers(customer: string, text: string): Promise<void> {
  const { store, clock, content, settings } = program.runtime
  await fillMemory({ store, clock, content, keys: settings.encryptionKeys }, 'finance', [{ package: 'letters', agent: 'writer', about: { field: 'customer_id', value: customer }, text, keepMs: DAY }])
}
const get = (path: string, caller = crm) => call(program, caller, 'GET', path)
const refusal = ({ status, body }: { status: number; body: any }) => [status, body?.error?.reason ?? body?.error?.fields?.map(({ field }: { field: string }) => field) ?? null]

describe('a CRM fills the memory of the agents', () => {
  /** 1,000 entries of 500 customers, as a nightly job sends them. */
  const thousand = Array.from({ length: 1000 }, (_, at) => entry({ owner: { customer: `cus-${1000 + (at % 500)}` }, kind: at < 500 ? 'agreement' : 'contact', text: at < 500 ? `${at + 10} days to pay` : `Ask for desk ${at}`, key: `crm-${at}`, at: '2026-01-04T08:00:00Z' }))
  const parts = Array.from({ length: 10 }, (_, at) => thousand.slice(at * 100, at * 100 + 100))

  test('1,000 entries for 500 customers go in, 100 in under two seconds, and an agent uses the right one in its next case', async () => {
    const took: number[] = []
    for (const part of parts) {
      const began = performance.now()
      expect((await put(part)).filter(({ is }) => is !== 'kept')).toEqual([])
      took.push(performance.now() - began)
    }
    console.log(`100 entries in ${took.map((ms) => Math.round(ms)).join(', ')} ms`)
    expect(Math.max(...took)).toBeLessThan(2_000)
    await lettersIn(program, memoryLetters((writer) => writer.replace(/^ {2}propose:.*\n/m, '')))
    const started = await call(program, olga, 'POST', `${AREA}/workflows/letter/runs`, { input: { number: 'cus-1007', letter: 'When do I have to pay?' } })
    expect(started.status).toBe(201)
    for (const until = Date.now() + 20_000; !told.has('When do I have to pay?') && Date.now() < until; await Bun.sleep(50));
    const heard = told.get('When do I have to pay?')!
    expect(heard).toContain('17 days to pay')
    expect(heard).toContain('Ask for desk 507')
    expect(heard.match(/days to pay/g)).toHaveLength(1)
    // the record names the entries, whose memory they are of, and where a program has them from
    const used = (await call(program, olga, 'GET', `${AREA}/runs/${started.body.runId}/events`)).body.events.map(({ event }: { event: { type: string } }) => event).find(({ type }: { type: string }) => type === 'memory.used')
    expect(used).toMatchObject({ does: 'recall', memory: null, entries: ['customer-2.1', 'customer-1.1'], programs: { customer: expect.any(String) } })
  }, 60_000)

  test('the same 1,000 again change nothing, one that is new changes one entry, and its history shows who did it', async () => {
    const rows = async () => (await t.owner`select (select count(*)::int from agent_memory_entries) as entries, (select count(*)::int from agent_memories) as memories, (select count(*)::int from agent_memory_sent) as sent`)[0]
    const before = await rows()
    for (const part of parts) expect((await put(part)).filter(({ is }) => is !== 'known')).toEqual([])
    // and twice at the same moment
    for (const half of await Promise.all([...parts.slice(0, 3), ...parts.slice(0, 3)].map((part) => put(part)))) expect(half.filter(({ is }) => is !== 'known')).toEqual([])
    expect(await rows()).toEqual(before)

    const night = parts[0]!.map((one, at) => (at === 41 ? { ...one, text: '14 days to pay' } : one))
    const answers = await put(night)
    expect(answers.map(({ is }) => is).filter((is) => is !== 'known')).toEqual(['changed'])
    const { id, version } = answers[41]!.entry!
    expect(version).toBe(2)
    const { body } = await get(`${ENTRIES}/${id}`)
    expect(body).toMatchObject({ id, version: 2, owner: { customer: 'cus-1041' }, kind: 'agreement', text: '14 days to pay', source: 'CRM', key: 'crm-41', by: 'program', agent: null, at: '2026-01-04T08:00:00.000Z' })
    expect(body.versions).toMatchObject([{ version: 2, text: '14 days to pay', by: 'program', program: 'crm' }, { version: 1, text: '51 days to pay', by: 'program', program: 'crm' }])
    // what a person of the area reads about it says the same
    const memory = id.split('~')[0]!
    const seen = (await call(program, olga, 'GET', `${AREA}/memory/${memory}`)).body
    expect(seen).toMatchObject({ package: '', agent: '', about: { field: 'customer', is: 'plain', value: 'cus-1041' } })
    expect(seen.entries.find(({ number }: { number: number }) => `${memory}~${number}` === id).versions[0]).toMatchObject({ text: '14 days to pay', kind: 'agreement', by: null, run: null, program: { name: 'crm', source: 'CRM', at: '2026-01-04T08:00:00.000Z' } })
  }, 60_000)

  test('the pages of a list have each entry once, and what is asked for alone', async () => {
    const seen: string[] = []
    let after: string | null = ''
    while (after !== null) {
      const { body } = await get(`${ENTRIES}?limit=100&kind=contact${after && `&after=${encodeURIComponent(after)}`}`)
      seen.push(...body.entries.map(({ id }: { id: string }) => id))
      after = body.next
    }
    expect([seen.length, new Set(seen).size]).toEqual([500, 500])
    // a page that is just full is the last one
    expect((await get(`${ENTRIES}?ownerKind=customer&owner=cus-1003&limit=2`)).body.next).toBeNull()
    const keys = async (query: string) => (await get(`${ENTRIES}?${query}`)).body.entries.map(({ key }: { key: string }) => key).sort()
    expect(await keys('ownerKind=customer&owner=cus-1003')).toEqual(['crm-3', 'crm-503'])
    expect(await keys('ownerKind=customer&owner=cus-1003&kind=contact')).toEqual(['crm-503'])
    expect(await keys('key=crm-77')).toEqual(['crm-77'])
    expect(await keys('source=crm')).toEqual([])
    expect(await keys('from=agents&ownerKind=customer&owner=cus-1003')).toEqual([])
    const found = (await get(`${AREA}/memory-entries-found?search=${encodeURIComponent('desk 903')}&ownerKind=customer&owner=cus-1403`)).body
    expect(found.entries[0]).toMatchObject({ text: 'Ask for desk 903', found: 'words', likeness: null, owner: { customer: 'cus-1403' }, source: 'CRM', key: 'crm-903' })
  }, 30_000)
})

describe('one that is wrong', () => {
  test('entry 57 of 100 is wrong: the others are kept, and it is named', async () => {
    const entries: unknown[] = Array.from({ length: 100 }, (_, at) => entry({ key: `many-${at}`, owner: { customer: `cus-many-${at}` } }))
    entries[56] = entry({ key: 'many-56', owner: { customer: 'cus-many-56' }, kind: 'greement' })
    const answers = await put(entries)
    expect(answers.filter(({ is }) => is === 'kept')).toHaveLength(99)
    expect(answers[56]).toEqual({ is: 'refused', key: 'many-56', entry: null, hidden: [], why: 'kind', message: 'This area has no entries of the kind "greement". It has person, preference, decision, date, product, process, agreement, contact, problem, Delivery terms.' })
    // sent once more in the right way, it is there, and nothing else has changed
    entries[56] = entry({ key: 'many-56', owner: { customer: 'cus-many-56' } })
    expect((await put(entries)).map(({ is }) => is).filter((is) => is !== 'known')).toEqual(['kept'])
  })

  test('each mistake of an entry is said in words, and none of them holds up the right one beside it', async () => {
    const hundred = 'x'.repeat(100)
    const OWNER = 'names whom the entry is about, with one name and its value: { "customer": "cus-1001" }, { "person": "kim@example.com" }, { "case": "R-1" } or { "area": true }'
    const all = await keyWith({ read: [], write: ['customer', 'person', 'case', 'area', 'vendor'] })
    for (const [wrong, why, message] of [
      [entry({ owner: { customer: 'a', person: 'kim@example.com' } }), 'invalid', `"owner" ${OWNER}.`],
      [entry({ owner: {} }), 'invalid', `"owner" ${OWNER}.`],
      [entry({ owner: 'cus-1' }), 'invalid', `"owner" ${OWNER}.`],
      [entry({ owner: { customer: ' ' } }), 'invalid', `"owner" ${OWNER}.`],
      [entry({ owner: { area: 'finance' } }), 'invalid', `"owner" ${OWNER}.`],
      [entry({ owner: { person: 'Kim Example' } }), 'invalid', '"owner" names a person by an email address.'],
      [entry({ owner: { customer: 'x'.repeat(301) } }), 'invalid', '"owner" has a value of more than 300 characters.'],
      [entry({ owner: { client: 'cus-1' } }), 'owner', 'This area does not know whom "client" means. It knows customer, vendor, person, case, area.'],
      [entry({ text: '' }), 'invalid', '"text" is empty.'],
      [entry({ text: 'a\0b' }), 'invalid', '"text" has signs in it that nobody can see.'],
      [entry({ text: 'x'.repeat(8_000) }), 'too_long', 'The text is longer than 2000 characters. Send what is worth knowing in the next case, one thing for each entry.'],
      [entry({ key: hundred.repeat(3) }), 'invalid', '"key" is longer than 200 characters.'],
      [entry({ source: hundred }), 'invalid', '"source" is longer than 60 characters.'],
      [entry({ source: 'C\nRM' }), 'invalid', '"source" has signs in it that nobody can see.'],
      [entry({ at: '4 January' }), 'invalid', '"at" is not a time such as 2027-01-31T08:00:00Z.'],
      [entry({ at: new Date(Date.now() + DAY).toISOString() }), 'future', 'It is so only from a later time on. Send it then.'],
      [entry({ until: '2020-01-01T00:00:00Z' }), 'over', 'The time until which it holds is over.'],
      [entry({ text: undefined }), 'invalid', null], [null, 'invalid', null], ['x', 'invalid', null], [entry({ extra: 1 }), 'invalid', null],
    ] as const) {
      const [refused, kept] = await put([wrong, entry({ owner: { customer: `cus-${crypto.randomUUID()}` } })], all)
      expect([refused, kept!.is]).toEqual([{ is: 'refused', key: (wrong as { key?: string } | null)?.key?.slice(0, 201).length! <= 200 ? (wrong as { key: string }).key : null, entry: null, hidden: [], why, message: message ?? expect.any(String) }, 'kept'])
    }
    // numbers of a system are values too, and one entry has one of a number that stands there twice
    expect((await put([entry({ owner: { customer: 4711 } }), entry({ owner: { customer: '4711' } }), entry({ owner: { area: true } }), entry({ owner: { vendor: 'V-1' }, kind: 'Delivery terms' })], all)).map(({ is }) => is)).toEqual(['kept', 'kept', 'kept', 'kept'])
    const twice = entry()
    expect((await put([twice, twice])).map(({ is, why }) => [is, why])).toEqual([['kept', null], ['refused', 'twice']])
  }, 30_000)

  test('a request that is none hears it', async () => {
    for (const body of [{}, { entries: [] }, { entries: 'x' }, { entries: Array.from({ length: 101 }, () => entry()) }, { entries: [entry()], more: 1 }]) expect((await call(program, crm, 'POST', ENTRIES, body)).status).toBe(400)
    for (const [query, field] of [['owner=cus-1', 'owner'], ['ownerKind=client', 'ownerKind'], ['limit=0', 'limit'], ['limit=101', 'limit'], ['after=x', 'after'], ['from=nobody', 'from']] as const) expect([query, refusal(await get(`${ENTRIES}?${query}`))]).toEqual([query, [400, [field]]])
    const reads = await keyWith({ read: ['person'], write: [] })
    expect(refusal(await get(`${ENTRIES}?ownerKind=person&owner=kim`, reads))).toEqual([400, ['owner']])
    for (const id of ['x', 'x~0', '~1', 'x~y', `${crypto.randomUUID()}~01`]) expect([id, (await get(`${ENTRIES}/${id}`)).status]).toEqual([id, 400])
    expect((await get(`${ENTRIES}/${crypto.randomUUID()}~1`)).status).toBe(404)
  })
})

describe('the right of a key', () => {
  test('a key without the right gets 403, and one for another area 404', async () => {
    const [kept] = await put([entry({ owner: { customer: 'cus-rights' } })])
    const one = `${ENTRIES}/${kept!.entry!.id}`
    const [reads, writes, ofPeople, ofSales] = await Promise.all([keyWith({ read: ['customer'], write: [] }), keyWith({ read: [], write: ['customer'] }), keyWith({ read: ['person'], write: ['person'] }), keyWith(CUSTOMERS, 'sales')])
    const all = async (caller: TestCaller) => [
      (await call(program, caller, 'POST', ENTRIES, { entries: [entry({ owner: { customer: 'cus-rights' } })] })).status, (await get(ENTRIES, caller)).status, (await get(`${AREA}/memory-entries-found?search=pay`, caller)).status, (await get(one, caller)).status,
      (await call(program, caller, 'PUT', one, { version: 1, text: '30 days to pay' })).status, (await call(program, caller, 'DELETE', `${one}9`)).status,
    ]
    expect(await all(reads)).toEqual([403, 200, 200, 200, 403, 403])
    expect(await all(writes)).toEqual([200, 403, 403, 403, 200, 404])
    // it sees this one, and may delete only what is about people
    const both = await keyWith({ read: ['customer'], write: ['person'] })
    expect([(await call(program, both, 'DELETE', one)).status, (await call(program, both, 'PUT', one, { version: 1, text: '7 days to pay' })).status, (await get(one, both)).body.text]).toEqual([403, 403, '30 days to pay'])
    // it may read and write, but not about customers: for it there is no such entry
    expect(await all(ofPeople)).toEqual([403, 200, 200, 404, 404, 404])
    expect(await all(ofSales)).toEqual([404, 404, 404, 404, 404, 404])
    expect((await get(ENTRIES, ofPeople)).body.entries).toEqual([])
    expect((await get(`${ENTRIES}?ownerKind=customer`, ofPeople)).status).toBe(403)
    // one of two is about somebody whom it may write about
    expect((await put([entry(), entry({ owner: { person: 'kim@example.com' } })], ofPeople)).map(({ is, why }) => [is, why])).toEqual([['refused', 'no_right'], ['kept', null]])
    // and with this key nothing else of the Runtime opens
    for (const path of ['/api/v1/me', `${AREA}/runs`, `${AREA}/memory`, `${AREA}/people`]) expect([path, (await get(path)).status]).toEqual([path, 403])
    expect((await call(program, crm, 'POST', `${AREA}/workflows/letter/runs`, { input: {} })).status).toBe(403)
    // no person and no other key comes in here
    for (const caller of [adam, olga, await addKey(program, 'finance', 'operator')]) expect((await get(ENTRIES, caller)).status).toBe(403)
  }, 30_000)

  test('an administrator makes such a key for the kinds of the area, sees its right, and ends it', async () => {
    const at = (area: string) => `/api/v1/areas/${area}/access-keys`
    const endsAt = new Date(Date.now() + 30 * DAY).toISOString()
    expect((await call(program, adam, 'GET', `${at('finance')}/choices`)).body.memory).toEqual({ owners: [{ name: 'customer', isPeople: false }, { name: 'vendor', isPeople: false }, { name: 'person', isPeople: true }, { name: 'case', isPeople: false }, { name: 'area', isPeople: false }] })
    const make = (more: object) => call(program, adam, 'POST', at('finance'), { name: 'CRM of the shop', role: 'memory', endsAt, ...more })
    const made = await make({ memory: { read: ['customer'], write: ['customer', 'vendor', 'customer'] } })
    expect([made.status, made.body.key]).toEqual([201, expect.stringMatching(/^nxm_[\w-]{43}$/)])
    const caller = { id: made.body.id, headers: { authorization: `Bearer ${made.body.key}` } }
    expect((await put([entry({ owner: { vendor: 'V-2' } })], caller))[0]!.is).toBe('kept')
    expect((await call(program, adam, 'GET', at('finance'))).body.keys.find(({ id }: { id: string }) => id === made.body.id)).toMatchObject({ name: 'CRM of the shop', role: 'memory', memory: { read: ['customer'], write: ['customer', 'vendor'] }, worker: null, agent: null })
    // the start says what kind of key it is: a program from before this knows none of these
    expect((await get(ENTRIES, { id: '', headers: { authorization: `Bearer ${made.body.key.replace('nxm_', 'nxr_')}` } })).status).toBe(401)
    for (const [more, field] of [[{}, 'memory'], [{ memory: { read: [], write: [] } }, 'memory'], [{ memory: { read: ['client'], write: [] } }, 'memory.read'], [{ memory: { read: [], write: ['Customer'] } }, 'memory.write'], [{ role: 'operator', memory: CUSTOMERS }, 'memory']] as const) expect([more, refusal(await make(more))]).toEqual([more, [400, [field]]])
    const [event] = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['key.created'], limit: 1 }))
    expect(event!.details).toMatchObject({ id: made.body.id, role: 'memory', memory: { read: ['customer'], write: ['customer', 'vendor'] } })
    expect((await call(program, adam, 'DELETE', `${at('finance')}/${made.body.id}`)).status).toBe(204)
    expect((await get(ENTRIES, caller)).status).toBe(401)
  })
})

describe('the rules of the area hold for a program as for an agent', () => {
  test('a value that the rules hide is hidden, and the answer says what was done with it', async () => {
    const [kept] = await put([entry({ owner: { customer: 'cus-iban' }, text: 'Pays from DE89 3704 0044 0532 0130 00.' })])
    expect(kept).toMatchObject({ is: 'kept', hidden: ['iban'] })
    expect((await get(`${ENTRIES}/${kept!.entry!.id}`)).body.text).toBe('Pays from [iban hidden].')
    // not "0532" alone, which stands in one id or digest of a few hundred by chance
    expect(JSON.stringify(await t.owner`select * from agent_memory_entries`).replaceAll(' ', '')).not.toContain('370400440532')
    expect(JSON.stringify(t.lines)).not.toMatch(/0532|days to pay|cus-iban/)
  })

  test('where the area wants a yes, what a program sends waits for a person, and nothing is there before it', async () => {
    const SALES = '/api/v1/areas/sales'
    const caller = await keyWith(CUSTOMERS, 'sales')
    const sent = [entry({ owner: { customer: 'cus-9' }, key: 'nine' }), entry({ owner: { customer: 'cus-9' }, key: 'ten', text: 'Wants mail.' })]
    expect((await put(sent, caller, `${SALES}/memory-entries`)).map(({ is, entry: of }) => [is, of])).toEqual([['waits', null], ['waits', null]])
    // sent again while it waits, it waits once
    expect((await put(sent, caller, `${SALES}/memory-entries`)).map(({ is }) => is)).toEqual(['waits', 'waits'])
    expect((await get(`${SALES}/memory-entries`, caller)).body.entries).toEqual([])
    const waiting = (await call(program, olga, 'GET', `${SALES}/memory-proposals`)).body
    expect([waiting.count, waiting.agents, waiting.proposals[1]]).toEqual([2, [], {
      id: expect.any(String), memory: expect.any(String), package: '', agent: '', about: { field: 'customer', is: 'plain', value: 'cus-9' }, run: null, case: null, kind: 'agreement', entryKind: 'agreement', text: '30 days to pay', sentence: null, place: '',
      program: { name: 'memory of sales', source: 'CRM', at: expect.any(String) }, overAt: null, against: null, at: expect.any(String), expiresAt: expect.any(String),
    }])
    const answer = (index: number, does: string) => call(program, olga, 'POST', `${SALES}/memory-proposals/${waiting.proposals[index].id}`, { does })
    expect([(await answer(1, 'keep')).body.entry, (await answer(0, 'refuse')).body.entry]).toEqual([{ memory: waiting.proposals[1].memory, number: 1, version: 1 }, null])
    expect((await put(sent, caller, `${SALES}/memory-entries`)).map(({ is, why }) => [is, why])).toEqual([['known', null], ['refused', 'said_no']])
    const { body: { entries } } = await get(`${SALES}/memory-entries`, caller)
    expect(entries).toMatchObject([{ key: 'nine', text: '30 days to pay', source: 'CRM' }])
    // no longer than the settings of this area say
    expect(new Date(entries[0].until).getTime() - Date.now()).toBeLessThan(30 * DAY + 60_000)
  })

  test('a person corrects one and deletes one, and the program sends both again', async () => {
    const [one, two] = [entry({ owner: { customer: 'cus-hand' } }), entry({ owner: { customer: 'cus-hand' }, text: 'Wants mail.' })]
    const [corrected, deleted] = (await put([one, two])).map(({ entry: of }) => of!.id.split('~') as [string, string])
    expect((await call(program, olga, 'PUT', `${AREA}/memory/${corrected![0]}/entries/${corrected![1]}`, { version: 1, text: '10 days to pay', reason: 'She called.' })).status).toBe(204)
    expect((await call(program, olga, 'POST', `${AREA}/memory/${deleted![0]}/entries/${deleted![1]}/delete`, { version: 1, reason: 'Not true.' })).status).toBe(204)
    const again = await put([one, two])
    expect(again.map(({ is, why }) => [is, why])).toEqual([['known', null], ['refused', 'deleted']])
    expect(again[1]!.message).toBe('A person has deleted this entry. It comes back only when you send something new under this key.')
    expect((await get(`${ENTRIES}?ownerKind=customer&owner=cus-hand`)).body.entries).toMatchObject([{ text: '10 days to pay', by: 'person', version: 2, source: 'CRM' }])
    // the program has something new to say
    expect((await put([{ ...one, text: '20 days to pay' }, { ...two, text: 'Wants letters.' }])).map(({ is }) => is)).toEqual(['changed', 'kept'])
  })

  test('a program changes and deletes what programs have sent, not what somebody else has changed meanwhile, and nothing that has to stay', async () => {
    const [kept] = await put([entry({ owner: { customer: 'cus-change' }, key: 'change-1' })])
    const { id } = kept!.entry!
    const one = `${ENTRIES}/${id}`
    const change = (body: object, path = one) => call(program, crm, 'PUT', path, body)
    expect((await change({ version: 1, text: '14 days to pay' })).body).toEqual({ is: 'changed', key: null, entry: { id, version: 2 }, hidden: [], why: null, message: null })
    expect(refusal(await change({ version: 1, text: '7 days to pay' }))).toEqual([409, 'changed'])
    // asked a second time, because the line broke before the answer came
    expect((await change({ version: 1, text: '14 days to pay' })).body).toMatchObject({ is: 'known', entry: { id, version: 2 } })
    expect((await change({ version: 1, text: '14 days to pay', kind: 'agreement' })).body).toMatchObject({ is: 'known', entry: { id, version: 2 } })
    for (const body of [{ version: 1, text: '14 days to pay', kind: 'contact' }, { version: 1, text: '14 days to pay', at: '2020-01-01T00:00:00Z' }]) expect(refusal(await change(body))).toEqual([409, 'changed'])
    expect((await call(program, crm, 'GET', one)).body.versions).toHaveLength(2)
    expect((await change({ version: 2, text: '14 days to pay' })).body.is).toBe('known')
    expect((await change({ version: 2, kind: 'nothing' })).body).toMatchObject({ is: 'refused', why: 'kind', entry: null, message: expect.stringContaining('"nothing"') })
    for (const body of [{ version: 2 }, { version: 0, text: 'x' }, { version: 2, text: ' ' }, { version: 2, text: 'x'.repeat(2001) }, { version: 2, owner: { customer: 'x' } }]) expect([body, (await change(body)).status]).toEqual([body, 400])
    const [memory] = id.split('~')
    expect((await call(program, olga, 'POST', `${AREA}/memory/${memory}/hold`, { reason: 'A case at court.' })).status).toBe(204)
    expect(refusal(await call(program, crm, 'DELETE', one))).toEqual([409, 'held'])
    expect((await call(program, olga, 'POST', `${AREA}/memory/${memory}/hold/end`, { reason: 'It is over.' })).status).toBe(204)
    expect((await call(program, crm, 'DELETE', one)).status).toBe(204)
    expect([(await get(one)).status, (await call(program, crm, 'DELETE', one)).status]).toEqual([404, 404])
    // its key is free again
    expect((await put([entry({ owner: { customer: 'cus-other' }, key: 'change-1' })]))[0]!.is).toBe('kept')
  })

  test('the rules are those of this moment, also when another copy of the Runtime has just changed them', async () => {
    const [kept] = await put([entry({ owner: { customer: 'cus-rules' } })])
    const { areaSettings } = program.runtime
    const look = areaSettings.look.bind(areaSettings)
    let looks = 0
    areaSettings.look = () => (looks++, look())
    try {
      const asks = [() => put([entry({ owner: { customer: 'cus-rules' } })]), () => call(program, crm, 'PUT', `${ENTRIES}/${kept!.entry!.id}`, { version: 1, text: '14 days to pay' }), () => get(`${ENTRIES}?ownerKind=customer&owner=cus-rules`), () => get(`${AREA}/memory-entries-found?search=pay`)]
      for (const [at, ask] of asks.entries()) {
        looks = 0
        await ask()
        expect([at, looks]).toEqual([at, 1])
      }
    } finally {
      areaSettings.look = look
    }
  })

  test('what an agent remembers by itself, a program reads and does not change', async () => {
    await agentRemembers('cus-agent', 'Wants to be called Kim.')
    const { body: { entries: [own] } } = await get(`${ENTRIES}?ownerKind=customer&owner=cus-agent`)
    expect(own).toMatchObject({ owner: { customer: 'cus-agent' }, text: 'Wants to be called Kim.', kind: null, source: null, key: null, agent: { package: 'letters', agent: 'writer' } })
    // the name of a person who corrected it is nothing for a program
    expect(JSON.stringify(own)).not.toContain('"person":')
    expect(refusal(await call(program, crm, 'PUT', `${ENTRIES}/${own.id}`, { version: 1, text: 'Mine.' }))).toEqual([403, 'of_an_agent'])
    expect(refusal(await call(program, crm, 'DELETE', `${ENTRIES}/${own.id}`))).toEqual([403, 'of_an_agent'])
  })

  test('the record of the area says what each program did, without a text and without whom it is about', async () => {
    const events = await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx, { types: ['memory.program_wrote', 'memory.program_deleted'], limit: 1000 }))
    expect(new Set(events.map(({ type }) => type))).toEqual(new Set(['memory.program_wrote', 'memory.program_deleted']))
    expect(events.filter(({ actor }) => actor.kind !== 'access_key')).toEqual([])
    expect(events.filter(({ actor }) => actor.kind === 'access_key' && actor.id === crm.id).length).toBeGreaterThan(15)
    expect(JSON.stringify(events)).not.toMatch(/cus-|crm-|days to pay|Wants/)
  })
})

test('people see the entries of programs beside those of agents, what was written last first, by the system, the kind, the agent, and in pages', async () => {
  const bo = await addPerson(program, 'Bo', { sales: ['auditor'] })
  const [hr, shop] = [await keyWith({ read: [], write: ['customer'] }), await addKey(program, 'finance', 'memory', { memory: CUSTOMERS, name: 'shop' })]
  const [source, other] = [`ERP ${crypto.randomUUID().slice(0, 8)}`, `Shop ${crypto.randomUUID().slice(0, 8)}`]
  await put(Array.from({ length: 60 }, (_, at) => entry({ source, kind: 'problem', text: `Problem ${at}`, at: '2026-01-04T08:00:00Z' })), hr)
  await put([entry({ source: other, kind: 'Delivery terms', text: 'Free above 50 euros' })], shop)
  const list = async (query = '', caller = olga) => (await get(`${AREA}/memory-list${query}`, caller)).body
  const first = await list(`?source=${encodeURIComponent(source)}`)
  const rest = await list(`?source=${encodeURIComponent(source)}&after=${encodeURIComponent(first.next)}`)
  expect([first.entries.length, rest.entries.length, rest.next, new Set([...first.entries, ...rest.entries].map(({ text }: { text: string }) => text)).size]).toEqual([50, 10, null, 60])
  expect(first.entries[0]).toMatchObject({ package: '', agent: '', about: { field: 'customer', is: 'plain', value: 'cus-1' }, kind: 'problem', program: { source, at: '2026-01-04T08:00:00.000Z' }, by: null, run: null, isHeld: false })
  expect([first.sources.includes(source), first.sources.includes(other), first.sources.toSorted().join() === first.sources.join(), first.kinds.at(-1), first.timeZone]).toEqual([true, true, true, 'Delivery terms', 'Europe/Berlin'])
  const terms = await list(`?kind=Delivery%20terms&source=${encodeURIComponent(other)}`)
  expect(terms.entries.map(({ text, program: from }: any) => [text, from.name, from.source])).toEqual([['Free above 50 euros', 'shop', other]])
  // what an agent remembers by itself, and what programs know
  await agentRemembers('cus-88', 'Rings in the morning.')
  const [agents, programs] = [await list('?from=agents'), await list('?from=programs')]
  expect([agents.entries.some(({ agent }: any) => agent === ''), programs.entries.some(({ agent }: any) => agent !== ''), agents.entries.length > 0]).toEqual([false, false, true])
  const [one] = agents.agents
  expect((await list(`?package=${one.package}&agent=${one.agent}`)).entries.every(({ agent }: any) => agent === one.agent)).toBe(true)
  expect((await list(`?package=${one.package}&agent=nobody`)).entries).toEqual([])
  // whoever looks for words finds within the same bounds
  const found = async (query: string) => (await get(`${AREA}/memory-found?search=euros%20morning%20problem${query}`, olga)).body.entries.map(({ kind, program: from, agent }: any) => [kind, from?.source ?? null, agent])
  expect(await found(`&source=${encodeURIComponent(other)}`)).toEqual([['Delivery terms', other, '']])
  expect((await found(`&kind=problem&source=${encodeURIComponent(source)}`)).every(([kind, of]: any) => kind === 'problem' && of === source)).toBe(true)
  expect((await found('&from=agents')).map(([, , agent]: any) => agent)).toEqual(['writer'])
  expect((await found('&from=programs')).some(([, of]: any) => of === null)).toBe(false)
  // of its own area alone, and nobody else than operators and auditors
  expect((await get('/api/v1/areas/sales/memory-list', bo)).body).toMatchObject({ sources: ['CRM'], next: null, timeZone: 'America/New_York' })
  expect([(await get(`${AREA}/memory-list`, bo)).status, (await get(`${AREA}/memory-list`, adam)).status, (await get(`${AREA}/memory-list`, crm)).status]).toEqual([404, 403, 403])
  for (const query of ['?from=people', '?after=x', '?source=', `?kind=${'x'.repeat(61)}`]) expect([query, (await get(`${AREA}/memory-list${query}`, olga)).status]).toEqual([query, 400])
})

test('an administrator sees which key may write and read about whom, also whether that is about people', async () => {
  const [name, people] = [`crm ${crypto.randomUUID()}`, `hr ${crypto.randomUUID()}`]
  await addKey(program, 'finance', 'memory', { memory: CUSTOMERS, name })
  await addKey(program, 'finance', 'memory', { memory: { read: [], write: ['person', 'customer'] }, name: people })
  const { keys } = (await get(`${AREA}/access-keys?role=memory&only=working`, adam)).body
  expect(keys.every(({ role }: any) => role === 'memory')).toBe(true)
  expect([name, people].map((one) => keys.find((key: any) => key.name === one).memory)).toEqual([{ ...CUSTOMERS, people: false }, { read: [], write: ['person', 'customer'], people: true }])
  expect(refusal(await get(`${AREA}/access-keys?role=boss`, adam))).toEqual([400, ['role']])
})
