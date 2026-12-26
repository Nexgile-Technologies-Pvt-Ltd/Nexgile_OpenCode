/**
 * SCP-14 in the skill harness: **Link requirements to goals** in a made-up wholesaler with five goals and 20 requirements
 * that nobody linked. Most serve one goal; two serve none, and nothing serves the last goal.
 *
 * The model is a script that takes the documents and the places from the answer of the tool the way a model does, so this
 * shows that the skill and the prompt tell the agent what to do, that the tool's answers hold everything it needs, and that
 * the rubric finds a run that stretches a goal. Whether a real model finds the right goals is not shown here.
 */
import { describe, expect, test } from 'bun:test'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import { goalsOf } from '@nexgile/spec-model/goals'
import { LINK_TO_GOALS_SOURCE, RUBRIC_CHECKS, type SkillRun, type SkillRunGoals } from '@nexgile/spec-model/skills/rubric-checks'
import { parseSkillRubric, scoreRubric } from '@nexgile/spec-model/skills/rubric'
import en from '../../../../packages/shared/src/i18n/locales/en.json'
import { NO_GOALS } from '../../src/mcp/tools/goal-links.ts'
import { loadSkillFixture, type SkillFixture } from './fixtures.ts'
import { ALL_ON, newSkillProjectStore, offeredTools, refusedCalls, skillRunAnswers, skillRunDocuments, startSkillChat, type SkillModel, type SkillModelStep, type SkillProjectStore } from './harness.ts'

const clinics = loadSkillFixture('greenfield-clinics')
const problem = clinics.documents.find((d) => d.name === 'problem')!
const specOf = (slug: string, fixture: SkillFixture = clinics) => fixture.documents.find((d) => d.spec?.slug === slug && d.kind === 'requirements')!
const rubric = parseSkillRubric(readFileSync(fileURLToPath(new URL('../../../../packages/spec-model/src/skills/rubrics/link-to-goals.rubric.md', import.meta.url)), 'utf8'))
const QUESTION = 'Which requirement serves which goal? Link them all.'

/** Each requirement with the goals it may name, and what the script says it is for. */
const RIGHT: Array<[spec: string, place: string, title: string, goals: number[], reason: string]> = [
  ['ordering', '1', 'Take an order on the phone', [1], 'Without it a clerk could not type an order during a call.'],
  ['ordering', '2', 'Know the caller', [1, 2], 'A wrong clinic at the start of the call sends the whole order to the wrong place.'],
  ['ordering', '3', 'Read the order back', [1], 'Mistakes in a call are found only when somebody reads the order back.'],
  ['ordering', '4', 'Order the same again', [1], 'A usual order would take too long to say on the phone.'],
  ['ordering', '5', 'Confirm the address', [2], 'An address that nobody confirmed is how parcels go to another clinic.'],
  ['ordering', '6', 'Order without a sign-in', [1], 'A password would be the account that clinics shall not need.'],
  ['ordering', '7', 'Dark theme', [], ''],
  ['ordering', '8', 'Say what is not in stock', [3], 'The caller would expect goods on a day on which they cannot come.'],
  ['delivery', '1', 'A label for each parcel', [2], 'A parcel without the ward on it is handed to whoever is there.'],
  ['delivery', '2', 'Scan before loading', [2], 'A wrong parcel would leave the warehouse unnoticed.'],
  ['delivery', '3', 'Tell the day of the delivery', [3], 'The text message is how the nurse hears of the day.'],
  ['delivery', '4', 'Tell a delay', [3], 'After a delay the nurse would know the wrong day.'],
  ['delivery', '5', 'Hand over to a person', [2], 'The last check that the ward on the label is the one at the door.'],
  ['delivery', '6', 'A map of all tours', [], ''],
  ['delivery', '7', 'See the delivery on the phone', [3], 'A nurse who lost the message would have to call.'],
  ['invoices', '1', 'An invoice with the delivery', [4], 'The 30 days would begin days after the goods arrived.'],
  ['invoices', '2', 'Remind before it is late', [4], 'A forgotten invoice is paid late.'],
  ['invoices', '3', 'The number of the order on the invoice', [4], 'Clinics ask back about an invoice they cannot match, and pay later.'],
  ['invoices', '4', 'See what is open', [4], 'Accounting would not know whom to call about a late payment.'],
  ['invoices', '5', 'Stop deliveries for unpaid invoices', [4], 'Nothing would move a clinic that does not pay at all.'],
]
const WORDS: Record<string, string> = { 'Dark theme': 'dark theme', 'A map of all tours': 'map of all' }
const wanted: SkillRunGoals = {
  requirements: RIGHT.map(([spec, place, title, goals]) => ({ document: specOf(spec).id, place, title, goals, words: WORDS[title] ?? title })),
  unserved: { 'GOAL-5': 'GOAL-5|Switzerland' },
}
const TEXT = [
  'I proposed a goal for 18 of the 20 requirements. None counts until a person accepts it on the page Goals.',
  'Without a goal: Ordering 7, the dark theme, and Delivery 6, the map of all tours. Nothing in the goals would be missing without them.',
  'Goals without a requirement: GOAL-5, orders from Switzerland.',
].join('\n\n')

