/**
 * DBR-10 (#1021): the screens and messages of a program whose source is lost, in the browser, on the local stack (a fresh
 * organisation per test, SPC-16's `specsTeam`).
 *
 * - **By a person**: from the features to a page without programs; an address needs the word that it is a test system; a screen
 *   with fields, buttons and messages; values on both sides of a limit; the document, whose rules say that they were only seen,
 *   and whose sources open at the screen.
 * - **A picture**: the person is reminded of customer data; what is covered is black in the file that the server has, by mouse and
 *   by keyboard; nothing is added before somebody looked; a file of another kind is refused.
 * - **What the agent recorded** waits until a person accepts it; what no page said is marked and left out.
 * - A colleague who only reads sees it at once and has no button; the address of the real system; what is set aside; questions;
 *   axe, 320 px, the kill switch, and what is deleted.
 *
 * The agent's sessions are tested with a real browser and a made-up program without source in
 * `packages/browser-host/src/__tests__/lost-program.integration.test.ts`, and their rules, rights and limits in platform-api
 * (`lost-program-session.integration.ts`, `lost-programs.integration.ts`).
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { stack } from '../support/stack.ts'
import { en } from '../support/session-checks.ts'
import { literal, systemSql } from './support/chat-turns.ts'
import { clientOf, expect, openShown, reloadShown, type SpecsTeam, specsPaths, test } from './support/specs-fixtures.ts'
import { editorSpec } from './support/spec-editor.ts'
import { openFacts } from './support/facts.ts'
import { openPanel } from './support/side-panel.ts'

const ANA = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const KEY = 'INV'
const t = (key: string, values?: Record<string, string | number>) => en(`specs.lostPrograms.${key}`, values)

const dialog = (page: Page) => page.locator('dialog[open]')
const card = (page: Page, name: string) => page.locator(`[data-lost-screen="${name}"]`)
const said = (page: Page) => page.locator('[data-lost-said]')
const press = async (at: Locator) => {
  await at.focus()
  await at.press('Enter')
}
async function fits(page: Page, what: string): Promise<void> {
  await page.setViewportSize({ width: 320, height: 800 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth), { message: `${what} fits 320 px` }).toBeLessThanOrEqual(320)
  await page.setViewportSize({ width: 1280, height: 900 })
}
/** A made-up screenshot, 400 by 200: white, with "customer data" in red on its right half and in blue at the bottom left. */
const PICTURE = { width: 400, height: 200 }
const drawn = async (page: Page, type = 'image/png') =>
  Buffer.from(
    await page.evaluate(
      ([w, h, as]) => {
        const canvas = Object.assign(document.createElement('canvas'), { width: w, height: h })
        const pen = canvas.getContext('2d')!
        pen.fillStyle = '#fff'
        pen.fillRect(0, 0, w, h)
        pen.fillStyle = '#f00'
        pen.fillRect(220, 20, 160, 40)
        pen.fillStyle = '#00f'
        pen.fillRect(10, 160, 60, 20)
        return canvas.toDataURL(as).split(',')[1]!
      },
      [PICTURE.width, PICTURE.height, type] as const,
    ),
    'base64',
  )
/** How many pixels of the stored picture are still red, blue and black, read from what the server gives out. */
async function coloursOf(page: Page, url: string): Promise<{ type: string; red: number; blue: number; black: number; width: number; height: number }> {
  const answer = await page.request.get(`${stack.web}${url}`)
  expect(answer.status(), 'the picture').toBe(200)
  const body = await answer.body()
  const type = answer.headers()['content-type'] ?? ''
  return page.evaluate(
    async ([data, as]) => {
      const image = new Image()
      image.src = `data:${as};base64,${data}`
      await image.decode()
      const canvas = Object.assign(document.createElement('canvas'), { width: image.naturalWidth, height: image.naturalHeight })
      const pen = canvas.getContext('2d')!
      pen.drawImage(image, 0, 0)
      const { data: px } = pen.getImageData(0, 0, canvas.width, canvas.height)
      const found = { type: as, red: 0, blue: 0, black: 0, width: canvas.width, height: canvas.height }
      for (let i = 0; i < px.length; i += 4) {
        const [r, g, b] = [px[i]!, px[i + 1]!, px[i + 2]!]
        if (r > 150 && g < 100 && b < 100) found.red += 1
        else if (b > 150 && r < 100 && g < 100) found.blue += 1
        else if (r < 40 && g < 40 && b < 40) found.black += 1
      }
      return found
    },
    [body.toString('base64'), type] as const,
  )
}

