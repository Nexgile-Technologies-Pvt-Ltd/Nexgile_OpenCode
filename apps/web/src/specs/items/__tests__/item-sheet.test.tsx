/**
 * WRK-1: an item beside its list, before and without the server's answer: what the row knows, an address that names no item, the note
 * of an item that no longer fits the list, a change that was refused after the person went on, and where the links to items lead.
 * What needs a browser: `apps/web/e2e/specs/specs-item-sheet.e2e.ts`.
 */
import { describe, expect, test } from 'bun:test'
import type { WorkItemListItem } from '@nexgile/platform-client'
import { en, ORG_ID, PROJECT_ID, project, render, textOf } from '../../__tests__/fixtures'
import { withRow } from '../WorkItemContent'
import { Behind, ItemSheet, type ItemSheetProps } from '../ItemSheet'
import { ItemMemories } from '../item-memory'
import { ItemLink, ItemLinksContext } from '../ItemLink'
import type { ItemLookups } from '../use-item-lookups'
import { workItem } from './fixtures'

const org = { orgId: ORG_ID, slug: 'acme-dev', name: 'Acme Dev', role: 'owner' } as never
const client = { call: () => new Promise(() => {}) } as never
const lookups: ItemLookups = { people: [], assignees: [], specs: new Map(), statuses: null, phases: [], modelWords: null }
const row = (more: Partial<WorkItemListItem> = {}): WorkItemListItem => ({ id: 'id-2', key: 'NEX-2', number: 2, projectId: PROJECT_ID, version: 1, updatedAt: '2026-12-01T10:00:00.000Z', title: 'Merge the <b>baskets</b>', status: 'ready', ...more })
const item = (key: string) => ({ kind: 'item', id: key })
const sheet = (more: Partial<ItemSheetProps> = {}) => render(<ItemSheet itemKey="NEX-2" memories={new ItemMemories()} org={org} client={client} project={project()} lookups={lookups} row={row()} before={null} after={item('NEX-3')} {...more} />)

describe('the item beside the list', () => {
  test('shows the title and the status of its row at once, as text, and says that the rest is being read', () => {
    const html = sheet()
    expect(html).toContain('data-side-sheet="item:NEX-2"')
    expect(html).toMatch(/<h3[^>]*data-item-sheet-title=""[^>]*>Merge the &lt;b&gt;baskets&lt;\/b&gt;<\/h3>/)
    expect(html).toContain('data-sheet-status="ready"')
    expect(html).toContain('aria-busy="true"')
    expect(textOf(html)).toContain(en('specs.workItems.page.loading'))
    // The first of the list has no one before it
    expect(html).toMatch(/aria-disabled="true"[^>]*data-sheet-neighbour="before"/)
    expect(html).toMatch(/aria-disabled="false"[^>]*data-sheet-neighbour="after"/)
    expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-2"')
  })

  test('without a row it is being read; of another project too', () => {
    for (const html of [sheet({ row: null }), sheet({ row: null, itemKey: 'OTHER-7' }), sheet({ project: null, lookups: null })]) {
      expect(html).toContain('data-sheet-is="ready"')
      expect(textOf(html)).toContain(en('specs.workItems.page.loading'))
    }
    expect(sheet({ row: null, itemKey: 'OTHER-7' })).toContain('href="/o/acme-dev/specs/OTHER/items/OTHER-7"')
  })

  test('an address that names no item says that there is nothing to show; no open item draws nothing', () => {
    for (const itemKey of ['nonsense', 'NEX-', '<script>', '../../x']) {
      const html = sheet({ itemKey, row: null })
      expect(html).toContain('data-sheet-is="missing"')
      expect(textOf(html)).toContain(en('specs.sheet.missing'))
      expect(html).not.toContain('data-sheet-open-full')
    }
    expect(sheet({ itemKey: null, row: null })).toBe('')
  })

  test('says why it stands where it does no longer belong', () => {
    expect(textOf(sheet({ stray: 'filter' }))).toContain(en('specs.workItems.sheet.strayFilter'))
    expect(textOf(sheet({ stray: 'place' }))).toContain(en('specs.workItems.sheet.strayPlace'))
    expect(sheet()).not.toContain('data-item-stray')
  })
})

test('a change that was refused after the person went on is named with its item and the reason, with the way back and a way to drop it', () => {
  const memories = new ItemMemories()
  memories.of('NEX-9').set({ problem: { key: 'specs.workItems.errors.linkUrl' } })
  const html = render(<Behind left={memories.now().refused} memories={memories} />)
  expect(html).toContain('data-item-left-behind="NEX-9"')
  const text = textOf(html)
  expect(text).toContain(en('specs.workItems.sheet.leftBehind', { key: 'NEX-9' }))
  expect(text).toContain(en('specs.workItems.errors.linkUrl'))
  expect(text).toContain(en('specs.workItems.sheet.backTo', { key: 'NEX-9' }))
  expect(html).toContain(`aria-label="${en('specs.workItems.sheet.giveUp', { key: 'NEX-9' })}"`)
})

test('what was changed in the row shows in the item; an older row, and what the row does not have, change nothing', () => {
  const read = workItem({ version: 3, status: 'ready', title: 'As read' })
  expect(withRow(read, row({ version: 4, title: 'Changed in the row', status: 'done' }))).toMatchObject({ title: 'Changed in the row', status: 'done', version: 3, criteria: read.criteria })
  expect(withRow(read, row({ version: 3, status: 'in_progress' }))).toMatchObject({ status: 'in_progress' })
  expect(withRow(read, row({ version: 2, title: 'Old' }))).toBe(read)
  expect(withRow(read, null)).toBe(read)
  const { title: _title, ...untitled } = row({ version: 4 })
  expect(withRow(read, untitled).title).toBe('As read')
})

test('a link to an item: its page, beside the list, or a further step in what is open there; a new tab gets the page every time', () => {
  const link = (stands?: 'list' | 'sheet') => {
    const it = <ItemLink orgSlug="acme-dev" projectKey="NEX" itemKey="NEX-4" data-item-ref="NEX-4">NEX-4</ItemLink>
    return render(stands ? <ItemLinksContext.Provider value={stands}>{it}</ItemLinksContext.Provider> : it)
  }
  for (const html of [link(), link('list'), link('sheet')]) expect(html).toContain('href="/o/acme-dev/specs/NEX/items/NEX-4"')
  expect(link()).not.toContain('data-sheet')
  expect(link('list')).toContain('data-sheet-link="item:NEX-4"')
  expect(link('sheet')).toContain('data-sheet-inside="item:NEX-4"')
})
