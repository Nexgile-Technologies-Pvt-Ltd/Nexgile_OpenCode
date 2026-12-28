/** LRN-4: the rules of what a team's skills learn from (rules.ts), and those of places.ts that need no database. */
import { describe, expect, test } from 'bun:test'
import { LEARNING_PLACE_KINDS, SKILL_LEARNING_LIMITS, SPECS_SKILL_PROPOSAL_ROUTES, type LearningCounts, type LearningPlaceKind } from '@nexgile/platform-client'
import { bare, changedRightAfter, chatLines, nearest, type TakenSuggestion } from '../places.ts'
import { applyEdits, countsInWords, evidenceOf, frontMatterProblem, isEnough, mayComeAgain, numbered, saysACount, seenInWords, short, theSame, type Comparable, type FoundPlace } from '../rules.ts'
import { numbersInWords } from '../runs.ts'

const L = SKILL_LEARNING_LIMITS
const found = (k: LearningPlaceKind, id: string, person: string | null, at: string): FoundPlace => ({ k, e: 'shared', id, doc: null, item: null, automation: null, person, at: `${at}T10:00:00.000Z` })
const none = () => Object.fromEntries(LEARNING_PLACE_KINDS.map((k) => [k, []])) as unknown as Record<LearningPlaceKind, FoundPlace[]>
const countsOf = (over: Partial<Record<LearningPlaceKind, [found: number, read?: number]>> = {}): LearningCounts =>
  Object.fromEntries(LEARNING_PLACE_KINDS.map((k) => [k, { found: over[k]?.[0] ?? 0, read: over[k]?.[1] ?? over[k]?.[0] ?? 0 }])) as LearningCounts

describe('the places of a run', () => {
  test('the kinds take turns, people become numbers, and no id of a person is left', () => {
    const places = numbered({ ...none(), chat: [found('chat', 'c1', 'ada', '2026-12-03'), found('chat', 'c2', 'bob', '2026-12-02'), found('chat', 'c3', null, '2026-12-01')], run: [found('run', 'r1', 'ada', '2026-12-03')] })
    expect(places.map((p) => [p.no, p.id, p.p])).toEqual([[1, 'c1', 1], [2, 'r1', 1], [3, 'c2', 2], [4, 'c3', null]])
    expect(JSON.stringify(places)).not.toContain('ada')
    expect(numbered(none())).toEqual([])
  })

  test('each place counts once; days are those of UTC; somebody unknown is nobody', () => {
    const places = numbered({ ...none(), chat: [found('chat', 'c1', 'ada', '2026-12-03'), found('chat', 'c2', 'ada', '2026-12-03'), found('chat', 'c3', null, '2026-12-01')] })
    const counts = countsOf({ chat: [11] })
    expect(evidenceOf([...places, ...places], counts)).toEqual({ places: 3, people: 1, days: 2, seen: { chat: [3, 11] } })
    expect(evidenceOf([], counts)).toEqual({ places: 0, people: 0, days: 0, seen: {} })
  })

  test('three places, of two people or two days', () => {
    for (const [places, people, days, is] of [[3, 2, 1, true], [3, 1, 2, true], [3, 0, 2, true], [3, 1, 1, false], [2, 2, 2, false], [200, 1, 1, false], [0, 0, 0, false]] as Array<[number, number, number, boolean]>) {
      expect([places, people, days, isEnough({ places, people, days })]).toEqual([places, people, days, is])
    }
  })

  test('what there is, and what a pattern rests on, in words', () => {
    expect(countsInWords(countsOf({ chat: [1], suggestion: [5000, 200] }))).toBe(
      '1 shared chat; no comments of an agent rated not useful; no findings a person called not a problem; the newest 200 of 5,000 suggestions of an agent rejected or changed right after; no runs that failed or were sent back',
    )
    expect(seenInWords({ places: 10, people: 4, days: 6, seen: { chat: [8, 11], finding: [2, 5] } })).toBe('8 of 11 shared chats and 2 of 5 findings a person called not a problem, by 4 people on 6 days')
    expect(seenInWords({ places: 3, people: 0, days: 1, seen: { run: [3, 3] } })).toBe('3 of 3 runs that failed or were sent back, on 1 day')
    expect(numbersInWords([1, 3, 4, 6, 7, 8, 20])).toBe('1, 3, 4, 6 to 8, 20')
    expect(numbersInWords([])).toBe('')
  })
})

