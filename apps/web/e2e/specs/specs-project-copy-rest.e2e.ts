/**
 * #2408: a copy of a project whose server went away in the middle, on the local stack (a fresh organisation per test).
 *
 * A copy is stopped as a killed server leaves it: the parts that are there are really there, and the record says `running` and nothing
 * since. The server's side (killed at each part, two at once, the old project gone) is in `project-copy-rest.integration.ts`.
 *
 * - The home says at which part it stopped, what is missing and what is there. **Copy the rest** by keyboard: everything is there, the
 *   words of the old project as they are now, what was written here stays, and the notice is gone after the next load too.
 * - Somebody else copies: the page follows by itself and leaves the focus where the person writes. Two press at the same moment.
 * - Nobody who may not archive the project hears of it; an Owner who cannot open the old project is told why they cannot copy the rest,
 *   and so is everybody while the old one is archived.
 * - **Keep it as it is** asks first; **Archive project** takes it away. axe in light and dark; 390 and 320 pixels.
 * - The answer to **Copy project** is lost: the dialog finds the new project and opens it. **Divide the project** deletes here only once
 *   everything is there, and learns it by itself.
 */
import type { Page } from '@playwright/test'
import type { ProjectCopyPart, SpecProjectDetail } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { stack } from '../support/stack.ts'
import { holds } from '../support/waits.ts'
import { largeProduct, treeNow } from './support/large-product.ts'
import { pressTool } from './support/own-bar.ts'
import { systemSql } from './support/shared-chats.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'
import { missedByThumb } from './support/thumb.ts'

const ADMIN = 'admin@acme.test'
const EDITOR = 'editor@acme.test'
const WANTED: readonly ProjectCopyPart[] = ['product', 'steering', 'terms', 'labels']

