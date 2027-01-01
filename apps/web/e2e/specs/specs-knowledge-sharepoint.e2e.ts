/**
 * SRC-3.2 (#899): **Connect a place** for a connected SharePoint, from the choice to a searchable file, on the local stack
 * with its made-up Microsoft (`infra/dev/fake-documents.ts`) and the real worker:
 *
 * - By keyboard alone, an Owner finds a site that the app may not read, reads which role is missing, checks again once it
 *   is there, chooses a library, leaves out pictures and a folder, and reads the numbers with every reason. Nothing is
 *   copied before Start copying; then the files are found by search and lead to their originals. A draft that was never
 *   published is not there.
 * - What is copied is changed: the new numbers come first and say what is gone, "Leave it as it is" changes nothing, and
 *   the confirmed change does.
 * - A place over the limit cannot be started and says what to do; the same place again, and an answer of somebody else,
 *   are told in words.
 * - SRC-14 (#917): a list and the pages of a site stand beside its libraries with their numbers. They are chosen as a whole; a
 *   row of the list is found with its values, changed rows are one new version, a draft and a list that is too long are left
 *   out with their reasons, and a page names the picture it does not have.
 * - Editors and Viewers see that other numbers wait and no button; with the feature off the buttons are gone, and what is
 *   copied goes on.
 * axe on each step, and nothing scrolls sideways at 320 px. What it shares with Confluence is tested by
 * specs-knowledge-connections.e2e.ts. Each test makes its own app and sites on the shared fake, so tests can run beside
 * each other.
 */
import { randomUUID } from 'node:crypto'
import type { Page, Route } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { connectPath, openSource, panel, searchFor } from './support/knowledge-page.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const c = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.choose.${key}`, values)
const p = (key: string, values?: Record<string, string | number>) => en(`specs.knowledge.places.${key}`, values)
/** A count and a copy run in the stack's jobs; the page reads them every few seconds. Beside a test that uploads 300 files they come after those: 62 s were seen. */
const JOBS_MS = 120_000

async function order(command: 'app' | 'site' | 'library' | 'file' | 'list' | 'sitepage' | 'fail', body: Record<string, unknown>): Promise<void> {
  const answer = await fetch(`${stack.fakeDocuments}/_dev/${command}`, { method: 'POST', body: JSON.stringify(body) })
  if (!answer.ok) throw new Error(`the fake refused ${command}: ${answer.status} ${await answer.text()}`)
}

