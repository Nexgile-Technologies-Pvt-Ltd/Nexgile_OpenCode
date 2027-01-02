/**
 * #2503: what goes for good is compared with what is stored before it goes (`inside.ts`), and the dialog says what is other
 * (`components/last-look.tsx`). The press, the second press and two people are in `e2e/specs/specs-delete-for-good.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { DemandList, LostProgram, Places } from '@nexgile/platform-client'
import { OtherInside } from '../components/last-look'
import { insideCutover, insideDemandList, insideImport, insideLostProgram, insideLostScreen, insideParityPlan, insidePlace, insideProgrammeRelease, insideStandardsFile, insideTestRun, insideUpgrade, insideWorkItem, otherwise, PARTS, type Inside } from '../inside'
import { ChangedInside, specsProblem } from '../specs-errors'
import { en, render, textOf } from './fixtures'

const counts = { listed: 5, waiting: 0, open: 2, met: 2, partly_met: 1, refused: 0, not_a_demand: 0, linked: 1, proposed: 0 }
const list = (more: Partial<DemandList['counts']> = {}, revision = 3) => insideDemandList({ counts: { ...counts, ...more }, revision })

describe('what is other', () => {
  const was: Inside = { parts: { steps: 2, runs: 0 }, version: 4 }
  test('nothing, a number, several in one order, or only a word', () => {
    expect(otherwise(was, { parts: { steps: 2, runs: 0 }, version: 4 })).toBeNull()
    expect(otherwise(was, { parts: { runs: 1, steps: 1 }, version: 5 })).toEqual(['steps', 'runs'])
    expect(otherwise(was, { parts: { steps: 2, runs: 0 }, version: 5 })).toEqual([])
    expect(otherwise({ parts: {} }, { parts: {}, version: null })).toBeNull()
  })
  test('what is not known yet is no change, in either of the two', () => {
    const item = { links: [], version: 2 }
    expect(otherwise(insideWorkItem({ item }), insideWorkItem({ item, comments: 4, files: 1 }))).toBeNull()
    expect(otherwise(insideWorkItem({ item, comments: 4, files: 1 }), insideWorkItem({ item, comments: 4, files: undefined }))).toBeNull()
    expect(otherwise(insideWorkItem({ item, comments: 4, files: 0 }), insideWorkItem({ item, comments: 5, files: 1 }))).toEqual(['comments', 'files'])
  })
})

describe('what counts as put in', () => {
  test('a list of demands: an answer more, another answer, a link, its name; not what an agent proposes', () => {
    expect(otherwise(list(), list({ open: 1, met: 3 }))).toEqual(['answers'])
    expect(otherwise(list(), list({ met: 1, refused: 1 }))).toEqual([])
    expect(otherwise(list(), list({ linked: 2 }))).toEqual(['links'])
    expect(otherwise(list(), list({}, 4))).toEqual([])
    expect(otherwise(list(), list({ proposed: 2 }))).toBeNull()
  })
  test('a parity plan: decisions on features and rules, not what follows from the tests', () => {
    const c = { total: 4, kept: 1, changed: 0, dropped: 0, open: 3, proved: 0, lookAgain: 0, waiting: 0, late: 0, gone: 0, added: 0 }
    const plan = (rules: Partial<typeof c>, looked = 2) => insideParityPlan({ name: 'Old to new', features: c, rules: { ...c, ...rules }, agent: { looked } as never })
    expect(otherwise(plan({}), plan({ proved: 1, late: 2, added: 3 }))).toBeNull()
    // a drop that waits for the second person has its reason already
    expect(otherwise(plan({}), plan({ waiting: 1 }))).toEqual(['decisions'])
    // a feature that somebody paired
    expect(otherwise(plan({}), plan({}, 3))).toEqual([])
    expect(otherwise(plan({}), plan({ dropped: 1, open: 2 }))).toEqual(['decisions'])
    expect(otherwise(plan({}), plan({ kept: 0, changed: 1 }))).toEqual([])
  })
  test('a test run: a result, and another result in place of one', () => {
    const run = (pass: number, fail: number) => insideTestRun({ version: 1, counts: { untested: 4 - pass - fail, pass, fail, blocked: 0, skipped: 0, invalid: 0, total: 4 } })
    expect(otherwise(run(1, 0), run(1, 1))).toEqual(['results'])
    expect(otherwise(run(1, 1), run(2, 0))).toEqual([])
  })
  test('a lost program and one of its screens', () => {
    const screen = (version: number, tries: number) => ({ id: 's1', version, tries: Array.from({ length: tries }), pictures: [] }) as unknown as LostProgram['screens'][number]
    const program = (...screens: LostProgram['screens']) => insideLostProgram({ version: 1, notes: [], screens })
    expect(otherwise(program(screen(1, 0)), program(screen(1, 1), screen(1, 0)))).toEqual(['screens', 'tries'])
    expect(otherwise(program(screen(1, 0)), program(screen(2, 0)))).toEqual([])
    expect(otherwise(insideLostScreen(screen(1, 0)), insideLostScreen(screen(1, 2)))).toEqual(['tries'])
  })
  test("the organisation's rules for designs: also what a person set for a rule, whose day of change is that of its words", () => {
    const rules = (level: 'must' | 'should', exceptions: number) => insideStandardsFile({ owner: null, rules: [{ id: 'r', changedAt: '2027-01-01T00:00:00Z', level, kinds: [], owner: null, ownOwner: false, exceptions }] as never })
    expect(otherwise(rules('should', 0), rules('should', 0))).toBeNull()
    expect(otherwise(rules('should', 0), rules('must', 0))).toEqual([])
    expect(otherwise(rules('should', 0), rules('should', 1))).toEqual(['exceptions'])
  })
  test('an upgrade of a platform: its notes and what a person said of a component, not that the comparison came to its end', () => {
    const upgrade = (files: number, nothingToDo: number | null) => insideUpgrade({ name: 'Winter', plannedOn: null, notes: Array.from({ length: files }) as never, counts: nothingToDo === null ? null : { touched: 3, maybe: 1, nothingToDo, notNamed: 2 } })
    expect(otherwise(upgrade(1, null), upgrade(1, 0))).toBeNull()
    expect(otherwise(upgrade(1, 0), upgrade(2, 1))).toEqual(['decisions', 'files'])
  })
  test('a place: the states of the features there, whichever column it has by now', () => {
    const places = (order: string[], states: Places['features'][number]['states']) => ({ places: order.map((id) => ({ id, name: id, group: null })), features: [{ id: 'f1', name: 'pay', title: 'Pay', level: 1, states }] })
    const one = insidePlace(places(['peru'], [{ state: 'live', since: '2026-12-01', places: [0] }]), 'peru')
    expect(one.parts.states).toBe(1)
    expect(otherwise(one, insidePlace(places(['chile', 'peru'], [{ state: 'live', since: '2026-12-01', places: [1] }]), 'peru'))).toBeNull()
    expect(otherwise(one, insidePlace(places(['chile', 'peru'], [{ state: 'off', since: null, places: [0, 1] }]), 'peru'))).toEqual([])
    expect(otherwise(one, insidePlace(places(['chile', 'peru'], []), 'peru'))).toEqual(['states'])
  })
  test('a plan of the switch, an uploaded code, and a release of a programme', () => {
    const plan = (steps: number, version: number) => insideCutover({ steps: Array.from({ length: steps }) as never, runs: [], version })
    expect(otherwise(plan(1, 1), plan(2, 2))).toEqual(['steps'])
    expect(otherwise(insideImport({ latest: null }), insideImport({ latest: { number: 1 } as never }))).toEqual(['versions'])
    const release = (...projects: { release: object | null; leftOut: boolean }[]) => insideProgrammeRelease({ release: { version: 1 } as never, projects: projects as never })
    expect(otherwise(release({ release: null, leftOut: false }), release({ release: {}, leftOut: false }))).toEqual(['projects'])
    expect(otherwise(release({ release: null, leftOut: false }), release({ release: null, leftOut: true }))).toEqual([])
  })
})

describe('what the dialog says', () => {
  const html = (before: Inside, now: Inside) => render(<OtherInside before={before} now={now} />)
  test('each number with the one before, and one sentence when no number says it', () => {
    const two = html({ parts: { answers: 3, comments: 1_000 } }, { parts: { answers: 5, comments: 1_001 } })
    expect(textOf(two)).toContain('Answers: 5 now, 3 before')
    expect(textOf(two)).toContain('Comments: 1,001 now, 1,000 before')
    expect(textOf(html({ parts: { answers: 3 }, version: 1 }, { parts: { answers: 3 }, version: 2 }))).toBe(en('specs.meanwhile.inside'))
    expect(html({ parts: {} }, { parts: {} })).toBe('')
  })
  test('every part has a word of its own, and the refusal its sentence', () => {
    const words = PARTS.map((part) => en(`specs.meanwhile.part.${part}`))
    expect(words.filter((w) => w.startsWith('specs.'))).toEqual([])
    expect(new Set(words).size).toBe(PARTS.length)
    expect(specsProblem(new ChangedInside())).toEqual({ key: 'specs.meanwhile.notDeleted' })
  })
})
