/**
 * SPC-16's Specs area on the local stack, in Chromium, Firefox and WebKit, with the helpers of
 * `support/specs-fixtures.ts` in a fresh organisation per test (the seeded "Acme Dev" is only read, and the file checks
 * that its projects are unchanged when it ends):
 *
 * - New project: "Nexgile Checkout" suggests `NC`, a taken key shows `key_taken`'s sentence before Create, and the
 *   project opens on its home with its creator as Owner.
 * - An owner adds a colleague as Editor on the Members tab; the colleague's open Specs home shows the project when the
 *   window gets the focus, without a reload, and they create "Dark mode toggle" (Requirements-First), which the list
 *   shows waiting for the requirements.md approval. A Commenter has no New spec, `POST …/specs` answers them 403, the
 *   Repositories tab is the not-found page and Members has no role control.
 * - "Invite someone" for an organisation admin, not an organisation editor; no Repositories tab for a Viewer.
 * - The last owner cannot step down (the sentence, nothing changes); with a second owner they can, and the tabs follow.
 * - Repositories: only the organisation's GitHub installation's, and the empty state with the Git settings link
 *   before there is one.
 * - The list shows only what `GET …/spec-projects` returns for the person, and switching organisation switches it
 *   without a reload and without the other organisation's names.
 * - Signed out, a project's address goes to sign-in and back; another organisation's project key is the not-found
 *   page, and no response of that page holds the project's name.
 * - `specs.*` inbox links: a comment opens its document with the thread, a work item its page, a bad slug the project.
 * - A double click on Create, and answers the test drops after the server got the request (then Retry), make one
 *   project; a 503 shows `specs.project.errors.unavailable` with Retry and keeps the form.
 * - Names and descriptions that are HTML show as text and open no dialog.
 * - The empty states, keyboard use (focus order, the New spec dialog's focus), axe on every page and no horizontal
 *   scroll at 360 px.
 * - ACC-1's product switch in the shell's header: from the Agents home to the Specs home in one click without a reload,
 *   the current product marked on every Specs page, the Agents page and a workspace's page, Tab order skip link,
 *   product name, Agents, Specs, both links at 360 px, Specs gone while `specs.enabled` is off for the organisation;
 *   and `/` returning to the product a new person last used.
 * - ACC-3's project home: a new project's prompt chips follow each role (`first_spec` goes with the first spec); a
 *   chip puts its prompt in the agent drawer and sends nothing; Enter in the home's box sends the question to a new chat
 *   (stored with the Specs page as its context), Shift+Enter is a new line. **Needs attention**: an approval asked of
 *   Mia is in her home and not in Victor's and leaves once she approves from its link; a suggestion shows for the
 *   people who may decide on it, not for its author or a Viewer. **Continue where you left off**: the last five things
 *   opened in this browser, newest first, a thing opened again on top, none in another browser, a deleted item gone
 *   after its link answered not found.
 * - ACC-4's **Get started** checklist: a new project's five open steps for people who may create specs and none for a
 *   Viewer (an Editor reads who connects a repository); a note added while the home is open checks the first step
 *   without a reload, a work item, written requirements and a coding agent's MCP call (a personal API token) theirs;
 *   each step's link opens the page that completes it and **New spec** its dialog; the home failing shows no
 *   checklist and Retry brings it. Collapsed stays collapsed after a reload; **Hide checklist** hides it for that
 *   person only, in their other tab too, and after a reload; **Show checklist** brings it back, the focus following;
 *   keyboard only, 320 px and axe.
 * - `@slow`: a project of 500 specs shows all 500 (`data-ready`) after the navigation, its times logged in every
 *   browser; `@perf`: in Chromium on the built app, within 1 s. Both need the stack's `SPECS_MAX_DOCUMENTS_PER_PROJECT`
 *   of 1600 (`infra/.env.example`: 500 specs of three documents and the project's 36 built-in skills, which count as
 *   documents too; SPC-01's default of 1000 documents holds 321 such specs) and skip, saying so, on a stack without it.
 */
import { randomBytes, randomUUID } from 'node:crypto'
import type { Browser, Page } from '@playwright/test'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { API_TOKEN_SCOPES, type NotificationItem, type SpecProjectListItem, type SpecsRole } from '@nexgile/platform-client'
import { SETTINGS_TABS_BY_ROLE } from '../../src/specs/__tests__/settings-tabs.ts'
import { groupsOf } from '../../src/specs/pages/settings-groups.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { setFlag } from '../support/admin.ts'
import { atProvider, pressOnProvider, recordOrg, signedInRequestContext, STAGING_DIR } from '../support/people.ts'
import { onDevelopmentServer } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { pressStep } from './support/document-actions.ts'
import { seedDocument } from './support/spec-editor.ts'
import { addProjectMember, clientOf, createProject, createSpec, documentCalled, expect, HAS_NEW_SCREENS, openInbox, openShown, openSpec, reloadShown, setNewScreens, specsPaths, test, type SpecsTeam, type SpecsTeamBuilder } from './support/specs-fixtures.ts'
import { homeSays, waitsAtHome, wayFromHome } from './support/waits.ts'
import { openPanel } from './support/side-panel.ts'
import { openFilters } from './support/own-bar.ts'

const hex = () => randomBytes(3).toString('hex')
const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })

const projectRows = (page: Page) => page.locator('[data-project-row]')
const projectRow = (page: Page, key: string) => page.locator(`[data-project-row="${key}"]`)
const notFoundHeading = (page: Page) => page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })
const memberRow = (page: Page, userId: string) => page.locator(`[data-settings-table="project-members"] tr[data-row-key="${userId}"]`)
/** The Repositories tab of somebody who may not connect any: who can, and nothing to connect one with. */
async function expectRepositoriesToRead(page: Page): Promise<void> {
  await expect(page.locator('[data-repositories-settings]')).toContainText(en('specs.project.repositories.whoManages'))
  await expect(page.locator('[data-repository-search], [data-connect-repository]')).toHaveCount(0)
}
/** The place of the features while there is none, what it says to whoever may write, and its button for the form. */
const noSpecs = HAS_NEW_SCREENS ? '[data-place-empty="specs"]' : '[data-specs-empty="specs"]'
const noSpecsYet = en(HAS_NEW_SCREENS ? 'specs.help.empty.requirements.heading' : 'specs.project.specs.emptyCreate')
const write = en(HAS_NEW_SCREENS ? 'specs.help.empty.requirements.write' : 'specs.project.specs.newSpec')
const newSpecDialog = (page: Page) => page.locator('[data-settings-dialog="new-spec"]')
/** `GET …/spec-projects/by-key/:key` answers 404 for a free key (the New project page's check), which browsers log. */
const KEY_CHECK = /\/api\/v1\/orgs\/[^/]+\/spec-projects\/by-key\//
const PROJECTS = (orgId: string) => (url: URL) => url.pathname === `/api/v1/orgs/${orgId}/spec-projects`

/** A mark in the page's window: still there later means the page was not reloaded. */
async function markPage(page: Page): Promise<void> {
  await page.evaluate(() => { (window as unknown as { __specsE2e?: string }).__specsE2e = 'same page' })
}
async function expectSamePage(page: Page): Promise<void> {
  expect(await page.evaluate(() => (window as unknown as { __specsE2e?: string }).__specsE2e), 'the page was not reloaded').toBe('same page')
}

/** What a Specs home lists: the keys of its rows, sorted. */
async function listedKeys(page: Page): Promise<string[]> {
  return (await projectRows(page).evaluateAll(rows => rows.map(r => r.getAttribute('data-project-row') ?? ''))).sort()
}

async function projectsOf(page: Page, orgId: string): Promise<SpecProjectListItem[]> {
  return (await platformClient(page.request).call('specs.projects.list', { params: { orgId }, query: { limit: 100 } })).items
}

/** No horizontal scroll: neither the document nor the shell's scrolling `main` is wider than its box. */
async function expectNoHorizontalScroll(page: Page, what: string): Promise<void> {
  const boxes = await page.evaluate(() => [document.documentElement, ...document.querySelectorAll('main')].map(e => ({ tag: e.tagName.toLowerCase(), scroll: e.scrollWidth, client: e.clientWidth })))
  for (const box of boxes) expect(box.scroll, `${what}: ${box.tag} is ${box.scroll} px wide in ${box.client} px`).toBeLessThanOrEqual(box.client)
}

/** Puts the focus at the start of the document, so the next Tab goes to the page's first control. */
async function focusDocumentStart(page: Page): Promise<void> {
  await page.evaluate(() => {
    document.body.setAttribute('tabindex', '-1')
    document.body.focus({ preventScroll: true })
    document.body.removeAttribute('tabindex')
  })
}

/**
 * Presses Tab (Shift+Tab with `back`) until `target` has the focus; fails after `max` presses. Returns where the focus
 * was on the way: `skip` (WEB-12's "Skip to main content", the first stop of every shell page), `header` (the shell's),
 * `tabs` (the project's, or the places of the menu), `action` (New project, New spec), `list` (a project or spec link), `nav` (another navigation:
 * the breadcrumb), `other`.
 */
async function tabTo(page: Page, target: string, options: { back?: boolean; max?: number } = {}): Promise<string[]> {
  const seen: string[] = []
  const max = options.max ?? 40
  for (let i = 0; i < max; i++) {
    await page.keyboard.press(options.back ? 'Shift+Tab' : 'Tab')
    const here = await page.evaluate((selector) => {
      const active = document.activeElement as HTMLElement | null
      if (!active || active === document.body) return { hit: false, what: 'body' }
      // The project's tabs sit in the page's own <header>; `header` is the shell's, outside <main>
      const what = active.matches('[data-skip-link]') ? 'skip'
        : active.matches('[data-project-tab], [data-place]') ? 'tabs'
        : active.matches('[data-new-spec], [data-new-project]') ? 'action'
          : active.matches('[data-spec-link], [data-project-link]') ? 'list'
            : active.closest('header') && !active.closest('main') ? 'header'
              : active.closest('nav') ? 'nav' : 'other'
      return { hit: active.matches(selector), what }
    }, target)
    seen.push(here.what)
    if (here.hit) return seen
  }
  throw new Error(`${target} never got the focus in ${max} presses of ${options.back ? 'Shift+Tab' : 'Tab'} (${seen.join(', ')})`)
}

/** Acme Dev's projects as its owner reads them: the file changes none of them. */
async function acmeDevProjects(): Promise<string> {
  const { request } = await signedInRequestContext('owner@acme.test')
  try {
    const client = platformClient(request)
    const { memberships } = await client.call('me.get', {})
    const acme = memberships.find(m => m.slug === 'acme-dev')
    if (!acme) throw new Error('owner@acme.test is not in acme-dev')
    const { items } = await client.call('specs.projects.list', { params: { orgId: acme.orgId }, query: { limit: 100 } })
    return JSON.stringify(items.map(p => [p.id, p.key, p.name, p.updatedAt, p.lastActivityAt, p.specsCount]).sort())
  } finally {
    await request.dispose()
  }
}

/**
 * The new screens (SHL-1) have a menu at the side with the project's name, the features on a page of their own, and the
 * person's role on the list of projects alone. The page itself says which it is: an open one follows the switch later.
 */
const projectName = (page: Page) => page.locator('h1[data-project-name], [data-project-switcher] .project-menu-name')
const featuresPlace = (page: Page) => page.locator('nav[data-project-menu] [data-place="specs"]')

/** From the project's home to its features, which are on it without the new screens. */
async function showFeatures(page: Page): Promise<void> {
  const features = page.locator('[data-spec-list-section]')
  await expect(features.or(featuresPlace(page)).first()).toBeVisible()
  if (!(await features.isVisible())) await featuresPlace(page).click()
  await expect(features).toBeVisible()
}

async function expectRole(page: Page, key: string, role: SpecsRole): Promise<void> {
  await expect(page.locator(`[data-project-page="${key}"]`)).toBeVisible()
  // the frame is there before the project is read: only then it is clear which screens these are
  await expect(featuresPlace(page).or(page.locator(`[data-project-page="${key}"] [data-role]`)).first()).toBeVisible()
  if (await featuresPlace(page).isVisible()) await expect(page.locator(`[data-project-page="${key}"] [data-role]`)).toHaveCount(0)
  else await expect(page.locator(`[data-project-page="${key}"] [data-role]`).first()).toHaveAttribute('data-role', role)
}

/** Back to every project. */
async function leaveProject(page: Page): Promise<void> {
  if (await featuresPlace(page).isVisible()) {
    await page.locator('[data-project-switcher]').click()
    await page.locator('[data-all-projects]').click()
  } else await page.getByRole('navigation', { name: en('specs.project.breadcrumb') }).getByRole('link', { name: en('specs.project.home.listLabel') }).click()
}

let acmeBefore: string | null = null
test.beforeAll(async () => {
  if (!STAGING_DIR()) acmeBefore = await acmeDevProjects()
})
test.afterAll(async () => {
  if (acmeBefore !== null) expect(await acmeDevProjects(), 'Acme Dev\'s projects after the Specs journeys').toBe(acmeBefore)
})

/** The settings page shows the role's tabs, in the order of its groups (Test accounts too: `specs.tests` is on, as on the stack). */
const expectSettingsTabs = (page: Page, role: SpecsRole) =>
  expect.poll(() => page.locator('[data-settings-tab]').evaluateAll((tabs) => tabs.map((tab) => tab.getAttribute('data-settings-tab')))).toEqual(groupsOf(SETTINGS_TABS_BY_ROLE[role]).flatMap((group) => group.tabs))

