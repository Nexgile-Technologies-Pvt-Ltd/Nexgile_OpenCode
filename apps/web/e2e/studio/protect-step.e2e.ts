/** A step that encrypts, decrypts, signs or checks a signature (STP-1), made by hand on the canvas and tried there with made-up keys. */
import { readFile } from 'node:fs/promises'
import type { Locator, Page } from '@playwright/test'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { loseAnswers } from './support/lost-answers.ts'
import { example, makeProject, projectPath, type TextFile } from './support/projects.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})
const FLOW = 'workflows/take-receipt.yaml'
const WHOLE = example('salaries')
/** Before somebody has built the step: the signature of the receipt is checked, and nobody opens it. */
const WITHOUT: TextFile[] = WHOLE.filter(({ path }) => !path.startsWith('tests/')).map((file) => (file.path !== FLOW ? file : { ...file, content: file.content.replace(/ {2}- id: open\n[\s\S]*?(?= {2}- \{ id: booked)/, '').replace(/\noutput:\n[\s\S]*$/, '\n') }))
const label = (name: string) => en(`studio.form.label.protect_${name}`)
const card = (page: Page, id: string) => page.locator(`[data-step="${id}"]`)
const formOf = (page: Page, id: string) => page.locator(`[data-step-form][data-step-details="${id}"]`)
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const codeOf = async (page: Page, org: StudioOrg, project: { id: string }, path = FLOW) => (await filesOf(page, org, project)).files.get(path)!
const three = (form: Locator) => [form.locator('[data-protect-do]'), form.locator('[data-protect-way]'), form.locator('[data-protect-key]')] as const
const came = (form: Locator) => form.locator('[data-try-came]')

test('a person builds "open the receipt" in three choices, says what agents may read, and tries it with a made-up key', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Receipts', WITHOUT)
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto(projectPath(org, project, { workflow: 'take-receipt' }))
  await page.locator('[data-insert="after:refused"]').click({ timeout: 60_000 })
  const fresh = page.locator('[data-new-step]')
  await fresh.getByText(en('studio.canvas.kind.protect'), { exact: true }).click()
  await fresh.locator('[data-new-step-title]').fill('Open the receipt')
  await fresh.locator('[data-add-step]').click()
  const form = formOf(page, 'open-the-receipt')
  const [does, way, key] = three(form)
  await expect(form.locator('[data-try-protect]')).toHaveAttribute('data-try-protect', 'not-ready')
  await expect(form).toContainText(en('studio.protect.try.notReady'))
  // a step that is a second old is not told off in words of the files: what is still open is only marked
  for (const choice of [does, way, form.locator('[data-protect-form]').getByLabel(label('key'), { exact: true })]) {
    await expect(choice).toHaveAccessibleDescription(new RegExp(en('studio.form.isMissing')))
    await expect(choice).not.toHaveAttribute('aria-invalid', 'true')
  }
  await expect(form.locator('[data-protect-form]')).not.toContainText('Write one of')

  await does.selectOption('decrypt')
  // what cannot open anything is not offered for it
  await expect(way.locator('option:not([disabled])')).toHaveText(['aes-256-gcm', 'rsa-oaep-256', 'openpgp'].map((one) => en(`studio.form.choice.way_${one}`)))
  await way.selectOption('aes-256-gcm')
  // the package names a key already, for the signature. A new one is written down, and nobody asks for the key itself
  await expect(form).toContainText(en('studio.protect.key.about'))
  if (await form.locator('[data-protect-new-key]').count() === 0) await key.selectOption({ label: en('studio.protect.key.other') })
  await form.locator('[data-protect-new-key] input').fill('bank-box')
  await page.keyboard.press('Enter')
  await expect(key).toHaveValue('bank-box')
  const value = form.getByRole('textbox', { name: label('value'), exact: true })
  await value.fill('${input.receipt}')
  await page.keyboard.press('Tab')
  await expect(form.locator('[data-field-problem]')).toHaveCount(0)

  // an agent reads nothing of it until somebody says so
  const reads = form.locator('[data-protect-reads]')
  await expect(reads).toContainText(en('studio.protect.read.about'))
  const all = reads.getByRole('button', { name: en('studio.protect.read.wholeText'), exact: true })
  await expect(all).toHaveAttribute('aria-pressed', 'false')
  await all.click()
  await expect(all).toHaveAttribute('aria-pressed', 'true')
  await isSaved(page)
  expect(await codeOf(page, org, project)).toMatch(/kind: protect\n {4}do: decrypt\n {4}way: aes-256-gcm\n {4}key: bank-box\n {4}value: \$\{input\.receipt\}\n[\s\S]*agents_may_read: true\n/)
  await all.click()
  await expect(all).toHaveAttribute('aria-pressed', 'false')
  await isSaved(page)
  expect(await codeOf(page, org, project)).not.toContain('agents_may_read')
  await expect(card(page, 'open-the-receipt')).toContainText('bank-box')

  // there and back with a key that nobody has
  const text = form.locator('[data-try-field="text"]')
  await text.fill('Receipt 4711 of March')
  await form.locator('[data-try-go]').click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'good')
  await expect(came(form)).toContainText('Receipt 4711 of March')
  await expect(came(form)).toContainText(en('studio.protect.try.opened'))
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
  await page.screenshot({ path: test.info().outputPath('step.png') })

  // what a partner made with the made-up key is opened too, and a changed letter is refused in words
  await form.locator('[data-try-made] summary').click()
  const made = (await form.locator('[data-try-made] p').first().textContent())!.trim()
  expect(made).not.toContain('4711')
  await form.locator('[data-try-from="there"]').check()
  // an old answer does not stand beside a new question. The keys hold for every one
  await expect(came(form)).toHaveCount(0)
  await expect(form.locator('[data-try-keys]')).toHaveCount(1)
  const theirs = form.locator('[data-try-field="theirs"]')
  await theirs.fill(made)
  await form.locator('[data-try-go]').click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'good')
  await expect(came(form)).toContainText('Receipt 4711 of March')
  const at = 30
  await theirs.fill(`${made.slice(0, at)}${made[at] === 'A' ? 'B' : 'A'}${made.slice(at + 1)}`)
  await form.locator('[data-try-go]').click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'problem')
  await expect(came(form)).not.toContainText('4711')
  // nothing that was tried stands in the project
  await isSaved(page)
  for (const [, content] of (await filesOf(page, org, project)).files) expect(content).not.toMatch(/4711/)
})

