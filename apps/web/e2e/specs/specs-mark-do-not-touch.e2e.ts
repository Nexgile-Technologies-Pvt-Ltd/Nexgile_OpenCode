/**
 * MAP-5 (#1939): **Mark as do not touch**, with its three ways in, on the local stack.
 *
 * - A passage of a design: its words and the files that it links stand in the form; what is marked stands at once at the top of that design, on the
 *   map and in the brief of an item. With the keys; what is missing, wrong or there already; two presses are one; back to the text.
 * - A file or a line of code: at a box of the map, in the Sources of a rule. A place that is none is said at its field.
 * - A difference: "it is not a difference, the code must stay as it is"; what is to be fixed already says the opposite, and is named.
 * - Who may only comment asks an editor; who may only read, and everybody with the switch off, is offered nothing. Light, dark, phone, axe.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import type { CreateOpenPointBody } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { TEAM, VICTOR } from './support/connections-shop.ts'
import { sheet } from './support/design-map.ts'
import { designShop, JOB, type DesignShop } from './support/design-shop.ts'
import { BASKET_JOB, basketDifference, basketShop, differenceOf, found, reopenDifference } from './support/differences.ts'
import { runSelectionAction, selectionActions } from './support/document-actions.ts'
import { openFacts } from './support/facts.ts'
import { openPanel } from './support/side-panel.ts'
import { editorContent, seedDocuments, selectText } from './support/spec-editor.ts'
import { addProjectMember, clientOf, expect, openShown, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

const m = (key: string, values?: Record<string, string | number>) => en(`specs.doNotTouch.mark.${key}`, values)
const NIGHT = 'The clearing job runs at 03:10, not at midnight.'
const WHY = 'At midnight the old price list is still loaded.'
const EDDIE = TEAM[0].email
const SOON = new Date(Date.now() + 90 * 86_400_000).toISOString().slice(0, 10)

const form = (page: Page) => page.locator('[data-settings-dialog="mark-do-not-touch"]')
const field = (page: Page, name: 'title' | 'why' | 'relied-on-by') => form(page).locator(`[data-point-text="${name}"]`)
const file = (page: Page, n = 1) => form(page).locator(`[data-oddity-place="${n}"] [data-place-field="path"]`)
const lines = (page: Page, n = 1) => form(page).locator(`[data-oddity-place="${n}"] [data-place-field="lines"]`)
const send = (page: Page) => form(page).locator('[data-point-submit]')
const block = (page: Page) => page.locator('[data-marks-block]')
const said = (page: Page, words: string) => page.locator('[data-sonner-toast]').filter({ hasText: words })
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const wrong = (at: Locator) => at.locator('xpath=..').getByRole('alert')

const marks = async (shop: Pick<DesignShop, 'team' | 'at'>) => (await clientOf(shop.team).call('specs.openPoints.list', { params: shop.at, query: { view: 'oddities', state: 'all', limit: 50 } })).items.toSorted((a, b) => a.number - b.number)
const add = (shop: Pick<DesignShop, 'team' | 'at'>, body: Omit<CreateOpenPointBody, 'kind'>) =>
  clientOf(shop.team).call('specs.openPoints.create', { params: shop.at, body: { kind: 'oddity', evenIfThere: true, ...body } as CreateOpenPointBody }, { idempotencyKey: randomUUID() })

test('from a passage of a design: the form knows its words and its file, and what is marked stands there at once', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, TEAM)
  const shop = await designShop(team, fakeGithub, 'SHOP', { hasJob: true })
  await addProjectMember(team, shop.project.id, EDDIE, 'editor')
  const { page: eddie, consoleGuard } = team.people[EDDIE]!
  // a file that is not there is refused, and what is known already is asked about
  consoleGuard.allow(/status of (409|422)/)
  await eddie.setViewportSize({ width: 1440, height: 900 })
  const design = shop.ids['payment-gateway']!
  await seedDocuments(team, [{ document: design, markdown: `---\ninclusion: manual\n---\n\n# Payment gateway\n\nIt takes the money.\n\n${NIGHT} See [the job](/${JOB}#L3) and [its folder](/services/checkout/).\n` }], { links: true })
  const text = editorContent(eddie)
  // the page knows what the links of the text name
  const links = eddie.waitForResponse((res) => res.ok() && res.url().endsWith(`/documents/${design}/links`))
  await openShown(eddie, team, `${shop.url()}/payment-gateway`, text)
  await expect(text).toContainText(NIGHT)
  await links

  await test.step('the words are the name, the linked file is the place; Escape is back in the text with the words selected', async () => {
    await selectText(eddie, NIGHT)
    await runSelectionAction(eddie, 'do-not-touch.mark')
    await expect(field(eddie, 'title')).toHaveValue(NIGHT)
    // the name is there, so why is asked first
    await expect(field(eddie, 'why')).toBeFocused()
    // only what is selected counts, and these words link nothing
    await expect(file(eddie)).toHaveValue('')
    await expectNoSeriousViolations(eddie)
    await eddie.keyboard.press('Escape')
    await expect(form(eddie)).toHaveCount(0)
    await expect(text).toBeFocused()
    await expect.poll(() => eddie.evaluate(() => String(window.getSelection()))).toBe(NIGHT)
  })

  await test.step('what is missing and what is wrong is said at its field, and the first one has the focus', async () => {
    await selectText(eddie, 'the job')
    await runSelectionAction(eddie, 'do-not-touch.mark')
    await expect(field(eddie, 'title')).toHaveValue('the job')
    await expect(file(eddie)).toHaveValue(JOB)
    await expect(lines(eddie)).toHaveValue('3')
    await expect(form(eddie).locator('[data-oddity-places]')).toHaveAttribute('data-oddity-places', '1')
    await send(eddie).click()
    await expect(wrong(field(eddie, 'why'))).toHaveText(m('whyMissing'))
    await expect(field(eddie, 'why')).toBeFocused()
    await field(eddie, 'title').fill('  ')
    await lines(eddie).fill('9-2')
    await send(eddie).click()
    await expect(wrong(field(eddie, 'title'))).toHaveText(m('whatMissing'))
    await expect(field(eddie, 'title')).toBeFocused()
    await expect(form(eddie).getByText(en('specs.oddities.place.linesWrong'))).toBeVisible()
    await field(eddie, 'title').fill('x'.repeat(301))
    await expect(wrong(field(eddie, 'title'))).toContainText('300')
    // a day that is over
    await form(eddie).locator('[data-point-due-input]').fill('2020-01-01')
    await expect(form(eddie).getByText(en('specs.openPoints.add.dueOver'))).toBeVisible()
    await expectNoSeriousViolations(eddie)
    expect(await marks(shop)).toHaveLength(1)
  })

  await test.step('a file that is not there is said under it; nothing is written', async () => {
    await field(eddie, 'title').fill(NIGHT)
    await field(eddie, 'why').fill(WHY)
    await form(eddie).locator('[data-point-due-input]').fill('')
    await file(eddie).fill('services/checkout/src/nowhere.ts')
    await lines(eddie).fill('3')
    await send(eddie).click()
    await expect(form(eddie).locator('[data-place-refused]')).toBeVisible()
    await expect(file(eddie)).toBeFocused()
    expect(await marks(shop)).toHaveLength(1)
  })

  await test.step('something is known of these lines already: it is named, and this one is added all the same with two presses, once', async () => {
    await file(eddie).fill(JOB)
    await send(eddie).click()
    const there = form(eddie).locator('[data-point-exists]')
    await expect(there).toContainText('OP-1')
    await there.locator('[data-point-add-anyway]').dblclick()
    await expect(form(eddie)).toHaveCount(0)
    await expect(said(eddie, m('done'))).toBeVisible()
    await expect(text).toBeFocused()
    const all = await marks(shop)
    expect(all).toHaveLength(2)
    expect(all[1]).toMatchObject({ title: NIGHT, state: 'decided', verdict: 'keep', decision: { reason: WHY }, dueOn: null, ownerName: expect.stringContaining('Eddie'), code: [{ path: JOB, lineFrom: 3, lineTo: 3 }] })
    expect(all[1]!.links).toHaveLength(1)
  })

  await test.step('the line under the name counts it at once, and the way to it is in the message', async () => {
    await expect(eddie.locator('[data-facts-line] [data-fact="marks"]')).toHaveText(en('specs.doNotTouch.sign_other', { count: 2 }))
    await said(eddie, m('done')).getByRole('button', { name: en('specs.openPoints.errors.openIt', { key: 'OP-2' }) }).click()
    await expect(eddie).toHaveURL(/\/open-points\/OP-2$/)
    await eddie.goBack()
    await expect(text).toContainText(NIGHT)
  })

  await test.step('it stands at the top of this design at once, for others too, and on the map', async () => {
    await openFacts(eddie)
    await expect(block(eddie)).toContainText(NIGHT)
    await expect(block(eddie)).toContainText(WHY)
    // once: with the facts, and not in the text as well
    await expect(block(eddie)).toHaveCount(1)
    const mark = (await clientOf(team).call('specs.designMap.get', { params: shop.at, query: { level: 'system', show: 'state' } })).marks.find((one) => one.title === NIGHT)!
    expect(mark.boxes).toContain(design)
    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, `${shop.url()}/payment-gateway`, editorContent(victor))
    await openFacts(victor)
    await expect(block(victor)).toContainText(NIGHT)
    // an item that touches the file has it in its brief
    const item = await clientOf(team).call('specs.workItems.create', { params: shop.at, body: { title: 'Change the clearing', description: { purpose: `Touches \`${JOB}\`` } } })
    const brief = JSON.stringify((await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key: item.key }, query: { include: 'brief' } })).brief)
    expect(brief).toContain(NIGHT)
    expect(brief).toContain(WHY)
  })

  await test.step('only at selected text of a design, and only for who may add one; not with the switch off', async () => {
    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, `${shop.url()}/payment-gateway`, editorContent(victor))
    await selectText(victor, 'It takes the money.')
    expect(await selectionActions(victor)).not.toContain('do-not-touch.mark')
    await setNewScreens(team, false)
    await openShown(eddie, team, `${shop.url()}/payment-gateway`, text)
    await selectText(eddie, 'It takes the money.')
    await expect(eddie.locator('[data-selection-menu]')).toBeVisible()
    await expect(eddie.locator('[data-document-action="do-not-touch.mark"]')).toHaveCount(0)
  })
})

test('from the code: at a box of the map and at the lines of a rule; a folder waits for its file; who may only comment asks an editor', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [TEAM[0], { email: 'member@acme.test', orgRole: 'editor' }, TEAM[1]])
  const shop = await designShop(team, fakeGithub, 'SHOP', { hasJob: true })
  const client = clientOf(team)
  await addProjectMember(team, shop.project.id, EDDIE, 'editor')
  await addProjectMember(team, shop.project.id, 'member@acme.test', 'commenter')
  // a folder is refused, and what is known already is asked about
  for (const { consoleGuard } of Object.values(team.people)) consoleGuard.allow(/40[09]/)
  const eddie = team.people[EDDIE]!.page
  const mia = team.people['member@acme.test']!.page
  const checkout = shop.ids['checkout-service']!
  const codeOf = (id: string) => shop.url(`?view=map&sheet=${encodeURIComponent(`box:code:${id}`)}`)

  await test.step('a folder of a box: the form waits for the name of the file, and the sheet stays', async () => {
    await eddie.setViewportSize({ width: 1440, height: 900 })
    await openShown(eddie, team, codeOf(checkout), sheet(eddie))
    const button = sheet(eddie).locator('[data-mark-this]').first()
    const path = (await button.getAttribute('data-mark-this'))!
    expect(path).toBe('services/checkout/')
    await expect(button).toHaveAccessibleName(`${m('action')} ${path}`)
    await button.focus()
    await eddie.keyboard.press('Enter')
    await expect(field(eddie, 'title')).toBeFocused()
    await expect(file(eddie)).toHaveValue(path)
    await eddie.keyboard.press('Escape')
    await expect(button).toBeFocused()
    await expect(sheet(eddie)).toBeVisible()
    await eddie.keyboard.press('Enter')
    await field(eddie, 'title').fill(NIGHT)
    await field(eddie, 'why').fill(WHY)
    await send(eddie).click()
    await expect(wrong(file(eddie))).toHaveText(en('specs.oddities.place.pathWrong'))
    await expect(file(eddie)).toBeFocused()
    await file(eddie).fill(JOB)
    await form(eddie).locator('[data-point-due-input]').fill(SOON)
    await field(eddie, 'relied-on-by').fill('Finance')
    await send(eddie).click()
    await expect(form(eddie)).toHaveCount(0)
    await expect(sheet(eddie)).toBeVisible()
    expect((await marks(shop))[1]).toMatchObject({ title: NIGHT, verdict: 'keep', dueOn: SOON, reliedOnBy: 'Finance', code: [{ path: JOB, lineFrom: null }] })
  })

  await test.step('the lines of a rule in its sources, on a phone, light and dark', async () => {
    const feature = await client.call('specs.projectDocs.create', { params: shop.at, body: { kind: 'feature', name: 'baskets', title: 'Baskets' } })
    await seedDocuments(team, [{ document: feature.id, markdown: '---\ninclusion: manual\n---\n\n# Baskets\n\n## Requirements\n\n- REQ-BAS-001: WHEN the night begins THE SYSTEM SHALL clear old baskets.\n' }])
    await client.call('specs.sources.create', { params: { orgId: team.orgId, documentId: feature.id }, body: { anchor: 'REQ-BAS-001', target: { kind: 'code', path: JOB, lineFrom: 3, lineTo: 4 } } }, { idempotencyKey: randomUUID() })
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, 'SHOP')}/features/baskets`, editorContent(eddie))
    await openPanel(eddie, 'sources')
    const button = eddie.locator('[data-sources-panel] [data-mark-this]')
    await expect(button).toHaveCount(1)
    await button.click()
    await expect(file(eddie)).toHaveValue(JOB)
    await expect(lines(eddie)).toHaveValue('3-4')
    for (const colorScheme of ['light', 'dark'] as const) {
      await eddie.emulateMedia({ colorScheme })
      for (const [width, height] of [[1280, 720], [640, 360], [390, 844], [320, 700]] as const) {
        await eddie.setViewportSize({ width, height })
        expect(await sideways(eddie), `${width}`).toBeLessThanOrEqual(0)
        expect(await form(eddie).evaluate((el) => el.scrollWidth - el.clientWidth), `${width}`).toBeLessThanOrEqual(0)
        await expect(send(eddie)).toBeInViewport()
      }
      await expectNoSeriousViolations(eddie)
    }
    await eddie.emulateMedia({ colorScheme: 'light' })
    // the answer takes three seconds: the form waits, says so and sends once
    let sent = 0
    await eddie.route('**/open-points', async (route) => {
      if (route.request().method() === 'POST') {
        sent++
        await new Promise((resolve) => setTimeout(resolve, 3_000))
      }
      await route.continue()
    })
    await field(eddie, 'title').fill('Old baskets go at night')
    await field(eddie, 'why').fill('Nobody shops then.')
    await field(eddie, 'title').press('Enter')
    await expect(send(eddie)).toBeDisabled()
    await eddie.keyboard.press('Enter')
    await eddie.keyboard.press('Escape')
    await expect(form(eddie)).toBeVisible()
    // the same lines are known by now
    await form(eddie).locator('[data-point-add-anyway]').click()
    await expect(form(eddie)).toHaveCount(0)
    expect(sent).toBe(2)
    await eddie.unroute('**/open-points')
    expect((await marks(shop)).filter((one) => one.title === 'Old baskets go at night')).toHaveLength(1)
  })

  await test.step('a Commenter asks: it stands there as not decided yet, and nobody else can be chosen to look after it', async () => {
    await mia.setViewportSize({ width: 1440, height: 900 })
    await openShown(mia, team, codeOf(checkout), sheet(mia))
    await sheet(mia).locator('[data-mark-this]').first().click()
    await expect(form(mia)).toContainText(m('introAsks'))
    await expect(form(mia).locator('[data-point-owner-select] option')).toHaveCount(2)
    await field(mia, 'title').fill('The gateway asks twice')
    await field(mia, 'why').fill('The bank forgets the first one.')
    await file(mia).fill('services/checkout/index.ts')
    await send(mia).click()
    await expect(said(mia, m('doneAsks'))).toBeVisible()
    expect((await marks(shop)).at(-1)).toMatchObject({ title: 'The gateway asks twice', state: 'open', verdict: null, note: 'The bank forgets the first one.' })
    await expect(sheet(mia).locator('[data-marks-block]')).toContainText('The gateway asks twice')
    await expect(sheet(mia).locator('[data-marks-block]')).toContainText(en('specs.doNotTouch.undecided'))
  })

  await test.step('a Viewer is offered nothing', async () => {
    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, codeOf(checkout), sheet(victor))
    await expect(sheet(victor).locator('[data-box-place]').first()).toBeVisible()
    await expect(victor.locator('[data-mark-this]')).toHaveCount(0)
  })
})

