/**
 * SAG-09 step 7's pure decisions: the person's daily answers (refused at the limit until the next UTC midnight) and
 * the room a chat has for a question and its answer. AGT-2.3's: what one turn may write, and whom the agent may mention.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_LIMITS } from '@nexgile/platform-client'
import { AGENT_CHAT_WRITE_LIMITS } from '@nexgile/shared/specs/agent-chat-prompt'
import { loadConfig } from '../../../config.ts'
import { chatRoomDecision, dailyTurnsDecision, keepAgentMentions, leaveDifference, releaseDifference, releaseTurnWrite, reserveDifference, reserveTurnWrite, turnLimitMessage, turnWritesOf, type TurnWrite, type TurnWrites } from '../limits.ts'

const NOON = Date.UTC(2026, 11, 4, 12, 0, 0)

describe('dailyTurnsDecision', () => {
  test('under the limit: allowed, with the count', () => {
    expect(dailyTurnsDecision(0, 60, NOON)).toEqual({ allowed: true, used: 0 })
    expect(dailyTurnsDecision(59, 60, NOON)).toEqual({ allowed: true, used: 59 })
  })

  test('at or over the limit: refused until the next UTC midnight', () => {
    const d = dailyTurnsDecision(60, 60, NOON)
    expect(d).toEqual({ allowed: false, used: 60, retryAfterSeconds: 12 * 3600, resetsAt: new Date(Date.UTC(2026, 11, 5)) })
    expect(dailyTurnsDecision(61, 60, NOON).allowed).toBe(false)
  })

  test('a second before midnight waits one second, never zero', () => {
    const d = dailyTurnsDecision(60, 60, Date.UTC(2026, 11, 4, 23, 59, 59, 500))
    expect(d.allowed ? null : d.retryAfterSeconds).toBe(1)
  })

  test('a limit of 0 refuses every answer', () => {
    expect(dailyTurnsDecision(0, 0, NOON).allowed).toBe(false)
  })
})

describe('chatRoomDecision', () => {
  test('a question and its answer must both fit in the 200 messages', () => {
    expect(AGENT_CHAT_LIMITS.messagesPerChat).toBe(200)
    expect(chatRoomDecision(0)).toBe(true)
    expect(chatRoomDecision(198)).toBe(true)
    expect(chatRoomDecision(199)).toBe(false)
    expect(chatRoomDecision(200)).toBe(false)
  })
})

// ── AGT-2.3 ──────────────────────────────────────────────────────────────────

const LIMITS = { suggestions: 200, documents: 30, comments: 20 }
// a configuration that loads (the agent jobs' environment test uses the same)
const ENV = { NEXGILE_ENV: 'test', DATABASE_URL: 'postgres://u:p@127.0.0.1:5432/db', PLATFORM_MASTER_KEY: Buffer.alloc(32, 7).toString('base64') }
const NONE: TurnWrites = { suggestions: 0, comments: 0, documents: {} }
const doc = (n: number) => `0193a1b2-0000-7000-8000-${String(n).padStart(12, '0')}`
const suggestion = (n: number): TurnWrite => ({ kind: 'suggestion', documentId: doc(n) })

/** Reserves each write in turn; the writes it ends with and the refusals on the way. */
function run(writes: TurnWrite[], limits = LIMITS, from: TurnWrites = NONE) {
  let w = from
  const refused: Array<[number, string]> = []
  writes.forEach((write, i) => {
    const d = reserveTurnWrite(w, write, limits)
    if (d.allowed) w = d.writes
    else refused.push([i + 1, d.limit])
  })
  return { w, refused }
}

