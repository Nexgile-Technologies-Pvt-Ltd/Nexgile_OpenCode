/**
 * AGT-3.2: the skills of the question box without React: where "/" opens the menu and what it filters by, the keys
 * that move it, what choosing leaves in the box, the categories each page suggests, and the list read once per minute.
 */
import { describe, expect, test } from 'bun:test'
import type { SkillSummary } from '@nexgile/platform-client'
import {
  chatSkillOf,
  contextSkillCategories,
  createSkillsSource,
  documentSkillCategories,
  filterSkills,
  flatSkills,
  matchRank,
  menuMove,
  SKILLS_FRESH_MS,
  skillTitles,
  slashQueryAt,
  suggestedSkills,
  isWritingRules,
  withoutSlash,
  type ChatSkill,
  type SkillsClient,
} from '../skill-menu'

const ID = (n: number) => `01a2273d-97a2-7000-9e62-${String(n).padStart(12, '0')}`
const skill = (n: number, name: string, title: string, category: ChatSkill['category'], over: Partial<ChatSkill> = {}): ChatSkill => ({ id: ID(n), name, title, description: null, category, builtin: false, ...over })

const SKILLS: ChatSkill[] = [
  skill(1, 'review-requirements', 'Review requirements', 'requirements'),
  skill(2, 'requirements-writing-rules', 'Requirements writing rules', 'requirements', { builtin: true }),
  skill(3, 'review-design', 'Review design', 'design'),
  skill(4, 'split-into-work-items', 'Split into work items', 'work_items'),
  skill(5, 'triage-feedback', '🧪 Triage feedback, 日本語', 'feedback'),
  skill(6, 'glossary', 'Glossary', 'general'),
  skill(7, 'write-tests', 'Write tests', 'tests'),
]

describe('the "/" in the box', () => {
  test('opens at the start of the box or after a space, with the letters typed after it, at the caret', () => {
    expect(slashQueryAt('/', 1)).toEqual({ query: '', start: 0, end: 1 })
    expect(slashQueryAt('/rev', 4)).toEqual({ query: 'rev', start: 0, end: 4 })
    expect(slashQueryAt('Please /rev', 11)).toEqual({ query: 'rev', start: 7, end: 11 })
    expect(slashQueryAt('line one\n/des', 13)).toEqual({ query: 'des', start: 9, end: 13 })
    // the caret before the end: what follows must start a new word
    expect(slashQueryAt('/rev the spec', 4)).toEqual({ query: 'rev', start: 0, end: 4 })
    expect(slashQueryAt('/review', 4)).toBeNull()
    // not inside a word, a path or a URL, and not after a space
    for (const [text, caret] of [['a/b', 3], ['src/lock.ts', 4], ['https://x.test/', 15], ['/rev ', 5], ['//', 2], ['', 0]] as const) expect({ text, q: slashQueryAt(text, caret) }).toEqual({ text, q: null })
    // other scripts and emoji count as letters; more than 64 do not
    expect(slashQueryAt('/日本', 3)?.query).toBe('日本')
    expect(slashQueryAt('/🧪', 3)?.query).toBe('🧪')
    expect(slashQueryAt(`/${'x'.repeat(65)}`, 66)).toBeNull()
    // a caret outside the text
    expect(slashQueryAt('/a', 5)).toBeNull()
    expect(slashQueryAt('/a', -1)).toBeNull()
  })

  test('choosing takes the "/…" out of the box, with one space where it stood between words, and puts the caret there', () => {
    expect(withoutSlash('/rev', { query: 'rev', start: 0, end: 4 })).toEqual({ draft: '', caret: 0 })
    expect(withoutSlash('Please /rev this', { query: 'rev', start: 7, end: 11 })).toEqual({ draft: 'Please this', caret: 7 })
    expect(withoutSlash('Review it /', { query: '', start: 10, end: 11 })).toEqual({ draft: 'Review it ', caret: 10 })
  })
})