test('New project: "Nexgile Checkout" suggests NC, a taken key is named before Create, and the project opens with its creator as Owner @smoke', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(KEY_CHECK)
  const team = await specsTeam(browser, [])
  await createProject(team, { name: 'Taken key', key: 'TK' })
  const posts: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && PROJECTS(team.orgId)(new URL(request.url()))) posts.push(request.headers()['idempotency-key'] ?? '')
  })

  await page.goto(specsPaths.home(team.orgSlug))
  await expect(projectRow(page, 'TK')).toBeVisible()
  await page.getByRole('button', { name: en('specs.project.home.newProject') }).click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.newProject(team.orgSlug)}`)
  const name = page.getByLabel(en('specs.project.form.name'), { exact: true })
  const key = page.getByLabel(en('specs.project.form.key'), { exact: true })
  await name.fill('Nexgile Checkout')
  await expect(key).toHaveValue('NC')
  await expect(page.locator('[data-key-check]')).toHaveAttribute('data-key-check', 'free')

  // A key another project uses: the sentence shows while typing, before anything is sent
  await key.fill('TK')
  await expect(page.locator('[data-key-check]')).toHaveAttribute('data-key-check', 'taken')
  await expect(page.getByText(en('specs.project.errors.keyTaken'))).toBeVisible()
  await expect(key).toHaveAttribute('aria-invalid', 'true')
  await expect(key).toHaveAccessibleDescription(new RegExp(escape(en('specs.project.errors.keyTaken'))))
  expect(posts, 'nothing is sent before Create').toEqual([])
  await expectNoSeriousViolations(page)

  await key.fill('NC')
  await expect(page.locator('[data-key-check]')).toHaveAttribute('data-key-check', 'free')
  await expect(page.getByText(en('specs.project.errors.keyTaken'))).toHaveCount(0)
  await page.getByRole('button', { name: en('specs.project.new.create') }).click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'NC')}`)
  await expect(projectName(page)).toHaveText('Nexgile Checkout')
  await expectRole(page, 'NC', 'owner')
  await showFeatures(page)
  if (HAS_NEW_SCREENS) await expect(page.locator('[data-place-empty="specs"]')).toContainText(en('specs.help.empty.requirements.heading'))
  else await expect(page.locator('[data-specs-empty="specs"]')).toContainText(en('specs.project.specs.emptyCreate'))
  expect(posts).toHaveLength(1)
  expect(posts[0], 'Create sends an Idempotency-Key').toMatch(/^[0-9a-f-]{36}$/)

  const created = (await projectsOf(page, team.orgId)).find(p => p.key === 'NC')
  expect(created).toMatchObject({ name: 'Nexgile Checkout', myRole: 'owner', visibility: 'private', specsCount: 0 })
  await leaveProject(page)
  await expect(projectRow(page, 'NC')).toBeVisible()
  expect(await listedKeys(page)).toEqual(['NC', 'TK'])
  await expect(projectRow(page, 'NC').locator('[data-role]')).toHaveAttribute('data-role', 'owner')
  await expectNoSeriousViolations(page)
})

test('an owner adds a colleague as Editor: their open home shows it on focus without a reload and they create a spec; a Commenter gets no New spec and a 403', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }, { email: 'member@acme.test', orgRole: 'editor' }])
  const editor = team.people['editor@acme.test']!
  const commenter = team.people['member@acme.test']!
  const teamSpecs = `Team specs ${hex()}`
  const project = await createProject(team, { name: teamSpecs, key: 'TS' })

  // The colleague's Specs home is open (specsTeam signed them in there) and has nothing yet
  // specsTeam sets the run's screens after that: a page that is open follows within a minute, a loaded one at once
  await editor.page.reload()
  await expect(editor.page.locator('[data-specs-empty="projects"]')).toBeVisible()
  await markPage(editor.page)

  // The owner adds them on the Members tab
  await page.goto(specsPaths.settings(team.orgSlug, 'TS', 'members'))
  const add = page.locator('[data-add-member]')
  const person = add.getByRole('combobox', { name: en('specs.members.person') })
  await expect(person).toBeEnabled()
  await person.fill('editor@')
  await add.locator(`[data-person-option="${editor.userId}"]`).click()
  await add.getByLabel(en('specs.members.role'), { exact: true }).selectOption('editor')
  await add.getByRole('button', { name: en('specs.members.add'), exact: true }).click()
  await expect(memberRow(page, editor.userId)).toBeVisible()
  await expect(memberRow(page, editor.userId).locator('select[data-member-role]')).toHaveValue('editor')
  await expect(person, 'the next one can be typed at once').toBeFocused()
  await expectNoSeriousViolations(page)

  // Their page reads the list again when the window gets the focus
  await editor.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(projectRow(editor.page, 'TS')).toBeVisible({ timeout: 10_000 })
  await expect(projectRow(editor.page, 'TS').locator('[data-role]')).toHaveAttribute('data-role', 'editor')
  await expect(projectRow(editor.page, 'TS').getByText(teamSpecs)).toBeVisible()
  await expectSamePage(editor.page)

  // They create a feature spec, Requirements-First
  await projectRow(editor.page, 'TS').getByRole('link', { name: teamSpecs }).click()
  await showFeatures(editor.page)
  await expect(editor.page.locator(noSpecs)).toContainText(noSpecsYet)
  await editor.page.getByRole('button', { name: write }).click()
  const dialog = newSpecDialog(editor.page)
  await expect(dialog.getByLabel(en('specs.project.newSpec.name'), { exact: true })).toBeFocused()
  await dialog.getByLabel(en('specs.project.newSpec.name'), { exact: true }).fill('Dark mode toggle')
  await expect(dialog.getByRole('radiogroup', { name: en('specs.type.label') }).getByRole('radio', { name: new RegExp(`^${escape(en('specs.type.feature'))}`) })).toHaveAttribute('aria-checked', 'true')
  await dialog.getByRole('radio', { name: new RegExp(`^${escape(en('specs.flow.requirementsFirst'))}`) }).click()
  await dialog.getByRole('button', { name: en('specs.project.newSpec.create') }).click()
  await expect(editor.page).toHaveURL(`${stack.web}${specsPaths.spec(team.orgSlug, 'TS', 'dark-mode-toggle')}`)
  // exact: the document's own first line holds the name too, once it is there
  await expect(editor.page.getByRole('heading', { level: 1, name: 'Dark mode toggle', exact: true })).toBeVisible()
  const waiting = en('specs.project.phaseWaiting', { file: documentCalled('requirements') })
  expect(waiting).toBe(HAS_NEW_SCREENS ? 'Waiting for Requirements approval' : 'Waiting for requirements.md approval')
  // the page tells a document nobody wrote yet from one that waits for approval; the list below does not
  await expect(editor.page.locator('[data-workflow-status]')).toHaveText(en('specs.approvals.bar.starter', { file: documentCalled('requirements') }))
  await expect(editor.page.locator('[data-document-tab="requirements"]')).toHaveAttribute('aria-current', 'page')
  if (!HAS_NEW_SCREENS) await editor.page.locator('[data-breadcrumb-project]').click()
  await showFeatures(editor.page)
  const row = editor.page.locator('[data-spec-row="dark-mode-toggle"]')
  await expect(row.locator('[data-spec-phase]')).toHaveText(waiting)
  // the filter above the list calls it the same, and finds it by that
  await openFilters(editor.page)
  const phaseFilter = editor.page.locator('[data-filter="phase"]')
  await expect(phaseFilter.locator('option[value="requirements"]')).toHaveText(waiting)
  await phaseFilter.selectOption({ label: waiting })
  await expect(row).toBeVisible()
  await phaseFilter.selectOption('all')
  await expect(row.locator('[data-spec-type]')).toHaveAttribute('data-spec-type', 'feature')
  await expect(editor.page.locator('[data-spec-list][data-ready]')).toBeVisible()
  await expectSamePage(editor.page)
  await expectNoSeriousViolations(editor.page)

  // A Commenter: the list, no New spec, and the API refuses them
  await addProjectMember(team, project.id, commenter.email, 'commenter')
  await commenter.page.goto(specsPaths.project(team.orgSlug, 'TS'))
  await expectRole(commenter.page, 'TS', 'commenter')
  await showFeatures(commenter.page)
  await expect(commenter.page.locator('[data-spec-row="dark-mode-toggle"]')).toBeVisible()
  await expect(commenter.page.getByRole('button', { name: en('specs.project.specs.newSpec') })).toHaveCount(0)
  await expect(clientOf(team, commenter).call('specs.specs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'Not allowed', type: 'feature' } }))
    .rejects.toMatchObject({ status: 403 })
  await expectNoSeriousViolations(commenter.page)

  // Their settings: Repositories only tells which are connected, Members has no role control and no Remove
  await commenter.page.goto(specsPaths.settings(team.orgSlug, 'TS', 'repositories'))
  await expectRepositoriesToRead(commenter.page)
  await commenter.page.goto(specsPaths.settings(team.orgSlug, 'TS', 'members'))
  await expect(memberRow(commenter.page, editor.userId)).toBeVisible()
  await expectSettingsTabs(commenter.page, 'commenter')
  await expect(commenter.page.locator('select[data-member-role]')).toHaveCount(0)
  await expect(commenter.page.getByRole('button', { name: en('specs.members.remove') })).toHaveCount(0)
  await expect(commenter.page.locator('[data-add-member]')).toHaveCount(0)
  await expect(memberRow(commenter.page, editor.userId).locator('[data-member-role]')).toHaveAttribute('data-member-role', 'editor')
  await expectNoSeriousViolations(commenter.page)
})

test('settings follow each role: "Invite someone" for an organisation admin and not an editor; a Viewer reads Repositories and has no General', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [
    { email: 'admin@acme.test', orgRole: 'admin' },
    { email: 'editor@acme.test', orgRole: 'editor' },
    { email: 'viewer@acme.test', orgRole: 'viewer' },
  ])
  const project = await createProject(team, { name: `Roles ${hex()}`, key: 'RL' })
  await addProjectMember(team, project.id, 'editor@acme.test', 'admin')
  await addProjectMember(team, project.id, 'viewer@acme.test', 'viewer')
  const admin = team.people['admin@acme.test']!
  const editor = team.people['editor@acme.test']!
  const viewer = team.people['viewer@acme.test']!

  // An organisation admin acts as Admin: role controls without the Owner role, and the organisation's invite link
  await admin.page.goto(specsPaths.settings(team.orgSlug, 'RL', 'members'))
  await expect(admin.page.locator('[data-invite-link]')).toHaveAttribute('href', `/o/${team.orgSlug}/settings/members#invite`)
  await expect(admin.page.locator('[data-invite-link]')).toHaveText(en('specs.members.invite'))
  const viewerRole = memberRow(admin.page, viewer.userId).locator('select[data-member-role]')
  await expect(viewerRole).toHaveValue('viewer')
  expect(await viewerRole.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))).toEqual(['admin', 'editor', 'commenter', 'viewer'])
  await expect(memberRow(admin.page, team.owner.userId).locator('select[data-member-role]')).toHaveCount(0)
  // SPC-12 added Pull requests for whoever manages the project or its repositories
  await expectSettingsTabs(admin.page, 'admin')
  await expectNoSeriousViolations(admin.page)

  // An organisation editor who is the project's Admin manages its members, but has no invite link
  await editor.page.goto(specsPaths.settings(team.orgSlug, 'RL', 'members'))
  await expect(memberRow(editor.page, viewer.userId).locator('select[data-member-role]')).toBeVisible()
  await expect(editor.page.locator('[data-add-member]')).toBeVisible()
  await expect(editor.page.locator('[data-invite-link]')).toHaveCount(0)

  // A Viewer: everything read only, and General is the not-found page
  await viewer.page.goto(specsPaths.settings(team.orgSlug, 'RL'))
  await expect(viewer.page).toHaveURL(`${stack.web}${specsPaths.settings(team.orgSlug, 'RL', 'members')}`)
  await expectSettingsTabs(viewer.page, 'viewer')
  await expect(viewer.page.locator('select[data-member-role]')).toHaveCount(0)
  await expect(viewer.page.locator('[data-invite-link]')).toHaveCount(0)
  await viewer.page.goto(specsPaths.settings(team.orgSlug, 'RL', 'repositories'))
  await expectRepositoriesToRead(viewer.page)
  await expectNoSeriousViolations(viewer.page)
  await viewer.page.goto(specsPaths.settings(team.orgSlug, 'RL', 'general'))
  await expect(viewer.page.locator('[data-closed-to-role="managers"]')).toBeVisible()
  await expect(viewer.page.locator('[data-general-settings]')).toHaveCount(0)
  await expectNoSeriousViolations(viewer.page)
})

/** SPJ-2: the Archived section of a Specs home, and one archived project's row in it. */
const archivedSection = (page: Page) => page.locator('[data-archived-projects]')
const archivedRow = (page: Page, key: string) => page.locator(`[data-archived-project="${key}"]`)

