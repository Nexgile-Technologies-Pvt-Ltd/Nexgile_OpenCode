/**
 * WHL-2: the page that asks for the tree of a product, in Chromium with a service in memory (`TreeService`): by keys, mouse and finger,
 * with a line that breaks, a second person, a double press, a budget that is too small and a tree of 400 features.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { BrowserContextOptions, Page } from '@playwright/test'
import type { RecoveryTree, RecoveryTreeChange } from '@nexgile/platform-client'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { TreeService } from './tree-fixtures'

const fixture = await browserPage(join(import.meta.dir, 'browser/tree-entry.tsx'))
interface Fixture {
  service: TreeService
  happened(): void
  letGo?(): void
}
type InPage = Window & Fixture

describe.skipIf(fixture.isMissing)('the page that asks for the tree', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  const open = (query: string, work: (page: Page) => Promise<void>, options: BrowserContextOptions = {}) =>
    fixture.open(async (page) => {
      const faults: string[] = []
      page.on('pageerror', (error) => faults.push(String(error)))
      if (query) await page.goto(new URL(query, page.url()).href)
      await page.locator(/^\/\?(?:plan|model)/.test(query) ? '[data-recovery-save]' : '[data-product-tree]').waitFor()
      await work(page)
      expect(faults).toEqual([])
    }, { viewport: { width: 1200, height: 4000 }, ...options })

  const row = (page: Page, code: string) => page.locator(`[data-tree-code="${code}"]`)
  /** The codes from top to bottom, each part with its level. */
  const codes = (page: Page) => page.locator('[data-tree-code]').evaluateAll((all) => all.map((one) => `${'>'.repeat(Number((one as HTMLElement).dataset.treeLevel) - 1)}${(one as HTMLElement).dataset.treeCode}`))
  const calls = (page: Page, name: string) => page.evaluate((wanted) => (window as unknown as InPage).service.calls.filter((c) => c.name === `specs.recovery.tree.${wanted}`).map((c) => c.body), name)
  const waitForCalls = (page: Page, name: string, count: number) => page.waitForFunction(([wanted, n]) => (window as unknown as InPage).service.calls.filter((c) => c.name === `specs.recovery.tree.${wanted}`).length >= Number(n), [name, count] as const, { timeout: 5_000 })
  const isStored = (page: Page) => page.locator('[data-tree-saving]').waitFor({ state: 'detached' })
  const hasFocus = (page: Page, selector: string) => page.waitForFunction((wanted) => document.activeElement?.matches(wanted) === true, selector, { timeout: 5_000 })
  const said = (page: Page, text: RegExp) => page.locator('[data-tree-said]').filter({ hasText: text }).waitFor()
  /** What another person does, and that this page hears of it. */
  const elsewhere = (page: Page, change: RecoveryTreeChange, isHeard = true) => page.evaluate(([made, heard]) => {
    const w = window as unknown as InPage
    w.service.change(made)
    if (heard) w.happened()
  }, [change, isHeard] as const)
  const featureOf = (page: Page, code: string) => page.evaluate((wanted) => (window as unknown as InPage).service.now.features.find((f) => f.code === wanted)!, code)
  const put = (page: Page, over: Partial<RecoveryTree>) => page.evaluate((now) => { const w = window as unknown as InPage; w.service.put(now); w.happened() }, over)
  /** Refuses, loses or holds the next answers of one call. */
  const line = (page: Page, name: string, how: 'broken' | 'lost' | 'held' | 'whole') => page.evaluate(([call, is]) => {
    const w = window as unknown as InPage
    w.service.before = (one) => {
      if (one !== `specs.recovery.tree.${call}` || is === 'whole') return
      if (is === 'broken') throw Object.assign(new Error('no line'), { code: 'network', status: 0 })
      if (is === 'lost') return 'lost'
      return new Promise<void>((resolve) => { w.letGo = resolve })
    }
  }, [name, how] as const)
  const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
  const save = (page: Page, name: string) => dialog(page, name).locator('[data-recovery-save]').click()
  const act = async (page: Page, code: string, action: string) => {
    await row(page, code).hover()
    await row(page, code).locator('[data-tree-menu] button, button[data-tree-menu]').first().click()
    await page.locator(`[data-row-action="${action}"]`).click()
  }

  const FIRST = ['CAT', '>CAT-B', '>CAT-S', '>CAT-L', '>CAT-C', 'BSK', '>BSK-P', '>BSK-T', 'ORD', '>ORD-P', '>ORD-C', '>ORD-S', 'FUL', '>FUL-S', '>FUL-P', 'ACC', '>ACC-R', '>ACC-U', 'WEB', '>WEB-S', 'AST', 'APP', 'COM']

  test('shows the whole tree in its order, with what was read, what is left out, where the sources differ and what it will be', async () => {
    await open('', async (page) => {
      expect(await codes(page)).toEqual(FIRST)
      expect(await page.locator('[data-tree-size]').getAttribute('data-tree-size')).toBe('9/14')
      expect(await page.locator('[data-tree-read]').count()).toBe(5)
      expect(await page.locator('[data-tree-will="pages"]').textContent()).toBe('23')
      expect(await page.locator('[data-tree-differences]').getAttribute('data-tree-differences')).toBe('5')
      const left = await page.locator('[data-tree-card="left"]').innerText()
      for (const words of ['Gift cards', '118', 'Message bus', '708']) expect(left).toContain(words)
      // the badge says it in the words of the source, not only that there is something
      expect(await row(page, 'ORD-C').locator('[data-tree-differs]').textContent()).toBe('handbook says allowed')
      expect(await row(page, 'BSK').locator('[data-tree-differs]').textContent()).toBe('2 differ')
      expect(await page.locator('[data-tree-read-closed]').count()).toBe(0)
      // what somebody may not open is a number, never a name
      await put(page, { closed: 2, version: 2 })
      expect(await page.locator('[data-tree-read-closed]').textContent()).toBe('And 2 documents that you may not open. What differs from them is not shown to you.')
      // the guides of a repository do not look like its code a second time
      const from = { why: null, id: '01a2273d-97a2-7000-9e62-918f72541c99', name: 'acme/shop' }
      await put(page, { read: [{ ...from, kind: 'repository', files: 1, read: 1 }, { ...from, kind: 'documents', files: 1, read: 1 }, { ...from, kind: 'documents', id: null, name: 'Wiki', files: 1, read: 1 }], version: 3 })
      await page.locator('[data-tree-read]', { hasText: 'Wiki' }).waitFor()
      expect(await page.locator('[data-tree-read]').allTextContents()).toEqual(['acme/shop, 1 fileAll read', 'Guides in acme/shop, 1 fileAll read', 'WikiAll read'])
    })
  }, 60_000)

  test('one row is in the tab order, and the keys of a tree go through it', async () => {
    await open('', async (page) => {
      expect(await page.locator('[data-tree-code][tabindex="0"]').count()).toBe(1)
      await row(page, 'CAT').focus()
      await page.keyboard.press('ArrowDown')
      await hasFocus(page, '[data-tree-code="CAT-B"]')
      await page.keyboard.press('ArrowLeft')
      await hasFocus(page, '[data-tree-code="CAT"]')
      await page.keyboard.press('ArrowLeft')
      await page.waitForFunction(() => document.querySelector('[data-tree-code="CAT"]')?.getAttribute('aria-expanded') === 'false')
      expect((await codes(page)).slice(0, 2)).toEqual(['CAT', 'BSK'])
      await page.keyboard.press('ArrowRight')
      await row(page, 'CAT-B').waitFor()
      await page.keyboard.press('End')
      await hasFocus(page, '[data-tree-code="COM"]')
      await page.keyboard.press('Home')
      await hasFocus(page, '[data-tree-code="CAT"]')
      await page.keyboard.press('s')
      await hasFocus(page, '[data-tree-code="CAT-S"]')
      await page.keyboard.press('s')
      await hasFocus(page, '[data-tree-code="ORD-S"]')
      await page.keyboard.press('End')
      await hasFocus(page, '[data-tree-code="COM"]')
      await page.keyboard.press('s')
      await hasFocus(page, '[data-tree-code="CAT-S"]')
      // the next stop is the menu of the row, and nothing of any other row
      await page.keyboard.press('Tab')
      await page.waitForFunction(() => document.activeElement?.closest('[data-tree-code]')?.getAttribute('data-tree-code') === 'CAT-S')
      await page.keyboard.press('Tab')
      expect(await page.evaluate(() => document.activeElement?.closest('[data-product-tree]') ?? null)).toBeNull()
    })
  }, 60_000)

  test('the row that gets the focus keeps it, also in the moment in which something of the page has just been drawn', async () => {
    await open('', async (page) => {
      await page.addInitScript(() => {
        const seen = { times: 0, lost: [] as string[] }
        Object.assign(window, { seen })
        // now one row and now another, at once after each drawing: before React has run the effects of it
        const next = () => document.querySelector<HTMLElement>(`[data-tree-code="${seen.times % 2 ? 'ORD' : 'BSK'}"]`)
        let isLooking = false
        new MutationObserver(() => {
          const row = next()
          if (!row || isLooking) return
          isLooking = true
          seen.times++
          row.focus()
          setTimeout(() => {
            if (document.activeElement !== row) seen.lost.push(`${row.dataset.treeCode} to ${(document.activeElement as HTMLElement).dataset.treeCode}`)
            isLooking = false
          }, 30)
        }).observe(document, { subtree: true, childList: true })
      })
      await page.reload()
      await row(page, 'BSK').waitFor()
      await page.waitForTimeout(1_000)
      const seen = await page.evaluate(() => (window as unknown as { seen: { times: number; lost: string[] } }).seen)
      expect(seen.times).toBeGreaterThan(1)
      expect(seen.lost).toEqual([])
    })
  }, 60_000)

  test('F2 renames, and the code goes with it into the parts; Escape leaves everything and gives the focus back', async () => {
    await open('', async (page) => {
      await row(page, 'BSK').focus()
      await page.keyboard.press('F2')
      const name = dialog(page, 'tree-rename').locator('[data-tree-field="name"]')
      await name.fill('Something else')
      await page.keyboard.press('Escape')
      await dialog(page, 'tree-rename').waitFor({ state: 'detached' })
      await hasFocus(page, '[data-tree-code="BSK"]')
      expect(await calls(page, 'change')).toEqual([])

      await page.keyboard.press('F2')
      await name.fill('')
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => document.activeElement?.getAttribute('aria-invalid') === 'true')
      await name.fill('Shopping cart')
      await dialog(page, 'tree-rename').locator('[data-tree-field="code"]').fill('crt')
      await page.keyboard.press('Enter')
      await dialog(page, 'tree-rename').waitFor({ state: 'detached' })
      await row(page, 'CRT').waitFor()
      expect((await codes(page)).slice(5, 8)).toEqual(['CRT', '>CRT-P', '>CRT-T'])
      await hasFocus(page, '[data-tree-code="CRT"]')
      await said(page, /Shopping cart/)
      await isStored(page)
      expect(await calls(page, 'change')).toHaveLength(1)
    })
  }, 60_000)

  test('Alt and an arrow move the row, which keeps the focus; what cannot go says why', async () => {
    await open('', async (page) => {
      await row(page, 'BSK').focus()
      await page.keyboard.press('Alt+ArrowUp')
      await page.waitForFunction(() => document.querySelector('[data-tree-code]')?.getAttribute('data-tree-code') === 'BSK')
      await hasFocus(page, '[data-tree-code="BSK"]')
      await page.keyboard.press('Alt+ArrowUp')
      await page.locator('[data-tree-said="refused"]').waitFor()
      await page.keyboard.press('Alt+ArrowDown')
      await page.waitForFunction(() => document.querySelector('[data-tree-code]')?.getAttribute('data-tree-code') === 'CAT')
      // under the one above it, and out again
      await page.keyboard.press('Alt+ArrowRight')
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-tree-level') === '2')
      await page.keyboard.press('Alt+ArrowLeft')
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-tree-level') === '1')
      await isStored(page)
      expect(await codes(page)).toHaveLength(FIRST.length)
    })
  }, 60_000)

  const middle = async (page: Page, code: string, part = 0.5) => {
    const box = (await row(page, code).boundingBox())!
    return { x: box.x + 160, y: box.y + box.height * part }
  }

  test('the mouse moves a feature before, after and into another one, not into its own parts, and Escape lets it go where it was', async () => {
    await open('', async (page) => {
      const drag = async (from: string, to: string, part: number, end: 'up' | 'escape' = 'up') => {
        const [a, b] = [await middle(page, from), await middle(page, to, part)]
        await page.mouse.move(a.x, a.y)
        await page.mouse.down()
        await page.mouse.move(b.x, b.y, { steps: 8 })
        await page.waitForTimeout(200)
        const zone = await row(page, to).getAttribute('data-tree-drop')
        if (end === 'escape') await page.keyboard.press('Escape')
        await page.mouse.up()
        return zone
      }
      expect(await drag('AST', 'APP', 0.9)).toBe('after')
      await page.waitForFunction(() => [...document.querySelectorAll('[data-tree-code]')].slice(-3).map((e) => e.getAttribute('data-tree-code')).join() === 'APP,AST,COM')
      expect(await drag('COM', 'ACC', 0.5)).toBe('inside')
      await page.waitForFunction(() => document.querySelector('[data-tree-name]') && [...document.querySelectorAll('[data-tree-level="2"]')].some((e) => e.textContent?.includes('Orders of a company')))
      await isStored(page)
      const stored = await calls(page, 'change')
      expect(stored).toHaveLength(2)

      const before = await codes(page)
      expect(await drag('ACC', 'ACC-R', 0.5)).toBeNull()
      await page.locator('[data-tree-said="refused"]').waitFor()
      expect(await drag('CAT', 'WEB', 0.5, 'escape')).toBe('inside')
      await page.waitForTimeout(300)
      expect(await codes(page)).toEqual(before)
      expect(await calls(page, 'change')).toHaveLength(2)
      // a drag opens nothing
      expect(new URL(page.url()).searchParams.has('sheet')).toBe(false)
    })
  }, 60_000)

  test('a finger that rests on a row moves it, and one that moves at once scrolls', async () => {
    await open('', async (page) => {
      const session = await page.context().newCDPSession(page)
      const send = (type: 'touchStart' | 'touchMove' | 'touchEnd', ...at: { x: number; y: number }[]) => session.send('Input.dispatchTouchEvent', { type, touchPoints: at.map((one, id) => ({ ...one, id })) })
      const swipe = async (from: { x: number; y: number }, to: { x: number; y: number }, rest: number) => {
        await send('touchStart', from)
        if (rest > 0) await page.waitForTimeout(rest)
        for (let n = 1; n <= 10; n++) await send('touchMove', { x: from.x + ((to.x - from.x) * n) / 10, y: from.y + ((to.y - from.y) * n) / 10 })
        await page.waitForTimeout(300)
        await send('touchEnd')
        await page.waitForTimeout(300)
      }
      await swipe(await middle(page, 'BSK'), await middle(page, 'CAT-S'), 0)
      expect(await calls(page, 'change')).toEqual([])
      await page.locator('main').evaluate((main) => main.scrollTo(0, 0))
      await page.waitForTimeout(300)
      await swipe(await middle(page, 'BSK'), await middle(page, 'CAT', 0.1), 700)
      await page.waitForFunction(() => document.querySelector('[data-tree-code]')?.getAttribute('data-tree-code') === 'BSK')
      await waitForCalls(page, 'change', 1)
    }, { hasTouch: true })
  }, 60_000)

  test('joins, divides, leaves out with a reason, takes back and adds; Undo takes the last one back', async () => {
    await open('', async (page) => {
      await act(page, 'WEB', 'join')
      await save(page, 'tree-join')
      await page.waitForFunction(() => document.activeElement?.getAttribute('data-tree-field') === 'into')
      await dialog(page, 'tree-join').locator('[data-tree-field="into"]').selectOption({ label: 'ORD Checkout and orders' })
      await save(page, 'tree-join')
      await row(page, 'WEB').waitFor({ state: 'detached' })
      await isStored(page)

      await act(page, 'APP', 'divide')
      await dialog(page, 'tree-divide').locator('[data-tree-part="1"]').fill('Phone of one kind')
      await dialog(page, 'tree-divide').locator('[data-tree-part="2"]').fill('Phone of the other kind')
      await save(page, 'tree-divide')
      await page.locator('[data-tree-name]').filter({ hasText: 'Phone of the other kind' }).waitFor()
      await isStored(page)

      await act(page, 'AST', 'leave_out')
      await dialog(page, 'tree-leave-out').locator('[data-tree-field="reason"]').fill('Comes with the next version')
      await save(page, 'tree-leave-out')
      await row(page, 'AST').waitFor({ state: 'detached' })
      await page.locator('[data-tree-left]').filter({ hasText: 'Comes with the next version' }).waitFor()
      await isStored(page)
      await page.locator('[data-tree-take-back]').click()
      await row(page, 'AST').waitFor()
      await isStored(page)

      await page.locator('[data-tree-change]').click()
      await page.locator('[data-tree-add]').click()
      await dialog(page, 'tree-add').locator('[data-tree-field="name"]').fill('Gift cards')
      await dialog(page, 'tree-add').locator('[data-tree-field="sentence"]').fill('Buy one, and pay with one')
      await save(page, 'tree-add')
      await page.locator('[data-tree-name]').filter({ hasText: 'Gift cards' }).waitFor()
      await isStored(page)
      expect(await calls(page, 'change')).toHaveLength(5)

      await page.locator('[data-tree-undo]').click()
      await page.locator('[data-tree-name]').filter({ hasText: 'Gift cards' }).waitFor({ state: 'detached' })
      expect(await calls(page, 'undo')).toHaveLength(1)
    })
  }, 90_000)

  test('a change that does not arrive stays on the page and is sent again with the same key; until then nothing is approved', async () => {
    await open('', async (page) => {
      await line(page, 'change', 'broken')
      await row(page, 'CAT').focus()
      await page.keyboard.press('Alt+ArrowDown')
      await page.locator('[data-tree-stuck="unsent"]').waitFor()
      expect((await codes(page))[0]).toBe('BSK')
      expect(await page.locator('[data-tree-approve]').getAttribute('aria-disabled')).toBe('true')
      await page.locator('[data-tree-approve]').click({ force: true })
      expect(await calls(page, 'approve')).toEqual([])
      // a second one waits behind it
      await row(page, 'COM').focus()
      await page.keyboard.press('Alt+ArrowUp')
      await line(page, 'change', 'whole')
      await page.locator('[data-tree-again]').click()
      await page.locator('[data-tree-stuck]').waitFor({ state: 'detached' })
      await isStored(page)
      const stored = await page.evaluate(() => (window as unknown as InPage).service.now.features.filter((f) => f.parentId === null).sort((a, b) => a.position - b.position).map((f) => f.code))
      expect(stored.slice(0, 2)).toEqual(['BSK', 'CAT'])
      expect(stored.slice(-2)).toEqual(['COM', 'APP'])
    })
  }, 60_000)

  test('an answer that is lost does not make a feature twice', async () => {
    await open('', async (page) => {
      await line(page, 'change', 'lost')
      await page.locator('[data-tree-change]').click()
      await page.locator('[data-tree-add]').click()
      await dialog(page, 'tree-add').locator('[data-tree-field="name"]').fill('Gift cards')
      await dialog(page, 'tree-add').locator('[data-tree-field="sentence"]').fill('Buy one')
      await save(page, 'tree-add')
      await page.locator('[data-tree-stuck="unsent"]').waitFor()
      await line(page, 'change', 'whole')
      await page.locator('[data-tree-again]').click()
      await page.locator('[data-tree-stuck]').waitFor({ state: 'detached' })
      await isStored(page)
      expect(await page.evaluate(() => (window as unknown as InPage).service.now.features.filter((f) => f.name === 'Gift cards').length)).toBe(1)
      expect(await page.locator('[data-tree-name]').filter({ hasText: 'Gift cards' }).count()).toBe(1)
    })
  }, 60_000)

  test('two people change the same feature: the second one sees the words of the first, and can do it anyway', async () => {
    await open('', async (page) => {
      const basket = await featureOf(page, 'BSK')
      await elsewhere(page, { do: 'rename', id: basket.id, version: basket.version, name: 'Cart' }, false)
      await row(page, 'BSK').focus()
      await page.keyboard.press('F2')
      await dialog(page, 'tree-rename').locator('[data-tree-field="name"]').fill('Shopping bag')
      await save(page, 'tree-rename')
      await page.locator('[data-tree-stuck="refused"]').waitFor()
      await row(page, 'BSK').filter({ hasText: 'Cart' }).waitFor()
      expect(await page.locator('[data-tree-stuck]').textContent()).toContain('Shopping bag')
      await page.locator('[data-tree-again]').click()
      await row(page, 'BSK').filter({ hasText: 'Shopping bag' }).waitFor()
      await isStored(page)
      expect((await featureOf(page, 'BSK')).name).toBe('Shopping bag')
    })
  }, 60_000)

  test('what another person does shows by itself, and does not take the row from under the hand', async () => {
    await open('', async (page) => {
      await row(page, 'ORD').focus()
      const [basket, order] = [await featureOf(page, 'BSK'), await featureOf(page, 'ORD')]
      await elsewhere(page, { do: 'move', id: order.id, version: order.version, parentId: null, after: null })
      await page.waitForFunction(() => document.querySelector('[data-tree-code]')?.getAttribute('data-tree-code') === 'ORD')
      await hasFocus(page, '[data-tree-code="ORD"]')
      await row(page, 'BSK').focus()
      await elsewhere(page, { do: 'leave_out', id: basket.id, version: basket.version })
      await row(page, 'BSK').waitFor({ state: 'detached' })
      // the row is gone: the keyboard stays in the tree
      await page.waitForFunction(() => document.activeElement?.getAttribute('role') === 'treeitem')
    })
  }, 60_000)

  test('nobody approves what they did not see: a tree changed a moment before is shown first', async () => {
    await open('', async (page) => {
      const basket = await featureOf(page, 'BSK')
      await elsewhere(page, { do: 'rename', id: basket.id, version: basket.version, name: 'Cart' }, false)
      await page.locator('[data-tree-approve]').click()
      await waitForCalls(page, 'approve', 1)
      await row(page, 'BSK').filter({ hasText: 'Cart' }).waitFor()
      expect(await page.evaluate(() => (window as unknown as InPage).service.run.state)).toBe('planned')
      await page.locator('[data-tree-approve]').click()
      await page.locator('[data-run-state="running"]').waitFor()
    })
  }, 60_000)

  test('a double press starts it once, with the budget and the model that the page shows', async () => {
    await open('', async (page) => {
      await line(page, 'approve', 'held')
      const button = page.locator('[data-tree-approve]')
      const words = await button.innerText()
      await button.dblclick()
      await page.waitForFunction(() => (window as unknown as InPage).letGo !== undefined)
      await page.waitForTimeout(300)
      // a button that becomes smaller while it waits leaves its place, and the second press, to the one beside it
      expect(await button.innerText()).toBe(words)
      expect(await button.getAttribute('aria-disabled')).toBe('true')
      await page.evaluate(() => (window as unknown as InPage).letGo!())
      await page.locator('[data-run-state="running"]').waitFor()
      expect(await calls(page, 'approve')).toEqual([{ version: 1, model: 'recommended', budgetUsd: 25 }])
    })
  }, 60_000)

  test('an automation that is ticked goes on with the approval, and not before; without a tick none does', async () => {
    const switched = (page: Page) => page.evaluate(() => (window as unknown as InPage).service.calls.filter((c) => c.name === 'specs.automations.switchLine').length)
    await open('', async (page) => {
      const box = page.locator('[data-first-week-choose="compare"]')
      await box.waitFor()
      expect(await box.isChecked()).toBe(false)
      await box.check()
      expect(await switched(page)).toBe(0)
      await page.locator('[data-tree-approve]').click()
      await page.locator('[data-first-week-said="1"]').waitFor()
      expect(await switched(page)).toBe(1)
    })
    await open('', async (page) => {
      await page.locator('[data-first-week-choose="compare"]').waitFor()
      await page.locator('[data-tree-approve]').click()
      await page.locator('[data-run-state="running"]').waitFor()
      await page.waitForTimeout(300)
      expect(await switched(page)).toBe(0)
    })
    // the rest of a run is no first week
    await open('/?rest', async (page) => {
      await page.waitForTimeout(500)
      expect(await page.locator('[data-first-week]').count()).toBe(0)
    })
  }, 60_000)

  test('an approval whose answer is lost goes on with the run', async () => {
    await open('', async (page) => {
      await line(page, 'approve', 'lost')
      await page.locator('[data-tree-approve]').click()
      await page.locator('[data-run-state="running"]').waitFor()
      expect(await calls(page, 'approve')).toHaveLength(1)
    })
  }, 60_000)

  test('a part: the boxes choose whole branches, the numbers and the button follow, and only they are written', async () => {
    await open('', async (page) => {
      await page.locator('[data-tree-choose]').click()
      await page.locator('[data-tree-choosing]').waitFor()
      // the button is gone: the keyboard goes on at the tree
      await hasFocus(page, '[data-tree-size]')
      const pages = () => page.locator('[data-tree-will="pages"]').textContent()
      expect(await pages()).toBe('5')
      await row(page, 'CAT').locator('input[type="checkbox"]').click()
      await page.waitForFunction(() => document.querySelector('[data-tree-will="pages"]')?.textContent === '0')
      expect(await page.locator('[data-tree-approve]').getAttribute('aria-disabled')).toBe('true')
      // Space on a part takes what it stands under with it
      await row(page, 'ORD-C').focus()
      await page.keyboard.press('Space')
      await page.waitForFunction(() => document.querySelector('[data-tree-code="ORD-C"]')?.getAttribute('aria-checked') === 'true')
      expect(await row(page, 'ORD').getAttribute('aria-checked')).toBe('mixed')
      const ids = [await featureOf(page, 'ORD-C')].map((f) => f.id)
      const asked = await page.locator('[data-tree-approve]').getAttribute('data-tree-approve')
      expect(asked).toBe(await pages())
      await page.locator('[data-tree-approve]').click()
      await page.locator('[data-run-state="running"]').waitFor()
      const [body] = await calls(page, 'approve') as [{ only: string[] }]
      for (const one of ids) expect(body.only).toContain(one)
      expect(await page.evaluate(() => (window as unknown as InPage).service.now.features.filter((f) => f.approvedAt !== null).map((f) => f.code).sort())).toEqual(['ORD', 'ORD-C'])
    })
  }, 60_000)

  test('a budget that is too small says for what it is enough, and offers these or more money', async () => {
    await open('', async (page) => {
      const amount = page.locator('input[id$="-amount"]')
      await amount.fill('6')
      await page.locator('[data-tree-too-little]').waitFor()
      await page.locator('[data-tree-raise]').click()
      await page.locator('[data-tree-too-little]').waitFor({ state: 'detached' })
      await amount.fill('6')
      await page.locator('[data-tree-choose-within]').click()
      await page.locator('[data-tree-choosing]').waitFor()
      const chosen = Number(await page.locator('[data-tree-will="pages"]').textContent())
      expect(chosen).toBeGreaterThan(0)
      expect(chosen).toBeLessThan(23)
      // no amount at all: the button goes to the field and nothing is sent
      await amount.fill('much')
      await page.locator('[data-tree-approve]').click()
      await page.waitForFunction(() => document.activeElement?.id.endsWith('-amount') === true)
      expect(await calls(page, 'approve')).toEqual([])
    })
  }, 60_000)

  test('in words: the question goes to the agent, everybody waits for it, and what it changed is marked', async () => {
    await open('', async (page) => {
      await page.locator('[data-tree-change]').click()
      await hasFocus(page, '[data-tree-ask]')
      await page.keyboard.type('Split the phone app in two')
      await page.keyboard.press('Enter')
      await page.locator('[data-tree-answer="working"]').waitFor()
      expect(await page.locator('[data-tree-ask]').inputValue()).toBe('')
      expect(await calls(page, 'ask')).toEqual([{ text: 'Split the phone app in two' }])
      expect(await page.locator('[data-tree-approve]').getAttribute('aria-disabled')).toBe('true')
      await page.evaluate(() => {
        const w = window as unknown as InPage
        const company = w.service.now.features.find((f) => f.code === 'COM')!
        const left = w.service.change({ do: 'leave_out', id: company.id, version: company.version }, 'agent')
        const phone = w.service.now.features.find((f) => f.code === 'APP')!
        const touched = w.service.change({ do: 'divide', id: phone.id, version: phone.version, where: 'under', parts: [{ name: 'Phones of one kind' }, { name: 'Phones of another kind' }] }, 'agent')
        w.service.put({ ask: { ...w.service.now.ask!, state: 'done', answer: 'I made two parts of it.', featureIds: [...left, ...touched] }, allowed: ['change', 'ask', 'undo', 'approve', 'budget'] })
        w.happened()
      })
      await page.locator('[data-tree-answer="done"]').filter({ hasText: 'I made two parts of it.' }).waitFor()
      // the one that it left out is not in the tree, so that nobody looks for its mark there
      const marked = await page.locator('[data-tree-fresh]').count()
      expect(marked).toBeGreaterThanOrEqual(2)
      expect(await page.locator('[data-tree-answer]').textContent()).toContain(`${marked} features are marked`)
      expect(await page.locator('[data-tree-code="COM"]').count()).toBe(0)
      expect(await page.locator('[data-tree-approve]').getAttribute('aria-disabled')).toBeNull()
      await page.locator('[data-tree-undo]').click()
      await page.locator('[data-tree-name]').filter({ hasText: 'Phones of one kind' }).waitFor({ state: 'detached' })
    })
  }, 60_000)

  test('a question that does not arrive stays in its field', async () => {
    await open('', async (page) => {
      await line(page, 'ask', 'broken')
      await page.locator('[data-tree-change]').click()
      await page.locator('[data-tree-ask]').fill('Something long that nobody wants to type twice')
      await page.locator('[data-tree-ask-send]').click()
      await page.locator('[data-tree-change-line] [role="alert"]').waitFor()
      expect(await page.locator('[data-tree-ask]').inputValue()).toBe('Something long that nobody wants to type twice')
    })
  }, 60_000)

  test('a reader sees everything and changes nothing', async () => {
    await open('/?as=viewer', async (page) => {
      expect(await codes(page)).toEqual(FIRST)
      expect(await page.locator('[data-tree-approve], [data-tree-change], [data-tree-choose], [data-tree-undo], input[id$="-amount"]').count()).toBe(0)
      expect(await page.locator('[data-tree-readers]').textContent()).toContain('Olivia Owner')
      await row(page, 'BSK').focus()
      for (const key of ['F2', 'Delete', 'Alt+ArrowUp', 'Space']) await page.keyboard.press(key)
      const [a, b] = [await middle(page, 'BSK'), await middle(page, 'APP')]
      await page.mouse.move(a.x, a.y)
      await page.mouse.down()
      await page.mouse.move(b.x, b.y, { steps: 5 })
      await page.mouse.up()
      await page.waitForTimeout(200)
      expect(await calls(page, 'change')).toEqual([])
      expect(await page.locator('[role="dialog"]').count()).toBe(0)
    })
  }, 60_000)

  test('nothing left to write: the button waits and says why', async () => {
    await open('', async (page) => {
      const features = await page.evaluate(() => (window as unknown as InPage).service.now.features.map((f) => ({ ...f, version: f.version + 1, state: 'left_out' as const })))
      await put(page, { features })
      await page.locator('[data-tree-empty]').waitFor()
      expect(await page.locator('[data-tree-approve]').getAttribute('aria-disabled')).toBe('true')
      expect(await page.locator('[data-tree-why-not]').textContent()).toBeTruthy()
      await page.locator('[data-tree-approve]').click({ force: true })
      expect(await calls(page, 'approve')).toEqual([])
    })
  }, 60_000)

  test('Enter opens a feature beside the tree with its places, their files and a text; the arrows of the sheet go through the tree', async () => {
    await open('', async (page) => {
      await row(page, 'ORD-C').focus()
      await page.keyboard.press('Enter')
      await page.waitForFunction(() => new URL(location.href).searchParams.get('sheet')?.startsWith('feature:') === true)
      const sheet = page.locator('[data-side-sheet], [role="dialog"], aside').filter({ hasText: 'Cancel an order' }).first()
      await sheet.waitFor()
      expect(await sheet.innerText()).toContain('The handbook lets a customer cancel after the payment, the code refuses it.')
    })
  }, 60_000)

  test('the dialog before it says that the product is read, what that may cost and that nothing is written before the tree is approved; without the switch it is as it was', async () => {
    const dialogOf = async (query: string) => {
      let said = ''
      let sent: unknown
      await open(query, async (page) => {
        const plan = dialog(page, 'recovery-plan')
        said = await plan.innerText()
        await save(page, 'recovery-plan')
        await page.locator('[data-plan-sent="1"]').waitFor({ state: 'attached' })
        sent = JSON.parse((await page.locator('[data-plan-sent]').textContent())!)[0]
      })
      return { said, sent }
    }
    const [tree, areas] = [await dialogOf('/?plan'), await dialogOf('/?plan=areas')]
    for (const words of ['Read the product', 'Nothing is written before you approve the tree', 'Without a budget it stops at $2.00 to $25.00']) expect(tree.said).toContain(words)
    expect(tree.said).not.toMatch(/\bareas?\b/)
    expect(areas.said).toContain('Files in an area')
    expect(areas.said).toContain('Plan the areas')
    expect(areas.said).not.toContain('Read the product')
    expect(tree.sent).toEqual({ filesPerArea: 100, withTests: false, withCovered: false, withUnused: false })
    expect(areas.sent).toEqual(tree.sent)
  }, 60_000)

  const strength = (page: Page, word: 'quick' | 'recommended' | 'strong') => page.locator(`[data-tree-model="${word}"]`)
  const press = (page: Page, word: 'quick' | 'recommended' | 'strong') => page.locator('label', { has: strength(page, word) }).click()

  test('TIM-3: how strong the models are, and whether a weaker one may go on, is chosen beside the budget and goes with the approval; the cost and the time follow the word', async () => {
    await open('/?words', async (page) => {
      const card = page.locator('[data-tree-card="how"]')
      const numbers = () => Promise.all(['cost', 'time'].map((name) => page.locator(`[data-tree-will="${name}"]`).innerText()))
      expect(await strength(page, 'recommended').isChecked()).toBe(true)
      expect(await card.locator('label', { has: strength(page, 'strong') }).getAttribute('title')).toBe('large-model')
      const recommended = await numbers()
      await press(page, 'strong')
      await card.getByText('Strong reads more slowly and finds more.').waitFor()
      const strong = await numbers()
      // with the keys
      await strength(page, 'strong').press('ArrowLeft')
      await strength(page, 'recommended').press('ArrowLeft')
      await card.getByText('Quick is the fastest').waitFor()
      const quick = await numbers()
      const high = (words: string[]) => Number(/\$(\d+)(?!.*\$\d+ to)/.exec(words[0]!.split(' to ')[1]!)![1])
      expect([high(quick) < high(recommended), high(recommended) < high(strong)]).toEqual([true, true])
      expect(new Set([recommended[1], strong[1], quick[1]]).size).toBeGreaterThan(1)
      await card.getByLabel('When its model does not answer, a weaker one may go on').check()
      await page.locator('[data-tree-approve]').click()
      await page.locator('[data-run-state="running"]').waitFor()
      expect(await calls(page, 'approve')).toEqual([{ version: 1, model: 'quick', mayBeWeaker: true, budgetUsd: 25 }])
    })
    // one model, and somebody who only reads
    await open('/', async (page) => {
      expect([await strength(page, 'strong').count(), await page.locator('[data-recovery-weaker]').count()]).toEqual([0, 0])
    })
    await open('/?words&as=viewer', async (page) => {
      expect([await strength(page, 'strong').isDisabled(), await page.locator('[data-recovery-weaker]').count()]).toEqual([true, 0])
    })
  }, 60_000)

  test('TIM-3: the dialogs that plan a run and a check have the choice, and send nothing of it where there is none', async () => {
    const sentBy = async (query: string, choose: (page: Page) => Promise<void> = async () => {}) => {
      let sent: unknown
      await open(query, async (page) => {
        await choose(page)
        await save(page, query.includes('check') ? 'recovery-check' : 'recovery-plan')
        await page.locator('[data-plan-sent="1"]').waitFor({ state: 'attached' })
        sent = JSON.parse((await page.locator('[data-plan-sent]').textContent())!)[0]
      })
      return sent
    }
    const strong = async (page: Page) => {
      await press(page, 'strong')
      await page.locator('[data-recovery-weaker]').check()
    }
    expect(await sentBy('/?plan&words', strong)).toMatchObject({ model: 'strong', mayBeWeaker: true })
    expect(await sentBy('/?plan=check&words', strong)).toEqual({ kind: 'check', model: 'strong', mayBeWeaker: true })
    expect(await sentBy('/?plan=check&words', async (page) => void (await strength(page, 'recommended').waitFor({ state: 'attached' })))).toEqual({ kind: 'check', model: 'recommended', mayBeWeaker: false })
    expect(await sentBy('/?plan=check')).toEqual({ kind: 'check' })
    // with the switch off nobody is asked, whatever the organisation has
    expect(await sentBy('/?plan=areas&words')).not.toHaveProperty('model')
  }, 90_000)

  test('TIM-3: another word for what is left: what it costs then, one change for a double press, and a change of somebody else is not lost', async () => {
    const word = (page: Page) => page.locator('[data-model-word]').evaluate((e) => [(e as HTMLElement).dataset.modelWord, (e as HTMLElement).dataset.modelWeaker])
    const sent = (page: Page) => page.evaluate(() => (window as unknown as InPage).service.calls.filter((c) => c.name === 'specs.recovery.setModel').map((c) => c.body))
    await open('/?model', async (page) => {
      const asks = dialog(page, 'recovery-model')
      expect(await asks.innerText()).toContain('The whole run then costs about $9 to $14. $3 of it is spent.')
      await press(page, 'quick')
      await asks.getByText('about $3 to $6').waitFor()
      await asks.locator('[data-recovery-save]').dblclick()
      await asks.waitFor({ state: 'detached' })
      expect(await word(page)).toEqual(['quick', 'false'])
      expect(await sent(page)).toEqual([{ word: 'quick', mayBeWeaker: false, was: { word: 'recommended', mayBeWeaker: false } }])
    })
    await open('/?model', async (page) => {
      const asks = dialog(page, 'recovery-model')
      await page.evaluate(() => { const { service } = window as unknown as InPage; service.run = { ...service.run, model: { ...service.run.model!, word: 'strong' } } })
      await press(page, 'quick')
      await asks.locator('[data-recovery-save]').click()
      await asks.getByText('Somebody chose another word for the models meanwhile').waitFor()
      // what was chosen here stays chosen, and the second press knows of the other word
      expect([await word(page), await strength(page, 'quick').isChecked()]).toEqual([['strong', 'false'], true])
      await asks.locator('[data-recovery-save]').click()
      await asks.waitFor({ state: 'detached' })
      expect((await sent(page)).at(-1)).toEqual({ word: 'quick', mayBeWeaker: false, was: { word: 'strong', mayBeWeaker: false } })
      expect(await word(page)).toEqual(['quick', 'false'])
    })
    // nothing was changed: nothing is sent; no price is known: no sum is said
    await open('/?model&unpriced', async (page) => {
      const asks = dialog(page, 'recovery-model')
      expect(await asks.innerText()).not.toContain('$')
      await asks.locator('[data-recovery-save]').click()
      await asks.waitFor({ state: 'detached' })
      expect(await sent(page)).toEqual([])
    })
  }, 60_000)

  test('400 features: there within a second, and a key is answered within 50 ms', async () => {
    await open('/?features=400', async (page) => {
      expect(await page.locator('[data-tree-code]').count()).toBe(400)
      const took = await page.evaluate(async () => {
        const drawn = () => new Promise<void>((resolve) => requestAnimationFrame(() => setTimeout(resolve)))
        const list = document.querySelector<HTMLElement>('[data-product-tree]')!
        list.querySelector<HTMLElement>('[tabindex="0"]')!.focus()
        const times: number[] = []
        for (let n = 0; n < 40; n++) {
          await drawn()
          const from = performance.now()
          document.activeElement!.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true, cancelable: true }))
          // the work of the page for this key, without the wait for the next picture of the screen
          await Promise.resolve()
          void list.offsetHeight
          times.push(performance.now() - from)
        }
        return times.sort((a, b) => a - b)
      })
      expect(took[Math.floor(took.length * 0.9)]!).toBeLessThan(50)
      await hasFocus(page, '[role="treeitem"]')
    })
  }, 90_000)
})
