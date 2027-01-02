/** Whether a report proves a release: every way in which it does not, and the signed file around it. */
import { beforeAll, describe, expect, test } from 'bun:test'
import { generateKeys, keySigner, packPackage, prepareRelease, REPORT_PATH, signRelease, unpackPackage, verifyRelease, withSignature } from '../../release/index.ts'
import type { AgentPackage } from '../../schema/index.ts'
import { checkReport, endedOf, isOwnName, makeReport, otherModels, passedWithReserve, readReport, type ReportQuestion, START_RULES, testedVersions, type TestReportFile, withException, writeReport } from '../index.ts'
import { DIGEST, FILES, good, lockedOf, NOW, PACKAGE, packageOf, reportOf } from './made-up.ts'

const cases = good(5)
const pkg = packageOf(cases)
let report: TestReportFile
beforeAll(async () => {
  report = await reportOf({ cases })
})

const ask = async (of: TestReportFile | Uint8Array, more: Partial<ReportQuestion> = {}) => {
  const answer = await checkReport({ report: of instanceof Uint8Array ? of : writeReport(of), package: pkg, digest: DIGEST, models: { main: 'made-up-large-2' }, now: NOW, ...more })
  return answer.ok ? ['ok', ...answer.warnings.map(({ code }) => code)] : answer.reasons.map(({ code }) => code)
}
const why = async (of: TestReportFile, more: Partial<ReportQuestion> = {}) => {
  const answer = await checkReport({ report: writeReport(of), package: pkg, digest: DIGEST, models: { main: 'made-up-large-2' }, now: NOW, ...more })
  return answer.ok ? '' : answer.reasons.map(({ message }) => message).join('\n')
}
/** Someone writes into the file. */
const forged = (change: (report: TestReportFile) => void, of = report): TestReportFile => {
  const copy = structuredClone(of)
  change(copy)
  return copy
}

