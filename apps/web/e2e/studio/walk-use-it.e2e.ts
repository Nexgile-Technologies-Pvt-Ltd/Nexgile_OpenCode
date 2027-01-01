/**
 * The whole way of a developer (TLK-3, #2178), with Studio and a real Runtime: from the picture of a workflow in Studio to code that is copied there, to the
 * Console where an administrator makes the key for it, to the answer in a terminal. Then a new release, and what the page says of it. The company is made by
 * support/company.ts. What the page does with made-up Runtimes is tested in use-it.e2e.ts, and the Console's own page in apps/agent-console/e2e/ready-code.e2e.ts.
 */
import { spawn } from 'node:child_process'
import type { Page } from '@playwright/test'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { ADMIN, AUDITOR, EDITOR, FINANCE, foundCompany, openConsole, releaseBuild, tokenOf, type Company } from './support/company.ts'
import { as as withRequest } from './support/releases.ts'
import { leaveStudio, openStudio, setGaps } from './support/studio.ts'

const GROUPS = ['org', 'obs', 'opn', 'saf'] as const
test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of GROUPS) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of GROUPS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const main = (page: Page) => page.getByRole('main')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
/** The example on the page of the Console. */
const codeThere = (page: Page) => main(page).getByLabel('The example in cURL', { exact: true })
/** What somebody has copied, with nothing but the key beside it. When it does not end, everything that it has started is stopped. */
async function inTerminal(text: string, key: string): Promise<string> {
  const shell = spawn('sh', ['-c', text], { env: { PATH: process.env.PATH!, NEXGILE_ACCESS_KEY: key }, detached: true, stdio: ['ignore', 'pipe', 'pipe'] })
  const said: string[] = []
  for (const stream of [shell.stdout, shell.stderr]) stream.on('data', (part: Buffer) => said.push(part.toString()))
  const late = setTimeout(() => process.kill(-shell.pid!, 'SIGKILL'), 60_000)
  await new Promise((done) => shell.once('close', done))
  clearTimeout(late)
  return said.join('')
}

