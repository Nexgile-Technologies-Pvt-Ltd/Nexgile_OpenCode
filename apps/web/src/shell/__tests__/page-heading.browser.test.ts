/** In Chromium: the heading of a page takes the focus when it comes, but not from what the person opened while the page was on its way (SHL-6). */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import { browserPage } from './fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/page-heading-entry.tsx'))
type Shown = 'page' | 'late' | 'slow' | 'sheet'

/** Who has the focus once the heading is there; `from` had it before, since the page before (`left`) or since this one was asked for. */
async function after(from: string, shown: Shown, left = false): Promise<string> {
  let has = ''
  await fixture.open(async (page) => {
    await page.locator('#button').waitFor()
    await page.locator(`#${from}`).focus()
    if (left) await page.evaluate(() => window.history.pushState(null, '', '/next'))
    await page.evaluate((what) => (window as unknown as { show(what: string): void }).show(what), shown)
    await page.locator('h1').waitFor()
    await page.evaluate(() => new Promise((done) => setTimeout(() => done(null), 200)))
    has = await page.evaluate(() => document.activeElement!.id)
  })
  return has
}

describe.skipIf(fixture.isMissing)('the heading of a page', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  test.each(['page', 'late'] as const)('%s: takes the focus from a button, not from a field, a menu, the agent or the button that it was closed to', async (shown) => {
    expect(await Promise.all(['button', 'field', 'entry', 'drawer', 'agent'].map((from) => after(from, shown)))).toEqual([shown, 'field', 'entry', 'drawer', 'agent'])
  }, 60_000)

  test('it takes the focus from the entry of a menu or the link of an answer that led to it, and from the agent’s button of the page before', async () => {
    expect(await Promise.all(['entry', 'cited', 'agent'].map((from) => after(from, 'late', true)))).toEqual(['late', 'late', 'late'])
  }, 60_000)

  test('the page begins at it also where it had the focus already in place of what went, as on a page that is slow to draw', async () => {
    let marked: unknown
    await fixture.open(async (page) => {
      await page.locator('#button').waitFor()
      await page.evaluate(() => (window as unknown as { show(what: string): void }).show('slow'))
      marked = await page.evaluate(() => [document.activeElement!.id, document.activeElement!.hasAttribute('data-stand-in')])
    })
    expect(marked).toEqual(['slow', false])
  }, 60_000)

  test('it takes the focus inside the sheet that it stands in', async () => {
    expect(await after('row', 'sheet')).toBe('late')
  }, 60_000)

  test('what opens in place of its list has the focus once its answer is there, each time; what the page came with leaves it where it is', async () => {
    const has: string[] = []
    await fixture.open(async (page) => {
      await page.locator('#button').waitFor()
      const now = async (what: string) => has.push(`${what}: ${await page.evaluate(() => document.activeElement!.id || 'nothing')}`)
      const call = (name: 'show' | 'answer', with_?: string) => page.evaluate(([one, what]) => (window as unknown as Record<string, (what?: string) => void>)[one!]!(what), [name, with_])
      await call('show', 'list')
      for (const turn of ['first', 'again']) {
        await page.locator('#link').press('Enter')
        await page.locator('#back').waitFor()
        await now(`${turn}, on its way`)
        await call('answer')
        await now(turn)
        await page.locator('#back').press('Enter')
      }
      await page.locator('#link').press('Enter')
      await page.locator('#field').focus()
      await call('answer')
      await now('who types meanwhile')
      await call('show', 'none')
      await call('show', 'one')
      await page.locator('#button').focus()
      await call('answer')
      await now('came with the page')
    })
    expect(has).toEqual(['first, on its way: nothing', 'first: opened', 'again, on its way: nothing', 'again: opened', 'who types meanwhile: field', 'came with the page: button'])
  }, 60_000)

  test('whoever wrote in a page and goes on leaves the caret there; a new address keeps it for who is typing, and another query for everybody', async () => {
    const has: string[] = []
    await fixture.open(async (page) => {
      const caret = () => page.evaluate(() => document.getSelection()!.anchorNode?.parentElement?.id ?? 'nowhere')
      const go = (path: string) => page.evaluate((to) => (window as unknown as { go(to: string): void }).go(to), path)
      await page.locator('#document').click()
      await go('/one')
      has.push(`typing: ${await caret()}`)
      await page.locator('#button').focus()
      await go('/one?view=list')
      has.push(`another query: ${await caret()}`)
      await go('/two')
      has.push(`another page: ${await caret()}`)
      await page.locator('#document').click()
      await page.locator('#button').focus()
      await page.goBack()
      has.push(`back: ${await caret()}`)
    })
    expect(has).toEqual(['typing: document', 'another query: document', 'another page: nowhere', 'back: nowhere'])
  }, 60_000)
})