test('SPJ-2: an owner archives "Gap check" after confirming, it leaves the home for Archived with its deletion date, and Restore brings it back with its specs and members; an Editor and a project Admin have no Archive and get 403', async ({ page, browser, specsTeam, consoleGuard }) => {
  test.setTimeout(240_000) // four people open a dozen pages
  // the refusals below are 403s, and the archived project's address a 404, which browsers log
  consoleGuard.allow(/status of (403|404)/)
  const team = await specsTeam(browser, [
    { email: 'admin@acme.test', orgRole: 'admin' },
    { email: 'editor@acme.test', orgRole: 'editor' },
    { email: 'member@acme.test', orgRole: 'editor' },
  ])
  const orgAdmin = team.people['admin@acme.test']!
  const editor = team.people['editor@acme.test']!
  const projectAdmin = team.people['member@acme.test']!
  const project = await createProject(team, { name: 'Gap check', key: 'GC', description: 'Checked by the gap analysis' })
  await createSpec(team, project.id, { name: 'Login flow', type: 'feature' })
  await addProjectMember(team, project.id, editor.email, 'editor')
  await addProjectMember(team, project.id, projectAdmin.email, 'admin')

  // An Editor: no General tab (its address says who opens it), and the route answers 403
  await editor.page.goto(specsPaths.settings(team.orgSlug, 'GC', 'general'))
  await expect(editor.page.locator('[data-closed-to-role="managers"]')).toBeVisible()
  await expect(editor.page.locator('[data-general-settings], [data-archive-project]')).toHaveCount(0)
  await expect(clientOf(team, editor).call('specs.projects.delete', { params: { orgId: team.orgId, projectId: project.id } })).rejects.toMatchObject({ status: 403 })
  // A project Admin (an organisation editor): General, but no Archive section, and 403
  await projectAdmin.page.goto(specsPaths.settings(team.orgSlug, 'GC', 'general'))
  await expect(projectAdmin.page.locator('[data-general-settings]')).toBeVisible()
  await expect(projectAdmin.page.locator('[data-archive-project]')).toHaveCount(0)
  await expect(clientOf(team, projectAdmin).call('specs.projects.delete', { params: { orgId: team.orgId, projectId: project.id } })).rejects.toMatchObject({ status: 403 })
  // An organisation admin without a project role sees the section (they may archive any project)
  await orgAdmin.page.goto(specsPaths.settings(team.orgSlug, 'GC', 'general'))
  await expect(orgAdmin.page.getByRole('button', { name: en('specs.project.archive.button') })).toBeVisible()

  // The others' pages stand on the project when it is archived, and ask for it once more
  for (const person of [orgAdmin, editor, projectAdmin]) person.consoleGuard.allow(/status of 404/)
  // The owner: Archive project opens a confirmation that names the project and the date; Cancel changes nothing
  await page.goto(specsPaths.settings(team.orgSlug, 'GC', 'general'))
  const section = page.locator('[data-archive-project]')
  await expect(section.getByRole('heading', { name: en('specs.project.archive.title') })).toBeVisible()
  await section.getByRole('button', { name: en('specs.project.archive.button') }).click()
  const dialog = page.locator('[data-settings-dialog="archive-project"]')
  await expect(dialog.getByRole('heading', { name: en('specs.project.archive.confirmTitle', { name: 'Gap check' }) })).toBeVisible()
  await expect(dialog).toContainText('Gap check leaves the Specs home for everyone who can see it. It can be restored until ')
  await expectNoSeriousViolations(page)
  await shot(page, 'spj2-archive-dialog')
  await dialog.getByRole('button', { name: en('cloud.common.cancel') }).click()
  await expect(dialog).toHaveCount(0)
  await expect(section.getByRole('button', { name: en('specs.project.archive.button') })).toBeFocused()
  expect((await projectsOf(page, team.orgId)).map(p => p.key)).toContain('GC')

  // Confirmed: one DELETE, then the Specs home with the notice; the project is under Archived with its date
  const deletes: string[] = []
  page.on('request', request => { if (request.method() === 'DELETE' && request.url().includes(`/spec-projects/${project.id}`)) deletes.push(request.url()) })
  await section.getByRole('button', { name: en('specs.project.archive.button') }).click()
  await dialog.getByRole('button', { name: en('specs.project.archive.button') }).dblclick()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.home(team.orgSlug)}`)
  expect(deletes).toHaveLength(1)
  await expect(page.locator('[data-home-notice]')).toContainText('Gap check was archived. It can be restored until ')
  await expect(projectRow(page, 'GC')).toHaveCount(0)
  const row = archivedRow(page, 'GC')
  await expect(row).toBeVisible()
  await expect(archivedSection(page).getByRole('heading', { level: 2, name: en('specs.project.archived.title') })).toBeVisible()
  const [archived] = (await clientOf(team).call('specs.projects.listArchived', { params: { orgId: team.orgId }, query: { limit: 100 } })).items
  expect(archived).toMatchObject({ key: 'GC', name: 'Gap check', specsCount: 1 })
  expect(Date.parse(archived!.purgeAfter) - Date.parse(archived!.archivedAt)).toBe(30 * 86_400_000)
  await expect(row.locator('time')).toHaveAttribute('datetime', archived!.purgeAfter)
  await expect(row.locator('time')).toContainText(/^Scheduled for deletion on /)
  await expect(row).toContainText('1 spec')
  await expectNoSeriousViolations(page)
  await shot(page, 'spj2-archived-on-home')
  // the notice is shown once: the home read again has none
  await page.reload()
  await expect(archivedRow(page, 'GC')).toBeVisible()
  await expect(page.locator('[data-home-notice]')).toHaveText('')

  // Nobody can open it now; its key stays taken
  await page.goto(specsPaths.project(team.orgSlug, 'GC'))
  await expect(notFoundHeading(page)).toBeVisible()
  await expect(clientOf(team).call('specs.projects.create', { params: { orgId: team.orgId }, body: { name: 'Same key', key: 'GC', visibility: 'private' } })).rejects.toMatchObject({ status: 409 })

  // Who sees it under Archived: the organisation admin, not the Editor nor the project Admin (and they cannot restore it)
  await orgAdmin.page.goto(specsPaths.home(team.orgSlug))
  await expect(archivedRow(orgAdmin.page, 'GC')).toBeVisible()
  for (const person of [editor, projectAdmin]) {
    await person.page.goto(specsPaths.home(team.orgSlug))
    await expect(person.page.locator('[data-specs-home]')).toBeVisible()
    await expect(person.page.locator('[data-specs-empty="projects"], [data-projects-list]').first()).toBeVisible()
    await expect(archivedSection(person.page)).toHaveCount(0)
    await expect(clientOf(team, person).call('specs.projects.restore', { params: { orgId: team.orgId, projectId: project.id } })).rejects.toMatchObject({ status: 403 })
  }

  // Restore: one request, the row leaves Archived, the notice takes the focus, and the project is back in the list
  await page.goto(specsPaths.home(team.orgSlug))
  const restores: string[] = []
  page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith(`/spec-projects/${project.id}/restore`)) restores.push(request.url()) })
  await archivedRow(page, 'GC').getByRole('button', { name: en('specs.project.archived.restoreOf', { name: 'Gap check' }) }).dblclick()
  await expect(page.locator('[data-home-notice]')).toContainText(en('specs.project.archived.restored', { name: 'Gap check' }))
  await expect(page.locator('[data-home-notice] > div')).toBeFocused()
  expect(restores).toHaveLength(1)
  await expect(archivedSection(page)).toHaveCount(0)
  await expect(projectRow(page, 'GC')).toBeVisible()
  await expect(projectRow(page, 'GC').locator('[data-specs-count]')).toHaveAttribute('data-specs-count', '1')
  await expectNoSeriousViolations(page)
  // with its specs, members and settings
  await projectRow(page, 'GC').getByRole('link', { name: 'Gap check' }).click()
  await showFeatures(page)
  await expect(page.locator('[data-spec-row="login-flow"]')).toBeVisible()
  const members = (await clientOf(team).call('specs.members.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })).items
  expect(Object.fromEntries(members.map(m => [m.userId, m.role]))).toEqual({ [team.owner.userId]: 'owner', [editor.userId]: 'editor', [projectAdmin.userId]: 'admin' })
  expect(await clientOf(team).call('specs.projects.get', { params: { orgId: team.orgId, projectId: project.id } })).toMatchObject({ name: 'Gap check', description: 'Checked by the gap analysis', key: 'GC', visibility: 'private' })
  await editor.page.goto(specsPaths.project(team.orgSlug, 'GC'))
  await showFeatures(editor.page)
  await expect(editor.page.locator('[data-spec-row="login-flow"]')).toBeVisible()
})

test('SPJ-2: Restore of a project restored elsewhere, or past its date, says so and leaves the list; a refusal stays under its row; Archived fits 360 px', async ({ page, specsTeam, browser, consoleGuard }) => {
  // the 409, 404 and 422 answers below are logged by the browser
  consoleGuard.allow(/status of (409|404|422)/)
  const team = await specsTeam(browser, [])
  const a = await createProject(team, { name: 'Restored elsewhere', key: 'RE' })
  const b = await createProject(team, { name: 'Past its date', key: 'PD' })
  const c = await createProject(team, { name: 'At the limit', key: 'AL' })
  for (const p of [a, b, c]) await clientOf(team).call('specs.projects.delete', { params: { orgId: team.orgId, projectId: p.id } })
  await page.goto(specsPaths.home(team.orgSlug))
  for (const key of ['RE', 'PD', 'AL']) await expect(archivedRow(page, key)).toBeVisible()

  // Restored in another tab meanwhile: 409 not_archived, the row leaves and the project is listed
  await clientOf(team).call('specs.projects.restore', { params: { orgId: team.orgId, projectId: a.id } })
  await archivedRow(page, 'RE').getByRole('button', { name: en('specs.project.archived.restoreOf', { name: 'Restored elsewhere' }) }).click()
  await expect(page.locator('[data-home-notice]')).toContainText(en('specs.project.errors.notArchived'))
  await expect(archivedRow(page, 'RE')).toHaveCount(0)
  await expect(projectRow(page, 'RE')).toBeVisible()

  // Past its date (the server answers 404): the row leaves with the sentence
  await page.route(`**/spec-projects/${b.id}/restore`, route => route.fulfill({ status: 404, contentType: 'application/json', body: JSON.stringify({ error: { code: 'not_found', message: 'Not found.', requestId: 'req_e2e' } }) }))
  await archivedRow(page, 'PD').getByRole('button', { name: en('specs.project.archived.restoreOf', { name: 'Past its date' }) }).click()
  await expect(page.locator('[data-home-notice]')).toContainText(en('specs.project.archived.gone', { name: 'Past its date' }))
  await expect(archivedRow(page, 'PD')).toHaveCount(0)

  // The project limit (422): the sentence under its own row, the row stays, the button works again
  await page.route(`**/spec-projects/${c.id}/restore`, route => route.fulfill({ status: 422, contentType: 'application/json', body: JSON.stringify({ error: { code: 'limit_reached', message: 'The limit.', requestId: 'req_e2e', details: { limit: 'projects_per_org', max: 1 } } }) }))
  await archivedRow(page, 'AL').getByRole('button', { name: en('specs.project.archived.restoreOf', { name: 'At the limit' }) }).click()
  await expect(archivedRow(page, 'AL')).toContainText(en('specs.refusals.limits.projects', { max: 1 }))
  await expect(archivedRow(page, 'AL').getByRole('button', { name: en('specs.project.archived.restoreOf', { name: 'At the limit' }) })).toBeEnabled()
  await page.unroute(`**/spec-projects/${c.id}/restore`)

  // At 360 px: no horizontal scroll, axe passes, the button is reachable with the keyboard
  await page.setViewportSize({ width: 360, height: 800 })
  await expectNoHorizontalScroll(page, 'the Specs home with Archived')
  await expectNoSeriousViolations(page)
  await focusDocumentStart(page)
  for (let i = 0; i < 40; i++) {
    await page.keyboard.press('Tab')
    if (await page.evaluate(() => document.activeElement?.getAttribute('data-restore-project') === 'AL')) break
  }
  await expect(archivedRow(page, 'AL').getByRole('button')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-home-notice]')).toContainText(en('specs.project.archived.restored', { name: 'At the limit' }))
  await expect(projectRow(page, 'AL')).toBeVisible()
})

test('the last owner cannot step down: the sentence shows and nothing changes; with a second owner they can, and stay Admin as the organisation\'s owner', async ({ page, browser, specsTeam, consoleGuard }) => {
  // The refusal is a 409, which browsers log
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }])
  const project = await createProject(team, { name: `Owners ${hex()}`, key: 'OW' })
  await addProjectMember(team, project.id, 'editor@acme.test', 'editor')
  await page.goto(specsPaths.settings(team.orgSlug, 'OW', 'members'))
  const mine = memberRow(page, team.owner.userId).locator('select[data-member-role]')
  await expect(mine).toHaveValue('owner')

  await mine.selectOption('editor')
  await expect(page.getByText(en('specs.project.errors.lastOwner'))).toBeVisible()
  expect(en('specs.project.errors.lastOwner')).toContain('A project needs at least one owner.')
  await expect(mine).toHaveValue('owner')
  const client = clientOf(team)
  const members = async () => Object.fromEntries((await client.call('specs.members.list', { params: { orgId: team.orgId, projectId: project.id }, query: { limit: 100 } })).items.map(m => [m.userId, m.role]))
  expect(await members()).toEqual({ [team.owner.userId]: 'owner', [team.people['editor@acme.test']!.userId]: 'editor' })
  await expectNoSeriousViolations(page)

  // A second owner, then stepping down works: the person is an Editor and the tabs and controls follow
  const theirs = memberRow(page, team.people['editor@acme.test']!.userId).locator('select[data-member-role]')
  await theirs.selectOption('owner')
  await expect(theirs).toHaveValue('owner')
  await expect(page.getByText(en('specs.project.errors.lastOwner'))).toHaveCount(0)
  expect((await members())[team.people['editor@acme.test']!.userId]).toBe('owner')
  // Stepping down: their project role is Editor, but as the organisation's owner they act as Admin (docs/specs/roles.md),
  // so the page reads the project again and shows Admin, without the Owner role and without a control on the new owner
  await mine.selectOption('editor')
  await expect(memberRow(page, team.people['editor@acme.test']!.userId).locator('select[data-member-role]')).toHaveCount(0)
  await expectRole(page, 'OW', 'admin')
  await expect(mine).toHaveValue('editor')
  expect(await mine.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value))).toEqual(['admin', 'editor', 'commenter', 'viewer'])
  await expectSettingsTabs(page, 'admin')
  expect(await members()).toEqual({ [team.owner.userId]: 'editor', [team.people['editor@acme.test']!.userId]: 'owner' })
  const detail = await client.call('specs.projects.getByKey', { params: { orgId: team.orgId, key: 'OW' } })
  expect(detail.myRole).toBe('admin')
})

test('Repositories: before a GitHub installation the empty state links to Git settings; then only the installation\'s repositories are offered', async ({ page, browser, specsTeam, fakeGithub }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: `Repositories ${hex()}`, key: 'RP' })
  await page.goto(specsPaths.settings(team.orgSlug, 'RP', 'repositories'))
  const empty = page.locator('[data-specs-empty="no-installation"]')
  await expect(empty).toContainText(en('specs.project.repositories.noInstallation'))
  await expect(empty.getByRole('link', { name: en('specs.project.repositories.connectGit') })).toHaveAttribute('href', `/o/${team.orgSlug}/settings/git`)
  await shot(page, 'empty-no-installation')
  await expectNoSeriousViolations(page)

  const installed = await fakeGithub.installApp(team.org)
  await page.reload()
  const select = page.getByLabel(en('specs.project.repositories.repository'), { exact: true })
  await expect(select).toBeEnabled()
  const offered = (await select.locator('option').evaluateAll(options => options.map(o => (o as HTMLOptionElement).value ? o.textContent ?? '' : ''))).filter(Boolean)
  expect(offered.sort()).toEqual(installed.repositories.map(r => r.fullName).sort())
  expect(offered.some(name => name.toLowerCase().startsWith('acme-dev/')), 'nothing of Acme Dev\'s installation').toBe(false)

  const helloWorld = installed.repositories.find(r => r.fullName.endsWith('/hello-world'))!
  await select.selectOption(helloWorld.id)
  await page.getByRole('button', { name: en('specs.project.repositories.connect'), exact: true }).click()
  // said where the person pressed the button, not only at the top of a long page
  await expect(page.getByText(en('specs.project.repositories.connected', { name: helloWorld.fullName }))).toBeInViewport()
  await expect(page.locator('[data-settings-table="project-repositories"] [data-repository-name]')).toHaveText([helloWorld.fullName])
  await expectNoSeriousViolations(page)
  // on a phone each folder reads on one line, below the name
  const wide = page.viewportSize()!
  await page.setViewportSize({ width: 390, height: 844 })
  const folders = page.locator('[data-repository-folders]:visible')
  await expect(folders).toHaveCount(1)
  expect((await folders.boundingBox())!.height, 'two folders, one line each').toBeLessThan(60)
  await page.setViewportSize(wide)

  // New spec offers the connected repository
  await page.goto(specsPaths.project(team.orgSlug, 'RP'))
  await showFeatures(page)
  await page.getByRole('button', { name: write }).click()
  const repository = newSpecDialog(page).getByLabel(en('specs.project.newSpec.repository'), { exact: true })
  await expect(repository.locator('option')).toHaveText([en('specs.project.newSpec.noRepository'), helloWorld.fullName])
})

test('the list is what the API returns for the person; switching organisation switches it without a reload or the other organisation\'s names', async ({ browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }])
  const editor = team.people['editor@acme.test']!
  const tag = hex()
  const names = { hidden: `Hidden ${tag}`, open: `Open ${tag}`, shared: `Shared ${tag}` }
  await createProject(team, { name: names.hidden, key: 'HD' })
  await createProject(team, { name: names.open, key: 'OP', visibility: 'organisation' })
  const shared = await createProject(team, { name: names.shared, key: 'SH' })
  await addProjectMember(team, shared.id, editor.email, 'viewer')

  await editor.page.reload()
  await expect(projectRow(editor.page, 'OP')).toBeVisible()
  await expect(projectRow(editor.page, 'SH')).toBeVisible()
  const api = (await projectsOf(editor.page, team.orgId)).map(p => p.key).sort()
  expect(api).toEqual(['OP', 'SH'])
  expect(await listedKeys(editor.page)).toEqual(api)
  await expect(editor.page.getByText(names.hidden)).toHaveCount(0)

  // To Acme Dev with the switcher: the Specs area of that organisation, and never a name of this one
  await markPage(editor.page)
  await editor.page.evaluate((watched) => {
    const w = window as unknown as { __specsLeaks: string[] }
    w.__specsLeaks = []
    new MutationObserver(() => {
      if (!location.pathname.startsWith('/o/acme-dev/')) return
      const text = document.body.textContent ?? ''
      for (const name of watched) if (text.includes(name)) w.__specsLeaks.push(name)
    }).observe(document.body, { subtree: true, childList: true, characterData: true })
  }, Object.values(names))
  await editor.page.locator('[data-org-switcher]').click()
  await editor.page.locator('[data-org-slug="acme-dev"]').click()
  await expect(editor.page).toHaveURL(`${stack.web}/o/acme-dev/specs`)
  await expect(projectRow(editor.page, 'NEX')).toBeVisible()
  await expect(projectRow(editor.page, 'NEX')).toContainText('Specs demo')
  for (const name of Object.values(names)) await expect(editor.page.getByText(name)).toHaveCount(0)
  expect(await editor.page.evaluate(() => (window as unknown as { __specsLeaks: string[] }).__specsLeaks)).toEqual([])
  await expectSamePage(editor.page)

  // And back, once the menu of the first switch has faded out (a click during its fade-out reopens nothing)
  await expect(editor.page.locator('[role="menu"]')).toHaveCount(0)
  await editor.page.locator('[data-org-switcher]').click()
  await editor.page.locator(`[data-org-slug="${team.orgSlug}"]`).click()
  await expect(editor.page).toHaveURL(`${stack.web}${specsPaths.home(team.orgSlug)}`)
  await expect(projectRow(editor.page, 'OP')).toBeVisible()
  expect(await listedKeys(editor.page)).toEqual(['OP', 'SH'])
  await expect(editor.page.getByText('Specs demo')).toHaveCount(0)
  await expectSamePage(editor.page)
  await expectNoSeriousViolations(editor.page)
})

test('signed out, a project\'s address goes to sign-in and back to it', async ({ page }) => {
  await page.goto('/o/acme-dev/specs/NEX')
  await expect(page).toHaveURL(`${stack.web}/sign-in?returnTo=${encodeURIComponent('/o/acme-dev/specs/NEX')}`)
  await page.getByRole('button', { name: en('web.signIn.continue') }).click()
  await atProvider(page)
  await pressOnProvider(page, page.getByRole('button', { name: /owner@acme\.test/ }))
  await expect(page).toHaveURL(`${stack.web}/o/acme-dev/specs/NEX`)
  // Acme Dev may have the new screens on, whatever this run says of its own teams
  await expect(projectName(page)).toHaveText('Specs demo')
  await showFeatures(page)
  await expect(page.locator('[data-spec-row="demo"]')).toBeVisible()
  await expectNoSeriousViolations(page)
})

test('another organisation\'s project key is the not-found page, and no response of that page holds the project\'s name', async ({ page, browser, specsTeam, signInAs, consoleGuard }) => {
  // The project's address answers 404 in the other organisation, which browsers log
  consoleGuard.allow(/status of 404/)
  const team = await specsTeam(browser, [])
  const secret = `Secret plan ${hex()}`
  await createProject(team, { name: secret, key: 'SQ', description: `${secret} description` })
  // Every page and API answer of the web origin (the notification stream never ends: not read)
  const bodies: Array<Promise<{ url: string; text: string }>> = []
  page.on('response', (response) => {
    const url = new URL(response.url())
    if (url.origin !== new URL(stack.web).origin || /\/stream(\?|$)/.test(url.pathname)) return
    if (!['document', 'fetch', 'xhr'].includes(response.request().resourceType())) return
    bodies.push(response.text().catch(() => '').then(text => ({ url: url.pathname, text })))
  })

  // Its owner, in Acme Dev (where they are owner too)
  await page.goto('/o/acme-dev/specs/SQ')
  await expect(notFoundHeading(page)).toBeVisible()
  await expect(page.getByText(secret)).toHaveCount(0)
  // A person of another organisation, at the project's own address
  await signInAs(page, 'member@globex.test', specsPaths.project(team.orgSlug, 'SQ'))
  await expect(notFoundHeading(page)).toBeVisible()
  await expect(page.getByText(secret)).toHaveCount(0)
  expect(await page.title()).not.toContain(secret)
  await expectNoSeriousViolations(page)

  const read = await Promise.all(bodies)
  expect(read.filter(b => b.url.includes('/spec-projects/by-key/SQ')).length, 'the pages asked for the key').toBeGreaterThan(0)
  expect(read.filter(b => b.text.includes(secret)).map(b => b.url), 'responses that hold the project\'s name').toEqual([])
})

test('specs inbox items: a comment opens its document with the thread, a work item its page, a bad spec slug the project home', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: `Inbox ${hex()}`, key: 'IN' })
  await createSpec(team, project.id, { name: 'Inbox target', type: 'feature' })
  // SPC-10's item page reads the item: IN-1 is real
  await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Inbox item' } })
  // SPC-04, SPC-05 and SPC-10 add the specs.* types to PLT-12's catalogue: until then the items come from the test
  const now = Date.now()
  const item = (n: number, type: string, payload: Record<string, unknown>): NotificationItem => ({
    id: randomUUID(),
    orgId: team.orgId,
    type,
    createdAt: new Date(now - n * 1000).toISOString(),
    // Read already: opening one sends nothing for an id the server does not know
    readAt: new Date(now).toISOString(),
    actor: null,
    resource: null,
    payload,
  })
  const items = [
    item(1, 'specs.comment.mentioned', { title: 'Mentioned in design', projectKey: 'IN', specSlug: 'inbox-target', documentKind: 'design', threadId: 'thread_e2e_1' }),
    item(2, 'specs.work_item.assigned', { title: 'Assigned IN-1', projectKey: 'IN', itemKey: 'IN-1' }),
    item(3, 'specs.suggestion.created', { title: 'Bad slug', projectKey: 'IN', specSlug: 'Not a slug!', documentKind: 'requirements' }),
  ]
  await page.route(/\/api\/v1\/me\/notifications\?/, async (route) => {
    const answer = await route.fetch()
    const body = (await answer.json()) as { items: NotificationItem[]; nextCursor: string | null }
    await route.fulfill({ response: answer, json: { ...body, items: [...items, ...body.items] } })
  })
  const link = (subject: string) => page.locator('[data-inbox-item]').filter({ has: page.locator('[data-inbox-subject]', { hasText: subject }) }).locator('[data-inbox-link]')
  const openNotices = async () => {
    await openInbox(page, team)
    await expect(link('Mentioned in design')).toBeVisible()
  }

  await openNotices()
  await expect(link('Mentioned in design')).toHaveAttribute('href', `${specsPaths.spec(team.orgSlug, 'IN', 'inbox-target', 'design')}?thread=thread_e2e_1`)
  await expect(link('Assigned IN-1')).toHaveAttribute('href', specsPaths.item(team.orgSlug, 'IN', 'IN-1'))
  await expect(link('Bad slug')).toHaveAttribute('href', specsPaths.project(team.orgSlug, 'IN'))
  await expectNoSeriousViolations(page)

  await link('Mentioned in design').click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.spec(team.orgSlug, 'IN', 'inbox-target', 'design')}?thread=thread_e2e_1`)
  await expect(page.locator('[data-document-tab="design"]')).toHaveAttribute('aria-current', 'page')
  await expect(page.locator('[data-spec-document="design"]')).toBeVisible()
  // SPC-05: a thread the document does not have opens nothing (its own journey is specs-comments.e2e.ts)
  await openPanel(page, 'comments')
  await expect(page.locator('[data-comment-thread-view]')).toHaveCount(0)

  await openNotices()
  await link('Assigned IN-1').click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.item(team.orgSlug, 'IN', 'IN-1')}`)
  await expect(page.locator('[data-work-item]')).toHaveAttribute('data-work-item', 'IN-1')

  await openNotices()
  await link('Bad slug').click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'IN')}`)
  await showFeatures(page)
  await expect(page.locator('[data-spec-row="inbox-target"]')).toBeVisible()
})