const programsOf = async (team: SpecsTeam, projectId: string) => (await clientOf(team).call('specs.lostPrograms.list', { params: { orgId: team.orgId, projectId } })).programs
const programOf = (team: SpecsTeam, projectId: string, programId: string) => clientOf(team).call('specs.lostPrograms.get', { params: { orgId: team.orgId, projectId, programId } })

test('DBR-10: a person describes the screens of a program without source, tries values, and has the document written; a colleague sees it at once; the real system; axe; 320 px; the kill switch', async ({ browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const { project } = await editorSpec(team, { [ANA]: 'editor', [VIC]: 'viewer' }, KEY)
  const home = `${specsPaths.project(team.orgSlug, KEY)}/lost-programs`
  const [ana, vic] = [ANA, VIC].map((who) => team.people[who]!.page) as [Page, Page]
  let programId = ''

  await test.step('the way in, and a program that needs a test system', async () => {
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/features`, ana.locator('[data-lost-programs-link]'))
    await press(ana.locator('[data-lost-programs-link]'))
    await expect(ana.locator('[data-lost-none]')).toContainText(t('none.steps.one'))
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the empty page')
    await openShown(vic, team, home, vic.locator('[data-lost-none]'))
    await expect(vic.locator('[data-lost-none]')).toContainText(t('none.reader'))
    await expect(vic.locator('[data-lost-add]')).toHaveCount(0)

    await press(ana.locator('[data-lost-add]'))
    await press(dialog(ana).locator('[data-lost-save]'))
    // the first field that is wrong has the focus
    await expect(dialog(ana).getByLabel(t('program.name'), { exact: true })).toBeFocused()
    await expect(dialog(ana)).toContainText(t('program.nameMissing'))
    await ana.keyboard.type('Rechnungen 98 🙂')
    await dialog(ana).getByLabel(t('program.about')).fill('Prints the invoices.\nWritten in 1998.')
    await dialog(ana).getByLabel(t('program.address')).fill('https://invoices.test.example/menu')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana).getByRole('checkbox', { name: t('program.isTest') })).toBeFocused()
    await expect(dialog(ana)).toContainText(t('program.isTestMissing'))
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the form for a program')
    await ana.keyboard.press('Space')
    // an address that is the real system's at the same time
    team.people[ANA]!.consoleGuard.allow(/status of 409/)
    await dialog(ana).getByLabel(t('program.production')).fill('https://invoices.test.example/')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana).locator('[data-specs-problem]')).toHaveText(t('errors.production'))
    await dialog(ana).getByLabel(t('program.production')).fill('https://invoices.example/')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(ana.locator('[data-lost-program-page]')).toBeVisible()
    programId = (await ana.locator('[data-lost-program-page]').getAttribute('data-lost-program-page'))!
    await expect(ana.locator('[data-lost-about]')).toContainText('https://invoices.test.example/menu')
    // the colleague's list has it without a reload
    await expect(vic.locator('[data-lost-program="Rechnungen 98 🙂"]')).toBeVisible()
    await press(vic.locator('[data-lost-program] a'))
    await expect(vic.locator('[data-lost-program-page]')).toBeVisible()
    await expect(vic.locator('[data-lost-program-page] button')).toHaveCount(0)
  })

  await test.step('a screen, and what it leaves open', async () => {
    await press(ana.locator('[data-lost-want="start"] [data-lost-do]'))
    await dialog(ana).getByLabel(t('screen.name'), { exact: true }).fill('New invoice')
    await dialog(ana).getByLabel(t('screen.place'), { exact: true }).fill('Menu › New invoice')
    await press(dialog(ana).getByRole('button', { name: t('screen.addField') }))
    const field = dialog(ana).locator('[data-lost-field-row]')
    // a new row has the focus
    await expect(field.first().getByLabel(t('screen.fieldName'))).toBeFocused()
    await ana.keyboard.type('Amount')
    await field.first().getByLabel(t('screen.fieldKind')).selectOption('number')
    await field.first().getByLabel(t('screen.fieldLength')).fill('0')
    await press(dialog(ana).getByRole('button', { name: t('screen.addField') }))
    await expect(field.nth(1).getByLabel(t('screen.fieldName'))).toBeFocused()
    await ana.keyboard.type('amount')
    await press(dialog(ana).getByRole('button', { name: t('screen.addButton') }))
    await expect(dialog(ana).locator('[data-lost-button-row]').getByLabel(t('screen.buttonName'))).toBeFocused()
    await ana.keyboard.type('Save')
    await dialog(ana).locator('[data-lost-button-row]').getByLabel(t('screen.buttonLeads')).fill('Invoice saved')
    await press(dialog(ana).getByRole('button', { name: t('screen.addMessage') }))
    await expect(dialog(ana).locator('[data-lost-message-row]').getByLabel(t('screen.messageText'), { exact: true })).toBeFocused()
    await ana.keyboard.type('Enter an amount.')
    await dialog(ana).locator('[data-lost-message-row]').getByLabel(t('screen.messageWhen')).fill('Save without an amount')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(field.first().getByLabel(t('screen.fieldLength'))).toBeFocused()
    await expect(dialog(ana)).toContainText(t('form.twice'))
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the form for a screen')
    await field.first().getByLabel(t('screen.fieldLength')).fill('6')
    await field.nth(1).getByLabel(t('screen.fieldName')).fill('Currency')
    await field.nth(1).getByLabel(t('screen.fieldKind')).selectOption('choice')
    await field.nth(1).getByLabel(t('screen.fieldOptions')).fill('EUR\nUSD')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toHaveCount(0)
    await expect(said(ana)).toBeFocused()
    const screen = card(ana, 'New invoice')
    await expect(screen).toHaveAttribute('data-lost-state', 'accepted')
    await expect(screen.locator('[data-lost-field="Amount"]')).toContainText('Number, up to 6 characters')
    await expect(screen.locator('[data-lost-button="Save"]')).toContainText('opens “Invoice saved”')
    await expect(ana.locator('[data-lost-want="screen"]')).toContainText('The screen “Invoice saved”, which “New invoice” leads to')
    await expect(ana.locator('[data-lost-want="limit"]').first()).toBeVisible()
    await expect(card(vic, 'New invoice')).toBeVisible()
    await expect(vic.locator('[data-lost-program-page] button')).toHaveCount(0)
  })

  await test.step('values on both sides of the limit', async () => {
    const limit = ana.locator('[data-lost-want="limit"]').filter({ hasText: 'Amount' })
    await press(limit.locator('[data-lost-do]'))
    await expect(dialog(ana).getByLabel(t('try.field'), { exact: true })).toHaveValue('Amount')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toContainText(t('try.resultMissing'))
    await dialog(ana).getByLabel(t('try.value'), { exact: true }).fill('1000000')
    await dialog(ana).locator('[data-lost-taken="no"]').check()
    await dialog(ana).getByLabel(t('try.answer'), { exact: true }).fill('The amount is too large.')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the form for a value')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toHaveCount(0)
    await expect(limit).toContainText('a value it takes')
    await press(limit.locator('[data-lost-do]'))
    await dialog(ana).getByLabel(t('try.value'), { exact: true }).fill('999999')
    await dialog(ana).locator('[data-lost-taken="yes"]').check()
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(limit).toHaveCount(0)
    await expect(card(ana, 'New invoice').locator('[data-lost-try="refused"]')).toContainText('The amount is too large.')
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the page with a screen')
  })

  await test.step('what nobody looks at is set aside with its reason, and comes back', async () => {
    const empty = ana.locator('[data-lost-want="empty"]').filter({ hasText: 'Currency' })
    await press(empty.locator('[data-lost-aside]'))
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toContainText(t('aside.missing'))
    await ana.keyboard.type('It is always filled in.')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(empty).toHaveCount(0)
    const closed = ana.locator('[data-lost-closed="1"]')
    await closed.locator('summary').click()
    await expect(closed).toContainText('Set aside: It is always filled in.')
    await closed.getByRole('button').click()
    await expect(empty).toHaveCount(1)
  })

  await test.step('a question and its answer', async () => {
    await press(ana.locator('[data-lost-ask]'))
    await ana.keyboard.type('How is the discount worked out?')
    await press(dialog(ana).locator('[data-lost-save]'))
    const question = ana.locator('[data-lost-question="open"]')
    await expect(question).toContainText('How is the discount worked out?')
    await press(question.getByRole('button', { name: /^Answer: / }))
    await ana.keyboard.type('Two percent from 1000 on.')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(ana.locator('[data-lost-question="answered"]')).toContainText('Two percent from 1000 on.')
    await expect(vic.locator('[data-lost-question="answered"]')).toContainText('Two percent from 1000 on.')
  })

  await test.step('the document says that the source is lost, and each rule that it was only seen', async () => {
    const panel = ana.locator('[data-lost-document]')
    const rules = Number(await panel.getAttribute('data-lost-rules'))
    expect(rules).toBeGreaterThan(3)
    // twice at once: one document
    await panel.locator('[data-lost-write]').dblclick()
    await expect(said(ana)).toHaveText(t('said.written_other', { count: rules, formatted: rules }))
    await expect(panel).toHaveAttribute('data-lost-rules', '0')
    await expect(panel.locator('[data-lost-write]')).toHaveCount(0)
    await press(panel.locator('[data-lost-open-document]'))
    await expect(ana.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await openFacts(ana)
    await expect(ana.locator('[data-rule-counts], [data-rules-counts]').first()).toContainText(`${rules} seen on a screen`, { timeout: 30_000 })
    const markdown = await clientOf(team).call('specs.lostPrograms.get', { params: { orgId: team.orgId, projectId: project.id, programId } })
    expect(markdown.document).toMatchObject({ waiting: 0 })
    const listed = await clientOf(team).call('specs.featureRules.list', { params: { orgId: team.orgId, documentId: markdown.document!.id } })
    expect(listed.items.map((r) => r.certainty?.state)).toEqual(Array.from({ length: rules }, () => 'observed'))
    await openPanel(ana, 'sources')
    const source = ana.locator('[data-sources-panel] [data-source-kind="observation"]').first()
    await expect(source).toContainText(en('specs.sources.kind.observation'))
    await press(source.locator('a[data-source-name]'))
    await expect(card(ana, 'New invoice')).toBeInViewport()
    await expect(ana).toHaveURL(/\/lost-programs\/[0-9a-f-]{36}#screen-[0-9a-f-]{36}$/)
  })

  await test.step('the address turns out to be the real system: no value is tried any more, and whoever has the page open sees it', async () => {
    await press(ana.locator('[data-lost-change-program]'))
    await dialog(ana).getByLabel(t('program.production')).fill('https://invoices.test.example/')
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(ana.locator('[data-lost-on-production]')).toHaveText(t('program.onProduction'))
    await expect(vic.locator('[data-lost-on-production]')).toBeVisible()
    await expect(ana.locator('[data-lost-add-try]')).toHaveCount(0)
    await expect(ana.locator('[data-lost-start]')).toHaveCount(0)
    await expect(ana.locator('[data-lost-want="empty"], [data-lost-want="limit"]')).toHaveCount(0)
  })

  await test.step('turned off, it is read and deleted, and nothing is added', async () => {
    await setFlag('specs.lost_programs', '--deny-org', team.orgSlug)
    await expect(async () => {
      await reloadShown(ana, team, card(ana, 'New invoice'))
      await expect(ana.locator('[data-lost-off]')).toBeVisible({ timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    for (const button of ['add-screen', 'change-program', 'wish', 'ask', 'write', 'start', 'do']) await expect(ana.locator(`[data-lost-${button}]`), button).toHaveCount(0)
    await expect(ana.locator('[data-lost-delete-program]')).toBeVisible()
    await openShown(ana, team, `${specsPaths.project(team.orgSlug, KEY)}/features`, ana.locator('[data-features-view], [data-feature-list], main h1').first())
    await expect(ana.locator('[data-lost-programs-link]')).toHaveCount(0)
    await setFlag('specs.lost_programs', '--remove-deny-org', team.orgSlug)
  })

  await test.step('deleted, the document stays; an address that is gone is not found', async () => {
    await expect(async () => {
      await openShown(ana, team, `${home}/${programId}`, card(ana, 'New invoice'))
      await expect(ana.locator('[data-lost-off]')).toHaveCount(0, { timeout: 2_000 })
    }).toPass({ timeout: 60_000 })
    for (const who of [ANA, VIC]) team.people[who]!.consoleGuard.allow(/status of 404/)
    await press(ana.locator('[data-lost-delete-program]'))
    await expect(dialog(ana)).toContainText(t('remove.programKept'))
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await dialog(ana).getByRole('button', { name: t('delete'), exact: true }).click()
    await expect(ana).toHaveURL(new RegExp(`${home}$`))
    await expect(ana.locator('[data-lost-none]')).toBeVisible()
    expect(await programsOf(team, project.id)).toEqual([])
    await vic.reload()
    await expect(vic.locator('[data-lost-program-page]')).toHaveCount(0)
    await expect(vic.getByRole('heading', { name: en('web.shell.notFound.title') })).toBeVisible()
  })
})

test('DBR-10: customer data is covered before a picture leaves the computer, by mouse and by keyboard; what the agent recorded waits for a person', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: ANA, orgRole: 'editor' }])
  const { project } = await editorSpec(team, { [ANA]: 'editor' }, KEY)
  const ana = team.people[ANA]!.page
  const at = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  const { id: programId } = await client.call('specs.lostPrograms.create', { params: at, body: { name: 'Invoices', testAddress: null, isTest: false } })
  const { screenId } = await client.call('specs.lostPrograms.addScreen', { params: { ...at, programId }, body: { name: 'New invoice', place: null, fields: [], buttons: [], messages: [] } })
  const url = `${specsPaths.project(team.orgSlug, KEY)}/lost-programs/${programId}`
  const addPicture = async () => {
    await press(card(ana, 'New invoice').locator('[data-lost-add-picture]'))
    await expect(dialog(ana).locator('[data-lost-reminder]')).toHaveText(t('picture.reminder'))
  }
  const boxes = dialog(ana).locator('[data-lost-box]')
  const pictures = async () => (await programOf(team, project.id, programId)).screens[0]!.pictures

  await test.step('a program without web pages offers no agent, and a screen without words says what to do', async () => {
    await openShown(ana, team, url, card(ana, 'New invoice'))
    await expect(ana.locator('[data-lost-session]')).toContainText(t('session.textPictures'))
    await expect(ana.locator('[data-lost-start], [data-lost-add-try]')).toHaveCount(0)
    await expect(card(ana, 'New invoice')).toContainText(t('screen.empty'))
    await expect(card(ana, 'New invoice').locator('[data-lost-accept]')).toHaveCount(0)
  })

  await test.step('no file, a file of another kind, a broken picture', async () => {
    await addPicture()
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toContainText(t('picture.missing'))
    await dialog(ana).locator('[data-lost-file]').setInputFiles({ name: 'invoice.svg', mimeType: 'image/svg+xml', buffer: Buffer.from('<svg xmlns="http://www.w3.org/2000/svg"/>') })
    await expect(dialog(ana)).toContainText(t('picture.wrongType'))
    await dialog(ana).locator('[data-lost-file]').setInputFiles({ name: 'invoice.png', mimeType: 'image/png', buffer: Buffer.from('not a picture') })
    await expect(dialog(ana)).toContainText(t('picture.broken'))
    await expect(dialog(ana).locator('[data-lost-looked]')).toHaveCount(0)
  })

  await test.step('covered by mouse and by keyboard: the stored file is black there', async () => {
    await dialog(ana).locator('[data-lost-file]').setInputFiles({ name: 'Rechnung Müller.png', mimeType: 'image/png', buffer: await drawn(ana) })
    const image = dialog(ana).getByRole('img', { name: 'Rechnung Müller.png' })
    await expect(image).toBeVisible()
    const r = (await image.boundingBox())!
    const on = (x: number, y: number) => [r.x + (x / PICTURE.width) * r.width, r.y + (y / PICTURE.height) * r.height] as const
    await ana.mouse.move(...on(210, 10))
    await ana.mouse.down()
    await ana.mouse.move(...on(300, 40), { steps: 4 })
    await ana.mouse.move(...on(390, 70), { steps: 4 })
    await ana.mouse.up()
    await expect(boxes).toHaveCount(1)
    // nobody said yet that the picture was looked at
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toContainText(t('picture.lookedMissing'))
    await expect(dialog(ana).locator('[data-lost-looked]')).toBeFocused()
    await ana.keyboard.press('Space')
    // another cover is another picture: it is looked at again
    await press(dialog(ana).locator('[data-lost-add-box]'))
    await expect(boxes).toHaveCount(2)
    await expect(boxes.nth(1)).toBeFocused()
    await expect(dialog(ana).locator('[data-lost-looked]')).not.toBeChecked()
    for (let i = 0; i < 7; i++) await ana.keyboard.press('Control+ArrowLeft')
    for (let i = 0; i < 7; i++) await ana.keyboard.press('Control+ArrowDown')
    for (let i = 0; i < 3; i++) await ana.keyboard.press('Control+Shift+ArrowDown')
    await expectNoSeriousViolations(ana, { include: 'dialog[open]' })
    await fits(ana, 'the form for a picture')
    // a third one by mistake, taken away with Delete
    await press(dialog(ana).locator('[data-lost-add-box]'))
    await expect(boxes.nth(2)).toBeFocused()
    await ana.keyboard.press('Delete')
    await expect(boxes).toHaveCount(2)
    await dialog(ana).locator('[data-lost-looked]').check()
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toHaveCount(0, { timeout: 30_000 })
    await expect(said(ana)).toHaveText(t('said.picture'))
    const [stored] = await pictures()
    expect(stored).toMatchObject({ name: 'Rechnung Müller.png', contentType: 'image/png' })
    const colours = await coloursOf(ana, stored!.url)
    expect(colours).toMatchObject({ width: PICTURE.width, height: PICTURE.height, red: 0, blue: 0 })
    expect(colours.black).toBeGreaterThan(160 * 40 + 60 * 20)
    await expect(card(ana, 'New invoice').locator('[data-lost-picture] img')).toBeVisible()
    await expect(card(ana, 'New invoice')).toContainText(t('screen.onlyPicture'))
  })

  await test.step('without a cover the file goes as it is, a pasted one too; a recording cannot be covered', async () => {
    await addPicture()
    const jpeg = await drawn(ana, 'image/jpeg')
    await ana.evaluate((data) => {
      const files = new DataTransfer()
      files.items.add(new File([Uint8Array.from(atob(data), (c) => c.charCodeAt(0))], 'pasted.jpg', { type: 'image/jpeg' }))
      // Firefox's ClipboardEvent drops the clipboardData it is given: set it on the event
      const event = new ClipboardEvent('paste', { clipboardData: files, bubbles: true, cancelable: true })
      if (event.clipboardData !== files) Object.defineProperty(event, 'clipboardData', { value: files })
      document.activeElement!.dispatchEvent(event)
    }, jpeg.toString('base64'))
    await expect(dialog(ana).getByRole('img', { name: 'pasted.jpg' })).toBeVisible()
    await dialog(ana).locator('[data-lost-looked]').check()
    await press(dialog(ana).locator('[data-lost-save]'))
    await expect(dialog(ana)).toHaveCount(0, { timeout: 30_000 })
    const stored = (await pictures()).find((p) => p.name === 'pasted.jpg')!
    expect(stored.sizeBytes).toBe(jpeg.length)
    expect((await coloursOf(ana, stored.url)).red).toBeGreaterThan(5_000)

    await addPicture()
    await dialog(ana).locator('[data-lost-file]').setInputFiles({ name: 'walk.webm', mimeType: 'video/webm', buffer: Buffer.from([0x1a, 0x45, 0xdf, 0xa3]) })
    await expect(dialog(ana).locator('[data-lost-recording]')).toHaveText(t('picture.recording'))
    await expect(dialog(ana).locator('[data-lost-add-box]')).toHaveCount(0)
    await ana.keyboard.press('Escape')
    await expect(dialog(ana)).toHaveCount(0)

    await card(ana, 'New invoice').getByRole('button', { name: t('picture.deleteOf', { name: 'pasted.jpg' }) }).click()
    await dialog(ana).getByRole('button', { name: t('delete'), exact: true }).click()
    await expect(card(ana, 'New invoice').locator('[data-lost-picture]')).toHaveCount(1)
  })

  await test.step('what the agent recorded waits; what no page said is marked, and left out once a person accepts it', async () => {
    // as a session leaves it: the screen has what the agent named, and one message that no page has
    const entry = { fields: [{ name: 'Amount', kind: 'number', maxLength: 6, options: [] }], buttons: [{ name: 'Save', leadsTo: null }], messages: [{ text: 'Enter an amount.', when: null }, { text: 'Made up by the agent.', when: null }] }
    await systemSql([`update lost_program_screens set entry = ${literal(JSON.stringify(entry))}::jsonb, accepted = null, accepted_at = null, accepted_by = null, waits = true, by_agent = true, missing = array['Made up by the agent.'], version = version + 1 where id = ${literal(screenId)}`])
    await reloadShown(ana, team, card(ana, 'New invoice'))
    const screen = card(ana, 'New invoice')
    await expect(screen).toHaveAttribute('data-lost-state', 'waits')
    await expect(screen.locator('[data-lost-message="Made up by the agent."] [data-lost-badge="missing"]')).toBeVisible()
    await expect(screen.locator('[data-lost-missing="1"]')).toBeVisible()
    await expect(ana.locator('[data-lost-document]')).toHaveAttribute('data-lost-rules', '0')
    await expectNoSeriousViolations(ana, { include: 'main' })
    await fits(ana, 'the page with a screen that waits')
    await press(screen.locator('[data-lost-accept]'))
    await expect(said(ana)).toHaveText(t('said.accepted', { screen: 'New invoice' }))
    await expect(screen).toHaveAttribute('data-lost-state', 'accepted')
    await expect(screen.locator('[data-lost-message]')).toHaveCount(1)
    await expect(ana.locator('[data-lost-document]')).not.toHaveAttribute('data-lost-rules', '0')
  })
})
