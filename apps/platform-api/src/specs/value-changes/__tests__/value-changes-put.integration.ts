/**
 * SOU-3 on PostgreSQL: the new value goes into the places that a person ticked, and back again.
 *
 * - Everything at once and back: pages, their names, tests, work items, terms and comments, each as it was, letter for letter.
 * - As the person may: a suggestion, a flag, or nothing.
 * - What somebody did meanwhile is left alone, and the place says why.
 * - Cut off in the middle, twice at once, turned off, no database: nothing happens twice, and nothing is half written.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ValueChange } from '@nexgile/platform-client'
import { putChange, VALUE_CHANGES_PUT_JOB } from '../put.ts'
import { valueChangesEnv } from '../env.ts'
import { valueWorld, type Page, type Scene, type World } from './world.ts'

setDefaultTimeout(120_000)

let x: World
beforeAll(async () => {
  x = await valueWorld('value-put')
}, 120_000)
afterAll(async () => x?.close(), 60_000)
beforeEach(async () => x.reset())

const FEATURE = '# About\n\nInvoices are approved.\n\n## Behaviour and rules\n\n- REQ-PAY-001: The system shall ask a second person to approve an invoice over 5,000 euros.\n'
const PRODUCT = [
  '# Limits', '', 'Over **5,000 euros** two people look at it, over *5,000* euros of one supplier, too.', '', '| Limit | Value |', '| --- | --- |', '| Approval | `5.000 EUR` |', '',
  '1. First, five thousand euros.', '2. Then 4,999.99 euros go through.', '', '```ts', 'const LIMIT = 5000', '```', '',
].join('\n')

interface Everything {
  s: Scene
  feature: Page
  limits: Page
  named: Page
  test: { id: string }
  item: { id: string }
  term: { id: string }
  thread: { id: string }
}
async function everything(): Promise<Everything> {
  const s = await x.scene()
  const feature = await x.page(s, 'feature', 'Approval', FEATURE)
  const limits = await x.page(s, 'product', 'Limits', PRODUCT)
  const named = await x.page(s, 'product', 'Invoices over 5,000 euros', '# About\n\nWho looks at them.\n')
  const test_ = await x.testCase(s, { title: 'Refuse 5,000.01 euros', description: 'Above 5,000 euros.', preconditions: 'A limit of 5,000 euros.', steps: [{ action: 'Enter 5,000 euros, and 5,000 euros again.', expected: 'Nobody is asked below 5,000 euros.' }] })
  const item = await x.item(s, { title: 'Build the limit of 5,000 euros', description: { purpose: 'Ask above 5,000 euros.\n\nAlways.', acceptance: ['Fine.', '4,999 euros go through.'], outOfScope: 'More than 5,000 euros in cash.' } })
  const term = await x.term(s, { term: 'Small invoice', meaning: 'An invoice of at most 5,000 euros.', state: 'agreed' })
  const thread = await x.thread(limits.id, { anchor: { type: 'document' }, body: 'Is it really 5,000 euros?' })
  return { s, feature, limits, named, test: test_, item, term, thread }
}
/** Everything that holds the value, as the database has it. */
async function asItIs(e: Everything) {
  const one = async (rows: Promise<unknown>) => ((await rows) as Array<Record<string, unknown>>)[0]!
  return {
    limits: await x.markdownOf(e.limits.id),
    named: (await one(x.w.t.admin`select title from spec_documents where id = ${e.named.id}`)).title,
    test: await one(x.w.t.admin`select title, description, preconditions, steps from test_cases where id = ${e.test.id}`),
    item: await one(x.w.t.admin`select title, purpose, acceptance, out_of_scope from work_items where id = ${e.item.id}`),
    term: (await one(x.w.t.admin`select meaning from spec_terms where id = ${e.term.id}`)).meaning,
    comments: ((await x.w.t.admin`select body from spec_comments where thread_id = ${e.thread.id} and deleted_at is null order by seq`) as Array<{ body: string }>).map((r) => r.body),
  }
}
async function changed(e: { s: Scene; feature: Page }, to = '10,000 euros'): Promise<ValueChange> {
  await x.edit(e.feature.id, '5,000 euros', to)
  await x.settle()
  return x.only(e.s)
}
const ticked = (c: ValueChange) => c.places.filter((p) => p.means === 'same' && p.isWritable && p.state === 'open')
const statesOf = (c: ValueChange) => c.places.map((p) => [p.state, p.reason])