test('a double click on Create, and answers dropped after the server got them then Retry, each make one project', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(KEY_CHECK)
  const team = await specsTeam(browser, [])
  // The dropped answers: browsers log the failed request
  consoleGuard.allow(new RegExp(`/api/v1/orgs/${team.orgId}/spec-projects$`))
  const posts: string[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && PROJECTS(team.orgId)(new URL(request.url()))) posts.push(request.headers()['idempotency-key'] ?? '')
  })
  const name = page.getByLabel(en('specs.project.form.name'), { exact: true })
  const create = page.locator('[data-create-project]')

  await page.goto(specsPaths.newProject(team.orgSlug))
  await name.fill('Double click')
  await expect(page.getByLabel(en('specs.project.form.key'), { exact: true })).toHaveValue('DC')
  await create.dblclick()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'DC')}`)
  expect((await projectsOf(page, team.orgId)).filter(p => p.name === 'Double click')).toHaveLength(1)
  expect(new Set(posts).size, 'every request of the double click has the same Idempotency-Key').toBe(1)

  // Every answer dropped after the server got the request: the client's own retries, then the page's Retry
  posts.length = 0
  const reached: number[] = []
  let dropping = true
  await page.route(PROJECTS(team.orgId), async (route) => {
    if (route.request().method() !== 'POST' || !dropping) return route.fallback()
    const answer = await route.fetch()
    reached.push(answer.status())
    await route.abort('failed')
  })
  await page.goto(specsPaths.newProject(team.orgSlug))
  await name.fill('Dropped answer')
  await page.getByLabel(en('specs.project.form.description'), { exact: true }).fill('Kept while it fails')
  await create.click()
  await expect(page.locator('[data-specs-problem="specs.project.errors.offline"]')).toContainText(en('specs.project.errors.offline'))
  expect(reached.length, 'the server got every attempt').toBeGreaterThanOrEqual(1)
  expect(reached.every(status => status === 201 || status === 200)).toBe(true)
  await expect(name).toHaveValue('Dropped answer')
  await expect(page.getByLabel(en('specs.project.form.key'), { exact: true })).toHaveValue('DA')
  await expect(page.getByLabel(en('specs.project.form.description'), { exact: true })).toHaveValue('Kept while it fails')
  dropping = false
  await page.getByRole('button', { name: en('specs.project.retry') }).click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'DA')}`)
  expect(posts.length).toBe(reached.length + 1)
  expect(new Set(posts).size, 'the retries send the first Idempotency-Key again').toBe(1)
  const projects = await projectsOf(page, team.orgId)
  expect(projects.filter(p => p.name === 'Dropped answer')).toHaveLength(1)
  expect(projects.map(p => p.key).sort()).toEqual(['DA', 'DC'])
})

