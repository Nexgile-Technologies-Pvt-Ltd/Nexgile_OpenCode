/**
 * What somebody from outside can be invited to do, in the dialog itself, in Chromium: an Approver is offered only where something is
 * approved. A person who was asked to approve a page that nobody approves looks for a button that is not there.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { en } from '../../__tests__/fixtures'
import { browserPage } from '../../../shell/__tests__/fixtures/browser-page'

const fixture = await browserPage(join(import.meta.dir, 'fixtures/invite-guest-entry.tsx'))
const role = (name: string) => `[data-guest-role-option="${name}"]`
const HINT = '[data-guest-nothing-to-approve]'

const open = async (page: Page, from: string) => {
  await page.locator(`[data-invite-from="${from}"]`).click()
  await page.locator('[data-guest-email]').fill('mara@client.test')
}
/** Sends the invitation and answers what was sent. */
const send = async (page: Page) => {
  await page.locator('[data-invite-guest-send]').click()
  await page.locator('[data-invite-guest-done]').waitFor()
  return page.evaluate(() => (window as unknown as { sent: { role: string }[] }).sent.at(-1))
}
const willSee = (page: Page) => page.locator('[data-guest-will-see]').innerText()

describe.skipIf(fixture.isMissing)('whom to invite as an Approver', () => {
  beforeAll(fixture.start, 120_000)
  afterAll(fixture.stop, 30_000)

  test('the requirements of a spec: an Approver, as chosen beforehand', async () => {
    await fixture.open(async (page) => {
      await open(page, 'requirements')
      expect(await page.locator(role('approver')).isChecked()).toBe(true)
      expect(await page.locator(HINT).count()).toBe(0)
      expect(await willSee(page)).toContain('comment and approve')
      expect(await send(page)).toMatchObject({ role: 'approver' })
    })
  }, 60_000)

  test('a page of the product: a Commenter, and a sentence says why there is no Approver', async () => {
    await fixture.open(async (page) => {
      for (const from of ['product', 'feature']) {
        await open(page, from)
        expect([await page.locator(role('approver')).isDisabled(), await page.locator(role('approver')).isChecked(), await page.locator(role('commenter')).isChecked()]).toEqual([true, false, true])
        expect(await page.locator(HINT).innerText()).toBe(en('specs.guests.invite.nothingToApprove'))
        // whoever hears the page hears the reason with the choice
        expect(await page.locator(role('approver')).getAttribute('aria-describedby')).toBe(await page.locator(HINT).getAttribute('id'))
        expect(await willSee(page)).not.toContain('approve')
        expect(await send(page)).toMatchObject({ role: 'commenter' })
        await page.locator('[data-invite-guest-done]').click()
      }
    })
  }, 60_000)

  test('an API contract: no Approver of it alone, but one of the whole specification', async () => {
    await fixture.open(async (page) => {
      await open(page, 'contract')
      expect(await page.locator(role('approver')).isDisabled()).toBe(true)
      await page.locator('[data-guest-scope-option="spec"]').click()
      // what the dialog had chosen beforehand counts again as soon as it means something
      expect([await page.locator(role('approver')).isDisabled(), await page.locator(role('approver')).isChecked(), await page.locator(HINT).count()]).toEqual([false, true, 0])
      await page.locator('[data-guest-scope-option="document"]').click()
      expect(await page.locator(role('commenter')).isChecked()).toBe(true)
      await page.locator(role('viewer')).click()
      await page.locator('[data-guest-scope-option="spec"]').click()
      // what the person chose stays
      expect(await page.locator(role('viewer')).isChecked()).toBe(true)
      expect(await send(page)).toMatchObject({ role: 'viewer', specId: expect.any(String) })
    })
  }, 60_000)

  test('some documents of a specification: an Approver as long as one of them is approved', async () => {
    await fixture.open(async (page) => {
      await open(page, 'project')
      // nothing is chosen yet, so nothing speaks against an Approver
      expect([await page.locator(role('approver')).isChecked(), await page.locator(HINT).count()]).toEqual([true, 0])
      await page.locator('[data-guest-spec]').selectOption({ index: 1 })
      expect(await page.locator(role('approver')).isChecked()).toBe(true)
      await page.locator('[data-guest-scope-option="documents"]').click()
      const boxes = page.locator('[data-guest-document]')
      await boxes.nth(2).check()
      expect([await page.locator(role('approver')).isDisabled(), await page.locator(role('commenter')).isChecked()]).toEqual([true, true])
      await boxes.nth(1).check()
      expect([await page.locator(role('approver')).isDisabled(), await page.locator(role('approver')).isChecked()]).toEqual([false, true])
      expect(await send(page)).toMatchObject({ role: 'approver', documentIds: [expect.any(String), expect.any(String)] })
    })
  }, 60_000)
})
