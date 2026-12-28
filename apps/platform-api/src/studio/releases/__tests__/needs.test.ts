import { describe, expect, test } from 'bun:test'
import { STUDIO_RELEASE_NEEDS, StudioReleaseNeed } from '@nexgile/platform-client'
import { compareNumbers, missingFor, needsFor, type ReleaseFacts } from '../needs.ts'

const digest = 'a'.repeat(64)
const finding = (file: string) => ({ code: 'WRITE_NOT_APPROVED', severity: 'error' as const, file, path: ['state'], message: 'This action is a draft.', fix: 'Let its owner approve it.' })
const READY: ReleaseFacts = {
  digest, package: { name: 'refund', version: '1.4.0' }, errors: 0, findings: [], warnings: 0, warned: [], notApproved: [], map: { approved: ['ontology/rules/one.yaml'], notApproved: [] }, known: { wrong: [], unchecked: 0, total: 1, at: '2026-12-28T07:00:00.000Z' }, reasons: [], numbers: [], owners: { nobody: [], total: 2 }, isOfSome: false, isPersonal: false, others: 1, isApproved: false, hasKey: true,
}
const needs = (change: Partial<ReleaseFacts> = {}, forTests = false) => needsFor({ ...READY, ...change }, forTests)
const missing = (change: Partial<ReleaseFacts>, forTests = false) => needs(change, forTests).filter(({ ok }) => !ok).map((need) => (StudioReleaseNeed.parse(need), expect(need.message).toMatch(/\.$/), need.code))
type Number = Partial<ReleaseFacts['numbers'][number]> & { version: string }
const HERE = { digest: 'b'.repeat(64), forTests: false, isOurs: true, project: 'Refund a customer', isShut: false }
const numberNeed = (version: string, numbers: Number[] = [], forTests = false) => {
  const need = needs({ package: { name: 'refund', version }, numbers: numbers.map((one) => ({ ...HERE, ...one })) }, forTests).find(({ code }) => code === 'number')
  if (need?.code !== 'number') throw new Error('no need')
  return StudioReleaseNeed.parse(need) as typeof need
}
const number = (...asked: Parameters<typeof numberNeed>) => {
  const { problem, lowerThan } = numberNeed(...asked)
  return [problem, lowerThan]
}

describe('what a release needs', () => {
  test('nothing is missing, and nothing is said', () => {
    expect(needs().map(({ code, ok, message }) => [code, ok, message])).toEqual(STUDIO_RELEASE_NEEDS.map((code) => [code, true, '']))
    expect(needs({}, true).map(({ code }) => code)).toEqual(['check', 'number', 'key'])
  })

  test('each condition alone, with a sentence', () => {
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
