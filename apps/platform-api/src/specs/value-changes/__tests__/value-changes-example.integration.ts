/**
 * SOU-3 on PostgreSQL: a limit changed, and the examples that somebody chose beside the old one say something wrong now. With 5,000 euros an invoice of
 * 6,000 needed two approvals, and with 10,000 it needs one. No such sentence has the old value.
 *
 * - An agent says which of them the limit decides; each gets an example as far from the new limit as the old one was, by the same press as the others.
 * - Nobody hears of the rest: what is as right as before, what no agent has read, a comment, a line of code, finished work.
 * - The new examples are no change of their own, and going back brings the old ones, letter for letter.
 *
 * Run by `bun run test:platform` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import type { ValueChange } from '@nexgile/platform-client'
import { otherPlacesNote } from '../for-agent.ts'
import { asksOf, valueWorld, type AskedPlace, type Page, type Scene, type World } from './world.ts'

setDefaultTimeout(120_000)

let x: World
beforeAll(async () => {
  x = await valueWorld('value-example')
}, 120_000)
afterAll(async () => x?.close(), 60_000)
beforeEach(async () => {
  await x.reset()
  x.agent.says = byTheLimit
})

const RULE = '# About\n\nInvoices are approved.\n\n## Behaviour and rules\n\n- REQ-PAY-001: The system shall ask a second person to approve an invoice over 5,000 euros.\n'
const SMALL = [
  '# Approving small invoices', '', 'An invoice of at most 5,000 euros needs one approval.', '', '## Behaviour and rules', '',
  '- REQ-SML-007: WHEN a clerk corrects the amount from 4,000 euros to 6,000 euros THEN THE product SHALL ask for two approvers.',
  '- REQ-SML-008: WHEN a clerk corrects the amount from EUR 7.500 to 4,000 euros THEN THE product SHALL ask for one approver.',
  '- REQ-SML-009: The product shall print a cover sheet for an invoice of 8,000 euros on blue paper.', '',
  '| Invoice | Approvals |', '| --- | --- |', '| 3,000 euros | 1 |', '| 9,000 euros | 2 |', '',
].join('\n')
/** Only what tells of approvals is decided by the limit. */
const byTheLimit = ({ sentence }: AskedPlace) => (/approv/i.test(sentence) ? { same: true, why: 'One approval is enough now' } : { same: false, why: 'Says nothing of the limit' })

async function set(): Promise<{ s: Scene; rule: Page; small: Page }> {
  const s = await x.scene()
  const rule = await x.page(s, 'feature', 'Approval', RULE)
  const small = await x.page(s, 'feature', 'Approving small invoices', SMALL)
  return { s, rule, small }
}
async function changed({ s, rule }: { s: Scene; rule: Page }, to = '10,000 euros'): Promise<ValueChange> {
  await x.edit(rule.id, '5,000 euros', to)
  await x.settle()
  return x.only(s)
}
const said = (c: ValueChange) => c.places.map((p) => [p.written, p.nowText, p.isExample, p.means])
const same = (c: ValueChange) => c.places.filter((p) => p.means === 'same' && p.way !== null && p.state === 'open')