/** The feature is behind a rollout flag; the service reads it again every 10 seconds. */
async function switchOn(team: SpecsTeam): Promise<void> {
  await setFlag('specs.knowledge_connected_sources', '--allow-org', team.orgSlug)
  await expect.poll(async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.knowledge_connected_sources'], { timeout: 30_000 }).toBe(true)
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
  await switchOn(team)
  const { connection } = await clientOf(team).call(
    'specs.knowledgeConnections.create',
    { params: { orgId: team.orgId }, body: { kind: 'sharepoint', name: 'Contoso', tenant: 'fabrikam.onmicrosoft.test', clientId: app.clientId, credential: { secret: app.secret }, places: [address(open.path), address(closed.path)] } },
    { idempotencyKey: randomUUID() },
  )
  return { app, open, closed, tag, connectionId: connection.id, file, openClosed: () => order('site', { site: closed.path, app: app.clientId, role: 'read' }), address }
}

const knowledge = (team: SpecsTeam, key: string) => `${specsPaths.project(team.orgSlug, key)}/knowledge`
const add = (page: Page) => page.locator('[data-knowledge-connect]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="choose-place"]')
const row = (page: Page, name: string) => page.locator('[data-knowledge-connected]').filter({ has: page.getByRole('heading', { level: 3, name, exact: true }) })
const total = (page: Page) => dialog(page).locator('[data-counted-total]')
const nameOf = (site: string) => `${site} - Documents`
const filesOf = async (team: SpecsTeam, projectId: string) => (await clientOf(team).call('specs.knowledge.project.list', { params: { orgId: team.orgId, projectId } })).items

/** SRC-6: everyone in the project reads the copies. The rules of the people at the source are in specs-knowledge-readers.e2e.ts. */
async function forEveryone(page: Page) {
  await dialog(page).locator('[data-choice="readers:everyone"]').check()
  await dialog(page).locator('[data-readers-sure]').check()
}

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

/** Chooses the library of the open site with everything in it, with the mouse. */
async function countLibrary(page: Page, site: string) {
  await add(page).click()
  await dialog(page).getByRole('button', { name: site, exact: true }).click()
  await dialog(page).getByRole('button', { name: p('chooseOf', { name: 'Documents' }) }).click()
  await dialog(page).locator('[data-choose-count]').click()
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
  // While the dialog waits for the connections it does not know of which kind the chosen one is, and must not ask a SharePoint
  // for the spaces of Confluence: the console guard sees the 400 that answers it
  await page.route((url) => url.pathname === `/api/v1/orgs/${team.orgId}/knowledge-connections`, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 400))
    await route.continue()
  })

  await test.step('the list of sites: one is closed, says which role is missing, and is open once it was given', async () => {
    await openShown(page, team, connectPath(knowledge(team, project.key)), add(page))
    await enter(page, '[data-knowledge-connect]')
    await expect(page.locator('[data-choose-connection]')).toBeFocused()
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
    await expect(dialog(page).getByText(p('form.addressMissing')).first()).toBeVisible()
    await page.keyboard.type(sp.address(`/sites/nowhere-${sp.tag}`))
    await page.keyboard.press('Enter')
    await expect(dialog(page).locator('[data-place-address-closed]')).toContainText('the role “read” on this site')
    await expectNoSeriousViolations(page)
  })

  await test.step('counting without a library says so and leads there', async () => {
    await enter(page, '[data-choose-count]')
    await expect(dialog(page).locator('[data-error-summary]')).toContainText(c('place.required'))
    await expect(dialog(page).locator('[data-place-here]')).toBeFocused()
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
    await expect(dialog(page).locator('[data-place-chosen]')).toHaveText(`${sp.open.name} / Documents`)
    await expect(dialog(page).locator('[data-place-chosen]')).toBeFocused()
    // another place: the browser is where the person was
    await enter(page, '[data-place-another]')
    await expect(dialog(page).locator('[data-place-here]')).toHaveText(sp.open.name)
    await expect(dialog(page).locator('[data-place-here]')).toBeFocused()
    // Tab before the list has come goes to the buttons behind it; in Firefox it then leaves the page and does not come round
    await expect(dialog(page).locator('[data-place="library"]')).toHaveCount(1)
    await enter(page, '[data-place-choose]')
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
    await enter(page, '[data-choose-count]')
  })

  await test.step('the numbers, with every reason; nothing is copied yet', async () => {
    await expect(total(page)).toContainText('8 files', { timeout: JOBS_MS })
    await expect(total(page)).toContainText('6 left out')
    await expect(dialog(page).locator('[data-counted-files="2"]')).toContainText('2 files will be copied')
    const left = async () => Object.fromEntries(await dialog(page).locator('[data-left-out]').evaluateAll((all) => all.map((el) => [el.getAttribute('data-left-out'), Number(el.getAttribute('data-left-out-files'))])))
    // Archive with the folder in it, the PNG, the HEIC, the empty file, and the draft
    expect(await left()).toEqual({ filter_folder: 2, filter_type: 1, unsupported_type: 1, empty_file: 1, not_published: 1 })
    await expect(dialog(page).locator('[data-choose-status]')).toContainText('8 files')
    await expect(dialog(page).locator('[data-choice="readers:source"]')).toBeChecked()
    await expect(dialog(page)).toContainText('SharePoint')
    expect(await filesOf(team, project.id)).toEqual([])
    await fits320(page)
  })

  await test.step('other files left out before it starts: the choice is as it was, and is counted again', async () => {
    await enter(page, '[data-choose-filters]')
    await expect(dialog(page).locator('[data-place-chosen]')).toHaveText(`${sp.open.name} / Documents`)
    await expect(dialog(page).locator('[data-place-left-out]')).toContainText('Archive')
    await expect(dialog(page).locator('[data-place-type="pictures"]')).not.toBeChecked()
    await dialog(page).getByRole('button', { name: p('form.putBack', { name: 'Archive' }) }).focus()
    await page.keyboard.press('Enter')
    await enter(page, '[data-choose-count]')
    await expect(total(page)).toContainText('4 left out', { timeout: JOBS_MS })
    await expect(page.locator('[data-knowledge-connected]')).toHaveCount(1)
  })

  const mine = row(page, 'Rules of the shop')
  await test.step('closed and opened again, the numbers still wait; then it starts under a name of its own', async () => {
    await page.keyboard.press('Escape')
    const waiting = row(page, nameOf(sp.open.name))
    await expect(waiting).toHaveAttribute('data-knowledge-connected-phase', 'counted')
    await openSource(page, team, knowledge(team, project.key), nameOf(sp.open.name))
    await fits320(page)
    await enter(page, '[data-knowledge-review]')
    await expect(total(page)).toContainText('4 left out')
    await dialog(page).locator('[data-choose-name]').fill('Rules of the shop')
    await forEveryone(page)
    await enter(page, '[data-choose-start]')
    await expect(dialog(page)).toHaveCount(0)
    await expect(mine.locator('[data-knowledge-connected-name]')).toBeFocused()
    await expect(page.locator('[data-knowledge-sources-announcement]')).toHaveText(c('started', { source: 'Rules of the shop' }))
    await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
    await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('4 files')
  })

  await test.step('the files are found, and lead to their originals', async () => {
    await expect(async () => {
      const files = await filesOf(team, project.id)
      expect(files.map((f) => `${f.name} ${f.status}`).sort()).toEqual(['Old.md ready', 'Older.md ready', 'Refunds.md ready', 'Shipping.md ready'])
    }).toPass({ timeout: JOBS_MS })
    await openShown(page, team, knowledge(team, project.key), panel(page))
    await searchFor(page, word)
    const hits = page.locator('[data-knowledge-hits]')
    await expect(hits).toContainText('Refunds.md')
    await expect(hits.getByRole('link', { name: /original of Refunds\.md/ })).toHaveAttribute('href', new RegExp(`^https://fabrikam\\.sharepoint\\.com${sp.open.path}/`))
    await expectNoSeriousViolations(page)
  })
})

