/**
 * SGN-10 on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): a guest with a role on a whole project,
 * and access that ends by itself.
 *
 * - The way through: the Owner invites somebody from outside as Editor of the project SHOP in **Settings › Guests**; the
 *   dialog says what they will see and until when, and axe finds nothing serious in it. The guest accepts, finds the project
 *   on their page, reads whose guest they are and until when, and writes in a document. Settings, the project's other pages,
 *   another project and the organisation's own pages are not there for them, nothing their pages ask for is refused, and
 *   every link on those pages opens.
 * - The Owner extends the access with one press, and the guest reads the new day; the Owner ends it, and the guest's open
 *   document closes within seconds and the project is the not-found page.
 * - What the pages offer a guest Editor is done, to its end, and nothing is refused: a line of a work item is ticked, a page, a
 *   design document and an open point are made, and a comment with an IBAN says so before it is sent. What only members do is not
 *   offered: the documents as one file, and tests drafted by the agent.
 * - The guest's project page fits 320 px, and has no serious or critical axe issue.
 * - The last day of a member: set in **Settings › Members**, shown in the list, taken away again.
 */
import type { Page } from '@playwright/test'
import { GUEST_LIMITS } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { letGoOfLoadedPages } from '../support/load.ts'
import { NEEDS_LOCAL_STACK, localStack } from '../support/notifications.ts'
import { signInNew } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { steady } from '../support/waits.ts'
import { projectTabs } from './support/project-tabs.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, seedDocument } from './support/spec-editor.ts'
import { connectModel } from './support/connect-model.ts'
import { closeGuests, letInProject, newAddress, newGuest, sharedPath, signedInNow } from './support/specs-guests.ts'
import { switchOffSystem } from './support/switched-off.ts'

const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const notFound = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const day = (inDays: number) => new Date(Date.now() + inDays * 86_400_000).toISOString().slice(0, 10)
/** A last day as the pages write it. */
const inWords = (value: string) => new Intl.DateTimeFormat('en', { dateStyle: 'long', timeZone: 'UTC' }).format(new Date(`${value}T00:00:00Z`))
/** The pages of the project that this one leads to. */
const linksOfProject = (page: Page, base: string) =>
  page.locator('main a[href]').evaluateAll((all, start) => [...new Set(all.map((a) => (a as HTMLAnchorElement).pathname).filter((path) => path.startsWith(`${start}/`)))], base)

test.skip(!localStack(), NEEDS_LOCAL_STACK)
test.afterEach(closeGuests)