describe("a turn's writes", () => {
  test('the defaults are the settings: 200 suggestions, 30 documents, 20 comments, 30 proposals, 5 mentions', () => {
    expect([AGENT_CHAT_LIMITS.suggestionsPerTurn, AGENT_CHAT_LIMITS.documentsPerTurn, AGENT_CHAT_LIMITS.commentsPerTurn, AGENT_CHAT_LIMITS.proposalsPerMessage, AGENT_CHAT_LIMITS.mentionsPerComment]).toEqual([200, 30, 20, 30, 5])
    // the prompt's defaults (shared, which does not read the platform client) are the same
    expect(AGENT_CHAT_WRITE_LIMITS).toEqual({ suggestions: AGENT_CHAT_LIMITS.suggestionsPerTurn, documents: AGENT_CHAT_LIMITS.documentsPerTurn, comments: AGENT_CHAT_LIMITS.commentsPerTurn, proposals: AGENT_CHAT_LIMITS.proposalsPerMessage, mentions: AGENT_CHAT_LIMITS.mentionsPerComment })
    const c = loadConfig(ENV).specsAgent
    expect([c.chatSuggestionsPerTurn, c.chatDocumentsPerTurn, c.chatCommentsPerTurn]).toEqual([AGENT_CHAT_LIMITS.suggestionsPerTurn, AGENT_CHAT_LIMITS.documentsPerTurn, AGENT_CHAT_LIMITS.commentsPerTurn])
    const set = loadConfig({ ...ENV, SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN: '5', SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN: '2', SPECS_AGENT_CHAT_COMMENTS_PER_TURN: '1' }).specsAgent
    expect([set.chatSuggestionsPerTurn, set.chatDocumentsPerTurn, set.chatCommentsPerTurn]).toEqual([5, 2, 1])
    for (const [k, v] of [['SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN', '0'], ['SPECS_AGENT_CHAT_SUGGESTIONS_PER_TURN', '2001'], ['SPECS_AGENT_CHAT_DOCUMENTS_PER_TURN', '501'], ['SPECS_AGENT_CHAT_COMMENTS_PER_TURN', 'many']] as const) {
      expect(() => loadConfig({ ...ENV, [k]: v })).toThrow(k)
    }
  })

  test('200 suggestions pass and the 201st is refused, whatever documents they are in', () => {
    const writes = Array.from({ length: 201 }, (_, i) => suggestion(i % 10))
    const { w, refused } = run(writes)
    expect(refused).toEqual([[201, 'suggestions_per_turn']])
    expect(w.suggestions).toBe(200)
    expect(Object.keys(w.documents)).toHaveLength(10)
    expect(Object.values(w.documents).reduce((a, b) => a + b, 0)).toBe(200)
  })

  test('30 documents: the 31st is refused, while one of the 30 still takes more', () => {
    const { w, refused } = run([...Array.from({ length: 31 }, (_, i) => suggestion(i)), suggestion(0), { kind: 'comment', documentId: doc(30) }, { kind: 'comment', documentId: doc(5) }])
    expect(refused).toEqual([[31, 'documents_per_turn'], [33, 'documents_per_turn']])
    expect([w.suggestions, w.comments, Object.keys(w.documents).length, w.documents[doc(0)], w.documents[doc(5)]]).toEqual([31, 1, 30, 2, 2])
  })

  test("20 comments, on documents and work items together; a work item's comment is in no document", () => {
    const writes: TurnWrite[] = [...Array.from({ length: 10 }, () => ({ kind: 'comment' as const, documentId: null })), ...Array.from({ length: 11 }, (_, i) => ({ kind: 'comment' as const, documentId: doc(i) }))]
    const { w, refused } = run(writes)
    expect(refused).toEqual([[21, 'comments_per_turn']])
    expect([w.comments, w.suggestions, Object.keys(w.documents).length]).toEqual([20, 0, 10])
    // comments do not take suggestions' room
    expect(reserveTurnWrite(w, suggestion(99), LIMITS).allowed).toBe(true)
  })

  test('the limit a refusal names is the first one met: a suggestion past 200 in a 31st document says suggestions', () => {
    const full: TurnWrites = { suggestions: 200, comments: 20, documents: Object.fromEntries(Array.from({ length: 30 }, (_, i) => [doc(i), 1])) }
    expect(reserveTurnWrite(full, suggestion(77), LIMITS)).toMatchObject({ allowed: false, limit: 'suggestions_per_turn', max: 200 })
    expect(reserveTurnWrite(full, { kind: 'comment', documentId: doc(77) }, LIMITS)).toMatchObject({ allowed: false, limit: 'comments_per_turn', max: 20 })
    expect(reserveTurnWrite({ ...full, suggestions: 3 }, suggestion(77), LIMITS)).toMatchObject({ allowed: false, limit: 'documents_per_turn', max: 30 })
    // a refusal leaves the writes as they were
    expect(reserveTurnWrite(full, suggestion(77), LIMITS)).toMatchObject({ writes: full })
  })

  test('a failed write gives its place back: the count, and the document once it holds none', () => {
    const a = run([suggestion(1), suggestion(1), { kind: 'comment', documentId: doc(2) }]).w
    expect(releaseTurnWrite(a, suggestion(1))).toEqual({ suggestions: 1, comments: 1, documents: { [doc(1)]: 1, [doc(2)]: 1 } })
    expect(releaseTurnWrite(a, { kind: 'comment', documentId: doc(2) })).toEqual({ suggestions: 2, comments: 0, documents: { [doc(1)]: 2 } })
    // a 31st document fits once one of the 30 is given back
    const thirty = run(Array.from({ length: 30 }, (_, i) => suggestion(i))).w
    expect(reserveTurnWrite(thirty, suggestion(30), LIMITS).allowed).toBe(false)
    expect(reserveTurnWrite(releaseTurnWrite(thirty, suggestion(29)), suggestion(30), LIMITS).allowed).toBe(true)
    // never below none
    expect(releaseTurnWrite(NONE, suggestion(1))).toEqual(NONE)
    expect(releaseTurnWrite(NONE, { kind: 'comment', documentId: null })).toEqual(NONE)
  })

  test('DFT-2: the differences of a turn have a count of their own, beside the comments and suggestions', () => {
    let writes = reserveTurnWrite(NONE, suggestion(1), LIMITS).writes
    for (let i = 0; i < 3; i++) {
      const next = reserveDifference(writes, 3)
      expect(next.allowed).toBe(true)
      writes = next.writes
    }
    expect(writes).toEqual({ suggestions: 1, comments: 0, documents: { [doc(1)]: 1 }, differences: 3 })
    // the fourth finds no room, and changes nothing
    expect(reserveDifference(writes, 3)).toEqual({ allowed: false, writes })
    writes = leaveDifference(leaveDifference(writes))
    expect(writes.differencesLeft).toBe(2)
    // what the others count does not lose them, and a difference takes none of their room
    expect(reserveTurnWrite(writes, { kind: 'comment', documentId: doc(2) }, LIMITS).writes).toMatchObject({ comments: 1, differences: 3, differencesLeft: 2 })
    expect(releaseTurnWrite(writes, suggestion(1))).toEqual({ suggestions: 0, comments: 0, documents: {}, differences: 3, differencesLeft: 2 })
    // one that was known, or that failed, gives its room back; never below none
    expect(releaseDifference(writes)).toMatchObject({ differences: 2, differencesLeft: 2 })
    expect(releaseDifference(NONE)).toEqual(NONE)
    // as it is stored, and read again leniently
    expect(turnWritesOf(JSON.parse(JSON.stringify(writes)))).toEqual(writes)
    expect(turnWritesOf({ suggestions: 1, differences: -2, differencesLeft: 'x' })).toEqual({ suggestions: 1, comments: 0, documents: {} })
  })

  test('what is stored is read leniently: null, junk and negative counts are none', () => {
    expect(turnWritesOf(null)).toEqual(NONE)
    expect(turnWritesOf('x')).toEqual(NONE)
    expect(turnWritesOf([])).toEqual(NONE)
    expect(turnWritesOf({ suggestions: -3, comments: 1.5, documents: [] })).toEqual(NONE)
    expect(turnWritesOf({ suggestions: 4, comments: 2, documents: { [doc(1)]: 3, [doc(2)]: 0, [doc(3)]: 'x' } })).toEqual({ suggestions: 4, comments: 2, documents: { [doc(1)]: 3 } })
  })

  test('the refusals say what was reached and what to do, for the agent to pass on', () => {
    expect(turnLimitMessage('suggestions_per_turn', 200)).toBe('This answer made 200 suggestions, the most one answer may make. Make no more suggestions in it; say in the answer what you did not do, so that the person can ask for it in a new question.')
    expect(turnLimitMessage('documents_per_turn', 30)).toBe('This answer suggested or commented in 30 documents, the most one answer may change. Write in no other document in it; say in the answer what you did not do, so that the person can ask for it in a new question.')
    expect(turnLimitMessage('comments_per_turn', 20)).toBe('This answer wrote 20 comments, the most one answer may write. Write no more comments in it; say in the answer what you did not do, so that the person can ask for it in a new question.')
  })
})

