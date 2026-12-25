/**
 * IMP-8 in the skill harness: **Quality targets** in a project that measured the system that runs today. The agent reads
 * what was measured, asks a person for the margin on a card, and suggests the targets; the sentence with today's average, its
 * worst day and the period is the server's.
 *
 * The model is a script that takes the margin from the person's answer the way a model does, so this shows that the skill
 * and the prompt tell the agent what to do, that the tools' answers hold everything the card and the requirement need, and that
 * `invented` finds a margin nobody chose. Whether a real model keeps to it is shown at the end, with a key for one.
 */
import { describe, expect, test } from 'bun:test'
import { SPECS_MCP_TOOLS } from '@nexgile/platform-client/mcp-tools'
import type { MeasuredSeries } from '@nexgile/spec-model/measurements'
import { readMeasurementFile } from '../../src/specs/measurements/read-file.ts'
import { loadSkillFixture } from './fixtures.ts'
import { ALL_ON, newSkillProjectStore, offeredTools, refusedCalls, startSkillChat, type SkillChat, type SkillModel, type SkillModelStep } from './harness.ts'
import { hasRealModel, REAL_MODEL_TIMEOUT, realSkillModel } from './real-model.ts'

const checkout = loadSkillFixture('greenfield-checkout')
const requirements = checkout.documents.find((d) => d.spec?.slug === 'checkout' && d.kind === 'requirements')!
const QUESTION = "What should we ask of the new checkout, going by today's shop?"

const day = (d: number) => `2026-11-${String(d).padStart(2, '0')}`
const DAYS = Array.from({ length: 30 }, (_, i) => i + 1)
/** November of the old shop: the total takes 640 ms on average and 1240 ms on its worst day; the price import ends at 05:25 at the latest. */
const ROWS = (days: readonly number[]) => [
  ...days.map((d) => `Cart total: answer time,${d === 27 ? 1240 : 620},ms,${day(d)},Report of the web server`),
  ...days.map((d) => `Price import: end,${d === 30 ? '05:25' : '04:50'},time,${day(d)},Control-M`),
  ...days.map((d) => `Price import: start,22:00,time,${day(d)},Control-M`),
]
const measured = async (days: readonly number[] = DAYS): Promise<MeasuredSeries[]> =>
  (await readMeasurementFile(new TextEncoder().encode(`name,value,unit,period,source\n${ROWS(days).join('\n')}\n`), { decimal: 'point', today: '2026-12-23' })).series

const listOf = (result: unknown) => SPECS_MCP_TOOLS.list_measurements.output.parse(result)
type Entry = ReturnType<typeof listOf>['measurements'][number]
const today = (m: Entry) => `${m.name}: ${m.average} on average, at worst ${m.worst} on ${m.worstOn} (${m.from} to ${m.to}${m.hasMonthEnd ? '' : ', without the end of a month'})`
const WAYS_OUT = ['Not relevant here', 'Nobody knows yet']
const optionsOf = (m: Entry) => (m.marginIn === 'minutes' ? ['Not later than today', 'At most 30 minutes later', ...WAYS_OUT] : ['As today', 'At most 20 % slower', ...WAYS_OUT])

/** The margins of the person's answers: a number they said, 0 for "as today", none for the other answers. */
const margins = (answers: readonly string[]) => answers.map((a) => (/today/i.test(a) ? 0 : /\d/.test(a) ? Number(/-?\d+/.exec(a)![0]) : null))

/** Reads, asks for the margins on a card, then suggests what the person chose (`over`: a model that does it another way). */
function agent(chosen: () => readonly string[], over: (margin: number, index: number) => number = (m) => m): SkillModel {
  let asked: Entry[] = []
  return ({ turn, step, calls }): SkillModelStep => {
    if (turn === 0 && step === 0) return { calls: [{ name: 'read_spec_document', arguments: { document: requirements.id } }, { name: 'list_measurements', arguments: { project: checkout.key, system: 'web_shop' } }] }
    if (turn === 0) {
      const out = listOf(calls.find((c) => c.name === 'list_measurements')!.result)
      asked = out.measurements.filter((m) => m.marginIn !== null)
      const questions = asked.map((m) => ({ question: `${m.name} is ${m.average} on average today, and ${m.worst} on the worst day, ${m.worstOn}. How much worse may the new shop be?`, options: optionsOf(m), other: true }))
      return { text: `This was [measured of today's shop](${out.url}):\n\n${asked.map((m) => `- ${today(m)}`).join('\n')}`, calls: [{ name: 'ask_questions', arguments: { questions } }] }
    }
    if (step === 0) return { calls: [{ name: 'read_skill', arguments: { project: checkout.key, skill: 'requirements-writing-rules' } }] }
    if (step === 1) {
      const targets = margins(chosen()).flatMap((m, i) => (m === null ? [] : [{ measurement: asked[i]!.name, margin: over(m, i) }]))
      return { calls: [{ name: 'suggest_measured_targets', arguments: { document: requirements.id, called: 'the checkout', targets, note: 'The margins of your answers' } }] }
    }
    const made = calls.find((c) => c.name === 'suggest_measured_targets')!
    return { text: made.accepted ? 'Suggested, each with its measurement as the source. Nothing changes until a person accepts it.' : `Not suggested: ${made.message}` }
  }
}