const notice = (page: Page, state = 'failed') => page.locator(`[data-unfinished-copy="${state}"]`)
const ended = (page: Page, kind = 'whole') => page.locator(`[data-copy-ended="${kind}"]`)
const button = (page: Page, name: 'rest' | 'keep' | 'archive') => page.locator(`[data-copy-${name}=""]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const names = (parts: readonly ProjectCopyPart[]) => new Intl.ListFormat('en').format(parts.map((part) => en(`specs.project.copy.parts.${part}`)))

async function aSource(team: SpecsTeam, key: string, visibility: 'private' | 'organisation' = 'organisation'): Promise<SpecProjectDetail> {
  const client = clientOf(team)
  const project = await createProject(team, { name: 'Harbour', key, visibility })
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.projectDocs.create', { params, body: { kind: 'product', name: 'vision', title: 'Vision' } })
  await client.call('specs.projectDocs.create', { params, body: { kind: 'steering', name: 'berths', title: 'Berths' } })
  await client.call('specs.terms.create', { params, body: { term: 'Berth', meaning: 'Where a ship lies.' } })
  return project
}

/** The record of a copy as the server left it that was killed after the parts `done`. */
const stopped = (copy: SpecProjectDetail, done: readonly ProjectCopyPart[], minutesAgo = 10) =>
  systemSql([`update spec_project_copies set status = 'running', failed_part = null, error = null, parts = '{${WANTED.join(',')}}', done = '{${done.join(',')}}', updated_at = now() - interval '${minutesAgo} minutes' where project_id = '${copy.id}'`])

/** A copy that stopped after its product documents. */
async function aStoppedCopy(team: SpecsTeam, source: SpecProjectDetail, key: string): Promise<SpecProjectDetail> {
  const { project } = await clientOf(team).call('specs.projects.copy', { params: { orgId: team.orgId, projectId: source.id }, body: { name: `Harbour ${key}`, key, visibility: source.visibility, parts: ['product'] } })
  await stopped(project, ['product'])
  return project
}
const homeOf = (team: SpecsTeam, key: string) => specsPaths.project(team.orgSlug, key)
const titles = async (team: SpecsTeam, project: SpecProjectDetail, kind: 'product' | 'steering') =>
  (await clientOf(team).call('specs.projectDocs.list', { params: { orgId: team.orgId, projectId: project.id }, query: { kind } })).items.map((d) => d.title).sort()

test('#2408: the home of a copy that stopped says what is missing, and Copy the rest brings it, by keyboard, in light and dark, on a phone too', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const source = await aSource(team, 'HRB')
  const copy = await aStoppedCopy(team, source, 'HRBA')
  const client = clientOf(team)
  await addProjectMember(team, copy.id, EDITOR, 'editor')
  // both projects are worked on after it stopped
  await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: source.id }, body: { kind: 'steering', name: 'tides', title: 'Tides' } })
  await client.call('specs.projectDocs.create', { params: { orgId: team.orgId, projectId: copy.id }, body: { kind: 'steering', name: 'berths', title: 'Our own berths' } })

  await openShown(page, team, homeOf(team, 'HRBA'), notice(page))
  await expect(notice(page).getByRole('heading')).toHaveText(en('specs.project.copy.rest.title'))
  await expect(notice(page).locator('[data-copy-stopped]')).toHaveText(`${en('specs.project.copy.rest.stoppedOf', { name: 'Harbour', part: en('specs.project.copy.parts.steering') })} ${en('specs.project.copy.interrupted')}`)
  await expect(notice(page).locator('[data-copy-left]')).toHaveText(names(['steering', 'terms', 'labels']))
  await expect(notice(page).locator('[data-copy-there]')).toHaveText(names(['product']))
  for (const colorScheme of ['light', 'dark'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page, { include: '[data-unfinished-copy]' })
    for (const width of [1440, 390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await expect(button(page, 'rest')).toBeVisible()
      expect(await sideways(page), `${width} pixels, ${colorScheme}`).toEqual([])
      await page.screenshot({ path: test.info().outputPath(`stopped-${colorScheme}-${width}.png`) })
    }
  }
  // a phone of its own: one that is made narrower in the middle still measures its presses by the mouse
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: browserName === 'chromium' })
  try {
    const small = await phone.newPage()
    await openShown(small, team, homeOf(team, 'HRBA'), notice(small))
    expect(await missedByThumb(small, '[data-unfinished-copy]')).toEqual([])
    await button(small, 'keep').tap()
    await expect(dialog(small, 'keep-copy')).toBeVisible()
    expect(await missedByThumb(small, '[data-settings-dialog="keep-copy"]')).toEqual([])
    await small.screenshot({ path: test.info().outputPath('keep-390.png') })
  } finally {
    await phone.close()
  }
  await page.emulateMedia({ colorScheme: 'light' })
  await page.setViewportSize({ width: 1440, height: 900 })

  // whoever may not archive the project hears nothing of it
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, homeOf(team, 'HRBA'), editor.locator('[data-stages]').first())
  await expect(notice(editor)).toHaveCount(0)

  await button(page, 'rest').focus()
  await page.keyboard.press('Enter')
  await expect(ended(page)).toBeVisible({ timeout: 30_000 })
  await expect(ended(page)).toBeFocused()
  await expect(ended(page)).toContainText(en('specs.project.copy.rest.whole'))
  await expect(ended(page).locator('[data-copy-stayed]')).toHaveText(en('specs.project.copy.stayed_one', { count: 1 }))
  await expect(notice(page)).toHaveCount(0)
  await expectNoSeriousViolations(page, { include: '[data-copy-ended]' })
  await expect(page.locator('[data-activity-verb="specs.project.copied"]').first()).toContainText('copied the rest of another project into this one')
  expect(await titles(team, copy, 'product')).toEqual(['Vision'])
  expect(await titles(team, copy, 'steering')).toEqual(['Our own berths', 'Tides'])
  expect((await client.call('specs.terms.list', { params: { orgId: team.orgId, projectId: copy.id } })).items.map((term) => term.term)).toEqual(['Berth'])

  await reloadShown(page, team, page.locator('[data-stages]').first())
  await expect(notice(page)).toHaveCount(0)
  await expect(ended(page)).toHaveCount(0)
})

test('#2408: somebody else copies the rest, two press at once, and it stops again', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: ADMIN, orgRole: 'admin' }])
  const source = await aSource(team, 'TWO')
  const admin = team.people[ADMIN]!.page
  const followed = await aStoppedCopy(team, source, 'TWOA')

  await test.step('it goes on somewhere else: the page follows, and leaves the focus alone', async () => {
    await stopped(followed, ['product'], 0)
    await openShown(page, team, homeOf(team, 'TWOA'), notice(page, 'running'))
    await expect(notice(page, 'running').getByRole('heading')).toHaveText(en('specs.project.copy.rest.running'))
    await expect(notice(page, 'running').getByRole('status')).toHaveText(en('specs.project.copy.rest.progress_other', { done: 1, all: 4 }))
    await expect(notice(page, 'running').getByRole('button')).toHaveCount(0)
    await expectNoSeriousViolations(page, { include: '[data-unfinished-copy]' })
    await page.screenshot({ path: test.info().outputPath('running.png') })
    const here = page.locator('[data-project-switcher]')
    await here.focus()
    await stopped(followed, ['product', 'steering', 'terms'], 0)
    await expect(notice(page, 'running').locator('[data-copy-progress="3"]')).toBeVisible({ timeout: 15_000 })
    await systemSql([`update spec_project_copies set status = 'done', done = parts where project_id = '${followed.id}'`])
    await expect(ended(page)).toBeVisible({ timeout: 15_000 })
    await expect(here).toBeFocused()
  })

  await test.step('two press at the same moment: both see everything there', async () => {
    const both = await aStoppedCopy(team, source, 'TWOB')
    consoleGuard.allow(/\/copy\/rest$/)
    team.people[ADMIN]!.consoleGuard.allow(/\/copy\/rest$/)
    await openShown(page, team, homeOf(team, 'TWOB'), notice(page))
    await openShown(admin, team, homeOf(team, 'TWOB'), notice(admin))
    await Promise.all([button(page, 'rest').click(), button(admin, 'rest').click()])
    await expect(ended(page)).toBeVisible({ timeout: 30_000 })
    await expect(ended(admin)).toBeVisible({ timeout: 30_000 })
    expect(await titles(team, both, 'steering')).toEqual(['Berths'])
  })

  await test.step('somebody else was faster and is through before the page looks again: it says that everything is there', async () => {
    const faster = await aStoppedCopy(team, source, 'TWOD')
    await openShown(page, team, homeOf(team, 'TWOD'), notice(page))
    await page.route(/\/copy\/rest$/, async (route) => {
      await systemSql([`update spec_project_copies set status = 'done', done = parts, failed_part = null, error = null where project_id = '${faster.id}'`])
      await route.fulfill({ status: 409, json: { error: { code: 'conflict', message: 'This project is still being copied.', details: { reason: 'copy_running' }, requestId: 'r' } } })
    })
    await button(page, 'rest').click()
    await expect(ended(page)).toBeVisible({ timeout: 15_000 })
    await expect(ended(page)).toBeFocused()
    await page.unroute(/\/copy\/rest$/)
  })

  await test.step('it stops again: at which part and why, and it can be tried again', async () => {
    await aStoppedCopy(team, source, 'TWOC')
    const rest = /\/copy\/rest$/
    await openShown(page, team, homeOf(team, 'TWOC'), notice(page))
    await page.route(rest, (route) => route.fulfill({ status: 402, json: { error: { code: 'quota_exceeded', message: 'No room.' } } }))
    await button(page, 'rest').click()
    await expect(notice(page).locator('[data-specs-problem]')).toContainText(en('specs.project.copy.noRoom'))
    await expectNoSeriousViolations(page, { include: '[data-unfinished-copy]' })
    await page.unroute(rest)
    // the server goes away while it copies the rest: the page says what the record says
    await page.route(rest, (route) => route.abort('connectionreset'))
    consoleGuard.allow(/ERR_CONNECTION_RESET|net::ERR_FAILED/)
    await button(page, 'rest').click()
    // what passes by itself is said in the corner
    await expect(page.locator('.web-request-error')).toContainText(en('specs.project.errors.offline'), { timeout: 30_000 })
    await expect(notice(page)).toBeVisible()
    await page.unroute(rest)
    await button(page, 'rest').click()
    await expect(ended(page)).toBeVisible({ timeout: 30_000 })
  })
})

test('#2408: Keep it as it is, Archive project, an old project that is archived or closed to the person', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const client = clientOf(team)
  const source = await aSource(team, 'KPT', 'private')
  const kept = await aStoppedCopy(team, source, 'KPTA')
  await aStoppedCopy(team, source, 'KPTB')

  await test.step('the old project is archived: why the rest cannot be copied; restored, it can', async () => {
    await client.call('specs.projects.delete', { params: { orgId: team.orgId, projectId: source.id } })
    await openShown(page, team, homeOf(team, 'KPTA'), notice(page))
    await expect(notice(page).locator('[data-copy-rest-note="noSource"]')).toHaveText(en('specs.project.copy.rest.noSource'))
    await expect(notice(page).locator('[data-copy-stopped]')).toContainText(en('specs.project.copy.rest.stopped', { part: en('specs.project.copy.parts.steering') }))
    await expect(button(page, 'rest')).toHaveCount(0)
    await page.screenshot({ path: test.info().outputPath('no-source.png') })
    await client.call('specs.projects.restore', { params: { orgId: team.orgId, projectId: source.id } })
    await reloadShown(page, team, button(page, 'rest'))
  })

  await test.step('an Owner of the new project who cannot open the old one: no name of it, and no Copy the rest', async () => {
    const editor = team.people[EDITOR]!.page
    await addProjectMember(team, kept.id, EDITOR, 'owner')
    await openShown(editor, team, homeOf(team, 'KPTA'), notice(editor))
    await expect(notice(editor).locator('[data-copy-rest-note="noSource"]')).toBeVisible()
    await expect(notice(editor).locator('[data-copy-stopped]')).toContainText(en('specs.project.copy.rest.stopped', { part: en('specs.project.copy.parts.steering') }))
    await expect(button(editor, 'rest')).toHaveCount(0)
    await expect(button(editor, 'keep')).toBeVisible()
  })

  await test.step('Keep it as it is: Escape changes nothing; then nothing more is said, and the skills are there', async () => {
    await button(page, 'keep').click()
    await expect(dialog(page, 'keep-copy')).toContainText(en('specs.project.copy.rest.keepText'))
    await expectNoSeriousViolations(page, { include: '[data-settings-dialog="keep-copy"]' })
    await page.keyboard.press('Escape')
    await expect(dialog(page, 'keep-copy')).toHaveCount(0)
    await expect(button(page, 'keep')).toBeFocused()
    await button(page, 'keep').click()
    await dialog(page, 'keep-copy').getByRole('button', { name: en('specs.project.copy.rest.keep') }).click()
    await expect(ended(page, 'kept')).toHaveText(en('specs.project.copy.rest.kept'))
    await expect(ended(page, 'kept')).toBeFocused()
    await expect(page.locator('[data-activity-verb="specs.project.copied"]').first()).toContainText('kept the project as it is, without the rest of the copy')
    expect(await titles(team, kept, 'steering')).toEqual([])
    await reloadShown(page, team, page.locator('[data-stages]').first())
    await expect(notice(page)).toHaveCount(0)
  })

  await test.step('Archive project: with the words of the settings, and it is gone from the list', async () => {
    await openShown(page, team, homeOf(team, 'KPTB'), notice(page))
    await button(page, 'archive').click()
    await expect(dialog(page, 'archive-project')).toContainText(en('specs.project.archive.confirmTitle', { name: 'Harbour KPTB' }))
    await dialog(page, 'archive-project').getByRole('button', { name: en('specs.project.archive.button') }).click()
    await expect(page).toHaveURL(`${stack.web}${specsPaths.home(team.orgSlug)}`)
    await expect(page.locator('[data-project-row="KPTA"]')).toBeVisible()
    await expect(page.locator('[data-project-row="KPTB"]')).toHaveCount(0)
  })
})

test('#2408: the answer to Copy project is lost: the dialog finds the project and opens it, and its home goes on', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await aSource(team, 'LST')
  consoleGuard.allow(/\/copy$/)
  consoleGuard.allow(/\/spec-projects\/by-key\/[A-Z0-9]+$/)
  // the server made the project and died: what is said of it is what its record says
  await page.route(/\/copy$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const { project } = (await (await route.fetch()).json()) as { project: SpecProjectDetail }
    await stopped(project, ['product'], 0)
    await route.fulfill({ status: 502, contentType: 'text/html', body: '<h1>Bad gateway</h1>' })
  })
  await page.goto(`${homeOf(team, 'LST')}/requirements`)
  await pressTool(page, '[data-copy-project-open]')
  const form = dialog(page, 'copy-project')
  await form.getByLabel(en('specs.project.form.key'), { exact: true }).fill('LSTA')
  await form.locator('[data-copy-submit]').click()
  await expect(form.locator('[data-copy-result="running"]')).toContainText(en('specs.project.copy.cutOff', { key: 'LSTA' }), { timeout: 30_000 })
  await expect(form.locator('[data-copy-open-new]')).toBeFocused()
  await expectNoSeriousViolations(page, { include: '[data-settings-dialog="copy-project"]' })
  await page.unroute(/\/copy$/)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${stack.web}${homeOf(team, 'LSTA')}`)
  await expect(notice(page, 'running')).toBeVisible()
  const made = await clientOf(team).call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'LSTA' } })
  await stopped(made, ['product'])
  await expect(notice(page)).toBeVisible({ timeout: 15_000 })
  await button(page, 'rest').click()
  await expect(ended(page)).toBeVisible({ timeout: 30_000 })
})

