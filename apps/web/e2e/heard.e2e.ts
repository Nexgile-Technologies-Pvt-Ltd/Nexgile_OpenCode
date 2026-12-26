/**
 * The settings and Specs for a person who only hears them (#1674): what became of a press is read out once, and a place for messages is there
 * for a screen reader before its first words, without taking any space. The same in Studio: `studio/heard.e2e.ts`. What a screen reader
 * says then: `by-ear/pages.e2e.ts`.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/fixtures.ts'
import { en } from './support/session-checks.ts'
import { createProject, specsPaths, test as specs } from './specs/support/specs-fixtures.ts'

/** What is read out from now on, one sentence after the other (src/shell/voice.ts). */
const readOut = async (page: Page): Promise<() => Promise<string[]>> => {
  await page.evaluate(() => {
    const said: string[] = ((window as unknown as { said: string[] }).said = [])
    const voice = document.querySelector<HTMLElement>('[data-voice]')!
    new MutationObserver(() => void (voice.dataset.voice && said.push(voice.dataset.voice))).observe(voice, { attributes: true })
  })
  return () => page.evaluate(() => (window as unknown as { said: string[] }).said)
}

test('a setting that is saved is read out once, and again after the next press', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}/settings/general`)
  const zone = page.locator('form[data-org-time-zone]')
  const words = en('web.settings.general.timeZone.saved')
  await expect(zone).toBeVisible()
  const heard = await readOut(page)
  for (const [at, value] of ['Asia/Kolkata', 'Europe/Berlin'].entries()) {
    await zone.locator('select').selectOption(value)
    await zone.locator('button[type="submit"]').press('Enter')
    await expect(zone.getByRole('status')).toHaveText(words)
    await expect.poll(heard).toEqual(Array(at + 1).fill(words))
  }
  // not by the browser too
  await expect(zone.getByRole('status')).toHaveAttribute('aria-live', 'off')
})

specs('a place for messages in a dialog is there before its first words, and takes no space', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { page } = team.owner
  const project = await createProject(team, { name: 'Refunds', key: 'REF' })
  await page.goto(specsPaths.settings(team.orgSlug, project.key, 'approvals'))
  await page.locator('[data-approval-template-new]').click()
  const dialog = page.getByRole('dialog')
  // `getByRole` finds only what a screen reader can find
  const place = dialog.getByRole('status').and(page.locator('[data-policy-unfinished]'))
  await expect(place).toBeEmpty()
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 })
    const heights = await place.evaluate((it) => {
      const box = it.parentElement!
      const before = [box.scrollHeight, box.scrollWidth]
      it.style.display = 'none'
      const without = [box.scrollHeight, box.scrollWidth]
      it.style.display = ''
      return { before, without }
    })
    expect(heights.before).toEqual(heights.without)
  }
  // a step without a name, and then the rule of another document
  await dialog.locator('[data-policy-use-steps]').click()
  await dialog.locator('[data-policy-scope]').selectOption('design')
  await expect(place).toHaveText(en('specs.approvals.policy.unfinished', { scope: en('specs.approvals.policy.scopeAll') }))
  await expect(place).toBeVisible()
})