describe('a change of a skill', () => {
  const skill = '---\nname: review\ndescription: Review.\ncategory: requirements\n---\n\n# Review\n\n- Ask once.\n- Ask twice.\n'

  test('each piece stands there once; the second edit is made on what the first one left; nothing of it when one does not fit', () => {
    expect(applyEdits(skill, [{ find: '- Ask once.', put: '- Ask once.\n- Ask why.' }])).toEqual({ ok: true, text: skill.replace('- Ask once.', '- Ask once.\n- Ask why.') })
    expect(applyEdits(skill, [{ find: '- Ask once.\n', put: '' }, { find: '- Ask', put: '- Never ask' }])).toMatchObject({ ok: true, text: expect.stringContaining('- Never ask twice.') })
    expect(applyEdits(skill, [{ find: '- Ask once.', put: 'x' }, { find: '- Ask once.', put: 'y' }])).toEqual({ ok: false, edit: 1, why: 'not_found' })
    expect(applyEdits(skill, [{ find: '- Ask', put: 'x' }])).toEqual({ ok: false, edit: 0, why: 'twice' })
    // overlapping places count as two
    expect(applyEdits('aaa', [{ find: 'aa', put: 'b' }])).toEqual({ ok: false, edit: 0, why: 'twice' })
    // a replacement is words, not a pattern
    expect(applyEdits('Costs: x', [{ find: 'x', put: "$& $1 $'" }])).toEqual({ ok: true, text: "Costs: $& $1 $'" })
  })

  test('without a piece to find it goes to the end, after one empty line', () => {
    expect(applyEdits('# A\n\n\n', [{ find: '', put: '\n\nMore.' }])).toEqual({ ok: true, text: '# A\n\nMore.\n' })
    expect(applyEdits('', [{ find: '', put: 'More.' }])).toMatchObject({ ok: true, text: expect.stringContaining('More.\n') })
  })

  test('the first lines keep the name, the category and the rules, and stay readable', () => {
    expect(frontMatterProblem(skill, skill.replace('Ask once', 'Ask'))).toBeNull()
    expect(frontMatterProblem(skill, skill.replace('description: Review.', 'description: Review it well.'))).toBeNull()
    for (const [from, to] of [['name: review', 'name: approve'], ['category: requirements', 'category: design'], ['---\nname', 'name']]) {
      expect(frontMatterProblem(skill, skill.replace(from!, to!))).toEqual(expect.any(String))
    }
  })
})

describe('the same proposal', () => {
  const places = (...ids: string[]) => ids.map((id) => ({ k: 'chat' as const, id }))
  const one: Comparable = { kind: 'change_skill', target: 's1', adds: 'Say what happens when a step fails.', saw: 'People asked for the failure of each step.', evidence: places('a', 'b', 'c', 'd', 'e'), runId: 'r1' }
  const is = (over: Partial<Comparable>, before: Comparable[] = [one]) => theSame({ ...one, runId: 'r2', ...over }, before).length > 0

  test('like words, or the same places in another night; not another skill or another kind', () => {
    const other = { adds: 'Name the owner.', saw: 'Nobody knew whom to ask.' }
    expect(is({})).toBe(true)
    expect(is({ target: 's2' })).toBe(false)
    expect(is({ kind: 'new_skill', target: null })).toBe(false)
    expect(is({ saw: 'Else.', evidence: places('x', 'y', 'z') })).toBe(true)
    expect(is({ ...other, evidence: places('x', 'y', 'z') })).toBe(false)
    expect(is({ ...other, evidence: places('a', 'b', 'c', 'd', 'x', 'y') })).toBe(true)
    expect(is({ ...other, evidence: places('a', 'b', 'c', 'x', 'y') })).toBe(false)
    // the same sentence for other words is the same; two sentences that only begin alike are not
    expect(is({ adds: 'Name the owner.', evidence: places('x', 'y', 'z') })).toBe(true)
    expect(is({ adds: 'Name the owner.', saw: 'People asked for the owner of each number.', evidence: places('x', 'y', 'z') })).toBe(false)
    // one run knows what it proposed itself
    expect(is({ ...other, runId: 'r1' })).toBe(false)
    // a run that is deleted: nobody knows, so the places tell
    expect(is({ ...other }, [{ ...one, runId: null }])).toBe(true)
  })

  test('when several proposals rest on the same places, the words alone decide', () => {
    const second = { ...one, adds: 'Give an example.', saw: 'An example was missing.' }
    expect(is({ adds: 'Name the owner.', saw: 'Nobody knew whom to ask.' }, [one, second])).toBe(false)
    expect(is({ adds: 'Give an example.', saw: 'Nobody knew whom to ask.' }, [one, second])).toBe(true)
  })

  test('a removal of the same thing is the same whatever is said', () => {
    expect(is({ kind: 'remove_skill', adds: '', saw: 'Nobody uses it.', evidence: places('x') }, [{ ...one, kind: 'remove_skill', adds: '' }])).toBe(true)
  })

  test('it comes again on twice as many places, once it is decided', () => {
    expect([mayComeAgain({ state: 'rejected', places: 8 }, { places: 15 }), mayComeAgain({ state: 'rejected', places: 8 }, { places: 16 }), mayComeAgain({ state: 'accepted', places: 3 }, { places: 6 }), mayComeAgain({ state: 'waits', places: 3 }, { places: 200 })]).toEqual([false, true, true, false])
  })
})