test('what is copied is changed only after its numbers were confirmed', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [
    { email: EDITOR, orgRole: 'editor' },
    { email: VIEWER, orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: 'Change', key: 'CHG' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const sp = await connected(team)
  for (const name of ['A.md', 'B.md', 'Old/C.md']) await sp.file(name, `# ${name}\n\nMade up.\n`)
  await openShown(page, team, connectPath(knowledge(team, project.key)), add(page))
  await countLibrary(page, sp.open.name)
  await expect(total(page)).toHaveText(/^3 files, /, { timeout: JOBS_MS })
  await forEveryone(page)
  await dialog(page).locator('[data-choose-start]').click()
  const mine = row(page, nameOf(sp.open.name))
  await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })

  const leaveOutOld = async () => {
    await mine.locator('[data-knowledge-change]').click()
    await expect(dialog(page).locator('[data-place-chosen]')).toBeFocused()
    await expect(dialog(page).locator('[data-choose-connection], [data-place-another]')).toHaveCount(0)
    await dialog(page).locator('[data-place-folders-toggle]').click()
    await dialog(page).getByRole('checkbox', { name: 'Old' }).check()
    const count = dialog(page).locator('[data-choose-count]')
    await count.click()
    // Numbers given up are followed by a sync: while it runs the page says so, and the person counts again
    await expect
      .poll(async () => {
        if (await dialog(page).getByText(c('errors.syncOpen')).isVisible()) await count.click()
        return dialog(page).locator('[data-counted-gone="1"]').isVisible()
      }, { timeout: JOBS_MS })
      .toBe(true)
    await expect(dialog(page).locator('[data-choose-name]')).toHaveCount(0)
    // who reads the copies was said when it started, and is changed in its row
    await expect(dialog(page).locator('[data-choice^="readers:"]')).toHaveCount(0)
  }
  await leaveOutOld()
  await fits320(page)

  // Closed, the row says that numbers wait and nothing is synced; Editors and Viewers read who answers, without a button for it
  await dialog(page).locator('[data-choose-close]').click()
  await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'changeCounted')
  await expect(mine).toContainText('until you look at the numbers and confirm them')
  await expect(mine.locator('[data-knowledge-sync-now]')).toHaveAttribute('aria-disabled', 'true')
  await fits320(page)
  for (const email of [EDITOR, VIEWER]) {
    const theirs = team.people[email]!.page
    await openSource(theirs, team, knowledge(team, project.key), nameOf(sp.open.name))
    await expect(row(theirs, nameOf(sp.open.name))).toContainText('until an Owner or Admin of the organisation confirms them')
    await expect(row(theirs, nameOf(sp.open.name)).locator('[data-knowledge-review], [data-knowledge-change]')).toHaveCount(0)
    await expect(add(theirs)).toHaveCount(0)
    await expectNoSeriousViolations(theirs)
  }

  // Until the numbers are there nobody can press the way back: it does not know yet that the source is copied already, and
  // asked for a new place instead of leaving everything as it is
  await page.route(/\/preview$/, async (route) => {
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    await route.continue()
  })
  await mine.locator('[data-knowledge-review]').click()
  await expect(dialog(page).locator('[data-choose-back]')).toBeDisabled()
  await dialog(page).locator('[data-choose-back]').click()
  // Said at once: the sync that waited for the numbers follows, and the page says that it ended
  await expect(page.locator('[data-knowledge-sources-announcement]')).toHaveText(c('kept', { source: nameOf(sp.open.name) }))
  await expect(dialog(page)).toHaveCount(0)
  await expect(mine).toHaveAttribute('data-knowledge-connected-phase', 'synced')
  await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('3 files')
  await expect(mine.locator('[data-knowledge-connected-times]')).not.toContainText('no longer')

  await leaveOutOld()
  await dialog(page).locator('[data-choose-start]').click()
  await expect(mine.locator('[data-knowledge-connected-times]')).toContainText('1 no longer at the source', { timeout: JOBS_MS })
  // what is in force is what the form shows the next time
  await mine.locator('[data-knowledge-change]').click()
  await expect(dialog(page).locator('[data-place-left-out]')).toContainText('Old')
  await page.keyboard.press('Escape')
  await expect(mine.locator('[data-knowledge-change]')).toBeFocused()

  // With the feature off nothing can be added or changed, and what is copied goes on
  await setFlag('specs.knowledge_connected_sources', '--deny-org', team.orgSlug)
  await expect(async () => {
    await openShown(page, team, connectPath(knowledge(team, project.key)), panel(page))
    await expect(add(page)).toHaveCount(0, { timeout: 1000 })
  }).toPass({ timeout: 60_000 })
  await openSource(page, team, knowledge(team, project.key), nameOf(sp.open.name))
  await expect(mine.locator('[data-knowledge-change]')).toHaveCount(0)
  await expect(mine.locator('[data-knowledge-sync-now]')).toBeEnabled()
  await expect(mine.locator('[data-knowledge-remove-source]')).toBeVisible()
})