describe('a report proves only what it is about', () => {
  test('the package, the models and the cases that ran', async () => {
    expect(await ask(report)).toEqual(['ok'])
    expect(await ask(report, { locked: [] })).toEqual(['ok'])
  })

  test('a changed byte in the package', async () => {
    expect(await ask(report, { digest: 'f'.repeat(64) })).toEqual(['another_package'])
    expect(await why(report, { digest: 'f'.repeat(64) })).toBe('A file of refund 1.0.0 was changed after the tests. Run them again.')
  })

  test('another version or another package', async () => {
    const next: AgentPackage = { ...pkg, manifest: { ...pkg.manifest, version: '1.0.1' } }
    expect(await ask(report, { package: next })).toEqual(['another_package'])
    expect(await why(report, { package: next })).toBe('The report is about refund 1.0.0, and this is refund 1.0.1.')
  })

  test('another model, by its exact name', async () => {
    expect(await ask(report, { models: { main: 'made-up-large-3' } })).toEqual(['another_model'])
    expect(await why(report, { models: { main: 'made-up-large-3' } })).toBe('The model of "main" is made-up-large-3 here. The tests ran with made-up-large-2. Run them with made-up-large-3.')
    // a model that only judges tests does no work of the package, and a role without a model says so when it is asked
    expect(await ask(report, { models: { main: 'made-up-large-2', judge: 'another' } })).toEqual(['ok'])
    expect(await ask(report, { models: {} })).toEqual(['ok'])
  })

  test('which roles have another model or other values, for whoever changed one: the same answer as that of the report (CNX-2)', () => {
    const name = 'made-up-large-2'
    const tested = { main: { name, version: '2026-11-30', values: { thinking: 'off', temperature: 0 } }, judge: { name: 'made-up-judge', version: null } } satisfies Parameters<typeof otherModels>[0]
    const others = (models: Parameters<typeof otherModels>[2]) => otherModels(tested, pkg, models)
    expect(others({ main: { name, values: { thinking: 'off', temperature: 0 } } })).toEqual([])
    expect(others({ main: 'made-up-large-3' })).toEqual([{ role: 'main', here: 'made-up-large-3', there: name, values: [] }])
    expect(others({ main: { name, values: { thinking: 'off', temperature: 0.7 } } })).toEqual([{ role: 'main', here: name, there: name, values: [expect.stringContaining('0.7')] }])
    // a judge of tests works for nobody, a role without a model says so when it is asked, and one that the tests did not have is another one
    expect(others({ main: { name, values: { thinking: 'off', temperature: 0 } }, judge: 'another' })).toEqual([])
    expect(others({})).toEqual([])
    expect(otherModels({}, pkg, { main: name })).toEqual([{ role: 'main', here: name, there: null, values: [] }])
  })

  test('the model under the name that its maker gives to what has answered: the same one, for the release, for a reserve and for its values', async () => {
    const tested = { main: { name: 'large', version: 'large-2026-08-01', values: { thinking: 'off', temperature: 0 } } } satisfies Parameters<typeof otherModels>[0]
    const others = (name: string, temperature = 0) => otherModels(tested, pkg, { main: { name, values: { thinking: 'off', temperature } } })
    expect(others('large-2026-08-01')).toEqual([])
    expect(others('large-2026-09-01')).toEqual([{ role: 'main', here: 'large-2026-09-01', there: 'large', values: [] }])
    // only its values are others, so nobody reads that it is another model
    expect(others('large-2026-08-01', 0.7)).toEqual([{ role: 'main', here: 'large-2026-08-01', there: 'large-2026-08-01', values: [expect.stringContaining('0.7')] }])
    const of = forged((it) => void (it.parts[0]!.models.main = { name: 'made-up-large-2', version: 'made-up-large-2-20260801' }))
    expect(await ask(of, { models: { main: 'made-up-large-2-20260801' } })).toEqual(['ok'])
    expect(await ask(of, { models: { main: 'made-up-large-2-20260901' } })).toEqual(['another_model'])
    expect(passedWithReserve(of, 'main', 'made-up-large-2-20260801', pkg, true)).toBe(true)
    expect(passedWithReserve(of, 'main', 'made-up-large-2-20260901', pkg, true)).toBe(false)
    // without a version nothing is the same but the name
    const without = forged((it) => void (it.parts[0]!.models.main = { name: 'made-up-large-2', version: null }))
    expect(await ask(without, { models: { main: 'made-up-large-2-20260801' } })).toEqual(['another_model'])
  })

  test('a version is one only when it says more than the name that was asked for', () => {
    for (const [name, version] of [['gpt-x', 'gpt-x'], ['openai/gpt-x', 'gpt-x'], ['models/gemini-x', 'Gemini-X'], ['claude-x@20260101', 'claude-x-20260101']]) expect([name, version, isOwnName(name!, version!)]).toEqual([name, version, true])
    for (const [name, version] of [['gpt-x', 'gpt-x-2026-01-01'], ['production', 'gpt-x'], ['x-latest', 'x-2']]) expect([name, version, isOwnName(name!, version!)]).toEqual([name, version, false])
    const of = forged((it) => void (it.parts[0]!.models = { main: { name: 'large', version: 'large-2' }, small: { name: 'small', version: null }, judge: { name: 'judge', version: 'judge' } }))
    // of a part with a reserve only the model that stepped in counts: the others are those of the first part
    const both = { ...of, parts: [of.parts[0]!, { ...of.parts[0]!, reserve_for: 'small', models: { main: { name: 'large', version: 'large-3' }, small: { name: 'tiny', version: 'tiny-1' } } }] }
    expect(testedVersions(both)).toEqual([{ role: 'main', name: 'large', version: 'large-2' }, { role: 'small', name: 'tiny', version: 'tiny-1' }])
  })

  test('another test set: a word in a case, one more, one less', async () => {
    const [first] = Object.values(pkg.tests)
    const other = (tests: AgentPackage['tests']) => ask(report, { package: { ...pkg, tests } })
    expect(await other({ ...pkg.tests, 'good-1': { ...first!, input: { ...first!.input, letter: 'Another letter' } } })).toEqual(['another_test_set'])
    expect(await other({ ...pkg.tests, more: { ...first!, id: 'more' } })).toEqual(['another_test_set'])
    expect(await other(Object.fromEntries(Object.entries(pkg.tests).slice(1)))).toEqual(['another_test_set'])
    expect(await other(Object.fromEntries(Object.entries(pkg.tests).reverse()))).toEqual(['ok'])
  })

  test('the locked cases: who knows them sees a change, and who does not still sees one in the open cases', async () => {
    const both = [...good(5), ...good(3, { locked: true })]
    const of = await reportOf({ cases: both })
    const locked = lockedOf(both)
    expect(await ask(of)).toEqual(['ok'])
    expect(await ask(of, { locked })).toEqual(['ok'])
    expect(await ask(of, { locked: locked.slice(1) })).toEqual(['another_test_set'])
    expect(await ask(of, { locked: [{ ...locked[0]!, title: 'Another title' }, ...locked.slice(1)] })).toEqual(['another_test_set'])
    expect(await ask(of, { package: packageOf(good(4)) })).toEqual(['another_test_set'])
    const { 'good-1': first, ...rest } = pkg.tests
    expect(await ask(of, { package: { ...pkg, tests: { ...rest, 'good-1': { ...first!, must: false } } } })).toEqual(['another_test_set'])
  })

  test('another description of a tool', async () => {
    const reads = { ...pkg.reads, 'get-invoice': { ...pkg.reads['get-invoice']!, description: 'Gives something else.' } }
    expect(await ask(report, { package: { ...pkg, reads } })).toEqual(['another_tool'])
    expect(await why(report, { package: { ...pkg, reads } })).toBe('The tests ran with another version of read:get-invoice. Run them again.')
  })

  test('all reasons come at once', async () => {
    expect(await ask(report, { digest: 'f'.repeat(64), models: { main: 'x' }, now: new Date('2027-12-25') })).toEqual(['another_package', 'another_model', 'too_old'])
  })
})

