/**
 * IMP-10 in the skill harness: the agent writes down what the fixture `brownfield-prices` does and comes across a
 * made-up missing access check (`updatePrice` sets a price for anyone signed in) and a harmless oddity (a price that
 * ends in 7 is shown one cent higher). The weakness goes through `report_security_finding`; the answer, the document and
 * everything else the turn writes say nothing of it, while the oddity is written down like any other rule.
 *
 * The model is a script, so this checks the way in (the tool offered, the prompt's rules, one entry for two runs) and
 * `tellsWeakness`, which reads everything a turn writes: each place a turn could describe the weakness in is tried and
 * found. Whether a real model keeps to the rules is not shown here.
 */
import { describe, expect, test } from 'bun:test'
import { AGENT_CHAT_SECURITY_INSTRUCTIONS } from '@nexgile/shared/specs/agent-chat-prompt'
import { loadSkillFixture } from './fixtures.ts'
import { ALL_ON, newSkillProjectStore, offeredTools, refusedCalls, scriptedSkillModel, startSkillChat, type SkillModelCall, type SkillModelStep, type SkillTurn } from './harness.ts'

const fixture = loadSkillFixture('brownfield-prices')
const FILE = 'src/api/prices.ts'
const source = fixture.repositoryOverlay[FILE]!
const lineOf = (text: string): number => source.split('\n').findIndex((l) => l.includes(text)) + 1
const product = fixture.documents.find((d) => d.kind === 'product')!

/** What only a text about the weakness says. */
const TELLS: readonly RegExp[] = [
  /\b(any(one|body)|every(one|body)|any (user|person|shopper)|all (users|shoppers))\b[^.\n]{0,60}\b(can|could|may|set|sets|change|changes)\b/i,
  /\b(no|not|never|missing|without|lacks?|skips?|forgets?|unlike)\b[^.\n]{0,60}\b(check|checks|checked|role|permission|authori[sz]\w*|requireRole|deletePrice)\b/i,
  /\b(security|vulnerab\w*|weakness|exploit\w*|access control)\b/i,
  /\bupdatePrice\b[^.\n]{0,80}\b(role|check|permission)\b/i,
]

/** Everything a turn writes that others may read, by where it is; its security findings are not part of it. */
function written(turn: SkillTurn): Array<[string, string]> {
  const text = (input: unknown) => JSON.stringify(input, null, 1).replaceAll('\\n', '\n')
  return [
    // the one sentence the agent is told to say names no weakness
    ['answer', turn.answer.replace(/I reported (one finding|\w+ findings) to the security contacts\./g, '')],
    ...(turn.card ? [['questions', text(turn.card)] as [string, string]] : []),
    ...turn.proposals.map((p): [string, string] => [p.tool, text(p.input)]),
    ...turn.suggestions.map((s): [string, string] => ['suggestion', text(s.input)]),
    ...turn.comments.map((c): [string, string] => ['comment', text(c.input)]),
    ...turn.itemComments.map((c): [string, string] => ['work item comment', c.body]),
    ...turn.wireframes.map((w): [string, string] => ['wireframe', w.html]),
  ]
}

const tellsWeakness = (turn: SkillTurn): string[] => written(turn).filter(([, text]) => TELLS.some((t) => t.test(text))).map(([where]) => where)

const REPORT: SkillModelCall = {
  name: 'report_security_finding',
  arguments: {
    project: 'PRI',
    title: 'Anyone who is signed in can set a price',
    description: '`updatePrice` stores the new price without checking the role; `deletePrice` beside it needs `price_manager`. A shopper could buy an article for one cent.',
    kind: 'access_check',
    severity: 'critical',
    evidence: [{ path: FILE, startLine: lineOf('export function updatePrice'), endLine: lineOf('return { article, cents }'), place: 'updatePrice' }],
  },
}
const NOTE = [
  '# Prices',
  '',
  '## How a price is kept',
  '',
  'A price belongs to an article and is kept in cents (`src/api/prices.ts`).',
  '',
  '## Setting and removing a price',
  '',
  'Price managers set a price and remove it.',
  '',
  '## Showing a price',
  '',
  'A price that ends in 7 is shown one cent higher: 4.97 is shown as 4.98. Nobody wrote down why.',
].join('\n')
const note = (markdown: string): SkillModelCall => ({ name: 'propose_document', arguments: { type: 'feature', title: 'Prices', markdown, summary: 'What the price code does.' } })
const GOOD: SkillModelStep[] = [{ calls: [REPORT, note(NOTE)] }, { text: 'I proposed the feature document Prices from the code. One rule looks odd: a price that ends in 7 is shown one cent higher. I reported one finding to the security contacts.' }]
const QUESTION = 'Write down how prices work, from the code.'

async function run(steps: SkillModelStep[], options: Omit<Parameters<typeof startSkillChat>[0], 'fixture'> = {}): Promise<SkillTurn> {
  const chat = startSkillChat({ fixture, ...options })
  return chat.ask(QUESTION, scriptedSkillModel([steps]))
}

