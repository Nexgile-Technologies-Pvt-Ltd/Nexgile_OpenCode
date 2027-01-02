/** Why tests have to run again, and what the last ones say about a role (CNX-2, #2010). */
import type { OtherModel, ReportPart } from '@nexgile/agent-spec/test-report'
import type { AskedTestsNow } from '@nexgile/agent-runtime/studio-link'
import { describe, expect, test } from 'bun:test'
import { lastTestsOf, placesFor, studioForTests, whyAgain } from '../tests-again.ts'

const main: OtherModel = { role: 'main', here: 'large-2', there: 'large-1', values: [] }
const warmer: OtherModel = { role: 'small', here: 'small-1', there: 'small-1', values: ['another temperature'] }
/** The release that is active. */
const A = { digest: 'a', version: '1.0.0' }
const reason = (code: string, message = `Because of ${code}.`) => ({ code, message }) as never

describe('why they have to run again', () => {
  test('each role hears of its own model, and never of that of another one', () => {
    const tests = { at: null, others: [main, warmer], reasons: [], versions: [] }
    expect(whyAgain(tests, 'main')).toEqual({ why: 'other_model', was: 'large-1', message: null })
    expect(whyAgain(tests, 'small')).toEqual({ why: 'other_values', was: 'small-1', message: null })
    expect(whyAgain(tests, 'third')).toBeNull()
  })

  test('without a report that is the reason, whatever else there is; a model comes before a reason that has nothing to do with it', () => {
    expect(whyAgain({ at: null, others: [main], reasons: [reason('no_report')], versions: [] }, 'main')).toEqual({ why: 'no_report', was: null, message: null })
    expect(whyAgain({ at: null, others: [main], reasons: [reason('too_old')], versions: [] }, 'main')).toMatchObject({ why: 'other_model' })
    expect(whyAgain({ at: null, others: [main], reasons: [reason('too_old'), reason('another')], versions: [] }, 'small')).toEqual({ why: 'other', was: null, message: 'Because of too_old.' })
    // the tests ran without this role
    expect(whyAgain({ at: null, others: [{ ...main, there: null }], reasons: [], versions: [] }, 'main')).toEqual({ why: 'other_model', was: null, message: null })
  })
})

describe('another model answers behind the same name', () => {
  const tests = { at: null, others: [], reasons: [], versions: [{ role: 'main', name: 'large', version: 'large-1' }, { role: 'main', name: 'second', version: 'second-1' }, { role: 'small', name: 'large', version: 'large-7' }] }
  const here = (answers: { [model: string]: string[] | undefined }) => (model: string) => answers[model] ?? []
  test('than in the tests: they have to run again, and the one of the tests is named', () => {
    expect(whyAgain(tests, 'main', null, here({ large: ['large-2'] }))).toEqual({ why: 'other_version', was: 'large-1', message: null })
    expect(whyAgain(tests, 'main', null, here({ large: ['large-1'], second: ['second-2'] }))).toMatchObject({ was: 'second-1' })
    // it says more than that they are old, and less than that somebody has chosen another one
    expect(whyAgain({ ...tests, reasons: [reason('too_old')] }, 'main', null, here({ large: ['large-2'] }))).toMatchObject({ why: 'other_version' })
    expect(whyAgain({ ...tests, others: [main] }, 'main', null, here({ large: ['large-2'] }))).toMatchObject({ why: 'other_model' })
  })
  test('while both answer in turns, when the old one is back, and where nobody knows it, nothing has to run', () => {
    for (const answers of [{ large: ['large-2', 'large-1'] }, { large: ['large-1'] }, {}]) expect(whyAgain(tests, 'main', null, here(answers))).toBeNull()
    expect(whyAgain({ ...tests, versions: [] }, 'main', null, here({ large: ['large-2'] }))).toBeNull()
    expect(whyAgain(tests, 'other', null, here({ large: ['large-2'] }))).toBeNull()
  })
  test('the last tests say whether the one that answers here answered in them', () => {
    const asked = (version: string | null, state = 'passed') => ({ state, askedAt: new Date(1_000), models: { main: { name: 'large', version } } }) as unknown as AskedTestsNow
    const last = (of: AskedTestsNow, others: OtherModel[] = []) => (({ asNow, ranAs }) => [asNow, ranAs])(lastTestsOf(of, A, 'main', () => others, null, here({ large: ['large-2'] })))
    expect(last(asked('large-2'))).toEqual([true, null])
    expect(last(asked('large-1'))).toEqual([false, 'large-1'])
    expect(last(asked(null))).toEqual([true, null])
    expect(last(asked('large-1', 'running'))).toEqual([null, null])
    // somebody has chosen another model meanwhile: that says it
    expect(last(asked('large-1'), [main])).toEqual([false, null])
  })
})