test('the API answering 503: the page says Specs are unavailable with Retry and keeps the form; Retry once it is back creates the project', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(KEY_CHECK)
  const team = await specsTeam(browser, [])
  consoleGuard.allow(new RegExp(`/api/v1/orgs/${team.orgId}/spec-projects$`))
  let down = true
  let refused = 0
  await page.route(PROJECTS(team.orgId), async (route) => {
    if (route.request().method() !== 'POST' || !down) return route.fallback()
    refused += 1
    await route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Down for the test', requestId: 'req_e2e_503' } }) })
  })
  await page.goto(specsPaths.newProject(team.orgSlug))
  await page.getByLabel(en('specs.project.form.name'), { exact: true }).fill('While it is down')
  await page.getByLabel(en('specs.project.form.key'), { exact: true }).fill('WD')
  await page.getByLabel(en('specs.project.form.description'), { exact: true }).fill('Typed before the outage')
  await page.getByRole('radio', { name: new RegExp(`^${escape(en('specs.project.form.visibilityOrganisation'))}`) }).check()
  await page.locator('[data-create-project]').click()

  const problem = page.locator('[data-specs-problem="specs.project.errors.unavailable"]')
  await expect(problem).toContainText(en('specs.project.errors.unavailable'))
  await expect(problem.getByRole('button', { name: en('specs.project.retry') })).toBeVisible()
  expect(refused, 'the client retried the 503 itself before giving up').toBeGreaterThanOrEqual(2)
  await expect(page.getByLabel(en('specs.project.form.name'), { exact: true })).toHaveValue('While it is down')
  await expect(page.getByLabel(en('specs.project.form.key'), { exact: true })).toHaveValue('WD')
  await expect(page.getByLabel(en('specs.project.form.description'), { exact: true })).toHaveValue('Typed before the outage')
  await expect(page.getByRole('radio', { name: new RegExp(`^${escape(en('specs.project.form.visibilityOrganisation'))}`) })).toBeChecked()
  await expectNoSeriousViolations(page)
  expect(await projectsOf(page, team.orgId)).toEqual([])

  down = false
  await problem.getByRole('button', { name: en('specs.project.retry') }).click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'WD')}`)
  expect((await projectsOf(page, team.orgId)).map(p => [p.key, p.name, p.description, p.visibility])).toEqual([['WD', 'While it is down', 'Typed before the outage', 'organisation']])
})

test('names and descriptions that are HTML show as text, and no dialog opens', async ({ page, browser, specsTeam }) => {
  const dialogs: string[] = []
  page.on('dialog', (dialog) => {
    dialogs.push(dialog.message())
    void dialog.dismiss()
  })
  const team = await specsTeam(browser, [])
  const name = '<img src=x onerror=alert(1)>'
  const description = '<script>alert(2)</script> and <b>not bold</b>'
  const project = await createProject(team, { name, key: 'XS', description })
  const spec = await createSpec(team, project.id, { name: '<img src=x onerror=alert(3)> spec', type: 'bugfix' })

  await page.goto(specsPaths.home(team.orgSlug))
  await expect(projectRow(page, 'XS').locator('[data-project-link]')).toHaveText(name)
  await expect(projectRow(page, 'XS')).toContainText(description)
  await page.goto(specsPaths.project(team.orgSlug, 'XS'))
  await expect(projectName(page)).toHaveText(name)
  await expect(page.locator('[data-project-description]')).toHaveText(description)
  await showFeatures(page)
  await expect(page.locator(`[data-spec-row="${spec.slug}"] [data-spec-link]`)).toHaveText(spec.title)
  await page.goto(specsPaths.settings(team.orgSlug, 'XS', 'general'))
  await expect(page.getByLabel(en('specs.project.form.name'), { exact: true })).toHaveValue(name)
  await openSpec(page, team, 'XS', spec.slug)
  // the page's title (the document's own "# Bugfix Document: …" is a heading of the editor below it)
  await expect(page.getByRole('heading', { level: 1, name: spec.title, exact: true })).toHaveText(spec.title)
  await expect(page.locator('[data-breadcrumb-project]').or(projectName(page))).toHaveText(name)
  // the document the spec started with holds the title too, as text (SPC-03's editor)
  await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-spec-editor-content] h1')).toHaveText(`Bugfix Document: ${spec.title}`)

  expect(await page.locator('img[src="x"]').count()).toBe(0)
  expect(await page.locator('b', { hasText: 'not bold' }).count()).toBe(0)
  expect(await page.evaluate(() => [...document.scripts].some(s => s.textContent?.includes('alert(')))).toBe(false)
  expect(dialogs).toEqual([])
})

for (const [screens, isNew] of [['the screens of before', false], ['the new screens', true]] as const) {
  test(`${screens}: project navigation stays visible during a slow page change and between work item views`, async ({ page, browser, specsTeam }) => {
    const team = await specsTeam(browser, [])
    await setNewScreens(team, isNew)
    const project = await createProject(team, { name: 'Navigation', key: 'NV' })
    // An empty Work page of the new screens says how to begin, and has no views to choose from
    await clientOf(team).call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'Weigh the parcels' } })
    await page.goto(specsPaths.project(team.orgSlug, project.key))
    const items = page.locator(isNew ? '[data-place="items"]' : '[data-project-tab="items"]')
    await expect(items).toBeVisible()
    await markPage(page)

    // Hold the project lookup so the loading state is observable even on fast machines.
    let release!: () => void
    const pending = new Promise<void>(resolve => { release = resolve })
    const lookup = '**/spec-projects/by-key/NV'
    await page.route(lookup, async route => {
      await pending
      await route.continue()
    })
    try {
      await Promise.all([page.waitForRequest(lookup), items.click()])
      await expect(page.locator('[data-project-page="NV"] [data-specs-skeleton]').first()).toBeVisible()
      if (isNew) await expect(page.getByRole('heading', { level: 1 })).toHaveText(en('specs.menu.place.work'))
      await expect(items).toHaveAttribute('aria-current', 'page')
      await expect(page.locator(isNew ? '[data-project-switcher]' : '[data-project-name]')).toContainText(project.name)
    } finally {
      release()
    }
    // The new screens change the view in one menu, those of before with a link for each
    await expect(page.locator(isNew ? '[data-view-select]' : '[data-view-kind="table"]')).toBeVisible()
    await page.unroute(lookup)
    const tabs = await page.locator(isNew ? 'nav[data-project-menu]' : '[data-project-tabs]').elementHandle()
    for (const kind of ['board', 'roadmap', 'table'] as const) {
      if (isNew) {
        await page.locator('[data-view-select]').click()
        await page.getByRole('menuitemradio', { name: en(kind === 'table' ? 'specs.views.builtIns.all' : `specs.views.builtIns.${kind}`), exact: true }).click()
        await expect(page.locator(`[data-views-kind="${kind}"]`)).toBeVisible()
      } else {
        const link = page.locator(`[data-view-kind="${kind}"]`)
        await link.click()
        await expect(link).toHaveAttribute('aria-current', 'page')
      }
      expect(await tabs.evaluate(node => node.isConnected)).toBe(true)
    }
    await expectSamePage(page)
  })
}

test('the empty states: no projects with and without the right to create, no specs, read only', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: 'viewer@acme.test', orgRole: 'viewer' }])
  const viewer = team.people['viewer@acme.test']!

  await page.goto(specsPaths.home(team.orgSlug))
  const ownerEmpty = page.locator('[data-specs-empty="projects"]')
  await expect(ownerEmpty).toContainText(en('specs.project.home.emptyCreate'))
  await expect(ownerEmpty.getByRole('button', { name: en('specs.project.home.newProject') })).toBeVisible()
  await shot(page, 'empty-projects-can-create')
  await expectNoSeriousViolations(page)

  const viewerEmpty = viewer.page.locator('[data-specs-empty="projects"]')
  await expect(viewerEmpty).toContainText(en('specs.project.home.emptyAskAdmin'))
  await expect(viewer.page.getByRole('button', { name: en('specs.project.home.newProject') })).toHaveCount(0)
  await shot(viewer.page, 'empty-projects-ask-admin')
  await expectNoSeriousViolations(viewer.page)
  await viewer.page.goto(specsPaths.newProject(team.orgSlug))
  await expect(viewer.page.getByText(en('specs.project.new.notAllowed'))).toBeVisible()
  await expect(viewer.page.locator('[data-create-project]')).toHaveCount(0)

  // An organisation-wide project: the owner may add specs, the organisation's viewer reads
  await createProject(team, { name: `Empty ${hex()}`, key: 'EM', visibility: 'organisation' })
  await page.goto(specsPaths.project(team.orgSlug, 'EM'))
  await showFeatures(page)
  const ownerSpecs = page.locator(noSpecs)
  await expect(ownerSpecs).toContainText(noSpecsYet)
  await expect(ownerSpecs.getByRole('button', { name: write })).toBeVisible()
  await shot(page, 'empty-specs-can-create')
  await expectNoSeriousViolations(page)

  await viewer.page.goto(specsPaths.project(team.orgSlug, 'EM'))
  await expectRole(viewer.page, 'EM', 'viewer')
  await showFeatures(viewer.page)
  await expect(viewer.page.locator(noSpecs)).toContainText(en(HAS_NEW_SCREENS ? 'specs.help.empty.who' : 'specs.project.specs.emptyReadOnly'))
  await expect(viewer.page.getByRole('button', { name: write })).toHaveCount(0)
  await shot(viewer.page, 'empty-specs-read-only')
  await expectNoSeriousViolations(viewer.page)
})

test('with the keyboard only: focus order header, tabs, main action, list; New spec\'s dialog takes the focus and gives it back', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(KEY_CHECK)
  const team = await specsTeam(browser, [])
  await page.goto(specsPaths.home(team.orgSlug))
  await expect(page.locator('[data-specs-empty="projects"]')).toBeVisible()

  // Home: the skip link comes first, then the header, then the page's own action
  await focusDocumentStart(page)
  const homeOrder = await tabTo(page, '[data-new-project]')
  expect(homeOrder.slice(0, 2), 'the first Tab is the skip link, the second in the header').toEqual(['skip', 'header'])
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${stack.web}${specsPaths.newProject(team.orgSlug)}`)
  await tabTo(page, 'input[name="name"]')
  await page.keyboard.type('Keyboard walk')
  await page.keyboard.press('Tab')
  await expect(page.getByLabel(en('specs.project.form.key'), { exact: true })).toBeFocused()
  await expect(page.getByLabel(en('specs.project.form.key'), { exact: true })).toHaveValue('KW')
  await expect(page.locator('[data-key-check]')).toHaveAttribute('data-key-check', 'free')
  await tabTo(page, '[data-create-project]')
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'KW')}`)

  // The project home with specs: the skip link, header, tabs, New spec, the list
  const orderOfHome = async () => {
    const project = (await projectsOf(page, team.orgId)).find(p => p.key === 'KW')!
    await createSpec(team, project.id, { name: 'First by API', type: 'feature' })
    await createSpec(team, project.id, { name: 'Second by API', type: 'bugfix' })
    await showFeatures(page)
    await page.reload()
    await expect(page.locator('[data-spec-list][data-ready]')).toBeVisible()
    await focusDocumentStart(page)
    // ACC-3's question box and chips and ACC-4's checklist come before New spec and the list
    const order = await tabTo(page, '[data-spec-link]', { max: 60 })
    const first = (what: string) => order.indexOf(what)
    expect(first('skip'), `focus order ${order.join(', ')}`).toBe(0)
    expect(first('header')).toBe(1)
    expect(first('tabs')).toBeGreaterThan(first('header'))
    expect(first('action')).toBeGreaterThan(first('tabs'))
    expect(first('list')).toBeGreaterThan(first('action'))
  }
  // New spec with the keyboard: the dialog's first field has the focus; Escape gives it back to New spec
  const dialogWithKeys = async () => {
    await page.keyboard.press('Enter')
    const dialog = newSpecDialog(page)
    await expect(dialog.getByLabel(en('specs.project.newSpec.name'), { exact: true })).toBeFocused()
    await expectNoSeriousViolations(page)
    const viewport = page.viewportSize()!
    await page.setViewportSize({ ...viewport, height: 320 })
    const header = dialog.locator('[data-dialog-header]')
    const body = dialog.locator('[data-dialog-body]')
    const footer = dialog.locator('[data-dialog-footer]')
    const headerTop = (await header.boundingBox())!.y
    const footerTop = (await footer.boundingBox())!.y
    expect(await body.evaluate(region => {
      region.scrollTop = region.scrollHeight
      return region.scrollTop
    })).toBeGreaterThan(0)
    expect((await header.boundingBox())!.y).toBeCloseTo(headerTop)
    expect((await footer.boundingBox())!.y).toBeCloseTo(footerTop)
    await expect(dialog.locator('[data-create-spec]')).toBeInViewport()
    await page.setViewportSize(viewport)
    await page.keyboard.press('Escape')
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-new-spec]')).toBeFocused()
    await page.keyboard.press('Enter')
    await expect(dialog.getByLabel(en('specs.project.newSpec.name'), { exact: true })).toBeFocused()
    await page.keyboard.type('Typed with keys')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${stack.web}${specsPaths.spec(team.orgSlug, 'KW', 'typed-with-keys')}`)
  }
  if (HAS_NEW_SCREENS) {
    // there the dialog belongs to the project without a spec, and "New change" beside the list opens its own page (specs-new-change)
    await showFeatures(page)
    await focusDocumentStart(page)
    await tabTo(page, '[data-new-spec]', { max: 60 })
    await dialogWithKeys()
    await page.goto(specsPaths.project(team.orgSlug, 'KW'))
    await orderOfHome()
    await tabTo(page, '[data-new-spec]', { back: true })
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(`${stack.web}${specsPaths.project(team.orgSlug, 'KW')}/new`)
    await page.goto(specsPaths.spec(team.orgSlug, 'KW', 'typed-with-keys'))
  }
  else {
    await orderOfHome()
    await tabTo(page, '[data-new-spec]', { back: true })
    await dialogWithKeys()
  }

  // The spec's steps, after the project's own tabs, which are many (until the page is there, Tab goes round the header)
  await expect(page.locator('[data-document-tab="design"]')).toBeVisible()
  const toDesign = await tabTo(page, '[data-document-tab="design"]', { max: 60 })
  expect(toDesign.lastIndexOf('tabs'), `focus order ${toDesign.join(', ')}`).toBeLessThan(toDesign.length - 1)
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(`${stack.web}${specsPaths.spec(team.orgSlug, 'KW', 'typed-with-keys', 'design')}`)
  await expect(page.locator('[data-document-tab="design"]')).toHaveAttribute('aria-current', 'page')
  await expectNoSeriousViolations(page)
})

