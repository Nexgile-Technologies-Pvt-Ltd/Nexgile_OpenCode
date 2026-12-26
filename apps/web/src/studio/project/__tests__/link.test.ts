/** A link that was cut off says so (`../link.ts`). What the page of a view leaves out of an address has to be what this calls broken. */
import { describe, expect, test } from 'bun:test'
import { pairOf } from '../../changes/comparison'
import { placeOf as placeInMap } from '../../ontology/place'
import { placeOf as placeInReleases } from '../../release/place'
import { placeOf as placeInTests } from '../../tests/place'
import { placeOf as placeInTries } from '../../try/place'
import { leadsNowhere } from '../link'

const ID = '01a2a000-0000-7000-8000-000000000001'
const LEFT_OUT = {
  map: ['entry', (search: string) => placeInMap(search).entry === null],
  releases: ['release', (search: string) => placeInReleases(search).release === null],
  tests: ['set', (search: string) => placeInTests(search).set === null],
  try: ['open', (search: string) => placeInTries(search).open === null],
  versions: ['to', (search: string) => pairOf(new URLSearchParams(search), 9) === null],
} as const
const VALUES = [ID, ID.toUpperCase(), ID.slice(0, -3), `${ID})`, `${ID}.`, 'rule/refund-allowed', 'rule/', 'rule', '/', '3', '0', '03', '-1', '3.5', '9999999999', 'x', '%', ' ', 'null']

describe('a link that was cut off', () => {
  for (const [view, [name, isLeftOut]] of Object.entries(LEFT_OUT)) {
    test(`${view}: is said for each value that the page leaves out`, () => {
      const said = VALUES.filter((value) => leadsNowhere(view as keyof typeof LEFT_OUT, `?${new URLSearchParams({ [name]: value })}`))
      expect(said).toEqual(VALUES.filter((value) => isLeftOut(`?${new URLSearchParams({ [name]: value })}`)))
      expect(said).toContain('x')
    })
  }

  test('nothing is said of an address that names nothing, or something that the view does not know', () => {
    for (const search of ['', '?', '?entry=', '?chat=&set=', '?utm_source=mail']) {
      expect((['map', 'assistant', 'try', 'tests', 'versions', 'releases', 'picture', 'code', 'documents', 'tables', 'git'] as const).filter((view) => leadsNowhere(view, search))).toEqual([])
    }
    expect(leadsNowhere('map', '?release=x')).toBe(false)
    expect([leadsNowhere('assistant', `?chat=${ID}`), leadsNowhere('assistant', `?chat=${ID.slice(1)}`), leadsNowhere('try', '?again=x')]).toEqual([false, true, true])
  })
})