describe('filtering', () => {
  test('by name or title, in any case and Unicode form: the start of either first, then a word, then anywhere', () => {
    expect(matchRank(SKILLS[0]!, '')).toBe(0)
    expect(matchRank(SKILLS[0]!, 'REV')).toBe(0)
    expect(matchRank(SKILLS[0]!, 'requ')).toBe(1)
    expect(matchRank(SKILLS[0]!, 'quire')).toBe(2)
    expect(matchRank(SKILLS[0]!, 'review requ')).toBe(0)
    expect(matchRank(SKILLS[4]!, '日本')).toBe(1)
    expect(matchRank(SKILLS[4]!, 'ｔｒｉａｇｅ')).toBe(0)
    expect(matchRank(SKILLS[0]!, 'zzz')).toBeNull()
  })

  test('groups follow the categories, best matches first, then by title; nothing that does not match', () => {
    const all = filterSkills(SKILLS, '')
    expect(all.map((g) => g.category)).toEqual(['general', 'requirements', 'design', 'work_items', 'feedback', 'tests'])
    expect(all.find((g) => g.category === 'requirements')!.skills.map((s) => s.name)).toEqual(['requirements-writing-rules', 'review-requirements'])
    const rev = filterSkills(SKILLS, 'rev')
    expect(rev.map((g) => [g.category, g.skills.map((s) => s.name)])).toEqual([
      ['requirements', ['review-requirements']],
      ['design', ['review-design']],
    ])
    const req = filterSkills(SKILLS, 'requirements')
    // the one whose name starts with it before the one where it is a later word
    expect(flatSkills(req).map((s) => s.name)).toEqual(['requirements-writing-rules', 'review-requirements'])
    expect(filterSkills(SKILLS, 'nothing like it')).toEqual([])
    expect(filterSkills([], '')).toEqual([])
  })

  test('the arrows move around the options and wrap; Home and End go to the ends; other keys do not move', () => {
    expect([menuMove(0, 3, 'ArrowDown'), menuMove(2, 3, 'ArrowDown'), menuMove(0, 3, 'ArrowUp'), menuMove(1, 3, 'ArrowUp')]).toEqual([1, 0, 2, 0])
    expect([menuMove(-1, 3, 'ArrowDown'), menuMove(-1, 3, 'ArrowUp')]).toEqual([0, 2])
    expect([menuMove(1, 3, 'Home'), menuMove(0, 3, 'End')]).toEqual([0, 2])
    expect([menuMove(0, 3, 'Enter'), menuMove(0, 3, 'a'), menuMove(0, 0, 'ArrowDown')]).toEqual([null, null, null])
  })
})

