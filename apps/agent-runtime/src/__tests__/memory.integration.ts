/** What agents remember, through HTTP (#1773): who may look and change, what they are told, and what a wrong request hears. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import { fillMemory } from '@nexgile/agent-runtime/agent-memory'
import { listAreaEvents } from '@nexgile/agent-runtime/store'
import type { Program } from '../program.ts'
import { addPerson, call, type TestCaller } from './callers.ts'
import { createInstallation, type TestInstallation } from './test-program.ts'

const PATH = '/api/v1/areas/finance/memory'
let t: TestInstallation
let program: Program
let ann: TestCaller
let eve: TestCaller
beforeAll(async () => {
  t = await createInstallation(undefined, undefined, { off: ['memory'] })
  program = await t.start({ parts: () => [] })
  ann = await addPerson(program, 'Ann', { finance: ['operator'] })
  eve = await addPerson(program, 'Eve', { finance: ['auditor'], sales: ['operator'] })
}, 30_000)
afterAll(() => t?.drop())

const keep = ({ value = null, texts, agent = 'helper', area = 'finance' }: { value?: string | null; texts: string[]; agent?: string; area?: string }) => {
  const { store, clock, content, settings } = program.runtime
  return fillMemory({ store, clock, content, keys: settings.encryptionKeys }, area, texts.map((text) => ({ package: 'refund', agent, about: value === null ? null : { field: 'customer_id', value }, text, keepMs: 86_400_000 })))
}
const list = async (query = '', caller = ann) => (await call(program, caller, 'GET', `${PATH}${query}`)).body
const wrong = async (method: string, path: string, body?: object) => {
  const { status, body: { error } } = await call(program, ann, method, path, body)
  return [status, error.reason ?? error.fields?.map(({ field }: { field: string }) => field) ?? null]
}

test('a person finds a memory, corrects an entry, deletes one and then all of it', async () => {
  await keep({ value: 'C-1', texts: ['Wants letters on paper.', 'Is deaf.'] })
  const { memories: [found], agents, next } = await list('?search=PAPER')
  expect([found, agents, next]).toEqual([{ id: expect.any(String), package: 'refund', agent: 'helper', about: { field: 'customer_id', is: 'plain', value: 'C-1' }, entries: 2, changedAt: expect.any(String) }, [{ package: 'refund', agent: 'helper' }], null])
  const one = `${PATH}/${found.id}`
  expect(await call(program, ann, 'PUT', `${one}/entries/1`, { version: 1, text: ' Wants mail. ', reason: 'She called.' })).toMatchObject({ status: 204 })
  const { body } = await call(program, eve, 'GET', one)
  expect(body).toMatchObject({ package: 'refund', agent: 'helper', about: { value: 'C-1' } })
  expect(body.entries[0]).toEqual({ number: 1, isHeld: false, kindBy: null, weight: null, versions: [
    { version: 2, text: 'Wants mail.', at: expect.any(String), until: expect.any(String), run: null, kind: null, program: null, by: { id: ann.id, name: 'Ann' }, agreedBy: null, reason: 'She called.' },
    { version: 1, text: 'Wants letters on paper.', at: expect.any(String), until: expect.any(String), run: null, kind: null, program: null, by: { id: 'test', name: null }, agreedBy: null, reason: expect.any(String) },
  ] })
  expect(await wrong('PUT', `${one}/entries/1`, { version: 1, text: 'x', reason: 'y' })).toEqual([409, 'changed'])
  expect(await wrong('POST', `${one}/entries/1/delete`, { version: 1, reason: 'y' })).toEqual([409, 'changed'])
  expect(await wrong('PUT', `${one}/entries/1`, { version: 2, text: 'Pays from DE89 3704 0044 0532 0130 00.', reason: 'y' })).toEqual([409, 'hidden'])
  expect(await call(program, ann, 'POST', `${one}/entries/1/delete`, { version: 2, reason: 'Not hers.' })).toMatchObject({ status: 204 })
  expect(await wrong('POST', `${one}/entries/1/delete`, { version: 2, reason: 'Not hers.' })).toEqual([404, null])
  expect(await call(program, ann, 'POST', `${one}/delete`, { reason: 'She asked for it.' })).toMatchObject({ status: 204 })
  for (const [method, path, body] of [['GET', one], ['POST', `${one}/delete`, { reason: 'x' }]] as const) expect(await wrong(method, path, body)).toEqual([404, null])
  const events = (await program.runtime.store.inArea('finance', (tx) => listAreaEvents(tx))).filter(({ type }) => type.startsWith('memory.'))
  expect(events.map(({ type, actor }) => [type, actor.kind === 'person' && actor.id]).reverse()).toEqual([['memory.corrected', ann.id], ['memory.entry_deleted', ann.id], ['memory.deleted', ann.id]])
  expect(JSON.stringify(events)).not.toContain('Wants')
})

test('an auditor reads and changes nothing, and another area knows nothing of it', async () => {
  await keep({ value: 'C-2', texts: ['Paper.'] })
  const { memories: [{ id }] } = await list('?search=C-2', eve)
  expect((await call(program, eve, 'POST', `${PATH}/${id}/delete`, { reason: 'x' })).status).toBe(403)
  const inSales = '/api/v1/areas/sales/memory'
  expect((await call(program, eve, 'GET', inSales)).body).toEqual({ memories: [], next: null, agents: [], timeZone: 'America/New_York', proposals: 0 })
  expect((await call(program, eve, 'GET', `${inSales}/${id}`)).status).toBe(404)
  expect((await call(program, eve, 'POST', `${inSales}/${id}/delete`, { reason: 'x' })).status).toBe(404)
  expect((await list('?search=C-2')).memories).toHaveLength(1)
})

test('a long list comes in pages, and nothing stands twice or is left out', async () => {
  for (let at = 0; at < 120; at++) await keep({ value: `P-${String(at).padStart(3, '0')}`, texts: ['Paper.'], agent: 'pager' })
  const seen: string[] = []
  let after = ''
  do {
    const { memories, next } = await list(`?agent=pager${after && `&after=${encodeURIComponent(after)}`}`)
    seen.push(...memories.map(({ about }: { about: { value: string } }) => about.value))
    after = next ?? ''
  } while (after)
  expect([seen.length, new Set(seen).size]).toEqual([120, 120])
}, 30_000)

test('one memory for the whole area says so, and strange texts come back as they are', async () => {
  const text = '<script>alert(1)</script>\n발표 🧾 ابجد'
  await keep({ texts: [text], agent: 'for-all' })
  const { memories: [found] } = await list('?agent=for-all')
  expect(found.about).toBeNull()
  expect((await call(program, ann, 'GET', `${PATH}/${found.id}`)).body.entries[0].versions[0].text).toBe(text)
})

test('a wrong request hears what is wrong', async () => {
  await keep({ value: 'C-3', texts: ['Paper.'] })
  const { memories: [{ id }] } = await list('?search=C-3')
  const entry = `${PATH}/${id}/entries/1`
  for (const [method, path, body, fields] of [
    ['PUT', entry, { version: 1, text: '  ', reason: 'x' }, ['text']],
    ['PUT', entry, { version: 1, text: 'x'.repeat(2001), reason: 'x' }, ['text']],
    ['PUT', entry, { version: 1, text: 'a\0b', reason: 'x' }, ['text']],
    ['PUT', entry, { version: 0, text: 'x', reason: 'x' }, ['version']],
    ['PUT', entry, { version: 1, text: 'x', reason: ' ' }, ['reason']],
    ['POST', `${PATH}/${id}/delete`, {}, ['reason']],
  ] as const) expect([body, await wrong(method, path, body)]).toEqual([body, [400, fields]])
  expect((await wrong('PUT', `${PATH}/${id}/entries/0`, { version: 1, text: 'x', reason: 'x' }))[0]).toBe(400)
  expect((await wrong('PUT', `${PATH}/${id}/entries/99`, { version: 1, text: 'x', reason: 'x' }))[0]).toBe(404)
  expect((await wrong('GET', `${PATH}?after=nonsense`))[0]).toBe(400)
})
