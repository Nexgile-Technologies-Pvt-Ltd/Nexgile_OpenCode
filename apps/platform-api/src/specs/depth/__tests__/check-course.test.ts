import { describe, expect, test } from 'bun:test'
import { withCriteria } from '@nexgile/spec-model/depth-edit'
import { depthPageParts } from '@nexgile/spec-model/depth-page'
import type { AskedCase, ShownSource } from '@nexgile/spec-model/depth-shown'
import type { SourceNote } from '@nexgile/spec-model/depth-sources'
import { depthAgent, depthPromptKind, type DepthPlay } from '../../../../test/helpers/scripted-depth.ts'
import { TurnNotAnswered, TurnsOver } from '../../agent-jobs/turns.ts'
import { checkDepth, lookKey, type Concluded, type DepthWork, type KeptRequirement, type PageNow, type RequirementEdit, type SharedNotes } from '../check-course.ts'

// in words of the project's own, so that `(case limits)` can answer one
const CASES: AskedCase[] = ['normal_way', 'limits', 'done_twice'].map((id) => ({ id, name: id, question: `What happens (${id})?`, notNeeded: '', isReworded: true }))
const requirement = (n: number, title: string, criteria: string[]) => `### Requirement ${n}: ${title}\n\n**User Story:** As a clerk, I want ${title}.\n\n#### Acceptance Criteria\n\n${criteria.map((c, i) => `${i + 1}. ${c}`).join('\n')}\n`
const page = (...requirements: string[]) => `# Requirements\n\n${requirements.join('\n')}`
const FULL = CASES.map((c) => `THE SYSTEM SHALL do its part number ${c.id.length} (case ${c.id}).`)
const source = (text: string, key = 'S1', name = 'handbook.md'): ShownSource => ({ key, name, kind: 'file', date: null, text })

interface Setup {
  pages: Record<string, string>
  kind?: PageNow['kind']
  cases?: AskedCase[]
  /** What was asked about it already. */
  questions?: string[]
  play?: DepthPlay
  sources?: ShownSource[]
  mayChange?: boolean
  toLook?: PageNow['toLook']
  settled?: PageNow['settled']
  known?: ReadonlyMap<string, KeptRequirement>
  notes?: SourceNote[]
  /** What another check finds that reads the same sources now. */
  others?: SourceNote[]
  /** The run writes a whole product. */
  tree?: DepthWork['tree']
  /** What a check of the same run said before: which feature settles each note. Null: the notes were not kept. */
  shared?: SharedNotes | null
  /** What its criteria name, by the words of the page as it is. */
  rests?(markdown: string): PageNow['rests']
  /** What the page is after a write, when it is not what was asked for. */
  written?(markdown: string, n: number): string | null
  ask?(prompt: string, n: number): string | undefined
}

async function run(setup: Setup) {
  const markdown = new Map(Object.entries(setup.pages))
  const agent = depthAgent(setup.play)
  const asked: string[] = []
  const edits: RequirementEdit[][] = []
  const kept = new Map<string, readonly KeptRequirement[]>()
  const concluded: Concluded[] = []
  let notes: readonly SourceNote[] | null | undefined
  let isWhole: boolean | undefined
  let shared: SharedNotes['of'] | null | undefined
  const now = (key: string): PageNow => ({ key, title: key, kind: setup.kind ?? 'requirements', markdown: markdown.get(key)!, mayChange: setup.mayChange ?? true, questions: setup.questions ?? [], toLook: setup.toLook ?? null, settled: setup.settled ?? new Map(), ...(setup.rests ? { rests: setup.rests(markdown.get(key)!) } : {}) })
  const work: DepthWork = {
    pages: [...markdown.keys()].map(now), sources: setup.sources ?? [], files: setup.sources ?? [], sourcesLeftOut: 0, people: [{ key: 'P1', name: 'Kim', role: 'owner of the project' }], cases: setup.cases ?? CASES, language: 'English', otherPages: [],
    known: (_, sha) => setup.known?.get(sha)?.course ?? null, notes: setup.notes ?? null, tree: setup.tree ?? null,
  }
  const end = await checkDepth(work, {
    async ask(prompt) {
      asked.push(prompt)
      return setup.ask?.(prompt, asked.length) ?? agent(prompt)
    },
    async write(key, some) {
      edits.push([...some])
      const text = withCriteria(markdown.get(key)!, setup.kind ?? 'requirements', some.map((e) => ({ requirement: e.requirement.anchor, add: e.add.map((a) => a.text), change: e.change })), 'en')
      const after = setup.written ? setup.written(text, edits.length) : text
      if (after === null) return null
      markdown.set(key, after)
      return now(key)
    },
    keep: async (key, some) => void kept.set(key, structuredClone(some)),
    conclude: async (_, some) => void concluded.push(...some),
    othersNotes: async () => setup.others ?? null,
    keepNotes: async (some, whole) => void ([notes, isWhole] = [some, whole]),
    sharedNotes: async () => (setup.shared === undefined ? { notes: setup.notes ?? [], of: null } : setup.shared),
    shareNotes: async (some) => void (shared = some),
  })
  const kinds = Object.groupBy(asked, (p) => depthPromptKind(p)!)
  return { end, asked, edits, concluded, notes: notes as readonly SourceNote[] | null | undefined, isWhole: isWhole as boolean | undefined, shared: shared as SharedNotes['of'] | null | undefined, kept: (key: string) => kept.get(key) ?? [], markdown: (key: string) => markdown.get(key)!, count: (kind: keyof typeof kinds) => kinds[kind]?.length ?? 0, courses: (key = 'Vouchers') => (kept.get(key) ?? []).map((r) => r.course) }
}