describe('suggestions per page', () => {
  test("a work item's are the work item and test skills; a requirements document's the requirements skills; the lists' their own", () => {
    expect(contextSkillCategories({ kind: 'workItem', itemId: ID(9) })).toEqual(['work_items', 'tests'])
    expect(contextSkillCategories({ kind: 'feedbackItem', itemId: ID(9) })).toEqual(['feedback'])
    expect(contextSkillCategories({ kind: 'theme', themeId: ID(9) })).toEqual(['feedback'])
    expect(contextSkillCategories({ kind: 'knowledgeFile', fileId: ID(9) })).toEqual(['knowledge'])
    // TST-7: a bug's page suggests the test skills (Draft test cases finds the covering case)
    expect(contextSkillCategories({ kind: 'testBug', bugId: ID(9) })).toEqual(['tests'])
    expect(contextSkillCategories({ kind: 'page', page: 'items' })).toEqual(['work_items'])
    expect(contextSkillCategories({ kind: 'page', page: 'specs' })).toEqual(['requirements', 'design'])
    expect(contextSkillCategories({ kind: 'page', page: 'design' })).toEqual(['design'])
    expect(contextSkillCategories({ kind: 'page', page: 'settings' })).toEqual([])
    // a document's are its editor's to declare (by its kind)
    expect(contextSkillCategories({ kind: 'document', documentId: ID(9) })).toEqual([])
    expect(contextSkillCategories(null)).toEqual([])
    expect(['requirements', 'bugfix', 'product', 'feature', 'design', 'system_design', 'tasks', 'knowledge', 'steering', 'skill'].map(documentSkillCategories)).toEqual([
      ['requirements'],
      ['requirements'],
      ['requirements'],
      ['requirements'],
      ['design'],
      ['design'],
      ['work_items'],
      ['knowledge'],
      [],
      [],
    ])
  })

  test("the chips are the page's categories' skills, in their order and by title, at most four", () => {
    expect(suggestedSkills(SKILLS, ['requirements']).map((s) => s.name)).toEqual(['requirements-writing-rules', 'review-requirements'])
    // GRN-8: a copy of Nexgile's writing rules is no chip (the agent reads it by itself); a team's own skill of that name is
    const copy = SKILLS.map((s) => (s.name === 'requirements-writing-rules' ? { ...s, source: 'writing-rules/requirements' } : s))
    expect(suggestedSkills(copy, ['requirements']).map((s) => s.name)).toEqual(['review-requirements'])
    expect(isWritingRules({ source: 'writing-rules/design' })).toBe(true)
    expect([isWritingRules({ source: 'builtin/review-design' }), isWritingRules({ source: null }), isWritingRules({})]).toEqual([false, false, false])
    expect(suggestedSkills(SKILLS, ['work_items', 'tests']).map((s) => s.name)).toEqual(['split-into-work-items', 'write-tests'])
    expect(suggestedSkills(SKILLS, [])).toEqual([])
    const many = Array.from({ length: 9 }, (_, i) => skill(20 + i, `d-${i}`, `Design ${i}`, 'design'))
    expect(suggestedSkills(many, ['design'])).toHaveLength(4)
    // RPL-2: a skill for one kind of spec only takes no chip from the others; the "/" menu has it
    const migration: ChatSkill = { ...skill(40, 'data-migration-mapping', 'Data migration mapping', 'design'), source: 'builtin/data-migration-mapping' }
    expect(suggestedSkills([migration, ...many], ['design']).map((s) => s.name)).toEqual(['d-0', 'd-1', 'd-2', 'd-3'])
    expect(flatSkills(filterSkills([migration, ...many], 'data mig')).map((s) => s.name)).toEqual(['data-migration-mapping'])
    // SCP-5: Quality targets has its button in the document's toolbar
    const quality: ChatSkill = { ...skill(41, 'quality-targets', 'Quality targets', 'requirements'), source: 'builtin/quality-targets' }
    const review: ChatSkill = { ...skill(42, 'review-requirements', 'Review requirements', 'requirements'), source: 'builtin/review-requirements' }
    // SCP-1: Demand list works on a list of demands, not on a document
    const demands: ChatSkill = { ...skill(43, 'demand-list', 'Demand list', 'requirements'), source: 'builtin/demand-list' }
    // RPL-1: Parity works on two projects, not on a document
    const parity: ChatSkill = { ...skill(44, 'parity', 'Parity', 'requirements'), source: 'builtin/parity' }
    // SCP-12: Missing topics has its button on the page Topics
    const topics: ChatSkill = { ...skill(45, 'missing-topics', 'Missing topics', 'requirements'), source: 'builtin/missing-topics' }
    // SCP-6: Questions for each role has its button on the page Questions for people
    const people: ChatSkill = { ...skill(46, 'questions-for-roles', 'Questions for each role', 'requirements'), source: 'builtin/questions-for-roles' }
    // SCP-10: Bring copies together has its button in the project's settings, Variants
    const copies: ChatSkill = { ...skill(47, 'bring-copies-together', 'Bring copies together', 'requirements'), source: 'builtin/bring-copies-together' }
    expect(suggestedSkills([copies, demands, topics, parity, people, quality, review], ['requirements']).map((s) => s.name)).toEqual(['review-requirements'])
    // SCP-14: Link requirements to goals has its button on the page Goals
    const goals: ChatSkill = { ...skill(48, 'link-to-goals', 'Link requirements to goals', 'requirements'), source: 'builtin/link-to-goals' }
    expect(suggestedSkills([goals, copies, demands, topics, parity, people, quality, review], ['requirements']).map((s) => s.name)).toEqual(['review-requirements'])
    // DSI-7: Describe AI behaviour is offered by AI behaviour in the document's toolbar
    const ai: ChatSkill = { ...skill(49, 'describe-ai-behavior', 'Describe AI behaviour', 'requirements'), source: 'builtin/describe-ai-behavior' }
    expect(suggestedSkills([ai, goals, review], ['requirements']).map((s) => s.name)).toEqual(['review-requirements'])
    // RPO-10: Compare releases has its button on the page Releases
    const releases: ChatSkill = { ...skill(46, 'compare-releases', 'Compare releases', 'knowledge'), source: 'builtin/compare-releases' }
    expect(suggestedSkills([releases], ['knowledge'])).toEqual([])
    expect(flatSkills(filterSkills([quality, review], 'quality')).map((s) => s.name)).toEqual(['quality-targets'])
  })

  test("a skill from the list keeps what the menu shows; a built-in skill's copy says so", () => {
    const summary = { id: ID(1), name: 'requirements-writing-rules', title: 'Requirements writing rules', description: 'How to write them.', category: 'requirements', source: 'writing-rules/requirements' } as Pick<SkillSummary, 'id' | 'name' | 'title' | 'description' | 'category' | 'source'>
    expect(chatSkillOf(summary)).toEqual({ id: ID(1), name: 'requirements-writing-rules', title: 'Requirements writing rules', description: 'How to write them.', category: 'requirements', builtin: true, library: false, source: 'writing-rules/requirements' })
    expect(chatSkillOf({ ...summary, source: null }).builtin).toBe(false)
    // #1123: a skill of the organisation's library is not one of Nexgile's
    const shared = chatSkillOf({ ...summary, source: `library/${ID(9)}` })
    expect([shared.builtin, shared.library]).toEqual([false, true])
  })

  test("a message's skills by title, a deleted one marked", () => {
    expect(skillTitles([{ id: ID(1), name: 'a', title: 'Review', deleted: false }, { id: ID(2), name: 'b', title: 'Gone', deleted: true }], (t) => `${t} (deleted)`)).toEqual(['Review', 'Gone (deleted)'])
    expect(skillTitles(undefined, (t) => t)).toEqual([])
  })
})