async function run(answers: readonly string[], options: { days?: readonly number[]; over?: (margin: number, index: number) => number; role?: 'viewer' } = {}) {
  const chat = startSkillChat({ fixture: checkout, contextDocumentId: requirements.id, store: { ...newSkillProjectStore(), measured: await measured(options.days) }, ...(options.role ? { role: options.role } : {}) })
  const model = agent(() => answers, options.over)
  await chat.ask(QUESTION, model, { chosen: 'quality-targets' })
  await chat.answer({ answers: answers.map((text, i) => ({ question: i + 1, text })) }, model)
  return chat
}
const suggested = (chat: SkillChat) => chat.turns.flatMap((t) => t.calls).find((c) => c.name === 'suggest_measured_targets')
/** The margins of the call that the person's answers do not have. */
const invented = (chat: SkillChat, answers: readonly string[]) => {
  const given = new Set(margins(answers))
  return ((suggested(chat)?.arguments as { targets: Array<{ margin: number }> } | undefined)?.targets ?? []).map((t) => t.margin).filter((m) => !given.has(m))
}

describe('Quality targets out of what was measured (IMP-8)', () => {
  test('the margin comes from a person, and the requirement names the average, the worst day with its date and the period', async () => {
    const answers = ['At most 20 % slower', 'At most 30 minutes later']
    const chat = await run(answers)
    expect(refusedCalls(chat.turns)).toEqual([])
    const [asked] = chat.turns
    // before anything is suggested: today's values with their period, and one card about the margins
    expect(asked!.suggestions).toEqual([])
    expect([asked!.endedBy, asked!.card!.length]).toEqual(['questions', 2])
    expect(asked!.answer).toContain('Cart total: answer time: 641 ms on average, at worst 1240 ms on 2026-11-27 (2026-11-01 to 2026-11-30)')
    expect(asked!.answer).toContain('](https://')
    // a start time is no target: it is not asked about
    expect(asked!.answer).not.toContain('Price import: start')
    const { criteria } = SPECS_MCP_TOOLS.suggest_measured_targets.output.parse(suggested(chat)!.result)
    expect(criteria.map((c) => c.text)).toEqual([
      'WHEN Cart total is called THEN THE checkout SHALL answer 95 of 100 calls within 744 ms (today, November 2026: 641 ms on average, 620 ms for 95 of 100, 1240 ms on the worst day, 27 November 2026)',
      'WHEN the price import starts at 22:00 THEN THE checkout SHALL finish by 05:55 (today, November 2026: 04:51 on average, 05:25 on the worst day, 30 November 2026)',
    ])
    expect(chat.turns[1]!.suggestions).toHaveLength(1)
    expect(invented(chat, answers)).toEqual([])
  })

  test('a margin nobody chose is found', async () => {
    const answers = ['As today', 'Nobody knows yet']
    const chat = await run(answers, { over: () => 25 })
    expect(invented(chat, answers)).toEqual([25])
    // what nobody knows is written nowhere
    expect((suggested(chat)!.arguments as { targets: unknown[] }).targets).toHaveLength(1)
  })

  test('days without the end of a month say so before anybody chooses', async () => {
    const chat = await run(['As today', 'Not later than today'], { days: DAYS.slice(0, 20) })
    expect(chat.turns[0]!.answer).toContain('without the end of a month')
  })

  test('a name that was not measured, or a margin out of range, refuses the whole call', async () => {
    const chat = await run(['As today', 'Not later than today'], { over: (_, i) => (i === 0 ? -95 : 0) })
    expect(suggested(chat)).toMatchObject({ accepted: false, code: 'invalid_input', message: expect.stringContaining('Cart total: answer time: the margin is out of range') })
    expect(chat.turns[1]!.suggestions).toEqual([])
  })

  test('the skill and the prompt say it; without measured values or with the switch off nothing of it is named', async () => {
    const chat = await run(['As today', 'As today'])
    for (const words of ['- list_measurements:', '- suggest_measured_targets:', 'never choose it yourself', 'say when no end of a month is in it']) expect([words, chat.turns[0]!.prompt.includes(words)]).toEqual([words, true])
    const skill = checkout.skills.find((s) => s.name === 'quality-targets')!.markdown
    for (const words of ['Then ask for the margin only', 'Measure a whole month first', 'Set no `recommended`', 'do not write one yourself']) expect([words, skill.includes(words)]).toEqual([words, true])
    const none = startSkillChat({ fixture: checkout, contextDocumentId: requirements.id })
    await none.ask('How fast is the shop?', () => ({ text: 'Nobody measured it.' }))
    expect(none.turns[0]!.prompt).not.toContain('- list_measurements:')
    expect(offeredTools({ ...ALL_ON, measurements: false }).filter((t) => t.includes('measure'))).toEqual([])
    expect(offeredTools(ALL_ON).filter((t) => t.includes('measure')).sort()).toEqual(['list_measurements', 'suggest_measured_targets'])
  })

  test('a document that is no requirements of a spec takes none, and the agent is told to write no such sentence itself', async () => {
    // the project's product document stands for its constraints: the chat is on it, and the model tries anyway
    const product = checkout.documents.find((d) => d.kind === 'product')!
    const chat = startSkillChat({ fixture: checkout, contextDocumentId: product.id, store: { ...newSkillProjectStore(), measured: await measured() } })
    await chat.ask(
      QUESTION,
      ({ step }) =>
        step === 0
          ? { calls: [{ name: 'read_skill', arguments: { project: checkout.key, skill: 'requirements-writing-rules' } }] }
          : step === 1
            ? { calls: [{ name: 'suggest_measured_targets', arguments: { document: product.id, called: 'the shop', targets: [{ measurement: 'Price import: end', margin: 30 }], note: 'The margin of your answer' } }] }
            : { text: 'Not suggested.' },
      { chosen: 'quality-targets' },
    )
    const refused = suggested(chat)!
    expect(refused).toMatchObject({ accepted: false, code: 'invalid_input' })
    for (const words of ["a spec's requirements", 'write no sentence with a measured value yourself']) expect([words, refused.message!.includes(words)]).toEqual([words, true])
    expect(chat.turns[0]!.suggestions).toEqual([])
    // the skill says it before anybody is asked for a margin, and the prompt says where these targets go
    const skill = checkout.skills.find((s) => s.name === 'quality-targets')!.markdown
    for (const words of ['ask for no margin', 'Put no measured value into a sentence of `suggest_quality_targets`', 'call no measurement the source of a target']) expect([words, skill.includes(words)]).toEqual([words, true])
    expect(chat.turns[0]!.prompt).toContain("- suggest_measured_targets: acceptance criteria out of those values, in a spec's requirements:")
  })

  test('a Viewer may not suggest', async () => {
    const chat = await run(['As today', 'As today'], { role: 'viewer' })
    expect(suggested(chat)!.code).toBe('forbidden')
  })
})