describe('all of it at once', () => {
  test('changed in every kind of place, each in its own way of writing; one press takes all of it back, letter for letter', async () => {
    const e = await everything()
    const before = await asItIs(e)
    const c = await changed(e)
    expect(c.places.every((p) => p.way === 'change')).toBe(true)
    const now = await x.done(e.s, c.id, 'change', ticked(c))
    expect([now.state, now.counts, now.error, now.putBy?.name]).toEqual(['changed', { places: c.places.length, open: 0, same: 0, changed: c.places.length, suggested: 0, flagged: 0, code: 0 }, null, 'Eve Editor'])
    expect(await asItIs(e)).toEqual({
      limits: before.limits
        .replace('**5,000 euros**', '**10,000 euros**').replace('*5,000* euros', '*10,000* euros').replace('5.000 EUR', '10.000 EUR').replace('five thousand', 'ten thousand').replace('4,999.99', '9,999.99').replace('= 5000', '= 10000'),
      named: 'Invoices over 10,000 euros',
      test: { title: 'Refuse 10,000.01 euros', description: 'Above 10,000 euros.', preconditions: 'A limit of 10,000 euros.', steps: [expect.objectContaining({ action: 'Enter 10,000 euros, and 10,000 euros again.', expected: 'Nobody is asked below 10,000 euros.' })] },
      item: { title: 'Build the limit of 10,000 euros', purpose: 'Ask above 10,000 euros.\n\nAlways.', acceptance: ['Fine.', '9,999 euros go through.'], out_of_scope: 'More than 10,000 euros in cash.' },
      term: 'An invoice of at most 10,000 euros.',
      comments: ['Is it really 5,000 euros?', 'It is “10,000 euros” now, and no longer “5,000 euros”.'],
    })
    // the old value stands nowhere, but where it was asked about it
    expect(JSON.stringify([await asItIs(e), await x.markdownOf(e.feature.id)]).match(/5[.,]?000|five thousand/g)).toEqual(['5,000', '5,000'])
    // what was written by the press is no change that somebody is asked about
    expect((await x.list(e.s)).map((l) => l.id)).toEqual([c.id])
    expect(now.allowed).toEqual(['back'])

    const back = await x.done(e.s, c.id, 'back')
    expect(await asItIs(e)).toEqual(before)
    expect([back.state, back.backBy?.name, back.counts.changed, back.counts.open, back.allowed.includes('change')]).toEqual(['back', 'Eve Editor', 0, c.places.length, true])
    // the page where it was decided says what was decided
    expect(await x.markdownOf(e.feature.id)).toContain('10,000 euros')
    // and once more
    const again = await x.done(e.s, c.id, 'change', ticked(back))
    expect([again.state, again.counts.changed]).toEqual(['changed', c.places.length])
    expect(await x.eventsOf(e.s)).toEqual(['found', 'judged', 'changing', 'changed', 'going_back', 'back', 'changing', 'changed'])
    expect(x.failed).toEqual([])
  })

  test('only the ticked ones: the others are asked about again, and who ticks one that the agent was not sure of says that it is the same', async () => {
    const e = await everything()
    x.agent.says = (p) => ({ same: p.name.includes('Limits') ? true : null })
    const c = await changed(e)
    const some = c.places.filter((p) => p.documentId === e.limits.id && p.foundOn === 'page')
    const unsure = c.places.find((p) => p.foundOn === 'term')!
    expect(unsure.means).toBe('unsure')
    const now = await x.done(e.s, c.id, 'change', [...some, unsure])
    expect([now.state, now.counts.changed, now.counts.open]).toEqual(['open', some.length + 1, c.places.length - some.length - 1])
    expect(now.places.find((p) => p.id === unsure.id)).toMatchObject({ state: 'changed', means: 'same', judgedBy: 'person' })
    // the rest means something else: then nothing is open any more
    const rest = now.places.filter((p) => p.state === 'open')
    expect((await x.act(e.s, c.id, 'other', rest)).body).toMatchObject({ state: 'changed', counts: { open: 0 } })
  })

  test('a rule that is gone is taken out by a suggestion, never by the program', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', `${FEATURE}- REQ-PAY-002: The system shall send every refused invoice back to the supplier by email.\n`)
    const other = await x.page(s, 'product', 'People', '# People\n\nWho they are. The system sends each refused invoice back to its supplier by email.\n')
    await x.write(feature.id, (await x.markdownOf(feature.id)).replace(/- REQ-PAY-002.*\n/, ''))
    await x.settle()
    const c = await x.only(s)
    const place = c.places.find((p) => p.documentId === other.id)!
    expect([place.way, place.nowText]).toEqual(['suggest', ''])
    const now = await x.done(s, c.id, 'change', [place])
    expect(now.places.find((p) => p.id === place.id)!.state).toBe('suggested')
    // who decides it reads why it is there
    const [why] = (await x.w.t.admin`select note from spec_suggestions where document_id = ${other.id}`) as Array<{ note: string }>
    expect(why!.note).toMatch(/^The rule “.*every refused invoice back to the supplier by email\.” was taken back\.$/)
    expect(await x.markdownOf(other.id)).toContain('The system sends each refused invoice')
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${now.places.find((p) => p.id === place.id)!.suggestionId}/accept`, {})).status).toBe(200)
    await x.settle()
    expect([await x.markdownOf(other.id), (await x.get(s, c.id)).places.find((p) => p.id === place.id)!.state]).toEqual(['# People\n\nWho they are.\n', 'changed'])
  })

  test('200 places of one page and 60 pages with one each', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const many = await x.page(s, 'product', 'Many', `# Many\n\n${Array.from({ length: 200 }, (_, i) => `- Case ${i + 1}: over 5,000 euros a manager looks at it.`).join('\n')}\n`)
    const before = await x.markdownOf(many.id)
    const c = await changed({ s, feature })
    const started = performance.now()
    const now = await x.done(s, c.id, 'change', c.places)
    expect(performance.now() - started).toBeLessThan(15_000)
    expect([now.counts.changed, await x.markdownOf(many.id)]).toEqual([200, before.replaceAll('5,000', '10,000')])
    await x.done(s, c.id, 'back')
    expect(await x.markdownOf(many.id)).toBe(before)
  })
})

