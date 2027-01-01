/**
 * DRF-1 (#2446): the agent drafts the map of a company over two real databases, in the name of one person: the programs alone, and with a model that says what the test says. Every source is asked
 * the one way that every question goes, nothing is approved, and no row of a source stands anywhere afterwards.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test } from 'bun:test'
import type { CompanyMapDraftRun } from '@nexgile/platform-client'
import { DRAFT_JOB } from '../env.ts'
import { DRAFT_TITLE } from '../run.ts'
import { type DraftWorld, draftWorld, MODEL, OF_A_ROW, ORDER, steps } from './draft-world.ts'
import { askedFor } from './papers-world.ts'

let w: DraftWorld
beforeAll(async () => { w = await draftWorld() }, 120_000)
afterAll(async () => { await w?.close() }, 60_000)
afterEach(async () => {
  const closed = await closedWays()
  await w.empty()
  // whatever a draft was asked and told: somebody who approves it can ask over each of its links, and nobody has to change a field first
  expect(closed).toEqual([])
})

const keys = async () => (await w.entries()).map(({ key }) => key)
type End = { object?: string; fields?: string[] }
/** Columns by which a link or a thing brings tables together, and whose table does not let agents do it. */
const closedWays = async (): Promise<string[]> => {
  const entries = new Map((await w.entries()).map(({ key, content }) => [key, content as Record<string, any>]))
  const closed = ({ object, fields = [] }: End): string[] => fields.flatMap((name) => (object !== undefined && entries.has(`object/${object}`) && !entries.get(`object/${object}`)!.fields[name].agents_may.includes('join') ? [`${object}.${name}`] : []))
  return [...entries].flatMap(([key, content]) => {
    const ends: End[] = key.startsWith('link/') ? [content.from, content.to] : key.startsWith('thing/') ? Object.values(content.in as Record<string, { object: string; key: string | string[] }>).map(({ object, key: of }) => ({ object, fields: [of].flat() })) : []
    return ends.flatMap(closed).map((one) => `${key}: ${one}`)
  })
}
const groupsOf = ({ groups }: CompanyMapDraftRun) => groups.map(({ kind, title, entries }) => [kind, title, entries.map((one) => `${one.kind}/${one.id}`)])
/** Somebody who may approve goes through a group: what may be decided together at once, and the others one after the other, as the page does it. */
const approves = async (run: string, { id }: CompanyMapDraftRun['groups'][number]) => {
  const at = `/api/v1/orgs/${w.A}/company-map`
  const { body: { entries } } = await w.app.call(w.P.admin, 'GET', `${at}?state=open&draft=${run}&group=${encodeURIComponent(id)}`)
  const said: string[] = []
  for (const { kind, id, digest, revision } of entries as Array<Record<'kind' | 'id' | 'digest', string> & { revision: number }>) {
    const { status, body } = await w.app.call(w.P.admin, 'POST', `${at}/entries/${kind}/${id}`, { decision: 'approve', seen: digest, revision })
    said.push(status === 200 ? body.entry.state : body.error.details.reason)
  }
  return said
}
const stepsOf = (run: CompanyMapDraftRun) => Object.fromEntries(run.steps.map(({ do: what, ...numbers }) => [what, numbers]))
const BEFORE_THE_ANSWER = ['link/call-order', 'link/contact-account', 'link/deal-account', 'link/vbap-vbak', 'object/account', 'object/call', 'object/contact', 'object/deal', 'object/vbak', 'object/vbap', 'thing/order']

