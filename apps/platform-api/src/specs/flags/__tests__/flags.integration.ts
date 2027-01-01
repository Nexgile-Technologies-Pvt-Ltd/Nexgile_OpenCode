/**
 * SOU-2 on PostgreSQL, the co-editing service, the fake GitHub and the agent's tools: a difference between the sources of a page is a flag at
 * its sentence (docs/specs/comments.md#flags).
 *
 * - what `propose_document` takes, and that a flag whose line or whose other place is not what it says refuses the call;
 * - Create: each flag is a comment with its kind at the right words, once, also when it is pressed twice or its program ends in the middle;
 * - they move with their words, and one that a person closed does not come back for the same words and the same source;
 * - deciding: each side, both are right, the same on other pages, who may, two people at once;
 * - who reads what the other side says.
 *
 * Run by `bun run test:platform flags.integration` with TEST_DATABASE_URL.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { ProposedFlags, type FindingKind, type SpecCommentThread } from '@nexgile/platform-client'
import { readByOnly } from '../../../../test/helpers/knowledge-file.ts'
import { agentChatEnvOf } from '../../agent-chat/env.ts'
import { finishFlags } from '../../agent-chat/service.ts'
import { FlagsWorld, GRACE, pageOf, said, type Turn } from './flags-world.ts'

setDefaultTimeout(60_000)

let s: FlagsWorld
beforeAll(async () => {
  s = await FlagsWorld.open()
}, 120_000)
/** Words of the other places: in no audit entry, activity row or log line. */
const SECRET = 'Zitronenfalter'
afterAll(async () => {
  const kept = ((await s.w.t.admin`select details::text as t from audit_events union all select data::text from spec_activity union all select payload::text from jobs`) as Array<{ t: string }>).map((r) => r.t).join('\n')
  const lines = s.w.lines.join('\n')
  await s.close()
  for (const place of [kept, lines]) expect(place).not.toContain(SECRET)
}, 60_000)
beforeEach(() => {
  s.gh.clearFaults()
  s.w.clock.now += 3_601_000
})

const HANDBOOK = 'A customer may cancel an order within 15 minutes after paying. Cards are charged when the order is shipped. Returns are free for 30 days.'
const cancelRule = 'A customer can cancel a paid order within 1 minute.'
const keep = { title: '1 minute, as the code does', change: 'keep', pro: 'Nothing changes' }
const take = { title: '15 minutes, as the handbook says', change: 'replace', text: '15 minutes' }
const flagOf = (fileId: string, over: Record<string, unknown> = {}) => ({
  at: 'REQ-ORD-001', quote: '1 minute', kind: 'contradicts', says: 'The handbook allows it for 15 minutes (page 11).', wrote: 'What the code does: 1 minute.', question: 'How long may a customer cancel?',
  other: { fileId, quote: 'A customer may cancel an order within 15 minutes after paying.' }, answers: [keep, take], recommended: 1, ...over,
})
const shop = async () => {
  const projectId = await s.project()
  return { projectId, fileId: await s.file(projectId, 'Handbook.md', HANDBOOK) }
}
const flagged = (threads: readonly SpecCommentThread[]) => threads.filter((t) => t.kind !== null)
const code = (a: { isError?: boolean; structuredContent?: { code?: string } }) => (a.isError ? a.structuredContent?.code : null)
const proposed = async (turn: Turn, who: 'editor' | 'viewer' | 'outsider' = 'editor') => s.deep.call(s.people[who], 'GET', `${s.org(who === 'outsider' ? s.c.orgB.id : s.orgId)}/agent-chats/${turn.chatId}/messages/${turn.messageId}/proposals/p1/flags`)

