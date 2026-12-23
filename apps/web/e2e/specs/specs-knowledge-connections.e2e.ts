/**
 * SRC-3 (#897, #899): from a connected SharePoint to a searchable file, on the local stack with its made-up Microsoft
 * (`infra/dev/fake-documents.ts`) and the stack's own jobs:
 *
 * - By keyboard alone, an Owner finds a site that the app may not read, reads which role is missing, checks again once it
 *   is there, chooses a library, leaves out pictures and a folder, and reads the numbers with every reason. Nothing is
 *   copied before Start copying; then the files are in their folders, are found by search and lead to their originals. A
 *   draft that was never published is not there.
 * - What is copied is changed: the new numbers come first and say what is gone, "Leave it as it is" changes nothing, and
 *   the confirmed change does. Stop copying asks about the copies and picks nothing.
 * - A place over the limit cannot be started and says what to do; a count that failed, one that somebody else answered and
 *   a name that is taken are told in words.
 * - Editors and Viewers see that numbers wait and no button; another place's page says nothing; with the switch off the
 *   button is gone, and what is copied goes on.
 * axe on each step, and nothing scrolls sideways at 320 px.
 *
 * Each test makes its own app and sites on the shared fake, so tests can run beside each other.
 */
import { randomUUID } from 'node:crypto'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const p = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.places.${key}`, values)
const s = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.sources.${key}`, values)
/** A count and a copy run in the stack's jobs; the page reads them every few seconds. */
const JOBS_MS = 60_000

async function order(command: 'app' | 'site' | 'library' | 'file' | 'fail', body: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
}

/** An app of this test alone with a site it may read and one it may not, and the connection made with it. */
async function connected(team: SpecsTeam) {
  const tag = randomUUID().slice(0, 8)
  const app = { clientId: randomUUID(), secret: `made-up-${randomUUID()}` }
  await order('app', { ...app, permissions: ['Sites.Selected'] })
  const open = { path: `/sites/hand-${tag}`, name: `Handbook ${tag}` }
  const closed = { path: `/sites/fin-${tag}`, name: `Finance ${tag}` }
  await order('site', { site: open.path, name: open.name, app: app.clientId, role: 'read' })
  await order('site', { site: closed.path, name: closed.name })
  await order('library', { site: open.path, library: 'Documents', drafts: true })
  const address = (path: string) => `https://fabrikam.sharepoint.com${path}`
  const file = (path: string, content: string, more: Record<string, unknown> = { publish: true }) => order('file', { site: open.path, library: 'Documents', path, content, ...more })
  await setFlag('specs.knowledge_places', '--allow-org', team.orgSlug)
  const { connection } = await clientOf(team).call(
    'specs.knowledgeConnections.create',
    { params: { orgId: team.orgId }, body: { kind: 'sharepoint', name: 'Contoso', tenant: 'fabrikam.onmicrosoft.test', clientId: app.clientId, credential: { secret: app.secret }, places: [address(open.path), address(closed.path)] } },
    { idempotencyKey: randomUUID() },
  )
  return { app, open, closed, tag, connectionId: connection.id, file, openClosed: () => order('site', { site: closed.path, app: app.clientId, role: 'read' }), address }
}

const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const add = (page: Page) => page.locator('[data-knowledge-connect-place]')
const dialog = (page: Page, name: 'knowledge-choice' | 'knowledge-leave' = 'knowledge-choice') => page.locator(`dialog[data-settings-dialog="${name}"]`)
const row = (page: Page, name: string) => page.locator('[data-knowledge-connected]').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) })
const step = (page: Page, at: 'place' | 'filters' | 'count') => dialog(page).locator(`[data-choice-step="${at}"]`)
const filesOf = async (team: SpecsTeam, projectId: string) => (await clientOf(team).call('specs.knowledge.list', { params: { orgId: team.orgId, projectId } })).files

async function fits320(page: Page) {
  const before = page.viewportSize()!
  await page.setViewportSize({ width: 320, height: 720 })
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(320)
  for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize(before)
}

