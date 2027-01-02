/** What the rest of the product gets from the company map (CMP-1, docs/security/company-map.md: C4, S1): what an answer may use, and what a page may show. */
import { afterAll, beforeAll, expect, test } from 'bun:test'
import type { CompanyMapKey } from '@nexgile/platform-client'
import { memberNow } from '../../authz/own-roles.ts'
import type { Person } from '../../../test/helpers/two-orgs.ts'
import type { Viewer } from '../access.ts'
import { countingEntries, entriesOfSources, seenEntries, seenEntry } from '../counting.ts'
import { companyWorld, from, type CompanyWorld } from './company-world.ts'

let m: CompanyWorld
beforeAll(async () => {
  m = await companyWorld('counting')
  await m.source('CRM')
  await m.source('ERP', [])
  await m.addApproved('object/customer', { source: from('crm', 'customer') })
  await m.addApproved('object/salaries', { source: from('erp', 'salaries') }, m.owner)
  await m.add('object/draft', { source: from('crm', 'draft') })
}, 120_000)
afterAll(async () => { await m?.w.close() }, 60_000)

const ask = <T>(who: Person, fn: (tx: Parameters<Parameters<CompanyWorld['inA']>[0]>[0], viewer: Viewer) => Promise<T>, isPerson = true): Promise<T> =>
  m.inA(async (tx) => fn(tx, { userId: who.userId, standing: (await memberNow(tx, who.userId))!, isPerson }))
const now = () => m.w.deps.now()
const counting = async (who: Person, more: { now?: number | Date; keys?: CompanyMapKey[] } = {}, isPerson = true) => {
  const { version, entries } = await ask(who, (tx, viewer) => countingEntries(tx, viewer, { now: now(), ...more }), isPerson)
  return { version, ids: entries.map(({ kind, id }) => `${kind}/${id}`), entries }
}

test('an answer rests on approved entries alone, whoever asks: no draft, no outdated one, none that was taken out', async () => {
  for (const [who, ids] of [[m.admin, ['object/customer', 'object/salaries']], [m.editor, ['object/customer']], [m.viewer, ['object/customer']]] as const) expect((await counting(who)).ids).toEqual([...ids])
  expect((await counting(m.editor, { keys: [{ kind: 'object', id: 'salaries' }, { kind: 'object', id: 'draft' }, { kind: 'object', id: 'nobody' }] })).ids).toEqual([])

  // a change of an approved entry: what counts is what was approved, also for whoever wrote the change
  const before = await m.entry('object/customer')
  await m.decide('object/customer', { decision: 'change', revision: before.revision, content: { ...before.content, title: 'Not approved' }, note: '' }, m.editor)
  for (const who of [m.admin, m.editor, m.viewer]) expect((await counting(who)).entries[0]!.title).toBe('Object customer')
  expect((await ask(m.editor, (tx, viewer) => seenEntry(tx, viewer, { kind: 'object', id: 'customer' })))?.title).toBe('Not approved')
  expect((await ask(m.viewer, (tx, viewer) => seenEntry(tx, viewer, { kind: 'object', id: 'customer' })))?.title).toBe('Object customer')
  // a program for that person gets no draft either
  expect((await ask(m.editor, (tx, viewer) => seenEntries(tx, viewer), false)).map(({ id, title, state }) => [id, title, state])).toEqual([['customer', 'Object customer', 'approved']])

  const made = await m.approve('object/customer')
  const after = await counting(m.viewer)
  // the version by its moment, without the number that would tell how often something else was approved
  expect([after.version, after.entries[0]!.title]).toEqual([{ at: made.version!.at, number: null }, 'Not approved'])
  await m.decide('object/customer', { decision: 'stop', revision: (await m.entry('object/customer')).revision, note: 'The table moved' })
  expect((await counting(m.admin)).ids).toEqual(['object/salaries'])
  expect((await ask(m.viewer, (tx, viewer) => seenEntries(tx, viewer))).map(({ id, state, counts }) => [id, state, counts])).toEqual([['customer', 'outdated', false]])
  await m.approve('object/customer')
  await m.decide('object/customer', { decision: 'take_out', revision: (await m.entry('object/customer')).revision, note: '' })
  expect([(await counting(m.viewer)).ids, await ask(m.viewer, (tx, viewer) => seenEntries(tx, viewer))]).toEqual([[], []])
  expect((await ask(m.admin, (tx, viewer) => seenEntries(tx, viewer))).map(({ id }) => id)).toEqual(['draft', 'salaries'])
})

test('an entry counts from its first day to its last', async () => {
  // a March to come: an entry whose last day is over cannot be approved any more
  const march = `${new Date(now()).getUTCFullYear() + 1}-03`
  await m.addApproved('object/season', { source: from('crm', 'season'), valid: { from: `${march}-01`, until: `${march}-31` } })
  const on = async (at: number) => (await counting(m.viewer, { now: new Date(at) })).ids.includes('object/season')
  const [first, last] = [Date.parse(`${march}-01`), Date.parse(`${march}-31`) + 86_400_000]
  expect([await on(first - 1000), await on(first), await on(last - 1000), await on(last)]).toEqual([false, true, true, false])
})