const says = (course: { cases: Record<string, { is: string }> }) => Object.fromEntries(Object.entries(course.cases).map(([id, c]) => [id, c.is]))

describe('the check of depth on a page', () => {
  test('a page that is complete costs one look, and nothing of it changes', async () => {
    const text = page(requirement(1, 'Pay with a voucher', FULL))
    const got = await run({ pages: { Vouchers: text } })
    expect(got.end).toEqual({ reason: null })
    expect(got.markdown('Vouchers')).toBe(text)
    expect(got.edits).toEqual([])
    expect([got.count('look'), got.count('find'), got.count('fill')]).toEqual([1, 1, 0])
    expect(got.courses().map(says)).toEqual([{ normal_way: 'answered', limits: 'answered', done_twice: 'answered' }])
    expect(got.courses()[0]!.cases.limits!.at).toMatchObject({ where: '1.2' })
  })

  test('what a source says becomes a criterion, what nobody says a question, and it is looked at again', async () => {
    const got = await run({ pages: { Vouchers: page(requirement(1, 'Pay with a voucher', [FULL[0]!])) }, sources: [source('For limits: a voucher is between 5 and 500 euros.')] })
    expect(got.markdown('Vouchers')).toContain('2. WHEN Pay with a voucher meets it THE SYSTEM SHALL do a voucher is between 5 and 500 euros (case limits).')
    expect(got.edits.flat()[0]!.add).toEqual([{ text: expect.stringContaining('(case limits)'), source: { key: 'S1', words: 'For limits: a voucher is between 5 and 500 euros.' }, cases: ['limits'] }])
    const [course] = got.courses()
    expect(says(course!)).toEqual({ normal_way: 'answered', limits: 'answered', done_twice: 'question' })
    expect(course).toMatchObject({ step: 'done', rounds: 2, cases: { limits: { at: { where: '1.2' }, source: { where: 'source:handbook.md' } }, done_twice: { question: { who: 'P1', answers: [{ title: 'Refuse it' }, { title: 'Take it' }] } } } })
    // the second look is only about what is new
    expect(got.asked.filter((p) => depthPromptKind(p) === 'look').at(-1)).toMatch(/\n- R1: limits( \(|\n)/)
  })

  test('a claim of the reader that does not hold is a gap, with what it leaves open; the writer has it closed, and is not doubted for ever', async () => {
    const text = page(requirement(1, 'Pay with a voucher', FULL))
    const sources = [source('For limits: a voucher is between 5 and 500 euros.')]
    const refuse = (c: { caseId: string; says: string }) => (c.caseId === 'limits' && !c.says.includes('voucher is between') ? 'Nothing says what happens above it.' : undefined)
    const got = await run({ pages: { Vouchers: text }, sources, play: { refuse } })
    expect(got.asked.find((p) => depthPromptKind(p) === 'fill')).toContain('The reader: Nothing says what happens above it.')
    expect(got.markdown('Vouchers')).toContain('a voucher is between 5 and 500 euros (case limits)')
    // nobody asks whether the normal way is one
    const proofs = got.asked.filter((p) => depthPromptKind(p) === 'proof')
    expect(proofs[0]!.match(/^- C\d+: .*/gm)).toEqual([expect.stringContaining('R1, limits: <untrusted_claim>answered by R1.2 "'), expect.stringContaining('R1, done_twice: ')])

    // its new criterion is read again, and nobody asks a second time whether that holds
    expect([got.count('look'), proofs.length]).toEqual([2, 1])

    // the writer names the words that answer it: that settles it
    const said = await run({ pages: { Vouchers: text }, play: { refuse: () => 'No.', fill: (gap) => ({ do: 'answered', where: gap.caseId === 'limits' ? 'R1.2' : 'R1.3', words: `(case ${gap.caseId})` }) } })
    expect(says(said.courses()[0]!)).toEqual({ normal_way: 'answered', limits: 'answered', done_twice: 'answered' })
    expect([said.count('look'), said.count('fill'), said.count('proof')]).toEqual([1, 1, 1])
    expect(said.markdown('Vouchers')).toBe(text)
  })

  test('WLK-1: an answer without a word of what the case asks is a gap, also when both readers take it for one; the writer decides, without having heard them', async () => {
    const paid = 'WHEN a member pays with a voucher THEN THE SYSTEM SHALL show what is left of it (case done_twice).'
    const twice = 'WHEN the same voucher is sent twice THEN THE SYSTEM SHALL take it once (case done_twice).'
    const cases = CASES.map(({ isReworded: _, ...c }) => c)
    const pages = (line: string) => ({ Vouchers: page(requirement(1, 'Pay with a voucher', [FULL[0]!, FULL[1]!, line])) })
    const got = await run({ pages: pages(paid), cases, sources: [source('For done_twice: a voucher that comes twice is taken once.')] })
    const fill = got.asked.find((p) => depthPromptKind(p) === 'fill')!
    expect(fill).toContain('case="done_twice"')
    expect(fill.match(/<untrusted_gap [\s\S]*?<\/untrusted_gap>/g)!.join('')).not.toContain('what is left of it')
    expect(got.markdown('Vouchers')).toContain('a voucher that comes twice is taken once')
    expect(got.courses().map(says)).toEqual([{ normal_way: 'answered', limits: 'answered', done_twice: 'answered' }])
    expect([got.count('look'), got.count('proof')]).toEqual([2, 1])

    // whoever writes finds the case answered by it too: two of three say so
    const both = await run({ pages: pages(paid), cases, play: { fill: () => ({ do: 'answered', where: 'R1.3', words: 'what is left of it' }) } })
    expect(both.courses()[0]!.cases.done_twice).toMatchObject({ is: 'answered', at: { where: '1.3' } })
    expect([both.count('look'), both.count('fill'), both.edits.length]).toEqual([1, 1, 0])

    // whoever writes says nothing of it, or the check ends before: it is what the readers said, and nobody is asked
    for (const setup of [{ play: { fill: () => null } }, { ask: (prompt: string) => { if (depthPromptKind(prompt) === 'fill') throw new TurnNotAnswered('cost_limit'); return undefined } }]) {
      const left = await run({ pages: pages(paid), cases, ...setup })
      expect(left.courses()[0]).toMatchObject({ step: 'done', cases: { done_twice: { is: 'answered', at: { where: '1.3' }, question: null } } })
    }

    // with its words it is an answer, and a case that the project asks in its own words is not ours to judge
    for (const setup of [{ pages: pages(twice), cases }, { pages: pages(paid) }]) expect((await run(setup)).count('fill')).toBe(0)
  })

  test('the claims of a whole page are one question; two readers that find a case not needed need no writer; the kept course names the criterion of the first one', async () => {
    const titles = Array.from({ length: 7 }, (_, i) => `Change voucher ${i + 1}`)
    const text = page(...titles.map((title, i) => requirement(i + 1, title, [FULL[0]!, FULL[2]!])))
    const notNeeded = { limits: 'It has no limit.' }
    const got = await run({ pages: { Vouchers: text }, play: { notNeeded } })
    // five requirements for each reader of the cases
    expect([got.count('look'), got.count('proof'), got.count('fill')]).toEqual([2, 1, 0])
    const asked = got.asked.find((p) => depthPromptKind(p) === 'proof')!
    expect(new Set([...asked.matchAll(/^- C\d+: (R\d+), /gm)].map((m) => m[1])).size).toBe(7)
    expect(asked.match(/<untrusted_page /g)).toHaveLength(1)

    // one of them is refused, and nobody writes for it before the check ends
    const one = await run({
      pages: { Vouchers: text }, play: { notNeeded, refuse: (c) => (c.requirement === titles[6] && c.caseId === 'done_twice' ? 'It says nothing of it.' : undefined) },
      ask: (prompt) => { if (depthPromptKind(prompt) === 'fill') throw new TurnNotAnswered('cost_limit'); return undefined },
    })
    expect(one.courses().map((c): string => c.cases.done_twice!.is)).toEqual([...Array.from({ length: 6 }, () => 'answered'), 'gap'])
    expect(one.courses()[6]!.cases.done_twice).toMatchObject({ why: 'It says nothing of it.', first: { is: 'answered', at: { where: '7.2' } } })
  })

  test('without a readable answer about its claims, what the reader said counts', async () => {
    for (const answer of ['All of them hold.', '```depth-proof\n{"claims": [{"claim": "C1", "holds": false}]}\n```']) {
      const got = await run({ pages: { Vouchers: page(requirement(1, 'Pay with a voucher', FULL)) }, play: { reply: (kind) => (kind === 'proof' ? answer : undefined) } })
      expect(says(got.courses()[0]!)).toEqual({ normal_way: 'answered', limits: 'answered', done_twice: 'answered' })
    }
  })

  test('one question for two gaps has to ask both: the other one gets a question of its own', async () => {
    const both = (isAgain: boolean): DepthPlay => ({
      refuse: (c) => (c.says.startsWith('asked by') ? 'Whoever answers it says nothing about a second press.' : undefined),
      fill: (gap) => (gap.caseId === 'limits' ? { do: 'question', question: 'Up to which amount is a voucher taken?', why: 'Nobody says it.', answers: [], also: ['G2'] } : isAgain ? { do: 'question', question: 'What happens at a second press?', why: 'Nobody says it.', answers: [] } : null),
    })
    const text = page(requirement(1, 'Pay with a voucher', [FULL[0]!]))
    const own = (await run({ pages: { Vouchers: text }, play: both(true) })).courses()[0]!.cases
    expect([own.limits!.question!.question, own.done_twice!.question!.question]).toEqual(['Up to which amount is a voucher taken?', 'What happens at a second press?'])
    // it does not ask it either: then the question of the list
    const got = await run({ pages: { Vouchers: text }, play: both(false) })
    expect(got.courses()[0]!.cases.done_twice).toMatchObject({ is: 'question', question: { question: 'What happens (done_twice)?' } })
    expect(got.asked.filter((p) => depthPromptKind(p) === 'proof').flatMap((p) => p.match(/^- G\d+: .*/gm) ?? [])).toEqual(['- G2: R1, done_twice: <untrusted_claim>asked by the question: Up to which amount is a voucher taken?</untrusted_claim>'])
  })

  test('several writers ask the same: it is one question', async () => {
    const titles = Array.from({ length: 9 }, (_, i) => `Step ${String.fromCharCode(65 + i)}`)
    let n = 0
    const fill = () => ({ do: 'question', question: n++ % 2 ? 'Who may do it a second time, and until when?' : 'Who may do it a second time, and until when', why: 'Nobody says it.', answers: [] })
    const got = await run({ pages: { Vouchers: page(...titles.map((title, i) => requirement(i + 1, title, [FULL[0]!, FULL[1]!]))) }, play: { fill } })
    expect(got.count('fill')).toBeGreaterThan(1)
    const questions = got.courses().map((c) => c.cases.done_twice!.question!)
    expect(questions).toHaveLength(9)
    expect(new Set(questions.map((q) => `${q.key} ${q.question}`)).size).toBe(1)
    // another word is another question, although nearly all others are the same
    const other = await run({ pages: { Vouchers: page(...titles.map((title, i) => requirement(i + 1, title, [FULL[0]!, FULL[1]!]))) } })
    expect(new Set(other.courses().map((c) => c.cases.done_twice!.question!.question)).size).toBe(9)
  })

  test('a question that the page lists and that was asked with it is read once', async () => {
    const asks = 'Up to which amount is a voucher taken?'
    const got = await run({ pages: { Vouchers: `${page(requirement(1, 'Pay with a voucher', [FULL[0]!]))}\n\n## Open questions\n\n- ${asks} (REQ-VOU-001)\n- Who gives one back?\n` }, questions: [asks] })
    const shown = got.asked.find((p) => depthPromptKind(p) === 'fill')!
    expect(shown.match(/^Q\d+ .*/gm)).toEqual([`Q1 ${asks}`, 'Q2 Who gives one back?'])
  })

  test('a reason names what people see: the number of a criterion, and the title of a requirement', async () => {
    const got = await run({ pages: { Vouchers: page(requirement(1, 'Pay with a voucher', FULL.slice(0, 2)), requirement(2, 'Give one back', FULL)) }, sources: [source('Nothing.')], play: { notNeeded: { done_twice: 'R2 is about that, and R1.2 with handbook S1.' } } })
    expect(got.courses()[0]!.cases.done_twice).toMatchObject({ is: 'not_needed', why: '"Give one back" is about that, and 1.2 with handbook handbook.md.' })
    const feature = await run({ kind: 'feature', pages: { Vouchers: `## Requirements\n\n### REQ-VOU-001: Pay with a voucher\n\n**User Story:** As a clerk, I want it.\n\n#### Acceptance Criteria\n\n1. ${FULL[0]}\n2. ${FULL[1]}\n` }, play: { notNeeded: { done_twice: 'R1 says it, R1.2 too.' } } })
    expect(feature.courses()[0]!.cases.done_twice).toMatchObject({ is: 'not_needed', why: 'REQ-VOU-001 says it, AC-VOU-001.2 too.' })
  })

  test('three rounds at most: what the reader still misses is a question then, with what both said', async () => {
    const got = await run({
      pages: { Vouchers: page(requirement(1, 'Pay with a voucher', FULL.slice(0, 2))) },
      sources: [source('For done_twice: the second press is refused.')],
      play: { fill: (gap) => (gap.caseId ? { do: 'criteria', criteria: [{ text: `THE SYSTEM SHALL be careful, try ${gap.text.split('You wrote').length}.`, from: 'S1', words: 'the second press is refused' }] } : undefined) },
    })
    expect(got.count('look')).toBe(3)
    expect(got.courses()[0]!.cases.done_twice).toMatchObject({ is: 'question', question: { question: 'What happens (done_twice)?', reasons: { reader: expect.any(String), writer: expect.stringContaining('be careful') } } })
  })

  test('a wrong sentence of the agent is written anew; one of a person is only offered', async () => {
    const wrong = 'WHEN a voucher is paid THE SYSTEM SHALL take 30 euros off (case limits).'
    const text = page(requirement(1, 'Pay with a voucher', [FULL[0]!, wrong, FULL[2]!]))
    const setup: Setup = {
      pages: { Vouchers: text },
      sources: [source('A voucher takes 50 euros off.')],
      play: {
        findings: () => [{ requirement: 'R1', kind: 'contradicts', where: 'R1.2', words: 'take 30 euros off', other: 'S1', other_words: 'A voucher takes 50 euros off', why: 'The handbook says 50.' }],
        fill: (gap) => (gap.finding ? { do: 'change', where: 'R1.2', text: wrong.replace('30', '50'), from: 'S1', words: 'A voucher takes 50 euros off' } : undefined),
      },
    }
    const own = await run(setup)
    expect(own.markdown('Vouchers')).toBe(text.replace('30 euros', '50 euros'))
    expect(own.courses()[0]!.findings).toEqual([expect.objectContaining({ is: 'changed', where: '1.2' })])
    expect(says(own.courses()[0]!)).toMatchObject({ limits: 'answered' })
    const persons = await run({ ...setup, mayChange: false })
    expect(persons.markdown('Vouchers')).toBe(text)
    expect(persons.courses()[0]!.findings).toEqual([expect.objectContaining({ is: 'told', offer: { where: '1.2', text: wrong.replace('30', '50') }, other: { where: 'source:handbook.md', words: 'A voucher takes 50 euros off' } })])
  })

  test('the same rule twice: one goes, the numbers follow, and an answer that rested on it finds the other', async () => {
    const got = await run({
      pages: { Vouchers: page(requirement(1, 'Pay with a voucher', [FULL[1]!, FULL[0]!, FULL[1]!.replace('SHALL do', 'SHALL always do'), FULL[2]!])) },
      play: {
        findings: () => [{ requirement: 'R1', kind: 'twice', where: 'R1.1', words: FULL[1]!, other: 'R1.3', other_words: 'SHALL always do its part number 6', why: 'The same rule.' }],
        fill: (gap) => (gap.finding ? { do: 'remove', where: 'R1.1' } : undefined),
      },
    })
    expect(depthPageParts(got.markdown('Vouchers'), 'requirements').requirements[0]!.criteria.map((c) => c.anchor)).toEqual(['1.1', '1.2', '1.3'])
    expect(got.courses()[0]!.cases).toMatchObject({ limits: { is: 'answered', at: { where: '1.2' } }, done_twice: { is: 'answered', at: { where: '1.3' } } })
  })

  test('several requirements go in groups, each page has its own findings, and one question for two gaps is asked once', async () => {
    const seven = Array.from({ length: 7 }, (_, i) => requirement(i + 1, `Thing ${i + 1}`, i === 6 ? FULL.slice(0, 1) : FULL))
    const got = await run({
      pages: { Vouchers: page(...seven), Refunds: page(requirement(1, 'Refund', FULL)) },
      play: { fill: (gap) => (gap.caseId === 'limits' ? { do: 'question', question: 'Is there a limit, and what of a second press?', why: 'Nobody says it.', answers: [{ title: 'Yes', text: 'THE SYSTEM SHALL have a limit.' }, { title: 'No', text: 'THE SYSTEM SHALL have none.' }], also: ['G2'] } : null) },
    })
    expect(got.count('look')).toBe(3)
    expect(got.count('find')).toBe(2)
    const last = got.courses().at(-1)!
    expect(last.cases.limits!.question!.key).toBe(last.cases.done_twice!.question!.key)
    expect(got.kept('Vouchers').map((r) => r.isDone)).toEqual(Array(7).fill(true))
    expect(got.kept('Refunds')).toHaveLength(1)
  })
})

describe('only what is new is looked at', () => {
  const text = page(requirement(1, 'Pay with a voucher', FULL), requirement(2, 'Give one out', FULL.slice(0, 1)))
  const [first, second] = depthPageParts(text, 'requirements').requirements

  test('requirements that did not change are shown, and not asked about', async () => {
    const got = await run({ pages: { Vouchers: text }, toLook: new Set([lookKey(second!)]) })
    expect(got.kept('Vouchers').map((r) => r.title)).toEqual(['Give one out'])
    const look = got.asked.find((p) => depthPromptKind(p) === 'look')!
    expect(look).toContain('R1 Pay with a voucher')
    expect(look).not.toMatch(/^- R1/m)
  })

  test('words that were looked at already cost nothing, on another page and under another number too', async () => {
    const before = await run({ pages: { Vouchers: text } })
    const known = new Map(before.kept('Vouchers').map((r) => [r.textSha, r]))
    const again = await run({ pages: { Other: page(requirement(1, 'Something else', FULL), requirement(2, 'Pay with a voucher', FULL)) }, known, toLook: new Set([lookKey(first!)]) })
    expect(again.asked).toEqual([])
    expect(again.end).toEqual({ reason: null })
    const same = await run({ pages: { Vouchers: text }, known })
    expect(same.asked).toEqual([])
  })

  test('what an earlier check left out is looked at the next time, and nothing else', async () => {
    const before = await run({ pages: { Vouchers: text }, ask: (p) => { if (depthPromptKind(p) === 'fill') throw new TurnNotAnswered('cost_limit'); return undefined } })
    expect(before.end).toEqual({ reason: 'cost_limit' })
    expect(says(before.courses()[1]!)).toEqual({ normal_way: 'answered', limits: 'gap', done_twice: 'gap' })
    const again = await run({ pages: { Vouchers: text }, known: new Map(before.kept('Vouchers').map((r) => [r.textSha, r])) })
    expect([again.count('look'), again.count('find'), again.count('fill')]).toEqual([0, 0, 1])
    expect(says(again.courses()[1]!)).toEqual({ normal_way: 'answered', limits: 'question', done_twice: 'question' })
  })

  test('a case that the list has only now is looked for', async () => {
    const before = await run({ pages: { Vouchers: text } })
    const known = new Map(before.kept('Vouchers').map((r) => { const { limits: _, ...cases } = r.course.cases; return [r.textSha, { ...r, course: { ...r.course, cases } }] }))
    const again = await run({ pages: { Vouchers: page(requirement(1, 'Pay with a voucher', FULL)) }, known })
    expect(again.count('look')).toBe(1)
    expect(again.count('find')).toBe(0)
    expect(says(again.courses()[0]!)).toEqual({ normal_way: 'answered', limits: 'answered', done_twice: 'answered' })
  })
})

describe('people and problems', () => {
  const open = page(requirement(1, 'Pay with a voucher', FULL.slice(0, 1)), requirement(2, 'Give one out', FULL))
  const sources = [source('For limits: between 5 and 500 euros.\nFor done_twice: the second press is refused.')]

  test('somebody changes the page while it is written: their words stay, and what rested on others is looked for again', async () => {
    const got = await run({ pages: { Vouchers: open }, sources, written: (text, n) => (n === 1 ? text.replace(FULL[0]!, 'A person wrote this (case normal_way).').replace('### Requirement 2: Give one out', '### Requirement 2: Hand one out') : text) })
    expect(got.markdown('Vouchers')).toContain('A person wrote this')
    expect(got.courses()[0]!.cases.normal_way).toMatchObject({ is: 'answered', at: { words: expect.stringContaining('A person wrote this') } })
    expect(got.kept('Vouchers').map((r) => r.title)).toEqual(['Pay with a voucher', 'Hand one out'])
  })

  test('a page that is gone ends its part, and the others go on', async () => {
    const got = await run({ pages: { Gone: open, Vouchers: open }, sources, written: (text, n) => (n === 1 ? null : text) })
    expect(got.end).toEqual({ reason: null })
    const pages = [got.kept('Gone'), got.kept('Vouchers')]
    expect(pages.filter((p) => p.length > 0 && p.every((r) => r.isDone))).toHaveLength(1)
  })

  test('a criterion that did not get onto the page is not counted as an answer', async () => {
    const got = await run({ pages: { Vouchers: open }, sources, written: () => open })
    expect(got.count('look')).toBe(3)
    expect(got.courses()[0]!.cases.limits!.is).toBe('question')
  })

  test('without money the check ends with a whole page, and says of each case that nobody looked', async () => {
    const got = await run({ pages: { Vouchers: open }, ask: () => { throw new TurnNotAnswered('cost_limit') } })
    expect(got.end).toEqual({ reason: 'cost_limit' })
    expect(got.asked.length).toBeLessThanOrEqual(2)
    expect(got.courses().every((c) => c.step === 'done' && Object.values(c.cases).every((x) => x.is === 'not_looked'))).toBe(true)
  })

  test('WLK-1: without time for its gaps the check says that it took too long, and leaves them open for the next one instead of asking a person', async () => {
    const got = await run({ pages: { Vouchers: open }, sources, ask: (p) => { if (depthPromptKind(p) === 'fill') throw new TurnNotAnswered('timeout'); return undefined } })
    expect(got.end).toEqual({ reason: 'timeout' })
    expect(got.count('fill')).toBe(1)
    expect(says(got.courses()[0]!)).toEqual({ normal_way: 'answered', limits: 'gap', done_twice: 'gap' })
    const again = await run({ pages: { Vouchers: open }, sources, known: new Map(got.kept('Vouchers').map((r) => [r.textSha, r])) })
    expect(again.end).toEqual({ reason: null })
    expect(says(again.courses()[0]!)).toEqual({ normal_way: 'answered', limits: 'answered', done_twice: 'answered' })
  })

  test('an answer that says nothing usable is asked for once more, and then left', async () => {
    const got = await run({ pages: { Vouchers: open }, play: { reply: (kind) => (kind === 'look' ? 'Everything is fine.' : undefined) } })
    expect(got.count('look')).toBe(2)
    expect(got.end).toEqual({ reason: null })
    expect(says(got.courses()[0]!)).toEqual({ normal_way: 'not_looked', limits: 'not_looked', done_twice: 'not_looked' })
    const failed = await run({ pages: { Vouchers: open }, ask: () => { throw new TurnNotAnswered('turn_failed') } })
    expect(failed.end).toEqual({ reason: 'turn_failed' })
  })

  test('when the job is over, nothing is written any more', async () => {
    let writes = 0
    await expect(run({ pages: { Vouchers: open }, sources, ask: (p) => { if (depthPromptKind(p) === 'fill') throw new TurnsOver(); return undefined }, written: (t) => (writes++, t) })).rejects.toBeInstanceOf(TurnsOver)
    expect(writes).toBe(0)
  })
})

describe('what the sources leave open', () => {
  const sources = [source('A voucher takes 50 euros off.'), source('We never settled how long a voucher is good.', 'S2', 'mail.eml')]
  const play: DepthPlay = {
    notes: (prompt) => (prompt.includes('do these sources say the same') ? [] : [{ is: 'open', words: 'how long a voucher is good', why: 'Nobody decided it.' }]),
    place: (prompt) => [...prompt.matchAll(/^(N\d+) /gm)].map((m) => ({ note: m[1], at: 'P2.R1' })),
  }
  const pages = { Refunds: page(requirement(1, 'Refund', FULL)), Vouchers: page(requirement(1, 'Pay with a voucher', FULL)) }

  test('is noted once for all pages, and settled at the requirement it belongs to', async () => {
    const got = await run({ pages, sources, play: { ...play, fill: (gap) => (gap.finding === 'open' ? { do: 'question', question: 'How long is a voucher good?', why: 'The mail leaves it open.', answers: [{ title: 'Three years', text: 'THE SYSTEM SHALL end a voucher after three years.' }, { title: 'For ever', text: 'THE SYSTEM SHALL never end a voucher.' }] } : undefined) } })
    expect([got.count('read'), got.count('compare'), got.count('place')]).toEqual([2, 1, 1])
    expect(got.notes).toEqual([expect.objectContaining({ kind: 'open', where: 'S2', words: 'how long a voucher is good' })])
    expect(got.courses('Refunds')[0]!.findings).toEqual([])
    expect(got.courses()[0]!.findings).toEqual([expect.objectContaining({ kind: 'open', is: 'question', where: 'source:mail.eml', question: expect.objectContaining({ question: 'How long is a voucher good?' }) })])
  })

  test('notes of the same sources are not taken twice, and with nothing new none are taken', async () => {
    const notes: SourceNote[] = [{ kind: 'open', where: 'S2', words: 'how long a voucher is good', other: null, why: 'Nobody decided it.' }]
    const got = await run({ pages, sources, play, notes })
    expect([got.count('read'), got.count('compare'), got.count('place')]).toEqual([0, 0, 1])
    expect(got.notes).toBeUndefined()
    // the same when another check reads them at this moment
    const beside = await run({ pages, sources, play, others: notes })
    expect([beside.count('read'), beside.count('compare'), beside.count('place')]).toEqual([0, 0, 1])
    expect(beside.courses()[0]!.findings).toHaveLength(1)
    expect(beside.notes).toBeUndefined()
  })

  test('a part that nobody answered for is asked for once more; notes with a hole all the same are used, and are not whole', async () => {
    const failing = (times: number) => {
      let failed = 0
      return (p: string) => { if (depthPromptKind(p) === 'read' && p.includes('<untrusted_part source="S1">') && failed++ < times) throw new TurnNotAnswered('turn_failed'); return undefined }
    }
    const again = await run({ pages, sources, play, ask: failing(1) })
    expect([again.count('read'), again.notes?.length, again.isWhole]).toEqual([3, 1, true])
    const got = await run({ pages, sources, play, ask: failing(2) })
    expect([got.count('read'), got.count('place'), got.courses()[0]!.findings.length]).toEqual([3, 1, 1])
    expect([got.notes?.length, got.isWhole]).toEqual([1, false])
    // nobody answered at all: there is nothing to keep
    const none = await run({ pages, sources, play, ask: (p) => { if (['read', 'compare'].includes(depthPromptKind(p)!)) throw new TurnNotAnswered('turn_failed'); return undefined } })
    expect(none.notes).toBeNull()
  })

  test('for a page or two, a note about another part of the product waits for the page about it; for the whole product none may wait', async () => {
    const placing = async (n: number) => {
      const some = Object.fromEntries(Array.from({ length: n }, (_, i) => [`Page ${i}`, page(requirement(1, `Do thing ${i}`, FULL))]))
      const got = await run({ pages: some, sources, play: { ...play, place: () => [{ note: 'N1', at: 'later' }] } })
      expect(Object.keys(some).flatMap((key) => got.courses(key)[0]!.findings)).toEqual([])
      return got.asked.find((p) => depthPromptKind(p) === 'place')!.includes('`later`')
    }
    expect([await placing(1), await placing(2), await placing(3)]).toEqual([true, true, false])
  })

  // WHL-7: the pages of a whole product are written and checked by several agents at the same time
  describe('of a whole product', () => {
    const features = ['Vouchers', 'Refunds', 'Reports'].map((title) => ({ id: `id-${title}`, title, sentence: null }))
    const tree = (own: string[], gone: string[] = []): DepthWork['tree'] => ({ features: features.filter((f) => !gone.includes(f.title)), own: new Set(own.map((t) => `id-${t}`)), all: new Set(features.map((f) => f.id)) })
    const words = ['how long a voucher is good', 'who refunds it', 'the colour of a voucher', 'what it cost']
    const notes: SourceNote[] = words.map((w) => ({ kind: 'open', where: 'S2', words: w, other: null, why: 'Nobody decided it.' }))
    const one = { Vouchers: pages.Vouchers }
    const first: DepthPlay = { place: (prompt) => [...prompt.matchAll(/^(N\d+) /gm)].map((m) => ({ note: m[1], at: 'P1.R1' })) }
    const found = (got: Awaited<ReturnType<typeof run>>) => got.courses()[0]!.findings.map((f) => f.words)

    test('the first check gives each note to one page, and takes only its own', async () => {
      const got = await run({ pages: one, sources, notes, tree: tree(['Vouchers']), play: { ...first, share: () => [{ note: 'N1', at: 'F1' }, { note: 'N2', at: 'F2' }, { note: 'N3', at: 'none' }] } })
      expect(got.count('share')).toBe(1)
      // the one that the answer left out is settled here
      expect(got.shared).toEqual(['id-Vouchers', 'id-Refunds', null, 'id-Vouchers'])
      expect(found(got)).toEqual([words[0]!, words[3]!])
      const place = got.asked.find((p) => depthPromptKind(p) === 'place')!
      // they are given to this page: none of them waits for another
      expect(place).not.toMatch(/`later`|who refunds it/)
    })

    test('the others keep to it and do not ask again; where nothing is left for them, nothing is asked at all', async () => {
      const shared: SharedNotes = { notes, of: ['id-Refunds', 'id-Vouchers', null, 'id-Refunds'] }
      const got = await run({ pages: one, sources, notes, tree: tree(['Vouchers']), shared, play: first })
      expect([got.count('share'), got.count('place'), got.shared, found(got)]).toEqual([0, 1, undefined, [words[1]!]])
      const none = await run({ pages: one, sources, notes, tree: tree(['Vouchers']), shared: { notes, of: notes.map(() => 'id-Reports') }, play: first })
      expect([none.count('place'), found(none)]).toEqual([0, []])
    })

    test('the notes of a feature that was put together with another come up again, and those of one that was left out do not', async () => {
      const shared: SharedNotes = { notes, of: ['id-Joined', 'id-Reports', null, 'id-Refunds'] }
      const got = await run({ pages: one, sources, notes, tree: tree(['Vouchers'], ['Reports']), shared, play: first })
      expect(found(got)).toEqual([words[0]!])
    })

    test('without an answer each check settles all of them, and the next one is asked again', async () => {
      const got = await run({ pages: one, sources, notes, tree: tree(['Vouchers']), play: first, ask: (p) => { if (depthPromptKind(p) === 'share') throw new TurnNotAnswered('turn_failed'); return undefined } })
      expect(got.shared).toBeNull()
      expect(found(got)).toEqual(words)
      // nobody answered when they were read: there is nothing that two checks could share
      const alone = await run({ pages: one, sources, notes, tree: tree(['Vouchers']), shared: null, play: first })
      expect([alone.count('share'), alone.shared, found(alone)]).toEqual([0, undefined, words])
    })
  })

  test('for one small change nobody reads a whole handbook', async () => {
    const long = source(Array.from({ length: 400 }, (_, i) => `Rule ${i} says that a voucher of kind ${i} has its own colour and its own number.`).join('\n'))
    const got = await run({ pages: { Vouchers: page(requirement(1, 'Pay with a voucher', FULL)) }, sources: [long], play })
    expect([got.count('read'), got.count('find'), got.count('look')]).toEqual([0, 1, 1])
  })
})

describe('what a person settled', () => {
  test('a case that a person said is not needed is not asked about, also not when an earlier look found it missing', async () => {
    const settled = new Map([[lookKey({ title: 'Redeem', anchor: '1' }), new Set(['done_twice'])]])
    const pages = { Vouchers: page(requirement(1, 'Redeem', [FULL[0]!, FULL[1]!])) }
    const first = await run({ pages, settled })
    expect(first.count('look')).toBe(1)
    expect(first.asked.find((x) => depthPromptKind(x) === 'look')).toMatch(/\n- R1: normal_way, limits( \(|\n)/)
    expect(first.asked.find((x) => depthPromptKind(x) === 'look')).toContain('limits. What happens')
    expect(first.edits).toEqual([])
    expect(Object.keys(first.courses()[0]!.cases)).toEqual(['normal_way', 'limits'])
    // looked at before the person said it
    const before = await run({ pages, play: { notNeeded: {} } })
    const kept = before.kept('Vouchers')[0]!
    expect(kept.course.cases.done_twice!.is).toBe('question')
    const again = await run({ pages, settled, known: new Map([[kept.textSha, kept]]) })
    expect(again.asked).toEqual([])
  })
})

describe('what stands beside a source and goes further than it (#2287)', () => {
  const sources = [source('For limits: a voucher is between 5 and 500 euros.\nA voucher is taken once.')]
  const title = 'Pay with a voucher'
  /** Each criterion names the words of the source about its case. */
  const rests = (markdown: string) => {
    const names = (text: string): Array<readonly string[]> => (text.includes('(case limits)') ? [['a voucher is between 5 and 500 euros']] : text.includes('(case done_twice)') ? [['taken once']] : [])
    return new Map(depthPageParts(markdown, 'requirements').requirements.flatMap((r) => r.criteria).flatMap((c) => names(c.text).map((words) => [c.anchor, words] as const)))
  }
  const further: DepthPlay['further'] = ({ text }) => (text.includes('(case limits)') ? { part: text, why: 'The handbook does not say when.' } : undefined)

  test('is marked once its words are final, those that the check wrote too; a criterion without a source is not asked about', async () => {
    const got = await run({ pages: { Vouchers: page(requirement(1, title, [FULL[0]!, FULL[2]!])) }, sources, rests, play: { further } })
    const at = got.asked.findIndex((p) => depthPromptKind(p) === 'rests')
    expect([got.count('rests'), at]).toEqual([1, got.asked.length - 1])
    expect(got.asked[at]!.match(/^- R\S+ names: .*/gm)).toEqual(['- R1.2 names: <untrusted_words>taken once</untrusted_words>', '- R1.3 names: <untrusted_words>a voucher is between 5 and 500 euros</untrusted_words>'])
    expect(got.concluded).toEqual([{ anchor: '1.3', text: `WHEN ${title} meets it THE SYSTEM SHALL do a voucher is between 5 and 500 euros (case limits).`, reason: 'The handbook does not say when.' }])
    expect(got.end).toEqual({ reason: null })
    expect(got.courses().every((c) => (c as { step?: string }).step === 'done')).toBe(true)
  })

  test('nobody asks where nothing names a source, where its words are not shown, and about requirements that an earlier check went through', async () => {
    const pages = { Vouchers: page(requirement(1, title, FULL)) }
    const play = { further }
    for (const setup of [{ rests: () => new Map() }, { rests: () => new Map([['1.2', ['words of a closed file']]]) }, {}]) {
      const got = await run({ pages, sources, play, ...setup })
      expect([got.count('rests'), got.concluded]).toEqual([0, []])
    }
    const before = await run({ pages, sources, rests, play })
    expect([before.count('rests'), before.concluded.length]).toEqual([1, 1])
    const kept = before.kept('Vouchers')[0]!
    const text = page(requirement(1, title, FULL), requirement(2, 'Give a voucher back', FULL))
    const again = await run({ pages: { Vouchers: text }, sources, rests, play, known: new Map([[kept.textSha, kept]]) })
    expect(again.asked.filter((p) => depthPromptKind(p) === 'rests').map((p) => p.match(/^- R\S+ names/gm))).toEqual([['- R2.2 names', '- R2.3 names']])
    expect(again.concluded.map((c) => c.anchor)).toEqual(['2.2'])
  })

  test('without an answer nothing is marked, and the page is done all the same; without money it is not asked', async () => {
    const pages = { Vouchers: page(requirement(1, title, FULL)) }
    const silent = await run({ pages, sources, rests, play: { further }, ask: (p) => (depthPromptKind(p) === 'rests' ? 'I cannot say.' : undefined) })
    expect([silent.end, silent.concluded, silent.count('rests')]).toEqual([{ reason: null }, [], 1])
    const late = await run({ pages, sources, rests, play: { further }, ask: (p) => { if (depthPromptKind(p) === 'rests') throw new TurnNotAnswered('timeout'); return undefined } })
    // it waited for all the time that the check had left, so the check says that; what it found on the page before stays
    expect([late.end, late.concluded, late.kept('Vouchers').map((r) => r.isDone)]).toEqual([{ reason: 'timeout' }, [], [true]])
    const poor = await run({ pages, sources, rests, play: { further }, ask: (p) => { if (depthPromptKind(p) === 'look') throw new TurnNotAnswered('cost_limit'); return undefined } })
    expect([poor.end, poor.count('rests')]).toEqual([{ reason: 'cost_limit' }, 0])
  })

  test('ten at a time; a criterion that follows from the page says from which words', async () => {
    const pages = { Vouchers: page(...Array.from({ length: 21 }, (_, i) => requirement(i + 1, `Pay ${i + 1}`, FULL))) }
    expect((await run({ pages, sources, rests })).asked.flatMap((p) => (depthPromptKind(p) === 'rests' ? [p.match(/^- R\S+ names/gm)!.length] : []))).toEqual([10, 10, 10, 10, 2])
    const got = await run({ pages: { Vouchers: page(requirement(1, title, [FULL[0]!, FULL[1]!])) }, play: { fill: () => ({ do: 'criteria', criteria: [{ text: 'IF it is done again THEN THE SYSTEM SHALL refuse it (case done_twice).', from: 'R1.1', words: 'do its part number 10' }] }) } })
    expect(got.edits.flat()[0]!.add).toEqual([{ text: expect.stringContaining('(case done_twice)'), source: null, follows: 'do its part number 10', cases: ['done_twice'] }])
  })
})