/** Presses Tab until `selector` has the focus: it can be reached by keyboard. */
async function tabTo(page: Page, selector: string, max = 60) {
  for (let i = 0; i < max; i += 1) {
    if (await page.evaluate((sel) => document.activeElement?.matches(sel) ?? false, selector)) return
    await page.keyboard.press('Tab')
  }
  throw new Error(`Tab did not reach ${selector}`)
}
const enter = async (page: Page, selector: string) => {
  await tabTo(page, selector)
  await page.keyboard.press('Enter')
}

/** Chooses the library of the open site and leaves the filters as they are, with the mouse. */
async function countLibrary(page: Page, site: string, name: string) {
  await add(page).click()
  await dialog(page).getByRole('button', { name: site, exact: true }).click()
  await dialog(page).getByRole('button', { name: p('chooseOf', { name: 'Documents' }) }).click()
  await dialog(page).locator('[data-choice-name]').fill(name)
  await dialog(page).locator('[data-choice-count]').click()
}

test('an Owner chooses a library by keyboard, reads the numbers before anything is copied, starts it, and finds a file by search', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Shop', key: 'SHP' })
  const sp = await connected(team)
  const word = `zebra${sp.tag}`
  await sp.file('Rules/Refunds.md', `# Refunds\n\nThe ${word} rule: money is returned within 5 days.\n`)
  await sp.file('Rules/Shipping.md', '# Shipping\n\nFree from 50 euros.\n')
  await sp.file('Rules/Not yet.md', '# A draft nobody published\n', { publish: false })
  await sp.file('Archive/Old.md', '# Old\n\nNot true any more.\n')
  await sp.file('Archive/Older/Older.md', '# Older\n\nNot true any more.\n')
  await sp.file('Pictures/Whiteboard.png', 'not really a picture')
  await sp.file('Pictures/Phone.heic', 'a picture of an unknown type')
  await sp.file('Empty.md', '')

  await test.step('the list of sites: one is closed, says which role is missing, and is open once it was given', async () => {
    await openShown(page, team, knowledge(team, project.key), add(page))
    await expect(page.locator('[data-knowledge-sources-none]')).toHaveText(s('none'))
    await expectNoSeriousViolations(page)
    await enter(page, '[data-knowledge-connect-place]')
    await expect(step(page, 'place')).toBeVisible()
    const closed = dialog(page).locator('[data-place-closed]')
    await expect(closed).toContainText('No access to site')
    await expect(closed.locator('[data-place-help="role"]')).toContainText('the role “read” on this site')
    await expect(closed.locator('[data-place-guide]')).toHaveAttribute('href', '/guides/connect-sharepoint')
    await expect(closed.locator('[data-place-open], [data-place-choose]')).toHaveCount(0)
    await fits320(page)
    await enter(page, '[data-place-check]')
    await expect(closed.getByRole('status')).toContainText('still cannot be read')
    await sp.openClosed()
    await page.keyboard.press('Enter')
    await expect(closed).toHaveCount(0)
    await expect(dialog(page).getByRole('button', { name: sp.closed.name, exact: true })).toBeFocused()
  })

  await test.step('a site that is not in the list, by its address', async () => {
    await tabTo(page, '[data-place-address]')
    await page.keyboard.press('Enter')
    await expect(dialog(page).getByText(p('form.addressMissing'))).toBeVisible()
    await page.keyboard.type(sp.address(`/sites/nowhere-${sp.tag}`))
    await page.keyboard.press('Enter')
    await expect(dialog(page).locator('[data-place-address-closed]')).toContainText('the role “read” on this site')
    await expect(step(page, 'place')).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  await test.step('into the site and back, then its library', async () => {
    const site = dialog(page).getByRole('button', { name: sp.open.name, exact: true })
    await site.focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page).locator('[data-place-here]')).toHaveText(sp.open.name)
    await expect(dialog(page).locator('[data-place-here]')).toBeFocused()
    await expect(dialog(page).locator('[data-place="library"]')).toHaveCount(1)
    await expectNoSeriousViolations(page)
    await dialog(page).locator('[data-place-up="0"]').focus()
    await page.keyboard.press('Enter')
    await expect(site).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog(page).locator('[data-place="library"]')).toHaveCount(1)
    await enter(page, '[data-place-choose]')
    await expect(step(page, 'filters')).toBeFocused()
    await expect(dialog(page).locator('[data-choice-path]')).toHaveText(`${sp.open.name} / Documents`)
    await expect(dialog(page).locator('[data-choice-name]')).toHaveValue(`${sp.open.name} – Documents`)
    await fits320(page)
  })

  await test.step('what is left out: pictures, and a folder that is found in the list', async () => {
    await tabTo(page, '[data-place-type="pictures"]')
    await page.keyboard.press('Space')
    await enter(page, '[data-place-folders-toggle]')
    await expect(dialog(page).locator('[data-place-folder]')).toHaveCount(3)
    await dialog(page).getByRole('button', { name: p('form.openFolder', { name: 'Archive' }) }).focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page).getByRole('checkbox', { name: 'Older' })).toBeVisible()
    await dialog(page).getByRole('checkbox', { name: 'Archive' }).focus()
    await page.keyboard.press('Space')
    await expect(dialog(page).getByRole('checkbox', { name: 'Older' })).toHaveCount(0)
    await expect(dialog(page).locator('[data-place-left-out]')).toContainText('Archive')
    await fits320(page)
    await enter(page, '[data-choice-count]')
  })

  await test.step('the numbers, with every reason; nothing is copied yet', async () => {
    await expect(step(page, 'count')).toBeVisible()
    await expect(dialog(page).locator('[data-place-total]')).toContainText('7 files', { timeout: JOBS_MS })
    await expect(dialog(page).locator('[data-place-total]')).toContainText('5 left out')
    await expect(dialog(page).locator('[data-place-copied]')).toContainText('2 files are copied')
    const left = async () => Object.fromEntries(await dialog(page).locator('[data-place-left-reason]').evaluateAll((all) => all.map((el) => [el.getAttribute('data-place-left-reason'), Number(el.getAttribute('data-place-left-files'))])))
    // Archive with the folder in it, the PNG, the HEIC and the empty file; the draft is not even counted
    expect(await left()).toEqual({ filter_folder: 2, filter_type: 1, unsupported_type: 1, empty_file: 1 })
    await expect(dialog(page).locator('[data-choice-said]')).toContainText('7 files')
    expect(await filesOf(team, project.id)).toEqual([])
    await fits320(page)
  })

  await test.step('closed and opened again, the numbers still wait; then it starts', async () => {
    await page.keyboard.press('Escape')
    const mine = row(page, `${sp.open.name} – Documents`)
    await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'counted')
    await expect(mine).toContainText('Nothing is copied until you look at the numbers')
    await reloadShown(page, team, mine)
    await fits320(page)
    await enter(page, '[data-knowledge-numbers]')
    await expect(dialog(page).locator('[data-place-total]')).toContainText('5 left out')
    await enter(page, '[data-choice-start]')
    await expect(dialog(page)).toHaveCount(0)
    await expect(mine.locator('[data-knowledge-connected-name]')).toBeFocused()
    await expect(page.locator('[data-knowledge-sources-announcement]')).toContainText('copying started')
    await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
    await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('2 files')
  })

  await test.step('the files are in their folders, are found, and lead to their originals', async () => {
    await expect(async () => {
      const files = await filesOf(team, project.id)
      expect(files.map((f) => `${f.name} ${f.status}`).sort()).toEqual(['Refunds.md ready', 'Shipping.md ready'])
    }).toPass({ timeout: JOBS_MS })
    await reloadShown(page, team, page.locator('[data-knowledge-search]'))
    await page.locator('[data-knowledge-search] input[type="search"]').fill(word)
    await page.keyboard.press('Enter')
    const hits = page.locator('[data-knowledge-hits]')
    await expect(hits).toContainText('Refunds.md')
    await expect(hits.getByRole('link', { name: /original of Refunds\.md/ })).toHaveAttribute('href', new RegExp(`^https://fabrikam\\.sharepoint\\.com${sp.open.path}/`))
    await expectNoSeriousViolations(page)
  })
})

