/**
 * What the people of a company do between a package and its release in the Console, by the pages of Studio and the Console alone. The walks of the companies share it
 * (docs/agents/acceptance.md): each of them comes here with another package.
 */
import type { Locator, Page } from '@playwright/test'
import { settled } from '../../../../agent-console/e2e/support/settled.ts'
import { expect } from '../../support/fixtures.ts'
import { projectPath } from './projects.ts'
import { studioPaths } from './studio.ts'

const main = (page: Page): Locator => page.getByRole('main')
const dialogOf = (page: Page): Locator => page.getByRole('dialog')
export const releaseOn = (page: Page): Locator => page.locator('article[data-release]')

/** The pages of one project. */
export function pagesOf(org: Parameters<typeof projectPath>[0], project: { id: string }) {
  const goTo = async (page: Page, view: string): Promise<void> => { await page.goto(`${projectPath(org, project)}${view && `/${view}`}`) }
  return {
    goTo,
    /** Goes through the map and approves each entry that waits for this person. Answers how many. */
    async approveAll(page: Page): Promise<number> {
      await goTo(page, 'map')
      await expect(page.locator('[data-map-total]')).toBeVisible()
      await page.locator('[data-map-begin]').click()
      for (let count = 0; ; count++) {
        const [entry, start] = [page.locator('[data-map-entry]'), page.locator('[data-map-start]')]
        await expect(entry.or(start).first()).toBeVisible()
        if (await start.isVisible()) return count
        const key = await entry.getAttribute('data-map-entry')
        await page.locator('[data-decide="approve"]').click()
        await expect(page.locator(`[data-map-entry="${key}"]`)).toHaveCount(0)
      }
    },
    async makeKey(page: Page, title = 'Berlin'): Promise<void> {
      await goTo(page, 'releases')
      await page.locator('[data-open-key], [data-no-key] a').first().click()
      await page.locator('[data-key-page]').getByRole('textbox').first().fill(title)
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-key-page="studio"]')).toBeVisible()
    },
    /** Lets a Runtime run the tests of the project, and asks for its release. */
    async testAndAsk(page: Page, words: string): Promise<void> {
      await goTo(page, 'releases')
      await page.locator('[data-run-tests]').getByRole('button').click()
      await expect(page.locator('[data-test-report="passed"]')).toBeVisible({ timeout: 240_000 })
      await page.locator('[data-release-words="ask"]').fill(words)
      await page.locator('[data-ask-form="real"]').getByRole('button').click()
      await expect(releaseOn(page)).toHaveAttribute('data-state', 'asked')
    },
    /** `look`: at the page of the request, before the yes. */
    async approveAndSign(page: Page, words: string, look?: () => Promise<void>): Promise<void> {
      await goTo(page, 'releases')
      await page.locator('[data-open-request] [data-open-release]').click()
      await look?.()
      await page.locator('[data-release-words="review"]').fill(words)
      await page.locator('[data-approve]').click()
      await page.locator('[data-sign-release]').click()
      await expect(releaseOn(page)).toHaveAttribute('data-state', 'published')
    },
  }
}

/** Joins a Runtime with Studio. `enter` gets what the dialog tells, and does with it what somebody does at the Runtime. */
export async function joinRuntime(page: Page, slug: string, enter: (told: Locator) => Promise<void>, title = 'Berlin'): Promise<void> {
  await page.goto(`${studioPaths.home(slug)}/runtimes`)
  await page.locator('[data-connect-runtime]').click()
  const box = page.locator('[data-settings-dialog="studio-connect-runtime"]')
  await box.getByRole('textbox').fill(title)
  await page.keyboard.press('Enter')
  await enter(box)
  await expect(box.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 30_000 })
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-runtime-area="try-out"]')).toBeVisible({ timeout: 45_000 })
}

/** An administrator of the Runtime enters the code on the page "Studio" of their area. `area`: its whole address. */
export const byCode = (console: Page, area: string) => async (told: Locator): Promise<void> => {
  const code = await told.locator('[data-told="code"] dd').first().innerText()
  await console.goto(`${area}/studio`)
  await settled(console)
  await main(console).getByLabel('Code from Studio').fill(code)
  await main(console).getByRole('button', { name: 'Connect', exact: true }).click()
}

/** One administrator asks on the page "Studio" to trust the key of the company, and another one agrees. */
export async function trustKey([first, second]: readonly [Page, Page], area: string, title = 'Berlin'): Promise<void> {
  const ask = main(first).getByRole('button', { name: `Ask to trust it: ${title}` })
  await expect(async () => {
    await first.goto(`${area}/studio`)
    await expect(ask).toBeVisible({ timeout: 3_000 })
  }).toPass({ timeout: 60_000 })
  await settled(first)
  await ask.click()
  await dialogOf(first).getByLabel('Reason, for the record').fill('Our releases come from there')
  await dialogOf(first).getByRole('button', { name: 'Ask now' }).click()
  await expect(dialogOf(first)).toHaveCount(0)
  await second.goto(`${area}/studio`)
  await settled(second)
  await main(second).getByRole('button', { name: `Agree: ${title}` }).click()
  await dialogOf(second).getByLabel('Reason, for the record').fill('I compared the id with the one in Studio')
  await dialogOf(second).getByRole('button', { name: 'Trust it now' }).click()
  await expect(dialogOf(second)).toHaveCount(0)
}

/** Waits until the Console offers the release out of Studio, and installs it. `named`: such as `help-desk 1.0.0`. */
export async function installFromStudio(page: Page, area: string, named: string): Promise<void> {
  const install = page.getByRole('button', { name: `Install ${named} from Studio` })
  await expect(async () => {
    await page.goto(`${area}/releases`)
    await expect(install).toBeVisible({ timeout: 2_000 })
  }).toPass({ timeout: 90_000 })
  await settled(page)
  await install.click()
}
