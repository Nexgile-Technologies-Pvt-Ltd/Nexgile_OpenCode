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
import { AREA, main, PHONE, walkHelpDesk } from '../../../agent-console/e2e/support/help-desk.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test as webTest } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { stack } from '../support/stack.ts'
import { byCode, installFromStudio, joinRuntime, pagesOf, trustKey } from './support/by-pages.ts'
import { projectPath } from './support/projects.ts'
import { leaveStudio, openStudio, setGaps } from './support/studio.ts'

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
    const { approveAll, makeKey, testAndAsk, approveAndSign } = pagesOf(org, project)
    await step('Adam, expert', 'reads what the agent may do and read, and approves it', async () => { expect(await approveAll(adam)).toBeGreaterThan(0) })
    await step('Olivia, second person', 'approves what costs money too', async () => { expect(await approveAll(boss)).toBeGreaterThan(0) })

    const [admin, second] = await step('Olivia and Adam, administrators', 'start the Runtime and sign in at the Console', async () => {
      await company.tell('start')
      return [await company.signIn(browser, 'Olivia Owner'), await company.signIn(browser, 'Adam Admin')] as const
    })
    await step('Olivia, administrator', 'makes the key of the company in Studio, and joins the Runtime with a code that they enter on its page', async () => {
      await makeKey(boss)
      await joinRuntime(boss, org.slug, byCode(admin.page, `${world.address}${AREA}`))
    })
    await step('Olivia and Adam, administrators', 'trust the key: one asks, and the other one agrees', async () => {
      await trustKey([admin.page, second.page], `${world.address}${AREA}`)
      await picture(second.page, 'console-studio')
    })

    await step('Adam, expert', 'lets the tests of the project run in the Runtime, and asks for a release', async () => {
      await testAndAsk(adam, 'The first version of the help desk.')
    })
    await step('Olivia, second person', 'reads what the release does and what its tests say, approves it and signs it', async () => {
      await approveAndSign(boss, 'A new device needs a yes of the IT lead. That is right.', async () => {
        await expectNoSeriousViolations(boss)
        await picture(boss, 'studio-release')
      })
    })
    const mia = await step('Mia, employee', 'signs in on a phone', () => company.signIn(browser, 'Mia Member', PHONE))
    await step('Adam, administrator', 'takes the release out of Studio', async () => {
      const { page } = second
      await installFromStudio(page, `${world.address}${AREA}`, 'help-desk 1.0.0')
      await page.getByRole('link', { name: 'See what is different, and activate it' }).click()
      await expect(main(page).getByRole('heading', { level: 1 })).toContainText('1.0.0')
    })
    await walkHelpDesk({ company, step, people: { olivia: admin, adam: second, mia }, isPhone: true })
  } finally {
    await leaveStudio(olivia, org)
  }
})
