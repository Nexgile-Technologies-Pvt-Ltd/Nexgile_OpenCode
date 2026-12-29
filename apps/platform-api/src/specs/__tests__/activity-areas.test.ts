/** Every verb of a project's history belongs to a place of its menu (#1865), so that "Everything about Tests" leaves nothing out. */
import { describe, expect, test } from 'bun:test'
import { SPEC_ACTIVITY_AREAS } from '@nexgile/platform-client'
import { AREA_OF_GROUP, AREA_OF_VERB, areaOfVerb, VERBS_OF_A_PROJECT } from '../activity-areas.ts'

const groups = new Set(VERBS_OF_A_PROJECT.map((verb) => verb.split('.')[1]!))

describe('the areas of the history', () => {
  test('a new group of verbs says in activity-areas.ts to which place of the menu it belongs', () => {
    expect([...groups].filter((group) => !Object.hasOwn(AREA_OF_GROUP, group))).toEqual([])
  })

  test('nothing stands in the list that is no verb any more', () => {
    expect(Object.keys(AREA_OF_GROUP).filter((group) => !groups.has(group))).toEqual([])
    expect(Object.keys(AREA_OF_VERB).filter((verb) => !VERBS_OF_A_PROJECT.includes(verb))).toEqual([])
  })

  test('each area has something, and what is about a text follows its document', () => {
    const of = (area: string) => VERBS_OF_A_PROJECT.filter((verb) => areaOfVerb(verb) === area)
    for (const area of SPEC_ACTIVITY_AREAS) expect([area, of(area).length > 0]).toEqual([area, true])
    expect(of('document')).toContain('specs.comment.thread_created')
    expect([...SPEC_ACTIVITY_AREAS, 'document'].reduce((sum, area) => sum + of(area).length, 0)).toBe(VERBS_OF_A_PROJECT.length)
  })
})