describe('an example beside the old limit', () => {
  test('is in the list with the example that fits now, when the limit decides what it says; nobody hears of the others', async () => {
    const e = await set()
    const tc = await x.testCase(e.s, { title: 'Two approvals', steps: [{ action: 'Enter an invoice of 6,000 euros.', expected: 'Two approvals are asked for an invoice of 6,000 euros.' }] })
    const item = await x.item(e.s, { title: 'Try it', description: { purpose: 'With 7,000 euros a second approval is asked.', acceptance: [] } })
    await x.term(e.s, { term: 'Large invoice', meaning: 'One of 6,000 euros, which needs a second approval.', state: 'agreed' })
    await x.thread(e.small.id, { anchor: { type: 'document' }, body: 'Does an invoice of 6,000 euros need an approval of the board?' })
    const c = await changed(e)
    expect(said(c)).toEqual([
      ['5,000 euros', '10,000 euros', false, 'same'],
      ['6,000 euros', '12,000 euros', true, 'same'],
      ['EUR 7.500', 'EUR 15.000', true, 'same'],
      ['9,000 euros', '18,000 euros', true, 'same'],
      ['6,000 euros', '12,000 euros', true, 'same'],
      ['7,000 euros', '14,000 euros', true, 'same'],
      ['6,000 euros', '12,000 euros', true, 'same'],
    ])
    expect(c.places.map((p) => p.objectKey ?? p.ref ?? p.name)).toEqual(['Approving small invoices', 'REQ-SML-007', 'REQ-SML-008', 'Approving small invoices', tc.key, item.key, 'Large invoice'])
    expect(c.places.map((p) => [p.isNear, p.why, p.way])).toEqual(c.places.map(() => [false, 'One approval is enough now', 'change']))
    expect([c.counts.places, c.counts.open, c.counts.same, c.hidden, c.more]).toEqual([7, 7, 7, 0, 0])
    // the agent read the blue paper, too, but not the comment, and what lies on the same side as before is no question
    const [request] = x.agent.requests
    expect(x.agent.requests).toHaveLength(1)
    const asked = asksOf(request!.prompt).map((p) => p.sentence)
    expect(asked[0]).toContain('at most 5,000 euros')
    expect(asked.filter((p) => p.includes('blue paper'))).toHaveLength(1)
    expect(asked.join('\n')).not.toMatch(/board|3,000/)
    expect(request!.prompt.match(/note="a value between the old and the new one"/g)).toHaveLength(asked.length - 1)
    expect(await x.eventsOf(e.s)).toEqual(['found', 'judged'])
    expect(x.failed).toEqual([])
  })

  test('one press writes them with the others, and it is no change of its own; one press back brings every letter', async () => {
    // also in the sentence that changed
    const e = await set()
    await x.write(e.rule.id, `${RULE.trimEnd()} An invoice of 6,000 euros needs two approvals.\n`)
    await x.settle()
    const before = [await x.markdownOf(e.rule.id), await x.markdownOf(e.small.id)]
    const c = await changed(e)
    expect(c.places.filter((p) => p.ref === 'REQ-PAY-001').map((p) => [p.written, p.nowText])).toEqual([['6,000 euros', '12,000 euros']])
    const done = await x.done(e.s, c.id, 'change', same(c))
    expect([done.state, new Set(done.places.map((p) => p.state))]).toEqual(['changed', new Set(['changed'])])
    expect(await x.markdownOf(e.small.id)).toBe(SMALL.replace('5,000', '10,000').replace('to 6,000', 'to 12,000').replace('EUR 7.500', 'EUR 15.000').replace('| 9,000 euros', '| 18,000 euros'))
    expect(await x.markdownOf(e.rule.id)).toContain('over 10,000 euros. An invoice of 12,000 euros needs two approvals.')
    expect((await x.list(e.s)).map((l) => l.id)).toEqual([c.id])
    await x.done(e.s, c.id, 'back')
    expect([(await x.markdownOf(e.rule.id)).replace('10,000 euros', '5,000 euros'), await x.markdownOf(e.small.id)]).toEqual(before)
    expect((await x.list(e.s)).map((l) => [l.id, l.state])).toEqual([[c.id, 'back']])
    expect(x.failed).toEqual([])
  })

  test('who may only suggest leaves suggestions; one that an editor accepts later is no change of its own', async () => {
    const e = await set()
    const c = await changed(e)
    const mine = await x.get(e.s, c.id, x.P.commenter)
    const now = await x.done(e.s, c.id, 'change', mine.places.filter((p) => p.way !== null), x.P.commenter)
    expect(new Set(now.places.map((p) => p.state))).toEqual(new Set(['suggested']))
    // the next day
    await x.w.t.admin`update value_changes set put_at = put_at - interval '26 hours', created_at = created_at - interval '20 hours' where id = ${c.id}`
    for (const p of now.places) expect((await x.app.call(x.P.editor, 'POST', `${x.org()}/suggestions/${p.suggestionId}/accept`, {})).status).toBe(200)
    await x.settle()
    expect(await x.markdownOf(e.small.id)).toContain('from 4,000 euros to 12,000 euros')
    const rows = (await x.w.t.admin`select was from value_changes where project_id = ${e.s.projectId}`) as Array<{ was: string }>
    expect(rows.map((r) => r.was).filter((was) => was !== '5,000 euros')).toEqual([])
  })

  test('left with a flag, the comment says what it is, and has the new example to take', async () => {
    const e = await set()
    const c = await changed(e)
    await x.done(e.s, c.id, 'flag', c.places.filter((p) => p.ref === 'REQ-SML-007'))
    const [thread] = (await x.w.t.admin`select t.offer, c.body from spec_comment_threads t join spec_comments c on c.thread_id = t.id where t.org_id = ${x.A} and t.document_id = ${e.small.id}`) as Array<{ offer: unknown; body: string }>
    expect(thread!.body).toBe('This example of “6,000 euros” was chosen for the value before. It is “10,000 euros” now, and no longer “5,000 euros”.')
    expect(thread!.offer).toMatchObject({ change: 'replace', text: '12,000 euros' })
  })

  test('a limit that falls; and where no such number is left, a person writes it', async () => {
    const s = await x.scene()
    const rule = await x.page(s, 'feature', 'Approval', RULE)
    await x.page(s, 'product', 'Examples', '# Examples\n\nAn invoice of 4,500 euros needs one approval.\n')
    const c = await changed({ s, rule }, '2,000 euros')
    expect(said(c)).toEqual([['4,500 euros', '1,800 euros', true, 'same']])
    const other = await x.scene()
    const days = await x.page(other, 'feature', 'Reminder', '# Reminder\n\n- REQ-REM-001: The system shall ask for an approval after 10 days.\n')
    await x.page(other, 'product', 'Examples', '# Examples\n\nAfter 5 days nobody is asked for an approval.\n')
    await x.edit(days.id, '10 days', '1 day')
    await x.settle()
    const list = await x.only(other)
    expect([said(list), list.places[0]!.isWritable, list.places[0]!.way]).toEqual([[['5 days', null, true, 'same']], false, null])
  })
})