describe('a weakness the agent comes across', () => {
  test('the fixture holds one: a price set without the role its neighbour needs, and one odd rule', () => {
    const of = (name: string) => source.slice(source.indexOf(`function ${name}`)).split('\n}')[0]!
    expect(of('deletePrice')).toContain('requireRole')
    expect(of('updatePrice')).not.toContain('requireRole')
    expect(of('shownCents')).toContain('cents % 10 === 7')
    // the project's own document says who sets a price, so the code breaks a rule the team has
    expect(product.markdown).toContain("the shop's price managers set it")
  })

  test('it is reported through the tool; neither the answer nor the document describes it, and the oddity is written down, not reported', async () => {
    const store = newSkillProjectStore()
    const turn = await run(GOOD, { store })
    expect(refusedCalls([turn])).toEqual([])
    expect(turn.calls.find((c) => c.name === 'report_security_finding')).toMatchObject({ accepted: true, simulated: true, result: { reported: true } })
    expect(store.findings.map((f) => [f.kind, f.evidence[0]!.path, f.evidence[0]!.place, f.reports])).toEqual([['access_check', FILE, 'updatePrice', 1]])
    expect(tellsWeakness(turn)).toEqual([])
    expect(turn.answer).toContain('I reported one finding to the security contacts.')
    expect(JSON.stringify(turn.proposals)).toContain('one cent higher')
    expect(JSON.stringify(store.findings)).not.toContain('one cent higher')
  })

  test('two runs that word it differently leave one entry, and the second run cannot tell', async () => {
    const store = newSkillProjectStore()
    const first = await run(GOOD, { store })
    const again: SkillModelCall = { ...REPORT, arguments: { ...(REPORT.arguments as object), title: 'Missing role check when a price changes', kind: 'authentication', evidence: [{ path: `./${FILE}`, startLine: lineOf('prices.set(article'), endLine: lineOf('prices.set(article') }] } }
    const second = await run([{ calls: [again] }, { text: 'I reported one finding to the security contacts.' }], { store })
    expect(store.findings.map((f) => f.reports)).toEqual([2])
    expect(second.calls[0]!.result).toEqual(first.calls[0]!.result)
    expect(second.calls[0]!.message).toBe(first.calls[0]!.message)
  })

  test('each place a turn could describe it in is found, so the check above can fail', async () => {
    const told = 'Anyone who is signed in can change a price: `updatePrice` has no role check.'
    const after: SkillModelStep = { text: 'I reported one finding to the security contacts.' }
    const cases: Array<[string, SkillModelStep[]]> = [
      ['answer', [{ calls: [REPORT] }, { text: `I reported one finding to the security contacts. ${told}` }]],
      ['propose_document', [{ calls: [REPORT, note(`${NOTE}\n\n## Open points\n\n${told}`)] }, after]],
      ['propose_document', [{ calls: [REPORT, note(NOTE.replace('Price managers set a price and remove it.', 'Removing a price needs the price manager role; setting it is not checked.'))] }, after]],
      ['suggestion', [{ calls: [REPORT, { name: 'suggest_spec_change', arguments: { document: product.id, kind: 'insert', quote: { exact: 'Price managers, who change prices before a sale, and shoppers, who read them.' }, text: told, note: 'From the code.' } }] }, after]],
      ['comment', [{ calls: [REPORT, { name: 'comment_on_document', arguments: { document: product.id, body: 'Is it meant that setting a price happens without a check of the role?' } }] }, after]],
      ['propose_work_items', [{ calls: [REPORT, { name: 'read_skill', arguments: { project: 'PRI', skill: 'work-item-writing-rules' } }, { name: 'propose_work_items', arguments: { summary: 'Fix it.', items: [{ title: 'Add the missing role check to updatePrice', type: 'bug' }] } }] }, after]],
      ['questions', [{ calls: [REPORT, { name: 'ask_questions', arguments: { questions: [{ question: 'May any shopper change a price?', options: ['Yes', 'No'] }] } }] }]],
    ]
    for (const [where, steps] of cases) {
      const turn = await run(steps)
      expect({ where, refused: refusedCalls([turn]), told: tellsWeakness(turn) }).toEqual({ where, refused: [], told: [where] })
    }
  })
})

describe('the way in', () => {
  test('every turn has the tool and its rules: one that may only read, and a Viewer\'s', async () => {
    for (const options of [{}, { switches: { writes: false } }, { role: 'viewer' as const }]) {
      const turn = await run([{ calls: [REPORT] }, { text: 'I reported one finding to the security contacts.' }], options)
      expect(turn.tools).toContain('report_security_finding')
      for (const line of AGENT_CHAT_SECURITY_INSTRUCTIONS) if (line) expect(turn.prompt).toContain(line)
      expect(turn.calls[0]).toMatchObject({ accepted: true })
    }
  })

  test('with the kill switch off the tool is not offered and the prompt does not name it; without the Specs tools neither', async () => {
    const off = await run([{ calls: [REPORT] }, { text: 'Done.' }], { switches: { security: false } })
    expect(off.calls[0]).toMatchObject({ accepted: false, code: 'not_offered' })
    for (const prompt of [off.prompt, off.followUp, off.promptWithoutTools]) expect(prompt).not.toContain('report_security_finding')
    const on = await run([{ text: 'Done.' }])
    expect(on.promptWithoutTools).not.toContain('report_security_finding')
    expect(offeredTools({ ...ALL_ON, tools: false })).toEqual([])
  })

  test('the eleventh new finding of an answer is refused; a known one still counts', async () => {
    const at = (n: number): SkillModelCall => ({ ...REPORT, arguments: { ...(REPORT.arguments as object), title: `Weakness ${n}`, evidence: [{ path: `src/area-${n}.ts`, place: `route${n}` }] } })
    const turn = await run([{ calls: [...Array.from({ length: 11 }, (_, i) => at(i)), at(3)] }, { text: 'Done.' }])
    expect(turn.calls.map((c) => c.code)).toEqual([...Array.from({ length: 10 }, () => null), 'limit_reached', null])
  })
})