describe('what a proposal takes', () => {
  test('a flag of each kind and of each place waits with the page; the card has their number, and only the person of the chat sees them', async () => {
    const { projectId, fileId } = await shop()
    await s.tickets(projectId, 'SHOP', ['Orders are cancelled within 20 minutes, decided on Monday.'])
    const other = await s.page(projectId, 'Paying', pageOf('A card is charged when the order is placed.'), [])
    const turn = await s.turn(projectId)
    const flags = [
      { at: 'REQ-ORD-003', kind: 'missing', says: 'Nobody says who gets the email.', question: 'Who gets the email?', answers: [{ title: 'The customer', change: 'insert', text: ' It goes to the customer.' }, { title: 'Leave it open', change: 'keep' }], quote: 'An email is sent.' },
      flagOf(fileId),
      { at: 'REQ-ORD-001', kind: 'differs', says: 'The code has 1 minute.', question: 'Is the code right?', other: { ...GRACE }, answers: [keep, take], quote: '1 minute' },
      { at: 'REQ-ORD-002', kind: 'twice', says: 'The page Paying says it too.', question: 'Where should it stand?', other: { documentId: other, quote: 'A card is charged when the order is placed.' } },
      { at: 'REQ-ORD-001', kind: 'contradicts', says: 'The ticket allows 20 minutes.', question: 'Does the ticket count?', other: { ticket: 'SHOP-1', quote: 'Orders are cancelled within 20 minutes' }, answers: [keep, { title: '20 minutes', change: 'replace', text: '20 minutes' }], quote: '1 minute' },
      { at: 'Overview', kind: 'unclear', says: 'Order can mean the basket too.', question: 'What is an order?', quote: 'an order', answers: [{ title: 'What was paid', change: 'replace', text: 'a paid order' }, { title: 'Both', change: 'keep' }] },
    ]
    const answer = await s.propose(turn, 'Cancel an order', pageOf(cancelRule, 'A card is charged when the order is placed.', 'An email is sent.'), flags)
    expect([code(answer), said(answer)]).toEqual([null, expect.stringContaining('Its 6 flags stand at their lines once the person creates the page.')])

    const items = ProposedFlags.parse((await proposed(turn)).body).items
    // in the order of the page, with the id that the rule got since the page Paying has the first one
    expect(items.map((f) => [f.anchor, f.kind, f.other?.type ?? null])).toEqual([['#overview', 'unclear', null], ['REQ-ORD-004', 'contradicts', 'file'], ['REQ-ORD-004', 'differs', 'code'], ['REQ-ORD-004', 'contradicts', 'ticket'], ['REQ-ORD-002', 'twice', 'document'], ['REQ-ORD-003', 'missing', null]])
    expect(items[1]).toMatchObject({ says: 'The handbook allows it for 15 minutes (page 11).', wrote: 'What the code does: 1 minute.', recommended: 1, other: { readable: true, name: 'Handbook.md', fileId, quote: 'A customer may cancel an order within 15 minutes after paying.' }, answers: [{ title: keep.title, change: 'keep', pro: 'Nothing changes' }, { title: take.title, change: 'replace', text: '15 minutes', side: 'here' }] })
    expect(items[2]!.other).toMatchObject({ name: 'cancel.ts', code: { repository: 'octo-org/alpha', path: GRACE.path, line: 2, endLine: 2 } })
    expect(items[3]!.other).toMatchObject({ name: 'SHOP-1', ticket: { key: 'SHOP-1', comment: null } })
    expect((await proposed(turn, 'viewer')).status).toBe(404)
    expect((await proposed(turn, 'outsider')).status).toBe(404)

    // the chat itself has the numbers and not the words
    await s.ends(turn)
    const chat = await s.deep.call(s.people.editor, 'GET', `${s.org()}/agent-chats/${turn.chatId}`)
    expect(chat.body.messages[0].proposals[0]).toMatchObject({ flagCounts: { contradicts: 2, missing: 1, unclear: 1, twice: 1, differs: 1 } })
    expect(JSON.stringify(chat.body)).not.toContain('The handbook allows it')
  })

  test('words that are named in the answer that changes them are those of the flag (WHL-3)', async () => {
    const { projectId, fileId } = await shop()
    const turn = await s.turn(projectId)
    const answer = await s.propose(turn, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId, { quote: undefined, answers: [keep, { ...take, quote: '1 minute' }] })])
    expect([code(answer), said(answer)]).toEqual([null, expect.stringContaining('Its flag stands at its line')])
    const { documentId } = await s.create(turn, 'p1')
    const [thread] = flagged(await s.threads(documentId))
    expect(thread!.anchor).toMatchObject({ quote: { exact: '1 minute' } })
    // they have to stand there, wherever they are named
    const wrong = await s.propose(await s.turn(projectId), 'Cancel an order twice', pageOf(cancelRule), [flagOf(fileId, { quote: undefined, answers: [keep, { ...take, quote: '2 minutes' }] })])
    expect([code(wrong), said(wrong)]).toEqual(['source_refused', expect.stringContaining('quote is not in REQ-ORD-')])
  })

  test('words that a rule says are flagged at the rule, not over the section it stands in; a heading without such words may have one', async () => {
    const { projectId, fileId } = await shop()
    const turn = await s.turn(projectId)
    const wide = await s.propose(turn, 'Cancel an order', pageOf(cancelRule, 'An email is sent.'), [flagOf(fileId, { at: '#requirements' })])
    expect([code(wide), said(wide)]).toEqual(['source_refused', expect.stringMatching(/#requirements is a heading: name the rule that says these words, REQ-ORD-001\./)])
    const whole = await s.propose(turn, 'Cancel an order', pageOf(cancelRule, 'An email is sent.'), [flagOf(fileId, { kind: 'missing', at: '#requirements', quote: undefined, other: undefined, answers: undefined, recommended: undefined, question: 'What about an order that is paid twice?' })])
    expect([code(whole), said(whole)]).toEqual([null, expect.stringContaining('Its flag stands at its line')])
  })

  test('a piece that comes again with its questions: each stands there once, in its new words, and those of the other pieces stay (WHL-7)', async () => {
    const { projectId, fileId } = await shop()
    const turn = await s.turn(projectId)
    const piece = (...criteria: string[]) => `## Requirements\n\n### REQ-ORD-001: Cancel an order\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
    const cancel = 'WHEN a customer cancels within 1 minute THEN THE shop SHALL give the money back.'
    const told = 'WHEN an order is cancelled THEN THE shop SHALL tell the customer.'
    const who = { at: 'AC-ORD-001.2', kind: 'missing', says: 'Nobody says how the customer is told.', question: 'How is the customer told?' }
    const first = await s.propose(turn, 'Cancel an order', piece(cancel, told), [flagOf(fileId, { at: 'AC-ORD-001.1' }), who])
    expect([code(first), said(first)]).toEqual([null, expect.stringContaining('Its 2 flags')])
    const again = await s.propose(turn, 'Cancel an order', piece(cancel, told, 'IF the order is shipped THEN THE shop SHALL refuse.'), [
      flagOf(fileId, { at: 'AC-ORD-001.1', question: 'How long may  a customer cancel?', says: 'The handbook has 15 minutes.' }),
      { at: 'AC-ORD-001.3', kind: 'missing', says: 'Nobody says what is shipped.', question: 'When is an order shipped?' },
    ], undefined, { goesOn: true })
    expect(code(again)).toBe(null)
    const items = ProposedFlags.parse((await proposed(turn)).body).items
    expect(items.map((f) => [f.anchor, f.question, f.says])).toEqual([
      ['AC-ORD-001.1', 'How long may  a customer cancel?', 'The handbook has 15 minutes.'],
      ['AC-ORD-001.2', 'How is the customer told?', 'Nobody says how the customer is told.'],
      ['AC-ORD-001.3', 'When is an order shipped?', 'Nobody says what is shipped.'],
    ])
    // what a person decided meanwhile stays decided, and is not asked anew
    const settled = { as: 'nothing', text: null, why: null, by: s.people.editor.userId, at: new Date(s.w.clock.now).toISOString(), line: told, wrote: null, was: { quote: null, answers: [], recommended: null } }
    await s.w.t.admin`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{0,flags,1,settled}', ${JSON.stringify(settled)}::text::jsonb) where id = ${turn.messageId}`
    expect(code(await s.propose(turn, 'Cancel an order', piece(cancel, told, 'IF the order is shipped THEN THE shop SHALL refuse.'), [{ ...who, question: 'How is  the customer told?' }, who], undefined, { goesOn: true }))).toBe(null)
    const [row] = await s.w.t.admin<Array<{ flags: Array<{ question: string; settled?: { as: string } }> }>>`select proposals -> 0 -> 'flags' as flags from spec_agent_chat_messages where id = ${turn.messageId}`
    expect(row!.flags.filter((f) => f.question.startsWith('How is')).map((f) => [f.question, f.settled?.as])).toEqual([['How is the customer told?', 'nothing']])
  })

  test('what does not hold refuses the page and names each; nothing is kept', async () => {
    const { projectId, fileId } = await shop()
    const turn = await s.turn(projectId)
    const page = pageOf(cancelRule, 'An email is sent.')
    const wrong = [
      flagOf(fileId, { at: 'REQ-ORD-009' }),
      flagOf(fileId, { quote: '2 minutes' }),
      flagOf(fileId, { other: { fileId, quote: 'within 16 minutes after paying' } }),
      flagOf(fileId, { other: { fileId: Bun.randomUUIDv7(), quote: 'x' } }),
      flagOf(fileId, { other: { ...GRACE, quote: 'const graceMinutes = 15' } }),
      flagOf(fileId, { other: { path: GRACE.path, line: 2 } }),
      flagOf(fileId, { other: { documentId: Bun.randomUUIDv7(), quote: 'x' } }),
      flagOf(fileId, { other: { ticket: 'NONE-1', quote: 'x' } }),
    ]
    const answer = await s.propose(turn, 'Cancel an order', page, [flagOf(fileId), ...wrong])
    expect(code(answer)).toBe('source_refused')
    expect(answer.structuredContent.details.flags.map((f: { index: number }) => f.index)).toEqual([1, 2, 3, 4, 5, 6, 7, 8])
    const text = said(answer)
    expect(text).toContain('8 flags were refused')
    expect(text).toContain('flags[1] (REQ-ORD-009, “How long may a customer cancel?”): the text has no REQ-ORD-009')
    expect(text).toContain('flags[2] (REQ-ORD-001, “How long may a customer cancel?”): quote is not in REQ-ORD-001')
    expect(text).toContain('and 2 more (details.flags)')
    expect(text).not.toContain('graceMinutes = 1')
    expect((await proposed(turn)).status).toBe(404)

    // what the schema says already
    for (const [over, words] of [
      [{ answers: [keep] }, 'at least 2'],
      [{ other: undefined }, 'contradicts is about two places'],
      [{ recommended: 2 }, 'is not one of answers'],
      [{ quote: undefined }, 'changes words: name them in quote, beside answers and not in one of them'],
      [{ answers: [keep, { ...take, quote: 'other words' }] }, 'names other words than quote'],
      [{ answers: [keep, { ...take, side: 'there' }] }, 'there needs other with a documentId'],
      [{ kind: 'wrong' }, 'kind'],
    ] as const) {
      const refused = await s.propose(turn, 'Cancel an order', page, [flagOf(fileId, over)])
      expect([code(refused), said(refused)]).toEqual(['invalid_input', expect.stringContaining(words)])
    }
    // no key in a flag, and a note has none
    const secret = await s.propose(turn, 'Cancel an order', page, [flagOf(fileId, { says: `The key is ghp_${'a1B2c3D4e5F6'.repeat(3)}` })])
    expect(code(secret)).toBe('secret_found')
    expect(code(await s.propose(turn, 'Note', 'Text.', [flagOf(fileId)], undefined, { type: 'note' }))).toBe('invalid_input')
    // lines that a rule of the same call rests on do not have to be copied twice
    const evidence = [{ rule: 'REQ-ORD-001', path: GRACE.path, lineFrom: 1, lineTo: 3, quote: 'export function mayCancel(order: Order, now: Date): boolean {\n  const graceMinutes = 1\n  return minutesBetween(order.paidAt, now) <= graceMinutes' }]
    const good = await s.propose(turn, 'Cancel an order', page, [flagOf(fileId, { kind: 'differs', other: { path: GRACE.path, line: 2 } })], undefined, { evidence })
    expect([code(good), said(good)]).toEqual([null, expect.stringContaining('Its flag stands at its line')])
  })

  test('with the switch off the page is taken without its flags, and nothing of them is there', async () => {
    const { projectId, fileId } = await shop()
    const turn = await s.turn(projectId)
    const answer = await s.propose(turn, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId, { quote: 'not there at all' })], s.w)
    expect([code(answer), said(answer)]).toEqual([null, expect.stringContaining('Its flags were not kept: they are turned off for now.')])
    const { documentId, applied } = await s.create(turn, 'p1', s.w)
    expect(applied).not.toHaveProperty('flags')
    expect(await s.threads(documentId)).toEqual([])
    const off = await s.w.call(s.people.editor, 'GET', `${s.org()}/agent-chats/${turn.chatId}/messages/${turn.messageId}/proposals/p1/flags`)
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
  })
})