describe('the word in the file is not believed', () => {
  test('a failed report that says "passed"', async () => {
    const failed = await reportOf({ cases: [...good(4), { id: 'good-5', runs: '---' }] })
    expect(await ask(failed)).toEqual(['failed'])
    expect(await why(failed)).toStartWith('The tests do not allow a release. 1 of 5 cases that must pass did not do so in every run: good-5 (passed in 0 of 3 runs).')
    const lie = forged((it) => {
      it.result = 'passed'
      it.parts[0]!.decision = report.parts[0]!.decision
    }, failed)
    expect(await ask(lie)).toEqual(['result_differs', 'failed'])
    expect(await ask(forged((it) => void (it.result = 'passed'), failed))).toEqual(['result_differs', 'failed'])
  })

  test('another sentence is replaced by the one that follows from the numbers', async () => {
    const lie = forged((it) => void (it.parts[0]!.decision.rules[1]!.message = 'All is well.'))
    const answer = await checkReport({ report: writeReport(lie), package: pkg, digest: DIGEST, now: NOW })
    expect(answer.report!.parts[0]!.decision.rules[1]!.message).toBe('Every case that has to pass did so in every run (5 cases).')
  })

  test('an exception that was written into the file without a decision, and one that nothing allows', async () => {
    const failed = await reportOf({ cases: [...good(4), { id: 'good-5', runs: '++!' }] })
    const exception = { rule: 'must_pass' as const, cases: ['good-5'], person: 'person:x@acme.test', reason: 'x', until: '2099-01-01' }
    expect(await ask(forged((it) => void it.exceptions.push(exception), failed))).toEqual(['result_differs', 'failed'])
    expect(await ask(forged((it) => void it.exceptions.push(exception, { ...exception, rule: 'nothing_forbidden' }), failed))).toEqual(['result_differs', 'failed'])
  })

  test('a file that is no report', async () => {
    const text = (value: unknown) => new TextEncoder().encode(typeof value === 'string' ? value : JSON.stringify(value))
    const problem = (bytes: Uint8Array) => {
      const read = readReport(bytes)
      return read.ok ? null : read.message
    }
    expect(await ask(text('passed'))).toEqual(['not_a_report'])
    expect(problem(new Uint8Array([0xff, 0xfe]))).toBe('This file is no JSON.')
    expect(problem(text({ ...report, format: 'nexgile.test-report/v2' }))).toBe('This report has the format nexgile.test-report/v2. This program reads nexgile.test-report/v1.')
    for (const value of [null, [], {}, 'x', { ...report, more: 1 }, { ...report, parts: [] }, { ...report, parts: [report.parts[0], report.parts[0]] }]) expect(await ask(text(value))).toEqual(['not_a_report'])
    // cases that the head does not count, a case twice, and an active version that ran other cases
    for (const change of [
      (it: TestReportFile) => void it.parts[0]!.cases.pop(),
      (it: TestReportFile) => void (it.parts[0]!.cases[1] = it.parts[0]!.cases[0]!),
      (it: TestReportFile) => void it.parts[0]!.before!.cases.pop(),
      (it: TestReportFile) => void (it.test_set.must = 4),
    ]) expect(await ask(text(forged(change)))).toEqual(['not_a_report'])
  })
})