describe('as the person may', () => {
  test('who may only suggest leaves suggestions on pages, and flags where nobody can suggest; an editor takes one and rejects one', async () => {
    const e = await everything()
    const c = await changed(e)
    const seen = await x.get(e.s, c.id, x.P.commenter)
    expect(Map.groupBy(seen.places, (p) => p.foundOn).entries().map(([on, places]) => [on, [...new Set(places.map((p) => p.way))]]).toArray()).toEqual([['title', ['flag']], ['page', ['suggest', 'flag']], ['test', ['flag']], ['item', ['flag']], ['term', [null]], ['comment', ['change']]])
    const before = await asItIs(e)
    const now = await x.done(e.s, c.id, 'change', seen.places.filter((p) => p.way !== null), x.P.commenter)
    const after = await asItIs(e)
    // no text, name, test or item is another one: only comments were written
    expect({ ...after, comments: [] }).toEqual({ ...before, comments: [] })
    const pages = now.places.filter((p) => p.foundOn === 'page' && p.field === null)
    expect(now.places.find((p) => p.field === 'code')).toMatchObject({ sentence: 'const LIMIT = 5000', state: 'flagged', reason: 'no_right' })
    expect(pages.map((p) => p.state)).toEqual(pages.map(() => 'suggested'))
    expect(now.places.filter((p) => ['test', 'item', 'title'].includes(p.foundOn)).every((p) => p.state === 'flagged' && p.reason === 'no_right')).toBe(true)
    expect(now.places.find((p) => p.foundOn === 'term')!.state).toBe('open')
    const rows = (await x.w.t.admin`select id, author_user_id as who, status, note from spec_suggestions where document_id = ${e.limits.id}`) as Array<{ id: string; who: string; status: string; note: string }>
    expect([rows.length, new Set(rows.map((r) => r.who)), new Set(rows.map((r) => r.status))]).toEqual([pages.length, new Set([x.P.commenter.userId]), new Set(['pending'])])
    expect(new Set(rows.map((r) => r.note))).toEqual(new Set([`The value was changed. It is “${c.now}” now, and no longer “${c.was}”.`]))
    const [first, second] = pages
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${first!.suggestionId}/accept`, {})).status).toBe(200)
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${second!.suggestionId}/reject`, {})).status).toBe(200)
    await x.settle()
    const then = await x.get(e.s, c.id)
    expect(pages.slice(0, 2).map((p) => then.places.find((q) => q.id === p.id)!).map((p) => [p.state, p.reason])).toEqual([['changed', null], ['left', 'declined']])
    // the editor takes all of it back: the accepted one is written back, the waiting ones go away
    await x.done(e.s, c.id, 'back')
    expect(await asItIs(e)).toEqual({ ...before, comments: before.comments })
    expect(await x.w.t.admin`select 1 from spec_suggestions where document_id = ${e.limits.id} and status = 'pending'`).toHaveLength(0)
    expect(x.failed).toEqual([])
  })

  test('left with a flag: each place says what it contradicts, with the new words to take; decided tomorrow, one after the other', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const one = await x.page(s, 'product', 'One', '# One\n\nOver 5,000 euros two people look at it.\n')
    const two = await x.page(s, 'product', 'Two', '# Two\n\nAbove 5,000 euros we ask.\n')
    const c = await changed({ s, feature })
    const now = await x.done(s, c.id, 'flag', c.places)
    expect([now.state, now.counts.flagged, statesOf(now)]).toEqual(['flagged', 2, [['flagged', null], ['flagged', null]]])
    const threads = (await x.w.t.admin`select t.id, t.document_id as doc, t.kind, t.offer, t.other, c.body from spec_comment_threads t join spec_comments c on c.thread_id = t.id where t.org_id = ${x.A} and t.document_id in (${one.id}, ${two.id}) order by c.created_at`) as Array<{ id: string; doc: string; kind: string; offer: unknown; other: { documentId: string }; body: string }>
    expect(threads.map((t) => [t.doc, t.kind, t.other.documentId, t.body])).toEqual([one, two].map((p) => [p.id, 'contradicts', feature.id, 'This still says “5,000 euros”. It is “10,000 euros” now, and no longer “5,000 euros”.']))
    expect(threads[0]!.offer).toMatchObject({ change: 'replace', text: '10,000 euros' })
    // tomorrow
    x.w.clock.now += 26 * 3600_000
    await x.w.t.admin`update value_changes set updated_at = updated_at - interval '26 hours', put_at = put_at - interval '26 hours', created_at = created_at - interval '26 hours' where id = ${c.id}`
    const taken = await x.app.call(x.P.editor, 'POST', `${x.org()}/documents/${one.id}/comment-threads/take-offers`, { threadIds: [threads[0]!.id], accept: true })
    expect([taken.status, taken.status === 200 ? null : taken.body]).toEqual([200, null])
    await x.settle()
    expect(await x.markdownOf(one.id)).toBe('# One\n\nOver 10,000 euros two people look at it.\n')
    // the other one has its flag still: nobody is asked about it a second time
    const list = await x.list(s)
    expect(list.map((l) => l.id)).toEqual([c.id])
    expect(statesOf(await x.get(s, c.id))).toEqual([['changed', null], ['flagged', null]])
  })

  test('the value changes once more while flags wait: the old flags go when the places are decided', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const one = await x.page(s, 'product', 'One', '# One\n\nOver 5,000 euros two people look at it.\n')
    const c = await changed({ s, feature })
    await x.done(s, c.id, 'flag', c.places)
    await x.edit(feature.id, '10,000 euros', '12,000 euros')
    await x.settle()
    const next = await x.only(s)
    expect([next.id, next.was, next.now, next.state, next.places.map((p) => [p.state, p.nowText])]).toEqual([c.id, '5,000 euros', '12,000 euros', 'open', [['open', '12,000 euros']]])
    await x.done(s, c.id, 'flag', next.places)
    const open = (await x.w.t.admin`select status, offer ->> 'text' as text from spec_comment_threads where document_id = ${one.id} order by created_at`) as unknown[]
    expect(open).toEqual([{ status: 'resolved', text: '10,000 euros' }, { status: 'open', text: '12,000 euros' }])
    await x.done(s, c.id, 'change', (await x.get(s, c.id)).places)
    expect(await x.markdownOf(one.id)).toContain('12,000 euros')
    expect(await x.w.t.admin`select 1 from spec_comment_threads where document_id = ${one.id} and status = 'open'`).toHaveLength(0)
  })

  test('an approved page is not changed; a flag there says why it has to be', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const one = await x.page(s, 'product', 'One', '# One\n\nOver 5,000 euros two people look at it.\n')
    await x.w.t.admin`update spec_documents set lock = 'approved' where id = ${one.id}`
    const c = await changed({ s, feature })
    expect(c.places.map((p) => [p.stays, p.means, p.way])).toEqual([['approved', 'same', null]])
    const refused = await x.act(s, c.id, 'change', c.places)
    expect([refused.status, refused.body.error.details]).toEqual([409, { reason: 'nothing_to_change' }])
    const now = await x.done(s, c.id, 'flag', c.places)
    expect([now.state, statesOf(now)]).toEqual(['flagged', [['flagged', null]]])
    expect(await x.markdownOf(one.id)).toContain('5,000 euros')
  })
})