describe('from the proposal to the page', () => {
  test('40 flags stand at the right words of 40 criteria, wait or not, and move with them', async () => {
    const { projectId, fileId } = await shop()
    // two criteria begin alike, and the same words stand in many of them
    const rules = Array.from({ length: 40 }, (_, i) => `Step ${i + 1} of an order takes ${i + 1} minutes, and step ${i + 1} is **never** done twice.`)
    const kinds: FindingKind[] = ['contradicts', 'missing', 'unclear', 'twice', 'differs']
    const id = (i: number) => `REQ-ORD-${String(i + 1).padStart(3, '0')}`
    const flags = rules.map((_, i) => flagOf(fileId, { at: id(i), kind: kinds[i % 5], quote: i % 3 === 0 ? `${i + 1} minutes` : i % 3 === 1 ? `step ${i + 1} is never done` : undefined, answers: i % 3 === 2 ? [keep, { ...keep, title: 'Ask the shop' }] : [keep, take], question: `What about step ${i + 1}?` }))
    const documentId = await s.page(projectId, 'The steps of an order', pageOf(...rules), flags.toReversed(), false)
    const threads = flagged(await s.threads(documentId))
    expect(threads).toHaveLength(40)
    const words = (i: number) => (i % 3 === 0 ? `${i + 1} minutes` : i % 3 === 1 ? `step ${i + 1} is never done` : `${id(i)}: ${rules[i]!.replaceAll('**', '')}`)
    const atWords = async () => {
      const wrong: string[] = []
      for (const t of threads) {
        const i = Number(/step (\d+)\?/.exec(t.comments[0]!.body)![1]) - 1
        const at = await s.standsAt(documentId, t)
        if (at !== words(i) || t.kind !== kinds[i % 5]) wrong.push(`${i + 1}: ${at}`)
      }
      return wrong
    }
    expect(await atWords()).toEqual([])
    // accepted, with a new first criterion, and with the last one moved to the top
    const pending = (await s.w.t.admin`select id from spec_suggestions where document_id = ${documentId} and status = 'pending' order by created_at, id`) as Array<{ id: string }>
    await s.accept(pending.map((p) => p.id))
    expect(await atWords()).toEqual([])
    await s.edit(documentId, (md) => md.replace(`- ${id(0)}:`, `- REQ-ORD-099: A new first one.\n- ${id(0)}:`).replace('What people do with an order.', 'What everybody does with an order, in this order.'))
    expect(await atWords()).toEqual([])
    // the counts are those of every finding
    const counts = await s.deep.call(s.people.viewer, 'GET', `${s.org()}/spec-projects/${projectId}/comment-counts`)
    expect(counts.body.documents.find((d: { documentId: string }) => d.documentId === documentId).counts).toEqual({ contradicts: 8, missing: 8, unclear: 8, twice: 8, differs: 8 })
  })

  test('pressing Create twice, or an end in the middle, makes each flag once; what is missing is made later', async () => {
    const { projectId, fileId } = await shop()
    const turn = await s.turn(projectId)
    const flags = [flagOf(fileId), flagOf(fileId, { at: 'REQ-ORD-002', quote: 'email', kind: 'unclear', question: 'To whom?' }), flagOf(fileId, { at: 'REQ-ORD-003', quote: undefined, answers: undefined, recommended: undefined, kind: 'missing', question: 'What else?', other: undefined })]
    expect(code(await s.propose(turn, 'Cancel an order', pageOf(cancelRule, 'An email is sent.', 'It ends.'), flags))).toBeNull()
    await s.ends(turn)
    const both = await Promise.all([s.apply(turn), s.apply(turn)])
    expect(both.map((r) => r.status).toSorted()[0]).toBe(200)
    const made = both.find((r) => r.status === 200)!.body.proposal.applied
    const documentId = made.created.id as string
    expect(made.flags).toEqual({ made: 3, known: 0, waiting: 0 })
    expect(flagged(await s.threads(documentId))).toHaveLength(3)

    // as if the program had ended after the first one
    const env = { ...agentChatEnvOf(s.deep.deps), now: () => s.w.clock.now }
    await s.w.t.admin`delete from spec_comment_threads where document_id = ${documentId} and raised_from <> ${`${turn.messageId}:p1:0`}`
    await s.w.t.admin`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{0,applied}', (proposals #> '{0,applied}') - 'flags') where id = ${turn.messageId}`
    expect(flagged(await s.threads(documentId))).toHaveLength(1)
    expect(await finishFlags(env, s.orgId, turn.messageId, 'p1')).toBe(true)
    expect(flagged(await s.threads(documentId)).map((t) => t.comments[0]!.body).toSorted()).toEqual(['How long may a customer cancel?', 'To whom?', 'What else?'])
    // and once more: nothing changes
    expect(await finishFlags(env, s.orgId, turn.messageId, 'p1')).toBe(true)
    expect(flagged(await s.threads(documentId))).toHaveLength(3)
    // nothing was accepted or decided by it
    expect(((await s.w.t.admin`select count(*)::int as n from spec_suggestions where document_id = ${documentId} and status <> 'pending'`) as Array<{ n: number }>)[0]!.n).toBe(0)
    expect(((await s.w.t.admin`select count(*)::int as n from jobs where kind = 'specs.flags.raise' and payload->>'messageId' = ${turn.messageId}`) as Array<{ n: number }>)[0]!.n).toBe(1)
  })

  test('whatever the other place is, a flag becomes a comment at its words: a ticket, a page, the code, a file of the chat (WLK-2)', async () => {
    const { projectId, fileId } = await shop()
    await s.tickets(projectId, 'SHOP', ['Orders are cancelled within 20 minutes, decided on Monday.'])
    const other = await s.page(projectId, 'Paying', pageOf('A card is charged when the order is placed.'), [])
    const turn = await s.turn(projectId)
    const flags = [
      flagOf(fileId, { question: 'What does the ticket mean?', other: { ticket: 'SHOP-1', quote: 'Orders are cancelled within 20 minutes' } }),
      flagOf(fileId, { question: 'Which page counts?', other: { documentId: other, quote: 'A card is charged when the order is placed.' } }),
      flagOf(fileId, { question: 'Is the code right?', other: { ...GRACE } }),
      flagOf(fileId, { question: 'What do the notes say?' }),
    ]
    expect(code(await s.propose(turn, 'Cancel an order', pageOf(cancelRule), flags))).toBeNull()
    const notes = { type: 'attachment', refId: Bun.randomUUIDv7(), name: 'notes.txt', quote: 'Fifteen minutes, said Kim.' }
    await s.w.t.admin`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{0,flags,3,other}', ${notes}::jsonb) where id = ${turn.messageId}`
    const { documentId, applied } = await s.create(turn)
    expect(applied.flags).toEqual({ made: 4, known: 0, waiting: 0 })
    const made = flagged(await s.threads(documentId))
    expect(made.map((t) => [t.comments[0]!.body, t.other?.type ?? null]).toSorted()).toEqual([['Is the code right?', 'code'], ['What do the notes say?', 'attachment'], ['What does the ticket mean?', 'ticket'], ['Which page counts?', 'document']])
  })

  test('the page is made and its flags fail: the card says so, and the next try makes them', async () => {
    const { projectId, fileId } = await shop()
    const turn = await s.turn(projectId)
    expect(code(await s.propose(turn, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId)]))).toBeNull()
    await s.w.t.admin`alter table spec_comment_threads add constraint no_flags check (flag is null) not valid`
    let documentId = ''
    try {
      const made = await s.create(turn)
      documentId = made.documentId
      expect(made.applied.withText).toBe(true)
      expect(made.applied.flags).toEqual({ made: 0, known: 0, waiting: 1 })
      expect(await finishFlags({ ...agentChatEnvOf(s.deep.deps), now: () => s.w.clock.now }, s.orgId, turn.messageId, 'p1')).toBe(false)
    } finally {
      await s.w.t.admin`alter table spec_comment_threads drop constraint no_flags`
    }
    expect(await finishFlags({ ...agentChatEnvOf(s.deep.deps), now: () => s.w.clock.now }, s.orgId, turn.messageId, 'p1')).toBe(true)
    expect(flagged(await s.threads(documentId))).toHaveLength(1)
    const chat = await s.deep.call(s.people.editor, 'GET', `${s.org()}/agent-chats/${turn.chatId}`)
    expect(chat.body.messages[0].proposals[0].applied.flags).toEqual({ made: 1, known: 0, waiting: 0 })
  })

  test('the pages that wait name the question of a flag and nothing of the other place; what a person changed before Create keeps its flags', async () => {
    const { projectId } = await shop()
    const fileId = await s.file(projectId, 'Wages.md', `A customer may cancel an order within 15 minutes, says ${SECRET}.`)
    const turn = await s.turn(projectId)
    const flags = [flagOf(fileId, { says: `The file says 15 minutes, says ${SECRET}.`, other: { fileId, quote: `within 15 minutes, says ${SECRET}` } }), { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says to whom.', question: 'Who gets the email?' }, { at: 'REQ-ORD-003', kind: 'missing', says: 'Nobody says when.', question: 'When does it end?' }]
    expect(code(await s.propose(turn, 'Cancel an order', pageOf(cancelRule, 'An email is sent.', 'It ends.'), flags))).toBeNull()
    await s.ends(turn)
    const list = await s.deep.call(s.people.editor, 'GET', `${s.org()}/agent-chats/${turn.chatId}/pages`)
    expect([list.status, list.body.items[0].flags, list.body.items[0].flag]).toEqual([200, expect.any(Number), { kind: 'contradicts', reason: 'said', anchor: 'REQ-ORD-001', text: 'How long may a customer cancel?' }])
    const read = await s.deep.call(s.people.editor, 'GET', `${s.org()}/agent-chats/${turn.chatId}/messages/${turn.messageId}/pages/p1`)
    expect(read.body.flags.filter((f: { reason: string }) => f.reason === 'said').map((f: { text: string }) => f.text)).toEqual(['How long may a customer cancel?', 'Who gets the email?', 'When does it end?'])
    expect(JSON.stringify([list.body, read.body])).not.toContain(SECRET)
    // the first line has other words, and the last one is left out
    const text = (read.body.markdown as string).replace('A customer can cancel a paid order within 1 minute.', 'Everybody can cancel a paid order within 1 minute.').replace(/^.*It ends\.\n?/m, '')
    const made = await s.deep.call(s.people.editor, 'POST', `${s.org()}/agent-chats/${turn.chatId}/messages/${turn.messageId}/apply`, { proposalId: 'p1', text })
    expect([made.status, made.body.proposal.applied.flags]).toEqual([200, { made: 3, known: 0, waiting: 0 }])
    const documentId = made.body.proposal.applied.created.id as string
    const at = await Promise.all((await s.threads(documentId)).map(async (t) => [t.comments[0]!.body, await s.standsAt(documentId, t)] as const))
    expect(Object.fromEntries(at)).toEqual({ 'How long may a customer cancel?': '1 minute', 'Who gets the email?': 'REQ-ORD-002: An email is sent.', 'When does it end?': null })
  })

  test('the same question about one line stands there once, whatever words of the line each names; another one with other numbers stands beside it (WLK-2)', async () => {
    const { projectId, fileId } = await shop()
    s.w.clock.now += 3_601_000
    const turn = await s.turn(projectId)
    const flags = [
      flagOf(fileId, { quote: undefined, question: 'How long may a customer cancel a paid order: 1 minute or 15 minutes?', answers: [keep, { ...take, quote: '1 minute' }] }),
      flagOf(fileId, { question: 'May a customer cancel a paid order for 1 minute (code) or for 15 minutes (page 11)?' }),
      flagOf(fileId, { question: 'How long may a customer cancel a paid order: 1 minute or 2 days?' }),
    ]
    expect(code(await s.propose(turn, 'Cancel an order', pageOf(cancelRule), flags))).toBeNull()
    const { documentId, applied } = await s.create(turn)
    expect(applied.flags).toEqual({ made: 2, known: 1, waiting: 0 })
    expect(flagged(await s.threads(documentId)).map((t) => t.comments[0]!.body).toSorted()).toEqual([flags[2]!.question, flags[0]!.question].toSorted())
  })

  test('a flag that somebody closed does not come back for the same words and the same source; other words do', async () => {
    const { projectId, fileId } = await shop()
    const first = await s.page(projectId, 'Cancel an order', pageOf(cancelRule, 'An email is sent.'), [flagOf(fileId), { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says to whom.', question: 'Who gets the email?' }])
    const [a, b] = flagged(await s.threads(first))
    expect((await s.decide('editor', first, a!, 0, { reason: 'The handbook is old.' }))[0]).toMatchObject({ state: 'kept' })
    expect((await s.deep.call(s.people.editor, 'POST', `${s.org()}/comment-threads/${b!.id}/resolve`, {})).status).toBe(200)

    // the second run over the same shop
    s.w.clock.now += 3_601_000
    const turn = await s.turn(projectId)
    const again = [
      flagOf(fileId, { question: 'Is it 1 minute or 15?' }),
      { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says to whom it goes.', question: 'Who gets this email?' },
      // another question about the same line, and another source of the first one
      { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says when.', question: 'How soon does it go out?' },
      { ...flagOf(fileId), kind: 'differs', other: { ...GRACE }, question: 'Is the code right?' },
    ]
    expect(code(await s.propose(turn, 'Cancel an order again', pageOf(cancelRule, 'An email is sent.'), again))).toBeNull()
    const { documentId, applied } = await s.create(turn)
    expect(applied.flags).toEqual({ made: 2, known: 2, waiting: 0 })
    expect(flagged(await s.threads(documentId)).map((t) => t.comments[0]!.body).toSorted()).toEqual(['How soon does it go out?', 'Is the code right?'])
    // when the words of the line changed, it is a new question
    const third = await s.page(projectId, 'Cancel an order, third', pageOf('A customer can cancel a paid order within 1 minute, by email.'), [flagOf(fileId)])
    expect(flagged(await s.threads(third))).toHaveLength(1)
  })
})

describe('decided before the page was there (WHL-4)', () => {
  const decided = (over: Record<string, unknown>) => ({ as: 'keep', text: '1 minute, as the code does', why: 'The shop team said so.', by: s.people.admin.userId, at: new Date(s.w.clock.now).toISOString(), line: '1 minute', wrote: null, was: { quote: '1 minute', answers: [], recommended: null }, ...over })
  /** A page whose one flag somebody decided while it waited, and then created and accepted. */
  async function created(projectId: string, fileId: string, title: string, settled: Record<string, unknown>) {
    s.w.clock.now += 3_601_000
    const turn = await s.turn(projectId)
    expect(code(await s.propose(turn, title, pageOf(cancelRule), [flagOf(fileId)]))).toBeNull()
    await s.w.t.admin`update spec_agent_chat_messages set proposals = jsonb_set(proposals, '{0,flags,0,settled}', ${JSON.stringify(decided(settled))}::text::jsonb) where id = ${turn.messageId}`
    const { documentId, suggestionIds, applied } = await s.create(turn)
    await s.accept(suggestionIds)
    return { documentId, applied, thread: flagged(await s.threads(documentId))[0]! }
  }

  test('its comment is closed, with who decided it and why, and can be opened again', async () => {
    const { projectId, fileId } = await shop()
    const { documentId, applied, thread } = await created(projectId, fileId, 'Cancel an order', {})
    expect(applied.flags).toMatchObject({ made: 1, known: 0 })
    expect(thread).toMatchObject({ status: 'resolved', flag: { kept: true } })
    const [question, answer, ...more] = thread.comments
    expect(more).toEqual([])
    expect(question!.body).toBe('How long may a customer cancel?')
    expect(answer).toMatchObject({ body: '1 minute, as the code does\n\nThe shop team said so.', authorUserId: s.people.admin.userId })
    expect(await s.markdown(documentId)).toContain('within 1 minute.')
    expect((await s.deep.call(s.people.editor, 'POST', `${s.org()}/comment-threads/${thread.id}/reopen`, {})).status).toBe(200)
    expect(flagged(await s.threads(documentId))[0]).toMatchObject({ status: 'open', flag: { kept: false } })
  })

  test('own words that the text does not say yet: the flag is open with them; other words that are in it, and nothing to decide: closed', async () => {
    const { projectId, fileId } = await shop()
    const words = await created(projectId, fileId, 'Cancel, in words', { as: 'words', text: 'Until it is packed', why: null })
    expect(words.thread).toMatchObject({ status: 'open', flag: { kept: false } })
    expect(words.thread.comments.map((c) => c.body)).toEqual(['How long may a customer cancel?', 'Until it is packed'])
    const written = await created(projectId, fileId, 'Cancel, written', { as: 'written', text: '15 minutes', why: null })
    expect(written.thread).toMatchObject({ status: 'resolved', flag: { kept: false } })
    const nothing = await created(projectId, fileId, 'Cancel, nothing', { as: 'nothing', text: null, why: null })
    expect(nothing.thread).toMatchObject({ status: 'resolved', resolvedBy: s.people.admin.userId, flag: { kept: false } })
    expect(nothing.thread.comments).toHaveLength(1)
  })

  test('somebody who is not in the organisation any more is not its author', async () => {
    const { projectId, fileId } = await shop()
    const { thread } = await created(projectId, fileId, 'Cancel, long ago', { by: Bun.randomUUIDv7() })
    expect(thread.status).toBe('resolved')
    expect(thread.comments[1]).toMatchObject({ authorUserId: s.people.editor.userId })
  })
})

describe('deciding', () => {
  test('the other side: the text changes, the flag is settled, the reason stands with it; taking it back opens it again', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId)])
    const [t] = flagged(await s.threads(documentId))
    expect(t).toMatchObject({ kind: 'contradicts', status: 'open', flag: { says: 'The handbook allows it for 15 minutes (page 11).', wrote: 'What the code does: 1 minute.', kept: false, alsoOn: [], question: { text: 'How long may a customer cancel?', recommended: 1 } } })
    const [item] = await s.decide('editor', documentId, t!, 1, { accept: true, reason: 'The shop team agreed on Monday.' })
    expect(item).toMatchObject({ threadId: t!.id, state: 'accepted', documentId })
    expect(await s.markdown(documentId)).toContain('A customer can cancel a paid order within 15 minutes.')
    const [after] = flagged(await s.threads(documentId))
    expect(after).toMatchObject({ status: 'resolved', flag: { kept: false } })
    expect(after!.comments.some((c) => c.body === 'The shop team agreed on Monday.')).toBe(true)
    // pressed again, by somebody whose page is old
    expect((await s.decide('admin', documentId, t!, 0))[0]).toMatchObject({ state: 'refused', reason: 'settled' })
    expect((await s.deep.call(s.people.editor, 'POST', `${s.org()}/documents/${documentId}/comment-threads/take-back`, { suggestionIds: [item!.suggestionId] })).status).toBe(200)
    expect(await s.markdown(documentId)).toContain('within 1 minute.')
    expect(flagged(await s.threads(documentId))[0]!.status).toBe('open')
  })

  test('an answer that adds a whole criterion makes it one of its own, after the line of the flag or the last one of its requirement (DPH-4)', async () => {
    const projectId = await s.project()
    const page = '## Overview\n\nLending of tools.\n\n## Requirements\n\n### REQ-LND-001: Lend a tool\n\n**User Story:** As a neighbour, I want to lend a tool, so that I need not buy it.\n\n#### Acceptance Criteria\n\n1. WHEN a neighbour asks for a tool THEN THE product SHALL reserve it.\n2. IF the tool is lent already THEN THE product SHALL show the day it comes back.\n'
    const open = (over: Record<string, unknown>) => ({ kind: 'missing', says: 'Nobody says it.', ...over })
    const adds = (text: string) => ({ title: 'Yes', change: 'insert', text })
    const no = { title: 'No', change: 'keep' }
    const turn = await s.turn(projectId)
    const answer = await s.propose(turn, 'Lend a tool', page, [
      open({ at: 'AC-LND-001.1', question: 'Is it told by email?', answers: [adds('2. WHEN a tool is reserved THEN THE product SHALL send an email to its owner.'), no] }),
      open({ at: 'REQ-LND-001', question: 'May it be given back early?', answers: [adds('WHEN a neighbour gives a tool back early THEN THE product SHALL offer it again.'), no] }),
      open({ at: 'AC-LND-001.2', question: 'Which day?', answers: [adds('The day is one of the calendar.'), no] }),
    ])
    expect([code(answer), said(answer)]).toEqual([null, expect.stringContaining('Its 3 flags stand at their lines')])
    const { documentId } = await s.create(turn, 'p1')
    const threads = flagged(await s.threads(documentId))
    const at = (question: string) => threads.find((t) => t.flag!.question!.text === question)!
    expect(at('May it be given back early?').anchor).toMatchObject({ quote: { exact: expect.stringContaining('IF the tool is lent already') } })
    for (const question of ['Is it told by email?', 'May it be given back early?', 'Which day?']) expect((await s.decide('editor', documentId, at(question), 0, { accept: true }))[0]).toMatchObject({ state: 'accepted' })
    const criteria = (await s.markdown(documentId)).split('\n').filter((line) => /^\d+\. /.test(line))
    expect(criteria.map((line) => line.replace(/^\d+\. /, '')).toSorted()).toEqual([
      'IF the tool is lent already THEN THE product SHALL show the day it comes back. The day is one of the calendar.',
      'WHEN a neighbour asks for a tool THEN THE product SHALL reserve it.',
      'WHEN a neighbour gives a tool back early THEN THE product SHALL offer it again.',
      'WHEN a tool is reserved THEN THE product SHALL send an email to its owner.',
    ])
    expect(new Set(criteria.map((line) => line.split('.')[0])).size).toBe(4)
    // over a heading nobody sees where the new words would go
    const wide = await s.propose(await s.turn(projectId), 'Lend a tool twice', page.replaceAll('LND-001', 'LND-007'), [open({ at: 'Overview', question: 'Is it told?', answers: [adds('It is told by email.'), no] })])
    expect([code(wide), said(wide)]).toEqual(['source_refused', expect.stringContaining('its answers add words, and #overview is a heading: name in at the criterion that they follow')])
  })

  test('both are right: the text stays, the flag is settled with the reason, and it can be opened again', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId)])
    const [t] = flagged(await s.threads(documentId))
    const before = await s.markdown(documentId)
    // two people at the same moment: one of them counts, and the other one is told what holds
    const both = await Promise.all([s.decide('editor', documentId, t!, 0, { reason: 'Both are right: the shop has two kinds of orders.' }), s.decide('admin', documentId, t!, 0, { reason: 'It is fine.' })])
    expect(both.flat().every((i) => i.state === 'kept' || i.reason === 'settled')).toBe(true)
    expect(await s.markdown(documentId)).toBe(before)
    const [after] = flagged(await s.threads(documentId))
    expect(after).toMatchObject({ status: 'resolved', flag: { kept: true } })
    expect(after!.comments).toHaveLength(2)
    expect((await s.deep.call(s.people.editor, 'POST', `${s.org()}/comment-threads/${t!.id}/reopen`, {})).status).toBe(200)
    expect(flagged(await s.threads(documentId))[0]).toMatchObject({ status: 'open', flag: { kept: false } })
  })

  test('the same difference on three pages: one decision, three places; a page without such an answer stays open', async () => {
    const { projectId, fileId } = await shop()
    const pages: string[] = []
    for (const [title, rule, over] of [
      ['Cancel an order', cancelRule, {}],
      ['Refunds', 'Money comes back when an order was cancelled within 1 minute.', {}],
      ['Emails', 'Within 1 minute of paying, the email has a button to cancel.', { answers: [{ ...keep, title: 'Leave it at 1 minute' }, { ...take, title: '15 minutes, as the handbook has it' }] }],
      ['Help', 'After 1 minute nobody can cancel.', { answers: [{ title: 'Hide the page', change: 'delete' }, { title: 'Rewrite it', change: 'replace', text: 'some time' }] }],
    ] as const) pages.push(await s.page(projectId, title, pageOf(rule), [flagOf(fileId, { ...over, quote: '1 minute' })]))
    const flags = await Promise.all(pages.map(async (d) => flagged(await s.threads(d))[0]!))
    const alsoOn = flags[0]!.flag!.alsoOn
    expect(alsoOn.every((o) => o.quote.length > 0 && o.quote.length <= 120)).toBe(true)
    expect(alsoOn.map((o) => [o.documentId, o.name]).toSorted()).toEqual([[pages[1], 'Refunds'], [pages[2], 'Emails'], [pages[3], 'Help']].toSorted() as string[][])
    const items = await s.decide('editor', pages[0]!, flags[0]!, 1, { accept: true, also: alsoOn.map((o) => o.threadId), reason: 'As the handbook says.' })
    expect(items[0]).toMatchObject({ threadId: flags[0]!.id, state: 'accepted' })
    expect(Object.fromEntries(items.slice(1).map((i) => [i.threadId, i.reason ?? i.state]))).toEqual({ [flags[1]!.id]: 'accepted', [flags[2]!.id]: 'accepted', [flags[3]!.id]: 'no_such_answer' })
    expect(await s.markdown(pages[1]!)).toContain('cancelled within 15 minutes.')
    expect(await s.markdown(pages[2]!)).toContain('Within 15 minutes of paying')
    expect(await s.markdown(pages[3]!)).toContain('After 1 minute nobody can cancel.')
    expect((await Promise.all(pages.map(async (d) => flagged(await s.threads(d))[0]!.status)))).toEqual(['resolved', 'resolved', 'resolved', 'open'])
    // a flag of another project, or about another place, is not decided along with it
    const other = await shop()
    const far = await s.page(other.projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(other.fileId)])
    const open = flagged(await s.threads(pages[3]!))[0]!
    expect((await s.decide('editor', pages[3]!, open, 1, { also: [flagged(await s.threads(far))[0]!.id] })).slice(1)).toEqual([expect.objectContaining({ state: 'refused', reason: 'gone' })])
  })

  test('the change of the other page: the flag is settled there, and this text stays', async () => {
    const { projectId } = await shop()
    const there = await s.page(projectId, 'Paying', pageOf('A card is charged when the order is placed.'), [])
    const flag = { at: 'REQ-ORD-001', kind: 'contradicts', says: 'The page Paying charges it earlier.', question: 'When is the card charged?', quote: 'when the order is shipped', other: { documentId: there, quote: 'when the order is placed' }, answers: [{ title: 'When it is placed', change: 'replace', text: 'when the order is placed' }, { title: 'When it is shipped', change: 'replace', side: 'there', text: 'when the order is shipped' }] }
    const here = await s.page(projectId, 'Shipping', pageOf('The card is charged when the order is shipped.'), [flag])
    const [t] = flagged(await s.threads(here))
    expect((await s.decide('editor', here, t!, 1, { accept: true }))[0]).toMatchObject({ state: 'accepted', documentId: there })
    expect(await s.markdown(there)).toContain('A card is charged when the order is shipped.')
    expect(await s.markdown(here)).toContain('The card is charged when the order is shipped.')
    expect(flagged(await s.threads(here))[0]!.status).toBe('resolved')
  })

  test('the sentence was changed, deleted or divided before anybody decided', async () => {
    // each in a shop of its own: a flag that somebody closed does not come back in the same one
    const page = async () => {
      const { projectId, fileId } = await shop()
      return s.page(projectId, 'Cancel an order', pageOf(cancelRule, 'It ends.'), [flagOf(fileId)])
    }
    const changed = await page()
    await s.edit(changed, (md) => md.replace('within 1 minute.', 'within 2 hours.'))
    const [t] = flagged(await s.threads(changed))
    expect((await s.decide('editor', changed, t!, 1, { accept: true }))[0]).toMatchObject({ state: 'refused', reason: 'changed' })
    // that it stays as it is now can still be said
    expect((await s.decide('editor', changed, t!, 0, { reason: 'It is 2 hours now.' }))[0]).toMatchObject({ state: 'kept' })
    expect(await s.markdown(changed)).toContain('within 2 hours.')

    const deleted = await page()
    await s.edit(deleted, (md) => md.replace(/- REQ-ORD-001:.*\n/, ''))
    const [gone] = flagged(await s.threads(deleted))
    expect(await s.standsAt(deleted, gone!)).toBeNull()
    expect((await s.decide('editor', deleted, gone!, 1))[0]).toMatchObject({ state: 'refused' })

    const divided = await page()
    await s.edit(divided, (md) => md.replace(cancelRule, 'A customer can cancel a paid order.\n- REQ-ORD-050: This is possible within 1 minute.'))
    const [moved] = flagged(await s.threads(divided))
    const [item] = await s.decide('editor', divided, moved!, 1, { accept: true })
    // either its words were followed into the new sentence, or it says that they are not there: never another text
    if (item!.state === 'accepted') expect(await s.markdown(divided)).toContain('This is possible within 15 minutes.')
    else expect(item).toMatchObject({ state: 'refused', reason: 'changed' })
  })

  test('two flags at one sentence are decided each for itself', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId), flagOf(fileId, { kind: 'unclear', quote: 'a paid order', question: 'Also an order on account?', other: undefined, answers: [{ title: 'Only paid ones', change: 'keep' }, { title: 'Every order', change: 'replace', text: 'any order' }] })])
    const threads = flagged(await s.threads(documentId))
    const [a, b] = ['contradicts', 'unclear'].map((k) => threads.find((t) => t.kind === k)!)
    expect((await s.decide('editor', documentId, a!, 1, { accept: true }))[0]).toMatchObject({ state: 'accepted' })
    expect((await s.decide('editor', documentId, b!, 1, { accept: true }))[0]).toMatchObject({ state: 'accepted' })
    expect(await s.markdown(documentId)).toContain('A customer can cancel any order within 15 minutes.')
  })
})

