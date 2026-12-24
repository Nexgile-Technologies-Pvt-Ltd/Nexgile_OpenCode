/** Found in #1112: after a source was deleted, its place said "Error loading content. Source not found" in red. */
import { describe, expect, it } from 'bun:test'
import { parseRouteToNavigationState } from '../../../shared/route-parser'
import { routeAfterSkillDelete, routeAfterSourceDelete } from '../after-delete'

const at = (route: string) => parseRouteToNavigationState(route)!
const sources = [
  { config: { slug: 'orders', type: 'mcp' } },
  { config: { slug: 'stock', type: 'api' } },
  { config: { slug: 'docs', type: 'mcp' } },
]

describe('after the open source was deleted', () => {
  it('the one that takes its place in the list opens, also while the list still has the deleted one', () => {
    expect(routeAfterSourceDelete(at('sources/source/orders'), 'orders', sources)).toBe('sources/source/stock')
    expect(routeAfterSourceDelete(at('sources/source/docs'), 'docs', sources)).toBe('sources/source/stock')
    expect(routeAfterSourceDelete(at('sources/source/orders'), 'orders', sources.slice(1))).toBe('sources/source/stock')
  })

  it('the filter of the list stays', () => {
    expect(routeAfterSourceDelete(at('sources/mcp/source/orders'), 'orders', sources)).toBe('sources/mcp/source/docs')
    expect(routeAfterSourceDelete(at('sources/api/source/stock'), 'stock', sources)).toBe('sources/api')
  })

  it('after the last one the list is empty, and nothing is opened that is gone', () => {
    expect(routeAfterSourceDelete(at('sources/source/stock'), 'stock', [sources[1]!])).toBe('sources')
  })

  it('another page stays open', () => {
    expect(routeAfterSourceDelete(at('sources/source/docs'), 'orders', sources)).toBeNull()
    expect(routeAfterSourceDelete(at('skills/skill/orders'), 'orders', sources)).toBeNull()
  })

  it('a skill does the same', () => {
    const skills = [{ slug: 'pdf' }, { slug: 'review' }]
    expect(routeAfterSkillDelete(at('skills/skill/pdf'), 'pdf', skills)).toBe('skills/skill/review')
    expect(routeAfterSkillDelete(at('skills/skill/review'), 'review', [])).toBe('skills')
    expect(routeAfterSkillDelete(at('skills/skill/review'), 'pdf', skills)).toBeNull()
  })
})