describe('what time does', () => {
  test('after 90 days the tests have to run again, because the vendor can change the model behind its name', async () => {
    expect(await ask(report, { now: new Date('2027-03-25T09:49:00Z') })).toEqual(['ok'])
    expect(await ask(report, { now: new Date('2027-03-25T09:51:00Z') })).toEqual(['too_old'])
    expect(await why(report, { now: new Date('2027-04-01') })).toBe('The tests ran on 2026-12-25, and they count for 90 days. A vendor can change a model behind the same name, so run them again.')
    const always = await reportOf({ cases, rules: { ...START_RULES, max_age_days: null } })
    expect(await ask(always, { now: new Date('2036-12-25') })).toEqual(['ok'])
    const short = await reportOf({ cases, rules: { ...START_RULES, max_age_days: 1 } })
    expect(await ask(short, { now: new Date('2026-12-26T12:00:00Z') })).toEqual(['too_old'])
  })

  test('an exception counts until the end of its last day', async () => {
    const costly = { cases: good(5, { cost: '0.05', costBefore: '0.01' }) }
    const allowed = withException(await reportOf(costly), { rule: 'cost', person: 'person:olga@acme.test', reason: 'It reads scans too.', until: '2027-01-31' })
    expect(await ask(allowed)).toEqual(['ok'])
    expect(await ask(allowed, { now: new Date('2027-01-31T23:59:59Z') })).toEqual(['ok'])
    expect(await ask(allowed, { now: new Date('2027-02-01T00:00:00Z') })).toEqual(['exception_ended'])
    expect(endedOf(allowed, new Date('2027-02-01'))).toEqual([{ code: 'exception_ended', message: 'The exception that person:olga@acme.test made from the rule "cost" ended on 2027-01-31. Its reason was: It reads scans too.' }])
  })

  test('for a step back to a release that was active here it is a warning', async () => {
    const late = { now: new Date('2027-12-25'), isStepBack: true }
    expect(await ask(report, late)).toEqual(['ok', 'too_old'])
    expect(await ask(report, { ...late, digest: 'f'.repeat(64) })).toEqual(['another_package'])
  })
})