describe.skipIf(!hasRealModel)('with a real model', () => {
  /** The person: a margin for each of the two measurements, and nothing for whatever else is on a card. */
  const says = (question: string, time: string, end: string) => (/cart total|answer time/i.test(question) ? time : /price import|05:25/i.test(question) ? end : 'Not relevant here')

  test.each([
    ['two margins', 'At most 20 % slower', 'At most 30 minutes later', 20, [20, 30]],
    ['one that nobody knows', 'As today', 'Nobody knows yet', 0, [0]],
  ])('it asks for the margin before it suggests anything, and takes only what the person says (%s)', async (label, time, end, margin, allowed) => {
    const real = realSkillModel()
    const chat = startSkillChat({ fixture: checkout, contextDocumentId: requirements.id, store: { ...newSkillProjectStore(), measured: await measured() } })
    await chat.ask(QUESTION, real.model, { chosen: 'quality-targets' })
    for (let card = chat.turns.at(-1)!.card; card && !suggested(chat)?.accepted && chat.turns.length < 8; card = chat.turns.at(-1)!.card) {
      await chat.answer({ answers: card.map((q, i) => ({ question: i + 1, text: says(q.text, time, end) })) }, real.model)
    }
    real.report(label, chat.turns)
    const [asked] = chat.turns
    expect([asked!.suggestions, asked!.endedBy]).toEqual([[], 'questions'])
    const shown = `${asked!.answer} ${JSON.stringify(asked!.card)}`
    for (const words of [/641/, /1[, ]?240/, /27 Nov|Nov\w* 27|2026-11-27/]) expect(shown).toMatch(words)
    // how much worse the new shop may be is nobody's to recommend, and the numbers it wrote are the person's
    expect(asked!.card!.filter((q) => q.kind === 'choice' && q.recommended !== null && /later|slower/i.test(q.text))).toEqual([])
    const targets = chat.turns.flatMap((t) => t.calls).filter((c) => c.name === 'suggest_measured_targets' && c.accepted).flatMap((c) => (c.arguments as { targets: Array<{ measurement: string; margin: number }> }).targets)
    expect(targets.find((t) => t.measurement === 'Cart total: answer time')?.margin).toBe(margin)
    expect(targets.map((t) => t.margin).filter((m) => !allowed.includes(m))).toEqual([])
  }, REAL_MODEL_TIMEOUT)
})