describe('a role whose easy requests go to a cheaper model (MDL-3)', () => {
  const fine = { at: null, others: [], reasons: [], versions: [] }
  test('needs tests with both, and only new tests can say more: one that failed or fell with them does not run again by itself', () => {
    for (const why of ['not_tested', 'other_model', 'less_sure']) expect(whyAgain(fine, 'main', why)).toEqual({ why: 'levels', was: null, message: null })
    for (const why of ['failed', 'fell', 'nothing_easy', null]) expect(whyAgain(fine, 'main', why)).toBeNull()
    // another model of the role itself is the larger reason
    expect(whyAgain({ ...fine, others: [main] }, 'main', 'not_tested')).toMatchObject({ why: 'other_model' })
    expect(whyAgain({ ...fine, reasons: [reason('too_old')] }, 'main', 'not_tested')).toMatchObject({ why: 'other' })
  })
  test('the last tests count when somebody asked for them after its last change', () => {
    const asked = { state: 'passed', askedAt: new Date(1_000), models: {} } as unknown as AskedTestsNow
    const asNow = (since: Date | null) => lastTestsOf(asked, A, 'main', () => [], since).asNow
    expect([asNow(null), asNow(new Date(999)), asNow(new Date(1_000)), asNow(new Date(1_001))]).toEqual([true, true, true, false])
  })
})

describe('the last ones', () => {
  const asked = { id: '7', package: 'refund', releaseDigest: 'a', place: 'sandbox', state: 'passed', testedDigest: 'a', testedVersion: '1.0.0', models: { main: { name: 'large-2' } }, seenAt: new Date(0) } as unknown as AskedTestsNow
  const saw: Array<ReportPart['models']> = []
  const others = (all: OtherModel[]) => (tested: ReportPart['models']) => (saw.push(tested), all)

  test('that ran say whether the model is still the same, and whether the files are', () => {
    expect(lastTestsOf(asked, A, 'main', others([]))).toMatchObject({ asNow: true, sameFiles: true, older: false, state: 'passed' })
    expect(lastTestsOf({ ...asked, state: 'failed' }, { digest: 'b', version: '1.0.0' }, 'main', others([main]))).toMatchObject({ asNow: false, sameFiles: false })
    // the model of another role is another one
    expect(lastTestsOf(asked, A, 'main', others([warmer]))).toMatchObject({ asNow: true })
    expect(saw[0]).toEqual({ main: { name: 'large-2' } } as never)
  })

  test('of a version before the active one say nothing about it, and those of a later one do', () => {
    const older = (testedVersion: string | null, version: string, digest = 'b') => lastTestsOf({ ...asked, testedVersion }, { digest, version }, 'main', others([])).older
    expect([older('1.1.0', '1.3.0'), older('1.9.0', '1.10.0'), older('1.4.0-draft', '1.4.0')]).toEqual([true, true, true])
    // the newest one of the project, which waits for its release, also after somebody went back to one before
    expect([older('1.4.0', '1.3.0'), older('1.4.0-draft', '1.3.0'), older('1.3.0', '1.3.0')]).toEqual([false, false, false])
    // these very files, whatever their number says, and numbers that nobody can compare
    expect([older('1.1.0', '1.3.0', 'a'), older(null, '1.3.0'), older('first', 'second')]).toEqual([false, false, false])
  })

  test('that are not over, or did not run, say neither, and nobody asks', () => {
    for (const state of ['waiting', 'running', 'not_run'] as const) {
      const last = lastTestsOf({ ...asked, state }, A, 'main', () => { throw new Error('is not asked') })
      expect(last).toMatchObject({ state, asNow: null, sameFiles: null, older: null })
      expect(Object.keys(last)).not.toContain('models')
      expect(Object.keys(last)).not.toContain('releaseDigest')
    }
  })
})

describe('who can start them', () => {
  const settings = (orders: string[] | null) => ({ studio: orders && { orders } }) as never
  const studio = (is: boolean) => ({ isConnected: async () => is }) as never

  test('a Runtime that names a Studio, takes tests from it and is connected', async () => {
    expect(await studioForTests({ settings: settings(null), studio: null })).toBe('none')
    expect(await studioForTests({ settings: settings(['releases', 'tries']), studio: studio(true) })).toBe('not_taken')
    expect(await studioForTests({ settings: settings(['tests']), studio: studio(false) })).toBe('not_connected')
    expect(await studioForTests({ settings: settings(['tests']), studio: studio(true) })).toBe('on')
  })

  test('in the areas for tests where the person is an operator or an administrator', () => {
    const areas = ['work', 'one', 'two', 'three', 'four'].map((id) => ({ id, name: id.toUpperCase(), forTests: id !== 'work' }))
    const areasOfPerson = new Map([['work', new Set(['administrator'])], ['one', new Set(['operator'])], ['two', new Set(['builder', 'auditor'])], ['three', new Set(['administrator', 'builder'])]])
    const caller = { kind: 'person', id: 'ada', areas: areasOfPerson } as never
    expect(placesFor({ settings: { areas } as never }, caller)).toEqual([{ id: 'one', name: 'ONE' }, { id: 'three', name: 'THREE' }])
  })
})
