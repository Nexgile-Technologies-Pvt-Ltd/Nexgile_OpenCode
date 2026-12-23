/** SPC-14: every comment, work item, test case and open point verb is either indexed or knowingly ignored, so a new one cannot slip past search. */
import { describe, expect, test } from 'bun:test'
import { AUDIT_ACTIONS } from '../../../audit/catalogue.ts'
import { SEARCH_ACTIVITY_VERBS, SEARCH_IGNORED_VERBS } from '../index.ts'

describe('the verbs search reacts to', () => {
  test('each specs.comment.*, specs.work_item.*, specs.test_case(s).* and specs.open_point.* verb of the catalogue is in SEARCH_ACTIVITY_VERBS or SEARCH_IGNORED_VERBS', () => {
    const verbs = Object.keys(AUDIT_ACTIONS).filter((a) => a.startsWith('specs.comment.') || a.startsWith('specs.work_item.') || a.startsWith('specs.test_case.') || a.startsWith('specs.test_cases.') || a.startsWith('specs.open_point.'))
    expect(verbs.length).toBeGreaterThanOrEqual(23)
    const known = new Set<string>([...SEARCH_ACTIVITY_VERBS, ...SEARCH_IGNORED_VERBS])
    expect(verbs.filter((v) => !known.has(v))).toEqual([])
  })

  test('both lists name verbs that exist, and none is in both', () => {
    const all = new Set(Object.keys(AUDIT_ACTIONS))
    expect([...SEARCH_ACTIVITY_VERBS, ...SEARCH_IGNORED_VERBS].filter((v) => !all.has(v))).toEqual([])
    expect(SEARCH_ACTIVITY_VERBS.filter((v) => (SEARCH_IGNORED_VERBS as readonly string[]).includes(v))).toEqual([])
  })
})