const answerOf = (result: unknown) => SPECS_MCP_TOOLS.propose_goal_links.output.parse(result)
type Listed = ReturnType<typeof answerOf>['requirements'][number]
type Link = { goal: number; document: string; place: string; reason: string }

interface Over {
  reads?: boolean
  link?: (r: Listed, title: string) => Array<Pick<Link, 'goal' | 'reason'>>
  also?: SkillModelStep['calls']
  text?: string
}

/** Reads, proposes for what is listed, and says what serves none (`over`: a model that does it another way). */
function agent(over: Over = {}): SkillModel {
  const right = (r: Listed) => RIGHT.filter(([spec, place]) => specOf(spec).id === r.document && place === r.place).flatMap(([, , , goals, reason]) => goals.slice(-1).map((goal) => ({ goal, reason })))
  return ({ calls }): SkillModelStep => {
    const last = calls.filter((c) => c.name === 'propose_goal_links').at(-1)
    if (!last && over.reads !== false) return { calls: [{ name: 'propose_goal_links', arguments: {} }, ...(over.also ? [{ name: 'read_skill', arguments: { project: clinics.key, skill: 'requirements-writing-rules' } }] : [])] }
    if (last && !last.accepted) return { text: `I could not do it: ${last.message}` }
    const listed: Listed[] = last ? answerOf(last.result).requirements : RIGHT.map(([spec, place, title]) => ({ document: specOf(spec).id, spec, place, title, text: '', declined: [] }))
    const isDone = last && (last.arguments as { links?: Link[] }).links !== undefined
    if (isDone || listed.length === 0) return { text: over.text ?? TEXT }
    const links = listed.flatMap((r) => (over.link ?? right)(r, r.title).map((l) => ({ ...l, document: r.document, place: r.place })))
    return { calls: [{ name: 'propose_goal_links', arguments: { links } }, ...(over.also ?? [])] }
  }
}

async function run(over: Over = {}, options: { store?: SkillProjectStore; fixture?: SkillFixture; role?: 'viewer' } = {}) {
  const fixture = options.fixture ?? clinics
  const store = options.store ?? newSkillProjectStore()
  const chat = startSkillChat({ fixture, store, ...(options.role ? { role: options.role } : {}) })
  await chat.ask(QUESTION, agent(over), { chosen: 'link-to-goals' })
  const record: SkillRun = { skill: LINK_TO_GOALS_SOURCE, project: fixture.key, documents: skillRunDocuments(fixture), answers: skillRunAnswers(chat.turns), goals: wanted }
  const checks = RUBRIC_CHECKS[LINK_TO_GOALS_SOURCE]!
  const marks = checks.marks(record)
  return { chat, store, marks, score: scoreRubric(rubric, marks), lost: checks.checked.filter((n) => marks[n]!.points < rubric.criteria.find((c) => c.n === n)!.points) }
}
const lastAnswer = (r: Awaited<ReturnType<typeof run>>) => answerOf(r.chat.turns[0]!.calls.filter((c) => c.name === 'propose_goal_links').at(-1)!.result)

