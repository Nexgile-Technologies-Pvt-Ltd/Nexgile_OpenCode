/**
 * A day that is typed half, or that does not exist, is not "no date" (#2529): the browser hands on an empty text for it, and a release, a phase and a work item lost
 * their day without a word. Typed part by part with the keys, as a person does: `fill` puts a whole day there at once.
 */
import type { Locator, Page } from '@playwright/test'
import { randomUUID } from 'node:crypto'
import { openPanel } from './support/side-panel.ts'
import { editorSpec, openDocument } from './support/spec-editor.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const KEY = 'SHOP'
const SAYS = 'This day is not complete, or there is no such day. Write day, month and a year of four digits, or empty the field.'

/** From the first part of the field on, which is the month in English. */
async function typeDay(page: Page, field: Locator, keys: string): Promise<void> {
  await field.focus()
  for (let part = 0; part < 2; part++) await page.keyboard.press('ArrowLeft')
  await page.keyboard.type(keys)
}
/** Each part with the key that empties it. */
async function emptyDay(page: Page, field: Locator): Promise<void> {
  await typeDay(page, field, '')
  for (const key of ['Backspace', 'ArrowRight', 'Backspace', 'ArrowRight', 'Backspace']) await page.keyboard.press(key)
}

test.skip(({ browserName }) => browserName === 'webkit', 'The WebKit of Playwright has no field for a day that takes keys')

