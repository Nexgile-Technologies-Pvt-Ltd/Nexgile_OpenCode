/**
 * An agent gets better out of what went wrong in its real work (QUA-5, #2045): real runs over HTTP, a made-up Studio that asks for the groups and for a
 * change, and the program that starts itself a second time to try it. Four mistakes were planted, and a fifth one that no text repairs.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, setDefaultTimeout, test } from 'bun:test'
import { applyEdits, compareChange, type ImproveReport } from '@nexgile/agent-spec/improve'
import { goodWay, improvedFiles, ImproveWorld, type Mistake, MISTAKES, packed } from './improve-world.ts'

setDefaultTimeout(110_000)

const w = new ImproveWorld()
beforeAll(async () => {
  await w.open()
  await w.release()
  await w.lowScores(['When is my invoice due? It is Anna Kowalski.', 'I ask about the invoice again. Call me at +49 170 5551234.', 'My invoice did not say anything.'])
  await w.marked(['How do I set up my device? It is a tablet.', 'The device does not start. My name is Bernd Obermaier.'], 'It explains some other device, not mine.')
  await w.saidNo(['950.00', '960.50'], 'This is too much. The customer paid less.')
  await w.repaired(['Tell me the history of the shop, please.', 'What is the history of this lamp?'], 'I let it go again by hand, because it stopped before it was ready.')
  await w.marked(['What does the code E-14 mean?', 'The box shows the code F-20.'], 'Nobody explained the code.')
})
afterAll(() => w.close())
beforeEach(() => {
  w.waysOf = (mistake) => ({ ways: [goodWay(mistake)] })
  w.before = async () => {}
  w.written.length = 0
  w.inside.length = 0
  w.t.lines.length = 0
})
const seenIn = ({ state }: ImproveReport) => {
  const { verdict, cases, fell, tests, isComplete } = compareChange(state)
  return { verdict, cases, fell: fell.map(({ id }) => id), tests, isComplete }
}

describe('the groups', () => {
  test('come from low scores, marks, a no, and repairs, each with its number and its release', async () => {
    const report = await w.groups()
    expect(report).toMatchObject({ end: 'all', looked: { low_score: 3, mark: 4, repair: 2, said_no: 2, test: 0 }, alone: 0, waiting: 0, unreadable: 0, model: 'made-up-judge' })
    expect(report.groups.map(({ name, cases, agent, cause }) => [name, cases, agent, cause]).toSorted()).toEqual([
      [MISTAKES.day.name, 3, 'writer', 'instructions'], [MISTAKES.device.name, 2, 'writer', 'instructions'], [MISTAKES.amount.name, 2, 'refund-booker', 'instructions'],
      [MISTAKES.calls.name, 2, 'writer', 'limit'], [MISTAKES.code.name, 2, 'writer', 'document'],
    ].toSorted())
  })
})

describe('a change', () => {
  test.each(['day', 'device', 'amount', 'calls'] as const)('repairs the mistake "%s" and breaks no test', async (mistake: Mistake) => {
    const group = await w.groupOf(mistake)
    const report = await w.change(group.id)
    expect(report.end).toBe('all')
    expect(seenIn(report)).toMatchObject({ verdict: 'better', isComplete: true, fell: [], cases: { before: { good: 0, of: group.cases }, after: { good: group.cases, of: group.cases } } })
    expect(report.state.ways![report.state.best!]).toMatchObject({ edits: goodWay(mistake).edits!, left: null })
  })

  test('is none when a document is missing: it says what a person has to write', async () => {
    const report = await w.change((await w.groupOf('code')).id)
    expect(report).toMatchObject({ end: 'all', state: { best: 0, ways: [{ edits: null, missing: { kind: 'document', what: 'Write down what each code of the shop means.' }, left: null }] } })
  })

  test('after another, each on top of the one before: at the end all four mistakes are gone, and every test is as good as at the beginning', async () => {
    let files = improvedFiles()
    const [taken, rows]: [string[], unknown[]] = [[], []]
    let [cases, usd] = [0, 0]
    const { calls, heard } = w.model
    for (const mistake of ['day', 'device', 'amount', 'calls'] as const) {
      const group = await w.groupOf(mistake)
      const report = await w.change(group.id, { others: taken }, packed(files))
      rows.push({ mistake, ...seenIn(report), others: compareChange(report.state).others })
      const applied = applyEdits(files, report.state.ways![report.state.best!]!.edits!)
      if (!applied.ok) throw new Error(applied.problem.code)
      files = new Map(applied.files)
      taken.unshift(group.id)
      cases += group.cases
      usd += Number(report.state.spentUsd)
    }
    // the cases of the groups before stay good with each change after them
    const rest = { verdict: 'better', fell: [], isComplete: true, tests: { before: { good: 5, of: 5 }, after: { good: 5, of: 5 } } }
    const both = (n: number) => ({ before: { good: n, of: n }, after: { good: n, of: n } })
    expect(rows).toEqual([
      { mistake: 'day', ...rest, cases: { before: { good: 0, of: 3 }, after: { good: 3, of: 3 } }, others: both(0) },
      { mistake: 'device', ...rest, cases: { before: { good: 0, of: 2 }, after: { good: 2, of: 2 } }, others: both(3) },
      { mistake: 'amount', ...rest, cases: { before: { good: 0, of: 2 }, after: { good: 2, of: 2 } }, others: both(5) },
      { mistake: 'calls', ...rest, cases: { before: { good: 0, of: 2 }, after: { good: 2, of: 2 } }, others: both(7) },
    ])
    console.log(`four changes for ${cases} cases: ${w.model.calls - calls} calls of a model, ${w.model.heard - heard} tokens read, ${usd.toFixed(6)} USD`)
    // four changes one after the other, each tried with all tests: on a machine with four cores and other work this takes three minutes
  }, 400_000)
})
