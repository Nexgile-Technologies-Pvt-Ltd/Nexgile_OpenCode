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
import { clientOf, createProject, expect, openShown, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'
import { editorContent, editorSpec, seedDocument } from './support/spec-editor.ts'
import { closeGuests, newAddress, newGuest, sharedPath, signedInNow } from './support/specs-guests.ts'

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

for (const [screens, isNew] of [['the screens of before', false], ['the new screens', true]] as const) {
  test(`${screens}: a guest Editor of one project: invited, writes in a document, sees nothing else of the organisation; extended with one press; ended, and their document closes`, async ({ browser, specsTeam }) => {
    // it opens about 45 pages, each of which takes Firefox 5 to 6 seconds on GitHub's machine
    test.setTimeout(480_000)
    const team = await specsTeam(browser, [])
    await setNewScreens(team, isNew)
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
}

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