test('what is copied is changed only after its numbers were confirmed, and stopping asks about the copies', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Change', key: 'CHG' })
  const sp = await connected(team)
  for (const name of ['A.md', 'B.md', 'Old/C.md']) await sp.file(name, `# ${name}\n\nMade up.\n`)
  await openShown(page, team, knowledge(team, project.key), add(page))
  await countLibrary(page, sp.open.name, 'Handbook')
  await expect(dialog(page).locator('[data-place-total]')).toHaveText(/^3 files, /, { timeout: JOBS_MS })
  await dialog(page).locator('[data-choice-start]').click()
  const mine = row(page, 'Handbook')
  await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })

  const leaveOutOld = async () => {
    await mine.locator('[data-knowledge-choose]').click()
    await expect(step(page, 'filters')).toBeVisible()
    await expect(dialog(page).locator('[data-choice-name]')).toHaveCount(0)
    await dialog(page).locator('[data-place-folders-toggle]').click()
    await dialog(page).getByRole('checkbox', { name: 'Old' }).check()
    await dialog(page).locator('[data-choice-count]').click()
    await expect(dialog(page).locator('[data-place-gone="1"]')).toBeVisible({ timeout: JOBS_MS })
  }
  await leaveOutOld()
  await expectNoSeriousViolations(page)
  await dialog(page).locator('[data-choice-discard]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced')
  await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('3 files')
  await expect(mine.locator('[data-knowledge-connected-times]')).not.toContainText('no longer')
  await expect(page.locator('[data-knowledge-sources-announcement]')).toContainText('stays as it was')

  await leaveOutOld()
  await dialog(page).locator('[data-choice-start]').click()
  await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('1 no longer at the source', { timeout: JOBS_MS })
  // what is in force is what the form shows the next time
  await mine.locator('[data-knowledge-choose]').click()
  await expect(dialog(page).locator('[data-place-left-out]')).toContainText('Old')
  await page.keyboard.press('Escape')

  await mine.locator('[data-knowledge-leave]').click()
  const leave = dialog(page, 'knowledge-leave')
  await expect(leave.locator('[data-place-leave]')).toBeDisabled()
  await fits320(page)
  await leave.locator('[data-choice="copies:keep"]').check()
  await leave.locator('[data-place-leave]').click()
  await expect(leave).toHaveCount(0)
  await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'disconnected')
  await expect(mine.locator('button')).toHaveCount(0)
  expect(await filesOf(team, project.id)).toHaveLength(3)
})