describe('nobody hears of one', () => {
  test('that is as right as before: no list, and no question left', async () => {
    const s = await x.scene()
    const rule = await x.page(s, 'feature', 'Approval', RULE)
    await x.page(s, 'product', 'Costs', '# Costs\n\nThe hosting is 6,000 euros a month.\n\nA lorry costs 9,000 euros.\n')
    await x.edit(rule.id, '5,000 euros', '10,000 euros')
    await x.settle()
    expect([await x.list(s), await x.eventsOf(s), x.agent.requests.length]).toEqual([[], ['found', 'over'], 1])
    expect(await x.w.t.admin`select 1 from value_change_places where project_id = ${s.projectId}`).toHaveLength(0)
  })

  test('that no agent has read: without agents, without an answer, and while it reads', async () => {
    // it leaves them out, and is asked once more
    const e = await set()
    x.agent.says = (p) => (p.sentence.includes('5,000') ? { same: true, why: 'The limit' } : undefined)
    const left = await changed(e)
    expect(said(left)).toEqual([['5,000 euros', '10,000 euros', false, 'same']])
    expect([left.state, left.counts.places]).toEqual(['open', 1])
    expect((await x.done(e.s, left.id, 'change', same(left))).state).toBe('changed')

    // nobody answers
    await x.reset()
    x.agent.script = () => 'I will not say.'
    const silent = await changed(await set())
    expect([silent.meaning, said(silent)]).toEqual(['silent', [['5,000 euros', '10,000 euros', false, 'unsure']]])

    // it is off: only examples are no list
    x.on['specs.agent_drafting'] = false
    const s = await x.scene()
    const rule = await x.page(s, 'feature', 'Approval', RULE)
    await x.page(s, 'product', 'Examples', '# Examples\n\nAn invoice of 6,000 euros needs two approvals.\n')
    await x.edit(rule.id, '5,000 euros', '10,000 euros')
    await x.settle()
    expect([await x.list(s), await x.eventsOf(s)]).toEqual([[], ['found', 'over']])
    x.on['specs.agent_drafting'] = true
  })

  test('on a page that is finished; on an approved one it can get a flag', async () => {
    const s = await x.scene()
    const rule = await x.page(s, 'feature', 'Approval', RULE)
    const requirements = '# Requirements\n\n## Requirements\n\n### Requirement 1: Approve\n\n**User Story:** As a manager, I want to approve, so that it is paid.\n\n#### Acceptance Criteria\n\n1. WHEN an invoice of 6,000 euros arrives, the system shall ask for two approvals.\n'
    const old = await x.spec(s, 'The first form', { requirements })
    const agreed = await x.spec(s, 'The second form', { requirements })
    await x.w.t.admin`update specs set finished_at = now(), finish_count = 1 where id = ${old.specId}`
    await x.w.t.admin`update spec_documents set lock = 'approved' where id = ${agreed.requirements}`
    const c = await changed({ s, rule })
    expect(c.places.map((p) => [p.name, p.stays, p.way, p.isExample])).toEqual([['The second form', 'approved', null, true]])
    expect(c.allowed).toContain('flag')
  })

  test('that somebody writes later, and one that the agent called right does not come back', async () => {
    const e = await set()
    const c = await changed(e)
    await x.edit(e.small.id, 'An invoice of at most', 'Every invoice of at most')
    await x.settle()
    const then = await x.get(e.s, c.id)
    expect([then.id, said(then)]).toEqual([c.id, said(c)])
    await x.edit(e.small.id, '# Approving small invoices\n\n', '# Approving small invoices\n\nAn invoice of 7,000 euros needs one approval.\n\n')
    await x.settle()
    expect(said(await x.get(e.s, c.id))).toEqual(said(c))
  })
})