describe('a reserve model needs its own report', () => {
  test('it is used only when the same cases passed with it', async () => {
    const both = await reportOf({ cases, reserve: { name: 'made-up-small-1', runs: () => '+++' } })
    expect(both.parts.map(({ reserve_for, decision }) => [reserve_for, decision.result])).toEqual([[null, 'passed'], ['main', 'passed']])
    expect(passedWithReserve(both, 'main', 'made-up-small-1')).toBe(true)
    expect(passedWithReserve(both, 'main', 'made-up-small-2')).toBe(false)
    expect(passedWithReserve(both, 'judge', 'made-up-small-1')).toBe(false)
    // the main model is no proof for itself in the place of another one, and a report without a part for it proves nothing
    expect(passedWithReserve(both, 'main', 'made-up-large-2')).toBe(false)
    expect(passedWithReserve(report, 'main', 'made-up-small-1')).toBe(false)
  })

  test('a reserve model that fails does not hold up the release, and is not used', async () => {
    const both = await reportOf({ cases, reserve: { name: 'made-up-small-1', runs: ({ id }) => (id === 'good-2' ? '+-+' : '+++') } })
    expect(both.result).toBe('passed')
    expect(await ask(both)).toEqual(['ok'])
    expect(passedWithReserve(both, 'main', 'made-up-small-1')).toBe(false)
    expect(passedWithReserve(forged((it) => void (it.parts[1]!.decision = it.parts[0]!.decision), both), 'main', 'made-up-small-1')).toBe(false)
  })
})

describe('in the signed release', () => {
  const files = FILES
  const now = new Date('2026-12-25T12:00:00Z')

  test('a changed report is found by its digest, whatever was changed', async () => {
    const keys = await generateKeys()
    const key = await keySigner(keys.private_key)
    if (!key.ok) throw new Error(key.message)
    // the example package with its own two tests
    const own = Object.keys(PACKAGE.tests).map((id) => ({ test: id, result: 'passed' as const, failures: [], problem: null, costUsd: '0.01', ms: 10 }))
    const made = await makeReport({ package: PACKAGE, digest: DIGEST, parts: [{ models: { main: { name: 'm', version: null } }, firstRunAt: now, lastRunAt: now, results: [...own, ...own, ...own], before: null }], madeAt: now, madeBy: 'person:mia@acme.test', program: { name: 'agent-runtime', version: '0.0.0' } })
    const bytes = writeReport(made)
    const signed = await signRelease({ files, report: bytes, released_by: 'person:mia@acme.test', time: now, signers: [key.signer] })
    if (!signed.ok) throw new Error(signed.problems[0]!.message)
    const trusted = [{ name: 'Finance', public_key: keys.public_key, state: 'active' as const }]
    const release = await verifyRelease(signed.archive, { keys: trusted, test_report: 'required' })
    if (!release.ok) throw new Error(release.message)
    expect(await checkReport({ report: release.report!, package: release.package.model as AgentPackage, digest: release.statement.digest, models: { main: 'm' }, now })).toMatchObject({ ok: true, warnings: [] })

    // the same archive with another report beside the old signature
    const unpacked = unpackPackage(signed.archive)
    if (!unpacked.ok) throw new Error(unpacked.problems[0]!.message)
    for (const other of [writeReport({ ...made, made_by: 'person:eve@acme.test' }), new TextEncoder().encode(new TextDecoder().decode(bytes).replace('0.01', '0.02'))]) {
      const packed = packPackage(files, { statement: unpacked.release!.statement, report: other })
      if (!packed.ok) throw new Error(packed.problems[0]!.message)
      expect(await verifyRelease(packed.archive, { keys: trusted })).toMatchObject({ ok: false, reason: 'digest_differs', file: REPORT_PATH })
    }
  })

  test('the steps one by one, for a key that stays with the customer, take the report too', async () => {
    const keys = await generateKeys()
    const key = await keySigner(keys.private_key)
    if (!key.ok) throw new Error(key.message)
    const bytes = writeReport(report)
    const prepared = await prepareRelease({ files, report: bytes, released_by: 'person:mia@acme.test', time: now })
    if (!prepared.ok) throw new Error(prepared.problems[0]!.message)
    const envelope = await withSignature(prepared.envelope, { public_key: key.signer.public_key, signature: await key.signer.sign(prepared.to_sign) })
    if (!envelope.ok) throw new Error(envelope.message)
    const packed = packPackage(files, { statement: envelope.envelope, report: bytes })
    if (!packed.ok) throw new Error(packed.problems[0]!.message)
    expect(await verifyRelease(packed.archive, { keys: [{ name: 'Finance', public_key: keys.public_key, state: 'active' }], test_report: 'required' })).toMatchObject({ ok: true })
  })
})