test('a place that is too large, a count that failed, a name that is taken and an answer of somebody else are told in words', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Words', key: 'WRD' })
  const sp = await connected(team)
  await sp.file('A.md', '# A\n\nMade up.\n')
  await openShown(page, team, knowledge(team, project.key), add(page))

  // the stack's limit is 50,000 files: the answer of the count is given more
  const tooMany = async (route: import('@playwright/test').Route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const answer = await route.fetch()
    const body = (await answer.json()) as { choice?: { count?: { state: string; over: unknown[]; numbers: { files: number; copy: { files: number } } } } }
    if (body.choice?.count?.state === 'counted') {
      body.choice.count.over = [{ limit: 'files', max: 50_000, found: 60_000 }]
      body.choice.count.numbers.files = body.choice.count.numbers.copy.files = 60_000
    }
    await route.fulfill({ response: answer, json: body })
  }
  await page.route(/\/knowledge-sources\/[^/]+\/choice$/, tooMany)
  await countLibrary(page, sp.open.name, 'Large')
  await expect(dialog(page).locator('[data-place-over]')).toContainText('One source can have 50,000 files here, and this has 60,000.', { timeout: JOBS_MS })
  await expect(dialog(page).locator('[data-place-over]')).toContainText('Choose a smaller folder, or leave more out.')
  await expect(dialog(page).locator('[data-choice-start]')).toHaveCount(0)
  await fits320(page)
  await page.unroute(/\/knowledge-sources\/[^/]+\/choice$/, tooMany)

  // another place instead: the source is gone, and its name is free again
  await dialog(page).locator('[data-choice-other]').click()
  await expect(step(page, 'place')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-knowledge-connected]')).toHaveCount(0)
  await expect(add(page)).toBeFocused()

  await countLibrary(page, sp.open.name, 'Handbook')
  await expect(dialog(page).locator('[data-place-total]')).toHaveText(/^1 file, /, { timeout: JOBS_MS })
  // somebody else starts it while the numbers are read here
  const client = clientOf(team)
  const [source] = (await client.call('specs.knowledge.project.sources.list', { params: { orgId: team.orgId, projectId: project.id } })).sources
  const { choice } = await client.call('specs.knowledgePlaces.get', { params: { orgId: team.orgId, sourceId: source!.id } })
  await client.call('specs.knowledgePlaces.confirm', { params: { orgId: team.orgId, sourceId: source!.id }, body: { countId: choice.count!.id } })
  consoleGuard.allow(/status of 409/)
  await dialog(page).locator('[data-choice-start]').click()
  await expect(dialog(page).locator('[data-specs-problem], [data-place-count="answered"]').first()).toBeVisible()
  await expectNoSeriousViolations(page)
  await page.keyboard.press('Escape')
  await expect(row(page, 'Handbook')).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })

  // the same name, then the same place, once more
  await countLibrary(page, sp.open.name, 'handbook')
  await expect(dialog(page).locator('[data-specs-problem], [data-choice-name][aria-invalid="true"]').first()).toBeVisible()
  await page.keyboard.press('Escape')
})