/** ACC-3: an AI connection of the organisation's, which questions to the agent need (the scripted model answers). */
async function shareConnection(team: SpecsTeam, model: { baseUrl: string; model: string }): Promise<void> {
  const client = clientOf(team)
  await client.call('ai.connections.create', {
    params: { orgId: team.orgId },
    body: { slug: 'scripted', name: 'Scripted model', presetId: 'custom', providerType: 'pi_compat', baseUrl: model.baseUrl, models: [model.model], defaultModel: model.model, apiKey: 'e2e-fake-model-key', workspaceScope: 'all' },
  })
  const { policy } = await client.call('ai.policy.get', { params: { orgId: team.orgId } })
  await client.call('ai.policy.put', {
    params: { orgId: team.orgId },
    body: {
      expectedVersion: policy.version,
      allowedModels: policy.allowedModels,
      allowedMcpServers: policy.allowedMcpServers,
      defaultPermissionMode: policy.defaultPermissionMode,
      allowWorkspaceConnections: policy.allowWorkspaceConnections,
      defaultConnectionSlug: 'scripted',
    },
  })
}

/** ACC-3: the home once its answer is in (what `openShown` and `reloadShown` wait for). */
const homeAnswered = (page: Page) => homeSays(page)

/** ACC-3: the home's prompt chips, once its answer is in. */
async function homeChips(page: Page): Promise<string[]> {
  await expect(homeAnswered(page)).toBeVisible()
  return page.locator('[data-home-prompt]').evaluateAll(els => els.map(e => e.getAttribute('data-home-prompt') ?? ''))
}

const homeDrawer = (page: Page) => page.locator('[data-agent-drawer]')
const ACC3_REQUIREMENTS = ['# Requirements Document', '', '## Introduction', '', 'Sign-in links let people in without a password.', '', '## Requirements', '', '### Requirement 1', '', '**User Story:** As a person, I want a sign-in link, so that I can sign in.', '', '#### Acceptance Criteria', '', '1. WHEN the link is older than 15 minutes THEN the system SHALL refuse it', ''].join('\n')

test('ACC-3: a new project\'s chips follow each role; a chip fills the agent drawer and sends nothing; Enter in the home\'s box sends the question to a new chat', async ({ page, browser, specsTeam, scriptedModel }) => {
  const EDITOR = 'editor@acme.test'
  const VIEWER = 'viewer@acme.test'
  const model = await scriptedModel(() => ({ content: 'Start with the sign-in spec.' }), { reply: 'ok' })
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  await shareConnection(team, model)
  const project = await createProject(team, { name: 'Home start', key: 'HS' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const home = specsPaths.project(team.orgSlug, 'HS')
  const chats = async () => (await clientOf(team).call('specs.agentChats.list', { params: { orgId: team.orgId, projectId: project.id }, query: {} })).items

  // the chips each role may act on
  // through openShown and reloadShown: the CI machine's Docker networks can cut a load short (support/load.ts)
  await openShown(page, team, home, homeAnswered(page))
  expect(await homeChips(page)).toEqual(['write_product_overview', 'first_spec', 'connect_repository'])
  const editor = team.people[EDITOR]!.page
  await openShown(editor, team, home, homeAnswered(editor))
  expect(await homeChips(editor)).toEqual(['write_product_overview', 'first_spec'])
  const viewer = team.people[VIEWER]!.page
  await openShown(viewer, team, home, homeAnswered(viewer))
  expect(await homeChips(viewer)).toEqual([])
  await expect(viewer.locator('[data-home-question]')).toBeVisible()
  await expect(page.locator('[data-home-prompt="connect_repository"]')).toHaveAttribute('href', specsPaths.settings(team.orgSlug, 'HS', 'repositories'))
  await expectNoSeriousViolations(page)

  // a chip: its prompt in the drawer's box, the focus there, nothing sent; Escape gives the focus back to the chip
  const chip = page.locator('[data-home-prompt="first_spec"]')
  await chip.click()
  await expect(homeDrawer(page)).toBeVisible()
  const drawerBox = homeDrawer(page).locator('[data-chat-question]')
  await expect(drawerBox).toBeFocused()
  await expect(drawerBox).toHaveValue(en('specs.project.prompts.firstSpecPrompt'))
  expect(await chats()).toHaveLength(0)
  await page.keyboard.press('Escape')
  await expect(homeDrawer(page)).toHaveCount(0)
  await expect(chip).toBeFocused()

  // Shift+Enter is a new line; Enter sends the question to a new chat, with the Specs page as its context (the new home is the project itself, and names no page)
  const box = page.locator('[data-home-question]')
  await box.click()
  await page.keyboard.type('What should we build first?')
  await page.keyboard.press('Shift+Enter')
  await page.keyboard.type('We sell tickets.')
  await expect(box).toHaveValue('What should we build first?\nWe sell tickets.')
  expect(await chats()).toHaveLength(0)
  // pressed twice at once (a key held down): one question, one chat
  await page.evaluate(() => {
    const box = document.querySelector('[data-home-question]')!
    for (let i = 0; i < 2; i++) box.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true }))
  })
  await expect(homeDrawer(page)).toBeVisible()
  await expect.poll(async () => (await chats()).length).toBe(1)
  const [chat] = await chats()
  // the chat is made first, then the question is sent to it
  const asked = async () => (await clientOf(team).call('specs.agentChats.get', { params: { orgId: team.orgId, chatId: chat!.id } })).messages.filter(m => m.role === 'person').map(m => ({ text: m.text, context: m.context }))
  await expect.poll(asked).toEqual([{ text: 'What should we build first?\nWe sell tickets.', context: HAS_NEW_SCREENS ? null : { kind: 'page', page: 'specs' } }])
  await expect(homeDrawer(page).locator('[data-chat-question]')).toHaveValue('')
  await expect(box).toHaveValue('')
  // Enter in an empty box sends nothing
  await page.keyboard.press('Escape')
  await box.focus()
  await page.keyboard.press('Enter')
  await expect(homeDrawer(page)).toHaveCount(0)
  expect(await chats()).toHaveLength(1)

  // the first spec: first_spec goes, for everyone
  await createSpec(team, project.id, { name: 'Sign-in links', type: 'feature' })
  await reloadShown(page, team, homeAnswered(page))
  expect(await homeChips(page)).toEqual(['write_product_overview', 'connect_repository'])
  await reloadShown(editor, team, homeAnswered(editor))
  expect(await homeChips(editor)).toEqual(['write_product_overview'])
})

test('ACC-3: Needs attention: an approval asked of Mia is in her home, not Victor\'s, and leaves once she approves; a suggestion shows for the people who may decide, not its author or a Viewer', async ({ page, browser, specsTeam }) => {
  const EDITOR = 'editor@acme.test'
  const MIA = 'member@acme.test'
  const VICTOR = 'viewer@acme.test'
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: MIA, orgRole: 'editor' }, { email: VICTOR, orgRole: 'viewer' }])
  const project = await createProject(team, { name: 'Attention', key: 'AT' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, MIA, 'editor')
  await addProjectMember(team, project.id, VICTOR, 'viewer')
  const spec = await createSpec(team, project.id, { name: 'Sign-in links', type: 'feature' })
  const requirements = spec.documents.find(d => d.kind === 'requirements')!.id
  await seedDocument(team, requirements, ACC3_REQUIREMENTS)
  const miaId = team.people[MIA]!.userId
  await clientOf(team).call('specs.approvals.updatePolicy', { params: { orgId: team.orgId, specId: spec.id }, body: { approvers: [miaId] } })
  await clientOf(team, team.people[EDITOR]!).call('specs.phases.requestReview', { params: { orgId: team.orgId, specId: spec.id, phase: 'requirements' }, body: { userIds: [miaId] } })
  const home = specsPaths.project(team.orgSlug, 'AT')
  const docHref = specsPaths.spec(team.orgSlug, 'AT', spec.slug, 'requirements')

  // Mia's home lists it, with a link to the document; Victor's does not
  const mia = team.people[MIA]!.page
  await mia.goto(home)
  const approvals = waitsAtHome(mia, 'approval')
  const way = wayFromHome(mia, 'approval')
  await expect(approvals).toHaveCount(1)
  const [name, wayHref] = HAS_NEW_SCREENS
    ? [en('specs.project.waits.title.approval', { document: en('specs.project.attention.phase.requirements'), title: 'Sign-in links' }), `${docHref}?panel=approvals`]
    : [`Sign-in links › ${en('specs.project.attention.phase.requirements')}`, docHref]
  await expect(approvals.locator('[data-attention-link], [data-wait-title]')).toHaveText(name)
  await expect(way).toHaveAttribute('href', wayHref)
  await expect(approvals).toContainText('Eddie Editor')
  const victor = team.people[VICTOR]!.page
  await victor.goto(home)
  await expect(homeSays(victor, 0)).toBeVisible()
  await expect(victor.locator('[data-home-attention-empty], [data-waits-none]')).toBeVisible()

  // she follows the link and approves: back home, the approval is gone and the document is the first to continue with
  await way.click()
  await expect(mia).toHaveURL(new RegExp(`${escape(wayHref)}$`))
  await expect(mia.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
  await pressStep(mia, 'requirements', 'approve')
  const dialog = mia.locator('[data-settings-dialog="approve-phase"]')
  await dialog.locator('[data-approve-confirm]').click()
  await expect(dialog).toBeHidden()
  await expect(mia.locator('[data-workflow-phase="requirements"]')).toHaveAttribute('data-state', 'approved')
  await mia.goto(home)
  await expect(homeSays(mia, 0)).toBeVisible()
  await expect(approvals).toHaveCount(0)
  await expect(mia.locator('[data-home-recent-link]').first()).toHaveAttribute('href', docHref)

  // a suggestion by the editor on the design: the owner and Mia may decide on it; its author and Victor see nothing
  const design = spec.documents.find(d => d.kind === 'design')!.id
  await seedDocument(team, design, '# Design Document\n\n## Overview\n\nThe link service signs each link with a key kept in the secret store.\n')
  const { id: suggestionId } = await clientOf(team, team.people[EDITOR]!).call('specs.suggestions.create', { params: { orgId: team.orgId, documentId: design }, body: { kind: 'replace', anchor: { quote: { exact: 'secret store' } }, text: 'key vault' } })
  for (const [who, p, shown] of [['owner', page, true], ['Mia', mia, true], ['the author', team.people[EDITOR]!.page, false], ['Victor', victor, false]] as const) {
    await p.goto(home)
    await expect(homeSays(p), who).toBeVisible()
    const list = waitsAtHome(p, 'suggestion')
    if (!shown) {
      await expect(list, who).toHaveCount(0)
      continue
    }
    await expect(list, who).toHaveCount(1)
    await expect(wayFromHome(p, 'suggestion'), who).toHaveAttribute('href', `${specsPaths.spec(team.orgSlug, 'AT', spec.slug, 'design')}${HAS_NEW_SCREENS ? `?suggestion=${suggestionId}` : ''}`)
  }
  await mia.setViewportSize({ width: 360, height: 800 })
  await expectNoHorizontalScroll(mia, 'the home at 360 px with what waits')
  await expectNoSeriousViolations(mia)
})

test('ACC-3: Continue where you left off: the last five things opened in this browser, newest first; opened again goes on top; another browser has none; a deleted item leaves it', async ({ page, browser, specsTeam, consoleGuard }) => {
  // the deleted item's page reads it and its parts, which answer 404
  consoleGuard.allow(/\/work-items\/CW-6(\/|\?|$)/)
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Continue', key: 'CW' })
  const client = clientOf(team)
  const items = []
  for (let i = 1; i <= 6; i++) items.push(await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: `Task ${i}` } }))
  const home = specsPaths.project(team.orgSlug, 'CW')
  const open = async (key: string) => {
    await page.goto(specsPaths.item(team.orgSlug, 'CW', key))
    await expect(page.locator('[data-item-version]')).toBeVisible()
  }
  const listed = async (isNew = true) => {
    if (isNew) await page.goto(home)
    await expect(page.locator('[data-home-continue]')).toBeVisible()
    if (HAS_NEW_SCREENS) return page.locator('[data-home-recent-link]').allInnerTexts()
    // the link says when it was opened too, which is not what is asked here
    return page.locator('[data-home-recent-link] > span:not(.sr-only)').allTextContents()
  }
  // the new home has four of them (SHL-4)
  const tasks = (...numbers: number[]) => numbers.slice(0, HAS_NEW_SCREENS ? 4 : 5).map((n) => `CW-${n} Task ${n}`)

  // nothing was opened: the new home says where to begin, with the six items that nobody has
  const nothingOpened = async (p: Page) => {
    await expect(p.locator(HAS_NEW_SCREENS ? '[data-home-begin="free"]' : '[data-home-continue-empty]')).toBeVisible()
    await expect(p.locator('[data-home-recent-link]')).toHaveCount(0)
  }
  await page.goto(home)
  await nothingOpened(page)
  for (const item of items) await open(item.key)
  expect(await listed()).toEqual(tasks(6, 5, 4, 3, 2))
  await open('CW-3')
  expect(await listed()).toEqual(tasks(3, 6, 5, 4, 2))
  await page.locator('[data-home-recent-link]').first().click()
  await expect(page).toHaveURL(new RegExp(`${escape(specsPaths.item(team.orgSlug, 'CW', 'CW-3'))}$`))

  // another browser of the same person: nothing kept there
  const other = await browser.newContext({ baseURL: stack.web })
  try {
    const otherPage = await other.newPage()
    await otherPage.context().addCookies(await page.context().cookies())
    await otherPage.goto(home)
    await nothingOpened(otherPage)
  } finally {
    await other.close()
  }

  // a deleted item: its link answers not found, and it leaves the list; the new home asks what is there and has no such link
  await client.call('specs.workItems.delete', { params: { orgId: team.orgId, key: 'CW-6' } })
  if (!HAS_NEW_SCREENS) {
    await page.goto(home)
    await page.locator('[data-home-recent-link]', { hasText: 'CW-6 Task 6' }).click()
    await expect(notFoundHeading(page)).toBeVisible()
  }
  // the list stands there as this browser remembers it, until the server says what is gone
  await page.goto(home)
  await expect.poll(() => listed(false)).toEqual(tasks(3, 5, 4, 2, 1))
})