test('a whole file with a key pair of OpenPGP: locked, opened and downloaded, and an own file as well', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Salaries', WHOLE)
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto(projectPath(org, project, { workflow: 'take-salaries', step: 'for-bank' }))
  const form = formOf(page, 'for-bank')
  const [does, way, key] = three(form)
  await expect(does).toHaveValue('encrypt', { timeout: 60_000 })
  await expect(way).toHaveValue('openpgp')
  await expect(key).toHaveValue('bank-pgp')
  // who encrypts opens nothing, so there is nothing that an agent could read
  await expect(form.locator('[data-protect-reads]')).toHaveCount(0)
  await form.locator('[data-try-choose="file"]').setInputFiles({ name: 'march.csv', mimeType: 'text/csv', buffer: Buffer.from('number;net\n4711;5254,35\n') })
  await expect(form.locator('[data-try-file="file"]')).toHaveText('march.csv')
  await form.locator('[data-try-go]').click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'good', { timeout: 30_000 })
  await expect(came(form)).toContainText('march.csv')
  await expect(came(form)).toContainText(en('studio.protect.try.openedAgain'))
  const [download] = await Promise.all([page.waitForEvent('download'), form.locator('[data-try-download]').click()])
  expect(download.suggestedFilename()).toBe('march.csv.pgp')
  const locked = await readFile(await savedAt(download))
  expect(locked.length).toBeGreaterThan(200)
  expect(locked.includes('5254,35')).toBe(false)
  // the partner gets the made-up keys, each with the half that it is
  await form.locator('[data-try-keys] summary').click()
  await expect(form.locator('[data-try-key]').first()).toContainText('BEGIN PGP')
  // a long key scrolls in its own frame, with the keyboard too
  await form.getByRole('region', { name: 'bank-pgp', exact: true }).focus()
  await page.keyboard.press('End')
  await expect.poll(() => form.getByRole('region', { name: 'bank-pgp', exact: true }).evaluate((frame) => frame.scrollTop)).toBeGreaterThan(0)
  await expectNoSeriousViolations(page)
  // a file that nobody can try here is refused before it is sent
  await form.locator('[data-try-choose="file"]').setInputFiles({ name: 'huge.csv', mimeType: 'text/csv', buffer: Buffer.alloc(3 * 1024 * 1024, 'a') })
  await expect(form).toContainText('“huge.csv” is too large to try.')
  await expect(form.locator('[data-try-file="file"]')).toHaveText('march.csv')
})

