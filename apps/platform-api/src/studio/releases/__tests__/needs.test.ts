import { describe, expect, test } from 'bun:test'
import { STUDIO_RELEASE_NEEDS, StudioReleaseNeed } from '@nexgile/platform-client'
import { compareNumbers, missingFor, needsFor, type ReleaseFacts } from '../needs.ts'

const digest = 'a'.repeat(64)
const finding = (file: string) => ({ code: 'WRITE_NOT_APPROVED', severity: 'error' as const, file, path: ['state'], message: 'This action is a draft.', fix: 'Let its owner approve it.' })
const READY: ReleaseFacts = {
  digest, package: { name: 'refund', version: '1.4.0' }, errors: 0, findings: [], warnings: 0, warned: [], notApproved: [], map: { approved: ['ontology/rules/one.yaml'], notApproved: [] }, known: { wrong: [], unchecked: 0, total: 1, at: '2026-12-28T07:00:00.000Z' }, reasons: [], numbers: [], again: null, canSignAgain: null, owners: { nobody: [], total: 2 }, connections: { refused: [], total: 1 }, severity: { looser: [], lowered: [], total: 2 }, approverOf: null, isOfSome: false, branch: null, isPersonal: false, others: 1, isApproved: false, hasKey: true,
}
const needs = (change: Partial<ReleaseFacts> = {}, forTests = false) => needsFor({ ...READY, ...change }, forTests)
const missing = (change: Partial<ReleaseFacts>, forTests = false) => needs(change, forTests).filter(({ ok }) => !ok).map((need) => (StudioReleaseNeed.parse(need), expect(need.message).toMatch(/\.$/), need.code))
type Number = Partial<ReleaseFacts['numbers'][number]> & { version: string }
const HERE = { id: 'first', isTakenBack: false, reportId: 'before', publishedAt: new Date(0), digest: 'b'.repeat(64), forTests: false, isOurs: true, isHere: true, project: 'Refund a customer', isShut: false }
const numberNeed = (version: string, numbers: Number[] = [], forTests = false) => {
  const need = needs({ package: { name: 'refund', version }, numbers: numbers.map((one) => ({ ...HERE, ...one })) }, forTests).find(({ code }) => code === 'number')
  if (need?.code !== 'number') throw new Error('no need')
  return StudioReleaseNeed.parse(need) as typeof need
}
const number = (...asked: Parameters<typeof numberNeed>) => {
  const { problem, lowerThan } = numberNeed(...asked)
  return [problem, lowerThan]
}

describe('the same files once more', () => {
  const taken = { ...HERE, version: '1.4.0', digest }
  test('newer tests lead to the release that can be signed again, and without them the number is taken as ever', () => {
    const need = (change: Partial<ReleaseFacts>) => needs({ numbers: [taken], ...change }).find(({ code }) => code === 'number')
    expect(need({})).toMatchObject({ ok: false, problem: 'taken', same: true, message: 'refund 1.4.0 is released already.' })
    expect(need({})).not.toHaveProperty('again')
    const again = need({ canSignAgain: 'first' })
    expect(StudioReleaseNeed.safeParse({ ...again, again: '01a2273d-97a2-7000-9e62-918f72541c97' }).success).toBe(true)
    expect(again).toMatchObject({ ok: false, problem: 'taken', again: 'first', message: expect.stringContaining('signed again') })
    expect(again).not.toHaveProperty('same')
    expect(need({ numbers: [{ ...taken, digest: 'b'.repeat(64) }] })).not.toHaveProperty('same')
  })

  test('the request for it keeps the number, whatever was released after it, and needs everything else', () => {
    const later = { ...HERE, id: 'later', version: '2.0.0' }
    expect(missing({ again: 'first', numbers: [later, taken] })).toEqual([])
    expect(needs({ again: 'first', numbers: [later, taken] }).find(({ code }) => code === 'number')).toMatchObject({ ok: true, lowerThan: null })
    expect(missing({ again: 'first', numbers: [taken], errors: 1, reasons: null, others: 0, hasKey: false })).toEqual(['check', 'tests', 'second_person', 'key'])
  })
})