test('a list and the pages of a site are chosen as a whole, copied, found, and follow what changes there', async ({ page, browser, specsTeam }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Limits', key: 'LIM' })
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const sp = await connected(team)
  const [country, rule] = [`landia${sp.tag}`, `narwhal${sp.tag}`]
  const list = (body: Record<string, unknown>) => order('list', { site: sp.open.path, list: 'Countries', columns: ['Title', 'Order limit', 'State'], ...body })
  await list({ rows: 299 })
  await list({ add: { Title: country, 'Order limit': '750', State: 'Open' } })
  await order('list', { site: sp.open.path, list: 'Every order', rows: 20_001 })
  const sitePage = (title: string, more: Record<string, unknown>) => order('sitepage', { site: sp.open.path, page: title, ...more })
  await sitePage('Working from home', { html: `<h2>How often</h2><p>The ${rule} rule: two days a week.</p>`, webParts: ['Image'] })
  await sitePage('Summer party', { html: '<p>Not decided yet.</p>', publish: false })

  const place = (name: string) => dialog(page).locator('[data-place]').filter({ hasText: name })
  const open = async (name: string) => {
    await add(page).click()
    await dialog(page).getByRole('button', { name: sp.open.name, exact: true }).click()
    await expect(place(name)).toBeVisible()
  }
  const choose = async (name: string) => {
    await dialog(page).getByRole('button', { name: p('chooseOf', { name }) }).focus()
    await page.keyboard.press('Enter')
    await expect(dialog(page).locator('[data-place-chosen]')).toBeFocused()
  }
  const listRow = row(page, `${sp.open.name} - Countries`)
  const pagesRow = row(page, `${sp.open.name} - Site pages`)
  const find = async (who: Page, words: string, name: string) => {
    await searchFor(who, words)
    await expect(who.locator('[data-knowledge-hits]')).toContainText(name)
  }

  await test.step('what a site has: its library opens, its pages and lists do not, and say how much is in them', async () => {
    await openShown(page, team, connectPath(knowledge(team, project.key)), add(page))
    await open('Countries')
    await expect(dialog(page).locator('[data-place]')).toHaveCount(4)
    await expect(place('Countries')).toContainText('List, 300 rows')
    await expect(place('Every order')).toContainText('List, 1,000 rows or more')
    await expect(place('Site pages')).toContainText('2 pages')
    for (const name of ['Countries', 'Site pages']) await expect(place(name).locator('[data-place-open]')).toHaveCount(0)
    await fits320(page)
  })

  await test.step('a list: nothing to leave out, one file, and its numbers before it starts', async () => {
    await choose('Countries')
    await expect(dialog(page).locator('[data-place-chosen]')).toHaveText(`${sp.open.name} / Countries`)
    await expect(dialog(page).locator('[data-place-help="list"]')).toContainText('The list becomes one file')
    await expect(dialog(page).locator('[data-place-type], [data-place-folders-toggle]')).toHaveCount(0)
    await fits320(page)
    // another place: the site is open where the person was
    await enter(page, '[data-place-another]')
    await expect(dialog(page).locator('[data-place-here]')).toHaveText(sp.open.name)
    await choose('Countries')
    await enter(page, '[data-choose-count]')
    await expect(total(page)).toHaveText('1 file', { timeout: JOBS_MS })
    await expect(dialog(page)).toContainText(p('count.noSize', { system: 'SharePoint' }))
    await expect(dialog(page).locator('[data-choose-filters]')).toHaveCount(0)
    expect(await filesOf(team, project.id)).toEqual([])
    await fits320(page)
    await forEveryone(page)
    await enter(page, '[data-choose-start]')
    await expect(listRow).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
    // of a library what is left out can be changed later; here there is nothing to change
    await expect(listRow.locator('[data-knowledge-change]')).toHaveCount(0)
  })

  await test.step('one country is found with the values of its row, also by a Viewer, who has no button to choose', async () => {
    await expect(async () => {
      expect((await filesOf(team, project.id)).map((f) => `${f.name} ${f.status} ${f.currentVersion}`)).toEqual(['Countries.md ready 1'])
    }).toPass({ timeout: JOBS_MS })
    const theirs = team.people[VIEWER]!.page
    await openShown(theirs, team, knowledge(team, project.key), panel(theirs))
    await expect(add(theirs)).toHaveCount(0)
    await find(theirs, country, 'Countries.md')
    await expect(theirs.locator('[data-knowledge-hits]')).toContainText('750')
  })

  await test.step('two changed rows are one new version', async () => {
    await list({ change: { id: 300, 'Order limit': '9999' } })
    await list({ change: { id: 7, 'Order limit': '1' } })
    await listRow.locator('[data-knowledge-sync-now]').click()
    await expect(async () => {
      expect((await filesOf(team, project.id)).map((f) => `${f.name} ${f.status} ${f.currentVersion}`)).toEqual(['Countries.md ready 2'])
    }).toPass({ timeout: JOBS_MS })
  })

  await test.step('the pages of the site: a draft is left out, and the text of a page is found', async () => {
    await open('Site pages')
    await choose('Site pages')
    await expect(dialog(page).locator('[data-place-help="pages"]')).toContainText('Each published page becomes one file')
    await fits320(page)
    await enter(page, '[data-choose-count]')
    await expect(total(page)).toHaveText('2 files, 1 left out', { timeout: JOBS_MS })
    await expect(dialog(page).locator('[data-left-out="not_published"]')).toHaveText('1 that was never published')
    await fits320(page)
    await forEveryone(page)
    await enter(page, '[data-choose-start]')
    await expect(pagesRow).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
    await expect(async () => {
      expect((await filesOf(team, project.id)).map((f) => `${f.name} ${f.status}`).sort()).toEqual(['Countries.md ready', 'Working from home.html ready'])
    }).toPass({ timeout: JOBS_MS })
    await openShown(page, team, knowledge(team, project.key), panel(page))
    await find(page, rule, 'Working from home.html')
    await expect(page.locator('[data-knowledge-hits]').getByRole('link', { name: /original of Working from home\.html/ })).toHaveAttribute('href', new RegExp(`^https://fabrikam\\.sharepoint\\.com${sp.open.path}/SitePages/`))
    await expectNoSeriousViolations(page)
  })

  await test.step('a list that is too long is left out, with the reason in the numbers', async () => {
    await openShown(page, team, connectPath(knowledge(team, project.key)), add(page))
    await open('Every order')
    await choose('Every order')
    await enter(page, '[data-choose-count]')
    await expect(dialog(page).locator('[data-left-out="too_many_rows"]')).toHaveText('1 list or table with more than 20,000 rows', { timeout: JOBS_MS })
    await expect(dialog(page).locator('[data-counted-files="0"]')).toContainText('There is nothing to copy now.')
    await fits320(page)
  })
})