describe('words', () => {
  test('a count in the sentence is told; a number of something else is not', () => {
    for (const saw of ['In 8 of 11 chats', '8 of the 11', '70% asked', '70 percent', '3 people', '12 suggestions were', 'asked 5 times', 'on 4 days']) expect([saw, saysACount(saw)]).toEqual([saw, true])
    for (const saw of ['Amounts were rounded to 2 decimals.', 'The answer named version 3 of the plan.', 'Nobody said what happens after 15 minutes.', 'People asked.']) expect([saw, saysACount(saw)]).toEqual([saw, false])
  })

  test('cut to one paragraph, by characters and not by halves of them', () => {
    expect(short('  a \n\n b\t c ', 10)).toBe('a b c')
    expect(short('😀😀😀😀', 3)).toBe('😀😀…')
    expect(short('abc', 3)).toBe('abc')
  })

  test('a chat: what the person asked, with how each answer began; when it is long, the first question and the last ones', () => {
    const agent = (text: string) => ({ role: 'agent' as const, text })
    const person = (text: string, answers?: { items: Array<{ question: string; answer: string }>; note?: string | null }) => ({ role: 'person' as const, text, ...(answers ? { answers } : {}) })
    expect(chatLines([person('Write it.'), agent('Done.\nMore.'), person('', { items: [{ question: 'Which one?', answer: 'The second.' }], note: 'Please.' })], 1500)).toEqual(['Person: Write it.', 'Agent: Done. More.', 'Person: Which one? The second. Please.'])
    const long = chatLines([person('First.'), ...Array.from({ length: 60 }, (_, i) => [person(`Question ${i} ${'x'.repeat(80)}`), agent('y'.repeat(300))]).flat(), person('Last.')], 1500)
    expect([long[0], long.at(-1), long.join('\n').length <= 1500, long.some((l) => l.startsWith('Agent'))]).toEqual(['Person: First.', 'Person: Last.', true, false])
    expect(chatLines([], 1500)).toEqual([])
  })

  test('the paragraph that was changed is found by its words', () => {
    const text = '# Export\n\nThe export runs each night and writes a log.\n\n- One item.\n'
    expect(nearest(text, 'The export runs each night and MUST write a log.')).toBe('The export runs each night and writes a log.')
    expect(nearest(text, 'Something about a basket and its price.')).toBeNull()
    expect(nearest('', 'x')).toBeNull()
  })
})

describe('changed right after', () => {
  const at = new Date('2026-12-10T10:00:00Z')
  const hour = (h: number) => new Date(at.getTime() + h * 3_600_000)
  const taken = (over: Partial<TakenSuggestion>): TakenSuggestion => ({ id: 's', doc: 'd', person: 'p', at, after: 'The **button** is round and stands on the right.', later: 'The button is round and stands on the right.', ...over })
  const is = (over: Partial<TakenSuggestion>, replaced: Parameters<typeof changedRightAfter>[1] = []) => changedRightAfter([taken(over)], replaced).length === 1

  test('its words are gone a day later; marks and line breaks are no change; too few words tell nothing', () => {
    expect(is({})).toBe(false)
    expect(is({ later: 'Before. The button is round\nand stands on the right. After.' })).toBe(false)
    expect(is({ later: 'The button is square.' })).toBe(true)
    expect(is({ later: '' })).toBe(true)
    expect(is({ later: null })).toBe(false)
    expect(is({ after: 'Too short.', later: 'x' })).toBe(false)
    expect(is({ after: '———————————————————————————', later: 'x' })).toBe(false)
  })

  test('not when a later suggestion of the agent replaced them within the day', () => {
    const before = 'The button is round and stands on the right.'
    expect(is({ later: 'New.' }, [{ doc: 'd', at: hour(2), before }])).toBe(false)
    for (const r of [{ doc: 'other', at: hour(2), before }, { doc: 'd', at: hour(25), before }, { doc: 'd', at: hour(-1), before }, { doc: 'd', at: hour(2), before: 'Short.' }, { doc: 'd', at: hour(2), before: 'Something else that stood there.' }]) {
      expect(is({ later: 'New.' }, [r])).toBe(true)
    }
  })

  test('letters and digits of every language', () => {
    expect(bare('**Größe:** 3 € – 日本語!')).toBe('größe 3 日本語')
  })
})

test('nothing of the module names a table of the private chats', async () => {
  for (const file of ['places.ts', 'runs.ts', 'proposals.ts', 'routes.ts', 'rules.ts']) {
    const source = await Bun.file(new URL(`../${file}`, import.meta.url)).text()
    expect([file, /spec_agent_chat|agentChat|agent_chat_messages/.exec(source)?.[0]]).toEqual([file, undefined])
  }
})

test('the schemas: what a person may send, and what comes back', () => {
  const { 'specs.skillProposals.reject': reject, 'specs.skillProposals.list': list } = SPECS_SKILL_PROPOSAL_ROUTES
  const okBody = (b: unknown) => reject.body.safeParse(b).success
  expect([okBody({}), okBody({ reason: ' No. ' }), okBody({ reason: 'x'.repeat(L.reasonChars) })]).toEqual([true, true, true])
  expect([okBody({ reason: '  ' }), okBody({ reason: 'x'.repeat(L.reasonChars + 1) }), okBody({ reason: 'a\u202Eb' }), okBody({ state: 'accepted' }), okBody(null)]).toEqual([false, false, false, false, false])
  expect(list.query.parse({})).toMatchObject({ state: 'waits' })
  expect(list.query.safeParse({ state: 'accepted' }).success).toBe(false)
})