describe('the branch that it comes from (BLD-8)', () => {
  test('a branch that may not be released stops a release for the real work, first of all needs, and never one for tests', () => {
    const next = { name: 'next', mayRelease: false }
    expect(needs({ branch: next })[0]).toEqual({ code: 'branch', ok: false, branch: 'next', message: expect.stringContaining('No release for the real work comes from the branch "next"') })
    expect([missing({ branch: next }), missing({ branch: next }, true)]).toEqual([['branch'], []])
    expect(missingFor(needs({ branch: next }), 'ask').map(({ code }) => code)).toEqual(['branch'])
  })
  test('one that may be released says its name, and a project without branches says nothing', () => {
    expect(needs({ branch: { name: 'next', mayRelease: true } })[0]).toEqual({ code: 'branch', ok: true, branch: 'next', message: '' })
    expect(needs().map(({ code }) => code)).not.toContain('branch')
  })
})

describe('how bad a finding is (EVA-2)', () => {
  const needOf = (code: string, facts: Partial<ReleaseFacts>, forTests = false) => needs(facts, forTests).find((need) => need.code === code)
  test('no judge of a release is looser than the organisation, and a release for tests is where somebody finds that out', () => {
    expect(needOf('severity', { severity: null })).toBeUndefined()
    const looser = Array.from({ length: 7 }, (_, index) => `Judge ${index + 1}`)
    expect(needOf('severity', { severity: { looser, lowered: [], total: 9 } })).toMatchObject({ ok: false, looser, total: 9, message: expect.stringMatching(/^7 judges say .+: Judge 1, .+, Judge 5 and others\. /) })
    expect(needOf('severity', { severity: { looser, lowered: [], total: 9 } }, true)).toBeUndefined()
  })
  test('a finding that is less bad than in the last release needs somebody who may write the rules', () => {
    const severity = { looser: [], lowered: ['Leaks nothing'], total: 1 }
    expect(needOf('second_person', { severity })).toEqual({ code: 'second_person', ok: true, message: '', people: expect.any(Number), lowered: ['Leaks nothing'] })
    expect(needOf('second_person', { severity, others: 0 })).toMatchObject({ ok: false, people: 0, message: expect.stringContaining('a finding of Leaks nothing is less bad than in the last release') })
    // somebody did it already
    expect(needOf('second_person', { severity, isApproved: true })).toEqual({ code: 'second_person', ok: true, message: '', people: 0 })
  })
})

