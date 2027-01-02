/** The name under a line of a project's history is a link only where its page opens for the reader. */
import { describe, expect, test } from 'bun:test'
import { GUEST_PAGES, OpenPagesContext, PART_PAGES } from '../areas/places'
import type { ActivityPlace } from '../components/activity-place'
import { ActivityPlaceLine } from '../components/ActivityPlaceLine'
import { render } from './fixtures'

const line = (place: ActivityPlace | null, pages: typeof GUEST_PAGES | null = null) => render(<OpenPagesContext.Provider value={pages}><ActivityPlaceLine place={place} /></OpenPagesContext.Provider>)
const BASE = '/o/acme/specs/SHOP'

describe('what a line is about, under its sentence', () => {
  test('a link to its page; what was deleted is its name alone; nothing without a thing', () => {
    expect(line({ label: 'Spring 2027', href: `${BASE}/releases#release-1` })).toContain(`href="${BASE}/releases#release-1"`)
    expect(line({ label: 'Spring 2027', href: null })).not.toContain('<a')
    expect(line({ label: 'Spring 2027', href: null })).toContain('Spring 2027')
    expect(line(null)).toBe('')
  })

  test('five lines about one page: each link says which sentence it stands under', () => {
    expect(render(<ActivityPlaceLine place={{ label: 'Basket', href: `${BASE}/s/basket` }} saidBy="said-1" />)).toContain('aria-describedby="said-1"')
  })

  test('a name that is cut has the whole one as its title', () => {
    expect(line({ label: 'Spri…', whole: 'Spring 2027', href: null })).toContain('title="Spring 2027"')
  })

  test('a guest, and somebody with a part of the project, get no link to a page that is not theirs', () => {
    const [item, run, versions] = [`${BASE}/items/SHOP-1`, `${BASE}/tests/runs/00000000-0000-4000-8000-0000000000a1`, `${BASE}/history?documentId=00000000-0000-4000-8000-0000000000a1`]
    const links = (pages: typeof GUEST_PAGES) => [item, run, versions].map((href) => line({ label: 'x', href }, pages).includes('<a'))
    expect(links(GUEST_PAGES)).toEqual([true, true, false])
    expect(links(PART_PAGES)).toEqual([true, false, false])
  })
})
