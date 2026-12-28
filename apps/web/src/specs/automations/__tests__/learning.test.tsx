/**
 * LRN-4: **What it read** on the page of **Improve our skills**, read directly (`learning-model.ts`) and through the rendered view with
 * the real English strings: the kinds with their numbers, the newest of many, how far a run came, the shared chats with their links, and
 * those that are not shared any more. The browser test (`specs-improve-skills.e2e.ts`) uses the section as a person does.
 */
import { describe, expect, test } from 'bun:test'
import { LEARNING_PLACE_KINDS, type LearningCounts, type LearningPlaceKind, type LearningRead, type RecommendedAutomation } from '@nexgile/platform-client'
import { SPECS_MCP_TOOL_NAMES } from '@nexgile/platform-client/mcp-tools'
import { IMPROVE_SKILLS_ENTRY } from '@nexgile/spec-model/automations/recommended/improve-skills'
import { en, render, textOf } from '../../__tests__/fixtures'
import { countLines, LEARNING_ENTRY, onThePageOfBefore, PLACE_KIND_KEYS, placesOf, readsAfter, readsAgain } from '../learning-model'
import { LearningReadsView, type LearningReadsState, type LearningReadsViewProps } from '../LearningParts'
import { SKIP_REASON_KEYS, toolWords } from '../model'

const id = (n: number) => `00000000-0000-4000-8000-0000000000${String(n).padStart(2, '0')}`
const NOW = Date.parse('2026-12-28T12:00:00.000Z')
const counts = (over: Partial<Record<LearningPlaceKind, [found: number, read?: number]>> = {}): LearningCounts =>
  Object.fromEntries(LEARNING_PLACE_KINDS.map((k) => [k, { found: over[k]?.[0] ?? 0, read: over[k]?.[1] ?? over[k]?.[0] ?? 0 }])) as LearningCounts
const read = (n: number, over: Partial<LearningRead> = {}): LearningRead => ({
  runId: id(n), at: '2026-12-28T02:00:00.000Z', from: '2026-11-28T02:00:00.000Z', counts: counts({ chat: [2] }), handed: 2,
  chats: [{ title: 'Export of invoices', itemKey: 'NEX-4', shareId: id(41) }, { title: ' ', itemKey: 'NEX-5', shareId: id(42) }], chatsGone: 0, patterns: 1, proposals: 1, ...over,
})
const nothing = () => undefined
const view = (state: LearningReadsState, over: Partial<LearningReadsViewProps> = {}) => render(<LearningReadsView orgSlug="acme-dev" projectKey="NEX" now={NOW} state={state} busy={false} problem={null} onRetry={nothing} onMore={nothing} {...over} />)
const ready = (items: LearningRead[], nextCursor: string | null = null): LearningReadsState => ({ status: 'ready', items, nextCursor })

