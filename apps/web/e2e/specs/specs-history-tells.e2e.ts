/**
 * What happened, line by line (#1865): who did it, to what, what changed, and what of it the reader may know.
 *
 * - A line names its thing as it is called now and leads to it; what was deleted has the name that it had, and no link. The status before and after
 *   stands under the sentence, and so does the role that somebody had. The home's recent activity says the same.
 * - **About** narrows it to one place of the menu, together with a person; the address keeps both.
 * - Somebody else's own view is told without its name; a Viewer, and a guest with a role on the project, read what they may open and get no link to
 *   settings that they do not have.
 * - What happens while somebody reads moves nothing: a button says how many lines are new, and brings them (#2500).
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { sideways } from '../support/sideways.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test } from './support/specs-fixtures.ts'
import { closeGuests, letInProject } from './support/specs-guests.ts'

const KIM = 'editor@acme.test'
const VIC = 'viewer@acme.test'
const day = (days: number) => new Date(Date.now() + days * 86_400_000).toISOString().slice(0, 10)

const lines = (page: Page, verb: string): Locator => page.locator(`[data-history-entry][data-activity-verb="${verb}"]`)
const place = (line: Locator): Locator => line.locator('[data-history-place]')
const changes = (line: Locator): Locator => line.locator('[data-activity-changes]')

test.afterEach(closeGuests)

test('each line says who did what to which thing and what changed, for everybody who may read it', async ({ browser, specsTeam }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }, { email: VIC, orgRole: 'viewer' }])
  const [kim, vic, owner] = [team.people[KIM]!, team.people[VIC]!, team.owner.page]
  const project = await createProject(team, { name: 'Checkout', key: 'CO' })
  await addProjectMember(team, project.id, KIM, 'viewer')
  await addProjectMember(team, project.id, VIC, 'viewer')
  const [own, asKim] = [clientOf(team), clientOf(team, kim)]
  const params = { orgId: team.orgId, projectId: project.id }
  await addProjectMember(team, project.id, KIM, 'editor')

  const item = await own.call('specs.workItems.create', { params, body: { title: 'Print the gift cards' } })
  await asKim.call('specs.workItems.update', { params: { orgId: team.orgId, key: item.key }, body: { version: item.version, status: 'ready', assigneeId: kim.userId } })
  const { release } = await own.call('specs.releases.create', { params, body: { name: 'Spring', kind: 'release', date: day(40) } })
  await own.call('specs.releases.update', { params: { orgId: team.orgId, releaseId: release.id }, body: { version: release.version, name: 'Spring 2027' } })
  const { release: dropped } = await own.call('specs.releases.create', { params, body: { name: 'Summer 2027', kind: 'release', date: day(90) } })
  await own.call('specs.releases.delete', { params: { orgId: team.orgId, releaseId: dropped.id }, body: { reason: 'It is part of the spring release' } })
  await own.call('specs.terms.create', { params, body: { term: 'Gift card', meaning: 'A card with an amount' } })
  await asKim.call('specs.views.create', { params, body: { name: 'What I put off', kind: 'board', query: {}, shared: false } })

  const history = `${specsPaths.project(team.orgSlug, project.key)}/history`
  const shown = (page: Page) => openShown(page, team, history, lines(page, 'specs.work_item.updated'))
  await shown(owner)

  await test.step('a change names its thing with a link, and what stood there before', async () => {
    const changed = lines(owner, 'specs.work_item.updated')
    await expect(changed).toContainText(`Eddie Editor changed the work item ${item.key}`)
    await expect(changes(changed)).toHaveText('Status: Backlog → Ready · Changed: the assignee')
    await expect(place(changed)).toHaveText(`${item.key} Print the gift cards`)
    await expect(changes(lines(owner, 'specs.member.role_changed'))).toHaveText('Role: Viewer → Editor')
    await expect(place(lines(owner, 'specs.term.created'))).toHaveAttribute('href', `${specsPaths.project(team.orgSlug, project.key)}/settings/terms`)
  })

  await test.step('the name of now, also in the older line; the name of then for what is deleted, without a link', async () => {
    await expect(place(lines(owner, 'specs.release.updated'))).toHaveText('Spring 2027')
    await expect(changes(lines(owner, 'specs.release.updated'))).toHaveText('Changed: the name')
    await expect(place(lines(owner, 'specs.release.created').filter({ hasText: 'Spring' }))).toHaveText('Spring 2027')
    for (const verb of ['specs.release.created', 'specs.release.deleted']) {
      const gone = place(lines(owner, verb).filter({ hasText: 'Summer 2027' }))
      await expect(gone).toHaveText('Summer 2027')
      await expect(gone).not.toHaveAttribute('href')
    }
  })

  await test.step('it reads well for a screen reader, on a narrow screen and in the dark', async () => {
    for (const colorScheme of ['light', 'dark'] as const) {
      await owner.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(owner, { include: '[data-project-history]' })
      await owner.screenshot({ path: test.info().outputPath(`history-${colorScheme}.png`), fullPage: true })
    }
    await owner.emulateMedia({ colorScheme: 'light' })
    const wide = owner.viewportSize()!
    await owner.setViewportSize({ width: 320, height: 800 })
    await expect(lines(owner, 'specs.work_item.updated')).toBeVisible()
    expect(await sideways(owner)).toEqual([])
    await owner.screenshot({ path: test.info().outputPath('history-320.png'), fullPage: true })
    await owner.setViewportSize(wide)
  })

  await test.step('"who changed the settings?": the lines of one place of the menu, with a person, in the address and by keyboard', async () => {
    const [about, by, open] = [owner.locator('[data-history-filter="about"]'), owner.locator('[data-history-filter="by"]'), owner.locator('[data-filters-open]')]
    const verbs = () => owner.locator('[data-history-entry]').evaluateAll((all) => [...new Set(all.map((one) => (one as HTMLElement).dataset.activityVerb))].sort())
    await open.press('Enter')
    await about.selectOption({ label: 'Planning' })
    await expect.poll(verbs).toEqual(['specs.release.created', 'specs.release.deleted', 'specs.release.updated'])
    await expect(owner).toHaveURL(/\?about=planning$/)
    await about.selectOption({ label: 'Settings' })
    await expect.poll(verbs).toEqual(['specs.member.added', 'specs.member.role_changed', 'specs.project.created', 'specs.term.created'])
    // the editor changed work, and no setting
    await by.selectOption(kim.userId)
    await expect(owner.locator('[data-history-empty]')).toHaveText('Nothing matches these filters.')
    await about.selectOption({ label: 'Work' })
    await expect.poll(verbs).toEqual(['specs.view.created', 'specs.work_item.updated'])
    await expect(open).toHaveAttribute('data-filters-open', '2')
    await expectNoSeriousViolations(owner, { include: '[data-project-history]' })
    // a link that was sent shows the same
    await reloadShown(owner, team, lines(owner, 'specs.work_item.updated'))
    await expect.poll(verbs).toEqual(['specs.view.created', 'specs.work_item.updated'])
    await expect(open).toHaveAttribute('data-filters-open', '2')
    await owner.locator('[data-filters-clear]').press('Enter')
    await expect(lines(owner, 'specs.release.updated')).toBeVisible()
    await expect(owner).toHaveURL(/\/history$/)
  })

  await test.step('a link opens the thing', async () => {
    await place(lines(owner, 'specs.release.updated')).click()
    await expect(owner).toHaveURL(new RegExp(`/releases#release-${release.id}$`))
    const row = owner.locator(`[data-release-row="${release.id}"]`)
    await expect(row).toContainText('Spring 2027')
    await expect(row).toBeFocused()
  })

  await test.step("somebody's own view is named for them alone", async () => {
    await shown(kim.page)
    await expect(place(lines(kim.page, 'specs.view.created'))).toHaveText('What I put off')
    await shown(vic.page)
    await expect(vic.page.locator('[data-project-history]')).not.toContainText('What I put off')
    await expect(place(lines(vic.page, 'specs.work_item.updated'))).toHaveText(`${item.key} Print the gift cards`)
  })

  await test.step('the recent activity on the home says the same', async () => {
    const home = owner.locator('[data-activity-list]')
    await openShown(owner, team, specsPaths.project(team.orgSlug, project.key), home.locator('[data-activity-verb="specs.release.deleted"]'))
    await expect(place(home.locator('[data-activity-verb="specs.release.deleted"]'))).toHaveText('Summer 2027')
    await expect(changes(home.locator('[data-activity-verb="specs.work_item.updated"]'))).toHaveText('Status: Backlog → Ready · Changed: the assignee')
    await expectNoSeriousViolations(owner, { include: '[data-activity-list]' })
  })

  await test.step('a guest reads the names of what they may open on the home, and gets no link to a page that they do not have', async () => {
    const guest = await letInProject(browser, owner, team.org, project.id, 'viewer', specsPaths.project(team.orgSlug, project.key))
    const told = (verb: string) => guest.page.locator(`[data-activity-list] [data-activity-verb="${verb}"]`)
    await expect(place(told('specs.work_item.updated'))).toHaveText(`${item.key} Print the gift cards`)
    await expect(place(told('specs.work_item.updated'))).toHaveAttribute('href', specsPaths.item(team.orgSlug, project.key, item.key))
    await expect(place(told('specs.term.created'))).toHaveText('Gift card')
    await expect(place(told('specs.term.created'))).not.toHaveAttribute('href')
    // neither the releases nor the views nor the roles are theirs to know
    for (const verb of ['specs.release.deleted', 'specs.view.created', 'specs.member.role_changed']) await expect(told(verb)).toHaveCount(0)
  })
})

test('what happens while somebody reads moves none of their lines: a button says how many are new, and brings them', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(120_000)
  const team = await specsTeam(browser, [{ email: KIM, orgRole: 'editor' }])
  const owner = team.owner.page
  const project = await createProject(team, { name: 'Checkout', key: 'CO' })
  await addProjectMember(team, project.id, KIM, 'editor')
  const kim = clientOf(team, team.people[KIM]!)
  const params = { orgId: team.orgId, projectId: project.id }
  const term = (name: string) => kim.call('specs.terms.create', { params, body: { term: name, meaning: 'A card with an amount' } })
  const item = (title: string) => kim.call('specs.workItems.create', { params, body: { title } })
  await term('Gift card')
  const history = `${specsPaths.project(team.orgSlug, project.key)}/history`
  const entries = (page: Page) => page.locator('[data-history-entry]')
  const fresh = (page: Page) => page.locator('[data-history-new]')
  const ids = (page: Page) => entries(page).evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.historyEntry))
  /** Where each line stands, in pixels. */
  const places = (page: Page) => entries(page).evaluateAll((all) => all.map((one) => Math.round(one.getBoundingClientRect().top)))

  // the same on a phone that a finger uses, where the button is taller than the line that it stands in
  const pocket = await browser.newContext({ viewport: { width: 320, height: 800 }, hasTouch: true, isMobile: true, storageState: await owner.context().storageState() })
  try {
    const phone = await pocket.newPage()
    for (const page of [owner, phone]) await openShown(page, team, history, lines(page, 'specs.term.created'))
    const before = await Promise.all([owner, phone].map(async (page) => ({ ids: await ids(page), places: await places(page) })))

    await term('Voucher')
    await item('Print the vouchers')
    for (const [at, page] of [owner, phone].entries()) {
      await expect(fresh(page)).toHaveText('2 new')
      expect({ ids: await ids(page), places: await places(page) }).toEqual(before[at])
      expect(await sideways(page)).toEqual([])
      await expectNoSeriousViolations(page, { include: '[data-project-history]' })
      await page.screenshot({ path: test.info().outputPath(`history-new-${at === 0 ? 'computer' : 'phone'}.png`) })
    }

    await test.step('a press brings them, and the keyboard stands above the first', async () => {
      await expect(fresh(owner)).toHaveAccessibleName('2 new lines, show them')
      await fresh(owner).press('Enter')
      await expect(entries(owner).first()).toContainText('Print the vouchers')
      expect((await ids(owner)).slice(2)).toEqual(before[0]!.ids)
      await expect(fresh(owner)).toHaveCount(0)
      await expect(owner.locator('[data-history-day] h3').first()).toBeFocused()
      await fresh(phone).tap()
      await expect(entries(phone)).toHaveCount(before[1]!.ids.length + 2)
      await expect(fresh(phone)).toHaveCount(0)
    })

    await test.step('with a filter, only what the filter lets through is new; where nothing stands yet, it comes by itself', async () => {
      await openShown(owner, team, `${history}?about=settings`, lines(owner, 'specs.term.created').first())
      await openShown(phone, team, `${history}?about=planning`, phone.locator('[data-history-empty]'))
      await item('Print the gift cards')
      await term('Points')
      await expect(fresh(owner)).toHaveText('1 new')
      await clientOf(team).call('specs.releases.create', { params, body: { name: 'Spring', kind: 'release', date: day(40) } })
      await expect(lines(phone, 'specs.release.created')).toBeVisible()
      await expect(fresh(phone)).toHaveCount(0)
      await expect(fresh(owner)).toHaveText('1 new')
    })

    await test.step('an answer that fails changes nothing and is not told; the next one counts both', async () => {
      consoleGuard.allow(/status of 503/)
      const refused: string[] = []
      await owner.route(/\/activity\?/, (route) => {
        refused.push(route.request().url())
        return route.fulfill({ status: 503, json: { error: { code: 'service_unavailable', message: 'Later.' } } })
      })
      await term('Stamp')
      await expect.poll(() => refused.length).toBeGreaterThan(0)
      await expect(fresh(owner)).toHaveText('1 new')
      await expect(owner.locator('[data-specs-problem]')).toHaveCount(0)
      await owner.unroute(/\/activity\?/)
      await term('Coupon')
      await expect(fresh(owner)).toHaveText('3 new')
    })
  } finally {
    await pocket.close()
  }
})
