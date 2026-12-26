/** What a person confirms about a settled case is what they saw (#1726), in Chromium: today's rule may change while they decide, and one of then may have said more than another. */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'
import type { DecidePage } from './fixtures/decide-entry'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/decide-entry.tsx'))

describe.skipIf(fixture.isMissing)('who was right', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)
  const sent = (page: Page) => page.evaluate(() => (window as unknown as DecidePage).sent)
  const choice = (page: Page, who: string) => page.locator(`[data-who="${who}"], input[value="${who}"]`).first()
  const checked = (page: Page) => page.locator('input[type="radio"]:checked').count()

  test('the rule changed after the person has seen it: nothing is saved, the new answer is there, and they choose again', async () => {
    await fixture.open(async (page) => {
      await choice(page, 'rule').check()
      await page.evaluate(() => (window as unknown as DecidePage).rule(true))
      await page.locator('[data-save-decision]').click()
      await page.getByText('says something else now').waitFor()
      expect(await sent(page)).toMatchObject([{ who: 'rule', right: { allowed: false, reason: 'It is too late.' } }])
      expect(await page.locator('[data-decide-case]').textContent()).toContain('Today’s rule: Allowed: Yes, Reason: It is paid.')
      expect(await checked(page)).toBe(0)
      // a second press without a choice sends nothing
      await page.locator('[data-save-decision]').click()
      expect(await sent(page)).toHaveLength(1)
      await choice(page, 'rule').check()
      await page.locator('[data-save-decision]').click()
      await page.locator('[data-case-state="ready"]').waitFor()
      expect((await sent(page))[1]).toMatchObject({ who: 'rule', right: { allowed: true, reason: 'It is paid.' } })
    })
  }, 60_000)

  test('the page reads the case again while the rule is chosen: the choice goes when it means something else, and stays when not', async () => {
    await fixture.open(async (page) => {
      await choice(page, 'rule').check()
      await page.evaluate(() => (window as unknown as DecidePage).read())
      expect(await checked(page)).toBe(1)
      await page.evaluate(() => { (window as unknown as DecidePage).rule(true); (window as unknown as DecidePage).read() })
      await page.locator('input[type="radio"]:checked').waitFor({ state: 'detached' })
      // the other choices do not depend on the rule
      await choice(page, 'said-1').check()
      await page.evaluate(() => { (window as unknown as DecidePage).rule(false); (window as unknown as DecidePage).read() })
      await page.getByText('Today’s rule: Allowed: No').first().waitFor()
      expect(await checked(page)).toBe(1)
    })
  }, 60_000)

  test('neither: what only one of them has said has a field too, and may stay empty', async () => {
    await fixture.open(async (page) => {
      const [allowed, reason, save] = [page.locator('[data-value-field="allowed"]'), page.locator('[data-value-field="reason"]'), page.locator('[data-save-decision]')]
      await choice(page, 'other').check()
      expect(await page.locator('label[for]').allTextContents()).toEqual(expect.arrayContaining(['Allowed', 'Reason (may stay empty)']))
      await save.click()
      expect([await allowed.getAttribute('aria-invalid'), await sent(page)]).toEqual(['true', []])
      // the reason alone does not say whether it is allowed
      await reason.fill('It is paid')
      await save.click()
      expect([await allowed.getAttribute('aria-invalid'), await reason.getAttribute('aria-invalid'), await sent(page)]).toEqual(['true', null, []])
      await allowed.selectOption('false')
      await save.click()
      await page.locator('[data-case-state="ready"]').waitFor()
      expect(await sent(page)).toMatchObject([{ who: 'other', right: { allowed: false, reason: 'It is paid' } }])
    })
    await fixture.open(async (page) => {
      await choice(page, 'other').check()
      await page.locator('[data-value-field="allowed"]').selectOption('true')
      await page.locator('[data-save-decision]').click()
      await page.locator('[data-case-state="ready"]').waitFor()
      expect((await sent(page))[0]!.right).toEqual({ allowed: true })
    })
  }, 60_000)
})