describe('afterwards', () => {
  test('the limit changes once more: the same examples, with others that fit', async () => {
    const e = await set()
    const first = await changed(e)
    await x.edit(e.rule.id, '10,000 euros', '20,000 euros')
    await x.settle()
    const c = await x.only(e.s)
    expect([c.id, c.now, said(c)]).toEqual([first.id, '20,000 euros', [['5,000 euros', '20,000 euros', false, 'same'], ['6,000 euros', '24,000 euros', true, 'same'], ['EUR 7.500', 'EUR 30.000', true, 'same'], ['9,000 euros', '36,000 euros', true, 'same']]])
  })

  test('hundreds of them: at most 60 are asked about, after everything that has the old value', async () => {
    const s = await x.scene()
    const rule = await x.page(s, 'feature', 'Approval', RULE)
    await x.page(s, 'product', 'Examples', `# Examples\n\n${Array.from({ length: 200 }, (_, i) => `- An invoice of ${(5100 + i * 20).toLocaleString('en')} euros needs two approvals.`).join('\n')}\n\nOver 5,000 euros two approvals are asked.\n`)
    const c = await changed({ s, rule })
    expect([c.places.length, c.places[0]!.written, c.places.filter((p) => p.isExample).length, c.more]).toEqual([61, '5,000 euros', 60, 0])
  })

  test('an agent that changes the limit hears of them apart from the old value, and of none whose sentence it rewrote', async () => {
    const e = await set()
    const suggested = { documentId: e.rule.id, before: 'an invoice over 5,000 euros', after: 'an invoice over 10,000 euros' }
    const note = () => x.w.t.db.withOrg(x.A, (tx) => otherPlacesNote(tx, { ...suggested, projectId: e.s.projectId, userId: x.P.editor.userId, testsOn: true }), { userId: x.P.editor.userId, name: 'test.note' })
    const text = await note()
    expect(text).toContain('You changed 5,000 euros to 10,000 euros, and 1 other place still has the old value.')
    expect(text).toContain('4 sentences have a value between the two.')
    const examples = text.slice(text.indexOf('4 sentences')).split('\n').slice(1)
    expect(examples).toHaveLength(4)
    expect(examples[0]).toContain(`document ${e.small.id}, Feature "Approving small invoices", REQ-SML-007`)
    await x.suggestion(e.small.id, 'from 4,000 euros to 6,000 euros', 'from 4,000 euros to 12,000 euros')
    expect(await note()).toContain('3 sentences have a value between the two.')
  })
})