test('from a difference: it is none, the code must stay as it is; what is to be fixed already says the opposite', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, TEAM)
  await setNewScreens(team, true)
  const shop = await basketShop(team, fakeGithub, { [EDDIE]: 'editor', [VICTOR]: 'viewer' })
  const at = { team, at: { orgId: team.orgId, projectId: shop.project.id } }
  await found(shop, [basketDifference(shop)])
  const { page, consoleGuard } = team.people[EDDIE]!
  consoleGuard.allow(/409/)
  const url = `${specsPaths.project(team.orgSlug, 'SHOP')}/differences/1`
  const stays = (name: 'is' | 'title' | 'reliedOnBy' | 'until') => page.locator(`[data-difference-stays="${name}"]`)
  const go = page.locator('[data-difference-not-send]')
  const result = page.locator('[data-difference-result]')
  const KEPT = 'Baskets are kept for 60 days'
  const REASON = 'The letters to customers count on it.'

  await test.step('somebody decided before that these lines are to be fixed: the answer is refused and names it', async () => {
    const { point } = await add(at, { title: 'The job counts sixty days', code: [{ path: BASKET_JOB, lineFrom: 1 }], keep: undefined })
    await clientOf(team).call('specs.openPoints.decide', { params: { ...at.at, number: point.number }, body: { outcome: 'fix', right: 'Ninety days.', reason: 'Promised.', updatedAt: point.updatedAt } }, { idempotencyKey: randomUUID() })
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url, page.locator('[data-difference="1"]'))
    await page.locator('[data-difference-way="not"]').click()
    await expect(stays('is')).not.toBeChecked()
    await expect(stays('title')).toHaveCount(0)
    await page.locator('[data-difference-reason]').fill(REASON)
    await page.keyboard.press('Tab')
    await expect(stays('is')).toBeFocused()
    await page.keyboard.press('Space')
    await expect(go).toHaveText(en('specs.differences.not.mustStaySend'))
    await go.click()
    await expect(stays('title')).toBeFocused()
    await expect(page.locator('[data-difference-stays-fields]').getByRole('alert')).toHaveText(m('whatMissing'))
    await expectNoSeriousViolations(page)
    await stays('title').fill('The job counts sixty days')
    await stays('until').fill('2020-01-01')
    await expect(page.locator('[data-difference-stays-fields]').getByRole('alert')).toHaveText(en('specs.openPoints.add.dueOver'))
    // further away than the platform takes
    await stays('until').fill('2099-01-31')
    await expect(page.locator('[data-difference-stays-fields]').getByRole('alert')).toHaveText(en('specs.openPoints.add.dueFar'))
    await stays('until').fill('')
    await go.click()
    await expect(page.locator(`[data-point-exists="${point.number}"]`)).toBeVisible()
    expect((await differenceOf(shop)).state).toBe('open')
    // what was typed is still there
    await expect(page.locator('[data-difference-reason]')).toHaveValue(REASON)
    // it is decided otherwise meanwhile
    const again = (await clientOf(team).call('specs.openPoints.get', { params: { ...at.at, number: point.number } })).point
    const { point: open } = await clientOf(team).call('specs.openPoints.decide', { params: { ...at.at, number: point.number }, body: { outcome: 'reopened', reason: 'No.', updatedAt: again.updatedAt } }, { idempotencyKey: randomUUID() })
    await clientOf(team).call('specs.openPoints.decide', { params: { ...at.at, number: point.number }, body: { outcome: 'dismissed', reason: 'No.', updatedAt: open.updatedAt } }, { idempotencyKey: randomUUID() })
  })

  await test.step('it must stay: one answer, one entry at the lines of the difference, and the result leads to it', async () => {
    await stays('title').fill(`  ${KEPT} `)
    await stays('reliedOnBy').fill('Customer letters')
    await stays('until').fill(SOON)
    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await sideways(page), `${width}`).toBeLessThanOrEqual(0)
      await expectNoSeriousViolations(page)
    }
    await page.setViewportSize({ width: 1440, height: 900 })
    await go.dblclick()
    await expect(result).toContainText('It is not a difference')
    await expect(result).toContainText(REASON)
    const difference = await differenceOf(shop)
    expect(difference).toMatchObject({ state: 'not_a_difference', mustStay: { title: KEPT } })
    const kept = (await marks(at)).filter((one) => one.title === KEPT)
    expect(kept).toHaveLength(1)
    expect(kept[0]).toMatchObject({ number: difference.mustStay!.number, state: 'decided', verdict: 'keep', dueOn: SOON, reliedOnBy: 'Customer letters', decision: { reason: REASON }, code: [{ path: BASKET_JOB }] })
    await expectNoSeriousViolations(page)
    // found again by the next check: it is known, and nobody is asked
    expect(await found(shop, [basketDifference(shop)])).toMatchObject([{ is: 'known', number: 1 }])
    expect((await differenceOf(shop)).state).toBe('not_a_difference')
    await result.locator('[data-difference-must-stay] a').click()
    await expect(page).toHaveURL(new RegExp(`/open-points/OP-${kept[0]!.number}$`))
  })

  await test.step('the lines of the code in the side sheet, and a Viewer', async () => {
    await reopenDifference(shop)
    await openShown(page, team, `${url}?sheet=${encodeURIComponent('difference-place:1/3')}`, page.locator('[data-difference-place="code"]'))
    await page.locator('[data-difference-place="code"] [data-mark-this]').click()
    await expect(file(page)).toHaveValue(BASKET_JOB)
    await expect(lines(page)).not.toHaveValue('')
    await page.keyboard.press('Escape')
    await expect(form(page)).toHaveCount(0)
    await expect(page.locator('[data-difference-place="code"]')).toBeVisible()
    const victor = team.people[VICTOR]!.page
    await openShown(victor, team, `${url}?sheet=${encodeURIComponent('difference-place:1/3')}`, victor.locator('[data-difference-place="code"]'))
    await expect(victor.locator('[data-mark-this], [data-difference-stays], [data-difference-way]')).toHaveCount(0)
  })
})