const checklist = (page: Page) => page.locator('[data-home-checklist]')
const checklistStep = (page: Page, step: string) => page.locator(`[data-checklist-step="${step}"]`)
/** The steps as the home shows them: step and whether it is done. */
async function checklistSteps(page: Page): Promise<Record<string, boolean>> {
  return Object.fromEntries(await page.locator('[data-checklist-step]').evaluateAll(els => els.map(e => [e.getAttribute('data-checklist-step') ?? '', e.getAttribute('data-done') === 'true'])))
}
const ACC4_OPEN = { knowledge: false, repository: false, first_feature: false, work_items: false, coding_agent: false }

/**
 * One call of a Specs MCP tool on the project, as a coding agent connected with the person's API token makes it. A
 * personal token needs a sign-in within 15 minutes (PLT-14), and the run's cached session of the owner can be older in
 * a CI shard (#820): the token is made and revoked in a request context of the owner's own, signed in now.
 */
async function codingAgentCall(team: SpecsTeam, projectKey: string): Promise<void> {
  const owner = await signedInRequestContext(team.owner.email)
  try {
    const tokens = platformClient(owner.request)
    const made = await tokens.call('me.apiTokens.create', { params: { orgId: team.orgId }, body: { name: `Agent ${hex()}`, scopes: API_TOKEN_SCOPES.filter((s) => !s.madeElsewhere && s.area !== 'studio').map((s) => s.scope), expiresInDays: 1 } })
    const client = new Client({ name: 'acc4-e2e', version: '1.0.0' })
    try {
      await client.connect(new StreamableHTTPClientTransport(new URL('/mcp', stack.web), { requestInit: { headers: { Authorization: `Bearer ${made.token}` } } }))
      const listed = (await client.callTool({ name: 'list_work_items', arguments: { organisation: team.orgSlug, project: projectKey } })) as { isError?: boolean }
      expect(listed.isError ?? false).toBe(false)
    } finally {
      await client.close()
      await tokens.call('me.apiTokens.revoke', { params: { orgId: team.orgId, tokenId: made.apiToken.id } })
    }
  } finally {
    await owner.request.dispose()
  }
}

test('ACC-4: a new project shows five open steps to people who may create specs and none to a Viewer; each step is checked from the project\'s state, a note without a reload; each link opens its page', async ({ page, browser, specsTeam, consoleGuard }) => {
  const EDITOR = 'editor@acme.test'
  const VIEWER = 'viewer@acme.test'
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  if (HAS_NEW_SCREENS) await setNewScreens(team, false) // the checklist of the screens of before; Get started of the new ones is in specs-get-started
  const project = await createProject(team, { name: 'Get started', key: 'GS' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const home = specsPaths.project(team.orgSlug, 'GS')
  const client = clientOf(team)

  // the owner: five open steps, each with the page that completes it
  await page.goto(home)
  await expect(checklist(page)).toBeVisible()
  expect(await checklistSteps(page)).toEqual(ACC4_OPEN)
  await expect(checklist(page).locator('[data-checklist-progress]')).toHaveText(en('specs.project.checklist.progress', { done: 0, total: 5 }))
  await expect(page.locator('[data-checklist-action="knowledge"]')).toHaveAttribute('href', `${home}/knowledge`)
  await expect(page.locator('[data-checklist-action="repository"]')).toHaveAttribute('href', specsPaths.settings(team.orgSlug, 'GS', 'repositories'))
  await expect(page.locator('[data-checklist-action="work_items"]')).toHaveAttribute('href', `${home}/items`)
  await expect(page.locator('[data-checklist-action="coding_agent"]')).toHaveAttribute('href', `/o/${team.orgSlug}/specs/connect-agent`)
  await expectNoSeriousViolations(page)
  await shot(page, 'acc4-checklist-new-project')

  // an Editor: the same steps, the repository without a link; a Viewer: no checklist and no Show checklist
  const editor = team.people[EDITOR]!.page
  await editor.goto(home)
  await expect(checklist(editor)).toBeVisible()
  expect(await checklistSteps(editor)).toEqual(ACC4_OPEN)
  await expect(editor.locator('[data-checklist-action="repository"]')).toHaveCount(0)
  await expect(editor.locator('[data-checklist-no-action="repository"]')).toHaveText(en('specs.project.checklist.repositoryAdmin'))
  const viewer = team.people[VIEWER]!.page
  await viewer.goto(home)
  await expect(homeSays(viewer)).toBeVisible()
  await expect(checklist(viewer)).toHaveCount(0)
  await expect(viewer.locator('[data-checklist-show]')).toHaveCount(0)

  // a note added elsewhere while the home is open: the first step checks itself, without a reload
  await markPage(page)
  await client.call('specs.knowledge.project.createNote', { params: { orgId: team.orgId, projectId: project.id }, body: { name: 'decisions.md', markdown: '# Decisions\n\nInvoices are kept for ten years.' } })
  await expect(checklistStep(page, 'knowledge')).toHaveAttribute('data-done', 'true', { timeout: 15_000 })
  await expect(page.locator('[data-checklist-action="knowledge"]')).toHaveCount(0)
  await expect(checklist(page).locator('[data-checklist-progress]')).toHaveText(en('specs.project.checklist.progress', { done: 1, total: 5 }))
  await expectSamePage(page)

  // each link opens its page; back returns to the home with the checklist
  for (const [step, path, landed] of [
    ['repository', specsPaths.settings(team.orgSlug, 'GS', 'repositories'), '[data-repositories-settings]'],
    ['work_items', `${home}/items`, '[data-work-items-empty], [data-place-empty]'],
    ['coding_agent', `/o/${team.orgSlug}/specs/connect-agent`, '[data-connect-agent-setup]'],
  ] as const) {
    await page.locator(`[data-checklist-action="${step}"]`).click()
    await expect(page, step).toHaveURL(`${stack.web}${path}`)
    await expect(page.locator(landed).first(), step).toBeVisible({ timeout: 15_000 })
    await page.goBack()
    await expect(checklist(page), step).toBeVisible()
  }
  await expectSamePage(page)
  // Write the first feature opens New spec; Escape gives the focus back
  const newSpec = page.locator('[data-checklist-action="first_feature"]')
  await newSpec.click()
  await expect(newSpecDialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(newSpecDialog(page)).toBeHidden()
  await expect(newSpec).toBeFocused()

  // a work item, written requirements and a coding agent's call check theirs (the MCP read sends no event: a reload)
  await client.call('specs.workItems.create', { params: { orgId: team.orgId, projectId: project.id }, body: { title: 'First task' } })
  await expect(checklistStep(page, 'work_items')).toHaveAttribute('data-done', 'true', { timeout: 15_000 })
  const spec = await createSpec(team, project.id, { name: 'Sign-in links', type: 'feature' })
  await page.reload()
  await expect(checklistStep(page, 'work_items')).toHaveAttribute('data-done', 'true')
  expect((await checklistSteps(page)).first_feature, 'a spec of starter text is not a written feature').toBe(false)
  await seedDocument(team, spec.documents.find(d => d.kind === 'requirements')!.id, ACC3_REQUIREMENTS)
  await codingAgentCall(team, 'GS')
  await page.reload()
  await expect(checklist(page).locator('[data-checklist-progress]')).toHaveText(en('specs.project.checklist.progress', { done: 4, total: 5 }))
  expect(await checklistSteps(page)).toEqual({ ...ACC4_OPEN, knowledge: true, first_feature: true, work_items: true, coding_agent: true })
  await shot(page, 'acc4-checklist-four-done')

  // the home failing: no checklist (Needs attention says so, with Retry); Retry once it answers brings it back
  consoleGuard.allow(/\/spec-projects\/[^/]+\/home/)
  const homeRoute = (url: URL) => url.pathname.endsWith(`/spec-projects/${project.id}/home`)
  await page.route(homeRoute, route => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'Try again later.' } }) }))
  await page.reload()
  await expect(page.locator(':is([data-home-attention], section[data-waits]) [data-specs-problem]')).toBeVisible()
  await expect(checklist(page)).toHaveCount(0)
  await page.unroute(homeRoute)
  await page.locator(':is([data-home-attention], section[data-waits]) [data-specs-problem]').getByRole('button', { name: en('specs.project.retry') }).click()
  await expect(checklist(page)).toBeVisible()
})