test('Editors and Viewers see that numbers wait and no button; without the switch nothing can be added and what is copied goes on', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Roles', key: 'ROL' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const other = await createProject(team, { name: 'Other', key: 'OTH' })
  await addProjectMember(team, other.id, EDITOR, 'editor')
  const sp = await connected(team)
  await sp.file('A.md', '# A\n\nMade up.\n')
  await openShown(page, team, knowledge(team, project.key), add(page))
  await countLibrary(page, sp.open.name, 'Handbook')
  await expect(dialog(page).locator('[data-place-total]')).toHaveText(/^1 file, /, { timeout: JOBS_MS })

  for (const email of [EDITOR, VIEWER]) {
    const theirs = team.people[email]!.page
    await openShown(theirs, team, knowledge(team, project.key), row(theirs, 'Handbook'))
    await expect(row(theirs, 'Handbook')).toContainText('until an Owner or Admin of the organisation starts it')
    await expect(row(theirs, 'Handbook').locator('button, select')).toHaveCount(0)
    await expect(add(theirs)).toHaveCount(0)
    await expectNoSeriousViolations(theirs)
  }
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, knowledge(team, other.key), editor.locator('[data-knowledge-search]'))
  await expect(editor.locator('[data-knowledge-sources]')).toHaveCount(0)

  await dialog(page).locator('[data-choice-start]').click()
  await expect(row(page, 'Handbook')).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
  await setFlag('specs.knowledge_places', '--deny-org', team.orgSlug)
  await expect(async () => {
    await reloadShown(page, team, row(page, 'Handbook'))
    await expect(add(page)).toHaveCount(0, { timeout: 1000 })
  }).toPass({ timeout: 60_000 })
  await expect(row(page, 'Handbook').locator('[data-knowledge-choose]')).toHaveCount(0)
  await expect(row(page, 'Handbook').locator('[data-knowledge-sync-now]')).toBeVisible()
  await expect(row(page, 'Handbook').locator('[data-knowledge-leave]')).toBeVisible()
})

test("without a connection the dialog leads to the connections, and a connection's card leads back", async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await setFlag('specs.knowledge_places', '--allow-org', team.orgSlug)
  await openShown(page, team, `/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge`, add(page))
  await add(page).click()
  await expect(dialog(page)).toContainText(p('noConnection'))
  await expectNoSeriousViolations(page)
  await dialog(page).locator('[data-place-connect]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.connections.title') })).toBeVisible()

  const sp = await connected(team)
  await page.reload()
  await expect(page.locator(`[data-connection="${sp.connectionId}"]`)).toBeVisible()
  await page.locator('[data-connection-choose]').click()
  await expect(page.getByRole('heading', { name: s('title') })).toBeFocused()
  await add(page).click()
  await expect(dialog(page).getByRole('button', { name: sp.open.name, exact: true })).toBeVisible()
})
