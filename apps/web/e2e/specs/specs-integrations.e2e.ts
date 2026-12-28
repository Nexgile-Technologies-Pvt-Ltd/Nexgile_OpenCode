/**
 * DSI-3: the sheet of an outside system, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`).
 *
 * - The card: a ```integration block shows what it answers (its contract as a link), what was found out with its date,
 *   and each question it leaves open with the key that answers it; typing `when_down` takes its question away. An
 *   unknown key is an error with its line; a value that looks like a key is told apart from the kind of sign-in. The
 *   stored Markdown is what was typed.
 * - Linked on both: a component whose `depends_on` names the system links to the sheet, on its card and on its page,
 *   and the sheet says who uses it, on its card, on its page and in the Design page's list.
 * - The list: **Integrations** on the Design page, with the questions left open in words; keyboard only; no serious
 *   accessibility issue; nothing scrolls sideways at 320 px. A viewer reads all of it and changes nothing; a person of
 *   another organisation and a signed-out request are refused. A project without a sheet says how to write one.
 */
import type { Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { caretAtEndOf, seedDocument, untilStored } from './support/spec-editor.ts'

const KEY = 'ITG'
const VIEWER = 'integrations-viewer@acme.test'

const FRONT = (scope: string) => ['---', 'inclusion: manual', 'kind: system-design', `scope: ${scope}`, '---', ''].join('\n')
const PAYMENTS = [
  FRONT('service'),
  '# Card payments',
  '',
  '```integration',
  'name: Cardway',
  'purpose: Charge the card of an order 🚀',
  'owner: Payments team',
  'contact: Partner support',
  'contract: https://docs.cardway.test/charges',
  'sign_in: OAuth client credentials',
  'limits:',
  '  - 100 calls a minute',
  'personal_data: [name on the card]',
  'found:',
  '  - date: 2026-11-02',
  '    note: A refund shows after two minutes',
  'when_slow: The charge fails after 10 seconds',
  '```',
  '',
  '```integration',
  'name: Postlane',
  'colour: red',
  '```',
  '',
  'Notes:',
  '',
].join('\n')
const CHECKOUT = [FRONT('module'), '# Checkout', '', '```component', 'name: CheckoutService', 'responsibility: Places orders', 'depends_on: [cardway, Ledger]', '```', '', 'Notes:', ''].join('\n')

const designPage = (team: SpecsTeam) => `${specsPaths.project(team.orgSlug, KEY)}/design`
const pageOf = (team: SpecsTeam, name: string) => `${designPage(team)}/components/${name}`
const card = (page: Page, name: string) => page.locator('[data-spec-editor-content] [data-design-block]').filter({ has: page.locator('.spec-design-block-name', { hasText: new RegExp(`^${name}$`) }) })

async function designDoc(team: SpecsTeam, projectId: string, name: string, title: string, scope: 'service' | 'module', markdown: string): Promise<string> {
  const doc = await clientOf(team).call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId }, body: { kind: 'system_design', name, title, scope } })
  await seedDocument(team, doc.id, markdown)
  return doc.id
}

async function openDesignDoc(page: Page, team: SpecsTeam, name: string): Promise<void> {
  await openShown(page, team, `${designPage(team)}/${name}`, page.locator(`[data-project-doc="${name}"]`))
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
}

