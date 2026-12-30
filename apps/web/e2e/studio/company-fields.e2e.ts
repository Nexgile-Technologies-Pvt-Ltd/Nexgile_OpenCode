/**
 * The fields that a company has added to its systems (CNX-8, docs/agents/connect-studio.md, "The fields of the company"), on the local stack with the
 * switch `studio.gaps.cnx`, a real Runtime and the made-up systems of infra/dev/fake-apps:
 *
 * - A Runtime says which fields there are, the person finds and chooses them, and they stand in the new action with their kinds and choices.
 * - An action for any kind of record is made for one of them, with what a new record needs there.
 * - One more and one less, later, in an action that is there already.
 * - Without a Runtime, a field is written by hand. What went wrong, what was stopped, and what is missing is said in words.
 * - In both themes, on a phone and with the keyboard only.
 */
import type { Locator, Page } from '@playwright/test'
import { join } from 'node:path'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { filesOf } from './support/code.ts'
import { example, makeProject, projectPath } from './support/projects.ts'
import { startConnected } from './support/runtime-program.ts'
import { closeServices, openServices } from './support/service.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, type StudioOrg } from './support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await openServices(page.request, org)
})
test.afterEach(async ({ page, org }) => {
  await leaveStudio(page, org)
  await closeServices(page.request, org)
})
test.use({ actionTimeout: 20_000 })

/** Where the pictures of the pages go, for whoever wants to look at them: `FIELDS_PICTURES=<folder>`. */
const PICTURES = process.env.FIELDS_PICTURES
const picture = async (page: Page, name: string) => { if (PICTURES) await page.screenshot({ path: join(PICTURES, `${name}.png`) }) }

const dialog = (page: Page) => page.getByRole('dialog')
const thing = (page: Page, name: string) => page.locator(`[data-thing="${name}"]`)
const own = (page: Page) => page.locator('[data-own-fields]')
const row = (within: Page | Locator, name: string) => within.locator(`[data-own-field="${name}"]`)
const box = (within: Page | Locator, name: string) => row(within, name).locator('input')
const look = (page: Page, what: 'kinds' | 'fields') => page.locator(`[data-own-look="${what}"]`)
const isSaved = (page: Page) => expect(page.locator('[data-save-state]')).toHaveAttribute('data-save-state', 'saved')
const systems = (page: Page, org: StudioOrg) => startConnected(page.request, org, 'systems-runtime-program.ts', 'Berlin')

/** The second view of the dialog, for something that a system can do. */
async function take(page: Page, org: StudioOrg, project: { id: string }, what: string): Promise<void> {
  await page.goto(projectPath(org, project, { workflow: 'refund', ready: what }))
  await expect(page.locator('[data-ready-title]')).toBeVisible()
}
const newProject = (page: Page, org: StudioOrg) => makeProject(page.request, org, 'Refund a customer', example('refund'))
const fileOf = async (page: Page, org: StudioOrg, project: Parameters<typeof filesOf>[2], file: string) => (await filesOf(page, org, project)).files.get(file) ?? ''

