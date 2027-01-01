/**
 * Company G of the acceptance (docs/agents/acceptance.md), a shop for lamps in its first week (END-1, #2211). Its organisation is new. Somebody tells Studio's assistant what customers ask,
 * takes the draft, a ready skill and what reaches Excel and Google Docs, tries it and releases it. In the Console the administrators connect the systems and put three knowledge bases
 * behind one search. A customer without an account asks on the website, proves whose order it is, and is handed over to an employee, who works on with an agent of their own: a chart beside
 * the chat, three files, and one action after their yes.
 *
 * No file is written by hand, and no command is typed. Every part of Studio and of the area that needs no program of its own is on. With `NEXGILE_E2E_ONLY_GUIDE_PARTS=1` only those are on
 * that the guide names in "Before you begin".
 */
import { mergeTests, type Locator, type Page } from '@playwright/test'
import { test as companyTest } from '../../../agent-console/e2e/support/company.ts'
import { walkFirstWeek } from '../../../agent-console/e2e/support/first-week.ts'
import { guidePicture } from '../../../agent-console/e2e/support/guide-picture.ts'
import { GUIDE_GROUPS, ONLY_GUIDE_PARTS } from '../../../../infra/acceptance/first-week-parts.ts'
import { expect, signInAs, test as webTest } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { stack } from '../support/stack.ts'
import { byCode, joinRuntime, pagesOf, trustKey } from './support/by-pages.ts'
import { lampAssistant, TAKEN, WORDS } from './support/lamp-desk.ts'
import { shareModel } from './support/model.ts'
import { projectPath } from './support/projects.ts'
import { GROUPS, leaveStudio, openStudio, studioPaths } from './support/studio.ts'

const test = mergeTests(webTest, companyTest)
test.use({ studio: stack.api, actionTimeout: 20_000, navigationTimeout: 30_000, lampShop: true })

/** The first answer of an organisation waits until its workspace has started. */
const FIRST_ANSWER = 180_000