describe('who may', () => {
  test('a viewer reads, a commenter proposes, a stranger and another organisation get nothing', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId)])
    const [t] = flagged(await s.threads(documentId, 'viewer'))
    expect(t!.flag).toMatchObject({ says: expect.stringContaining('15 minutes') })
    const body = { madeAt: t!.flag!.question!.madeAt, n: 1, accept: true }
    expect((await s.decideAs('viewer', documentId, t!.id, body)).status).toBe(403)
    for (const who of ['stranger', 'outsider'] as const) expect((await s.decideAs(who, documentId, t!.id, body)).status).toBe(who === 'stranger' ? 404 : 404)
    expect((await s.w.call(null as never, 'POST', `${s.org()}/documents/${documentId}/comment-threads/${t!.id}/decide`, body)).status).toBe(401)
    // the change of a commenter waits for somebody who may accept it
    expect((await s.decide('commenter', documentId, t!, 1, { accept: true }))[0]).toMatchObject({ state: 'waits', reason: 'may_not_accept' })
    expect(await s.markdown(documentId)).toContain('within 1 minute.')
    expect(flagged(await s.threads(documentId))[0]).toMatchObject({ status: 'open', suggestion: { status: 'pending' } })
    // with the switch off it is a comment as before
    const off = await s.decideAs('editor', documentId, t!.id, body, s.w)
    expect([off.status, off.body.error.code]).toEqual([403, 'feature_disabled'])
  })

  test('a commenter who would keep the text says so under the flag, and it stays open', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId)])
    const [t] = flagged(await s.threads(documentId))
    const [item] = await s.decide('commenter', documentId, t!, 0, { reason: 'The handbook is old.' })
    expect(item).toMatchObject({ state: 'refused', reason: 'may_not_accept' })
    const [after] = flagged(await s.threads(documentId))
    expect(after).toMatchObject({ status: 'open', flag: { kept: false } })
    expect(after!.comments.at(-1)!.body).toContain('The handbook is old.')
  })

  test('what is asked wrongly is refused with the field that is wrong, and nothing is stored', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId)])
    const [t] = flagged(await s.threads(documentId))
    const { madeAt } = t!.flag!.question!
    for (const [body, field] of [[{}, 'madeAt'], [{ madeAt, n: 7 }, 'n'], [{ madeAt, n: 'x' }, 'n'], [{ madeAt, n: 0, reason: 'x'.repeat(201) }, 'reason'], [{ madeAt, n: 0, more: 1 }, 'more'], [{ madeAt, n: 0, also: ['x'] }, 'also']] as const) {
      const res = await s.decideAs('editor', documentId, t!.id, body)
      expect([res.status, JSON.stringify(res.body.error)]).toEqual([400, expect.stringContaining(field)])
    }
    // the answers were written again meanwhile, and an answer that is not there
    expect((await s.decideAs('editor', documentId, t!.id, { madeAt: '2026-01-01T00:00:00.000Z', n: 0 })).body.items[0]).toMatchObject({ state: 'refused' })
    expect((await s.decideAs('editor', documentId, t!.id, { madeAt, n: 2 })).body.items[0]).toMatchObject({ state: 'refused' })
    // a comment that is no flag
    const plain = await s.deep.call(s.people.editor, 'POST', `${s.org()}/documents/${documentId}/comment-threads`, { anchor: { type: 'document' }, body: 'Nice.' })
    expect((await s.decideAs('editor', documentId, plain.body.id, { madeAt, n: 0 })).status).toBe(404)
    expect(flagged(await s.threads(documentId))[0]!.comments).toHaveLength(1)
  })

  test('the words of a file are not shown to whoever may not open it: not on the page, not to an agent, and the answers neither', async () => {
    const { projectId } = await shop()
    const secret = await s.file(projectId, 'Contract.md', `The ${SECRET} contract says 45 minutes.`)
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(secret, { says: `The ${SECRET} contract has 45 minutes.`, other: { fileId: secret, quote: `The ${SECRET} contract says 45 minutes.` }, answers: [keep, { title: `45 minutes, as ${SECRET} wants`, change: 'replace', text: '45 minutes' }] })])
    expect(JSON.stringify(await s.threads(documentId, 'viewer'))).toContain(SECRET)
    await readByOnly(s.w.t.admin, { orgId: s.orgId, projectId, fileId: secret, people: [s.people.owner.userId] })
    const seen = flagged(await s.threads(documentId, 'viewer'))
    expect(seen).toHaveLength(1)
    expect(seen[0]).toMatchObject({ kind: 'contradicts', other: { readable: false, type: 'file' } })
    expect(seen[0]!.flag).toBeUndefined()
    expect(JSON.stringify(seen)).not.toContain(SECRET)
    expect(JSON.stringify(seen)).not.toContain('45 minutes')
    // nor may they decide it: they do not know what they would take
    const madeAt = flagged(await s.threads(documentId, 'owner'))[0]!.flag!.question!.madeAt
    expect((await s.decideAs('editor', documentId, seen[0]!.id, { madeAt, n: 1 })).body.items[0]).toMatchObject({ state: 'refused' })
    const list = await s.tool(await s.turn(projectId), 'list_document_comments', { document: documentId })
    expect(JSON.stringify(list)).not.toContain(SECRET)
    expect(JSON.stringify(await s.tool(await s.turn(projectId, { who: 'owner' }), 'list_document_comments', { document: documentId }))).toContain(SECRET)
  })

  test('a guest of the page gets no words of a file, hears of no other page, and decides nothing', async () => {
    const { projectId } = await shop()
    const secret = await s.file(projectId, 'Contract.md', `The ${SECRET} contract says 45 minutes.`)
    const flags = () => [flagOf(secret, { says: `The ${SECRET} contract has 45 minutes.`, other: { fileId: secret, quote: `The ${SECRET} contract says 45 minutes.` } }), { at: 'REQ-ORD-001', kind: 'missing', says: 'Nobody says who is told.', question: 'Who is told?' }]
    const [before, other] = [await s.page(projectId, 'Cancel an order', pageOf(cancelRule), flags()), await s.page(projectId, 'Change an order', pageOf(cancelRule), flags())]
    const guest = await s.guestOf(projectId, before)
    const seen = await s.deep.call(guest, 'GET', `${s.org()}/documents/${before}/comment-threads?status=open`)
    expect(seen.status).toBe(200)
    expect(seen.text).not.toContain(SECRET)
    expect(seen.text).not.toContain('45 minutes')
    expect(seen.text).not.toContain(other)
    const thread = flagged(await s.threads(before, 'owner'))[0]!
    expect((await s.deep.call(guest, 'POST', `${s.org()}/documents/${before}/comment-threads/${thread.id}/decide`, { madeAt: thread.flag!.question!.madeAt, n: 1 })).status).toBe(404)
    expect((await s.deep.call(guest, 'GET', `${s.org()}/documents/${other}/comment-threads?status=open`)).status).toBe(404)
  })
})