describe('what somebody did meanwhile', () => {
  test('another sentence, a page that was approved or deleted, words on which a suggestion waits: each is left, and says why', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const names = ['Written', 'Moved', 'Approved', 'Deleted', 'Waiting', 'There'] as const
    const pages = Object.fromEntries(await Promise.all(names.map(async (n) => [n, await x.page(s, 'product', n, `# ${n}\n\nOver 5,000 euros two people look at it.\n\nThe end.\n`)] as const))) as Record<(typeof names)[number], Page>
    const c = await changed({ s, feature })
    expect(c.places).toHaveLength(6)
    // nobody looks at what they write in the meantime
    x.on['specs.full_depth'] = false
    await x.edit(pages.Written.id, 'Over 5,000 euros two people look at it.', 'Two people look at each invoice.')
    await x.edit(pages.Moved.id, '\n\nOver', '\n\nSomething new before it.\n\nOver')
    await x.edit(pages.There.id, '5,000 euros', '10,000 euros')
    await x.w.t.admin`update spec_documents set lock = 'approved' where id = ${pages.Approved.id}`
    await x.w.t.admin`update spec_documents set deleted_at = now() where id = ${pages.Deleted.id}`
    await x.suggestion(pages.Waiting.id, '5,000 euros', 'a lot', x.P.second)
    x.on['specs.full_depth'] = true
    ok(await x.act(s, c.id, 'change', c.places.filter((p) => p.name !== 'Deleted' && p.name !== 'Approved')))
    await x.run(VALUE_CHANGES_PUT_JOB)
    const now = await x.get(s, c.id)
    expect(new Map(now.places.map((p) => [p.name, [p.state, p.reason]]))).toEqual(new Map([['Approved', ['open', null]], ['Moved', ['changed', null]], ['There', ['changed', null]], ['Waiting', ['open', 'in_the_way']], ['Written', ['open', 'changed_meanwhile']]]))
    expect(await x.markdownOf(pages.Moved.id)).toContain('Something new before it.\n\nOver 10,000 euros')
    expect(await x.markdownOf(pages.Written.id)).toContain('Two people look at each invoice.')
  })

  test('approved or deleted between the press and the writing', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const [one, two] = [await x.page(s, 'product', 'One', '# One\n\nOver 5,000 euros two people look at it.\n'), await x.page(s, 'product', 'Two', '# Two\n\nOver 5,000 euros two people look at it.\n')]
    const tc = await x.testCase(s, { title: 'Refuse 5,000 euros', steps: [{ action: 'Enter it.', expected: 'It is refused.' }] })
    const inv = await x.item(s, { title: 'Build the limit of 5,000 euros' })
    const c = await changed({ s, feature })
    ok(await x.act(s, c.id, 'change', c.places))
    await x.w.t.admin`update spec_documents set lock = 'approved' where id = ${one.id}`
    await x.w.t.admin`update spec_documents set deleted_at = now() where id = ${two.id}`
    await x.w.t.admin`update test_cases set deleted_at = now() where id = ${tc.id}`
    await x.w.t.admin`update work_items set status = 'done' where id = ${inv.id}`
    await x.run(VALUE_CHANGES_PUT_JOB)
    const rows = (await x.w.t.admin`select name, state, reason from value_change_places where change_id = ${c.id} order by place`) as Array<{ name: string; state: string; reason: string }>
    expect(rows.map((r) => [r.name.split(' ')[0], r.state, r.reason])).toEqual([['One', 'open', 'approved'], ['Two', 'open', 'gone'], ['TC-1', 'open', 'gone'], [`${s.key}-1`, 'open', 'finished']])
    // what is gone is no place any more, and what is approved cannot be pressed again
    const now = await x.get(s, c.id)
    expect(now.places.map((p) => [p.name, p.way])).toEqual([['One', null], ['Build the limit of 5,000 euros', 'change']])
    expect(x.failed).toEqual([])
  })

  test('somebody types beside the place at the same moment: nothing of theirs is lost', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const one = await x.page(s, 'product', 'One', '# One\n\nOver 5,000 euros two people look at it.\n')
    const c = await changed({ s, feature })
    const sam = await x.editor(one.id, 'product')
    await Promise.all([x.done(s, c.id, 'change', c.places), sam.type('two people look at it.', 'two people look at it, and Sam, too.')])
    await x.saved(one.id, (md) => md === '# One\n\nOver 10,000 euros two people look at it, and Sam, too.\n')
    sam.close()
    // going back leaves what Sam wrote
    await x.done(s, c.id, 'back')
    expect(await x.markdownOf(one.id)).toBe('# One\n\nOver 5,000 euros two people look at it, and Sam, too.\n')
  })

  test('going back after somebody wrote it again: theirs stays, and the place says so', async () => {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const one = await x.page(s, 'product', 'One', '# One\n\nOver 5,000 euros two people look at it.\n')
    await x.page(s, 'product', 'Two', '# Two\n\nOver 5,000 euros two people look at it.\n')
    const c = await changed({ s, feature })
    await x.done(s, c.id, 'change', c.places)
    await x.edit(one.id, 'Over 10,000 euros two people look at it.', 'Two people look at each invoice.')
    await x.settle()
    const back = await x.done(s, c.id, 'back')
    expect(back.places.map((p) => [p.name, p.state, p.reason])).toEqual([['One', 'kept', 'changed_meanwhile'], ['Two', 'open', null]])
    expect(await x.markdownOf(one.id)).toContain('Two people look at each invoice.')
  })
})

