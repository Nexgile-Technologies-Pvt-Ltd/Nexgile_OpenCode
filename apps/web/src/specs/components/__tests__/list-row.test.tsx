/**
 * UIK-4: a row of one line and the list of them, rendered with `react-dom/server` and the real English strings. What the keyboard, the
 * pointer and a slow or refusing server do with it runs in Chromium: `row-list.browser.test.ts`.
 */
import { describe, expect, test } from 'bun:test'
import { render, rowNames, textOf } from '../../__tests__/fixtures'
import { hasMenu, ListRow, type RowWords } from '../ListRow'
import { nextRow, RowList } from '../RowList'

const EVIL = '<img src=x onerror=alert(1)>'
const nothing = () => {}
const row = (n: number, over: Partial<RowWords> = {}): RowWords => ({ id: `r${n}`, name: `Row ${n}`, href: `/r/${n}`, ...over }) as RowWords
const list = (rows: readonly RowWords[], chosen?: readonly string[]) => render(<RowList items={rows} rowOf={(r) => r} label="Things" {...(chosen ? { chosen: new Set(chosen), onChosen: nothing } : {})} />)

describe('a row', () => {
  test('has the name as a link, or as a button where it has no address', () => {
    expect(render(<ListRow row={row(1)} />)).toMatch(/<a href="\/r\/1"[^>]*>Row 1<\/a>/)
    expect(render(<ListRow row={{ id: 'r1', name: 'Row 1', onOpen: nothing }} />)).toMatch(/<button type="button"[^>]*>Row 1<\/button>/)
  })

  test('says what stands beside the name, and has no empty place for what it lacks', () => {
    const full = render(<ListRow row={row(1, { symbol: <svg data-symbol="" />, second: 'For Dispatch', chips: [<b key="a">Draft</b>, <b key="b">New</b>], facts: ['2 people', '12 January'] })} />)
    expect(textOf(full)).toMatch(/Row 1\s+For Dispatch\s+Draft\s+New\s+2 people\s+12 January/)
    expect(full.match(/data-row-chip/g)).toHaveLength(2)
    expect(full.match(/data-row-fact/g)).toHaveLength(2)
    const bare = render(<ListRow row={row(1)} />)
    expect(bare).not.toMatch(/data-symbol|data-row-second|data-row-chip|data-row-fact|data-row-choose/)
  })

  test('a narrow list says the first fact in short, once for a screen reader', () => {
    const brief = render(<ListRow row={row(1, { facts: ['78 uses this month'], brief: '78 uses' })} />)
    expect(brief).toMatch(/<span class="[^"]*@xl:hidden[^"]*" data-row-brief="">78 uses<\/span>/)
    expect(render(<ListRow row={row(1, { told: '78 uses this month', facts: ['78 uses this month'], brief: '78 uses' })} />)).toMatch(/<span aria-hidden="true"[^>]*data-row-brief="">78 uses</)
    expect(render(<ListRow row={row(1, { facts: ['78 uses this month'] })} />)).not.toContain('data-row-brief')
  })

  test('the button of the menu names the row, and is not there when there is nothing to do', () => {
    expect(render(<ListRow row={row(1)} />)).toContain('aria-label="Actions for “Row 1”"')
    // two rows of one name are told apart by what stands behind it
    expect(render(<ListRow row={{ ...row(1), second: 'Checkout' }} />)).toMatch(/aria-label="Actions for “Row 1”" aria-description="Checkout"/)
    const still = { id: 'r1', name: 'Row 1', onOpen: nothing }
    expect(hasMenu(still)).toBe(false)
    expect(render(<ListRow row={still} />)).not.toContain('data-row-menu')
    expect(hasMenu({ ...still, actions: [{ id: 'a', label: 'Do it', run: nothing }] })).toBe(true)
  })

  test('that waits says so, and one that was refused says why', () => {
    const waits = render(<ListRow row={row(1)} isBusy />)
    expect(waits).toContain('aria-busy="true"')
    expect(waits).toMatch(/aria-label="Working on “Row 1”…"/)
    expect(waits).toContain('aria-disabled="true"')
    const refused = render(<ListRow row={row(1)} problem={{ key: 'specs.project.errors.unexpected' }} />)
    expect(refused).toMatch(/<p role="alert"[^>]*data-row-problem="specs.project.errors.unexpected"/)
    expect(render(<ListRow row={row(1)} problem={{ key: 'specs.project.errors.unexpected', silent: true }} />)).not.toContain('role="alert"')
  })

  test('names are text, and a name of 300 characters is there in full', () => {
    const long = 'Until when may an order be changed? '.repeat(9).slice(0, 300)
    const html = render(<ListRow row={row(1, { name: EVIL, second: EVIL, actions: [{ id: 'a', label: EVIL, run: nothing }] })} />)
    expect(html).not.toContain('<img')
    expect(render(<ListRow row={row(1, { name: long })} />)).toContain(`>${long}</a>`)
  })
})

describe('the list', () => {
  test('is one Tab stop: the name of the first row', () => {
    const html = list([row(1), row(2), row(3)])
    expect(html).toContain('<ul role="list" aria-label="Things"')
    expect(html.match(/tabindex="0"/g)).toHaveLength(1)
    expect(html).toMatch(/<a href="\/r\/1"[^>]*tabindex="0"/)
    expect(rowNames(html.replaceAll('<li ', '<li role="listitem" '), 'listitem')).toHaveLength(3)
  })

  test('a name that several rows have says what stands behind it, and every other name nothing more', () => {
    const html = list([row(1, { name: 'Requirements', second: 'Basket' }), row(2, { name: 'Requirements', second: 'Checkout' }), row(3, { second: 'Refunds' }), row(4, { name: 'Requirements' })])
    const names = [...html.matchAll(/<a href="\/r\/(\d)"([^>]*)>/g)].map(([, n, rest]) => [n, /aria-description="([^"]*)"/.exec(rest!)?.[1] ?? null])
    expect(names).toEqual([['1', 'Basket'], ['2', 'Checkout'], ['3', null], ['4', null]])
  })

  test('has boxes only where something can be chosen; one that is chosen makes all of them show', () => {
    expect(list([row(1), row(2)])).not.toContain('data-row-choose')
    const none = list([row(1), row(2)], [])
    expect(none.match(/type="checkbox"/g)).toHaveLength(2)
    expect(none).toContain('aria-label="Choose “Row 1”"')
    const quiet = (html: string) => [...html.matchAll(/<input[^>]*>/g)].filter(([box]) => box.includes('opacity-0')).length
    expect(quiet(none)).toBe(2)
    expect(quiet(list([row(1), row(2)], ['r2']))).toBe(0)
  })

  test('the keys that move in it stop at both ends', () => {
    const from = (key: string, at: number) => nextRow(key, at, 25)
    expect([from('ArrowDown', 0), from('ArrowDown', 24), from('ArrowUp', 0), from('ArrowUp', 5)]).toEqual([1, 24, 0, 4])
    expect([from('PageDown', 0), from('PageDown', 20), from('PageUp', 5), from('PageUp', 24)]).toEqual([10, 24, 0, 14])
    expect([from('Home', 9), from('End', 9), from('a', 9), from('Tab', 9)]).toEqual([0, 24, null, null])
  })
})
