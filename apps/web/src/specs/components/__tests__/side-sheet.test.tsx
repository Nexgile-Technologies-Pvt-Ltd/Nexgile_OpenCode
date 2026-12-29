/**
 * The side sheet (UIK-2): its address in and out, the steps in the browser's history, words that are not stored yet, its
 * widths, and what is drawn in each state. The focus, the keys and the list behind need a browser:
 * `apps/web/e2e/specs/specs-side-sheet.e2e.ts`.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { guardLeaving, navigateShell } from '../../../shell/router'
import { en, render, textOf } from '../../__tests__/fixtures'
import { backInSheet, cameFromInside, closeSheet, isPassingOn, keepSheet, openSheet, passTo, readSheetName, SHEET_ID_MAX, SHEET_PARAM, sheetName, sheetOf, withSheet } from '../sheet-address'
import { keepSheetWidth, keptSheetWidth, nearestWidth, SHEET_PERCENT, SHEET_WIDTHS, sheetPlace, sheetPx, widthAfter, widthBeside } from '../sheet-width'
import { SheetLink, SideSheet, type SideSheetProps } from '../SideSheet'

const item = (n: number) => ({ kind: 'item', id: `SHOP-${n}` })

/** A window with a history: `go` arrives later, as in a browser. */
class FakeWindow extends EventTarget {
  entries: { url: string; state: unknown }[]
  at = 0
  went: number[] = []
  /** A browser that forgot the history of the tab does nothing. */
  isForgetful = false
  constructor(url: string) {
    super()
    this.entries = [{ url, state: null }]
  }
  get location() {
    const { pathname, search, hash, href } = new URL(this.entries[this.at]!.url, 'http://localhost')
    return { pathname, search, hash, href }
  }
  get address() {
    return this.entries[this.at]!.url
  }
  readonly history = ((page: FakeWindow) => ({
    get state() {
      return page.entries[page.at]!.state
    },
    get length() {
      return page.entries.length
    },
    pushState(state: unknown, _title: string, url: string) {
      page.entries.splice(page.at + 1, Infinity, { url, state })
      page.at += 1
    },
    replaceState(state: unknown, _title: string, url: string) {
      page.entries[page.at] = { url, state }
    },
    go(by: number) {
      page.went.push(by)
      if (page.isForgetful || !page.entries[page.at + by]) return
      queueMicrotask(() => {
        page.at += by
        page.dispatchEvent(new Event('popstate'))
      })
    },
  }))(this)
}

const LIST = '/o/acme/specs/SHOP/items?view=a%20b&group=status'
const globals = globalThis as { window?: unknown; document?: unknown }
const before = globals.window
let page: FakeWindow
const inBrowser = (url: string) => {
  globals.window = page = new FakeWindow(url)
  globals.document = { activeElement: null }
}
const arrived = () => new Promise<void>((resolve) => setTimeout(resolve, 0))
afterEach(() => {
  globals.window = before
  delete globals.document
})

describe('the address', () => {
  test('says what is open: a kind and an id, which may hold any character', () => {
    expect(readSheetName('item:SHOP-2')).toEqual({ kind: 'item', id: 'SHOP-2' })
    expect(readSheetName('requirement:checkout:1.2')).toEqual({ kind: 'requirement', id: 'checkout:1.2' })
    expect(readSheetName('design:Café & co')).toEqual({ kind: 'design', id: 'Café & co' })
    for (const id of ['a&b=c', 'a#b?c', '50 %', 'سلة', '🧺', 'a+b', 'a/b:c']) {
      const search = withSheet('?view=1', { kind: 'design', id })
      expect(sheetOf(search)).toEqual({ kind: 'design', id })
      expect(new URL(`http://localhost/${search}`).search).toStartWith('?view=1&sheet=design:')
    }
  })

  test.each([null, undefined, '', 'item', 'item:', 'item:  ', ':SHOP-2', 'Item:SHOP-2', '1tem:SHOP-2', 'it em:SHOP-2', `item:${'x'.repeat(SHEET_ID_MAX + 1)}`])('%p is no sheet', (name) => {
    expect(readSheetName(name)).toBeNull()
  })

  test('what else is in the query stays as it is written', () => {
    expect(withSheet('?view=a%20b&sheets=2&group=status', item(2))).toBe('?view=a%20b&sheets=2&group=status&sheet=item:SHOP-2')
    expect(withSheet('?sheet=item:SHOP-1&view=a+b&sheet=item:SHOP-9', item(2))).toBe('?view=a+b&sheet=item:SHOP-2')
    expect(withSheet('?sheet=item:SHOP-1&view=a+b', null)).toBe('?view=a+b')
    expect(withSheet('?sheet=item:SHOP-1', null)).toBe('')
    expect(withSheet('', item(2))).toBe('?sheet=item:SHOP-2')
  })

  test('a list that writes its own query keeps the open sheet in it', () => {
    inBrowser(`${LIST}&sheet=item:SHOP-2`)
    expect(keepSheet('?priority=high')).toBe('?priority=high&sheet=item:SHOP-2')
    expect(keepSheet('')).toBe('?sheet=item:SHOP-2')
    inBrowser(LIST)
    expect(keepSheet('?priority=high')).toBe('?priority=high')
  })
})

