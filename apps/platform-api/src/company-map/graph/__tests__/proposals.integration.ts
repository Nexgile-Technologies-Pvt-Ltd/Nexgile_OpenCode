/**
 * Deciding on what programs propose (GRF-3, docs/cloud/company-map-graph.md; docs/security/company-map.md: S1, S4): what was counted for a proposal comes with it to whoever may ask its sources,
 * several go with one press only when each of them may, whoever asks and however, and what was rejected is not proposed again.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { CompanyMapDecidedMany, CompanyMapDrafted, CompanyMapGraph } from '@nexgile/platform-client'
import type { Person } from '../../../../test/helpers/two-orgs.ts'
import { companyWorld, from, keyOf, WORDS, type CompanyWorld } from '../../__tests__/company-world.ts'

let m: CompanyWorld
type Point = { kind: 'guess' | 'warning' | 'question'; code: string; field?: string; risk: 'low' | 'middle' | 'high'; text: string; evidence?: object }
const guess = (sure: number | null, more: Partial<Point> = {}): Point => ({
  kind: 'guess', code: 'guessed_link', risk: 'low', text: 'Do they belong together?', ...(sure !== null && { evidence: { sure, keys: { found: 970, of: 1000 }, examples: [{ here: 'C-00042', there: '42', common: '42' }] } }), ...more,
})
const against: Point = { kind: 'warning', code: 'speaks_against', risk: 'middle', text: 'Both columns only count up.' }
const asks: Point = { kind: 'question', code: 'who_counts', risk: 'middle', text: 'Which one is right?' }

/** What a program sends, with what it counted. */
async function propose(drafts: ReadonlyArray<{ key: string; content?: Record<string, unknown>; open?: Point[] }>, who: Person = m.editor): Promise<CompanyMapDrafted> {
  const entries = drafts.map(({ key, content, open }) => { const { kind, id } = keyOf(key); return { kind, content: { id, ...WORDS[kind](id), source: from('crm', `made.${id}`), ...content }, ...(open && { open }) } })
  const answer = await m.w.call(who, 'POST', m.url('/drafts'), { from: 'finder', owner: 'role:sales-head', valid: { from: '2027-01-01', until: null }, entries })
  expect([answer.status, answer.text.slice(0, 500)]).toEqual([200, expect.any(String)])
  return CompanyMapDrafted.parse(answer.body)
}
beforeAll(async () => {
  m = await companyWorld('props')
  await m.source('CRM')
  await m.source('ERP', [m.owner, m.admin])
  // their keys may bring them together, so nothing but what the drafts say stands beside a link or a thing
  const fields = Object.fromEntries(Object.entries(WORDS.object('x').fields as Record<string, object>).map(([name, field]) => [name, name === 'number' || name === 'customer' ? { ...field, agents_may: ['show', 'join'] } : field]))
  for (const key of ['object/invoice', 'object/customer', 'read/get-invoice']) await m.addApproved(key, { source: from('crm', `sales.${key}`), ...(key.startsWith('object/') && { fields }) }, m.owner)
  await m.addApproved('object/buyer', { source: from('erp', 'dbo.buyer') }, m.owner)
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const graph = async (who: Person = m.admin) => CompanyMapGraph.parse((await m.w.call(who, 'GET', m.url('/graph'))).body)
const inGraph = async (key: string, who?: Person) => (await graph(who)).entries.find(({ kind, id }) => `${kind}/${id}` === key)
const shown = async (key: string) => { const { kind, id, digest, revision } = await m.entry(key); return { kind, id, seen: digest!, revision } }
const press = async (keys: readonly string[], { lead, who = m.admin, entries }: { lead?: string; who?: Person; entries?: unknown[] } = {}) =>
  m.w.call(who, 'POST', m.url('/decisions'), { decision: 'approve', entries: entries ?? (await Promise.all(keys.map(shown))), ...(lead && { lead: keyOf(lead) }) })
const states = async (...keys: string[]) => Promise.all(keys.map(async (key) => (await m.entry(key)).state))

/** What was counted in the ERP. */
const inErp = (text: string): Point => guess(0.9412, { code: 'same_thing', field: 'in.erp', text, evidence: { sure: 0.9412, keys: { found: 8123, of: 8630 }, examples: [{ here: 'KX-777', there: '777', common: '777' }] } })

describe('what a proposal rests on', () => {
  test('numbers and keys that were made up come with the entry, and in the graph how sure it is and how many keys agree', async () => {
    expect(await propose([{ key: 'link/sure', open: [guess(0.97)] }])).toMatchObject({ added: 1 })
    expect((await m.entry('link/sure')).open).toEqual([expect.objectContaining({ kind: 'guess', evidence: { sure: 0.97, keys: { found: 970, of: 1000 }, examples: [{ here: 'C-00042', there: '42', common: '42' }] } })])
    expect(await inGraph('link/sure')).toMatchObject({ share: 0.97, keys: { found: 970, of: 1000 } })
    expect((await graph()).may).toMatchObject({ approve: true })
    expect((await graph(m.editor)).may).toMatchObject({ approve: false })
  })
  test('who may not ask one of its sources gets none of it: no number, no key, no sentence', async () => {
    await propose([
      { key: 'thing/partner', content: { in: { crm: { object: 'customer', key: 'number' }, erp: { object: 'buyer', key: 'number' } }, leading: 'crm' }, open: [inErp('Are the rows of dbo.buyer the same?')] },
      { key: 'link/to-erp', content: { to: { object: 'buyer', fields: ['number'] } }, open: [inErp('Does dbo.buyer hold it?')] },
    ], m.owner)
    expect(await inGraph('thing/partner')).toMatchObject({ share: 0.9412, keys: { of: 8630 } })
    for (const key of ['thing/partner', 'link/to-erp']) {
      const { kind, id } = keyOf(key)
      const all = [(await m.w.call(m.editor, 'GET', m.url(`/entries/${key}`))).text, (await m.w.call(m.editor, 'GET', m.url('?state=all&limit=100'))).text, (await m.w.call(m.editor, 'GET', m.url('/graph'))).text]
      for (const text of all) for (const secret of ['dbo.buyer', 'KX-777', '8123', '8630', '0.94', 'erp']) expect([kind, id, secret, text.includes(secret)]).toEqual([kind, id, secret, false])
    }
  })
})

describe('several with one press', () => {
  const ALONE: ReadonlyArray<readonly [string, string, { content?: Record<string, unknown>; open?: Point[] }]> = [
    ['number/money', 'money', {}], ['action/refund', 'action', {}], ['link/risky', 'risk', { open: [guess(1, { risk: 'high' })] }], ['link/against', 'against', { open: [guess(0.98), against] }], ['link/unsure', 'unsure', { open: [guess(0.89)] }],
    ['link/unknown', 'unsure', { open: [guess(null)] }], ['link/asks', 'asks', { open: [asks] }],
  ]
  test('what needs a look of its own says why, and one of them stops the press, also by hand and also as the one that is open', async () => {
    await propose([{ key: 'link/first', open: [guess(0.9)] }, { key: 'word/plain', content: { stands_for: undefined } }, ...ALONE.map(([key, , more]) => ({ key, ...more }))], m.owner)
    for (const [key, why] of ALONE) {
      expect([key, (await m.entry(key)).keeps, (await inGraph(key))?.keeps]).toEqual([key, why, why])
      const { kind, id } = keyOf(key)
      for (const lead of why === 'unsure' || why === 'asks' ? [undefined, 'link/first'] : [undefined, key]) {
        const { entries } = await m.refused(press(['link/first', key], { lead }))
        expect([key, lead, entries]).toEqual([key, lead, [{ kind, id, reason: 'alone' }]])
      }
    }
    expect(new Set(await states('link/first', ...ALONE.map(([key]) => key)))).toEqual(new Set(['draft']))
  })
  test('whoever wrote a proposal is told that somebody else approves it, in the list, in the graph and with the entry, whatever else speaks for a look of its own', async () => {
    await propose([{ key: 'link/by-owner', open: [guess(0.97)] }, { key: 'link/by-owner-asks', open: [asks] }], m.owner)
    await propose([{ key: 'link/by-editor', open: [guess(0.97)] }])
    const inList = async (key: string, who: Person) => ((await m.w.call(who, 'GET', m.url('?state=open&limit=100'))).body as { entries: Array<{ kind: string; id: string; keeps: string | null }> }).entries.find(({ kind, id }) => `${kind}/${id}` === key)?.keeps
    const everywhere = async (key: string, who: Person) => [await inList(key, who), (await inGraph(key, who))?.keeps ?? null, (await m.entry(key, who)).keeps]
    for (const key of ['link/by-owner', 'link/by-owner-asks']) expect([key, await everywhere(key, m.owner)]).toEqual([key, ['yours', 'yours', 'yours']])
    expect(await everywhere('link/by-owner', m.admin)).toEqual([null, null, null])
    expect(await everywhere('link/by-owner-asks', m.admin)).toEqual(['asks', 'asks', 'asks'])
    expect(await everywhere('link/by-editor', m.owner)).toEqual([null, null, null])
    // the press itself says no too. And once it counts nothing waits any more
    expect((await press(['link/by-owner'], { who: m.owner })).status).not.toBe(200)
    expect((await press(['link/by-owner', 'link/by-editor'])).status).toBe(200)
    expect([(await inGraph('link/by-owner', m.owner))?.keeps, (await m.entry('link/by-owner', m.owner)).keeps]).toEqual([undefined, null])
  })
  test('what is asked and what is unsure in the open one is answered by that look, for it alone', async () => {
    expect((await m.refused(press(['link/asks', 'link/unsure'], { lead: 'link/asks' }))).entries).toEqual([{ kind: 'link', id: 'unsure', reason: 'alone' }])
    // one is not several: by itself it goes the way of one
    expect((await m.refused(press(['link/asks'], { lead: 'link/asks' }))).entries).toEqual([{ kind: 'link', id: 'asks', reason: 'alone' }])
    const { decided, version } = CompanyMapDecidedMany.parse((await press(['link/asks', 'link/first'], { lead: 'link/asks' })).body)
    expect([decided.length, typeof version?.number]).toEqual([2, 'number'])
    expect(await states('link/asks', 'link/first', 'link/unsure')).toEqual(['approved', 'approved', 'draft'])
  })
  test('one that changed since it was shown stops all of them', async () => {
    await propose([{ key: 'link/one', open: [guess(0.95)] }, { key: 'link/two', open: [guess(0.95)] }])
    const entries = await Promise.all(['link/one', 'link/two'].map(shown))
    await propose([{ key: 'link/two', content: { title: 'was sold to' }, open: [guess(0.95)] }])
    expect((await m.refused(press([], { entries }))).entries).toEqual([{ kind: 'link', id: 'two', reason: 'changed' }])
    // the program is less sure than it was, and the words are the same
    const again = await Promise.all(['link/one', 'link/two'].map(shown))
    await propose([{ key: 'link/one', open: [guess(0.5)] }])
    expect((await m.refused(press([], { entries: again }))).reason).toBe('some')
    expect(await states('link/one', 'link/two')).toEqual(['draft', 'draft'])
  })
  test('who may not approve is refused, and the record names each one with who pressed', async () => {
    await propose([{ key: 'link/three', open: [guess(0.95)] }, { key: 'link/four', open: [guess(0.95)] }])
    expect((await press(['link/three', 'link/four'], { who: m.editor })).status).toBe(403)
    expect((await press(['link/three', 'link/four'])).status).toBe(200)
    const rows = await m.w.t.admin`select actor_id, details->>'entry' as entry, details->>'together' as together from audit_events where org_id = ${m.c.orgA.id} and action = 'company_map.entry_approved' and details->>'entry' in ('link/three', 'link/four')`
    expect([...rows].map((row) => ({ ...row })).toSorted((a, b) => String(a.entry).localeCompare(String(b.entry)))).toEqual([{ actor_id: m.admin.userId, entry: 'link/four', together: '2' }, { actor_id: m.admin.userId, entry: 'link/three', together: '2' }])
  })
})

test('what was rejected is not proposed again, whatever the next drafts say about it', async () => {
  await propose([{ key: 'link/no', open: [guess(0.97)] }])
  const { revision } = await m.entry('link/no')
  await m.decide('link/no', { decision: 'reject', revision, note: 'The two only count up.', means: 'out' })
  for (const [sure, title] of [[0.97, undefined], [0.99, 'was sold to'], [0.92, 'belongs to somebody']] as const) expect(await propose([{ key: 'link/no', ...(title && { content: { title } }), open: [guess(sure)] }])).toMatchObject({ added: 0, updated: 0, proposed: 0, stayRemoved: 1 })
  expect(await inGraph('link/no')).toBeUndefined()
})

test('five hundred wait: the graph is there in time, and they go in presses of fifty', async () => {
  const all = Array.from({ length: 500 }, (_, n) => `word/w${n}`)
  for (let at = 0; at < all.length; at += 250) expect(await propose(all.slice(at, at + 250).map((key) => ({ key, content: { stands_for: undefined } })))).toMatchObject({ added: 250 })
  const from = performance.now()
  expect((await graph()).entries.filter(({ kind, state }) => kind === 'word' && state === 'draft').length).toBeGreaterThanOrEqual(500)
  const took = performance.now() - from
  const times: number[] = []
  const list = new Map((await allOf('word')).map((one) => [one.id, one]))
  for (let at = 0; at < 100; at += 50) {
    const entries = all.slice(at, at + 50).map((key) => { const { id } = keyOf(key); const { digest, revision } = list.get(id)!; return { kind: 'word', id, seen: digest, revision } })
    const began = performance.now()
    const answer = await press([], { entries })
    expect([answer.status, answer.status === 200 ? '' : answer.text.slice(0, 300)]).toEqual([200, ''])
    times.push(performance.now() - began)
  }
  console.log(`[company map] 500 proposals: the graph ${took.toFixed(0)} ms, fifty with one press ${times.map((ms) => ms.toFixed(0)).join(' and ')} ms`)
  expect(await states('word/w0', 'word/w99', 'word/w100')).toEqual(['approved', 'approved', 'draft'])
}, 60_000)
/** Every page of the list. */
async function allOf(kind: string) {
  const found: Array<{ id: string; digest: string; revision: number }> = []
  for (let next: string | null = ''; next !== null;) {
    const page: Awaited<ReturnType<CompanyWorld['list']>> = await m.list(`?kind=${kind}&state=open&limit=100${next === '' ? '' : `&after=${next}`}`)
    found.push(...page.entries.map(({ id, digest, revision }) => ({ id, digest: digest!, revision })))
    next = page.next
  }
  return found
}
