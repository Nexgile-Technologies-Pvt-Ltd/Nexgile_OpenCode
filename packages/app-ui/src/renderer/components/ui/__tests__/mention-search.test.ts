import { describe, expect, test } from 'bun:test'
import { FILE_SEARCH_LIMIT } from '@nexgile/shared/search'
import type { MentionSection } from '../mention-menu'
import { answersFor, filterSections, mapItems, narrowed, specsItems } from '../mention-search'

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

describe('what "@" finds in Specs (CWK-1)', () => {
  const found = specsItems([
    { kind: 'item', title: 'Empty old baskets', project: 'SHOP', text: 'SHOP-2' },
    { kind: 'requirements', title: 'Old baskets', project: 'SHOP', text: 'SHOP/old-baskets/requirements' },
    { kind: 'design', title: 'Old baskets', project: 'SHOP', text: 'SHOP/old-baskets/design' },
    { kind: 'item', title: 'Count old baskets', project: 'SHOP', text: 'SHOP-9' },
    { kind: 'item', title: 'Sweep every night', project: 'SHOP', text: 'SHOP-7' },
  ])
  const file = { id: '/r/old.ts', type: 'file' as const, label: 'old.ts', description: 'src/old.ts' }

  test('the best four come before the files and the rest after them, as the server ranked them', () => {
    const sections: MentionSection[] = [
      { id: 'specs', label: 'Specs', items: found },
      { id: 'skills', label: 'Skills', items: [{ id: 'old-code', type: 'skill', label: 'old-code' }, { id: 'about', type: 'skill', label: 'about', description: 'Knows old code' }] },
      { id: 'files', label: 'Files', items: [file] },
    ]
    expect(filterSections(sections, 'old').flatMap(section => section.items).map(item => item.id))
      .toEqual(['old-code', 'SHOP-2', 'SHOP/old-baskets/requirements', 'SHOP/old-baskets/design', 'SHOP-9', '/r/old.ts', 'SHOP-7', 'about'])
    expect(filterSections(sections, '')).toBe(sections)
  })

  test('words after a space leave what has all of them, so that Enter does not put a leftover into the message', () => {
    expect(narrowed(found, 'old bask').map(item => item.id)).toEqual(['SHOP-2', 'SHOP/old-baskets/requirements', 'SHOP/old-baskets/design', 'SHOP-9'])
    expect(narrowed(found, 'SHOP-2 ')).toHaveLength(1)
    expect(narrowed(found, 'ana, can you look')).toEqual([])
    expect(narrowed(found, '')).toBe(found)
  })

  test('an item and a document are told apart', () => {
    expect(found.map(item => item.type)).toEqual(['work_item', 'spec_document', 'spec_document', 'work_item', 'work_item'])
  })
})

describe('what "@" finds in the company map (USE-1)', () => {
  const items = mapItems([
    { kind: 'number', id: 'turnover-south', title: 'Turnover', says: 'Turnover (turnover_south)', about: 'Of the company in the south.' },
    { kind: 'thing', id: 'customer', title: 'Customer', says: 'Customer', about: null },
  ])
  const others: MentionSection[] = [
    { id: 'skills', label: 'Skills', items: [{ id: 'turnover-report', type: 'skill', label: 'turnover report' }, { id: 'about', type: 'skill', label: 'about', description: 'Knows the turnover' }] },
    { id: 'files', label: 'Files', items: [{ id: '/r/turnover.sql', type: 'file', label: 'turnover.sql' }] },
  ]
  const map: MentionSection = { id: 'map', label: 'Company map', items }
  const ids = (sections: MentionSection[]) => filterSections(sections, 'turnover').flatMap(section => section.items).map(item => item.id)

  test('each is shown as it goes into the question, a number and a thing of one id are two', () => {
    expect(items.map(({ id, type, label, description }) => [id, type, label, description])).toEqual([['number/turnover-south', 'map_entry', 'Turnover (turnover_south)', 'Of the company in the south.'], ['thing/customer', 'map_entry', 'Customer', undefined]])
  })

  test('in the mode Data they come first, and elsewhere after the files; the platform found them, so none is left out here', () => {
    expect(ids([map, ...others])).toEqual(['number/turnover-south', 'thing/customer', 'turnover-report', '/r/turnover.sql', 'about'])
    expect(ids([...others, map])).toEqual(['turnover-report', '/r/turnover.sql', 'number/turnover-south', 'thing/customer', 'about'])
  })
})