test('company G: the first week of a shop, from an empty organisation to a customer, an employee and their agents', { tag: '@company' }, async ({ page: olivia, org, addMember, scriptedModel, consoleGuard, browser, company, step }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(20 * 60_000)
  // Docker adds and removes the networks of runners while the page loads (support/workspace.ts)
  consoleGuard.allow('net::ERR_NETWORK_CHANGED')
  const words = WORDS.en
  const { csrfToken } = (await (await olivia.request.get(`${stack.web}/api/v1/me`)).json()) as { csrfToken: string }
  const named = await olivia.request.patch(`${stack.web}/api/v1/orgs/${org.id}`, { headers: { origin: stack.web, 'x-csrf-token': csrfToken }, data: { name: 'Lampenhaus' } })
  expect(named.status()).toBe(200)
  await openStudio(olivia.request, org, { every: true, without: ONLY_GUIDE_PARTS ? GROUPS.filter((group) => !GUIDE_GROUPS.includes(group)) : [] })
  try {
    await shareModel(olivia.request, org, await scriptedModel(lampAssistant('en')))
    await addMember(org, 'admin@acme.test', 'admin')
    const atStudio = async (email: string, path: string): Promise<Page> => {
      const page = await (await browser.newContext()).newPage()
      // approving and signing need a sign-in of a moment ago
      await signInAs(page, email, path, { fresh: true })
      return page
    }
    const adam = await step('Adam, expert', 'signs in at Studio, where nobody has made anything yet', () => atStudio('admin@acme.test', studioPaths.home(org.slug)))
    const goTo = async (page: Page, place: string) => { await page.goto(`${projectPath(org, project)}/${place}`) }

    const project = await step('Adam, expert', 'says in his own words what customers ask, and takes the draft of the assistant', async () => {
      await adam.getByRole('link', { name: 'Begin with a procedure' }).click()
      await adam.getByRole('textbox').fill(words.first)
      await adam.getByRole('button', { name: 'Draft the agent' }).click()
      await expect(adam.getByText(words.firstBuilt).first()).toBeVisible({ timeout: FIRST_ANSWER })
      await adam.getByRole('button', { name: 'Take it into the project' }).click()
      await adam.getByRole('link', { name: 'Look at the picture' }).click()
      await expect(adam.getByRole('button', { name: 'All parts' })).toBeVisible()
      return { id: /projects\/([^/?]+)/.exec(adam.url())![1]! }
    })
    await step('Adam, expert', 'takes what reaches Excel and Google Docs out of the ready connections', async () => {
      const take = async (words: string, action: string, title: string, form?: (dialog: Locator) => Promise<void>) => {
        await adam.getByRole('button', { name: 'All parts' }).click()
        await adam.getByRole('button', { name: 'Ready connections' }).click()
        const dialog = adam.getByRole('dialog')
        await dialog.getByRole('searchbox').or(dialog.getByRole('textbox')).first().fill(words)
        await dialog.getByText(action, { exact: true }).first().click()
        await dialog.locator('[data-ready-title]').fill(title)
        await form?.(dialog)
        if (form) await guidePicture(adam, 'week-2-ready')
        await dialog.getByRole('button', { name: 'Add to the project' }).click()
        await expect(dialog).toHaveCount(0)
      }
      await take('read an excel file', 'Read rows of a workbook', TAKEN.rows, async (dialog) => { await dialog.getByRole('checkbox', { name: 'From this row on' }).check() })
      await take('add text to a google document', 'Insert text', TAKEN.insert, async (dialog) => { await dialog.getByLabel('Whose account').selectOption({ label: 'Each person their own' }) })
      await take('find words in a google document', 'Find in a document', TAKEN.find)
    })
    await step('Adam, expert', 'takes a ready skill into the project', async () => {
      await adam.getByRole('button', { name: 'Project', exact: true }).click()
      await adam.getByRole('menuitem', { name: 'Skills' }).click()
      await adam.getByRole('dialog').getByRole('link', { name: 'Look at the ready skills' }).click()
      await adam.locator(`[data-ready-skill="${TAKEN.skill}"]`).click()
      await adam.locator(`[data-ready-detail="${TAKEN.skill}"][data-ready] [data-ready-take]`).click()
      const dialog = adam.getByRole('dialog')
      // the project that he came out of is chosen
      await expect(dialog.locator(`[data-take-project="${project.id}"]`)).toBeChecked()
      await dialog.locator('[data-take-send]').click()
      await dialog.getByRole('link', { name: 'Open the project' }).click()
    })
    await step('Adam, expert', 'asks the assistant for a second agent, for the desk, that uses what he has taken', async () => {
      await adam.getByRole('link', { name: 'Assistant' }).first().click()
      await adam.getByRole('textbox').fill(words.second)
      await adam.getByRole('button', { name: 'Send' }).click()
      await expect(adam.getByText(words.secondBuilt).first()).toBeVisible({ timeout: FIRST_ANSWER })
    })
    await step('Adam, expert', 'takes the second draft too, and nothing is left to repair', async () => {
      await adam.getByRole('button', { name: 'Take it into the project' }).click()
      await adam.getByRole('link', { name: 'Look at the picture' }).click()
      await expect(adam.getByRole('button', { name: 'All parts' })).toBeVisible()
      await expect(adam.locator('[data-package-findings]')).toHaveCount(0)
      await guidePicture(adam, 'week-1-picture', { width: 1440, height: 900 })
    })
    const boss = await atStudio('owner@acme.test', projectPath(org, project))
    const { approveAll, makeKey, testAndAsk, approveAndSign } = pagesOf(org, project)
    await step('Adam, expert', 'reads what the two agents may do and read, and approves it', async () => { expect(await approveAll(adam)).toBeGreaterThan(5) })
    await step('Olivia, second person', 'approves what writes into a document of the company', async () => { expect(await approveAll(boss)).toBe(1) })

    const service = `${company.world.address}/areas/service`
    const [first, second] = await step('Olivia and Adam, administrators', 'start the Runtime, join it with Studio by a code on its page, and trust the key of the company together', async () => {
      await company.tell('start')
      const both = [await company.signIn(browser, 'Olivia Owner'), await company.signIn(browser, 'Adam Admin')] as const
      await makeKey(boss)
      await joinRuntime(boss, org.slug, byCode(both[0].page, service))
      await trustKey([both[0].page, both[1].page], service)
      return both
    })
    await step('Adam, expert', 'lets the tests of both agents run in the Runtime, and asks for a release', () => testAndAsk(adam, 'The first version: help on our website, and an agent for the desk.'))
    await step('Olivia, second person', 'reads what the release does and what its tests say, approves it and signs it', () => approveAndSign(boss, 'Visitors only read. The minutes need a yes each time.', () => guidePicture(boss, 'week-3-release', { width: 1280, height: 1000 })))
    await walkFirstWeek({ company, browser, step, olivia: first, adam: second })
  } finally {
    await leaveStudio(olivia, org)
  }
})