describe("the project's skills, read once", () => {
  const summary = (n: number) => ({ id: ID(n), projectId: ID(99), name: `s-${n}`, title: `S ${n}`, description: null, category: 'general', issues: [], source: null, protected: false, sourceVersion: null, newerVersion: null, revision: 1, sizeBytes: 1, createdAt: '2026-12-19T00:00:00.000Z', updatedAt: '2026-12-19T00:00:00.000Z' })

  test('read once, again only after a minute or when forced; reads at once share one request', async () => {
    let calls = 0
    let at = 0
    const client = { call: async () => (calls++, { items: [summary(1)] }) } as unknown as SkillsClient
    const source = createSkillsSource(client, ID(98), ID(99), () => at)
    expect(source.snapshot()).toEqual({ status: 'idle', skills: [] })
    await Promise.all([source.load(), source.load()])
    expect(calls).toBe(1)
    expect(source.snapshot().status).toBe('ready')
    expect(source.snapshot().skills.map((s) => s.name)).toEqual(['s-1'])
    await source.load()
    expect(calls).toBe(1)
    at = SKILLS_FRESH_MS
    await source.load()
    expect(calls).toBe(2)
    await source.load({ force: true })
    expect(calls).toBe(3)
  })

  test('a failed read says so; a list shown before stays when a later read fails', async () => {
    let fail = true
    const client = {
      call: async () => {
        if (fail) throw Object.assign(new Error('down'), { status: 503 })
        return { items: [summary(2)] }
      },
    } as unknown as SkillsClient
    const source = createSkillsSource(client, ID(98), ID(99), () => 0)
    const seen: string[] = []
    source.subscribe(() => seen.push(source.snapshot().status))
    await source.load()
    expect(source.snapshot()).toEqual({ status: 'failed', skills: [] })
    fail = false
    await source.load()
    expect(source.snapshot().skills.map((s) => s.name)).toEqual(['s-2'])
    fail = true
    await source.load({ force: true })
    expect(source.snapshot().status).toBe('ready')
    expect(seen).toEqual(['loading', 'failed', 'loading', 'ready'])
  })
})