test(`a guest Editor of one project: invited, writes in a document, sees nothing else of the organisation; extended with one press; ended, and their document closes`, async ({ browser, specsTeam }) => {
  // it opens about 45 pages, each of which takes Firefox 5 to 6 seconds on GitHub's machine
  test.setTimeout(480_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'SHOP')
  const other = await createProject(team, { name: 'Secret plans', key: 'PLANS' })
  await seedDocument(team, target.documents.requirements!, '# Requirements\n\nWhat we agreed.\n')
  // something on each of the pages, whose links the guest follows
  const inTarget = { orgId: team.orgId, projectId: target.project.id }
  await clientOf(team).call('specs.projectDocs.starterSet', { params: inTarget })
  await clientOf(team).call('specs.projectDocs.create', { params: inTarget, body: { kind: 'system_design', name: 'overview', title: 'Overview', scope: 'service' } })
  const testCase = await clientOf(team).call('specs.testCases.create', { params: inTarget, body: { title: 'A price of 0 is refused', steps: [{ action: 'Send 0', expected: 'Refused' }], status: 'active' } })
  await clientOf(team).call('specs.testRuns.create', { params: inTarget, body: { name: 'First round', caseIds: [testCase.testCase.id] } })
  await clientOf(team).call('specs.testBugs.create', { params: inTarget, body: { title: 'Zero is taken', description: 'It is stored' } })
  await clientOf(team).call('specs.openPoints.create', { params: inTarget, body: { kind: 'assumption', title: 'Prices are net' } })
  const owner = team.owner.page
  const base = specsPaths.project(team.orgSlug, target.project.key)
  const email = newAddress('ada')

  // invited to the whole project; the sentence follows the choices
  await openShown(owner, team, `${base}/settings/guests`, owner.locator('[data-invite-guest]'))
  await owner.locator('[data-invite-guest]').click()
  const invite = dialog(owner, 'invite-guest')
  await invite.locator('[data-guest-gives-option="project"]').check()
  // nobody approves for a whole project
  await expect(invite.locator('[data-guest-role-option="approver"]')).toHaveCount(0)
  await invite.locator('[data-guest-role-option="editor"]').check()
  await invite.locator('[data-guest-email]').fill(email)
  const sentence = invite.locator('[data-guest-will-see]')
  await expect(sentence).toContainText('this whole project')
  const first = day(10)
  await invite.locator('[data-guest-ends]').fill(first)
  await expect(sentence).toContainText(inWords(first))
  // a day more than a year away is refused before anything is sent
  await invite.locator('[data-guest-ends]').fill(day(GUEST_LIMITS.maxDays + 2))
  await invite.locator('[data-invite-guest-send]').click()
  await expect(invite.locator('[data-guest-ends]')).toHaveAttribute('aria-invalid', 'true')
  await invite.locator('[data-guest-ends]').fill(first)
  await expectNoSeriousViolations(owner)
  await invite.locator('[data-invite-guest-send]').dblclick()
  const link = await invite.locator('[data-guest-link]').inputValue()
  await invite.locator('[data-invite-guest-done]').click()
  await expect(owner.locator('[data-guest-state="invited"]')).toHaveCount(1)

  // the guest accepts and is in the project
  const guest = await newGuest(browser, email)
  const page = guest.page
  await signInNew(page, email, '/account')
  await page.goto(link)
  signedInNow(guest)
  await expect(page.locator('[data-guest-invitation]')).toContainText(team.org.name)
  await page.locator('[data-guest-open]').click()
  await expect(page).toHaveURL(new RegExp(`${base}(/|$)|${sharedPath(team.orgSlug)}$`))
  await page.goto(sharedPath(team.orgSlug))
  await expect(page.locator('[data-guest-project]')).toHaveCount(1)
  await page.locator('[data-guest-project-link]').click()
  await expect(page).toHaveURL(`${stack.web}${base}`)
  await expect(page.locator('[data-project-guest]')).toContainText(inWords(first))
  await expect(page.locator('[data-project-guest]')).toContainText(team.org.name)
  await expectNoSeriousViolations(page)

  // every tab of the project opens, and nothing it asks for is refused
  const tabs = await projectTabs(page)
  expect(tabs.map(tab => tab.id)).not.toContain('settings')
  // the agent is off for guests until the organisation allows it
  expect(tabs.map(tab => tab.id)).not.toContain('ask')
  await expect(page.locator('[data-home-ask], [data-agent-drawer-toggle]')).toHaveCount(0)
  const opened = async (path: string) => {
    await letGoOfLoadedPages(page)
    await page.goto(path)
    await expect(page.locator('[data-project-guest], main h1').first(), `${path} opens`).toBeVisible({ timeout: 30_000 })
    await expect(page.locator('main [role="status"]').filter({ hasText: /^Loading/ })).toHaveCount(0, { timeout: 30_000 })
    await expect(notFound(page), `${path} is there`).toHaveCount(0)
  }
  const links = new Set<string>()
  for (const { path } of tabs) {
    await opened(path)
    // the page's own reads are over: what it was refused is in `refused` then
    await steady(() => guest.refused.length, 500)
    for (const href of await linksOfProject(page, base)) links.add(href)
  }
  expect(guest.refused).toEqual([])
  // and so does every page of the project that one of them leads to (#1777)
  for (const { path } of tabs) links.delete(path)
  expect([...links].filter(path => path.startsWith(`${base}/tests/`)).length).toBeGreaterThan(2)
  for (const path of links) {
    await opened(path)
  }

  // a token of their own: made on the account page, for this project alone
  await page.goto('/account/api-tokens')
  await page.locator('[data-api-tokens-create]').click()
  await expect(page.locator('[data-create-token-scope]')).toHaveCount(3)
  await page.locator('[data-create-token-name]').fill('Freelancer script')
  await page.locator('[data-create-token-scope="specs:read"] input').check()
  await page.locator('[data-create-token-submit]').click()
  const token = await page.locator('[data-token-reveal-value]').inputValue()
  // as a script calls it, without the browser's session
  const withToken = async (projectId: string) => (await fetch(`${stack.web}/api/v1/orgs/${team.org.id}/spec-projects/${projectId}/test-cases`, { headers: { authorization: `Bearer ${token}` } })).status
  expect(await withToken(target.project.id)).toBe(200)
  expect(await withToken(other.id)).toBe(404)

  // they write; the Owner reads it
  await page.goto(specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'))
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await editorContent(page).getByText('What we agreed.').click()
  await page.keyboard.press('End')
  await page.keyboard.type(' Ada adds the returns.')
  const readBy = async () => (await clientOf(team).call('specs.document.get', { params: { orgId: team.orgId, documentId: target.documents.requirements! } })).markdown
  await expect.poll(readBy, { timeout: 20_000 }).toContain('Ada adds the returns.')
  expect(guest.refused).toEqual([])

  // nothing else of the organisation, and no page about the project itself
  guest.consoleGuard.allow(/status of 40[34]/)
  guest.consoleGuard.allow(/WebSocket/)
  for (const path of [`${base}/settings`, `${base}/settings/members`, `${base}/history`, specsPaths.project(team.orgSlug, other.key)]) {
    await page.goto(path)
    if (path.includes(other.key)) await expect(page).toHaveURL(`${stack.web}${sharedPath(team.orgSlug)}`)
    else await expect(notFound(page)).toBeVisible()
    await expect(page.locator('body')).not.toContainText('Secret plans')
  }
  for (const path of [`/o/${team.orgSlug}/settings/members`, `/o/${team.orgSlug}/settings/usage`, specsPaths.home(team.orgSlug)]) {
    await page.goto(path)
    await expect(page).toHaveURL(`${stack.web}${sharedPath(team.orgSlug)}`)
    await expect(page.locator('body')).not.toContainText('Olivia Owner')
  }

  // extended with one press; the guest reads the new day
  const entry = owner.locator('[data-guest-entry]').filter({ hasText: email })
  await owner.reload()
  await expect(entry.locator('[data-guest-state="active"]')).toBeVisible()
  await expectNoSeriousViolations(owner)
  await entry.locator('[data-guest-grant-extend]').dblclick()
  const last = entry.locator('input[type="date"]')
  await expect(last).not.toHaveValue(first)
  const later = await last.inputValue()
  expect(later > first, `${later} is later than ${first}`).toBe(true)
  await page.goto(base)
  await expect(page.locator('[data-project-guest]')).toContainText(inWords(later))
  await page.setViewportSize({ width: 320, height: 640 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), { message: 'no sideways scroll' }).toBeLessThanOrEqual(1)
  await page.setViewportSize({ width: 1280, height: 720 })

  // ended while they have the document open, and the project's work items in a second tab
  const tab = await page.context().newPage()
  await tab.goto(`${base}/items`)
  await expect(tab.locator('[data-project-guest]')).toBeVisible()
  await page.goto(specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'))
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await entry.locator('[data-guest-grant-end]').click()
  const ended = Date.now()
  await dialog(owner, 'guest-end').locator('button[type="submit"]').click()
  await expect(editorContent(page)).toHaveCount(0, { timeout: 15_000 })
  console.log(`[web-e2e] the guest's document closed ${Date.now() - ended} ms after End was pressed`)
  await expect(page.locator('body')).not.toContainText('Ada adds the returns.')
  await expect(notFound(tab)).toBeVisible({ timeout: 15_000 })
  console.log(`[web-e2e] the guest's list of work items closed ${Date.now() - ended} ms after End was pressed`)
  await tab.close()
  await page.goto(base)
  await expect(notFound(page)).toBeVisible()
})

test('what the pages offer a guest Editor is done to its end, and what only members do is not offered', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const { project, spec } = await editorSpec(team, {}, 'SHOP')
  const inProject = { orgId: team.orgId, projectId: project.id }
  const client = clientOf(team)
  await client.call('specs.projectDocs.create', { params: inProject, body: { kind: 'system_design', name: 'overview', title: 'Overview', scope: 'overview' } })
  await client.call('specs.projectDocs.starterSet', { params: inProject })
  const item = await client.call('specs.workItems.create', { params: inProject, body: { title: 'Keep the basket', specId: spec.id, description: { acceptance: ['Nothing is lost', 'The newest price counts'] } } })
  const base = specsPaths.project(team.orgSlug, project.key)
  const guest = await letInProject(browser, team.owner.page, team.org, project.id, 'editor', `${base}/items/${item.key}`)
  const page = guest.page

  await test.step('a line of a work item is ticked, and a comment with an IBAN says so before it is sent', async () => {
    const line = page.locator('[data-item-tick]')
    await expect(line).toHaveCount(2)
    await line.nth(1).click()
    await expect(line.nth(1)).toHaveAttribute('aria-checked', 'true')
    await expect.poll(async () => (await client.call('specs.workItems.get', { params: { orgId: team.orgId, key: item.key } })).ticks?.map((tick) => tick.text)).toEqual(['The newest price counts'])
    await expect(page.locator('[data-line-draft], [data-item-draft-tests]')).toHaveCount(0)
    await page.locator('[data-item-comment-input]').fill('The account is DE59647436734820990788.')
    await expect(page.locator('[data-personal-data-hint="ask"]')).toContainText('1 IBAN')
    await page.locator('[data-personal-data-hide]').click()
    await expect(page.locator('[data-item-comment-input]')).toHaveValue('The account is [IBAN hidden].')
  })

  await test.step('a design document is made; the documents are not offered as one file', async () => {
    const inOneFile = page.locator('[data-combined-download], [data-document-file-button]')
    await page.goto(`${base}/product`)
    await expect(page.locator(`main a[href="${base}/product/product"]`).first()).toBeVisible()
    await expect(inOneFile).toHaveCount(0)
    await page.goto(`${base}/design?view=list`)
    await page.getByRole('button', { name: en('specs.designMap.view.text'), exact: true }).click()
    // on a slow machine the folded tree beside the page knows the document too, and it comes first
    await expect(page.locator(`main a[href="${base}/design/overview"]`).filter({ visible: true }).first()).toBeVisible()
    await expect(inOneFile).toHaveCount(0)
    await page.locator('[data-new-design-doc]').first().click()
    const form = dialog(page, 'new-design-doc')
    await expect(form.locator('[data-new-design-doc-field="name"]')).toBeVisible()
    await expect(form.locator('[data-new-design-doc-field="exportPath"], select[id$="-repository"]')).toHaveCount(0)
    await form.locator('[data-new-design-doc-field="title"]').fill('The till')
    await form.locator('[data-new-design-doc-field="name"]').fill('till')
    await form.locator('[data-create-design-doc]').click()
    await expect(page).toHaveURL(`${stack.web}${base}/design/till`)
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  })

  await test.step('a page for a change and an open point are made', async () => {
    await page.goto(`${base}/new`)
    await page.locator('[data-change-form] textarea').fill('Say when a price has changed')
    await page.locator('[data-change-go="write"]').click()
    await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
    await page.goto(`${base}/open-points`)
    await page.getByRole('button', { name: en('specs.openPoints.add.open') }).first().click()
    const form = dialog(page, 'add-open-point')
    await form.locator('[data-point-kind-choice="assumption"]').check()
    await form.locator('[data-point-title]').fill('Prices are net')
    await form.locator('[data-point-assumption-input]').first().fill('Every price is without tax')
    await form.locator('[data-point-submit]').click()
    await expect(page.getByText('Prices are net').first()).toBeVisible()
  })

  await test.step('the organisation lets its guests ask: the agent is there, and several models at once stay with the members', async () => {
    await connectModel(team)
    const { enabled, allowedDomains, allowWithSso } = await client.call('guests.settings', { params: { orgId: team.orgId } })
    await client.call('guests.updateSettings', { params: { orgId: team.orgId }, body: { enabled, allowedDomains, allowWithSso, agent: true } })
    const several = (of: Page) => of.locator('button[data-ask-several]')
    await team.owner.page.goto(`${base}/ask`)
    await expect(several(team.owner.page)).toBeVisible({ timeout: 30_000 })
    await page.goto(`${base}/ask`)
    await expect(page.locator('[data-chat-question]')).toBeVisible({ timeout: 30_000 })
    await expect(several(page)).toHaveCount(0)
  })
  await steady(() => guest.refused.length, 500)
  expect(guest.refused).toEqual([])
})

test('the last day of a member: set, shown, and taken away again', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: 'member@acme.test', orgRole: 'editor' }])
  const owner = team.owner.page
  await openShown(owner, team, `/o/${team.orgSlug}/settings/members`, owner.getByRole('heading', { level: 1 }))
  // an Owner has no last day
  await expect(owner.locator('[data-member-last-day-open]')).toHaveCount(1)
  await owner.locator('[data-member-last-day-open]').click()
  const ask = dialog(owner, 'member-last-day')
  const last = day(20)
  await ask.locator('[data-member-last-day]').fill(day(-1))
  await ask.locator('[data-member-last-day-save]').click()
  await expect(ask.locator('[data-member-last-day]')).toHaveAttribute('aria-invalid', 'true')
  await ask.locator('[data-member-last-day]').fill(last)
  await expectNoSeriousViolations(owner)
  await ask.locator('[data-member-last-day-save]').click()
  await expect(ask).toHaveCount(0)
  await expect(owner.locator('[data-member-ends]')).toContainText(inWords(last))
  await owner.reload()
  await expect(owner.locator(`[data-member-ends="${last}"]`)).toBeVisible()
  await owner.locator('[data-member-last-day-open]').click()
  await dialog(owner, 'member-last-day').locator('[data-member-last-day-none]').click()
  await expect(owner.locator('[data-member-ends]')).toHaveCount(0)
})