test('a release keeps its day when somebody types a 31 February over it, and loses it only when the field is emptied', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  const { release } = await client.call('specs.releases.create', { params, body: { name: 'Winter release', kind: 'release', date: '2027-02-11' } })
  const stored = async () => (await client.call('specs.releases.list', { params, query: {} })).items.find(({ id }) => id === release.id)?.date
  const { page } = team.owner
  const change = page.locator('[data-release-change]').first()
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/releases`, change)
  const day = page.locator('[data-release-date-input]')
  const save = page.locator('[data-release-save]')
  const dialog = page.locator('dialog[open]')

  for (const width of [1280, 390]) {
    await page.setViewportSize({ width, height: 800 })
    await change.click()
    for (const keys of ['02312027', '0231', '02030027', '020320271']) {
      await typeDay(page, day, keys)
      await save.click()
      await expect(day, keys).toBeFocused()
      await expect(day, keys).toHaveAttribute('aria-invalid', 'true')
      await expect(day, keys).toHaveAccessibleDescription(new RegExp(SAYS))
      await expect(page.getByText(SAYS), keys).toBeInViewport({ ratio: 1 })
    }
    expect(await dialog.evaluate((one) => one.scrollWidth - one.clientWidth)).toBe(0)
    expect(await stored()).toBe('2027-02-11')
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
  }

  await change.click()
  await typeDay(page, day, '02282027')
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(await stored()).toBe('2027-02-28')
  await change.click()
  await emptyDay(page, day)
  await save.click()
  await expect(dialog).toHaveCount(0)
  expect(await stored()).toBeNull()
})

test('fields that save when they are left keep the stored day: a phase, the table of work items, and the page of an item', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'organisation' })
  const params = { orgId: team.orgId, projectId: project.id }
  const phase = await client.call('specs.phases.create', { params, body: { name: 'Sprint 1', startDate: '2027-01-04', targetDate: '2027-01-29' } })
  const item = await client.call('specs.workItems.create', { params, body: { title: 'Pay with a card', status: 'ready', dueDate: '2027-01-20' } })
  const { page } = team.owner
  const sent: string[] = []
  page.on('request', (request) => { if (request.method() === 'PATCH') sent.push(request.postData() ?? '') })
  const keeps = async (field: Locator, day: string) => {
    await typeDay(page, field, '0231')
    await field.blur()
    await expect(field).toHaveAccessibleDescription(new RegExp(SAYS))
    expect(sent).toEqual([])
    // Escape gives up what was begun, and the stored day stands there again
    await field.focus()
    await page.keyboard.press('Escape')
    await expect(page.getByText(SAYS)).toHaveCount(0)
    if (await field.count() > 0) await expect(field).toHaveValue(day)
  }

  const phases = page.locator('[data-roadmap-phases]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/items/roadmap`, phases)
  await phases.click()
  const start = page.locator(`[data-phase-start="${phase.id}"]`)
  await typeDay(page, start, '0231')
  await page.locator('[data-phases-done]').click()
  // "Done" closes nothing over a day that would be lost
  await expect(start).toBeFocused()
  await expect(start).toHaveAccessibleDescription(new RegExp(SAYS))
  expect(sent).toEqual([])
  await typeDay(page, start, '01052027')
  await page.locator('[data-phases-done]').click()
  await expect(page.locator('dialog[open]')).toHaveCount(0)
  expect(sent.splice(0).map((body) => JSON.parse(body))).toEqual([{ startDate: '2027-01-05', was: { startDate: '2027-01-04' } }])

  const cell = page.locator(`[data-work-item-row="${item.key}"] [data-cell-edit="dueDate"]`)
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/items?look=table`, cell)
  await keeps(cell, '2027-01-20')

  const open = page.locator('[data-item-field-open="dueDate"]')
  await openShown(page, team, specsPaths.item(team.orgSlug, KEY, item.key), open)
  await open.click()
  await keeps(page.locator('[data-item-field-row="dueDate"] input[type="date"]'), '2027-01-20')
})

test('buttons that save beside the one of the form keep the day as well: "Freeze now", "Save and next", and an older version by hand', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const client = clientOf(team)
  const target = await editorSpec(team, {})
  const { page } = team.owner
  const sent: string[] = []
  page.on('request', (request) => { if (['POST', 'PATCH'].includes(request.method()) && /\/(?:spec-releases|demands|past-versions)\b/.test(new URL(request.url()).pathname)) sent.push(`${request.method()} ${new URL(request.url()).pathname}`) })
  const refused = async (field: Locator, button: Locator) => {
    await typeDay(page, field, '0231')
    await button.click()
    await expect(field).toBeFocused()
    await expect(field).toHaveAccessibleDescription(new RegExp(SAYS))
    // one sentence, also where the form asks for a day itself
    await expect(field.locator('xpath=..').locator('.text-destructive:visible')).toHaveText([SAYS])
    expect(sent).toEqual([])
  }

  const fresh = page.locator('[data-release-new]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/releases`, fresh)
  await fresh.click()
  await page.locator('[data-release-name-input]').fill('Spring')
  await refused(page.locator('[data-release-date-input]'), page.locator('[data-release-freeze-now]'))

  const params = { orgId: team.orgId, projectId: target.project.id }
  // without a file, which a contract needs to begin with
  const list = await client.call('specs.demandLists.create', { params, body: { name: 'Contract with the shop', kind: 'regulation', fileIds: [] } }, { idempotencyKey: randomUUID() })
  await client.call('specs.demandLists.update', { params: { ...params, listId: list.id }, body: { kind: 'contract', revision: list.revision } })
  for (const number of ['1.1', '1.2']) {
    await client.call('specs.demands.create', { params: { ...params, listId: list.id }, body: { text: `The shop keeps goods for ${number} days.`, number, title: null, kind: 'must', sectionId: null } }, { idempotencyKey: randomUUID() })
  }
  const demand = page.locator('[data-demand-open]').first()
  await openShown(page, team, `${specsPaths.project(team.orgSlug, target.project.key)}/demands?list=${list.id}`, demand)
  await demand.click()
  const due = page.locator('[data-demand-field="due"]')
  await refused(due, page.locator('[data-demand-save-next]'))
  await typeDay(page, due, '02282027')
  await page.locator('[data-demand-save-next]').click()
  await expect.poll(() => sent.splice(0)).toHaveLength(1)

  await openDocument(page, team, target, 'requirements')
  await openPanel(page, 'history')
  await page.locator('[data-past-versions-open]').click()
  await page.locator('[data-past-way="hand"]').check()
  const hand = page.locator('[data-past-hand]')
  await hand.locator('[data-past-field="version"]').fill('1.0')
  await hand.locator('[data-past-field="datedOn"]').fill('2022-11-02')
  await hand.locator('[data-past-hand-url]').fill('https://wiki.example.test/refunds?version=3')
  const approved = hand.locator('[data-past-field="approvedOn"]')
  await refused(approved, hand.locator('[data-past-hand-add]'))
  await typeDay(page, approved, '02282023')
  await hand.locator('[data-past-hand-add]').click()
  await expect(page.locator('[data-past-versions-said]')).toHaveText('1 entry taken over.')
})

test('a list that is narrowed by a day waits until the day is whole, and shows everything again once the field is emptied', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Shop', key: KEY, visibility: 'organisation' })
  const { page } = team.owner
  const since = page.locator('[data-history-filter="since"]')
  await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/history?since=2026-11-01`, page.locator('[data-filters-open]'))
  await page.locator('[data-filters-open]').click()
  const days = new Set<string | null>()
  page.on('framenavigated', (frame) => days.add(new URL(frame.url()).searchParams.get('since')))
  const at = () => new URL(page.url()).searchParams.get('since')

  // the month alone and the first figure of the day make another whole day; after them comes the 31 February, and then the years 2, 20 and 202
  await typeDay(page, since, '02312027')
  await since.blur()
  await expect(since).toHaveAccessibleDescription(new RegExp(SAYS))
  expect([...days]).toEqual(['2026-02-01', '2026-02-03'])
  await typeDay(page, since, '02282027')
  await expect.poll(at).toBe('2027-02-28')
  expect([...days].filter((day) => day === null || !/^202[67]-/.test(day))).toEqual([])
  await emptyDay(page, since)
  await since.blur()
  await expect.poll(at).toBeNull()
  await expect(page.getByText(SAYS)).toHaveCount(0)
})