test('what belongs to one version is read, also while somebody approves', async () => {
  for (const id of ['left', 'right']) await m.addApproved(`rule/${id}`, { source: from('crm', id), title: 'Round 0' })
  let [reads, isOver, mixed] = [0, false, 0]
  const reader = (async () => {
    while (!isOver) {
      const { entries } = await counting(m.viewer, { keys: [{ kind: 'rule', id: 'left' }, { kind: 'rule', id: 'right' }] })
      reads++
      if (entries.length !== 2 || entries[0]!.title !== entries[1]!.title) mixed++
    }
  })()
  for (let round = 1; round <= 8; round++) {
    const both = await Promise.all(['left', 'right'].map(async (id) => {
      const entry = await m.entry(`rule/${id}`)
      return (await m.decide(`rule/${id}`, { decision: 'change', revision: entry.revision, content: { ...entry.content, title: `Round ${round}` }, note: '' }, m.editor)).entry
    }))
    const answer = await m.w.call(m.admin, 'POST', m.url('/decisions'), { decision: 'approve', entries: both.map(({ id, revision, digest }) => ({ kind: 'rule', id, revision, seen: digest })), note: '' })
    expect([answer.status, answer.text.slice(0, 300)]).toEqual([200, expect.any(String)])
  }
  isOver = true
  await reader
  expect([reads > 20, mixed]).toEqual([true, 0])
})

test('who looks after a source finds what rests on it', async () => {
  expect(await m.inA((tx) => entriesOfSources(tx, ['erp']))).toEqual([{ kind: 'object', id: 'salaries' }])
  expect((await m.inA((tx) => entriesOfSources(tx, ['crm', 'erp']))).map(({ id }) => id).sort()).toEqual(['draft', 'left', 'right', 'salaries', 'season'])
  expect(await m.inA((tx) => entriesOfSources(tx, []))).toEqual([])
})

test('what an entry rests on and what does not count is said with it: nothing is answered out of it', async () => {
  for (const key of ['object/basket', 'object/shelf']) await m.addApproved(key, { source: from('crm', key.slice(7)) })
  await m.addApproved('number/baskets', { object: 'basket', source: from('crm') })
  await m.addApproved('link/basket-shelf', { from: { object: 'basket', fields: ['customer'] }, to: { object: 'shelf', fields: ['number'] }, source: from('crm') })
  await m.addApproved('word/basket', { stands_for: { number: 'baskets' }, source: from('crm') })
  await m.addApproved('example/how-many-baskets', { query: 'SELECT day, baskets FROM basket GROUP BY day', source: from('crm') })
  const keys: CompanyMapKey[] = [{ kind: 'number', id: 'baskets' }, { kind: 'link', id: 'basket-shelf' }, { kind: 'word', id: 'basket' }, { kind: 'example', id: 'how-many-baskets' }]
  const missing = async (which: { keys?: CompanyMapKey[] } = {}) => Object.fromEntries((await counting(m.viewer, which)).entries.flatMap((entry) => (entry.missing.length > 0 ? [[`${entry.kind}/${entry.id}`, entry.missing.map(({ kind, id }) => `${kind}/${id}`)]] : [])))
  /** The same as a page says it, for somebody who decides and for somebody who reads. */
  const onPage = (who = m.admin) => Promise.all(keys.slice(0, 2).map(async ({ kind, id }) => (await m.entry(`${kind}/${id}`, who)).names.filter(({ counts }) => !counts).map((name) => `${name.kind}/${name.id}`).sort()))
  expect([await missing(), await missing({ keys }), await onPage(), await onPage(m.viewer)]).toEqual([{}, {}, [[], []], [[], []]])
  // a change that waits takes nothing away: the approved text is in use
  const basket = await m.entry('object/basket')
  expect((await m.w.call(m.editor, 'PUT', m.url('/entries/object/basket'), { revision: basket.revision, content: { ...basket.content, description: 'What lies in the basket.' } })).status).toBe(200)
  expect((await m.entry('number/baskets')).names.map(({ id, state, counts }) => [id, state, counts])).toEqual([['basket', 'draft', true]])
  expect([await missing(), await onPage()]).toEqual([{}, [[], []]])

  await m.decide('object/shelf', { decision: 'take_out', revision: (await m.entry('object/shelf')).revision, note: '' })
  await m.decide('object/basket', { decision: 'stop', revision: (await m.entry('object/basket')).revision, note: 'The table moved' })
  const expected = { 'example/how-many-baskets': ['object/basket'], 'link/basket-shelf': ['object/basket', 'object/shelf'], 'number/baskets': ['object/basket'] }
  expect([await missing(), await missing({ keys })]).toEqual([expected, expected])
  expect([await onPage(), await onPage(m.viewer)]).toEqual(Array(2).fill([['object/basket'], ['object/basket', 'object/shelf']]))
  // a number that is outdated too: the column `day` of the table that is not there is no number that is missing
  await m.decide('number/baskets', { decision: 'stop', revision: (await m.entry('number/baskets')).revision, note: 'Counted twice' })
  expect(await missing({ keys })).toEqual({ 'example/how-many-baskets': ['object/basket', 'number/baskets'], 'link/basket-shelf': ['object/basket', 'object/shelf'], 'word/basket': ['number/baskets'] })
})
