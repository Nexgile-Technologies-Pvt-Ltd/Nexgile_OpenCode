/**
 * A search or a list that shows only the first of what fits says so (#2520): each of them with more than it shows, and
 * again with exactly so many, where it must say nothing.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { FoundMorePage } from './fixtures/found-more-entry'

const MORE = (count: number) => `The first ${count} are shown. Type more words to find others.`
const fixture = await browserPage(join(import.meta.dir, 'fixtures/found-more-entry.tsx'))

describe.skipIf(fixture.isMissing)('a list that shows only the beginning', () => {
  beforeAll(() => fixture.start(), 60_000)
  afterAll(() => fixture.stop(), 30_000)

  /** Opens `name` where `there` of everything fit. */
  const start = async (page: Page, name: string, there: number) => {
    await page.evaluate((n) => void ((window as unknown as FoundMorePage).there = n), there)
    // the button of the fixture can be under a dialog that is open
    await page.getByRole('button', { name: `Open ${name}`, includeHidden: true }).evaluate((button: HTMLElement) => button.click())
  }
  /** What is said with one more than `shown`, and that nothing is said with exactly so many. */
  const both = async (name: string, shown: number, look: (page: Page) => Promise<unknown>, listed: (page: Page) => Promise<number>, sentence = MORE(shown)) => {
    for (const isMore of [true, false])
      await fixture.open(async (page) => {
        page.setDefaultTimeout(8_000)
        await start(page, name, isMore ? shown + 21 : shown)
        await look(page)
        if (isMore) await page.getByText(sentence).waitFor()
        expect([name, isMore, await listed(page), await page.getByText('Type more words').count()]).toEqual([name, isMore, shown, isMore ? 1 : 0])
      })
  }

  test('the test case that an urgent fix is finished with', () =>
    both('urgent', 20, async (page) => {
      await page.locator('[data-urgent-test="case"]').check()
      await page.getByText('Case 20', { exact: false }).last().waitFor()
    }, (page) => page.locator('main').getByText(/^(TC-\d+ )?Case \d+$/).count()), 60_000)

  test('the test case that proves an item, in the list that it is chosen from', () =>
    both('proof', 50, (page) => page.locator('[data-parity-proof-case] option', { hasText: 'TC-50 ' }).waitFor({ state: 'attached' }), (page) => page.locator('[data-parity-proof-case] option', { hasText: 'TC-' }).count()), 60_000)

  test('the file that replaces another one', () =>
    both('replaced', 9, async (page) => {
      await page.locator('[data-knowledge-state-by-query]').fill('page')
      await page.getByText('Page 9', { exact: true }).waitFor()
      // eight others: the file itself has the name too, and cannot be chosen
    }, async (page) => (await page.locator('main li').count()) + 1, MORE(8)), 60_000)

  test('the page that something is moved below', () =>
    both('move', 50, async (page) => {
      await page.getByRole('searchbox').fill('page')
      await page.getByRole('radio', { name: 'Page 50' }).waitFor()
    }, async (page) => (await page.getByRole('radio').count()) + 1, MORE(49)), 60_000)

  test('the feature or the rule that a rule of the comparison is about: ten of each', () =>
    both('rule', 10, async (page) => {
      await page.locator('[data-runs-item-search]').fill('voucher')
      await page.getByRole('button', { name: 'Vouchers' }).last().waitFor()
    }, async (page) => (await page.getByRole('button', { name: 'Vouchers' }).count()) / 2, MORE(20)), 60_000)

  test('the test that is linked to a line: those that are linked already are not counted', () =>
    both('line', 20, (page) => page.locator('[data-line-link-test="TC-20"]').waitFor(), async (page) => (await page.locator('[data-line-link-test]').count()) + 1, MORE(19)), 60_000)

  test('the documents in which the tree found the words', async () => {
    for (const [there, said] of [[1_200, `200 documents. ${MORE(200)}`], [200, '200 documents.']] as const)
      await fixture.open(async (page) => {
        await start(page, 'tree', there)
        await page.getByText('200 documents').waitFor()
        expect((await page.locator('output').textContent())?.trim()).toBe(said)
      })
  }, 60_000)

  test('what people said and the incidents of an alarm: three, and the number of the others', async () => {
    for (const [there, others] of [[1_240, 'and 1,237 more'], [3, null]] as const)
      await fixture.open(async (page) => {
        for (const [name, third] of [['said', 'Words 3'], ['incidents', 'Incident 3']] as const) {
          await start(page, name, there)
          await page.getByText(third, { exact: false }).first().waitFor()
          expect([name, await page.getByText(/^and .* more$/).allTextContents()]).toEqual([name, others ? [others] : []])
        }
        if (others) expect(await page.getByRole('link', { name: others }).getAttribute('href')).toMatch(/^\/o\/acme\//)
      })
  }, 60_000)

  test('the owners in a request for review: three of a person, five that nobody is known for, and the number of the others', async () => {
    await fixture.open(async (page) => {
      await start(page, 'review', 9)
      const owners = (kind: string, count: number) => Array.from({ length: count }, (_, n) => `@acme/${kind}-${n + 1}`).join(', ')
      await page.locator('[data-review-owns]').waitFor()
      expect(await page.locator('[data-review-owns]').textContent()).toBe(`Owns code of this spec: ${owners('team', 3)}, and 6 more`)
      expect(await page.locator('[data-review-owners-nobody]').textContent()).toStartWith(`${owners('nobody', 5)}, and 4 more also own code of this spec`)
    })
  }, 60_000)

  test('a few choices, and one that brings the others with the focus on the first of them', async () => {
    await fixture.open(async (page) => {
      await start(page, 'choices', 9)
      const models = page.locator('main').getByRole('button')
      const more = page.getByRole('button', { name: '6 more', exact: true })
      await more.focus()
      await page.keyboard.press('Enter')
      await page.getByRole('button', { name: 'Model 9' }).waitFor()
      expect(await models.allTextContents()).toEqual(Array.from({ length: 9 }, (_, n) => `Model ${n + 1}`))
      expect(await page.evaluate(() => document.activeElement?.textContent)).toBe('Model 4')
    })
    await fixture.open(async (page) => {
      await start(page, 'connections', 12)
      await page.getByRole('button', { name: '7 more', exact: true }).click()
      await page.getByText('Use Connection 12', { exact: true }).waitFor()
      expect(await page.getByRole('button', { name: /^Use Connection/ }).count()).toBe(12)
    })
    await fixture.open(async (page) => {
      await start(page, 'choices', 3)
      await page.getByRole('button', { name: 'Model 3' }).waitFor()
      expect(await page.locator('main').getByRole('button').count()).toBe(3)
    })
  }, 60_000)
})