describe('around it', () => {
  test('the comments, the tree, the page and the numbers of the features count a flag once, and the same', async () => {
    const { projectId, fileId } = await shop()
    const one = await s.page(projectId, 'Cancel an order', pageOf(cancelRule, 'An email is sent.'), [flagOf(fileId), { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says to whom.', question: 'To whom?' }, { at: 'REQ-ORD-002', kind: 'missing', says: 'Nobody says when.', question: 'How soon?' }])
    const two = await s.page(projectId, 'Refunds', pageOf(cancelRule), [flagOf(fileId)])
    const get = async (path: string) => {
      const res = await s.deep.call(s.people.editor, 'GET', `${s.org()}${path}`)
      expect([path, res.status]).toEqual([path, 200])
      return res.body
    }
    const numbers = async () => {
      const counts = (await get(`/spec-projects/${projectId}/comment-counts`)) as { total: Record<string, number>; documents: Array<{ documentId: string; counts: Record<string, number> }> }
      const features = (await get(`/spec-projects/${projectId}/features/numbers`)) as { items: Array<{ id: string; flags: number }> }
      const all = (kinds: Record<string, number> = {}) => Object.values(kinds).reduce((sum, n) => sum + n, 0)
      return Promise.all(
        [one, two].map(async (id) => {
          const alert = ((await get(`/documents/${id}/alerts`)) as { items: Array<{ kind: string; kinds?: Array<{ count: number }> }> }).items.find((i) => i.kind === 'flags')
          return [flagged(await s.threads(id, 'editor')).filter((t) => t.status === 'open').length, all(counts.documents.find((d) => d.documentId === id)?.counts), features.items.find((f) => f.id === id)!.flags, (alert?.kinds ?? []).reduce((sum, k) => sum + k.count, 0)]
        }),
      )
    }
    expect(await numbers()).toEqual([[3, 3, 3, 3], [1, 1, 1, 1]])
    const [first] = flagged(await s.threads(two))
    await s.decide('editor', two, first!, 1, { accept: true })
    expect(await numbers()).toEqual([[3, 3, 3, 3], [0, 0, 0, 0]])
  })

  test('the file has a new version, or is removed: the flag stays to be decided; what it said of a removed file is gone', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId)])
    const admin = s.w.t.admin
    const objectId = crypto.randomUUID()
    await admin`insert into objects (id, org_id, class, bucket, key, owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, ready_at)
      select ${objectId}, org_id, class, bucket, key || '-2', owner_ref, file_name, content_type, size_bytes, sha256, state, created_by, now() from objects where owner_ref = ${`knowledge_file:${fileId}`}`
    await admin`insert into knowledge_versions (org_id, file_id, version, object_id, content_type, size_bytes, sha256, uploaded_by, uploaded_at)
      select org_id, file_id, 2, ${objectId}::uuid, content_type, size_bytes, sha256, uploaded_by, now() from knowledge_versions where file_id = ${fileId}`
    await admin`update knowledge_files set current_version = 2 where id = ${fileId}`
    await admin`update knowledge_chunks set version = 2, text = 'A customer may cancel an order within 20 minutes.' where file_id = ${fileId}`
    const [t] = flagged(await s.threads(documentId))
    expect(t).toMatchObject({ status: 'open', other: { readable: true, quote: 'A customer may cancel an order within 15 minutes after paying.' }, flag: { says: 'The handbook allows it for 15 minutes (page 11).', question: { recommended: 1 } } })
    expect((await s.deep.call(s.people.owner, 'DELETE', `${s.org()}/knowledge/${fileId}`)).status).toBeLessThan(300)
    const [after] = flagged(await s.threads(documentId))
    expect(after).toMatchObject({ id: t!.id, status: 'open', kind: 'contradicts', other: { readable: false } })
    expect(after!.flag).toBeUndefined()
    // the words of the removed file are nowhere with the flag, and it can still be settled as a comment
    expect(JSON.stringify(after)).not.toContain('15 minutes')
    expect((await s.deep.call(s.people.editor, 'POST', `${s.org()}/comment-threads/${t!.id}/resolve`, { notAProblem: 'We asked the shop team.' })).status).toBe(200)
    expect(flagged(await s.threads(documentId))[0]).toMatchObject({ status: 'resolved' })
  })
})

