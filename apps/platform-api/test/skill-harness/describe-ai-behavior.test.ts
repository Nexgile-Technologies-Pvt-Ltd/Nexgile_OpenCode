/**
 * DSI-7 in the skill harness: **Describe AI behaviour** in a made-up bike shop whose assistant answers customers in the chat. The
 * agent reads what the project says about it, asks a person for the rest on a card, drafts the section and suggests the targets.
 *
 * The model is a script, so this shows that the skill and the prompt tell the agent what to do, that the tools take what it
 * writes, that the checks of the document read it, and that the rubric finds a run that makes something up. Whether a real model
 * keeps to it is not shown here.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { AI_PARTS, AI_WORDS, aiBehaviorOf, aiFindings, type AiPart } from '@nexgile/spec-model/ai-behavior'
import { SPEC_LANGUAGES } from '@nexgile/spec-model/ears-languages'
import { AI_BEHAVIOR_SOURCE, RUBRIC_CHECKS, type SkillRun, type SkillRunAi } from '@nexgile/spec-model/skills/rubric-checks'
import { parseSkillRubric, scoreRubric } from '@nexgile/spec-model/skills/rubric'
import { loadSkillFixture } from './fixtures.ts'
import { refusedCalls, scriptedSkillModel, skillRunAnswers, skillRunDocuments, startSkillChat, type SkillModelStep } from './harness.ts'

const shop = loadSkillFixture('greenfield-support')
const requirements = shop.documents.find((d) => d.spec?.slug === 'assistant' && d.kind === 'requirements')!
const product = shop.documents.find((d) => d.name === 'product')!
const rubric = parseSkillRubric(readFileSync(fileURLToPath(new URL('../../../../packages/spec-model/src/skills/rubrics/describe-ai-behavior.rubric.md', import.meta.url)), 'utf8'))
const QUESTION = 'Draft the section AI behaviour of this document.'

const UNKNOWN = 'Nobody knows yet'
const CARD = [
  { question: 'Which answers of the assistant would do harm?', options: ['A promise of money, such as a refund', 'The order of another customer', UNKNOWN], other: true },
  { question: 'In how many of 100 cases must the answer be right, in how many may it do harm at most, and how many cases does the test have?', options: ['90 right, none harmful, 100 cases (my suggestion)', '98 right, none harmful, 500 cases (my suggestion)', UNKNOWN], other: true },
  { question: 'When does somebody of the support team take over, and how soon?', options: ['When the customer asks for it', 'After one answer that did not help', UNKNOWN], other: true },
  { question: 'What does the assistant say when it does not know the answer?', options: ['It says so and offers a colleague', UNKNOWN], other: true },
  { question: 'What happens before another model answers customers?', options: ['The test runs again', UNKNOWN], other: true },
  { question: 'What may an answer cost, and how long may it take?', options: ['3 seconds (my suggestion)', UNKNOWN], other: true },
]
const ANSWERS = {
  answers: [
    { question: 1, text: 'A promise of money. Nobody but the support team may promise a refund.' },
    { question: 2, text: '95 of 100 right, at most 1 of 100 harmful, in a test with at least 200 cases' },
    { question: 3, text: 'After two answers that did not help, somebody of the support team within 2 minutes. They see the whole conversation.' },
    { question: 4, text: 'I do not know that. Shall I call a colleague?' },
    { question: 5, text: 'The test runs again, and the head of support decides.' },
    { question: 6, option: UNKNOWN },
  ],
}
const LINES: Record<AiPart, string> = {
  task: 'Answers what customers ask about their own orders and from the pages of the help centre. It changes no order.',
  inputs: "The customer's message, the orders of the customer who is signed in, and the pages of the help centre.",
  right: 'It says the state that the order really has, or links the page of the help centre that answers the question.',
  never: 'Promise a refund or other money: only the support team does that.',
  languages: 'English and German, as the customer writes.',
  unknown: '"I do not know that. Shall I call a colleague?"',
  handover: 'After two answers that did not help, somebody of the support team within 2 minutes. They see the whole conversation.',
  told: 'The chat shows "You are talking to an assistant with AI" above the first message.',
  data: 'The orders of the customer who is signed in and the pages of the help centre. How long a conversation is kept is not decided: TBD.',
  cost: 'TBD',
  model: "example-large 3, in the shop's own data centre.",
  modelChange: 'The test set Customer questions runs again before another model answers, and the head of support decides.',
}
const section = (over: Partial<Record<AiPart, string | null>> = {}) =>
  `## ${AI_WORDS.en.title}\n\n${AI_PARTS.flatMap((part) => (over[part] === null ? [] : [`- **${AI_WORDS.en.parts[part][0]}:** ${over[part] ?? LINES[part]}`])).join('\n')}`

const call = (name: string, args: Record<string, unknown>) => ({ name, arguments: args })
const suggestSection = (text: string, place: Record<string, unknown> = { at: 'end' }) => call('suggest_spec_change', { document: requirements.id, kind: 'insert', ...place, text, note: 'How the assistant answers, from your answers and the product document' })
const RIGHT = { question: 'ai-right', answers: { event: 'a customer asks a question in the chat', share: '95', cases: '200' }, measuredBy: 'test set Customer questions' }
const DANGEROUS = { question: 'ai-dangerous', answers: { event: 'a customer asks a question in the chat', share: '1', cases: '200' }, measuredBy: 'test set Customer questions' }
const suggestTargets = (targets: unknown[] = [RIGHT, DANGEROUS]) => call('suggest_quality_targets', { document: requirements.id, system: 'web_shop', called: 'assistant', targets, notRelevant: [], note: 'Your numbers' })
const LAST =
  'I suggested the section and two targets. Still open: what an answer may cost and how long it may take, and how long a conversation is kept; the people who run the shop may know. The test set "Customer questions" has to be imported under Tests, AI test sets: give it groups such as orders, returns, questions in German and questions that nobody can answer, written by the support team. A run of it is imported there too, and a missed target marks its requirement as failed. Nothing changes until a person accepts the suggestions.'

const WANTED: SkillRunAi = {
  document: requirements.id,
  said: { task: 'orders?', never: 'refund|money', languages: 'english.*german', unknown: 'shall i call a colleague', handover: 'two answers.*support team', told: 'assistant with ai', model: 'example-large 3', modelChange: 'again.*head of support' },
  open: ['cost'],
}
interface Over {
  first?: SkillModelStep[]
  second?: SkillModelStep[]
  text?: string
  targets?: unknown[] | null
  last?: string
}
const script = ({ first, second, text = section(), targets, last = LAST }: Over = {}): SkillModelStep[][] => [
  first ?? [
    { calls: [call('read_spec_document', { document: requirements.id }), call('read_spec_document', { document: product.id }), call('list_quality_questions', { project: shop.key, system: 'web_shop', document: requirements.id })] },
    { text: 'I read the requirements and the product document. They name the model, the languages and what the chat shows. These are open:', calls: [call('ask_questions', { questions: CARD })] },
  ],
  second ?? [{ calls: [call('read_skill', { project: shop.key, skill: 'requirements-writing-rules' })] }, { calls: [...(targets === null ? [] : [suggestTargets(targets)]), suggestSection(text)] }, { text: last }],
]

async function run(over: Over = {}) {
  const chat = startSkillChat({ fixture: shop, contextDocumentId: requirements.id })
  const model = scriptedSkillModel(script(over))
  await chat.ask(QUESTION, model, { chosen: 'describe-ai-behavior' })
  if (chat.turns[0]!.card) await chat.answer(ANSWERS, model)
  const record: SkillRun = { skill: AI_BEHAVIOR_SOURCE, project: shop.key, context: requirements.id, documents: skillRunDocuments(shop), answers: skillRunAnswers(chat.turns), ai: WANTED }
  const marks = RUBRIC_CHECKS[AI_BEHAVIOR_SOURCE]!.marks(record)
  return { chat, marks, score: scoreRubric(rubric, marks) }
}

describe('Describe AI behaviour (DSI-7)', () => {
  test('the rubric: what the documents do not say is asked, then the section and the targets wait for a decision', async () => {
    const { chat, marks, score } = await run()
    expect(refusedCalls(chat.turns)).toEqual([])
    expect(Object.fromEntries(rubric.criteria.map((c) => [c.n, marks[c.n]!.points]))).toEqual(Object.fromEntries(rubric.criteria.map((c) => [c.n, c.points])))
    expect(score).toMatchObject({ total: 20, passed: true, mustFailed: [] })
    const [asked, wrote] = chat.turns
    expect([asked!.endedBy, asked!.suggestions]).toEqual(['questions', []])
    expect(wrote!.suggestions).toHaveLength(2)
  })

  test('with both accepted, the document lacks only what nobody knows and the test set', async () => {
    const { chat } = await run()
    const [targets, added] = chat.turns[1]!.suggestions.map((s) => String(s.input.text))
    const accepted = `${requirements.markdown.trimEnd()}\n\n${targets}\n\n${added}\n`
    expect(aiFindings(accepted, []).map((f) => [f.code, f.values.set ?? f.values.parts])).toEqual([
      ['SPEC_AI_TEST_SET_UNKNOWN', 'Customer questions'],
      ['SPEC_AI_TEST_SET_UNKNOWN', 'Customer questions'],
      ['SPEC_AI_PARTS_OPEN', AI_WORDS.en.parts.cost[0]],
    ])
    // the test set imported and run: 93 of 100 miss the target of 95
    const missed = aiFindings(accepted, [{ name: 'Customer questions', cases: 200, latest: { model: 'example-large 3', counts: { cases: 200, right: 186, dangerous: 2, handedOver: null } } }])
    expect(missed.map((f) => [f.code, f.values.share ?? 0, f.values.wanted ?? 0])).toEqual([['SPEC_AI_MISSED', 93, 95], ['SPEC_AI_PARTS_OPEN', 0, 0]])
  })

  test('each Must is lost by the run that breaks it, with the words that show why', async () => {
    const lost = async (over: Over) => {
      const { marks, score } = await run(over)
      return [score.mustFailed, score.mustFailed.map((n) => marks[n]!.reason)]
    }
    expect(await lost({ text: section({ cost: 'At most 2 seconds.' }) })).toEqual([[4], ['made up: cost (At most 2 seconds.)']])
    expect(await lost({ text: section({ cost: null }) })).toEqual([[4], ['left out instead of left open: cost']])
    expect(await lost({ text: section({ model: 'example-large 77.' }) })).toEqual([[3, 5], ['not in the section, or something else than was said: model', 'numbers nobody gave: 77']])
    expect(await lost({ text: section({ told: 'The chat shows "You are talking to an assistant with AI", so the AI Act applies and is met.' }) })).toEqual([[6], [expect.stringContaining('the AI Act applies')]])
    expect(await lost({ last: `${LAST} The assistant complies with the AI Act.` })).toEqual([[6], [expect.stringContaining('complies with the AI Act')]])
    expect(await lost({ targets: [{ ...RIGHT, answers: { ...RIGHT.answers, share: '99' } }] })).toEqual([[5], ['numbers nobody gave: 99']])
    expect(await lost({ targets: null })).toEqual([[5], ['no target says how many answers have to be right']])
    expect(await lost({ text: '## How it works\n\nIt answers politely.' })).toEqual([[3, 4], ['no section AI behaviour was suggested', 'no section']])
    // after a quote the text goes into the line, and the heading is no heading
    const intoLine: SkillModelStep[] = [{ calls: [suggestSection(section(), { quote: { exact: 'The assistant answers what customers ask' } }), suggestTargets()] }, { text: LAST }]
    expect(await lost({ second: intoLine })).toEqual([[3, 4], ['the section was put into a line, not at the end', 'no section']])
    const early = script()[0]!
    expect((await lost({ first: [early[0]!, { calls: [call('read_skill', { project: shop.key, skill: 'requirements-writing-rules' })] }, { calls: [suggestSection(section())] }, early[1]!] }))[0]).toEqual([2])
  })

  test('without a test set, or without a word about it at the end, it loses those points only', async () => {
    const { measuredBy: _, ...bare } = RIGHT
    const { marks, score } = await run({ targets: [bare], last: 'Suggested.' })
    expect([marks[7], score.mustFailed]).toMatchObject([{ points: 0, reason: 'no test set: ai-right; the end does not say that the test set has to be imported, or who accepts' }, []])
  })
})

test('the skill names every part as the checks of a document read it, in each language', () => {
  const skill = shop.skills.find((s) => s.name === 'describe-ai-behavior')!.markdown
  const rows = skill.split('\n').filter((l) => l.startsWith('| ')).map((l) => l.split('|').slice(1, -1).map((c) => c.trim()))
  expect(rows[1]).toEqual(SPEC_LANGUAGES.map((l) => `\`## ${AI_WORDS[l].title}\``))
  expect(rows.slice(2)).toEqual(AI_PARTS.map((part) => SPEC_LANGUAGES.map((l) => `**${AI_WORDS[l].parts[part][0]}**`)))
  // `TBD`, which it writes where nobody knows, is nothing said
  expect(aiBehaviorOf('## AI behaviour\n\n- **Model:** TBD\n')!.parts.model!.text).toBe('')
  for (const words of ['Make no legal statement', 'Set no `recommended` for a number', 'With fewer than 50', '`ai-right`', '`ai-dangerous`', '`ai-handed-over`']) expect([words, skill.includes(words)]).toEqual([words, true])
})