test('#2550: a guest Editor whose project can only be read since its system was switched off reads that, on its pages and in their list', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {}, 'SHOP')
  const guest = await letInProject(browser, team.owner.page, team.org, target.project.id, 'editor', specsPaths.project(team.orgSlug, 'SHOP'))
  const { page } = guest
  const note = page.locator('[data-switched-off="2026-12-01"]')
  await expect(page.locator('[data-project-guest]')).toBeVisible()
  await expect(note).toHaveCount(0)
  const next = await createProject(team, { name: 'Secret plans', key: 'PLANS' })
  await switchOffSystem(team.orgId, target.project.id, next.id)
  await page.reload()
  await expect(note).toContainText('Switched off on Dec 1, 2026.')
  // what took its place is a project that they may not see
  await expect(note.locator('a')).toHaveCount(0)
  await expect(note).not.toContainText('Secret plans')
  await page.goto(`${specsPaths.project(team.orgSlug, 'SHOP')}/s/${target.spec.slug}`)
  await expect(note).toBeVisible()
  await page.goto(sharedPath(team.orgSlug))
  await expect(page.locator('[data-guest-project="SHOP"]').locator('[data-switched-off="2026-12-01"]')).toBeVisible()
  await expectNoSeriousViolations(page)
  expect(guest.refused).toEqual([])
})