test('the program of a partner gets the made-up key before anything was tried', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Salaries', WHOLE)
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto(projectPath(org, project, { workflow: 'take-receipt', step: 'open' }))
  const form = formOf(page, 'open')
  await form.locator('[data-try-from="there"]').check({ timeout: 60_000 })
  await form.locator('[data-try-keys] summary').click()
  await expect(form.locator('[data-try-key]').first()).toContainText(/[0-9a-f]{64}/)
  await expect(came(form)).toHaveCount(0)
})

test('when the made-up key for a partner does not come, the page says so, and brings it with a press', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED/)
  const project = await makeProject(page.request, org, 'Salaries', WHOLE)
  await page.goto(projectPath(org, project, { workflow: 'take-receipt', step: 'open' }))
  const form = formOf(page, 'open')
  const lost = await loseAnswers(page, /\/protect\/try$/)
  await form.locator('[data-try-from="there"]').check({ timeout: 60_000 })
  await expect(form.getByRole('alert')).toContainText(en('cloud.common.offline'))
  await expect(form.locator('[data-try-keys]')).toHaveCount(0)
  await lost.arrive()
  await form.locator('[data-studio-problem]').getByRole('button', { name: en('common.retry') }).click()
  await form.locator('[data-try-keys] summary').click()
  await expect(form.locator('[data-try-key]').first()).toContainText(/[0-9a-f]{64}/)
  await expect(form.getByRole('alert')).toHaveCount(0)
})

test('a signature is made and checked, and a wrong one is named with its reason', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Salaries', WHOLE)
  await page.setViewportSize({ width: 1440, height: 1200 })
  await page.goto(projectPath(org, project, { workflow: 'take-receipt', step: 'is-right' }))
  const form = formOf(page, 'is-right')
  await expect(form.locator('[data-protect-do]')).toHaveValue('check', { timeout: 60_000 })
  await form.locator('[data-try-field="text"]').fill('Payment 4711')
  await form.locator('[data-try-go]').click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'good')
  await expect(came(form)).toContainText(en('studio.protect.try.right'))
  await form.locator('[data-try-made] summary').click()
  const signature = (await form.locator('[data-try-made] p').first().textContent())!.trim()
  expect(signature).toMatch(/^[0-9a-f]{64}$/)
  await form.locator('[data-try-from="there"]').check()
  await form.locator('[data-try-field="theirs"]').fill(signature)
  await form.locator('[data-try-go]').click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'good')
  await form.locator('[data-try-field="text"]').fill('Payment 4712')
  await form.locator('[data-try-go]').click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'not-right')
  await expect(came(form)).toContainText(en('studio.protect.why.changed'))
})

test('while the platform is slow somebody sees that it works, and after an error the text is still there', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 500/)
  const project = await makeProject(page.request, org, 'Salaries', WHOLE)
  await page.goto(projectPath(org, project, { workflow: 'take-receipt', step: 'open' }))
  const form = formOf(page, 'open')
  const go = form.locator('[data-try-go]')
  await expect(go).toHaveText(en('studio.protect.try.go'), { timeout: 60_000 })
  await form.locator('[data-try-field="text"]').fill('{"number":"4711"}')
  let asked = 0
  let does: 'slow' | 'fails' | 'answers' = 'slow'
  await page.route('**/protect/try', async (route) => {
    asked++
    if (does === 'fails') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'Something went wrong.' } }) })
    if (does === 'slow') await new Promise((resolve) => setTimeout(resolve, 5_000))
    return route.continue()
  })
  await go.click()
  await expect(go).toHaveText(en('studio.protect.try.waiting'))
  // pressed again while it works, it asks once
  await expect(go).toHaveAttribute('aria-disabled', 'true')
  await go.dispatchEvent('click')
  await page.keyboard.press('Enter')
  await expect(came(form)).toHaveAttribute('data-try-came', 'good', { timeout: 15_000 })
  expect(asked).toBe(1)

  does = 'fails'
  await go.click()
  const again = form.getByRole('button', { name: en('common.retry'), exact: true })
  await expect(again).toBeVisible({ timeout: 30_000 })
  await expect(came(form)).toHaveCount(0)
  await expect(form.locator('[data-try-field="text"]')).toHaveValue('{"number":"4711"}')
  await expectNoSeriousViolations(page)
  does = 'answers'
  await again.click()
  await expect(came(form)).toHaveAttribute('data-try-came', 'good')
  await expect(again).toHaveCount(0)
})