test('a sheet of an outside system: its card and open questions, linked with the component that uses it, and the Integrations list', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Integrations', key: KEY, visibility: 'organisation' })
  const registry = async () => await clientOf(team).call('specs.designDocs.components', { params: { orgId: team.orgId, projectId: project.id } })
  const list = (p: Page) => p.locator('[data-design-integrations]')
  const row = (p: Page, name: string) => list(p).locator(`[data-design-integration="${name}"]`)

  await test.step('a project with a design document and no sheet says how to write one', async () => {
    await designDoc(team, project.id, 'checkout', 'Checkout', 'module', CHECKOUT)
    await openShown(page, team, `${designPage(team)}?view=text`, list(page))
    await expect(list(page)).toContainText(en('specs.designDocs.page.noIntegrations'))
  })

  const payments = await designDoc(team, project.id, 'payments', 'Card payments', 'service', PAYMENTS)

  await test.step('the card: what the sheet answers, its open questions with their keys, an unknown key with its line', async () => {
    await openDesignDoc(page, team, 'payments')
    const sheet = card(page, 'Cardway')
    await expect(sheet).toHaveAttribute('data-design-block', 'integration')
    await expect(sheet).toHaveAttribute('data-design-block-state', 'ok')
    await expect(sheet.locator('.spec-design-block-kind')).toHaveText(en('specs.designDocs.blocks.kind.integration'))
    const body = sheet.locator('.spec-design-block-body')
    for (const text of ['Charge the card of an order 🚀', 'Partner support', '100 calls a minute', 'name on the card', 'A refund shows after two minutes']) await expect(body).toContainText(text)
    const contract = body.getByRole('link', { name: 'https://docs.cardway.test/charges' })
    await expect(contract).toHaveAttribute('href', 'https://docs.cardway.test/charges')
    await expect(contract).toHaveAttribute('rel', 'noopener noreferrer')
    await expect(body.locator('[data-design-block-question]')).toHaveCount(6)
    await expect(body.locator('[data-design-block-question="when_down"]')).toHaveText(`when_down ${en('specs.designDocs.integration.question.whenDown')}`)
    const broken = page.locator('[data-design-block][data-design-block-state="error"]')
    await expect(broken.locator('[data-design-block-error]')).toHaveCount(1)
    await expect(broken.locator('[data-design-block-error]')).toContainText('Line 2: ')
    await expect(broken.locator('[data-design-block-error]')).toContainText('colour')
    // a value that looks like a key (made up, put together here): the card says so at once, and never repeats it
    const key = ['AKIA', 'QWERTYUIOPASDFGH'].join('')
    await caretAtEndOf(page, 'colour: red')
    await page.keyboard.press('Enter')
    await page.keyboard.type(`sign_in: ${key}`)
    await expect(broken.locator('[data-design-block-error]')).toHaveCount(2)
    await expect(broken.locator('[data-design-block-errors]')).toContainText('Line 3: This looks like an AWS access key.')
    await expect(broken.locator('.spec-design-block-card')).not.toContainText(key)
    for (let i = 0; i < `sign_in: ${key}`.length + 1; i++) await page.keyboard.press('Backspace')
    await expect(broken.locator('[data-design-block-error]')).toHaveCount(1)
    await expectNoSeriousViolations(page, { include: '[data-design-block]' })
    await sheet.screenshot({ path: test.info().outputPath('sheet-card.png') })
    await untilStored(team, payments, md => md === PAYMENTS, 'the text as it was')
  })

  await test.step('answering a question in the block takes it away; the text is stored as typed', async () => {
    await caretAtEndOf(page, 'when_slow: The charge fails after 10 seconds')
    await page.keyboard.press('Enter')
    await page.keyboard.type('when_down: The order waits')
    const sheet = card(page, 'Cardway')
    await expect(sheet.locator('[data-design-block-question]')).toHaveCount(5)
    await expect(sheet.locator('.spec-design-block-body')).toContainText('The order waits')
    await untilStored(team, payments, md => md.includes('when_slow: The charge fails after 10 seconds\nwhen_down: The order waits\n```'), 'the answered question')
    await expect.poll(async () => (await registry()).items.find(i => i.name === 'Cardway')?.missing.length, { timeout: 30_000 }).toBe(5)
  })

  await test.step('linked on both: the component to the sheet, the sheet to the component, on the cards and the pages', async () => {
    await openDesignDoc(page, team, 'checkout')
    // a revision puts the component in the registry
    await caretAtEndOf(page, 'Notes:')
    await page.keyboard.type(' none.')
    await expect.poll(async () => (await registry()).items.find(i => i.name === 'Cardway')?.usedBy, { timeout: 30_000 }).toEqual(['CheckoutService'])
    await openDesignDoc(page, team, 'payments')
    await expect(card(page, 'Cardway').locator('[data-design-block-user]')).toHaveText('CheckoutService')
    await openDesignDoc(page, team, 'checkout')
    const service = card(page, 'CheckoutService')
    // the name the project defines is a link, in any case; the other stays text
    await expect(service.locator('[data-design-block-dependency]')).toHaveText(['cardway'])
    await expect(service.locator('.spec-design-block-body')).toContainText('Ledger')
    await service.locator('[data-design-block-dependency]').click()
    await expect(page).toHaveURL(/\/design\/components\/cardway$/)
    const sheet = page.locator(`[data-component-definition="${payments}"]`)
    await expect(sheet.locator('[data-integration-row="when_down"]')).toContainText('The order waits')
    await expect(sheet.locator('[data-integration-open]')).toHaveAttribute('data-integration-open', '5')
    await expectNoSeriousViolations(page)
    await page.locator('main').screenshot({ path: test.info().outputPath('sheet-page.png') })
    await sheet.locator('[data-design-used-by]').getByRole('link', { name: 'CheckoutService' }).click()
    await expect(page).toHaveURL(/\/design\/components\/CheckoutService$/)
    await expect(page.locator('[data-component-dependency]')).toHaveText('cardway')
    await page.goBack()
    await expect(page.locator(`[data-component-definition="${payments}"]`)).toBeVisible()
  })

  await test.step('the Integrations list: who uses it and the open questions in words; keyboard only; 320 px', async () => {
    await openShown(page, team, `${designPage(team)}?view=text`, list(page))
    await expect(list(page)).toHaveAttribute('data-design-integrations', '1')
    await expect(row(page, 'Cardway')).toContainText(en('specs.designDocs.page.definedIn', { title: 'Card payments' }))
    await expect(row(page, 'Cardway').locator('[data-design-integration-missing]')).toContainText('5 questions not answered: ')
    await expect(row(page, 'Cardway').locator('[data-design-integration-missing]')).toContainText(en('specs.designDocs.integration.testSystem'))
    await expect(row(page, 'Cardway').locator('[data-design-used-by]')).toContainText('CheckoutService')
    // the sheets have their own list: the components and models do not repeat them
    await expect(page.locator('[data-design-components] [data-design-component]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await list(page).screenshot({ path: test.info().outputPath('integrations-list.png') })
    await page.setViewportSize({ width: 320, height: 720 })
    await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true)
    await list(page).screenshot({ path: test.info().outputPath('integrations-list-320.png') })
    await page.setViewportSize({ width: 1280, height: 800 })
    await row(page, 'Cardway').getByRole('link', { name: 'Cardway' }).focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(/\/design\/components\/Cardway$/)
  })

  await test.step('a viewer reads the sheet, its page and the list, and cannot change it', async () => {
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, `${designPage(team)}?view=text`, list(viewer))
    await expect(row(viewer, 'Cardway')).toBeVisible()
    await openShown(viewer, team, pageOf(team, 'Cardway'), viewer.locator('[data-integration-open]'))
    await openDesignDoc(viewer, team, 'payments')
    await expect(card(viewer, 'Cardway')).toHaveAttribute('data-design-block-state', 'ok')
    await expect(viewer.locator('[data-spec-editor-content] [contenteditable="true"]')).toHaveCount(0)
  })

  await test.step('another organisation and a signed-out request are refused', async () => {
    consoleGuard.allow(/status of 40[134]/)
    const outsider = await signedInRequestContext('member@globex.test')
    try {
      for (const path of ['design-components', 'design-components/Cardway']) {
        const response = await outsider.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/${path}`)
        expect([403, 404], path).toContain(response.status())
        expect(await response.text()).not.toContain('Cardway')
      }
    } finally {
      await outsider.request.dispose()
    }
    const signedOut = await page.request.get(`${stack.web}/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/design-components/Cardway`, { headers: { cookie: '' } })
    expect([401, 403]).toContain(signedOut.status())
  })
})
