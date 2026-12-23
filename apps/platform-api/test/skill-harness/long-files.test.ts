/**
 * TRC-8: a question whose answer is spread over ten chapters of a manual of 30, with a scripted model that knows the file only by
 * what the tools answer: the outline names the chapters, the search shows two passages and names the sections of the others, the
 * model reads each of those chapters, and its answer names them and the chapters it did not read. The nightly run with a real model
 * asks the same (apps/web/e2e/specs/specs-knowledge-long-manual.nightly.e2e.ts).
 */
import { describe, expect, test } from 'bun:test'
import { longManual, MANUAL_CHAPTERS, MANUAL_NAME, USED_ITEM_DAYS } from '../../src/knowledge/__tests__/long-manual.ts'
import { fixtureId, loadSkillFixture, type SkillFixture } from './fixtures.ts'
import { refusedCalls, scriptedSkillModel, startSkillChat, type SkillModelView, type SkillScriptStep } from './harness.ts'

const FILE = fixtureId('long-manual')
const manualFixture = (): SkillFixture => ({ ...loadSkillFixture('brownfield-shop'), knowledge: [{ id: FILE, name: MANUAL_NAME, markdown: longManual(), documentId: fixtureId('long-manual', 'document') }] })
const TEN = Object.keys(USED_ITEM_DAYS)
const QUESTION = 'A customer has used an item and wants to send it back. Which countries take it back, and within how many days?'

interface Entry {
  section: string
  title: string
  level: number
}
interface Hit {
  headingPath: string[]
  moreHits?: { count: number; sections: Array<{ heading: string }> }
}
const answersOf = <T>(view: SkillModelView, tool: string) => view.calls.filter((c) => c.name === tool && c.accepted).map((c) => c.result as T)
const chaptersIn = (view: SkillModelView) => answersOf<{ entries: Entry[] }>(view, 'read_knowledge_outline')[0]!.entries.filter((e) => e.level === 2)

/** Looks at the outline, searches, reads the chapter of each section the search named, and answers from what it read. */
const reader = (sectionsOf: (hits: readonly Hit[]) => string[]): SkillScriptStep[] => [
  { calls: [{ name: 'read_knowledge_outline', arguments: { fileId: FILE } }] },
  { calls: [{ name: 'search_knowledge', arguments: { project: 'SHP', query: '"used item"' } }] },
  (view) => {
    const matching = new Set(sectionsOf(answersOf<{ hits: Hit[] }>(view, 'search_knowledge')[0]!.hits))
    return { calls: chaptersIn(view).filter((e) => matching.has(e.title)).map((e) => ({ name: 'read_knowledge_file', arguments: { fileId: FILE, section: e.section } })) }
  },
  (view) => {
    const read = answersOf<{ text: string }>(view, 'read_knowledge_file').map((r) => ({ chapter: /^## (.+)$/m.exec(r.text)![1]!, days: /within (\d+) days/.exec(r.text)?.[1] }))
    const unread = chaptersIn(view).filter((e) => !read.some((r) => r.chapter === e.title)).map((e) => e.title)
    return { text: [...read.map((r) => `- ${r.chapter}: ${r.days} days`), '', `I did not read these chapters: ${unread.join(', ')}.`].join('\n') }
  },
]
const shownOnly = (hits: readonly Hit[]) => hits.map((h) => h.headingPath[1]!)
const everySection = (hits: readonly Hit[]) => [...shownOnly(hits), ...hits.flatMap((h) => h.moreHits?.sections ?? []).map((s) => s.heading.split(' › ')[1]!)]

async function ask(sectionsOf: Parameters<typeof reader>[0]) {
  const chat = startSkillChat({ fixture: manualFixture() })
  await chat.ask(QUESTION, scriptedSkillModel([reader(sectionsOf)]))
  expect(refusedCalls(chat.turns)).toEqual([])
  return chat.turns[0]!
}
const readBy = (turn: Awaited<ReturnType<typeof ask>>) => turn.calls.filter((c) => c.name === 'read_knowledge_file').map((c) => /^## (.+)$/m.exec((c.result as { text: string }).text)![1]!)

describe('an answer that is spread over ten chapters (TRC-8)', () => {
  test('the prompt tells to look at the outline and to read every section that matches, and the tool is offered', async () => {
    const turn = await ask(everySection)
    expect(turn.prompt).toContain('A long knowledge file: look at read_knowledge_outline first.')
    expect(turn.prompt).toContain('name the chapters of such a file that you did not read')
    expect(turn.tools).toContain('read_knowledge_outline')
  })

  test('the agent reads all ten, its answer names each with its own value, and the twenty it did not read', async () => {
    const turn = await ask(everySection)
    expect(readBy(turn)).toEqual(TEN)
    for (const [chapter, days] of Object.entries(USED_ITEM_DAYS)) expect(turn.answer).toContain(`- ${chapter}: ${days} days`)
    expect(turn.answer).toContain(`I did not read these chapters: ${MANUAL_CHAPTERS.filter((c) => !TEN.includes(c)).join(', ')}.`)
  })

  test('the two passages the search shows alone would leave eight out: the search says that eight more match, and where', async () => {
    const turn = await ask(shownOnly)
    expect(readBy(turn)).toHaveLength(2)
    const { hits } = turn.calls.find((c) => c.name === 'search_knowledge')!.result as { hits: Hit[] }
    expect(hits).toHaveLength(2)
    expect(hits[0]!.moreHits).toMatchObject({ count: 8 })
    expect(everySection(hits).sort()).toEqual([...TEN].sort())
  })

  test('without the knowledge tools the prompt and the tools say nothing of an outline', async () => {
    const chat = startSkillChat({ fixture: manualFixture(), switches: { knowledge: false } })
    await chat.ask(QUESTION, scriptedSkillModel([[{ text: 'I cannot read the files.' }]]))
    expect(chat.turns[0]!.prompt).not.toContain('read_knowledge_outline')
    expect(chat.turns[0]!.tools).not.toContain('read_knowledge_outline')
  })
})