test('ACC-4: collapsed stays collapsed; Hide checklist hides it for that person only, in their other tab and after a reload; Show checklist brings it back, the focus following; keyboard only, 320 px', async ({ page, browser, specsTeam }) => {
  const EDITOR = 'editor@acme.test'
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  if (HAS_NEW_SCREENS) await setNewScreens(team, false) // the checklist of the screens of before; Get started of the new ones is in specs-get-started
  const project = await createProject(team, { name: 'Hide it', key: 'HI' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  const home = specsPaths.project(team.orgSlug, 'HI')
  await page.goto(home)
  await expect(checklist(page)).toBeVisible()

  // keyboard: the heading's button collapses the steps, Enter again opens them; collapsed survives a reload
  const toggle = page.locator('[data-checklist-toggle]')
  await focusDocumentStart(page)
  await tabTo(page, '[data-checklist-toggle]')
  await expect(toggle).toHaveAttribute('aria-expanded', 'true')
  await page.keyboard.press('Enter')
  await expect(toggle).toHaveAttribute('aria-expanded', 'false')
  await expect(page.locator('[data-checklist-steps]')).toBeHidden()
  await page.reload()
  await expect(checklist(page)).toHaveAttribute('data-checklist-state', 'collapsed')
  await expect(page.locator('[data-checklist-steps]')).toBeHidden()
  await toggle.focus()
  await page.keyboard.press('Space')
  await expect(page.locator('[data-checklist-steps]')).toBeVisible()

  // a second tab of the same person, then Hide checklist by keyboard: gone in both tabs; Show checklist has the focus
  const second = await page.context().newPage()
  await second.goto(home)
  await expect(checklist(second)).toBeVisible()
  await page.locator('[data-checklist-hide]').focus()
  await page.keyboard.press('Enter')
  await expect(checklist(page)).toHaveCount(0)
  const show = page.locator('[data-checklist-show]')
  await expect(show).toBeFocused()
  await expect(checklist(second)).toHaveCount(0)
  await expect(second.locator('[data-checklist-show]')).toBeVisible()
  await page.reload()
  await expect(homeSays(page)).toBeVisible()
  await expect(checklist(page)).toHaveCount(0)
  await expect(show).toBeVisible()
  await shot(page, 'acc4-checklist-hidden')

  // for that person only: the Editor still sees it
  const editor = team.people[EDITOR]!.page
  await editor.goto(home)
  await expect(checklist(editor)).toBeVisible()

  // Show checklist by keyboard: back, open, the focus on its heading; the other tab follows
  await show.focus()
  await page.keyboard.press('Enter')
  await expect(checklist(page)).toHaveAttribute('data-checklist-state', 'open')
  await expect(toggle).toBeFocused()
  await expect(checklist(second)).toBeVisible()
  await second.close()

  // 320 px: every step's words and links in the window, nothing scrolls sideways; axe
  await page.setViewportSize({ width: 320, height: 800 })
  await expectNoHorizontalScroll(page, 'the home at 320 px with the checklist')
  for (const step of ['knowledge', 'repository', 'first_feature', 'work_items', 'coding_agent']) {
    const box = await page.locator(`[data-checklist-action="${step}"]`).boundingBox()
    expect(box && box.x >= 0 && box.x + box.width <= 320, `${step} at ${JSON.stringify(box)}`).toBe(true)
  }
  await expectNoSeriousViolations(page)
  await shot(page, 'acc4-checklist-320')
})

/** ACC-1: the header's product links. */
const productLink = (page: Page, area: 'home' | 'agents' | 'specs') => page.locator('header [data-product-nav] [data-product-link="' + area + '"]')

/** The product links are in the window, and the header does not scroll sideways. */
async function expectProductLinksInWindow(page: Page, what: string): Promise<void> {
  const viewport = page.viewportSize()!
  for (const area of ['home', 'agents', 'specs'] as const) {
    const box = await productLink(page, area).boundingBox()
    expect(box, `${what}: ${area}`).not.toBeNull()
    expect(box!.x >= 0 && box!.x + box!.width <= viewport.width, `${what}: ${area} at ${JSON.stringify(box)} in ${viewport.width} px`).toBe(true)
  }
  const header = await page.locator('[data-shell-frame] > header').evaluate(h => ({ scroll: h.scrollWidth, client: h.clientWidth }))
  expect(header.scroll, `${what}: the header is ${header.scroll} px wide in ${header.client} px`).toBeLessThanOrEqual(header.client + 1)
  await expectNoHorizontalScroll(page, what)
}

test('ACC-1: the header leads from Agents to Specs in one click and back, marks the current product, keeps both links at 360 px, and drops Specs while it is off', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [])
  await createProject(team, { name: `Header ${hex()}`, key: 'HDR' })

  // The Agents home: Agents is current, Specs one click away
  await page.goto(`/o/${team.orgSlug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  const products = page.getByRole('navigation', { name: en('web.shell.products.label') })
  await expect(products.getByRole('link')).toHaveText([en('web.shell.products.home'), en('web.shell.products.agents'), en('web.shell.products.specs')])
  await expect(productLink(page, 'agents')).toHaveAttribute('aria-current', 'page')
  await expect(productLink(page, 'specs')).not.toHaveAttribute('aria-current', /.*/)
  await expectNoSeriousViolations(page)
  await shot(page, 'acc1-agents-home')
  await markPage(page)
  await productLink(page, 'specs').click()
  await expect(page).toHaveURL(`${stack.web}${specsPaths.home(team.orgSlug)}`)
  await expect(projectRow(page, 'HDR')).toBeVisible()
  await expectSamePage(page)

  // Every Specs page marks Specs. Cowork opens the shared app in its own document.
  for (const path of [specsPaths.home(team.orgSlug), specsPaths.project(team.orgSlug, 'HDR'), specsPaths.settings(team.orgSlug, 'HDR', 'members'), specsPaths.newProject(team.orgSlug)]) {
    if (page.url() !== `${stack.web}${path}`) await page.goto(path)
    await expect(productLink(page, 'specs'), path).toHaveAttribute('aria-current', 'page')
    await expect(productLink(page, 'agents'), path).not.toHaveAttribute('aria-current', /.*/)
  }
  await page.goto(specsPaths.home(team.orgSlug))
  await expect(projectRow(page, 'HDR')).toBeVisible()
  await expectNoSeriousViolations(page)
  await shot(page, 'acc1-specs-home')
  const reservations: unknown[] = []
  page.on('request', request => {
    if (request.method() === 'POST' && new URL(request.url()).pathname.endsWith('/workspaces')) reservations.push(request.postDataJSON())
  })
  await productLink(page, 'agents').click()
  await expect(page).toHaveURL(url => url.pathname === `/o/${team.orgSlug}/agents/open`)
  // The first look at Cowork loads its code, which takes the development server long beside another test
  await expect(page.locator('[data-workspace-app] [data-host-menu]').first()).toBeVisible({ timeout: 60_000 })
  expect(reservations.length).toBeLessThanOrEqual(1)
  for (const body of reservations) expect(body).toMatchObject({ personal: true, repositoryIds: [] })

  // The organisation's settings: both links, neither current
  await page.goto(`/o/${team.orgSlug}/settings/general`)
  await expect(productLink(page, 'specs')).toBeVisible()
  await expect(products.locator('[aria-current]')).toHaveCount(0)

  // A workspace's page marks Agents. Its frame shows while the workspace loads and in its start-up view; a test
  // stack may have no runner, so the workspace's own requests are held here and the page stays on that frame
  const workspaceId = randomUUID()
  await page.route(url => url.pathname.includes(`/workspaces/${workspaceId}`), () => {})
  await page.goto(`/o/${team.orgSlug}/agents/w/${workspaceId}`)
  await expect(page.getByText(en('cloud.workspace.startup.loading')).first()).toBeVisible()
  await expect(productLink(page, 'agents')).toHaveAttribute('aria-current', 'page')
  await expect(productLink(page, 'specs')).toBeVisible()
  await shot(page, 'acc1-workspace')

  // The keyboard: skip link, product name, Home, Agents, Specs, then the header's end
  await page.goto(specsPaths.home(team.orgSlug))
  await page.unrouteAll({ behavior: 'ignoreErrors' })
  await expect(projectRow(page, 'HDR')).toBeVisible()
  await focusDocumentStart(page)
  const stops: string[] = []
  for (let i = 0; i < 6; i++) {
    await page.keyboard.press('Tab')
    stops.push(await page.evaluate(() => {
      const active = document.activeElement as HTMLElement | null
      if (!active) return 'none'
      if (active.matches('[data-skip-link]')) return 'skip'
      if (active.matches('header a[href="/"]')) return 'product name'
      if (active.matches('[data-product-link]')) return active.getAttribute('data-product-link')!
      if (active.closest('[data-shell-header-end]')) return 'header end'
      return active.tagName.toLowerCase()
    }))
  }
  expect(stops).toEqual(['skip', 'product name', 'home', 'agents', 'specs', 'header end'])
  await page.keyboard.press('Shift+Tab')
  await page.keyboard.press('Shift+Tab')
  await expect(productLink(page, 'agents')).toBeFocused()
  await page.keyboard.press('Enter')
  await expect(page).toHaveURL(url => url.pathname === `/o/${team.orgSlug}/agents/open`)

  // A phone: both links in the window, nothing scrolls sideways
  for (const width of [360, 320]) {
    await page.setViewportSize({ width, height: 800 })
    for (const path of [`/o/${team.orgSlug}/agents`, specsPaths.project(team.orgSlug, 'HDR')]) {
      await page.goto(path)
      await expect(page.getByRole('heading', { level: 1 }).first()).toBeVisible()
      await expectProductLinksInWindow(page, `${path} at ${width} px`)
    }
    await shot(page, `acc1-${width}`)
  }
  await page.setViewportSize({ width: 1280, height: 800 })

  // specs.enabled off for this organisation only: Specs leaves the header, Agents stays
  await setFlag('specs.enabled', '--deny-org', team.orgSlug)
  try {
    await expect(async () => {
      await page.goto(`/o/${team.orgSlug}/agents`)
      await expect(productLink(page, 'agents')).toBeVisible()
      await expect(productLink(page, 'specs')).toHaveCount(0, { timeout: 5_000 })
    }).toPass({ timeout: 90_000 })
    await expect(productLink(page, 'agents')).toHaveAttribute('aria-current', 'page')
  } finally {
    await setFlag('specs.enabled', '--remove-deny-org', team.orgSlug)
  }
  await expect(async () => {
    await page.goto(`/o/${team.orgSlug}/agents`)
    await expect(productLink(page, 'specs')).toBeVisible({ timeout: 5_000 })
  }).toPass({ timeout: 90_000 })
})

test('every Specs page passes axe at 1280 and 360 px and has no horizontal scroll at 360 px', async ({ page, browser, specsTeam, fakeGithub, consoleGuard }) => {
  // Fourteen pages, each with axe: 37 s to over two minutes in CI
  test.setTimeout(240_000)
  consoleGuard.allow(KEY_CHECK)
  const team = await specsTeam(browser, [{ email: 'editor@acme.test', orgRole: 'editor' }])
  const long = 'A project name that is long enough to wrap on a phone screen without pushing the page sideways'
  const project = await createProject(team, { name: long, key: 'LONG', description: 'A description\nwith two lines and a-very-long-word-that-has-no-spaces-in-it-at-all-anywhere' })
  await addProjectMember(team, project.id, 'editor@acme.test', 'editor')
  await createSpec(team, project.id, { name: 'A spec whose title is also rather long so that it wraps in the list', type: 'feature', flow: 'design-first', designLevel: 'high-level' })
  await createSpec(team, project.id, { name: 'Fix the login loop', type: 'bugfix' })
  await fakeGithub.installApp(team.org, { repositories: ['hello-world'] })
  const pages: Array<{ name: string; path: string; ready: string }> = [
    { name: 'home', path: specsPaths.home(team.orgSlug), ready: '[data-projects-list][data-ready]' },
    { name: 'new-project', path: specsPaths.newProject(team.orgSlug), ready: '[data-new-project-page]' },
    { name: 'project', path: specsPaths.project(team.orgSlug, 'LONG'), ready: HAS_NEW_SCREENS ? 'section[data-waits]:not([data-waits=""])' : '[data-spec-list][data-ready]' },
    ...(HAS_NEW_SCREENS ? [{ name: 'features', path: `${specsPaths.project(team.orgSlug, 'LONG')}/requirements`, ready: '[data-spec-list][data-ready]' }] : []),
    // the spec page once its editor (SPC-03) has drawn the document
    { name: 'spec', path: specsPaths.spec(team.orgSlug, 'LONG', 'fix-the-login-loop'), ready: '[data-editor-ready="true"]' },
    { name: 'settings-general', path: specsPaths.settings(team.orgSlug, 'LONG', 'general'), ready: '[data-general-settings]' },
    { name: 'settings-members', path: specsPaths.settings(team.orgSlug, 'LONG', 'members'), ready: '[data-settings-table="project-members"]' },
    { name: 'settings-repositories', path: specsPaths.settings(team.orgSlug, 'LONG', 'repositories'), ready: '[data-connect-repository]' },
  ]
  for (const width of [1280, 360]) {
    await page.setViewportSize({ width, height: 800 })
    for (const target of pages) {
      await page.goto(target.path)
      await expect(page.locator(target.ready).first()).toBeVisible()
      await expectNoSeriousViolations(page)
      if (width === 360) {
        await expectNoHorizontalScroll(page, target.name)
        await shot(page, `360-${target.name}`)
      } else if (['home', 'project', 'settings-members'].includes(target.name)) {
        await shot(page, `1280-${target.name}`)
      }
    }
  }
})

/**
 * SPC-16's 500 specs: a project of 500 specs, opened from the Specs home; resolves with the time from the click on the
 * project to `data-ready` on its list, and of a full load of the project's address.
 */
async function fiveHundredSpecs({ page, browser, browserName, specsTeam }: { page: Page; browser: Browser; browserName: string; specsTeam: SpecsTeamBuilder }): Promise<{ ms: number; loadMs: number }> {
  const team = await specsTeam(browser, [])
  const project = await createProject(team, { name: 'Five hundred specs', key: 'FH' })
  const client = clientOf(team)
  let next = 0
  let refusedBy: string | null = null
  await Promise.all(Array.from({ length: 6 }, async () => {
    while (next < 500 && refusedBy === null) {
      const n = ++next
      try {
        await client.call('specs.specs.create', { params: { orgId: team.orgId, projectId: project.id }, body: { name: `Load spec ${String(n).padStart(3, '0')}`, type: n % 5 === 0 ? 'bugfix' : 'feature' } })
      } catch (error) {
        const refusal = error as { code?: string; details?: { limit?: string } }
        if (refusal.code === 'limit_reached') refusedBy = refusal.details?.limit ?? 'a limit'
        else throw error
      }
    }
  }))
  test.skip(refusedBy !== null, `the stack refused spec ${next} (${refusedBy}): start it with SPECS_MAX_DOCUMENTS_PER_PROJECT=1600 (infra/.env.example)`)

  // From the Specs home, the project's link: the time from the click to `data-ready` on the list
  await page.goto(specsPaths.home(team.orgSlug))
  await expect(projectRow(page, 'FH').locator('[data-specs-count]')).toHaveAttribute('data-specs-count', '500')
  // with the new screens the list is one press further, on the page of the features
  let way = projectRow(page, 'FH').locator('[data-project-link]')
  if (HAS_NEW_SCREENS) {
    await way.click()
    way = featuresPlace(page)
    await expect(homeSays(page)).toBeVisible()
  }
  await page.evaluate(() => {
    const w = window as unknown as { __clickAt: number | null; __readyAt: number | null }
    w.__clickAt = null
    w.__readyAt = null
    document.addEventListener('click', () => { w.__clickAt ??= performance.now() }, { capture: true })
    new MutationObserver((_, observer) => {
      if (document.querySelector('[data-spec-list][data-ready]')) {
        w.__readyAt = performance.now()
        observer.disconnect()
      }
    }).observe(document.body, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-ready'] })
  })
  await way.click()
  await expect(page.locator('[data-spec-list][data-ready]')).toBeVisible({ timeout: 30_000 })
  await expect(page.locator('[data-spec-row]')).toHaveCount(500)
  const { clickAt, readyAt } = await page.evaluate(() => {
    const w = window as unknown as { __clickAt: number | null; __readyAt: number | null }
    return { clickAt: w.__clickAt, readyAt: w.__readyAt }
  })
  const ms = Math.round(readyAt! - clickAt!)

  // And a full load of the project's address (the development server's modules included), for the record
  await page.addInitScript(() => {
    new MutationObserver((_, observer) => {
      if (document.querySelector('[data-spec-list][data-ready]')) {
        (window as unknown as { __loadReadyAt: number }).__loadReadyAt = performance.now()
        observer.disconnect()
      }
    }).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-ready'] })
  })
  await page.goto(`${specsPaths.project(team.orgSlug, 'FH')}${HAS_NEW_SCREENS ? '/requirements' : ''}`)
  await expect(page.locator('[data-spec-list][data-ready]')).toBeVisible({ timeout: 30_000 })
  const loadMs = Math.round(await page.evaluate(() => (window as unknown as { __loadReadyAt: number }).__loadReadyAt))
  console.log(`[spc-16] ${browserName}: 500 specs ready ${ms} ms after the click on the project (full load of the address: ${loadMs} ms)`)
  test.info().annotations.push({ type: 'measure', description: `${browserName}: ${ms} ms from the click, ${loadMs} ms for a full load` })
  return { ms, loadMs }
}

test('a project of 500 specs: its home shows all 500 after the navigation (times logged; the 1 s budget is checked on the built app) @slow', async ({ page, browser, browserName, specsTeam }) => {
  test.setTimeout(600_000)
  await fiveHundredSpecs({ page, browser, browserName, specsTeam })
})

// The budget is the built app's, in Chromium, one test at a time: CI runs @perf against `cloud:dev --web=dist` with one
// worker. In the stack jobs, on the Vite development server and beside the other worker's test, the same click took
// 1,917 and 1,889 ms (its retry) in Cloud CI on ef15b71d1, and 530 ms on 1182d4dc7.
test('@perf a project of 500 specs: its home is ready under 1 s after the navigation (Chromium, built app)', async ({ page, browser, browserName, specsTeam }) => {
  test.skip(browserName !== 'chromium', 'the budget is measured in Chromium')
  test.skip(await onDevelopmentServer(page), 'the budget is the built app\'s: run it against `cloud:dev --web=dist`')
  test.setTimeout(600_000)
  const { ms } = await fiveHundredSpecs({ page, browser, browserName, specsTeam })
  expect(ms, 'from the navigation to data-ready with 500 specs').toBeLessThan(1_000)
})
