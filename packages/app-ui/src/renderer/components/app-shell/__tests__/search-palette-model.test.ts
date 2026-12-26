import { describe, expect, it } from 'bun:test'
import { pagesWithoutCreation } from '../search-palette-model'

const page = (slug: string) => ({ config: { slug, name: slug } })

describe('the pages of the search palette', () => {
  it('a page that is listed as a creation gets no second row', () => {
    const pages = [page('package-updates-b8c12d'), page('old-report')]
    expect(pagesWithoutCreation(pages, [{ id: 'package-updates-b8c12d' }, { id: 'launch-plan-1' }])).toEqual([pages[1]!])
  })

  it('without creations every page is listed', () => {
    const pages = [page('a'), page('b')]
    expect(pagesWithoutCreation(pages, [])).toEqual(pages)
  })
})
