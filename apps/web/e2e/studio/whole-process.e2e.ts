/**
 * From an empty list of projects to a process that works, by four people who never see each other's screen (the goal of Studio's epic, #1401).
 * The Runtime is the real program with a database of its own; the model behind it follows a script, and the finance system is made up.
 *
 * - An expert takes the template for a refund, and lowers on the picture the amount from which a person has to say yes. In the files nothing
 *   but this line is different.
 * - An engineer has the same draft open as code, and gives it its number. The expert sees it.
 * - One press runs the tests in the company's own Runtime. They find what the new limit has broken, and nobody can ask for a release.
 *   The engineer repairs it, and they pass.
 * - The expert asks for the release, and can neither approve nor sign it, also not past the page. A second person approves, an owner signs.
 * - The Runtime gets it, works with it, and asks a person about an amount that the template would have paid back alone.
 */
import { writeFileSync } from 'node:fs'
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { codePath, cursorBehind, filesOf, saved } from './support/code.ts'
import { projectPath } from './support/projects.ts'
import { approveAll, HEAD, releasesPath } from './support/releases.ts'
import { startProgram, type RuntimeProgram } from './support/runtime-program.ts'
import { leaveStudio, openStudio, studioPaths } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
})
test.afterEach(async ({ page, org }) => leaveStudio(page, org))

const EXPERT = 'editor@acme.test', ENGINEER = 'member@acme.test', SECOND = 'admin@acme.test'
const ACTION = 'ontology/actions/book-refund.yaml', AT_THE_LIMIT = 'tests/at-the-limit.yaml'
const need = (page: Page, code: string) => page.locator(`[data-release-part="next"] [data-need="${code}"]`)
const state = (page: Page) => page.locator('article[data-release]')
/** What a page reads again by itself after some seconds, it reads at once when the person comes back to it. */
const comeBack = (page: Page) => page.evaluate(() => window.dispatchEvent(new Event('focus')))

async function windowOf(browser: Browser, email: string, path: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  // approving and signing need a sign-in of the last 15 minutes
  await signInAs(page, email, path, { fresh: true })
  return page
}
/** Writes other words over the line with these. */
async function writeOver(page: Page, file: string, line: string, words: string): Promise<void> {
  await cursorBehind(page, file, line)
  await page.keyboard.press('Shift+Home')
  await page.keyboard.type(words)
}

