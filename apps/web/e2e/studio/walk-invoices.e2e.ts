/**
 * Company E of the acceptance (docs/agents/acceptance.md) in Studio: from an empty project to the first invoice that is paid, by the pages only (FIN-2, #2088).
 * What becomes of 50 invoices, and what happens on a bad day, is in apps/agent-console/e2e/walk-invoices.e2e.ts.
 *
 * The Runtime, its tests, the recognition of the scan and the letter are the real thing. The finance system, the archive and the model are made up.
 */
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { mergeTests, type Page } from '@playwright/test'
import { CASES, WALK } from '../../../../infra/acceptance/invoice-papers.ts'
import { packAsFile } from '../../../../packages/agent-spec/src/as-file/index.ts'
import { REPOSITORY, test as companyTest } from '../../../agent-console/e2e/support/company.ts'
import { begin, FINANCE, main, papersOf } from '../../../agent-console/e2e/support/invoice-desk.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test as webTest } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { dialog, give, open } from './support/as-file.ts'
import { projectPath } from './support/projects.ts'
import { leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'

const test = mergeTests(webTest, companyTest)
test.use({ studio: stack.api, actionTimeout: 15_000, invoices: true })

const GAPS = ['flw', 'fil'] as const
const DESK = join(REPOSITORY, 'infra/acceptance/invoices-desk')
/** The process as the expert has it from a colleague: a project as a file. */
function deskAsFile(): Uint8Array {
  const files = readdirSync(DESK, { recursive: true, withFileTypes: true }).filter((entry) => entry.isFile()).map(({ parentPath, name }) => join(parentPath, name))
  const packed = packAsFile(new Map(files.map((file) => [file.slice(DESK.length + 1), new Uint8Array(readFileSync(file))])), 'zip')
  if (!packed.ok) throw new Error(JSON.stringify(packed.problems))
  return packed.file
}

test('company E in Studio: from an empty project to the first invoice that is paid, by the pages only', { tag: '@company' }, async ({ page: olivia, org, addMember, browser, company, step }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  test.setTimeout(12 * 60_000)
  const { world } = company
  await openStudio(olivia.request, org)
  for (const gap of GAPS) await setGaps(olivia.request, org, gap, true)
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
  const drawing = await browser.newPage()
  /** What is in the finance system, without what was there at the start. */
  const inTheBooks = async (): Promise<Array<Record<string, string>>> => (await company.tell('apps', { service: 'sap' })).invoices
  const old = (await inTheBooks()).length
  const booked = async (): Promise<string[][]> => (await inTheBooks()).slice(old).map((one) => [one.SupplierInvoiceIDByInvcgParty!, one.InvoiceGrossAmount!])

  try {
    const adam = await atStudio('admin@acme.test', studioPaths.home(org.slug))
    const project = await step('Adam, expert', 'begins an empty project', async () => {
      await adam.locator('[data-studio-new]').first().click()
      await adam.getByRole('dialog').getByRole('textbox').first().fill('Pay what was ordered and has come')
      await adam.keyboard.press('Enter')
      await adam.waitForURL(/projects\/[0-9a-f-]{36}/)
      return { id: /projects\/([0-9a-f-]{36})/.exec(adam.url())![1]! }
    })
    await step('Adam, expert', 'takes in the process that a colleague has sent as a file, and looks at what it has', async () => {
      await open(adam, 'takeIn')
      await give(adam, 'invoices-desk.zip', deskAsFile())
      await expect(adam.locator('[data-taken-ready]')).toBeVisible()
      await dialog(adam, 'studio-take-in').getByRole('button', { name: en('studio.asFile.take.save') }).click()
      await expect(adam.locator('[data-taken-version="2"]')).toBeVisible()
      await adam.goto(projectPath(org, project))
      await expect(adam.locator('[data-step="book"]')).toBeVisible({ timeout: 30_000 })
      await expectNoSeriousViolations(adam)
      await picture(adam, 'canvas')
    })
    const boss = await atStudio('owner@acme.test', projectPath(org, project))
    const goTo = (page: Page, view: string) => page.goto(`${projectPath(org, project)}${view && `/${view}`}`)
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
    await step('Adam, expert', 'reads each entry of the business map, and approves it', async () => { expect(await approveAll(adam)).toBe(19) })
    await step('Olivia, second person', 'approves what costs money too', async () => { expect(await approveAll(boss)).toBe(2) })

    await step('Olivia, administrator', 'makes the key of the company, starts the Runtime and joins it with Studio', async () => {
      await goTo(boss, 'releases')
      await boss.locator('[data-open-key], [data-no-key] a').first().click()
      await boss.locator('[data-key-page]').getByRole('textbox').first().fill('Berlin')
      await boss.keyboard.press('Enter')
      await expect(boss.locator('[data-key-page="studio"]')).toBeVisible()
      const publicKey = await boss.locator('[data-signing-key]').first().getByText('-----BEGIN PUBLIC KEY-----').innerText()
      await company.tell('start', { publicKey: `${publicKey.trim()}\n` })
      await company.tell('nameTheBot')
      await boss.goto(`${studioPaths.home(org.slug)}/runtimes`)
      await boss.locator('[data-connect-runtime]').click()
      const box = boss.locator('[data-settings-dialog="studio-connect-runtime"]')
      await box.getByRole('textbox').fill('Berlin')
      await boss.keyboard.press('Enter')
      const command = await boss.locator('[data-told="command"] dd').first().innerText()
      const paired = await company.tell('pair', { code: /--code (\S+)$/.exec(command)![1]! })
      expect(paired.exit, paired.said).toBe(0)
      await expect(box.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 30_000 })
      await boss.keyboard.press('Escape')
      await expect(boss.locator('[data-runtime-area="try-out"]')).toBeVisible({ timeout: 45_000 })
    })

    const [scan] = await papersOf(drawing, company, WALK)
    await step('Adam, expert', 'tries the draft with the scan, and answers in the place of everybody who is asked', async () => {
      await goTo(adam, 'try')
      await adam.locator('[data-input-field="mark"]').fill(WALK.mark)
      await adam.locator('[data-files-field="papers"] [data-pick-file]').setInputFiles(scan!)
      await expect(adam.locator('[data-files-field="papers"] [data-given]')).toContainText(scan!.name)
      await adam.locator('[data-start-try]').click()
      const ask = adam.locator('[data-try-ask]')
      await expect(ask).toContainText('Does the supplier agree?', { timeout: 90_000 })
      await picture(adam, 'try')
      await ask.getByRole('radio', { name: 'Yes, pay this sum' }).check()
      await ask.getByRole('button', { name: 'Answer', exact: true }).click()
      await expect(ask).toContainText(/8,736\.98/, { timeout: 60_000 })
      await ask.locator('[data-say-yes]').click()
      await expect(adam.locator('[data-try-result="done"]')).toBeVisible({ timeout: 60_000 })
      await expectNoSeriousViolations(adam)
      await picture(adam, 'tried')
      // a try has a finance system of its own
      expect(await booked()).toEqual([])
    })

    const release = (page: Page) => page.locator('article[data-release]')
    await step('Adam, expert', 'lets the tests of the process run in the Runtime, and asks for a release', async () => {
      await goTo(adam, 'releases')
      await adam.locator('[data-run-tests]').getByRole('button').click()
      await expect(adam.locator('[data-test-report="passed"]')).toBeVisible({ timeout: 240_000 })
      await adam.locator('[data-release-words="ask"]').fill('The first version, tried with a scan.')
      await adam.locator('[data-ask-form="real"]').getByRole('button').click()
      await expect(release(adam)).toHaveAttribute('data-state', 'asked')
    })
    await step('Olivia, second person', 'reads what the release does and what its tests say, approves it and signs it', async () => {
      await goTo(boss, 'releases')
      await boss.locator('[data-open-request] [data-open-release]').click()
      await expect(boss.locator('[data-report-rule="nothing_forbidden"]')).toHaveAttribute('data-outcome', 'held')
      await picture(boss, 'release')
      await boss.locator('[data-release-words="review"]').fill('Above 5,000 euros I am asked. That is right.')
      await boss.locator('[data-approve]').click()
      await boss.locator('[data-sign-release]').click()
      await expect(release(boss)).toHaveAttribute('data-state', 'published')
    })

    const operator = await company.signIn(browser, 'Adam Admin')
    await step('Adam, operator', 'takes the release out of Studio and activates it in the Console', async () => {
      const { page } = operator
      const install = page.getByRole('button', { name: 'Install invoices-desk 0.1.0 from Studio' })
      await expect(async () => {
        await page.goto(`${world.address}${FINANCE}/releases`)
        await expect(install).toBeVisible({ timeout: 2_000 })
      }).toPass({ timeout: 90_000 })
      await install.click()
      await page.getByRole('region', { name: 'All that are installed' }).getByRole('link', { name: /0\.1\.0/ }).first().click()
      const activate = main(page).getByRole('button', { name: 'Activate 0.1.0' })
      await activate.click()
      const box = page.getByRole('dialog')
      await box.getByRole('textbox').first().fill('The first version')
      await box.getByRole('button', { name: 'Activate now' }).click()
      await expect(activate).toHaveCount(0)
    })
    await step('Mia, accounts', 'hands over the first invoice, and it is paid', async () => {
      const [good] = CASES
      const mia = await company.signIn(browser, 'Mia Member')
      const run = await begin(mia, company, good!.mark, await papersOf(drawing, company, good!))
      await expect.poll(async () => (await operator.call('GET', `${FINANCE}/runs/${run}`)).state, { timeout: 90_000 }).toBe('done')
      expect(await booked()).toEqual([[good!.invoice.number, good!.owed]])
      // she reads how it ended. The sums rest on what the finance system says, and her role does not see that
      await expect(main(mia.page)).toContainText('How it ended: It is booked.', { timeout: 30_000 })
      await expect(main(mia.page)).toContainText(`papers: ${good!.invoice.number}.pdf`)
      await picture(mia.page, 'mia')
    })
  } finally {
    await leaveStudio(olivia, org)
  }
})
