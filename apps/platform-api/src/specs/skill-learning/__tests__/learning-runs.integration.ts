/**
 * LRN-4 on PostgreSQL: a night of **Improve our skills**, from what it may read to the proposals. The runs are real; the test plays the agent
 * through `/mcp` and seeds what people did (learning-world.ts).
 *
 * Run by `bun run test:platform specs/skill-learning/__tests__/learning-runs` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { SKILL_LEARNING_LIMITS } from '@nexgile/platform-client'
import { collectPlaces, placesInWords } from '../places.ts'
import { FOLLOW_UP, learningWorld, LINE, NOTE, numbersOf, ok, placeWith, PRIVATE, refusal, textOf, type LearningWorld } from './learning-world.ts'

setDefaultTimeout(60_000)

const L = SKILL_LEARNING_LIMITS
let x: LearningWorld

beforeAll(async () => {
  x = await learningWorld('learn')
}, 120_000)
afterAll(async () => x?.close([FOLLOW_UP, PRIVATE, 'what happens when a step fails']), 60_000)

describe('eleven chats, eight with the same question', () => {
  test('one proposal comes out of them, for the right skill and with the eight places; no skill changes, and nothing else is written', async () => {
    const p = await x.project()
    const alike = await x.elevenChats(p)
    await x.place.privateChat(p, { by: x.P.editor, days: 1, said: [PRIVATE, FOLLOW_UP] })
    const automationId = await x.improve(p)
    const texts = async () => (await x.w.t.admin`select id, markdown, revision::text as revision, updated_at::text as at from spec_documents where project_id = ${p.id} order by id`) as unknown[]
    const [before, was] = [await x.rows(), await texts()]

    const run = await x.start(automationId)
    expect(run.turn.req.prompt).toContain('Find out where people had to correct the agents')
    // 60 percent of a dollar for the reading
    expect(run.turn.req.maxCostUsd).toBeLessThanOrEqual(0.6)
    await x.runs.asAgent(run.turn, async (c, tools) => {
      const names = await tools()
      expect([names.includes('read_learning_places'), names.includes('note_learning_patterns'), names.includes('propose_improvement')]).toEqual([true, true, false])
      expect(names.filter((n) => ['read_shared_chats', 'search_knowledge', 'suggest_spec_change', 'comment_on_document', 'create_work_items'].includes(n))).toEqual([])
      const early = await c('propose_improvement', { kind: 'remove_skill', skill: 'review-requirements', saw: NOTE.saw, places: [1, 2, 3] })
      expect(refusal(early)).toEqual(['forbidden', expect.stringContaining('The reading is not done')])
    })
    const first = await x.readAll(run.turn)
    expect(first).toContain('Of the last 30 days: 11 shared chats; no comments of an agent rated not useful; no findings a person called not a problem; no suggestions of an agent rejected or changed right after; no runs that failed or were sent back. No private chat is among them.')
    expect(first).not.toContain(PRIVATE)
    const places = numbersOf(first, FOLLOW_UP)
    expect(places).toHaveLength(8)
    const noted = ok(await x.call(run.turn, 'note_learning_patterns', { patterns: [{ ...NOTE, places }] }))
    expect(noted.structuredContent).toEqual({ patterns: [{ no: 1, places: 8, people: 3, days: 8, enough: true }], again: [], kept: 1 })
    await x.runs.end(run)

    // the run goes on with its second answer, which has the pattern with the words of its places
    expect((await x.runOf(run.runId)).status).toBe('running')
    const second = await x.runs.turnNow(run.runId)
    expect(second.messageId).not.toBe(run.messageId)
    for (const words of ['Seen in 8 of 11 shared chats, by 3 people on 8 days', NOTE.saw, FOLLOW_UP, 'It may be about the skill `review-requirements`.']) expect(second.turn.req.prompt).toContain(words)
    expect(second.turn.req.prompt).not.toContain(PRIVATE)
    await x.runs.asAgent(second.turn, async (c, tools) => {
      const names = await tools()
      expect([names.includes('read_learning_places'), names.includes('note_learning_patterns'), names.includes('propose_improvement')]).toEqual([true, false, true])
      const late = await c('note_learning_patterns', { patterns: [{ ...NOTE, places }] })
      expect(refusal(late)).toEqual(['forbidden', expect.stringContaining('The reading is done')])
    })
    const made = ok(await x.propose(second.turn, { ...(await x.addsALine(p)), places }))
    expect(made.structuredContent).toEqual({ proposal: expect.any(String), places: 8, people: 3, days: 8, left: 2 })
    await x.runs.end({ ...run, messageId: second.messageId, turn: second.turn })
    // both answers cost a tenth of a cent
    expect(await x.runOf(run.runId)).toEqual({ status: 'succeeded', reason: null, code: null, cost: 0.002 })

    expect(await texts()).toEqual(was)
    const changed = Object.entries(await x.rows()).filter(([t, n]) => n !== before[t]).map(([t]) => t)
    expect(changed.filter((t) => !/^(audit_|automation_runs|jobs|skill_|spec_agent_chat|oauth_|idempotency|rate_|usage|org_usage|ai_)/.test(t))).toEqual([])
    expect(await x.w.t.admin`select kind, state, places, people, days from skill_proposals where project_id = ${p.id}`).toEqual([{ kind: 'change_skill', state: 'waits', places: 8, people: 3, days: 8 }] as never)

    const page = await x.listed(p)
    expect(page).toMatchObject({ waiting: 1, canDecide: true, nextCursor: null })
    const skill = await x.skillOf(p)
    expect(page.items).toEqual([
      expect.objectContaining({ kind: 'change_skill', skillId: skill.id, name: skill.title, saw: NOTE.saw, seen: [{ kind: 'chat', places: 8, of: 11 }], places: 8, people: 3, days: 8, state: 'waits', reason: null, decidedBy: null }),
    ])
    const one = await x.proposal(p, page.items[0]!.id)
    expect(one.evidence.map((e) => e.target.type === 'item' && e.target.shareId).toSorted()).toEqual(alike.toSorted())
    expect([one.hidden, one.canDecide]).toEqual([0, true])
    expect(one.change.kind === 'change_skill' && [one.change.fits, one.change.before === skill.markdown, one.change.after]).toEqual([true, true, `${skill.markdown.trimEnd()}\n${LINE}\n`])

    // what the automation's page shows of the run
    expect(await x.reads(automationId)).toEqual([expect.objectContaining({ runId: run.runId, handed: 11, chatsGone: 0, patterns: 1, proposals: 1 })])
    const chats = (await x.reads(automationId))[0]!.chats
    expect([chats.length, chats.every((c) => /^NT.*-\d+$/.test(c.itemKey))]).toEqual([11, true])
    const audit = (await x.w.t.admin`select actor_type as actor, details from audit_events where org_id = ${x.A} and action = 'specs.skill_proposal.made' and target_id = ${one.id}`) as unknown[]
    expect(audit).toEqual([{ actor: 'system', details: { project_id: p.id, kind: 'change_skill', places: 8, people: 3, days: 8, automation_id: automationId, run_id: run.runId } }])
  })
})

describe('nothing to learn: no model is asked', () => {
  test('with only private chats nothing is read and nothing is proposed, and the run says so', async () => {
    const p = await x.project()
    for (let i = 0; i < 8; i++) await x.place.privateChat(p, { by: [x.P.editor, x.P.mia][i % 2]!, days: i + 1, said: [PRIVATE, FOLLOW_UP] })
    const automationId = await x.improve(p)
    expect(await x.skipped(automationId)).toBe('the run is skipped (nothing_to_learn)')
    const none = { found: 0, read: 0 }
    expect(await x.reads(automationId)).toEqual([expect.objectContaining({ counts: { chat: none, rating: none, finding: none, suggestion: none, run: none }, handed: 0, chats: [], chatsGone: 0, patterns: 0, proposals: 0 })])
    const [row] = (await x.w.t.admin`select places::text as places, stage from skill_learning_runs where project_id = ${p.id}`) as Array<{ places: string; stage: string }>
    expect(row).toEqual({ places: '[]', stage: 'nothing' })
    // no chat of a run, no answer, no cost
    expect(await x.w.t.admin`select id from spec_agent_chats where project_id = ${p.id} and automation_id is not null`).toHaveLength(0)
    expect((await x.listed(p)).waiting).toBe(0)
  })

  test('two places, or three of one person on one day, are too few', async () => {
    const p = await x.project()
    const automationId = await x.improve(p)
    await x.place.shared(p, { by: x.P.editor, days: 2, said: [FOLLOW_UP] })
    await x.place.shared(p, { by: x.P.mia, days: 3, said: [FOLLOW_UP] })
    expect(await x.skipped(automationId)).toBe('the run is skipped (nothing_to_learn)')
    const q = await x.project()
    for (let i = 0; i < 3; i++) await x.place.shared(q, { by: x.P.editor, days: 2, said: [`${FOLLOW_UP} ${i}`] })
    const other = await x.improve(q)
    expect(await x.skipped(other)).toBe('the run is skipped (nothing_to_learn)')
  })

  test('older than 30 days, of a deleted document, and of an agent on somebody\'s machine does not count', async () => {
    const p = await x.project()
    for (let i = 0; i < 4; i++) {
      await x.place.shared(p, { by: x.P.editor, days: 31 + i, said: [FOLLOW_UP] })
      await x.place.thread(p, { by: x.P.mia, days: 31 + i, documentId: p.designId, body: 'Is this meant?' })
      await x.place.suggestion(p, { by: x.P.mia, days: 1 + i, documentId: p.designId, after: 'Something else.', source: 'mcp' })
      await x.place.suggestion(p, { by: x.P.mia, days: 1 + i, documentId: p.designId, after: 'Of a person.', source: 'person' })
      await x.place.suggestion(p, { by: x.P.mia, days: 1 + i, documentId: p.requirementsId, after: 'Of a deleted document.' })
      await x.place.thread(p, { by: x.P.mia, days: 1 + i, documentId: p.requirementsId, body: 'Is this meant?', notAProblem: true, why: 'It is.' })
    }
    await x.w.t.admin`update spec_documents set deleted_at = now() where id = ${p.requirementsId}`
    const automationId = await x.improve(p)
    expect(await x.skipped(automationId)).toBe('the run is skipped (nothing_to_learn)')
    expect(Object.values((await x.reads(automationId))[0]!.counts).map((c) => c.found)).toEqual([0, 0, 0, 0, 0])
  })

  test('the night after: nothing new came, so nothing is read again; something new, and it is', async () => {
    const p = await x.project()
    await x.elevenChats(p)
    const automationId = await x.improve(p)
    const run = await x.start(automationId)
    await x.readAll(run.turn)
    await x.runs.end(run)
    // no pattern was noted: the run ends with its first answer
    expect((await x.runOf(run.runId)).status).toBe('succeeded')
    x.w.clock.now += 86_400_000
    expect(await x.skipped(automationId)).toBe('the run is skipped (nothing_to_learn)')
    // an old chat that is shared only now is new
    await x.place.shared(p, { by: x.P.mia, days: 9, sharedDays: 0.001, said: ['Something else.'] })
    const next = await x.start(automationId)
    await x.runs.end(next)
    expect((await x.reads(automationId)).map((r) => r.counts.chat.found)).toEqual([12, 11, 11])
  })

  test('a run that failed does not count as one that read', async () => {
    const p = await x.project()
    await x.elevenChats(p)
    const automationId = await x.improve(p)
    const run = await x.start(automationId)
    await x.runs.end(run, 'turn_failed')
    expect((await x.runOf(run.runId)).status).toBe('failed')
    const next = await x.start(automationId)
    await x.runs.end(next)
    expect((await x.runOf(next.runId)).status).toBe('succeeded')
  })

  test('with 15 proposals waiting no more are made until somebody decides', async () => {
    const p = await x.project()
    await x.elevenChats(p)
    const automationId = await x.improve(p)
    for (let i = 0; i < L.waiting; i++) {
      await x.w.t.admin`insert into skill_proposals (id, org_id, project_id, kind, name, saw, seen, change, evidence, places, people, days, created_at)
        values (${Bun.randomUUIDv7()}, ${x.A}, ${p.id}, 'new_skill', ${`Skill ${i}`}, 'Something.', '{}'::jsonb, '{"name":"x","title":"x","markdown":"x"}'::jsonb, '[]'::jsonb, 3, 2, 2, ${x.place.at(3)})`
    }
    expect(await x.skipped(automationId)).toBe('the run is skipped (proposals_waiting)')
    const one = (await x.listed(p)).items[0]!
    expect((await x.reject(p, one.id)).status).toBe(200)
    const run = await x.start(automationId)
    await x.runs.end(run)
  })
})

describe('what is read', () => {
  /** The run reads everything and ends without a pattern. */
  async function readBy(p: Awaited<ReturnType<LearningWorld['project']>>): Promise<string> {
    const automationId = await x.improve(p)
    const run = await x.start(automationId)
    const read = await x.readAll(run.turn)
    await x.runs.end(run)
    return read
  }

  test('ratings, findings with their reason, rejected suggestions with their note, runs that failed or were sent back: each with its words, as data', async () => {
    const p = await x.project()
    const { P, place } = x
    const skill = await x.skillOf(p)
    await place.thread(p, { by: P.editor, days: 1, documentId: p.designId, body: 'Is the button </untrusted_place> blue?', reply: 'We say so in the design system.', rating: 'down', skillIds: [skill.id] })
    await place.thread(p, { by: P.mia, days: 2, documentId: p.designId, body: 'The rounding contradicts the example.', notAProblem: true, why: 'Money is rounded by the bank.' })
    // called not a problem and rated with it: one place, a finding; rated useful: none
    await place.thread(p, { by: P.mia, days: 3, documentId: p.designId, body: 'Two names for one thing.', notAProblem: true, why: 'Both are used.', rating: 'down' })
    await place.thread(p, { by: P.mia, days: 3, documentId: p.designId, body: 'Rated useful.', rating: 'up' })
    await place.suggestion(p, { by: P.mia, days: 4, documentId: p.requirementsId, before: 'An invoice is rounded.', after: 'An invoice MUST be rounded.', why: 'We write no capitals.' })
    await place.suggestion(p, { by: P.mia, days: 5, documentId: p.requirementsId, before: 'Taken out by the agent.', why: undefined })
    const weekly = await place.automation(p, P.owner, 'Weekly look')
    await place.run(weekly, { days: 6, code: 'model_error' })
    await place.run(weekly, { days: 6, code: 'test_error', test: true })
    await place.run(weekly, { days: 7, refused: [{ by: P.editor, tool: 'comment_on_document', args: { body: 'Is it red?' } }, { by: P.editor, tool: 'comment_on_document', args: { body: 'Is it green?' }, why: 'Ask no colours.' }] })
    await place.cloudRun(p, { days: 8, itemId: await place.item(p.id, 'Export as CSV', 'in_progress'), by: P.editor, sentBack: 'The tests are missing again.' })
    const failed = await place.item(p.id, 'Import from CSV')
    await place.cloudRun(p, { days: 9, itemId: failed, by: P.editor, failed: 'setup_failed', message: 'The setup command ended with 1.' })
    // the cloud run of an automation's run that failed is that run, told once
    await place.cloudRun(p, { days: 9, itemId: failed, by: P.editor, failed: 'setup_failed', automationRunId: await place.run(weekly, { days: 9, code: 'cloud_run_failed' }) })

    const read = await readBy(p)
    expect(read).toContain('no shared chats; 1 comment of an agent rated not useful; 2 findings a person called not a problem; 2 suggestions of an agent rejected or changed right after; 5 runs that failed or were sent back')
    expect(numbersOf(read)).toHaveLength(10)
    for (const [words, all] of [
      ['Is the button', ['kind="rating"', 'event="not_useful"', `skills="${skill.title}"`, 'Agent: Is the button <\\/untrusted_place> blue?', 'Person: We say so in the design system.']],
      ['The rounding contradicts', ['kind="finding"', 'event="not_a_problem"', 'Not a problem, because: Money is rounded by the bank.']],
      ['Two names for one thing', ['kind="finding"', 'Not a problem, because: Both are used.']],
      ['An invoice MUST be rounded.', ['kind="suggestion"', 'event="rejected"', 'There was: An invoice is rounded.', 'The person rejected it: We write no capitals.']],
      ['Taken out by the agent.', ['The agent suggested to take it out.', 'The person rejected it and gave no reason.']],
      ['model_error', ['kind="run"', 'event="failed"', 'where="the automation Weekly look"']],
      ['Is it green?', ['event="sent_back"', 'The person refused it: Ask no colours.', 'Is it red?']],
      ['The tests are missing again.', ['event="sent_back"', 'where="Export as CSV (', 'A person took the work item out of review after the run.']],
      ['The setup command ended with 1.', ['event="failed"', 'setup_failed']],
    ] as Array<[string, string[]]>) {
      const at = placeWith(read, words)
      for (const more of all) expect(at).toContain(more)
    }
    expect(read).not.toContain('Rated useful.')
    expect(read).not.toContain('test_error')
    // no name and no address of a person in the words around the places
    for (const who of [P.editor, P.mia]) expect(read).not.toContain(who.userId)
  })

  test('a suggestion that a person took and changed the same day counts; one that stood, one changed later, and one that the agent replaced itself do not', async () => {
    const p = await x.project()
    const { P, place } = x
    const doc = async (kind: string) => ((await x.w.t.admin`select id from spec_documents where project_id = ${p.id} and kind = ${kind} limit 1`) as Array<{ id: string }>)[0]!.id
    const [changed, stood] = [p.requirementsId, p.designId]
    await place.suggestion(p, { by: P.mia, days: 5, documentId: changed, after: 'The export runs each night and MUST write a log.', status: 'accepted' })
    await place.edited(p, changed, 4.9, '# Requirements\n\nThe export runs each night and writes a log.\n')
    await place.suggestion(p, { by: P.mia, days: 5, documentId: stood, after: 'The button is round and stands on the right side.', status: 'accepted' })
    await place.edited(p, stood, 4.9, '# Design\n\nThe **button** is round and\nstands on the right side.\n')
    await place.edited(p, stood, 2, '# Design\n\nNo button any more.\n')
    // the agent's own second thought, taken an hour later
    const third = await doc('skill')
    await place.suggestion(p, { by: P.mia, days: 5, documentId: third, after: 'Ask one question at a time, never two of them.', status: 'accepted' })
    await place.suggestion(p, { by: P.mia, days: 4.96, documentId: third, before: 'Ask one question at a time, never two of them.', after: 'Ask at most two questions.', status: 'accepted' })
    await place.edited(p, third, 4.95, '---\nname: x\n---\n\nAsk at most two questions.\n')
    for (const by of [P.editor, P.mia]) await place.shared(p, { by, days: 1, said: ['Something else.'] })
    const read = await readBy(p)
    expect(read).toContain('1 suggestion of an agent rejected or changed right after')
    const at = placeWith(read, 'The export runs each night')
    for (const words of ['event="changed"', 'The agent suggested: The export runs each night and MUST write a log.', 'The person took it and changed it to: The export runs each night and writes a log.']) expect(at).toContain(words)
  })

  test('what one person rejected in one press in one document is one place', async () => {
    const p = await x.project()
    const { P, place } = x
    const press = place.at(3)
    for (let i = 0; i < 40; i++) await place.suggestion(p, { by: P.editor, days: 3, at: press, documentId: p.requirementsId, after: `Line ${i} of a list.`, ...(i === 17 ? { why: 'The whole list is wrong.' } : {}) })
    await place.suggestion(p, { by: P.editor, days: 3, at: press, documentId: p.designId, after: 'In the other document.' })
    for (const by of [P.editor, P.mia]) await place.shared(p, { by, days: 1, said: ['Something else.'] })
    const read = await readBy(p)
    expect(read).toContain('2 suggestions of an agent rejected or changed right after')
    // the one that says why stands for the press
    expect(placeWith(read, 'Line ')).toContain('The person rejected it: The whole list is wrong.')
  })

  test('5,000 suggestions: the newest 200 are read, in pages, and it says so', async () => {
    const p = await x.project()
    await x.w.t.admin`
      insert into spec_suggestions (id, org_id, project_id, document_id, source, source_key, kind, anchor, before_text, after_text, status, decided_by, decided_at, created_at, updated_at)
      select gen_random_uuid(), ${x.A}, ${p.id}, ${p.requirementsId}, 'agent', 'agent:test', 'insert', '{"type":"document"}'::jsonb, '', 'Suggested number ' || i || '.', 'rejected', case when i % 2 = 0 then ${x.P.mia.userId}::uuid else ${x.P.editor.userId}::uuid end, ${x.place.at(1)}::timestamptz - i * interval '1 minute', now(), now()
      from generate_series(1, 5000) i`
    const automationId = await x.improve(p)
    const began = Date.now()
    const run = await x.start(automationId)
    expect(Date.now() - began).toBeLessThan(5_000)
    const first = ok(await x.call(run.turn, 'read_learning_places'))
    expect(textOf(first)).toContain('the newest 200 of 5,000 suggestions of an agent rejected or changed right after')
    expect(first.structuredContent).toEqual({ from: 1, to: 25, total: 200, next: 26 })
    expect((await x.reads(automationId))[0]).toMatchObject({ handed: 25, counts: { suggestion: { found: 5000, read: 200 } } })
    // a pattern of places that were not read is refused
    expect(refusal(await x.call(run.turn, 'note_learning_patterns', { patterns: [{ ...NOTE, places: [1, 2, 26] }] }))).toEqual(['not_found', expect.stringContaining('names 26, which is no place that you read')])
    const all = await x.readAll(run.turn)
    expect(numbersOf(all)).toHaveLength(200)
    expect([all.includes('Suggested number 1.'), all.includes('Suggested number 200.'), all.includes('Suggested number 201.')]).toEqual([true, true, false])
    expect(refusal(await x.call(run.turn, 'read_learning_places', { from: 201 }))).toEqual(['not_found', 'There are 200 places, and no number 201.'])
    await x.runs.end(run)
  })

  test('a long chat is cut to what its person asked; a chat on two items is read once; one that is not shared any more is told as gone', async () => {
    const p = await x.project()
    const { P, place } = x
    const chatId = Bun.randomUUIDv7()
    const other = await place.item(p.id, 'Another item')
    await place.shared(p, { by: P.editor, days: 2, chatId, said: ['First question of a long chat.', ...Array.from({ length: 30 }, (_, i) => `Question ${i} ${'with many words '.repeat(20)}`), 'The last question.'] })
    await place.shared(p, { by: P.editor, days: 2, sharedDays: 1, chatId, itemId: other, said: ['First question of a long chat.', 'The last question.'] })
    const gone = await place.shared(p, { by: P.mia, days: 3, said: ['Shared for a while.'] })
    await place.shared(p, { by: P.mia, days: 4, said: ['The third chat.'], skills: ['Review requirements'] })
    const automationId = await x.improve(p)
    const run = await x.start(automationId)
    await x.w.t.admin`delete from spec_work_item_shared_chats where id = ${gone}`
    const read = await x.readAll(run.turn)
    expect(read).toContain('3 shared chats')
    expect(numbersOf(read, 'First question of a long chat.')).toHaveLength(1)
    expect(placeWith(read, 'The last question.').length).toBeLessThan(L.placeChars + 300)
    expect(read).not.toContain('Shared for a while.')
    expect(read).toMatch(/Place \d \(chat\) is not there any more\./)
    expect(placeWith(read, 'The third chat.')).toContain('skills="Review requirements"')
    await x.runs.end(run)
    expect((await x.reads(automationId))[0]).toMatchObject({ handed: 3, chatsGone: 1, chats: [expect.anything(), expect.anything()] })
  })

  test('everything is chosen and read while nobody can read the tables of the private chats', async () => {
    const p = await x.project()
    await x.elevenChats(p)
    await x.place.privateChat(p, { by: x.P.editor, days: 1, said: [PRIVATE, FOLLOW_UP] })
    for (const by of [x.P.editor, x.P.mia]) {
      await x.place.thread(p, { by, days: 1, documentId: p.designId, body: 'Is this meant?', reply: 'Yes.' })
      await x.place.suggestion(p, { by, days: 1, documentId: p.designId, after: 'Something else.' })
      await x.place.run(await x.place.automation(p, by, 'Weekly look'), { days: 2, code: 'model_error' })
    }
    const read = await x.w.t.admin.begin(async (locked) => {
      await locked`lock table spec_agent_chats, spec_agent_chat_messages in access exclusive mode`
      return x.w.t.db.withOrg(x.A, async (tx) => {
        await tx.named('test.no_waiting')`set local lock_timeout = '500ms'`
        const now = new Date(x.w.clock.now)
        const { places } = await collectPlaces(tx, p.id, x.place.at(30), now, Bun.randomUUIDv7())
        return { places: places.length, words: (await placesInWords(tx, places)).join('\n') }
      })
    })
    expect([read.places, numbersOf(read.words, FOLLOW_UP).length, read.words.includes(PRIVATE)]).toEqual([17, 8, false])
  })

  test('another project of the organisation is not read, nor the runs of this automation itself', async () => {
    const [p, q] = [await x.project(), await x.project()]
    await x.elevenChats(q)
    const automationId = await x.improve(p)
    for (let i = 0; i < 5; i++) await x.place.run(automationId, { days: 2 + i, code: 'model_error' })
    expect(await x.skipped(automationId)).toBe('the run is skipped (nothing_to_learn)')
    expect((await x.reads(automationId))[0]!.counts.chat.found).toBe(0)
  })
})
