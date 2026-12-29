/**
 * One team uses what another one has released (FLW-5, #2066), with Studio, a real Runtime and four people:
 *
 * - Finance releases its credit check. It says who may use it, and has a person decide about large orders.
 * - Sales puts it into its flow on the canvas, without a copy, and tests, approves and signs its own project.
 * - The Runtime of the company takes both. A large order waits for Finance, and goes on with their answer. Sales reads that it waits, and nothing
 *   of what was read there.
 * - A release of the credit check that no longer gives what Sales needs is not activated, and the refusal names who uses it.
 * - The cost page has the cost at both packages, and once in the sum.
 */
import type { Browser, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { openConsole, type Place } from './support/company.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { ADMIN, approveAll, as, changed, EDITOR, makeKey, numbered, releasesPath, save, signRelease } from './support/releases.ts'
import { startProgram, type RuntimeProgram } from './support/runtime-program.ts'
import { leaveStudio, openStudio, setGaps, studioPaths } from './support/studio.ts'

const OFFER_FLOW = 'workflows/new-offer.yaml', CHECK_FLOW = 'workflows/check-customer.yaml'
const SALES = 'member@acme.test'
const SOON = { timeout: 20_000 }

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'flw', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'flw', false)
  await leaveStudio(page, org)
})
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
type Answer = { status: number; body: any }
type Run = { state: string; children: Array<{ id: string }>; output?: unknown }
async function openStudioAs(browser: Browser, email: string, path: string): Promise<Page> {
  const page = await (await browser.newContext()).newPage()
  // approving and signing need a sign-in of the last 15 minutes
  await signInAs(page, email, path, { fresh: true })
  return page
}
const main = (page: Page) => page.getByRole('main')