test('an expert and an engineer build the refund together, test it and release it, and the Runtime works with it', async ({ page, org, addMember, browser }) => {
  test.setTimeout(300_000)
  await addMember(org, EXPERT, 'editor')
  await addMember(org, ENGINEER, 'editor')
  await addMember(org, SECOND, 'admin')
  const expert = await windowOf(browser, EXPERT, studioPaths.home(org.slug))
  let runtime: RuntimeProgram | null = null
  try {
    // ── the expert: from the template to a draft
    await expert.locator('[data-studio-new]').click()
    const dialog = expert.getByRole('dialog', { name: en('studio.projects.new') })
    await dialog.getByLabel(en('studio.projects.title')).fill('Refund a customer')
    await dialog.getByRole('radio', { name: 'Fixed flow', exact: true }).click()
    await expert.keyboard.press('Enter')
    await expect(expert.locator('[data-step="book"]')).toBeVisible()
    const project = { id: /projects\/([0-9a-f-]{36})/.exec(expert.url())![1]! }
    const params = { orgId: org.id, projectId: project.id }
    const template = await filesOf(expert, org, project)

    // ── the engineer opens the same draft as code
    const engineer = await windowOf(browser, ENGINEER, codePath(org, project, HEAD))
    await writeOver(engineer, HEAD, 'version:', 'version: "1.0.0"')

    // ── the expert changes the limit on the picture, and the file has one other line
    await expert.locator('[data-step="book"]').click()
    await expert.locator('[data-open-action="book-refund"]').click()
    const action = expert.locator('[data-thing="actions/book-refund"]')
    const limit = action.locator('[data-field="approval.when"]').getByRole('textbox')
    await expect(limit).toHaveValue('${input.amount} > 500')
    await limit.fill('${input.amount} > 300')
    await limit.press('Tab')
    await expect(expert.locator('[data-project-version="2"]')).toBeVisible()
    const lowered = await filesOf(expert, org, project)
    const wanted = new Map(template.files)
    wanted.set(ACTION, template.files.get(ACTION)!.replace('${input.amount} > 500', '${input.amount} > 300'))
    expect(lowered.files).toEqual(wanted)
    await expert.screenshot({ path: test.info().outputPath('the-limit.png') })

    // ── the engineer saves, although the expert has saved meanwhile, and the expert sees the number
    await engineer.keyboard.press('Control+s')
    await saved(engineer, 3)
    wanted.set(HEAD, template.files.get(HEAD)!.replace('version: "0.1.0"', 'version: "1.0.0"'))
    expect((await filesOf(engineer, org, project)).files).toEqual(wanted)
    await expect(expert.locator('[data-project-version="3"]')).toBeVisible({ timeout: 5_000 })

    // ── the owner makes the key and connects the Runtime of the company
    // A key asks for a sign-in of the last minutes, and the one that the tests share may be older
    await signInAs(page, org.owner.email, releasesPath(org, project, { page: 'key' }), { fresh: true })
    await page.getByLabel('Name of the key').fill('Key of 2027')
    await page.getByRole('button', { name: 'Make the key' }).click()
    const publicKey = test.info().outputPath('public-key.pem')
    writeFileSync(publicKey, await page.locator('[data-signing-key]').first().getByText('-----BEGIN PUBLIC KEY-----').innerText())
    await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
    await page.locator('[data-connect-runtime]').click()
    const connect = page.locator('[data-settings-dialog="studio-connect-runtime"]')
    await connect.getByLabel(en('studio.runtimes.name')).fill('Head office')
    await page.keyboard.press('Enter')
    const [, code] = /^studio pair --code (\S+)$/.exec(await page.locator('[data-told="command"] dd').first().innerText())!
    runtime = startProgram('customer-runtime-program.ts', [stack.api, code!, publicKey])
    await runtime.says('ready')
    await expect(connect.locator('[data-pairing="connected"]')).toBeVisible({ timeout: 10_000 })
    await page.keyboard.press('Escape')

    // ── one press: the tests say what the new limit has broken, and nothing can be released
    await expert.goto(releasesPath(org, project))
    const runs = expert.locator('[data-test-runs]')
    const run = expert.getByRole('button', { name: 'Run the tests' })
    const runThem = async (result: 'passed' | 'failed') => {
      await run.click()
      await expect(runs).toHaveAttribute('data-test-runs', 'running', { timeout: 20_000 })
      await expect(expert.locator(`[data-test-report="${result}"]`)).toBeVisible({ timeout: 120_000 })
    }
    await runThem('failed')
    await expect(expert.locator('[data-not-passed="1"]')).toContainText('Exactly 500 euros needs no second person')
    await expect(need(expert, 'tests')).toHaveAttribute('data-ok', 'false')
    await expect(expert.locator('[data-ask-form]')).toHaveCount(0)
    await expectNoSeriousViolations(expert)
    await expert.screenshot({ path: test.info().outputPath('failed.png'), fullPage: true })
    // nor past the page
    expect(await platformClient(expert.request).call('studio.releases.ask', { params, body: { version: 3, words: 'Please.' } }).then(() => 'done', (err: { code: string }) => err.code)).toBe('conflict')

    // ── the engineer repairs the test in the code: 300 euros is the most that nobody is asked about
    await engineer.goto(codePath(org, project, AT_THE_LIMIT))
    await writeOver(engineer, AT_THE_LIMIT, 'title:', 'title: Exactly 300 euros needs no second person')
    await writeOver(engineer, AT_THE_LIMIT, 'invoices:', 'invoices: [{ id: inv-1, customerId: cus-1, total: "300.00", description: Sofa }]')
    await writeOver(engineer, AT_THE_LIMIT, 'actions:', 'actions: [{ action: book-refund, times: 1, with: { amount: "300.00" } }]')
    await engineer.keyboard.press('Control+s')
    await saved(engineer, 4)
    await comeBack(expert)
    await expect(need(expert, 'tests')).toContainText('There is no test report for these files yet.')

    // ── the people who own the entries of the map approve them, and the tests pass
    const second = await windowOf(browser, SECOND, projectPath(org, project))
    await approveAll(org, project, [second.request, page.request])
    await comeBack(expert)
    await expect(need(expert, 'map')).toHaveAttribute('data-ok', 'true')
    await runThem('passed')
    await expect(need(expert, 'tests')).toHaveAttribute('data-ok', 'true')

    // ── the expert asks, and cannot decide
    await expert.locator('[data-release-words="ask"]').fill('Above 300 euros a person looks at it from now on.')
    await expert.locator('[data-ask-form="real"]').getByRole('button').click()
    await expect(state(expert)).toHaveAttribute('data-state', 'asked')
    const id = (await state(expert).getAttribute('data-release'))!
    await expect(expert.locator('[data-review-form], [data-sign-release]')).toHaveCount(0)
    const release = { params: { ...params, releaseId: id } }
    const { report } = await platformClient(expert.request).call('studio.releases.get', release)
    const { key } = await platformClient(page.request).call('studio.signing.get', { params: { orgId: org.id } })
    const words = 'It is mine, and it is good.'
    for (const { request } of [expert, engineer]) {
      for (const attempt of [
        () => platformClient(request).call('studio.releases.approve', { ...release, body: { words, report: report!.id } }),
        () => platformClient(request).call('studio.releases.sign', { ...release, body: { keyId: key!.id } }),
      ]) expect(await attempt().then(() => 'done', (err: { code: string }) => err.code)).toMatch(/^(?:forbidden|conflict)$/)
    }

    // ── a second person reads what it is and approves it, and an owner signs it
    await second.goto(releasesPath(org, project, { release: id }))
    await expect(second.locator('[data-release-part="report"]')).toContainText('A connected Runtime ran the tests.')
    // nobody signs what is not approved
    await expect(second.locator('[data-sign-release]')).toHaveCount(0)
    await second.locator('[data-release-words="review"]').fill('I read the change and the tests.')
    await second.locator('[data-approve]').click()
    await expect(state(second)).toHaveAttribute('data-state', 'approved')
    await page.goto(releasesPath(org, project, { release: id }))
    await page.locator('[data-sign-release]').click()
    await expect(state(page)).toHaveAttribute('data-state', 'published')

    // ── the Runtime works with it, and asks about an amount that the template would have paid back alone
    const worked = JSON.parse(await runtime.says('worked', 60_000)) as object
    expect(worked).toEqual({ version: '1.0.0', askedAPerson: true, state: 'done', refunds: ['480.00'] })
    await page.goto(`${studioPaths.home(org.slug)}/runtimes`)
    await expect(async () => {
      await comeBack(page)
      await expect(page.locator('[data-runtime-area="finance"]')).toContainText('refund-a-customer 1.0.0', { timeout: 500 })
    }).toPass({ timeout: 30_000 })
    await page.screenshot({ path: test.info().outputPath('works.png'), fullPage: true })
  } finally {
    await runtime?.close()
    for (const context of browser.contexts()) if (context !== page.context()) await context.close()
  }
})