test('with the keyboard alone, and on phones of 390 and 320 px: nothing is cut, and nothing scrolls sideways', async ({ page, org }) => {
  const project = await makeProject(page.request, org, 'Salaries', WHOLE)
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.goto(projectPath(org, project, { workflow: 'take-receipt', step: 'open' }))
  const form = formOf(page, 'open')
  const [does, way] = three(form)
  await expect(does).toHaveValue('decrypt', { timeout: 60_000 })
  // the fields of the opened text by their names: two are allowed, and the amount is not
  const chip = (path: string) => form.locator(`[data-may-read="${path}"]`)
  await expect(chip('number')).toHaveAttribute('aria-pressed', 'true')
  await expect(chip('amount')).toHaveAttribute('aria-pressed', 'false')
  await does.focus()
  const goTo = async (to: Locator) => {
    for (let n = 0; n < 60 && !(await to.evaluate((one) => one === document.activeElement)); n++) await page.keyboard.press('Tab')
    await expect(to).toBeFocused()
  }
  await goTo(way)
  await goTo(chip('number'))
  await page.keyboard.press('Space')
  await expect(chip('number')).toHaveAttribute('aria-pressed', 'false')
  await goTo(form.locator('[data-try-go]'))
  await page.keyboard.press('Enter')
  await expect(came(form)).toHaveAttribute('data-try-came', 'good')
  await isSaved(page)
  expect(await codeOf(page, org, project)).toMatch(/agents_may_read:\s*\[?\s*-?\s*booked\s*\]?\n/)
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 844 })
    await expect(form).toBeVisible()
    await does.scrollIntoViewIfNeeded()
    await expectNoSidewaysScroll(page, `the step at ${width} px`)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath(`phone-${width}.png`) })
  }
})

test('without the switch the kind is not offered, and a workflow that has such a step is shown and edited as before', async ({ page, org, addMember, browser }) => {
  await setGaps(page.request, org, 'flw', false)
  const project = await makeProject(page.request, org, 'Salaries', WHOLE)
  await page.goto(projectPath(org, project, { workflow: 'take-receipt', step: 'open' }))
  const form = formOf(page, 'open')
  const title = form.getByRole('textbox', { name: en('studio.form.label.title'), exact: true })
  await expect(title).toHaveValue('Open the receipt', { timeout: 60_000 })
  await title.fill('Open the receipt of the bank')
  await page.keyboard.press('Tab')
  await isSaved(page)
  expect(await codeOf(page, org, project)).toContain('title: Open the receipt of the bank\n')
  await page.locator('[data-insert="after:open"]').click()
  await expect(page.locator('[data-new-step-kind="ask"]')).toBeAttached()
  await expect(page.locator('[data-new-step-kind="protect"]')).toHaveCount(0)

  // a viewer reads what the step does, in words, and has nothing to change or to try
  await addMember(org, 'viewer@acme.test', 'viewer')
  const context = await browser.newContext()
  const looks = await context.newPage()
  await signInAs(looks, 'viewer@acme.test')
  await looks.goto(projectPath(org, project, { workflow: 'take-receipt', step: 'open' }))
  const words = looks.locator('[data-step-details="open"]')
  await expect(words).toContainText('bank-box', { timeout: 60_000 })
  await expect(words).toContainText(en('studio.canvas.about.protect'))
  await expect(looks.locator('[data-step-form], [data-insert], [data-try-go]')).toHaveCount(0)
  await context.close()
})
