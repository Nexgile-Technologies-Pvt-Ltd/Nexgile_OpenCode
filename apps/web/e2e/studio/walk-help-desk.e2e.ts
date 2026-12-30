/**
 * Company F of the acceptance (docs/agents/acceptance.md) from an empty organisation (FIN-1, #2087): somebody takes the ready project "Help desk to talk with" out of the app store, two people
 * approve what it may do, the Runtime tests it, and the signed release goes to the Console, where the IT service gives it to its people. No file is written, and no command is typed: the
 * Runtime is joined with Studio on the page "Studio" of the Console, where two administrators also trust the key.
 *
 * The rest of the way is the one of apps/agent-console/e2e/walk-help-desk.e2e.ts, which begins with a release that is signed already.
 */
import { join } from 'node:path'
import { mergeTests, type Page } from '@playwright/test'
import { test as companyTest } from '../../../agent-console/e2e/support/company.ts'
import { AREA, dialog as dialogOf, main, PHONE, walkHelpDesk } from '../../../agent-console/e2e/support/help-desk.ts'
import { settled } from '../../../agent-console/e2e/support/settled.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test as webTest } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { stack } from '../support/stack.ts'
import { projectPath } from './support/projects.ts'
import { leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'

const test = mergeTests(webTest, companyTest)
test.use({ studio: stack.api, actionTimeout: 20_000, navigationTimeout: 30_000, helpDesk: true })

test('company F in Studio: from an empty organisation to a help desk that people talk with, by the pages only', { tag: '@company' }, async ({ page: olivia, org, addMember, browser, company, step }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.setTimeout(14 * 60_000)
  const { world } = company
  await openStudio(olivia.request, org)
  // what the ready project begins with
  for (const group of ['cht', 'kbs'] as const) await setGaps(olivia.request, org, group, true)
  await addMember(org, 'admin@acme.test', 'admin')
  const atStudio = async (email: string, path: string): Promise<Page> => {
    const page = await (await browser.newContext()).newPage()
    // approving and signing need a sign-in of a moment ago
    await signInAs(page, email, path, { fresh: true })
    return page
  }
  const picture = async (page: Page, name: string): Promise<void> => {
    if (process.env.PICTURES) await page.screenshot({ path: join(process.env.PICTURES, `${name}.png`) })
  }

  try {
    const adam = await atStudio('admin@acme.test', `/o/${org.slug}/studio/store`)
    const project = await step('Adam, expert', 'takes the ready project out of the app store', async () => {
      await adam.locator('[data-store-card]').getByRole('link', { name: 'Help desk to talk with' }).click()
      await adam.locator('[data-store-part="tests"]').waitFor()
      await adam.locator('[data-store-use]').click()
      await adam.getByRole('dialog').getByRole('textbox').first().fill('Help desk')
      await adam.keyboard.press('Enter')
      await adam.waitForURL(/projects\/[0-9a-f-]{36}$/)
      await expect(adam.locator('[data-package-findings]')).toHaveCount(0)
      await picture(adam, 'studio-project')
      return { id: /projects\/([0-9a-f-]{36})/.exec(adam.url())![1]! }
    })
    const boss = await atStudio('owner@acme.test', projectPath(org, project))
    const goTo = (page: Page, view: string) => page.goto(`${projectPath(org, project)}/${view}`)
    /** Goes through the map and approves each entry that waits for this person. */
    const approveAll = async (page: Page): Promise<number> => {
      await goTo(page, 'map')
      await expect(page.locator('[data-map-total]')).toBeVisible()
      await page.locator('[data-map-begin]').click()
      for (let count = 0; ; count++) {
        const entry = page.locator('[data-map-entry]')
        const start = page.locator('[data-map-start]')
        await expect(entry.or(start).first()).toBeVisible()
        if (await start.isVisible()) return count
        const key = await entry.getAttribute('data-map-entry')
        await page.locator('[data-decide="approve"]').click()
        await expect(page.locator(`[data-map-entry="${key}"]`)).toHaveCount(0)
      }
    }
    await step('Adam, expert', 'reads what the agent may do and read, and approves it', async () => { expect(await approveAll(adam)).toBeGreaterThan(0) })
    await step('Olivia, second person', 'approves what costs money too', async () => { expect(await approveAll(boss)).toBeGreaterThan(0) })

    const [admin, second] = await step('Olivia and Adam, administrators', 'start the Runtime and sign in at the Console', async () => {
      await company.tell('start')
      return [await company.signIn(browser, 'Olivia Owner'), await company.signIn(browser, 'Adam Admin')] as const
    })
    await step('Olivia, administrator', 'makes the key of the company in Studio, and joins the Runtime with a code that they enter on its page', async () => {
      await goTo(boss, 'releases')
      await boss.locator('[data-open-key], [data-no-key] a').first().click()
      await boss.locator('[data-key-page]').getByRole('textbox').first().fill('Berlin')
      await boss.keyboard.press('Enter')
      await expect(boss.locator('[data-key-page="studio"]')).toBeVisible()
      await boss.goto(`${studioPaths.home(org.slug)}/runtimes`)
      await boss.locator('[data-connect-runtime]').click()
      const box = boss.locator('[data-settings-dialog="studio-connect-runtime"]')
      await box.getByRole('textbox').fill('Berlin')
      await boss.keyboard.press('Enter')
      const code = await box.locator('[data-told="code"] dd').first().innerText()
      const { page } = admin
      await page.goto(`${world.address}${AREA}/studio`)
      await settled(page)
      await main(page).getByLabel('Code from Studio').fill(code)
      await main(page).getByRole('button', { name: 'Connect', exact: true }).click()
      await expect(box.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 30_000 })
      await boss.keyboard.press('Escape')
      await expect(boss.locator('[data-runtime-area="try-out"]')).toBeVisible({ timeout: 45_000 })
    })
    await step('Olivia and Adam, administrators', 'trust the key: one asks, and the other one agrees', async () => {
      const { page } = admin
      const ask = main(page).getByRole('button', { name: 'Ask to trust it: Berlin' })
      await expect(async () => {
        await page.reload()
        await expect(ask).toBeVisible({ timeout: 3_000 })
      }).toPass({ timeout: 60_000 })
      await settled(page)
      await ask.click()
      await dialogOf(page).getByLabel('Reason, for the record').fill('Our releases come from there')
      await dialogOf(page).getByRole('button', { name: 'Ask now' }).click()
      await expect(dialogOf(page)).toHaveCount(0)
      const other = second.page
      await other.goto(`${world.address}${AREA}/studio`)
      await settled(other)
      await main(other).getByRole('button', { name: 'Agree: Berlin' }).click()
      await dialogOf(other).getByLabel('Reason, for the record').fill('I compared the id with the one in Studio')
      await dialogOf(other).getByRole('button', { name: 'Trust it now' }).click()
      await expect(dialogOf(other)).toHaveCount(0)
      await picture(other, 'console-studio')
    })

    const release = (page: Page) => page.locator('article[data-release]')
    await step('Adam, expert', 'lets the tests of the project run in the Runtime, and asks for a release', async () => {
      await goTo(adam, 'releases')
      await adam.locator('[data-run-tests]').getByRole('button').click()
      await expect(adam.locator('[data-test-report="passed"]')).toBeVisible({ timeout: 240_000 })
      await adam.locator('[data-release-words="ask"]').fill('The first version of the help desk.')
      await adam.locator('[data-ask-form="real"]').getByRole('button').click()
      await expect(release(adam)).toHaveAttribute('data-state', 'asked')
    })
    await step('Olivia, second person', 'reads what the release does and what its tests say, approves it and signs it', async () => {
      await goTo(boss, 'releases')
      await boss.locator('[data-open-request] [data-open-release]').click()
      await expectNoSeriousViolations(boss)
      await picture(boss, 'studio-release')
      await boss.locator('[data-release-words="review"]').fill('A new device needs a yes of the IT lead. That is right.')
      await boss.locator('[data-approve]').click()
      await boss.locator('[data-sign-release]').click()
      await expect(release(boss)).toHaveAttribute('data-state', 'published')
    })
    const mia = await step('Mia, employee', 'signs in on a phone', () => company.signIn(browser, 'Mia Member', PHONE))
    await step('Adam, administrator', 'takes the release out of Studio', async () => {
      const { page } = second
      const install = page.getByRole('button', { name: 'Install help-desk 1.0.0 from Studio' })
      await expect(async () => {
        await page.goto(`${world.address}${AREA}/releases`)
        await expect(install).toBeVisible({ timeout: 2_000 })
      }).toPass({ timeout: 90_000 })
      await settled(page)
      await install.click()
      await page.getByRole('link', { name: 'See what is different, and activate it' }).click()
      await expect(main(page).getByRole('heading', { level: 1 })).toContainText('1.0.0')
    })
    await walkHelpDesk({ company, step, people: { olivia: admin, adam: second, mia }, isPhone: true })
  } finally {
    await leaveStudio(olivia, org)
  }
})