describe('when something fails', () => {
  async function seven(): Promise<{ s: Scene; feature: Page; pages: Page[]; c: ValueChange }> {
    const s = await x.scene()
    const feature = await x.page(s, 'feature', 'Approval', FEATURE)
    const pages: Page[] = []
    for (let i = 1; i <= 7; i++) pages.push(await x.page(s, 'product', `Page ${i}`, `# Page ${i}\n\nOver 5,000 euros two people look at it.\n`))
    return { s, feature, pages, c: await changed({ s, feature }) }
  }
  const texts = (pages: readonly Page[]) => Promise.all(pages.map((p) => x.markdownOf(p.id)))
  const written = async (pages: readonly Page[]) => (await texts(pages)).filter((t) => t.includes('10,000 euros')).length

  test('it stops after four of seven: the panel says which three are left, and pressing again writes those', async () => {
    const { s, pages, c } = await seven()
    ok(await x.act(s, c.id, 'change', c.places))
    let n = 0
    x.breaks.before = () => {
      if (++n > 4) throw Object.assign(new Error('connection closed'), { code: 'ERR_POSTGRES_CONNECTION_CLOSED' })
    }
    for (let i = 0; i < 8; i++) {
      await x.w.t.admin`update jobs set run_at = now() where kind = ${VALUE_CHANGES_PUT_JOB}`
      await x.run(VALUE_CHANGES_PUT_JOB)
    }
    const now = await x.get(s, c.id)
    expect([now.state, now.error, now.counts.changed, now.counts.open, await written(pages)]).toEqual(['open', 'stopped', 4, 3, 4])
    expect(now.places.filter((p) => p.state === 'open').map((p) => p.name)).toHaveLength(3)
    x.breaks.before = null
    x.failed.length = 0
    const all = await x.done(s, c.id, 'change', now.places.filter((p) => p.state === 'open'))
    expect([all.state, all.error, await written(pages)]).toEqual(['changed', null, 7])
    await x.done(s, c.id, 'back')
    expect(await written(pages)).toBe(0)
  })

  test('the process ends after a page was written and before it was noted: started again it is there once', async () => {
    const { s, pages, c } = await seven()
    ok(await x.act(s, c.id, 'change', c.places))
    let n = 0
    x.breaks.after = () => {
      if (++n === 3) throw new Error('killed')
    }
    await x.run(VALUE_CHANGES_PUT_JOB)
    expect(x.failed.map((e) => e.message)).toEqual(['killed'])
    // written, and nobody knows yet
    expect([await written(pages), (await x.get(s, c.id)).counts.changed]).toEqual([3, 2])
    x.breaks.after = null
    await x.settle()
    const now = await x.get(s, c.id)
    expect([now.state, now.counts.changed, await written(pages)]).toEqual(['changed', 7, 7])
    expect((await texts(pages)).every((t) => t.split('10,000').length === 2)).toBe(true)
    await x.done(s, c.id, 'back')
    expect(await written(pages)).toBe(0)
  })

  test('cut off among suggestions, answers and comments: none is there twice', async () => {
    const e = await everything()
    const c = await changed(e)
    const seen = await x.get(e.s, c.id, x.P.commenter)
    ok(await x.act(e.s, c.id, 'change', seen.places.filter((p) => p.way !== null), x.P.commenter))
    let n = 0
    x.breaks.keep = () => {
      if (++n % 2 === 0) throw new Error('killed')
    }
    for (let i = 0; i < 40; i++) {
      await x.w.t.admin`update jobs set attempts = 0 where kind = ${VALUE_CHANGES_PUT_JOB} and status in ('queued', 'failed')`
      if ((await x.run(VALUE_CHANGES_PUT_JOB)) === 0) break
    }
    x.breaks.keep = null
    await x.settle()
    const now = await x.get(e.s, c.id)
    expect(now.places.filter((p) => p.state === 'open').map((p) => p.foundOn)).toEqual(['term'])
    const count = async (rows: Promise<unknown>) => ((await rows) as Array<{ n: number }>)[0]!.n
    expect(await count(x.w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${e.limits.id}`)).toBe(now.places.filter((p) => p.foundOn === 'page' && p.field === null).length)
    expect(await count(x.w.t.admin`select count(*)::int as n from spec_comments where thread_id = ${e.thread.id}`)).toBe(2)
    expect(await count(x.w.t.admin`select count(*)::int as n from test_comments where target_id = ${e.test.id}`)).toBe(new Set(now.places.filter((p) => p.foundOn === 'test').map((p) => p.written)).size)
  })

  test('pressed twice at the same moment, and two jobs at once: it happens once', async () => {
    const { s, pages, c } = await seven()
    const answers = await Promise.all([1, 2, 3].map(() => x.act(s, c.id, 'change', c.places)))
    expect(answers.map((a) => a.status).sort()).toEqual([200, 409, 409])
    expect(answers.find((a) => a.status === 409)!.body.error.details).toEqual({ reason: 'change_state', state: 'changing' })
    const env = valueChangesEnv(x.deps)
    await Promise.all([1, 2, 3].map(() => putChange(env, x.A, c.id)))
    await x.settle()
    expect([await written(pages), (await x.get(s, c.id)).counts.changed]).toEqual([7, 7])
    expect((await texts(pages)).every((t) => t.split('10,000').length === 2)).toBe(true)
  })

  test('the switch goes off, or the person goes, while it is written: the rest is in the panel again', async () => {
    const { s, pages, c } = await seven()
    ok(await x.act(s, c.id, 'change', c.places))
    let n = 0
    x.breaks.after = () => {
      if (++n === 2) x.on['specs.full_depth'] = false
    }
    await x.run(VALUE_CHANGES_PUT_JOB)
    x.breaks.after = null
    x.on['specs.full_depth'] = true
    const now = await x.get(s, c.id)
    expect([now.state, now.error, now.counts.changed, await written(pages)]).toEqual(['open', 'feature_disabled', 2, 2])

    ok(await x.act(s, c.id, 'change', now.places.filter((p) => p.state === 'open')))
    await x.w.t.admin`delete from spec_project_members where project_id = ${s.projectId} and user_id = ${x.P.editor.userId}`
    await x.w.t.admin`update memberships set role = 'viewer' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`
    await x.run(VALUE_CHANGES_PUT_JOB)
    await x.w.t.admin`update memberships set role = 'editor' where org_id = ${x.A} and user_id = ${x.P.editor.userId}`
    const then = await x.get(s, c.id, x.P.owner)
    expect([then.counts.changed, await written(pages), then.places.filter((p) => p.state === 'open').map((p) => p.reason)]).toEqual([2, 2, Array(5).fill('no_right')])
  })
})

function ok(res: { status: number; body: unknown }): void {
  expect([res.status, res.status === 200 ? null : res.body]).toEqual([200, null])
}

describe('a design that got the new value (WLK-3)', () => {
  const REQUIREMENTS = '# Requirements\n\n### Requirement 1: Approval\n\n**User Story:** As a lead, I want to approve, so that nobody pays twice.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice is over 5,000 euros THE SYSTEM SHALL ask a second person.\n2. THE SYSTEM SHALL ask the second person by email.\n'
  const DESIGN = '# Design\n\n## Overview\n\nThe service asks a second person over 5,000 euros. It sends an email.\n'
  const isBehind = async (documentId: string) => {
    const res = await x.app.call(x.P.editor, 'GET', `${x.org()}/documents/${documentId}/alerts`)
    expect(res.status).toBe(200)
    return (res.body as { items: Array<{ kind: string }> }).items.some((a) => a.kind === 'design_behind')
  }
  /** A change with a design that was written after its requirements. */
  async function approval(requirements = REQUIREMENTS) {
    const s = await x.scene()
    const spec = await x.spec(s, 'approval', { requirements, design: DESIGN })
    await x.settle()
    // the texts are older than what happens now, and a version of each is kept
    await x.w.t.admin`update spec_documents set text_changed_at = text_changed_at - interval '1 hour' where spec_id = ${spec.specId}`
    await x.w.t.admin`delete from spec_document_versions where document_id = any(${`{${spec.requirements},${spec.design}}`}::uuid[])`
    await x.w.t.admin`
      insert into spec_document_versions (id, org_id, document_id, project_id, kind, state, markdown, markdown_sha256, revision, size_bytes, text_at, created_at)
      select gen_random_uuid(), org_id, id, project_id, 'auto', ''::bytea, markdown, markdown_sha256, revision, size_bytes, text_changed_at, text_changed_at from spec_documents where spec_id = ${spec.specId} and kind in ('requirements', 'design')`
    expect(await isBehind(spec.design)).toBe(false)
    return { s, ...spec }
  }
  const everywhere = async (s: Scene, who = x.P.editor) => {
    await x.settle()
    const c = await x.only(s)
    return x.done(s, c.id, 'change', ticked(c), who)
  }

  test('is in step when its requirements changed in nothing else', async () => {
    const e = await approval()
    await x.edit(e.requirements, '5,000 euros', '10,000 euros')
    expect(await isBehind(e.design)).toBe(true)
    await everywhere(e.s)
    expect(await x.markdownOf(e.design)).toContain('over 10,000 euros')
    expect(await isBehind(e.design)).toBe(false)
  })

  test('is still behind when they changed in more, until somebody writes it', async () => {
    const e = await approval()
    await x.edit(e.requirements, '5,000 euros', '10,000 euros')
    await x.edit(e.requirements, 'by email', 'by email and in the chat')
    await everywhere(e.s)
    expect(await x.markdownOf(e.design)).toContain('over 10,000 euros')
    expect(await isBehind(e.design)).toBe(true)
    // the next value does not hide it either
    await x.edit(e.requirements, '10,000 euros', '12,000 euros')
    await x.settle()
    const next = await x.get(e.s, (await x.list(e.s)).find((c) => c.was === '10,000 euros')!.id)
    await x.done(e.s, next.id, 'change', ticked(next))
    expect(await x.markdownOf(e.design)).toContain('over 12,000 euros')
    expect(await isBehind(e.design)).toBe(true)
    await x.edit(e.design, 'It sends an email.', 'It sends an email and a message in the chat.')
    expect(await isBehind(e.design)).toBe(false)
  })

  test('also when it got the value as a suggestion that somebody accepted', async () => {
    const e = await approval()
    await x.edit(e.requirements, '5,000 euros', '10,000 euros')
    await x.edit(e.requirements, 'by email', 'by email and in the chat')
    const c = await everywhere(e.s, x.P.commenter)
    const suggestion = ((await x.w.t.admin`select suggestion_id as id from value_change_places where change_id = ${c.id} and document_id = ${e.design}`) as Array<{ id: string }>)[0]!.id
    expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${suggestion}/accept`, {})).status).toBe(200)
    await x.until(async () => (await x.markdownOf(e.design)).includes('over 10,000 euros'))
    expect(await isBehind(e.design)).toBe(true)
  })

  test('is written after its requirements, which say the value a second time', async () => {
    const e = await approval(`${REQUIREMENTS}3. WHEN an invoice is over 5,000 euros THE SYSTEM SHALL say who approved it.\n`)
    await x.edit(e.requirements, 'over 5,000 euros THE SYSTEM SHALL ask', 'over 10,000 euros THE SYSTEM SHALL ask')
    await everywhere(e.s)
    expect(await x.markdownOf(e.requirements)).not.toContain('5,000 euros')
    expect(await isBehind(e.design)).toBe(false)
  })
})