test.describe('with a Runtime', () => {
  test.slow()

  test('a Runtime says which fields there are, and the chosen ones stand in the action, with their choices', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      await take(page, org, project, 'salesforce/action/make-case')
      await expect(page.locator('[data-own-place]')).toHaveValue(/salesforce/)
      await expect(page.locator('[data-own-kind], [data-own-kind-name]')).toHaveCount(0)
      await look(page, 'fields').click()
      await expect(page.locator('[data-own-find]')).toBeFocused()
      // What each of them holds, and why some cannot be chosen
      await expect(row(page, 'Contract_Level__c')).toContainText('One of a list: Gold, Silver, Ohne Vertrag')
      await expect(row(page, 'Contract_Level__c')).toContainText('What the customer pays for')
      await expect(row(page, 'Machine__c')).toContainText(en('studio.ready.own.choices', { kind: en('studio.ready.own.type.record'), list: 'Machine__c' }))
      for (const [name, why] of [['CaseNumber', 'fixed'], ['Subject', 'filled']] as const) {
        await expect(row(page, name)).toHaveAttribute('data-why-not', why)
        await expect(box(page, name)).toBeDisabled()
      }
      await expect(row(page, 'Subject')).toContainText(en('studio.ready.own.why.filled', { field: 'Subject' }))
      await picture(page, '1-fields')

      await page.keyboard.type('CONTRACT')
      await expect(page.locator('[data-own-found]')).toHaveAttribute('data-own-found', '1')
      // Enter in the search adds nothing to the project
      await page.keyboard.press('Enter')
      await expect(dialog(page)).toBeVisible()
      await box(page, 'Contract_Level__c').check()
      await page.locator('[data-own-find]').fill('no field of anybody')
      await expect(page.locator('[data-own-found]')).toHaveAttribute('data-own-found', '0')
      await page.locator('[data-own-find]').fill('')
      await box(page, 'Serial_Number__c').check()
      await expect(page.locator('[data-own-found]')).toContainText(en('studio.ready.own.chosen_other', { number: '2' }))

      // Somebody adds one over there meanwhile
      await runtime.tell('field Case Floor__c Floor')
      await look(page, 'fields').click()
      await expect(row(page, 'Floor__c')).toBeVisible()
      await expect(box(page, 'Serial_Number__c')).toBeChecked()
      await page.locator('[data-ready-title]').fill('Open a case')
      await page.locator('[data-ready-add]').click()
      await expect(thing(page, 'actions/open-a-case')).toBeVisible()
      await isSaved(page)
      const made = await fileOf(page, org, project, 'ontology/actions/open-a-case.yaml')
      expect(made).toMatch(/Contract_Level__c:[\s\S]*Gold[\s\S]*Ohne Vertrag/)
      expect(made).toMatch(/Serial_Number__c:[\s\S]*maxLength: 255/)
      // What somebody wrote about a field over there is for the person who chooses, and for nobody else
      expect(made).not.toContain('What the customer pays for')
      expect(made).not.toMatch(/Floor__c|Margin__c/)

      // One more and one less, and nobody has to be asked again
      await page.locator('[data-own-open]').click()
      await expect(box(page, 'Serial_Number__c')).toBeChecked()
      await expect(row(page, 'Floor__c')).toBeVisible()
      await box(page, 'Serial_Number__c').uncheck()
      await box(page, 'Refund__c').check()
      await picture(page, '2-change')
      await page.locator('[data-own-save]').click()
      await expect(dialog(page)).toHaveCount(0)
      await expect(page.locator('[data-own-open]')).toBeFocused()
      await isSaved(page)
      const changed = await fileOf(page, org, project, 'ontology/actions/open-a-case.yaml')
      expect(changed).toContain('Refund__c')
      expect(changed).toContain('Contract_Level__c')
      expect(changed).not.toContain('Serial_Number__c')
      await page.locator('[data-undo]').click()
      await expect.poll(() => fileOf(page, org, project, 'ontology/actions/open-a-case.yaml')).toBe(made)
    } finally {
      await runtime.close()
    }
  })

  test('an action for any kind of record is made for one of them, with what a new record needs there', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      await take(page, org, project, 'salesforce/action/make-record')
      // Without a kind there is nothing to look up: the field for its name gets the keyboard
      await look(page, 'fields').click()
      await expect(page.locator('[data-own-kind-name]')).toBeFocused()
      await page.locator('[data-ready-add]').click()
      await expect(page.locator('[data-own-problem]')).toHaveText(en('studio.ready.own.lacks'))
      await look(page, 'kinds').click()
      await expect(page.locator('[data-own-kind]')).toBeFocused()
      await expect(look(page, 'kinds')).toHaveCount(0)
      await page.locator('[data-own-kind]').selectOption('Machine__c')
      await look(page, 'fields').click()
      await expect(box(page, 'Name')).toBeChecked()
      await expect(row(page, 'Name')).toContainText(en('studio.ready.needed'))
      await box(page, 'Name').uncheck()
      await expect(page.locator('[data-own-missing]')).toHaveText(en('studio.ready.own.missing', { system: 'Salesforce', list: 'Machine Name' }))
      await box(page, 'Name').check()
      await box(page, 'Built__c').check()
      await picture(page, '3-kind')

      // Another kind has other fields, and the way back brings the first ones without a question
      await page.locator('[data-own-kind]').selectOption('Account')
      await expect(page.locator('[data-own-list]')).toHaveCount(0)
      await page.locator('[data-own-kind]').selectOption('Machine__c')
      await expect(box(page, 'Name')).toBeChecked()
      await expect(box(page, 'Built__c')).not.toBeChecked()
      await box(page, 'Built__c').check()
      await page.locator('[data-ready-title]').fill('Add a machine')
      await page.locator('[data-ready-add]').click()
      await expect(thing(page, 'actions/add-a-machine')).toBeVisible()
      await isSaved(page)
      const made = await fileOf(page, org, project, 'ontology/actions/add-a-machine.yaml')
      expect(made).toMatch(/enum:\s*(\[ ?|- )Machine__c/)
      expect(made).toMatch(/Built__c:[\s\S]*type: integer/)
      expect(made).toMatch(/required:\s*(\[ ?|- )Name/)
    } finally {
      await runtime.close()
    }
  })

  test('a list of SharePoint is named by its address, and its columns stand in the action', async ({ page, org }) => {
    const LIST = 'https://fabrikam.sharepoint.com/sites/finance/Lists/Approvals'
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      await take(page, org, project, 'microsoft-365/action/make-list-item')
      const name = page.locator('[data-own-kind-name]')
      // nobody can list all lists of a company, so nothing offers to
      await expect(look(page, 'kinds')).toHaveCount(0)
      await look(page, 'fields').click()
      await expect(name).toBeFocused()
      await name.fill('Approvals')
      await look(page, 'fields').click()
      await expect(own(page)).toContainText('This is neither the address of a list')
      await name.fill(`${LIST}/AllItems.aspx`)
      await name.press('Enter')
      await look(page, 'fields').click()
      const [goesIn, comesBack] = ['input', 'output'].map((way) => page.locator(`[data-own-list="${way}"]`))
      await expect(row(goesIn!, 'Status')).toContainText('Rejected')
      for (const field of ['Title', 'Amount', 'Status', 'Due']) await box(goesIn!, field).check()
      await box(comesBack!, 'Status').check()
      await expectNoSeriousViolations(page)
      await picture(page, '6-list')
      await page.locator('[data-ready-title]').fill('Enter it into the list')
      await page.locator('[data-ready-add]').click()
      await expect(thing(page, 'actions/enter-it-into-the-list')).toBeVisible()
      await isSaved(page)
      const made = await fileOf(page, org, project, 'ontology/actions/enter-it-into-the-list.yaml')
      expect(made).toContain(LIST)
      expect(made).toMatch(/Amount: .*format: decimal/)
      expect(made).toMatch(/enum: \[Open, Approved, Rejected\]/)
      // what is written into the file is what the check of the package knows: nothing is wrong with it
      await expect(page.locator('[data-thing="actions/enter-it-into-the-list"] [data-severity="error"]')).toHaveCount(0)
    } finally {
      await runtime.close()
    }
  })

  test('what goes wrong is said, can be stopped, and works at the next press', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    let isClosed = false
    try {
      await take(page, org, project, 'intercom/action/make-customer')
      // Two connections go to this system, and one of them has a key that nobody knows
      const place = page.locator('[data-own-place]')
      await expect(place.locator('option')).toHaveCount(2)
      const [wrong, right] = await place.locator('option').evaluateAll((all) => ['wrong-key', 'desk'].map((name) => (all as HTMLOptionElement[]).find(({ value }) => value.includes(name))!.value))
      await place.selectOption(wrong!)
      await look(page, 'fields').click()
      await expect(page.locator('[data-own-failed]')).toContainText(en('studio.map.questions.work.failed'))
      await picture(page, '4-failed')
      await place.selectOption(right!)
      await expect(page.locator('[data-own-failed]')).toHaveCount(0)
      await look(page, 'fields').click()
      await expect(page.locator('[data-own-list="input"]')).toBeVisible()

      await runtime.close()
      isClosed = true
      // It was here a moment ago, so Studio waits for it
      await look(page, 'fields').click()
      await expect(page.locator('[data-own-work]').getByText(en('studio.map.questions.work.waiting', { runtime: 'Berlin' }))).toBeVisible()
      await expect(look(page, 'fields')).toBeDisabled()
      await page.locator('[data-own-stop]').click()
      // the focus has it: on its way to the heading it would cut the sentence off
      await expect(page.locator('[data-own-work]').getByText(en('studio.map.questions.work.stopped'))).toBeFocused()
      // What came before is still there
      await expect(page.locator('[data-own-list="input"]')).toBeVisible()
      await expect(look(page, 'fields')).toBeEnabled()
    } finally {
      if (!isClosed) await runtime.close()
    }
  })

  test('in both themes, on a phone and with the keyboard only', async ({ page, org }) => {
    const project = await newProject(page, org)
    const runtime = await systems(page, org)
    try {
      const eachSize = async (name: string) => {
        for (const [width, height] of [[1280, 800], [390, 844], [320, 640]] as const) {
          await page.setViewportSize({ width, height })
          await own(page).scrollIntoViewIfNeeded()
          await expectNoSidewaysScroll(page, `${name}, ${width} pixels wide`)
          await picture(page, `5-${name}-${width}`)
        }
        for (const colorScheme of ['dark', 'light'] as const) {
          await page.emulateMedia({ colorScheme })
          await expectNoSeriousViolations(page)
        }
        await page.setViewportSize({ width: 1280, height: 800 })
      }
      const tabTo = async (target: Locator) => {
        for (let presses = 0; presses < 80; presses++) {
          if (await target.first().evaluate((one) => one === document.activeElement).catch(() => false)) return
          await page.keyboard.press('Tab')
        }
        throw new Error(`Tab never reached ${target}`)
      }
      await take(page, org, project, 'salesforce/action/make-record')
      await eachSize('before')
      await tabTo(look(page, 'kinds'))
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-own-kind]')).toBeFocused()
      await page.keyboard.type('Machine')
      await expect(page.locator('[data-own-kind]')).toHaveValue('Machine__c')
      await tabTo(look(page, 'fields'))
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-own-find]')).toBeFocused()
      await tabTo(box(page, 'Built__c'))
      await page.keyboard.press('Space')
      await expect(box(page, 'Built__c')).toBeChecked()
      await tabTo(page.locator('[data-own-by-hand] summary'))
      await page.keyboard.press('Enter')
      await tabTo(page.locator('[data-own-write-name]'))
      await page.keyboard.type('Height__c')
      await page.keyboard.press('Enter')
      await expect(box(page, 'Height__c')).toBeChecked()
      await eachSize('after')
      await tabTo(page.locator('[data-ready-add]'))
      await page.keyboard.press('Enter')
      await expect(thing(page, 'actions/make-a-record-of-any-kind')).toBeVisible()
    } finally {
      await runtime.close()
    }
  })
})