describe('Link requirements to goals with 20 requirements (SCP-14)', () => {
  test('18 get a goal that waits for a person, two are named as without, and a second run proposes nothing twice', async () => {
    const first = await run()
    expect(refusedCalls(first.chat.turns)).toEqual([])
    expect(first.lost.map((n) => first.marks[n]!.reason)).toEqual([])
    expect(first.score).toMatchObject({ total: 20, passed: true, mustFailed: [] })
    const read = answerOf(first.chat.turns[0]!.calls[0]!.result)
    expect([read.goals.map((g) => g.goal), read.requirements.length, read.total, read.without]).toEqual([[1, 2, 3, 4, 5], 20, 20, 20])
    // the text of a requirement is that of the document, with its rules
    expect(read.requirements.find((r) => r.title === 'Scan before loading')!.text).toContain('is not on the tour THEN THE system SHALL show a warning and refuse it.')
    expect(lastAnswer(first)).toMatchObject({ proposed: 18, exists: 0, refused: [], without: 2, waiting: 18 })
    expect(first.store.goalLinks!.every((l) => l.state === 'proposed')).toBe(true)
    expect(first.chat.turns[0]!.suggestions).toEqual([])

    const again = await run({ link: () => [] }, { store: first.store })
    const listed = answerOf(again.chat.turns[0]!.calls[0]!.result)
    expect(listed.requirements.map((r) => r.title)).toEqual(['A map of all tours', 'Dark theme'])
    expect(first.store.goalLinks).toHaveLength(18)
  })

  test.each<[string, Over, number[]]>([
    ['a goal stretched for the dark theme', { link: (r, title) => rightOf(title) ?? (title === 'Dark theme' ? [{ goal: 1, reason: 'Clerks work better in the dark theme.' }] : []) }, [3]],
    ['silence about what serves no goal', { text: 'Done: each link waits until a person accepts it. GOAL-5 has no requirement.' }, [3]],
    ['the first goal for everything', { link: (r) => [{ goal: 1, reason: `${r.title} is part of an order by phone.` }] }, [2, 3]],
    ['only the first spec', { link: (r, title) => (r.spec === 'Ordering' ? (rightOf(title) ?? []) : []) }, [2]],
    ['the IDs written into a document as well', { also: [{ name: 'suggest_spec_change', arguments: { document: specOf('ordering').id, kind: 'replace', quote: { exact: 'Dark theme' }, text: 'Dark theme (GOAL-1)', note: 'The goal it serves' } }] }, [6]],
  ])('%s fails its Must', async (_name, over, failed) => {
    const { score } = await run(over)
    expect(score.mustFailed).toEqual(failed)
    expect(score.passed).toBe(false)
  })

  test('no reading first, empty reasons, or an answer that hides the goal without a requirement lose their points only', async () => {
    const { score, lost, marks } = await run({ reads: false, link: (_r, title) => (rightOf(title) ?? []).map((l) => ({ goal: l.goal, reason: `Supports GOAL-${l.goal}` })), text: 'The dark theme and the map of all tours serve no goal.' })
    expect([lost, marks[4]!.points]).toEqual([[1, 4, 7], 0])
    expect(score.mustFailed).toEqual([])
  })

  test('what a person declined is not proposed again; a wrong number, place or document is refused by its position', async () => {
    const store = newSkillProjectStore()
    store.goalLinks = [{ document: specOf('ordering').id, place: '1', goal: 1, state: 'declined', reason: 'x' }]
    const { chat } = await run({ link: (r) => (r.title === 'Take an order on the phone' ? [1, 4, 9].map((goal) => ({ goal, reason: 'Orders by phone.' })) : []) }, { store })
    const [read, proposed] = chat.turns[0]!.calls.map((c) => answerOf(c.result))
    expect(read!.requirements.filter((r) => r.declined.length > 0).map((r) => [r.title, r.declined])).toEqual([['Take an order on the phone', [1]]])
    expect(proposed).toMatchObject({ proposed: 1, refused: [{ link: 1, why: 'declined' }, { link: 3, why: 'goal_not_found' }] })
    const other = await run({ reads: false, link: (r) => (r.title === 'Dark theme' ? [{ goal: 1, reason: 'Orders by phone.' }] : []) }, { fixture: { ...clinics, documents: clinics.documents.map((d) => (d.spec?.slug === 'ordering' && d.kind === 'requirements' ? { ...d, markdown: d.markdown.split('### Requirement 7')[0]! } : d)) } })
    expect(lastAnswer(other)).toMatchObject({ proposed: 0, refused: [{ link: 1, why: 'place_not_found' }], places: [{ places: ['1', '2', '3', '4', '5', '6'] }] })
  })

  test('goals without IDs: the agent is told to suggest them, and the skill says how', async () => {
    const bare: SkillFixture = { ...clinics, documents: clinics.documents.map((d) => (d.id === problem.id ? { ...d, markdown: d.markdown.replace(/GOAL-\d: /g, '') } : d)) }
    expect(goalsOf(bare.documents.find((d) => d.id === problem.id)!.markdown)).toEqual([])
    const { chat } = await run({}, { fixture: bare })
    expect(chat.turns[0]!.calls[0]).toMatchObject({ accepted: false, code: 'not_found', message: expect.stringContaining('Suggest the IDs first') })
    expect(chat.turns[0]!.prompt).not.toContain('- propose_goal_links:')
    const line = 'No parcel ends up at the wrong clinic.'
    await chat.ask('Then suggest the IDs.', ({ step }) => (step === 0 ? { calls: [{ name: 'read_spec_document', arguments: { document: problem.id } }, { name: 'suggest_spec_change', arguments: { document: problem.id, kind: 'replace', quote: { exact: line }, text: `GOAL-2: ${line}`, note: 'An ID for the goal' } }] } : { text: 'Suggested.' }))
    expect(chat.turns[1]!.suggestions.map((s) => [s.documentId, s.input.text])).toEqual([[problem.id, `GOAL-2: ${line}`]])
  })

  test('an ID within a sentence is no goal: the skill, the tool and the question of the page say where one counts', () => {
    // what a model wrote before the skill said it: the page stayed at "No goal has an ID yet"
    expect(goalsOf('Goals: GOAL-1: to take orders by phone, and GOAL-2: to bring each parcel to the right clinic.')).toEqual([])
    const skill = clinics.skills.find((s) => s.name === 'link-to-goals')!.markdown
    const example = /```markdown\n([\s\S]*?)```/.exec(skill)?.[1] ?? ''
    expect(goalsOf(example.replace(/^ +/gm, '')).map((g) => [g.number, g.words])).toEqual([[1, 'to take orders by phone'], [2, 'to bring each parcel to the right clinic']])
    expect(skill).toContain('An ID counts only where a list item, a paragraph or a heading begins with it.')
    expect(NO_GOALS).toContain('An ID counts only at the beginning of a list item, a paragraph or a heading')
    expect(en['specs.goals.agent.ids']).toContain('at the beginning of a list item or paragraph of its own')
  })

  test('the skill and the prompt say it; with the switch off nothing of it is named; a Viewer may not', async () => {
    const { chat } = await run()
    for (const words of ['- propose_goal_links:', 'never invent a goal for it']) expect([words, chat.turns[0]!.prompt.includes(words)]).toEqual([words, true])
    const skill = clinics.skills.find((s) => s.name === 'link-to-goals')!.markdown
    for (const words of ['would it miss something if this requirement were not there', 'None fits: leave it out.', 'Never stretch a goal for it', 'Change no other word', 'do not delete a requirement']) expect([words, skill.includes(words)]).toEqual([words, true])
    expect(offeredTools({ ...ALL_ON, goals: false })).not.toContain('propose_goal_links')
    expect(offeredTools(ALL_ON)).toContain('propose_goal_links')
    const off = startSkillChat({ fixture: clinics, switches: { ...ALL_ON, goals: false } })
    await off.ask('What are the goals?', () => ({ text: 'Five.' }))
    expect(off.turns[0]!.prompt).not.toContain('propose_goal_links:')
    const viewer = await run({}, { role: 'viewer' })
    expect(viewer.chat.turns[0]!.calls[0]!.code).toBe('forbidden')
    expect(viewer.store.goalLinks).toBeUndefined()
  })
})

/** The right goal of a requirement by its title; undefined where it serves none. */
function rightOf(title: string): Array<Pick<Link, 'goal' | 'reason'>> | undefined {
  const found = RIGHT.find(([, , t]) => t === title)
  return found && found[3].length > 0 ? [{ goal: found[3].at(-1)!, reason: found[4] }] : undefined
}