describe('the programs alone, without a model', () => {
  test('write what they can, ask which of two tables counts, and write the rest after the answer. The same once more brings nothing new', async () => {
    const run = await w.start()
    expect(run).toMatchObject({ state: 'waiting', model: null, steps: [], groups: [], questions: [], person: { id: w.P.editor.userId }, may: { stop: true, answer: true } })
    expect(await w.work(run.id)).toBe('asking')

    const asking = await w.get(run.id)
    expect(await keys()).toEqual(BEFORE_THE_ANSWER)
    for (const one of await w.entries()) expect([one.key, one.state, one.counts]).toEqual([one.key, 'draft', false])
    expect(groupsOf(asking)).toEqual([
      ['thing', 'Customer', ['object/account']],
      ['source', 'CRM', ['object/call', 'object/contact', 'object/deal', 'link/contact-account', 'link/deal-account']],
      ['source', 'ERP', ['object/vbak', 'object/vbap', 'thing/order', 'link/call-order', 'link/vbap-vbak']],
    ])
    expect(stepsOf(asking)).toMatchObject({ read: { isDone: true, sources: 2, tables: 11 }, found: { isDone: true, things: 6, several: 1 }, tried: { isDone: true }, rest: { isDone: true } })
    expect(asking.leftOut.map(({ source, table, why }) => [source, table, why])).toEqual([['crm', 'sales.accounts_old', 'copy'], ['crm', 'sales.user_rights', 'rights'], ['erp', 'sales.job_log', 'by_itself']])
    expect(asking.openPoints).toEqual([{ why: 'no_key', source: 'erp', of: 'sales.VBAP', count: null, said: null }])
    const [question] = asking.questions
    expect(question).toMatchObject({ asks: 'which_table', source: 'erp', options: [{ id: '1', text: 'KNA1' }, { id: '2', text: 'CUST_ALL' }], answer: null })
    expect([asking.openQuestions, asking.openDrafts, asking.endedAt]).toEqual([1, 11, null])

    expect((await w.answer(run.id, question!.id, '1')).status).toBe(200)
    expect(await w.work(run.id)).toBe('done')
    const done = await w.get(run.id)
    expect(await keys()).toEqual([...BEFORE_THE_ANSWER, 'link/vbak-kna1', 'object/kna1', 'thing/customer'].sort())
    expect(groupsOf(done)[0]).toEqual(['thing', 'Customer', ['object/account', 'object/kna1', 'thing/customer']])
    expect(done.leftOut).toContainEqual({ source: 'erp', table: 'sales.CUST_ALL', why: 'same_as', instead: 'sales.KNA1', said: null })
    expect(done).toMatchObject({ state: 'done', why: null, openQuestions: 0, usd: 0, asked: { model: 0 }, may: { stop: false, answer: false } })
    const thing = (await w.entries()).find(({ key }) => key === 'thing/customer')!.content
    expect(thing).toMatchObject({ leading: 'crm', in: { crm: { object: 'account' }, erp: { object: 'kna1' } } })
    // what only the work needed is gone
    expect((await w.w.t.admin`select count(*)::int as n from company_draft_work`)[0]!.n).toBe(0)

    const again = await w.start()
    expect(await w.work(again.id)).toBe('done')
    expect(await w.get(again.id)).toMatchObject({ drafts: 0, questions: [], groups: [] })
    expect((await w.entries()).length).toBe(14)

    // somebody who may approve decides on everything, group after group, and nobody had to write anything.
    // Only what the agent said at once that it could not find out is missing: which fields make a row of this table different
    for (const group of done.groups) expect([group.title, await approves(run.id, group)]).toEqual([group.title, group.title === 'ERP' ? expect.arrayContaining(['not_complete']) : group.entries.map(() => 'approved')])
    for (const one of await w.entries()) expect([one.key, one.state, one.counts]).toEqual(one.key === 'object/vbap' ? [one.key, 'draft', false] : [one.key, 'approved', true])
    expect(await w.get(run.id)).toMatchObject({ drafts: 14, openDrafts: 1 })
    const third = await w.start()
    expect(await w.work(third.id)).toBe('done')
    expect(await w.get(third.id)).toMatchObject({ drafts: 0, questions: [], groups: [] })
  }, 90_000)

  test('whoever somebody names at the start is responsible, and when they have left by then, the person who started it', async () => {
    const refused = await w.call(w.P.editor, 'POST', '', { id: Bun.randomUUIDv7(), sources: ['crm'], model: null, owner: 'person:nobody@acme.test' })
    expect([refused.status, refused.body.error.details]).toEqual([400, [{ path: 'body.owner', message: 'Nobody in this organisation is called that.' }]])
    const standingOf = async (about: object) => {
      const run = await w.start({ sources: ['crm'], ...about })
      if ('gone' in about) return run
      await w.work(run.id)
      const said = new Set((await w.entries()).map(({ content }) => JSON.stringify([content.owner, content.valid])))
      await w.empty()
      return [...said].map((one) => JSON.parse(one))
    }
    expect(await standingOf({ owner: 'role:sales-lead', valid: { from: '2026-02-01', until: '2030-12-31' } })).toEqual([['role:sales-lead', { from: '2026-02-01', until: '2030-12-31' }]])
    expect(await standingOf({ owner: `person:${w.P.admin.userId}` })).toEqual([[`person:${w.P.admin.userId}`, { from: new Date(w.w.clock.now).toISOString().slice(0, 10), until: null }]])
    const run = await w.start({ sources: ['crm'], owner: `person:${w.P.admin.userId}` })
    await w.w.t.admin`update company_draft_runs set about = jsonb_set(about, '{standing,owner}', to_jsonb(${`person:${Bun.randomUUIDv7()}`}::text)) where id = ${run.id}`
    expect(await w.work(run.id)).toBe('done')
    for (const { content } of await w.entries()) expect(content.owner).toBe(`person:${w.P.editor.userId}`)
  }, 90_000)

  test('when the other table counts, what led to the first one leads there', async () => {
    const run = await w.start()
    await w.work(run.id)
    await w.answer(run.id, (await w.get(run.id)).questions[0]!.id, '2')
    expect(await w.work(run.id)).toBe('done')
    const entries = await w.entries()
    expect(entries.find(({ key }) => key === 'thing/customer')!.content.in).toMatchObject({ erp: { object: 'cust-all' } })
    expect(entries.map(({ key }) => key)).toContain('link/vbak-cust-all')
    expect(entries.map(({ key }) => key)).not.toContain('object/kna1')
  }, 60_000)

  test('a table that somebody approved before its partner was there gets a change that waits for a person', async () => {
    const at = `/api/v1/orgs/${w.A}/company-map/entries/object/call`
    const alone = await w.start({ sources: ['crm'] })
    expect(await w.work(alone.id)).toBe('done')
    const call = async () => (await w.app.call(w.P.admin, 'GET', at)).body
    const mayNow = (content: Record<string, any>) => content.fields.order_ref.agents_may
    expect(mayNow((await call()).content)).toEqual(['show', 'group'])
    for (const group of (await w.get(alone.id)).groups) await approves(alone.id, group)
    expect(await call()).toMatchObject({ state: 'approved', proposals: [] })

    const both = await w.start()
    await w.work(both.id)
    expect((await keys())).toContain('link/call-order')
    const now = await call()
    expect([now.state, mayNow(now.content), now.proposals.map(({ changes }: { changes: unknown }) => changes)]).toEqual(['approved', ['show', 'group'], [[{ path: ['fields', 'order_ref', 'agents_may'], before: ['show', 'group'], after: ['show', 'group', 'join'] }]]])
    // it is no draft of this run, and the page of the run does not count it
    expect((await w.get(both.id)).groups.flatMap(({ entries }) => entries.map(({ id }) => id))).not.toContain('call')
    expect((await w.app.call(w.P.admin, 'POST', at, { decision: 'take', proposal: now.proposals[0].digest, revision: now.revision })).status).toBe(200)
    expect(mayNow((await call()).content)).toEqual(['show', 'group', 'join'])
  }, 60_000)

  test('an answer that comes while the agent is still at its last words is taken up at once, and not a minute later', async () => {
    const waits = async () => (await w.w.t.admin`select count(*)::int as n from jobs where kind = ${DRAFT_JOB} and status = 'queued'`)[0]!.n as number
    const { start } = await w.list()
    w.model.says = async (got) => {
      if (askedFor(got) !== 'numbers') return { calls: [['finish', {}]] }
      const [open] = (await w.list()).runs
      const { questions } = await w.get(open!.id)
      w.w.clock.now += 5_000
      expect((await w.answer(open!.id, questions[0]!.id, '1')).status).toBe(200)
      return { text: JSON.stringify({ rates: null, numbers: [] }) }
    }
    const run = await w.start({ model: start!.models[0]!.id })
    const before = await waits()
    await w.work(run.id)
    expect([(await w.get(run.id)).state, (await waits()) - before]).toEqual(['waiting', 1])
    expect(await w.work(run.id)).toBe('done')
  }, 60_000)

  test('a question that nobody answers for two weeks is "I do not know"', async () => {
    const run = await w.start()
    await w.work(run.id)
    expect(await w.due()).toMatchObject({ unanswered: 0 })
    await w.w.t.admin`update company_draft_questions set asked_at = asked_at - interval '15 days'`
    expect(await w.due()).toMatchObject({ unanswered: 1 })
    expect(await w.work(run.id)).toBe('done')
    expect(await keys()).toContain('object/kna1')
    expect((await w.get(run.id)).questions[0]).toMatchObject({ answer: null, answeredBy: null })
  }, 60_000)

  test('each question stands in the record of its source as theirs, and who started, answered and stopped in the audit log', async () => {
    const run = await w.start()
    await w.work(run.id)
    await w.answer(run.id, (await w.get(run.id)).questions[0]!.id, 'unknown')
    await w.stop(run.id)
    const asked = (await w.w.t.admin`select distinct title, user_id as "userId", state from data_questions where title = ${DRAFT_TITLE}`).map((row: object) => ({ ...row }))
    expect(asked).toEqual([{ title: DRAFT_TITLE, userId: w.P.editor.userId, state: 'ok' }])
    const audits = (await w.w.t.admin`select action, actor_type as actor, details from audit_events where target_id = ${run.id} order by occurred_at, id`).map((row: object) => ({ ...row }))
    expect(audits).toEqual([
      { action: 'company_map.draft_started', actor: 'user', details: { sources: ['crm', 'erp'], documents: 0, model: null, most_usd: 10 } },
      { action: 'company_map.draft_answered', actor: 'user', details: { question: expect.any(String), answer: 'unknown' } },
      { action: 'company_map.draft_stopped', actor: 'user', details: {} },
    ])
    expect(await w.w.t.admin`select 1 from audit_events where action = 'company_map.drafts_put' and details->>'from' = 'agent'`).not.toEqual([])
  }, 60_000)
})

