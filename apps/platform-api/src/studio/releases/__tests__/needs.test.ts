import { describe, expect, test } from 'bun:test'
import { STUDIO_RELEASE_NEEDS, StudioReleaseNeed } from '@nexgile/platform-client'
import { compareNumbers, missingFor, needsFor, type ReleaseFacts } from '../needs.ts'

const digest = 'a'.repeat(64)
const finding = (file: string) => ({ code: 'WRITE_NOT_APPROVED', severity: 'error' as const, file, path: ['state'], message: 'This action is a draft.', fix: 'Let its owner approve it.' })
const READY: ReleaseFacts = {
  digest, package: { name: 'refund', version: '1.4.0' }, errors: 0, findings: [], notApproved: [], map: { approved: ['ontology/rules/one.yaml'], notApproved: [] }, reasons: [], numbers: [], isPersonal: false, others: 1, hasKey: true,
}
const needs = (change: Partial<ReleaseFacts> = {}, forTests = false) => needsFor({ ...READY, ...change }, forTests)
const missing = (change: Partial<ReleaseFacts>, forTests = false) => needs(change, forTests).filter(({ ok }) => !ok).map((need) => (StudioReleaseNeed.parse(need), expect(need.message).toMatch(/\.$/), need.code))
const number = (version: string, numbers: ReleaseFacts['numbers'] = [], forTests = false) => {
  const need = needs({ package: { name: 'refund', version }, numbers }, forTests).find(({ code }) => code === 'number')
  if (need?.code !== 'number') throw new Error('no need')
  return [need.problem, need.lowerThan]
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
    expect(missing({ others: 0 })).toEqual(['second_person'])
    expect(missing({ isPersonal: true, others: 0 })).toEqual(['second_person'])
    expect(missing({ hasKey: false })).toEqual(['key'])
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

  test('a draft has a word behind its number, and is only for tests', () => {
    expect(number('1.4.0-draft.2')).toEqual(['draft', null])
    expect(needs({ package: { name: 'refund', version: '1.4.0-draft.2' } }).find(({ code }) => code === 'number')!.message).toContain('"1.4.0"')
    expect(number('1.4.0-draft.2', [], true)).toEqual(['none', null])
  })
})