describe('the steps in the history', () => {
  beforeEach(() => inBrowser(LIST))

  test('opening is a step; another thing takes its place; closing goes back to the step of the list', async () => {
    openSheet(item(2))
    expect(page.address).toBe(`${LIST}&sheet=item:SHOP-2`)
    openSheet(item(2))
    openSheet(item(5))
    passTo(item(6))
    expect(page.entries.map(({ url }) => url)).toEqual([LIST, `${LIST}&sheet=item:SHOP-6`])
    closeSheet()
    await arrived()
    expect([page.at, page.address, page.went]).toEqual([0, LIST, [-1]])
    // Forward opens it again
    page.history.go(1)
    await arrived()
    expect(sheetOf(page.location.search)).toEqual(item(6))
    closeSheet()
    await arrived()
    expect([page.at, page.address]).toEqual([0, LIST])
  })

  test('ten times open and closed leave one step to go forward, and none to go back over', async () => {
    for (let n = 1; n <= 10; n++) {
      openSheet(item(n))
      closeSheet()
      await arrived()
    }
    expect([page.at, page.entries.length, page.address]).toEqual([0, 2, LIST])
  })

  test('filters that were chosen while it was open are in the address after it closed', async () => {
    openSheet(item(2))
    page.history.replaceState(page.history.state, '', '/o/acme/specs/SHOP/items?priority=high&sheet=item:SHOP-2')
    closeSheet()
    await arrived()
    expect([page.at, page.address]).toEqual([0, '/o/acme/specs/SHOP/items?priority=high'])
  })

  test('opened with a link, there is no list to go back to: only the parameter goes, and nobody leaves the page', async () => {
    inBrowser(`${LIST}&sheet=item:SHOP-2#top`)
    passTo(item(3))
    closeSheet()
    await arrived()
    expect([page.entries.length, page.address, page.went]).toEqual([1, `${LIST}#top`, []])
  })

  test('a link inside of the sheet is a further step, and closing goes back over both', async () => {
    openSheet(item(2))
    openSheet(item(9), { isInside: true })
    // each entry also has the address it was opened from (`navigateShell`), which is how a deleted page finds the way back
    expect(page.entries.map(({ state }) => state)).toEqual([null, { sheetSteps: 1, cameFrom: LIST }, { sheetSteps: 2, cameFrom: `${LIST}&sheet=item:SHOP-2` }])
    page.history.go(-1)
    await arrived()
    expect(sheetOf(page.location.search)).toEqual(item(2))
    openSheet(item(9), { isInside: true })
    closeSheet()
    await arrived()
    expect([page.at, page.address, page.went.at(-1)]).toEqual([0, LIST, -2])
  })

  test('the way back inside of the sheet: to what it showed before, and opened by a link to what it is told', async () => {
    openSheet(item(2))
    expect(cameFromInside()).toBe(false)
    openSheet(item(9), { isInside: true })
    expect(cameFromInside()).toBe(true)
    backInSheet(item(7))
    await arrived()
    expect([sheetOf(page.location.search), page.entries.length, cameFromInside()]).toEqual([item(2), 3, false])
    // a second tab, or a copied link: nothing was shown before, so the browser does not leave the page
    inBrowser(`${LIST}&sheet=item:SHOP-9`)
    backInSheet(item(2))
    await arrived()
    expect([sheetOf(page.location.search), page.entries.length, page.went]).toEqual([item(2), 1, []])
  })

  test('pressed twice, it closes once', async () => {
    openSheet(item(2))
    closeSheet()
    closeSheet()
    await arrived()
    closeSheet()
    expect([page.went, page.address]).toEqual([[-1], LIST])
  })

  test('a browser that forgot the history of the tab closes it all the same', async () => {
    openSheet(item(2))
    page.isForgetful = true
    closeSheet()
    await new Promise((resolve) => setTimeout(resolve, 1_100))
    expect(page.address).toBe(LIST)
    openSheet(item(3))
    expect(sheetOf(page.location.search)).toEqual(item(3))
  })
})