describe('in a document that is there', () => {
  test('an answer to a flag at the words of a heading goes below it (#2231)', async () => {
    const { projectId, fileId } = await shop()
    const answers = [keep, { title: 'Say it', change: 'replace', text: 'Orders are those that somebody paid.' }]
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule), [flagOf(fileId, { at: 'Overview', kind: 'missing', quote: 'Overview', question: 'What is an order?', answers })])
    const [t] = flagged(await s.threads(documentId))
    expect(t!.flag!.question!.answers.map((a) => a.change)).toEqual(['keep', 'insert'])
    expect((await s.decide('editor', documentId, t!, 1, { accept: true }))[0]).toMatchObject({ state: 'accepted' })
    expect(await s.markdown(documentId)).toContain('## Overview\n\nOrders are those that somebody paid.\n\nWhat people do with an order.')
  })

  test('comment_on_document sets a flag with its answers, and with the switch off a comment as before', async () => {
    const { projectId, fileId } = await shop()
    const documentId = await s.page(projectId, 'Cancel an order', pageOf(cancelRule, 'An email is sent.'), [])
    const flag = { document: documentId, quote: { exact: '1 minute' }, kind: 'contradicts', other: { fileId, quote: 'A customer may cancel an order within 15 minutes after paying.' }, body: 'The handbook allows it for 15 minutes.', question: 'How long may a customer cancel?', answers: [keep, take], recommended: 1 }
    const set = await s.tool(await s.turn(projectId), 'comment_on_document', flag)
    expect([code(set), said(set)]).toEqual([null, expect.stringContaining('Flag set on the feature document')])
    const [t] = flagged(await s.threads(documentId))
    expect(t).toMatchObject({ kind: 'contradicts', comments: [{ body: 'The handbook allows it for 15 minutes.' }], flag: { question: { text: 'How long may a customer cancel?', recommended: 1 } } })
    expect((await s.decide('editor', documentId, t!, 1, { accept: true }))[0]).toMatchObject({ state: 'accepted' })
    expect(await s.markdown(documentId)).toContain('within 15 minutes.')
    for (const [over, words] of [[{ answers: undefined }, 'go together'], [{ kind: undefined }, 'is needed with answers'], [{ quote: undefined }, 'need quote'], [{ offer: { change: 'delete', label: 'Delete it', text: '' } }, 'in place of answers']] as const) {
      const refused = await s.tool(await s.turn(projectId), 'comment_on_document', { ...flag, ...over })
      expect([code(refused), said(refused)]).toEqual(['invalid_input', expect.stringContaining(words)])
    }
    // #2231: at a heading, which is all that there is of a section whose text waits, an answer goes below it
    const heading = await s.tool(await s.turn(projectId), 'comment_on_document', { ...flag, quote: { exact: 'Overview' }, question: 'Which orders?', answers: [keep, { ...take, text: 'Only orders that are paid.' }] })
    const open = (await s.threads(documentId)).find((x) => x.id === heading.structuredContent.thread.id)!
    expect(open.flag!.question!.answers.map((a) => a.change)).toEqual(['keep', 'insert'])
    expect((await s.decide('editor', documentId, open, 1, { accept: true }))[0]).toMatchObject({ state: 'accepted' })
    expect(await s.markdown(documentId)).toContain('## Overview\n\nOnly orders that are paid.\n\nWhat people do with an order.')
    const off = await s.tool(await s.turn(projectId), 'comment_on_document', { ...flag, quote: { exact: 'An email is sent.' } }, s.w)
    expect([code(off), said(off)]).toEqual([null, expect.stringContaining('Comment thread started')])
    expect((await s.threads(documentId)).find((x) => x.id === off.structuredContent.thread.id)!.flag).toBeUndefined()
  })
})