test('a place that is too large, the same place again, a folder that is gone and an answer of somebody else are told in words', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000)
  // the refusals of this test
  consoleGuard.allow(/status of 4(?:00|09)/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Words', key: 'WRD' })
  const sp = await connected(team)
  await sp.file('A.md', '# A\n\nMade up.\n')
  await openShown(page, team, connectPath(knowledge(team, project.key)), add(page))

  // the stack's limit is 50,000 files: the answer of the count is given more
  const preview = /\/knowledge-sources\/[^/]+\/preview$/
  const tooMany = async (route: Route) => {
    if (route.request().method() !== 'GET') return route.fallback()
    const answer = await route.fetch()
    const body = (await answer.json()) as { preview?: { state: string; files: Array<{ files: number }>; wouldHold: { files: number }; limits: { over: string | null } } }
    if (body.preview?.state === 'counted') {
      body.preview.limits.over = 'files'
      body.preview.files[0]!.files = body.preview.wouldHold.files = 60_000
    }
    await route.fulfill({ response: answer, json: body })
  }
  await page.route(preview, tooMany)
  await countLibrary(page, sp.open.name)
  await expect(dialog(page).locator('[data-counted-over="files"]')).toHaveText('One source can have 50,000 files here, and this has 60,000. Choose a smaller folder, or leave more out.', { timeout: JOBS_MS })
  await expect(dialog(page).locator('[data-choose-start]')).toHaveCount(0)
  await fits320(page)
  await page.unroute(preview, tooMany)

  // another place instead: the source is gone
  await dialog(page).locator('[data-choose-back]').click()
  await expect(dialog(page).locator('[data-place-list]')).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-knowledge-connected]')).toHaveCount(0)
  await expect(add(page)).toBeFocused()

  await countLibrary(page, sp.open.name)
  await expect(total(page)).toHaveText(/^1 file, /, { timeout: JOBS_MS })
  // somebody else has it counted again while the numbers are read here: those are read again before it starts
  const client = clientOf(team)
  const params = { orgId: team.orgId, sourceId: (await client.call('specs.knowledge.project.sources.list', { params: { orgId: team.orgId, projectId: project.id } })).sources[0]!.id }
  const { preview: first } = await client.call('specs.knowledgeConnections.preview', { params })
  await client.call('specs.knowledgeConnections.start', { params, body: { countId: first.countId } })
  await expect(row(page, nameOf(sp.open.name))).toHaveAttribute('data-knowledge-connected-phase', 'synced', { timeout: JOBS_MS })
  await dialog(page).locator('[data-choose-start]').click()
  await expect(dialog(page)).toHaveCount(0)
  await expect(page.locator('[data-knowledge-connected]')).toHaveCount(1)

  // the same place once more is refused with the name of the source that has it
  await countLibrary(page, sp.open.name)
  await expect(dialog(page).locator('[data-choose-problem]')).toHaveText(c('errors.exists', { source: nameOf(sp.open.name) }))
  await expectNoSeriousViolations(page)
})

