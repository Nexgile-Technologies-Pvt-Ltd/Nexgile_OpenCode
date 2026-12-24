import { describe, expect, test } from 'bun:test'
import { FILE_SEARCH_LIMIT } from '@nexgile/shared/search'
import type { MentionSection } from '../mention-menu'
import { answersFor, filterSections } from '../mention-search'

const files = (count: number) => Array.from({ length: count }, (_, i) => ({ name: `o${i}`, path: `/r/o${i}`, relativePath: `o${i}`, type: 'file' as const }))
const labels = (sections: MentionSection[]) => sections.flatMap(section => section.items.map(item => item.label))

describe('narrowing the runner\'s answer while the person types', () => {
  test('a full answer is narrowed here; one that was cut off is asked again', () => {
    expect(answersFor({ query: 'o', files: files(3) }, 'Order')).toBe(true)
    expect(answersFor({ query: 'o', files: files(FILE_SEARCH_LIMIT) }, 'order')).toBe(false)
  })

  test('a query that was changed or shortened is asked again', () => {
    expect(answersFor({ query: 'order', files: files(3) }, 'orde')).toBe(false)
    expect(answersFor({ query: 'order', files: files(3) }, 'cart')).toBe(false)
    expect(answersFor(null, 'o')).toBe(false)
  })
})

test('a file found by a word inside its name stays in the menu, between what is named so and what only speaks of it', () => {
  const sections: MentionSection[] = [
    { id: 'skills', label: 'Skills', items: [
      { id: 'about', type: 'skill', label: 'about', description: 'Knows the OrderController' },
      { id: 'ordercontroller-review', type: 'skill', label: 'OrderController review' },
      { id: 'other', type: 'skill', label: 'other' },
    ] },
    { id: 'files', label: 'Files', items: [{ id: '/r/OmsPortalOrderController.java', type: 'file', label: 'OmsPortalOrderController.java', description: 'OmsPortalOrderController.java' }] },
  ]
  expect(labels(filterSections(sections, 'OrderController'))).toEqual(['OrderController review', 'OmsPortalOrderController.java', 'about'])
  expect(filterSections(sections, 'zzz').flatMap(section => section.items).map(item => item.type)).toEqual(['file'])
})