describe('with a model', () => {
  test('it gives words, leaves out, finds a link and asks; the programs write what it did not', async () => {
    w.model.reset(steps(
      [
        ['write_tables', { source: 'crm', tables: [{ table: 'sales.accounts', title: 'Company', meaning: 'A company that buys from us.' }, { table: 'sales.contacts', title: 'Contact', meaning: 'A person at a company.' }] }],
        ['write_tables', { source: 'crm', tables: [{ table: 'sales.deals', title: 'Deal', meaning: 'A chance to sell.', area: 'Sales', columns: [{ column: 'worth', title: 'Worth' }] }] }],
      ],
      (got) => { expect(got.talk.join('\n')).toContain('Written: 2 tables and 1 links.'); return [['leave_out', { source: 'crm', tables: [{ table: 'sales.calls', why: 'Notes of one evening.' }] }]] },
      [['ask_person', { question: 'Does a deal count before it is won?', because: 'The stages say nothing about it.', options: ['Yes', 'No'], source: 'crm' }]],
      [['write_tables', { source: 'erp', tables: [{ table: 'sales.VBAK', title: 'Order', meaning: 'What a customer ordered.' }, { table: 'sales.VBAP', title: 'Position', meaning: 'One line of an order.' }] }]],
      [['note', { text: 'Nobody says in which currency the orders are.', source: 'erp', table: 'sales.VBAK' }]],
    ))
    const run = await w.start({ model: MODEL })
    expect(await w.work(run.id)).toBe('asking')
    const asking = await w.get(run.id)
    expect(asking.questions.map(({ asks, text }) => [asks, text])).toEqual([['which_table', expect.any(String)], ['agent', 'Does a deal count before it is won?']])
    const entries = await w.entries()
    expect(entries.find(({ key }) => key === 'object/account')).toMatchObject({ content: { title: 'Company', description: 'Companies that buy from us' } })
    expect(entries.find(({ key }) => key === 'object/vbap')).toMatchObject({ content: { title: 'Position', description: 'One line of an order.' } })
    expect(entries.find(({ key }) => key === 'object/deal')).toMatchObject({ area: 'Sales', content: { fields: { worth: { title: 'Worth' } } } })
    expect(entries.map(({ key }) => key)).not.toContain('object/call')
    expect(asking.leftOut).toContainEqual({ source: 'crm', table: 'sales.calls', why: 'agent', instead: null, said: 'Notes of one evening.' })
    expect(asking.openPoints).toContainEqual({ why: 'said', source: 'erp', of: 'sales.VBAK', count: null, said: 'Nobody says in which currency the orders are.' })
    expect(stepsOf(asking).named).toMatchObject({ isDone: true, tables: 5 })
    expect(asking.asked.model).toBeGreaterThanOrEqual(6)
    expect(asking.usd).toBeGreaterThan(0)
    expect(asking.tokens.in).toBe(100 * asking.asked.model)

    // two answers: it goes on, and hears both of them
    w.model.reset(steps((got) => {
      expect(got.talk.at(-1)).toContain('the table sales.KNA1 counts')
      expect(got.talk.at(-1)).toContain('answered: "No"')
      return [['write_things', { things: [{ thing: 'crm sales.accounts', title: 'Customer', parts: [{ source: 'erp', table: 'sales.KNA1', same: 'yes', why: 'Both hold companies that buy.' }] }] }]]
    }))
    await w.answer(run.id, asking.questions[0]!.id, '1')
    expect((await w.answer(run.id, asking.questions[1]!.id, '2')).status).toBe(200)
    expect(await w.work(run.id)).toBe('done')
    const done = await w.get(run.id)
    expect(done.questions.map(({ answer }) => answer)).toEqual(['1', '2'])
    expect((await w.entries()).find(({ key }) => key === 'thing/customer')).toMatchObject({ content: { title: 'Customer' } })
    expect(done.groups[0]).toMatchObject({ kind: 'thing', title: 'Customer' })
    // what it cost stands in the use of AI of the organisation, once for each question
    const used = (await w.w.t.admin`select count(*)::int as n from usage_events where source = 'company_map_draft' and meter = 'ai.tokens.input' and idempotency_key like ${`%${run.id}%`}`)[0]!.n
    expect(used).toBe(done.asked.model)

    // what it left out stays out of the next draft, and nobody is asked again
    w.model.reset(steps())
    const again = await w.start({ model: MODEL })
    expect(await w.work(again.id)).toBe('done')
    expect(await w.get(again.id)).toMatchObject({ drafts: 0, questions: [] })
    // and where nothing is new no model is asked
    expect(w.model.asked).toEqual([])
  }, 120_000)

  test('it gets no row and no value of one, and an order in a comment reaches nobody', async () => {
    w.model.reset(steps(
      [['look_at_tables', { source: 'crm', tables: ['sales.deals', 'sales.accounts'] }], ['find_tables', { source: 'erp', words: 'KUNNR' }]],
      [['try_link', { from_source: 'crm', from_table: 'sales.calls', from_columns: ['note'], to_source: 'crm', to_table: 'sales.accounts' }], ['try_link', { from_source: 'crm', from_table: 'sales.deals', from_columns: ['belongs'], to_source: 'crm', to_table: 'sales.contacts' }]],
    ))
    const run = await w.start({ model: MODEL })
    await w.work(run.id)
    const everything = JSON.stringify(w.model.asked)
    expect(everything).not.toMatch(OF_A_ROW)
    expect(everything).not.toContain(ORDER)
    expect(everything).toContain('different values have a partner')
    expect(JSON.stringify(await w.get(run.id))).not.toMatch(OF_A_ROW)
    expect(JSON.stringify(await w.entries())).not.toMatch(OF_A_ROW)
  }, 60_000)
})