describe('words that are not stored yet', () => {
  beforeEach(() => inBrowser(LIST))

  test('closing and going to another thing wait for the answer; a filter of the list does not', async () => {
    openSheet(item(2))
    const asked: { go(): void; isPassing: boolean }[] = []
    const stop = guardLeaving((go, _signsOut, to) => asked.push({ go, isPassing: isPassingOn(to) }), [SHEET_PARAM])
    navigateShell(`${page.address}&priority=high`, { replace: true })
    expect(asked).toHaveLength(0)
    passTo(item(3))
    openSheet(item(4))
    closeSheet()
    await arrived()
    // A sheet that keeps the words of each thing lets the first two go by itself
    expect(asked.map(({ isPassing }) => isPassing)).toEqual([true, true, false])
    openSheet(item(5), { isInside: true })
    openSheet({ kind: 'note', id: '7' })
    navigateShell(`${LIST.split('?')[0]}/board?sheet=item:SHOP-3`)
    expect(asked.splice(3).map(({ isPassing }) => isPassing)).toEqual([true, false, false])
    expect([sheetOf(page.location.search), page.went]).toEqual([item(2), []])
    asked[2]!.go()
    await arrived()
    expect(page.address).toBe(`${LIST}&priority=high`)
    stop()
  })
})

describe('the widths', () => {
  test('beside the list from 900 pixels of page, over it below, a page of its own below 640', () => {
    expect([1440, 900, 899, 640, 639, 320].map(sheetPlace)).toEqual(['beside', 'beside', 'over', 'over', 'page', 'page'])
  })

  test('a page that makes room gets as much narrower as the sheet is wide, and the sheet never less than 28 rem', () => {
    expect([sheetPx(1440, 'half', 16), sheetPx(1200, 'wide', 16), sheetPx(1200, 'full', 16)]).toEqual([720, 792, 1200])
    // 900 px of page, and somebody whose letters are half as large again
    expect([sheetPx(900, 'half', 16), sheetPx(800, 'half', 16), sheetPx(900, 'half', 24)]).toEqual([450, 448, 672])
  })

  test('the edge stops at the nearest of three widths; the keys go one by one; a press goes round', () => {
    expect([10, 50, 57, 59, 66, 82, 84, 130].map(nearestWidth)).toEqual(['half', 'half', 'half', 'wide', 'wide', 'wide', 'full', 'full'])
    expect(SHEET_WIDTHS.map((width) => widthBeside(width, 1))).toEqual(['wide', 'full', 'full'])
    expect(SHEET_WIDTHS.map((width) => widthBeside(width, -1))).toEqual(['half', 'half', 'wide'])
    expect(SHEET_WIDTHS.map(widthAfter)).toEqual(['wide', 'full', 'half'])
  })

  test('the choice is kept in the browser; a value of somebody else, a full and a blocked storage do no harm', () => {
    const kept = new Map<string, string>()
    const storage = { getItem: (key: string) => kept.get(key) ?? null, setItem: (key: string, value: string) => void kept.set(key, value) }
    expect(keptSheetWidth(storage)).toBeNull()
    keepSheetWidth('full', storage)
    expect(keptSheetWidth(storage)).toBe('full')
    for (const key of kept.keys()) kept.set(key, 'enormous')
    expect(keptSheetWidth(storage)).toBeNull()
    const blocked = {
      getItem: (): string => {
        throw new Error('blocked')
      },
      setItem: () => {
        throw new Error('full')
      },
    }
    expect(keptSheetWidth(blocked)).toBeNull()
    expect(() => keepSheetWidth('half', blocked)).not.toThrow()
    expect([keptSheetWidth(null), keepSheetWidth('half', null)]).toEqual([null, undefined])
  })
})