describe('what a release needs', () => {
  test('nothing is missing, and nothing is said', () => {
    expect(needs({ branch: { name: 'next', mayRelease: true } }).map(({ code, ok, message }) => [code, ok, message])).toEqual(STUDIO_RELEASE_NEEDS.map((code) => [code, true, '']))
    expect(needs({}, true).map(({ code }) => code)).toEqual(['check', 'number', 'connections', 'key'])
  })

  test('each condition alone, with a sentence', () => {
    expect(missing({ severity: { looser: ['Leaks nothing'], lowered: [], total: 2 } })).toEqual(['severity'])
    expect(missing({ errors: 2 })).toEqual(['check'])
    expect(missing({ map: { approved: [], notApproved: ['ontology/rules/one.yaml'] } })).toEqual(['map'])
    expect(missing({ reasons: null })).toEqual(['tests'])
    expect(missing({ reasons: [{ code: 'failed', message: 'The tests do not allow a release.' }] })).toEqual(['tests'])
    expect(missing({ package: null })).toEqual(['number'])
    expect(missing({ owners: { nobody: ['booker'], total: 2 } })).toEqual(['owners'])
    expect(missing({ others: 0 })).toEqual(['second_person'])
    // it stays approved when whoever did it has gone
    expect(missing({ others: 0, isApproved: true })).toEqual([])
    expect(missing({ isPersonal: true })).toEqual(['second_person'])
    expect(missing({ hasKey: false })).toEqual(['key'])
  })

  test('a number that no longer gives its known answer stops a release, and one that nobody compared does not', () => {
    const known = (of: ReleaseFacts['known'], forTests = false) => needs({ known: of }, forTests).find(({ code }) => code === 'known_answers')
    const wrong = (many: number) => Array.from({ length: many }, (_, n) => ({ id: `n-${n}`, title: `Number ${n}`, note: 'It is 5 now.' }))
    expect([known(null), known({ wrong: [], unchecked: 0, total: 0, at: null }), known({ wrong: wrong(1), unchecked: 0, total: 1, at: null }, true)]).toEqual([undefined, undefined, undefined])
    expect(known({ wrong: [], unchecked: 2, total: 2, at: null })).toMatchObject({ ok: true, message: '', unchecked: 2, total: 2 })
    expect(missing({ known: { wrong: wrong(1), unchecked: 0, total: 3, at: '2026-12-28T07:00:00.000Z' } })).toEqual(['known_answers'])
    const need = known({ wrong: wrong(1_000), unchecked: 0, total: 1_000, at: null })!
    expect(StudioReleaseNeed.parse(need)).toMatchObject({ ok: false, left: 1_000, total: 1_000 })
    expect(need.message.length).toBeLessThan(1_000)
  })

  test('a ready connection that a rule does not allow stops each release, also one for tests', () => {
    const connections = (of: ReleaseFacts['connections'], forTests = false) => needs({ connections: of }, forTests).find(({ code }) => code === 'connections')
    expect([connections(null), connections(null, true)]).toEqual([undefined, undefined])
    expect(connections({ refused: [], total: 2 })).toEqual({ code: 'connections', ok: true, message: '', refused: [], total: 2 })
    for (const forTests of [false, true]) expect(connections({ refused: ['Todoist'], total: 2 }, forTests)).toMatchObject({ ok: false, refused: ['Todoist'], total: 2, message: expect.stringContaining('do not allow the ready connection Todoist. Take it out') })
    expect(missing({ connections: { refused: ['Todoist'], total: 2 } })).toEqual(['connections'])
    const many = connections({ refused: Array.from({ length: 500 }, (_, n) => `System ${n}`), total: 500 })!
    expect(many.message).toContain('System 4 and others. Take them out')
    expect(StudioReleaseNeed.parse(many)).toEqual(many)
  })

  test('a rule that wants somebody of a unit is named in what is missing, and not once it is approved', () => {
    const person = (facts: Partial<ReleaseFacts>) => needs(facts).find(({ code }) => code === 'second_person')!
    expect(person({})).not.toHaveProperty('of')
    expect(person({ approverOf: { name: 'Europe' }, others: 2 })).toEqual({ code: 'second_person', ok: true, message: '', people: 2, of: 'Europe' })
    expect(person({ approverOf: { name: 'Europe' }, others: 0 })).toMatchObject({ ok: false, of: 'Europe', message: expect.stringContaining('somebody of "Europe"') })
    const shut = person({ approverOf: { name: null }, others: 0, isOfSome: true })
    expect(shut).toMatchObject({ ok: false, of: null, message: expect.stringContaining('the unit of this project') })
    expect(person({ approverOf: { name: 'Europe' }, others: 0, isApproved: true })).toEqual({ code: 'second_person', ok: true, message: '', people: 0 })
    expect(person({ approverOf: { name: 'Europe' }, isPersonal: true }).message).toContain('personal space')
  })

  test('somebody has to answer for each agent only where the organisation wants it', () => {
    const owners = (of: ReleaseFacts['owners'], forTests = false) => needs({ owners: of }, forTests).find(({ code }) => code === 'owners')
    expect(owners(null)).toBeUndefined()
    expect(owners({ nobody: ['booker'], total: 1 }, true)).toBeUndefined()
    expect(owners({ nobody: [], total: 0 })).toMatchObject({ ok: true, message: '', waiting: [], left: 0, total: 0 })
    // the first ones are named, and all of them counted
    const many = Array.from({ length: 1_000 }, (_, n) => `agent-${n}`)
    const need = owners({ nobody: many, total: 1_000 })
    expect(StudioReleaseNeed.parse(need)).toMatchObject({ ok: false, left: 1_000, total: 1_000 })
    expect(need!.message.length).toBeLessThan(1_000)
  })

  test('for tests nobody has to approve, and no report is asked for', () => {
    expect(missing({ map: { approved: [], notApproved: ['a'] }, reasons: null, others: 0, isPersonal: true }, true)).toEqual([])
    expect(missing({ errors: 1, package: null, hasKey: false }, true)).toEqual(['check', 'number', 'key'])
  })

  test('the key is needed for the signature, and not for a request', () => {
    expect(missingFor(needs({ hasKey: false }), 'ask')).toEqual([])
    expect(missingFor(needs({ hasKey: false }), 'sign').map(({ code }) => code)).toEqual(['key'])
  })

  test('an entry that waits for its approval stands once, under the map', () => {
    const file = 'ontology/actions/book.yaml'
    expect(missing({ notApproved: [{ file, finding: finding(file) }], map: { approved: [], notApproved: [file] } })).toEqual(['map'])
    // approved in Studio, but its file does not say so: a Runtime would refuse it
    expect(missing({ notApproved: [{ file, finding: finding(file) }] })).toEqual(['check'])
    expect(missing({ notApproved: [{ file, finding: finding(file) }], map: { approved: [], notApproved: [file] } }, true)).toEqual(['check'])
  })

  test('numbers: 1.10.0 comes after 1.9.0', () => {
    expect(['1.10.0', '1.9.0', '0.9.9', '1.9.10', '2.0.0'].toSorted(compareNumbers)).toEqual(['0.9.9', '1.9.0', '1.9.10', '1.10.0', '2.0.0'])
    const other = { digest: 'b'.repeat(64), forTests: false }
    expect(number('1.10.0', [{ version: '1.9.0', ...other }])).toEqual(['none', null])
    // a repair of an older version is no mistake, and the page says that there is a newer one
    expect(number('1.8.1', [{ version: '1.9.0', ...other }, { version: '1.10.0', ...other }, { version: '1.2.0', ...other }])).toEqual(['none', '1.10.0'])
  })

  test('a number stands for one set of files for ever', () => {
    expect(number('1.4.0', [{ version: '1.4.0', digest: 'b'.repeat(64), forTests: false }])).toEqual(['taken', null])
    expect(number('1.4.0', [{ version: '1.4.0', digest: 'b'.repeat(64), forTests: true }])).toEqual(['taken', null])
    expect(number('1.4.0', [{ version: '1.4.0', digest, forTests: false }])).toEqual(['taken', null])
    // the same files, first for tests and then for the real work, and not the other way round
    expect(number('1.4.0', [{ version: '1.4.0', digest, forTests: true }])).toEqual(['none', null])
    expect(number('1.4.0', [{ version: '1.4.0', digest, forTests: true }], true)).toEqual(['taken', null])
    expect(number('1.4.0', [{ version: '1.4.0', digest, forTests: false }], true)).toEqual(['taken', null])
  })

  test('what Runtimes have now under the name came from another project: the need says so, and stops nothing', () => {
    const elsewhere = (...asked: Parameters<typeof numberNeed>) => numberNeed(...asked).elsewhere
    const theirs = { isOurs: false, project: 'Refunds' }
    expect(numberNeed('2.0.0', [{ version: '1.0.0', ...theirs }])).toMatchObject({ ok: true, message: '', problem: 'none', elsewhere: { version: '1.0.0', project: 'Refunds' } })
    expect(elsewhere('2.0.0', [{ version: '1.0.0', isOurs: false, project: null }])).toEqual({ version: '1.0.0', project: null })
    expect([elsewhere('1.0.0'), elsewhere('2.0.0', [{ version: '1.0.0' }]), elsewhere('2.0.0', [{ version: '1.9.0' }, { version: '1.0.0' }])]).toEqual([null, null, null])
    // the first one is what they have now: a release of here has taken its place already, or theirs has taken the place of ours
    expect(elsewhere('2.1.0', [{ version: '2.0.0' }, { version: '1.0.0', ...theirs }])).toBeNull()
    expect(elsewhere('2.1.0', [{ version: '1.0.0', ...theirs }, { version: '2.0.0' }])).toEqual({ version: '1.0.0', project: 'Refunds' })
    // also when the number is not right yet
    expect(numberNeed('1.0.0', [{ version: '1.0.0', ...theirs }])).toMatchObject({ problem: 'taken', elsewhere: { version: '1.0.0' } })
    expect(numberNeed('2.0.0-draft', [{ version: '1.0.0', ...theirs }])).toMatchObject({ problem: 'draft', elsewhere: { version: '1.0.0' } })
    // a release that was only for tests takes no place in the real work, and its place in an area for tests is taken
    expect(elsewhere('2.0.0', [{ version: '1.0.0', forTests: true, ...theirs }])).toBeNull()
    expect(elsewhere('2.0.0', [{ version: '1.1.0', forTests: true }, { version: '1.0.0', ...theirs }])).toEqual({ version: '1.0.0', project: 'Refunds' })
    expect(elsewhere('2.0.0', [{ version: '1.0.0', forTests: true, ...theirs }], true)).toEqual({ version: '1.0.0', project: 'Refunds' })
    expect(elsewhere('2.0.0', [{ version: '1.1.0', forTests: true }, { version: '1.0.0', ...theirs }], true)).toBeNull()
  })

  test('a draft has a word behind its number, and is only for tests', () => {
    expect(number('1.4.0-draft.2')).toEqual(['draft', null])
    expect(needs({ package: { name: 'refund', version: '1.4.0-draft.2' } }).find(({ code }) => code === 'number')!.message).toContain('"1.4.0"')
    expect(number('1.4.0-draft.2', [], true)).toEqual(['none', null])
  })
})