test('Sales uses the credit check of Finance: on the canvas, in the tests, in the Runtime, and when Finance changes it', async ({ page, org, addMember, browser }) => {
  test.setTimeout(420_000)
  await addMember(org, EDITOR, 'editor')
  await addMember(org, ADMIN, 'admin')
  await addMember(org, SALES, 'editor')
  await signInAs(page, org.owner.email, studioPaths.home(org.slug), { fresh: true })
  const owner = platformClient(page.request)
  await makeKey(page.request, org, 'Key of 2027')
  const { key } = await owner.call('studio.signing.get', { params: { orgId: org.id } })
  const { runtime, pairing } = await owner.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name: 'Head office' } })
  let program: RuntimeProgram | null = null
  try {
    program = startProgram('offices-runtime-program.ts', [JSON.stringify({ studio: stack.api, code: pairing.code, publicKey: key!.publicKey })])
    const place: Place = { ...(JSON.parse(await program.says('ready')) as { address: string; signIn: string }), area: 'office', runtimeId: runtime.id, program, tell: (deed, input = {}) => program!.does(deed, input) }

    // ── Finance releases its credit check
    const finance = await as(EDITOR, async (editor) => {
      const project = await makeProject(editor, org, 'Credit check', numbered(example('credit-check'), '3.2.0'))
      await as(ADMIN, (admin) => signRelease(org, project, { owner: editor, people: [admin, page.request] }))
      return project
    })

    // ── Sales puts it into its flow. What comes behind it takes its answer already
    const sales = await (await browser.newContext({ viewport: { width: 1440, height: 900 } })).newPage()
    await signInAs(sales, SALES, studioPaths.home(org.slug), { fresh: true })
    const without = changed(example('new-offer'), OFFER_FLOW, /^ {2}- id: check-customer\n(?: {4}.*\n)+\n/m, '')
    const project = await makeProject(sales.request, org, 'New offer', numbered(without.map((file) => (file.path === OFFER_FLOW ? { ...file, content: file.content.replaceAll('steps.check-customer.', 'steps.check-the-customer.') } : file)), '1.0.0'))
    await sales.goto(projectPath(org, project, { workflow: 'new-offer' }))
    await sales.locator('[data-insert]').first().click()
    const fresh = sales.locator('[data-new-step]')
    await fresh.getByText(en('studio.canvas.kind.workflow'), { exact: true }).click()
    await fresh.locator('[data-new-step-title]').fill('Check the customer')
    await fresh.locator('[data-add-step]').click()
    const other = sales.locator('[data-other-flow]')
    await other.locator('[data-other-project]').selectOption({ label: 'Credit check' })
    await expect(other.locator('[data-fit]')).toHaveAttribute('data-fit', 'fits')
    const form = sales.locator('[data-step-form]')
    await form.locator('[data-field="with.customerId"]').getByRole('textbox').fill('${input.customerId}')
    await form.locator('[data-field="with.amount"]').getByRole('textbox').fill('${input.total}')
    await sales.keyboard.press('Tab')
    await expect(sales.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
    await shot(sales, '1-canvas')
    // its tests name the step as the example calls it
    await save(sales.request, org, project, (now) => now.map((file) => (file.path.startsWith('tests/') ? { ...file, content: file.content.replaceAll('step: check-customer', 'step: check-the-customer') } : file)))

    // ── its tests run in the Runtime of the company: what Finance would answer stands in each test, and nobody there is asked
    await as(ADMIN, (admin) => approveAll(org, project, [admin, page.request]))
    await sales.goto(releasesPath(org, project))
    await sales.getByRole('button', { name: 'Run the tests' }).click()
    await expect(sales.locator('[data-test-report="passed"]')).toBeVisible({ timeout: 120_000 })
    await shot(sales, '2-tests')

    // ── Sales asks, Adam approves, Olivia signs
    await sales.locator('[data-release-words="ask"]').fill('Finance checks each customer before we write an offer.')
    await sales.locator('[data-ask-form="real"]').getByRole('button').click()
    const release = sales.locator('article[data-release]')
    await expect(release).toHaveAttribute('data-state', 'asked')
    const releaseId = (await release.getAttribute('data-release'))!
    const adam = await openStudioAs(browser, ADMIN, releasesPath(org, project, { release: releaseId }))
    await adam.locator('[data-release-words="review"]').fill('It uses the release of Finance, and copies nothing.')
    await adam.locator('[data-approve]').click()
    await expect(adam.locator('article[data-release]')).toHaveAttribute('data-state', 'approved')
    await page.goto(releasesPath(org, project, { release: releaseId }))
    await page.locator('[data-sign-release]').click()
    await expect(page.locator('article[data-release]')).toHaveAttribute('data-state', 'published')

    // ── the Runtime does not take the offer alone, and takes both together
    const offer = await place.tell<string>('install', { package: 'new-offer', version: '1.0.0' })
    const alone = await place.tell<Answer>('activate', { release: offer })
    expect(alone.status).toBe(409)
    expect(alone.body.error.message).toContain('No release of "credit-check" is active in this area.')
    const check = await place.tell<string>('install', { package: 'credit-check', version: '3.2.0' })
    for (const one of [check, offer]) {
      const { status, body } = await place.tell<Answer>('activate', { release: one })
      expect(status, JSON.stringify(body)).toBe(200)
    }

    // ── a small order needs nobody
    const small = await place.tell<string>('offer', { enquiryId: 'E-1', total: '1200.00' })
    await expect.poll(async () => (await place.tell<Run>('run', { id: small })).state, SOON).toBe('done')

    // ── a large one waits for Finance. Sales reads that it does, and nothing of what was read there
    const large = await place.tell<string>('offer', { enquiryId: 'E-2', total: '7200.00' })
    await expect.poll(async () => (await place.tell<Run>('run', { id: large })).state, SOON).toBe('waiting')
    const eddie = await openConsole(browser, place, 'Eddie Editor')
    eddie.setDefaultTimeout(15_000)
    await eddie.goto(`${place.address}/areas/office/runs/${large}`)
    await expect(main(eddie).locator('[data-uses="credit-check"]')).toHaveText('Credit check 3.2.0')
    await shot(eddie, '3-waits')

    const lead = await openConsole(browser, place, 'Adam Admin')
    lead.setDefaultTimeout(15_000)
    await lead.goto(`${place.address}/areas/office/inbox`)
    await lead.getByRole('link', { name: /May the customer buy on account/ }).or(lead.getByRole('button', { name: /May the customer buy on account/ })).first().click()
    await expect(main(lead)).toContainText('The customer C-1 wants to buy for 7200.00 EUR')
    await expect(main(lead)).toContainText('Nearly all bills were paid in time.')
    await main(lead).getByRole('radio', { name: 'No, only against payment' }).check()
    await shot(lead, '4-question')
    // the page takes no answer in the first moment after its button came
    const send = main(lead).getByRole('button', { name: 'Send the answer' })
    await holds(() => send.isEnabled(), true, 800, 'the button for the answer')
    await send.click()
    await expect.poll(async () => (await place.tell<Run>('run', { id: large })).state, SOON).toBe('done')
    const { offers, booked } = await place.tell<{ offers: Array<{ enquiryId: string; state: string }>; booked: string[] }>('systems')
    expect(offers).toMatchObject([{ enquiryId: 'E-1', state: 'draft' }, { enquiryId: 'E-2', state: 'draft' }])
    // each team changed only its own system, and each thing once
    expect(booked).toEqual(['PUT note C-1', 'PUT offer E-1', 'PUT note C-1', 'PUT offer E-2'])
    await eddie.reload()
    await expect(main(eddie)).toContainText('Check the customer (Credit check)')
    await expect(main(eddie)).not.toContainText('Nearly all bills were paid in time.')
    await shot(eddie, '5-done')

    // ── the cost stands at both, and once in the sum
    const olivia = await openConsole(browser, place, 'Olivia Owner')
    olivia.setDefaultTimeout(15_000)
    await olivia.goto(`${place.address}/areas/office/cost?by=package`)
    await expect(main(olivia).getByRole('row').filter({ hasText: 'Of this, for' })).toContainText('Credit check')
    await expect(main(olivia).getByRole('row').filter({ hasText: 'Beside this, in' })).toBeVisible()
    await shot(olivia, '6-cost')

    // ── Finance changes what it gives back. Studio says it to Sales on the canvas, and the Runtime does not take it
    await as(EDITOR, async (editor) => {
      await save(editor, org, finance, (now) => changed(numbered(now, '3.3.0'), CHECK_FLOW, /^ {2}onAccount: \$\{steps\.answer.*\n/m, ''))
      await as(ADMIN, (admin) => signRelease(org, finance, { owner: editor, people: [admin, page.request] }))
    })
    const broken = await place.tell<string>('install', { package: 'credit-check', version: '3.3.0' })
    await olivia.goto(`${place.address}/areas/office/releases/${broken}`)
    await main(olivia).getByRole('button', { name: 'Activate 3.3.0' }).click()
    const dialog = olivia.getByRole('dialog')
    await expect(dialog.getByRole('region')).toContainText('3.2.0')
    await dialog.getByRole('textbox').fill('A shorter answer')
    await dialog.getByRole('button', { name: 'Activate now' }).click()
    await expect(dialog.getByRole('alert')).toContainText('new-offer: What the workflow')
    await expect(dialog.getByRole('alert')).toContainText('"onAccount" is needed')
    await expect(dialog.getByRole('checkbox')).toHaveCount(0)
    await shot(olivia, '7-refused')
    await sales.goto(projectPath(org, project, { workflow: 'new-offer', step: 'check-the-customer' }))
    await expect(other.locator('[data-fit]')).not.toHaveAttribute('data-fit', 'fits', SOON)
    await expectNoSeriousViolations(sales)
    await shot(sales, '8-does-not-fit')
    // what works goes on working with the release that fits
    const after = await place.tell<string>('offer', { enquiryId: 'E-3', total: '900.00' })
    await expect.poll(async () => (await place.tell<Run>('run', { id: after })).state, SOON).toBe('done')
  } finally {
    await program?.close()
    for (const context of browser.contexts()) if (context !== page.context()) await context.close()
  }
})