test('without a connection the page asks where the documents are, leads to the form and the guide of that place, and that page leads back', async ({ page, browser, specsTeam }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [])
  await switchOn(team)
  const where = page.locator('[data-documents-where]')
  await openShown(page, team, `/o/${encodeURIComponent(team.orgSlug)}/settings/knowledge`, where)
  await expect(page.getByRole('heading', { level: 2, name: en('specs.knowledge.where.title') })).toBeVisible()
  await expect(add(page)).toHaveCount(0)
  // the organisation's own files are copied; only the agent of a project asks other systems
  await expect(where.getByRole('radio')).toHaveCount(5)
  await expect(where.getByRole('radio', { name: en('specs.knowledge.where.confluence') })).toBeChecked()
  await where.getByRole('radio', { name: en('specs.knowledge.where.sharepoint') }).check()
  await expect(where).toContainText(en('specs.knowledge.where.notYet', { system: 'SharePoint' }))
  await expect(where.locator('[data-documents-guide]')).toHaveAttribute('href', '/guides/connect-sharepoint')
  await expectNoSeriousViolations(page)
  await where.locator('[data-documents-connect="sharepoint"]').click()
  await expect(page.getByRole('heading', { level: 1, name: en('web.settings.connections.title') })).toBeVisible()
  // the form of a SharePoint connection is open already
  await expect(page.locator('dialog[data-settings-dialog]')).toBeVisible()

  const sp = await connected(team)
  await page.goto(`/o/${encodeURIComponent(team.orgSlug)}/settings/connections`)
  await expect(page.locator(`[data-connection="${sp.connectionId}"]`)).toBeVisible()
  await page.locator('[data-connection-choose] a').click()
  await add(page).click()
  await expect(dialog(page).getByRole('button', { name: sp.open.name, exact: true })).toBeVisible()
})