describe("the agent's mentions", () => {
  const ids = Array.from({ length: 8 }, (_, i) => `0193a1b2-0000-7000-8000-${String(100 + i).padStart(12, '0')}`)
  const at = (i: number, name = `Person ${i}`) => `@[${name}](user:${ids[i]})`
  const members = new Set(ids.slice(0, 7))
  const member = (id: string) => members.has(id)

  test('a member stays mentioned; someone outside the project becomes the plain name, the text around kept', () => {
    const out = keepAgentMentions(`Hi ${at(0, 'Ada')} and ${at(7, 'Mallory')}, see the lockout rule.`, member)
    expect(out).toEqual({ body: `Hi ${at(0, 'Ada')} and Mallory, see the lockout rule.`, kept: [ids[0]], dropped: ['Mallory'] })
  })

  test('at most 5 people: the sixth and later are plain names; a person mentioned again counts once', () => {
    const body = [0, 1, 2, 0, 3, 4, 5, 6].map((i) => at(i)).join(' ')
    const out = keepAgentMentions(body, member)
    expect(out.kept).toEqual(ids.slice(0, 5))
    expect(out.dropped).toEqual(['Person 5', 'Person 6'])
    expect(out.body).toBe(`${at(0)} ${at(1)} ${at(2)} ${at(0)} ${at(3)} ${at(4)} Person 5 Person 6`)
    expect(keepAgentMentions(body, member, 2).kept).toEqual(ids.slice(0, 2))
  })

  test('nobody to keep: no member, or no mention at all; names in other scripts and emoji stay as written', () => {
    expect(keepAgentMentions(`${at(7, 'Ünal 李 🙂')} please look`, () => false)).toEqual({ body: 'Ünal 李 🙂 please look', kept: [], dropped: ['Ünal 李 🙂'] })
    expect(keepAgentMentions('No mention, an email a@b.test and @[broken](user:nope)', member)).toEqual({ body: 'No mention, an email a@b.test and @[broken](user:nope)', kept: [], dropped: [] })
    expect(keepAgentMentions('', member)).toEqual({ body: '', kept: [], dropped: [] })
  })

  test('the dropped names are listed once each, at most 20', () => {
    const many = Array.from({ length: 30 }, (_, i) => `@[Out ${i}](user:0193a1b2-0000-7000-8000-${String(900 + i).padStart(12, '0')})`).join(' ')
    const out = keepAgentMentions(`${many} ${many}`, member)
    expect(out.dropped).toHaveLength(20)
    expect(out.body).not.toContain('@[')
  })
})