test('from a workflow in Studio to an answer in a terminal, with a key from the Console of the Runtime', async ({ page, org, addMember, browser, browserName, context, consoleGuard }) => {
  test.setTimeout(600_000)
  consoleGuard.allow(/status of 40[34]/)
  if (browserName === 'chromium') await context.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: stack.web })
  await page.setViewportSize({ width: 1440, height: 900 })
  const people = {
    eddie: await addMember(org, EDITOR, 'editor'), mia: await addMember(org, FINANCE, 'editor'), adam: await addMember(org, ADMIN, 'admin'), victor: await addMember(org, AUDITOR, 'viewer'),
  }
  let company: Company | null = null
  try {
    company = await foundCompany(page, org, people)
    const { kiel, project } = company
    const token = await withRequest(FINANCE, (mia) => tokenOf(mia, org, 'Build server'))
    await releaseBuild(page, org, company, { token, version: '1.1.0', number: 411, message: 'Limit of a refund', base: 1 })
    await kiel.tell('install', { package: 'refund' })
    await kiel.tell('settings', { change: [['  contentRules: true\n', '  contentRules: true\n  tellsConsole: true\n'], ['features: [alerts,', 'features: [programs, a2a, files, alerts,']] })

    // the Runtime has told where it is and what programs can use there
    const place = page.locator('[data-use-it-where$=".kiel"]')
    await expect(async () => {
      await page.goto(`/o/${org.slug}/studio/projects/${project.id}/program/workflow/refund?way=wait&in=curl&shell=sh`)
      await expect(place).toBeVisible({ timeout: 5_000 })
      await expect(page.locator('[data-use-it-console]')).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 90_000 })
    await expect(place.locator('option:checked')).toHaveText('Kiel, area kiel, version 1.1.0')
    const example = page.locator('[data-use-it-code]')
    await expect(example).toContainText(`${kiel.address}/api/v1/areas/kiel/workflows/refund/runs`)
    await shot(page, '1-studio')
    // with the values of a real letter
    await page.locator('[data-use-it-own]').click()
    const own = page.getByRole('region', { name: en('studio.useIt.own') })
    const letter = "The chairs of invoice inv-1001 arrived broken. I want my 24.80 euros back. Kim O'Brien, Köln"
    await own.getByRole('textbox', { name: 'customerId' }).fill('cus-1001')
    await own.getByRole('textbox', { name: 'letter', exact: true }).fill(letter)
    await expect(example).toContainText('Köln')
    const copied = (await example.textContent())!
    if (browserName === 'chromium') {
      await page.getByRole('button', { name: en('studio.useIt.copy').replace('{{language}}', 'cURL'), exact: true }).click()
      expect(await page.evaluate(() => navigator.clipboard.readText())).toBe(copied.trimEnd())
    }

    // Adam opens the link, signs in there, and sees the same example of the same workflow
    const href = (await page.locator('[data-use-it-console]').getAttribute('href'))!
    const adam = await openConsole(browser, kiel, 'admin@acme.test')
    adam.setDefaultTimeout(30_000)
    await adam.setViewportSize({ width: 1440, height: 900 })
    await adam.goto(href)
    await expect(adam.getByRole('heading', { level: 1, name: 'Use it from a program' })).toBeVisible()
    await expect(main(adam).getByRole('radio', { name: 'Start and wait', exact: true })).toBeChecked()
    await expect(main(adam).getByRole('radio', { name: 'cURL', exact: true })).toBeChecked()
    const there = (await codeThere(adam).innerText()).trimEnd()
    // only the Console knows that no other package has the name, so Studio says the package
    const values = /\{"input": \{[^}]*\}/
    expect(there.replace(values, '')).toBe(copied.trimEnd().replace('}, "package": "refund"}', '}}').replace(values, ''))

    // the Console takes no press in the first moment of a page
    const made = main(adam).getByText(/^nxp_[A-Za-z0-9_-]{20,}$/)
    await expect(async () => {
      await main(adam).getByRole('button', { name: 'Make it', exact: true }).click({ timeout: 2_000 })
      await expect(made).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    const key = await made.innerText()
    const answered = await inTerminal(copied, key)
    expect(answered).toMatch(/^data: \{.*"type":"run\.finished"/m)
    // the example of the page still holds no key, here and there
    expect(await page.content()).not.toContain(key)

    // over A2A nobody has opened it: Studio says so, and leads to the page on which an administrator does
    await page.locator('[data-use-it-way="a2a"]').click()
    await expect(page.locator('[data-use-it-example="not_open"]')).toContainText(en('studio.useIt.cannot.notOpen.then'))
    const open = (await page.locator('[data-use-it-example="not_open"] [data-use-it-console]').getAttribute('href'))!
    await adam.goto(open)
    await main(adam).getByRole('button', { name: 'Open it for programs' }).click()
    const dialog = adam.getByRole('dialog')
    await dialog.getByLabel('Reason, for the record').fill('The shop asks for it')
    await expect(async () => {
      if (await dialog.isVisible()) await dialog.getByRole('button', { name: 'Open it', exact: true }).click({ timeout: 2_000 })
      await expect(dialog).toHaveCount(0, { timeout: 3_000 })
    }).toPass({ timeout: 30_000 })
    const over = (await codeThere(adam).innerText()).trimEnd()
    // Studio hears of it by itself
    await expect(async () => {
      await page.reload()
      await expect(page.locator('[data-use-it-example="a2a curl"]')).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 90_000 })
    expect((await example.textContent())!.trimEnd()).toBe(over)
    await shot(page, '2-over-a2a')
    await adam.context().close()

    // the next release: whoever looks at the page again has the code for it
    const { version: base } = await platformClient(page.request).call('studio.projects.get', { params: { orgId: org.id, projectId: project.id } })
    await releaseBuild(page, org, company, { token, version: '1.2.0', number: 412, message: 'Another limit', base })
    await kiel.tell('install', { package: 'refund', version: '1.2.0' })
    await expect(async () => {
      await page.reload()
      await expect(place.locator('option:checked')).toHaveText('Kiel, area kiel, version 1.2.0', { timeout: 3_000 })
    }).toPass({ timeout: 90_000 })
    await expect(example).toContainText('/a2a/kiel/refund')

    // the project is private: Victor is not on its list, and hears nothing of it
    await signInAs(page, AUDITOR, `/o/${org.slug}/studio`, { fresh: true })
    await page.goto(`/o/${org.slug}/studio/projects/${project.id}/program/workflow/refund`)
    await expect(main(page).getByRole('heading').first()).toBeVisible()
    await expect(page.locator('[data-use-it-code], [data-use-it-where]')).toHaveCount(0)
    await expect(main(page)).not.toContainText(kiel.address)
  } finally {
    await company?.close()
  }
})