describe('as drawn', () => {
  const sheet = (props: Partial<SideSheetProps> = {}) =>
    render(
      <SideSheet sheet={item(2)} title="Merge the basket" actions={<button type="button">More</button>} openFull="/o/acme/specs/SHOP/items/SHOP-2" {...props}>
        <p>What it is for</p>
      </SideSheet>,
    )
  const button = (markup: string, words: string) => markup.match(new RegExp(`<button[^>]*aria-label="${words}"[^>]*>`))?.[0]

  test('a region with the name of the thing, its page, its actions and a button that closes it', () => {
    const drawn = sheet()
    expect(drawn).toMatch(/<section[^>]*aria-labelledby="([^"]+)"[\s\S]*<h2 id="\1"[^>]*>Merge the basket<\/h2>/)
    expect(drawn).toContain(`data-side-sheet="${sheetName(item(2))}"`)
    expect(drawn).toMatch(/<a href="\/o\/acme\/specs\/SHOP\/items\/SHOP-2"[^>]*data-sheet-open-full=""/)
    expect(textOf(drawn)).toContain('More')
    expect(textOf(drawn)).toContain('What it is for')
    expect(button(drawn, en('specs.sheet.close'))).toContain('data-sheet-close')
    // Not a dialog: the list beside it can still be used
    expect(drawn).not.toContain('aria-modal')
  })

  test('the buttons for the neighbours: none without a list, off at its ends, with their keys', () => {
    expect(sheet()).not.toContain('data-sheet-neighbour')
    const first = sheet({ before: null, after: item(3) })
    expect(button(first, en('specs.sheet.before'))).toMatch(/aria-disabled="true"[^>]*aria-keyshortcuts="K"/)
    expect(button(first, en('specs.sheet.after'))).toMatch(/aria-disabled="false"[^>]*aria-keyshortcuts="J"/)
    // Off, but the focus can stay there
    expect(first).not.toContain('disabled=""')
  })

  test('what does not exist and what may not be seen are the same sentence, without a title, an address or an action', () => {
    const drawn = sheet({ is: 'missing', before: null, after: null })
    expect(textOf(drawn)).toContain(en('specs.sheet.missing'))
    expect(drawn).not.toContain('Merge the basket')
    expect(drawn).not.toContain('What it is for')
    expect(drawn).not.toContain('data-sheet-open-full')
    expect(textOf(drawn)).not.toContain('More')
    expect(button(drawn, en('specs.sheet.close'))).toBeDefined()
  })

  test('while it loads, and when that failed: Try again, and the sheet can be closed', () => {
    expect(sheet({ is: 'loading' })).not.toContain('What it is for')
    const failed = sheet({ is: { problem: { key: 'specs.sheet.missing' }, onRetry: () => undefined } })
    expect(textOf(failed)).toContain(en('specs.project.retry'))
    expect(failed).toContain('data-sheet-is="failed"')
    expect(button(failed, en('specs.sheet.close'))).toBeDefined()
  })

  test('the edge is a separator with its three widths', () => {
    const edge = sheet({ startWidth: 'wide' }).match(/<div role="separator"[^>]*>/)?.[0]
    expect(edge).toContain(`aria-valuenow="${SHEET_PERCENT.wide}"`)
    expect(edge).toContain(`aria-valuetext="${en('specs.sheet.width.wide')}"`)
    expect(edge).toContain('tabindex="0"')
  })

  test('the link that opens it is a real link', () => {
    const link = render(<SheetLink sheet={item(2)} href="/o/acme/specs/SHOP/items/SHOP-2">Merge the basket</SheetLink>)
    expect(link).toMatch(/^<a href="\/o\/acme\/specs\/SHOP\/items\/SHOP-2"[^>]* data-sheet-link="item:SHOP-2">/)
  })
})