describe('what a run read', () => {
  test('the section belongs to the entry that learns, and its words are there', () => {
    expect(LEARNING_ENTRY).toBe(IMPROVE_SKILLS_ENTRY.id)
    expect(onThePageOfBefore([{ id: LEARNING_ENTRY }, { id: 'weekly-decision-log' }] as RecommendedAutomation[]).map((e) => e.id)).toEqual(['weekly-decision-log'])
    for (const tool of ['read_learning_places', 'note_learning_patterns', 'propose_improvement']) expect(SPECS_MCP_TOOL_NAMES as readonly string[]).toContain(tool)
    for (const tool of ['note_learning_patterns', 'propose_improvement']) expect(toolWords(tool, en)).not.toBe(tool)
    expect(en(SKIP_REASON_KEYS.nothing_to_learn)).toContain('nothing new to learn from')
    expect(en(SKIP_REASON_KEYS.proposals_waiting)).toContain('proposals wait')
  })

  test('kinds without a place are left out, the others stand in one order, and the newest of many are told', () => {
    expect(countLines(counts())).toEqual([])
    expect(countLines(counts({ run: [1], chat: [11], suggestion: [5000, 200] }))).toEqual([
      { kind: 'chat', found: 11, newest: null },
      { kind: 'suggestion', found: 5000, newest: 200 },
      { kind: 'run', found: 1, newest: null },
    ])
    expect(placesOf(counts({ run: [1], chat: [11], suggestion: [5000, 200] }))).toBe(212)
    const text = textOf(view(ready([read(1, { counts: counts({ run: [1], chat: [11], suggestion: [5000, 200], finding: [2], rating: [1] }), handed: 215 })])))
    for (const words of ['11 shared chats', '1 comment that was rated not useful', '2 findings that a person called not a problem', '5,000 suggestions that were rejected or changed right after (it reads the newest 200)', '1 run that failed or was sent back']) expect(text).toContain(words)
    expect(text).not.toContain('before it ended')
    for (const kind of LEARNING_PLACE_KINDS) expect([kind, en(`${PLACE_KIND_KEYS[kind]}_one`) !== `${PLACE_KIND_KEYS[kind]}_one`, en(`${PLACE_KIND_KEYS[kind]}_other`) !== `${PLACE_KIND_KEYS[kind]}_other`]).toEqual([kind, true, true])
  })

  test('each shared chat is a link to its place on the item, as text; one that is not shared any more is counted alone', () => {
    const SCRIPT = '<script>alert(1)</script>'
    const html = view(ready([read(1, { chats: [{ title: `Export ${SCRIPT}`, itemKey: 'NEX-4', shareId: id(41) }, { title: ' ', itemKey: 'NEX-5', shareId: id(42) }], chatsGone: 2, handed: 4, counts: counts({ chat: [4] }) })]))
    expect(html).toContain(`/o/acme-dev/specs/NEX/items/NEX-4#chat-${id(41)}`)
    expect([html.includes(SCRIPT), textOf(html).includes(SCRIPT)]).toEqual([false, true])
    const text = textOf(html)
    expect(text).toContain(en('specs.workItems.sharedChats.untitled'))
    expect(text).toContain('The 4 shared chats it read')
    expect(text).toContain('2 chats that are not shared any more')
    expect(html).toContain(`/o/acme-dev/specs/NEX/automations/runs/${id(1)}`)
    expect(text).toContain('Seen several times: 1. Proposals: 1.')
  })

  test('a run that stopped early, that read none, that found nothing', () => {
    expect(textOf(view(ready([read(1, { counts: counts({ chat: [2], run: [48] }), handed: 25 })])))).toContain('It read 25 of 50 before it ended.')
    const none = view(ready([read(2, { counts: counts({ chat: [2] }), handed: 0, chats: [], patterns: 0, proposals: 0 })]))
    expect(textOf(none)).toContain('It read none of them.')
    expect([none.includes('data-automation-read-chats'), none.includes('data-automation-read-made')]).toEqual([false, false])
    const empty = textOf(view(ready([read(3, { counts: counts(), handed: 0, chats: [], patterns: 0, proposals: 0 })])))
    expect([empty.includes('It found nothing to read.'), empty.includes('none of them')]).toEqual([true, false])
  })

  test('the section says what is never read, also before the first run, while it loads and when it cannot be read', () => {
    for (const state of [ready([]), { status: 'loading' }, { status: 'error', problem: { key: 'specs.project.errors.unavailable', retryable: true } }] as LearningReadsState[]) expect(textOf(view(state))).toContain('It never reads a chat that nobody shared.')
    expect(textOf(view(ready([])))).toContain('No run has looked at anything yet.')
    expect(view(ready([read(1)]))).not.toContain('data-automation-reads-more')
    expect(view(ready([read(1)], 'c'), { busy: true })).toMatch(/<button[^>]*disabled[^>]*data-automation-reads-more/)
  })

  test('older runs come behind, each once; the newest replace what is there and nothing is lost', () => {
    const ids = (list: LearningRead[]) => list.map((r) => r.runId)
    expect(ids(readsAfter([read(3), read(2)], [read(2), read(1)]))).toEqual([id(3), id(2), id(1)])
    const again = readsAgain([read(3), read(2), read(1)], [read(4), read(3, { proposals: 3 })])
    expect(ids(again)).toEqual([id(4), id(3), id(2), id(1)])
    expect(again[1]!.proposals).toBe(3)
  })
})