test('#2408: Divide the project deletes nothing here while the new project is not whole, and offers it once it is', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const large = await largeProduct(team, 'BIGD', 900, { designs: 0, specs: 0 })
  const before = await treeNow(team, large)
  const part = before.find((feature) => feature.parentId === null)!
  await openShown(page, team, `${large.home}/features`, page.locator('[data-room-divide]'))
  await page.locator('[data-room-divide]').click()
  const divide = dialog(page, 'divide-project')
  await divide.locator(`[data-divide-part="${part.id}"]`).check()
  consoleGuard.allow(/\/spec-projects\/by-key\/[A-Z0-9]+$/)
  let made: SpecProjectDetail | null = null
  await page.route(/\/copy$/, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    const response = await route.fetch()
    const body = (await response.json()) as { project: SpecProjectDetail; copy: Record<string, unknown> }
    made = body.project
    await systemSql([`update spec_project_copies set status = 'failed', failed_part = 'features', error = 'interrupted', done = '{product}' where project_id = '${made.id}'`])
    await route.fulfill({ response, json: { ...body, copy: { ...body.copy, status: 'failed', failedPart: 'features', error: 'interrupted', done: ['product'] } } })
  })
  await divide.locator('[data-divide-submit]').click()
  const divided = dialog(page, 'divided-project')
  await expect(divided.locator('[data-copy-result="failed"]')).toBeVisible({ timeout: 60_000 })
  await holds(() => divided.locator('[data-divided-delete]').count(), 0, 1_500, 'nothing to delete here')
  // somebody copies the rest over there
  await systemSql([`update spec_project_copies set status = 'done', failed_part = null, error = null, done = parts, updated_at = now() where project_id = '${made!.id}'`])
  await expect(divided.locator('[data-divided="ready"]')).toBeVisible({ timeout: 15_000 })
  await expect(divided.locator('[data-copy-result]')).toHaveCount(0)
  await divided.locator('[data-divided-delete]').click()
  await expect(divided.locator('[data-divided="gone"]')).toBeVisible({ timeout: 60_000 })
  expect((await treeNow(team, large)).some((feature) => feature.id === part.id)).toBe(false)
})