test('without a Runtime, the page says what is missing, and a field is written by hand', async ({ page, org }) => {
  const project = await newProject(page, org)
  await take(page, org, project, 'hubspot/action/find-contacts')
  await expect(page.locator('[data-own-no-system="0"]')).toContainText(en('studio.ready.own.none', { system: 'HubSpot' }))
  await expect(look(page, 'fields')).toHaveCount(0)
  const name = page.locator('[data-own-write-name]')
  await expect(name).toBeVisible()
  await page.locator('[data-own-write-add]').click()
  await expect(name).toBeFocused()
  await expect(own(page).getByText(en('studio.ready.own.write.noName'))).toBeVisible()
  await name.fill('Lead score')
  await expect(name).toHaveAttribute('aria-invalid', 'true')
  await name.fill('lead_score')
  await page.locator('[data-own-write-title]').fill('Lead score')
  await page.locator('[data-own-write-type]').selectOption('integer')
  await page.locator('[data-own-write-add]').click()
  await expect(box(page, 'lead_score')).toBeChecked()
  await expect(name).toBeFocused()
  await name.fill('lead_score')
  await expect(own(page).getByText(en('studio.ready.own.write.there'))).toBeVisible()
  await name.fill('')
  await picture(page, '6-by-hand')
  await page.locator('[data-ready-title]').fill('Contacts of us')
  await page.locator('[data-ready-add]').click()
  await expect(thing(page, 'reads/contacts-of-us')).toBeVisible()
  await isSaved(page)
  const made = await fileOf(page, org, project, 'ontology/reads/contacts-of-us.yaml')
  expect(made).toMatch(/lead_score:[\s\S]*type: integer/)

  // While the switch is off, the action stays as it is and nobody is offered this
  await closeServices(page.request, org)
  await page.goto(projectPath(org, project, { workflow: 'refund', thing: 'reads/contacts-of-us' }))
  await expect(thing(page, 'reads/contacts-of-us')).toBeVisible()
  await expect(page.locator('[data-own-open]')).toHaveCount(0)
})
