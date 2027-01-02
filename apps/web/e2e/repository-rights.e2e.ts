/**
 * CTL-5 (#2385): people see in Cowork only the repositories that they may read at the Git host (docs/cloud/repository-rights.md), on the local
 * stack with the fake GitHub:
 *
 * - Settings, Git: an Owner reads with the keyboard what follows from each answer and chooses it, sees which workspaces are closed for whom, finds
 *   one by a name, and lets somebody in by name; an Editor and a Viewer read the rule in words. On a phone, in light and dark, with axe.
 * - Somebody without a linked account sees no private repository in any choice, and the page of a workspace says why it is closed. They link their
 *   account and see what it may read; a right that GitHub takes away closes the workspace for them alone, and it opens when the right is back.
 * - A person is added to a workspace whose repository they may not read: the dialog names it, and only an Owner lets them in and takes that back.
 * - 1,000 closed places and 1,000 repositories: the pages are there within a second.
 * - With the switch off the page, the choices and the workspaces are as before.
 *
 * Every test unlinks what it linked: the seeded people are shared.
 */
import type { Locator, Page } from '@playwright/test'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { GITHUB_ACCOUNTS, signedInAtGithub, unlinkGithub } from './support/git-accounts.ts'
import { madeUpWorkspaces, type MadeUpWorkspace } from './support/made-up-workspaces.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner } from './support/workspace.ts'
import { literal, systemSql } from './specs/support/chat-turns.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

const FLAG = 'cloud.repository_rights'
const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const MEMBER = 'member@acme.test'
const AT_GITHUB = 'acme-editor'
const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.rights.${key}`, values)
const mine = (key: string, values?: Record<string, string | number>) => en(`cloud.rights.${key}`, values)

const gitPage = (org: TestOrg) => `/o/${org.slug}/settings/git`
const workspaces = (org: TestOrg) => `/o/${org.slug}/agents`
const pageOf = (org: TestOrg, { id }: MadeUpWorkspace) => `/o/${org.slug}/agents/w/${id}`
const card = (page: Page) => page.locator('[data-repository-rule]')
const rule = (page: Page, by: 'list' | 'person') => page.locator(`[data-choice="repository-rule:${by}"]`)
const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
const closedRows = (page: Page) => page.locator('[data-closed-place]')
const closedPage = (page: Page) => page.locator('[data-closed-for-you]')
const account = (page: Page, org: TestOrg) => page.locator(`[data-commit-accounts="${org.slug}"] [data-commit-account]`)

/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string, part?: Locator): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await (part ?? page).screenshot({ path: `${folder}/${name}.png` })
}

async function inBothColours(page: Page, name: string): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    await shot(page, `${name}-${colorScheme}`)
  }
}

async function choose(page: Page, org: TestOrg, by: 'list' | 'person'): Promise<void> {
  await asOwner(org, client => client.call('git.settings.update', { params: { orgId: org.id }, body: { repositories: { by } } }))
}

const holds = (org: TestOrg, workspace: MadeUpWorkspace, repositoryIds: readonly string[]): Promise<string> =>
  systemSql(repositoryIds.map((id, position) => `insert into workspace_repositories (workspace_id, org_id, repository_id, position) values ('${workspace.id}', '${org.id}', '${id}', ${position})`))

async function linkAccount(page: Page, org: TestOrg): Promise<void> {
  await page.goto('/account/git-accounts')
  await account(page, org).locator('[data-commit-link]').click()
  await expect(account(page, org)).toHaveAttribute('data-state', 'works')
}

test.use({ hasForItself: GITHUB_ACCOUNTS })

test.beforeEach(async ({ page, org, consoleGuard }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag(FLAG, '--allow-org', org.slug)
  // the address of a closed workspace answers 403, and the page says why
  consoleGuard.allow(/status of 403 \(Forbidden\)/)
  // what an earlier run left behind when it was stopped in the middle
  for (const email of [EDITOR, org.owner.email]) {
    await signInAs(page, email, '/account/git-accounts')
    await unlinkGithub(page)
  }
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setFlag(FLAG, '--remove-allow-org', org.slug)
})

test('an Owner chooses the rule, and a person sees what their linked account may read, until GitHub takes the right away', async ({ page, org, addMember, fakeGithub }) => {
  test.setTimeout(240_000)
  const { repositories: [hello, demo] } = await fakeGithub.installApp(org, { repositories: ['hello-world', 'specs-demo'] })
  const eddie = await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  const [shop, till] = await madeUpWorkspaces(org, org.owner.userId, ['Shop', 'Till'], [eddie])
  await holds(org, shop!, [hello!.id])
  await holds(org, till!, [hello!.id, demo!.id])
  for (const one of [hello!, demo!]) {
    await fakeGithub.setCollaboratorRole(one.fullName, 'acme-owner', 'admin')
    await fakeGithub.setCollaboratorRole(one.fullName, AT_GITHUB, one === hello ? 'write' : 'none')
  }

  // the list is what every organisation begins with; with the keyboard alone to the other answer, which says first what follows
  await signedInAtGithub(page, 'acme-owner')
  await page.goto(gitPage(org))
  await expect(card(page)).toHaveAttribute('data-repository-rule', 'list')
  await expect(rule(page, 'list')).toBeChecked()
  await expect(page.locator('[data-closed-workspaces]')).toHaveCount(0)
  await rule(page, 'list').focus()
  await page.keyboard.press('ArrowDown')
  const ask = dialog(page, 'repository-rule')
  await expect(ask).toContainText(words('person'))
  await expect(ask).toContainText(words('beforePerson'))
  await expect(ask.locator('[data-rule-people]')).toHaveAttribute('data-rule-people', '0/3')
  await inBothColours(page, 'before-person')
  await page.keyboard.press('Escape')
  await expect(ask).toHaveCount(0)
  await expect(card(page)).toHaveAttribute('data-repository-rule', 'list')
  await rule(page, 'person').click()
  await ask.getByRole('button', { name: en('web.settings.git.commitNames.takeAway') }).click()
  await expect(ask).toHaveCount(0)
  await expect(card(page)).toHaveAttribute('data-repository-rule', 'person')
  await expect(card(page).getByText(words('savedPerson'), { exact: true })).toBeVisible()
  // GitHub is asked behind it, and the number comes by itself
  await expect(page.locator('[data-closed-workspaces]')).toHaveAttribute('data-closed-workspaces', '2', { timeout: 45_000 })
  // what agents read is part of it now
  await expect(page.locator('[data-person-access-switch]')).toBeDisabled()
  await expect(page.locator('[data-person-access]')).toContainText(en('web.settings.git.personAccess.included'))
  // the connection still names every repository to whoever looks after it, although this Owner has linked no account
  await expect(page.locator('[data-installation]')).toContainText(demo!.fullName)
  await linkAccount(page, org)

  // Eddie has linked no account: no choice names a private repository, and both workspaces are closed, with what helps
  await signInAs(page, EDITOR, workspaces(org))
  await unlinkGithub(page)
  const closedHere = page.locator('[data-group="closed"] [data-closed-workspace]')
  await expect(closedHere).toHaveCount(2)
  await expect(closedHere.first()).toHaveAttribute('data-closed-why', 'not_linked')
  await expect(page.locator('main')).toContainText(mine('noneOpen'))
  await expect(page.locator('main')).not.toContainText(en('cloud.agents.empty.title'))
  await page.locator('[data-group="closed"] [data-rights-look]').click()
  await expect(page.locator('[data-group="closed"]').getByRole('status')).toHaveText(mine('allStillClosed'))
  await inBothColours(page, 'closed-list')
  await page.goto(`/o/${org.slug}/agents/new`)
  const note = page.locator('[data-rights-note]')
  await expect(note.locator('[data-rights-place="not_linked"]')).toBeVisible()
  // that the connection has none would not be true, nor that they are still being read
  await expect(page.getByText(mine('none'), { exact: true })).toBeVisible()
  await expect(page.locator('main')).not.toContainText(en('cloud.newWorkspace.repositories.none'))
  await expect(page.locator('main')).not.toContainText(en('cloud.newWorkspace.repositories.syncing', { host: 'GitHub' }))
  await expect(page.locator('main')).not.toContainText(hello!.fullName)
  await inBothColours(page, 'choice-not-linked')
  await page.goto(pageOf(org, shop!))
  await expect(closedPage(page)).toBeVisible()
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(mine('closedTitle', { name: 'Shop' }))
  await expect(closedPage(page).locator('[data-closed-why]')).toHaveAttribute('data-closed-why', 'not_linked')
  await expect(closedPage(page)).not.toContainText(hello!.fullName)
  await inBothColours(page, 'closed-page')
  await page.setViewportSize({ width: 390, height: 800 })
  await expectNoSidewaysScroll(page, 'a closed workspace at 390 px')
  await shot(page, 'closed-page-390')
  await page.setViewportSize({ width: 1280, height: 800 })

  // he links it from there: Shop opens, Till has a repository that GitHub does not let him read
  await signedInAtGithub(page, AT_GITHUB)
  await closedPage(page).locator('[data-rights-link]').click()
  await expect(page).toHaveURL(`${stack.web}/account/git-accounts`)
  await expect(account(page, org)).toHaveAttribute('data-state', 'link')
  await expect(page.locator(`[data-commit-accounts="${org.slug}"] [data-account-for="rights"]`)).toBeVisible()
  await inBothColours(page, 'account')
  await account(page, org).locator('[data-commit-link]').click()
  await expect(account(page, org)).toHaveAttribute('data-state', 'works')
  await expect(page.locator('[data-git-link-return]')).toHaveText(en('web.account.gitAccounts.rights.linkedNow'))
  await page.goto(workspaces(org))
  await expect(closedHere).toHaveCount(1)
  await expect(closedHere).toHaveAttribute('data-closed-why', 'no_access')
  await expect(page.locator('[data-group="shared"]')).toContainText('Shop')
  await expect(page.locator('main')).not.toContainText(demo!.fullName)
  await page.goto(`/o/${org.slug}/agents/new`)
  await expect(page.locator('main')).toContainText(hello!.fullName)
  await expect(page.locator('main')).not.toContainText(demo!.fullName)
  await expect(note).toHaveAttribute('data-rights-note', '0')
  await shot(page, 'choice-linked')

  // GitHub lets him read it: Look again opens the workspace; and takes it away: it is closed at the next opening
  await page.goto(pageOf(org, till!))
  await expect(closedPage(page).locator('[data-closed-why]')).toHaveAttribute('data-closed-why', 'no_access')
  await closedPage(page).locator('[data-rights-look]').click()
  await expect(closedPage(page).getByRole('status')).toHaveText(mine('stillClosed'))
  await fakeGithub.setCollaboratorRole(demo!.fullName, AT_GITHUB, 'read')
  await closedPage(page).locator('[data-rights-look]').click()
  await expect(closedPage(page)).toHaveCount(0)
  await page.goto(workspaces(org))
  await expect(page.locator('[data-group="shared"]')).toContainText('Till')
  await expect(closedHere).toHaveCount(0)
  await fakeGithub.setCollaboratorRole(demo!.fullName, AT_GITHUB, 'none')
  await expect(async () => {
    await page.goto(pageOf(org, till!))
    await expect(closedPage(page)).toBeVisible({ timeout: 5_000 })
  }, 'asked again at an opening, when the last answer is a minute old').toPass({ timeout: 100_000 })

  // he and a Viewer read the rule in words, without a number
  for (const who of [EDITOR, VIEWER]) {
    await signInAs(page, who, gitPage(org))
    await expect(card(page).locator('[data-repository-rule-read-only]')).toContainText(words('person'))
    await expect(card(page).getByRole('radio')).toHaveCount(0)
    await expect(page.locator('[data-closed-workspaces], [data-rule-people]')).toHaveCount(0)
  }
  await signInAs(page, EDITOR, '/account/git-accounts')
  await account(page, org).locator('[data-commit-unlink]').click()
  await expect(page.getByRole('dialog')).toContainText(en('web.account.gitAccounts.rights.unlinkBody'))
  await page.getByRole('dialog').getByRole('button', { name: en('web.account.gitAccounts.unlink') }).click()
  await expect(account(page, org)).toHaveAttribute('data-state', 'link')
  await unlinkGithub(page)

  // the pill says that something is closed, and the list for whom; one workspace is found by a name; the Owner lets him in
  await signInAs(page, org.owner.email, gitPage(org))
  await expect(page.locator('[data-closed-workspaces]')).toHaveText(words('closed_other', { number: 2 }))
  await inBothColours(page, 'card')
  await shot(page, 'card-alone', card(page))
  await page.setViewportSize({ width: 390, height: 800 })
  await expectNoSidewaysScroll(page, 'the Git page at 390 px')
  await card(page).scrollIntoViewIfNeeded()
  await shot(page, 'card-390')
  await page.locator('[data-closed-workspaces]').click()
  await expect(closedRows(page)).toHaveCount(2)
  await expectNoSidewaysScroll(page, 'the closed workspaces at 390 px')
  await shot(page, 'places-390')
  await page.setViewportSize({ width: 1280, height: 800 })
  await inBothColours(page, 'places')
  await dialog(page, 'closed-places').getByRole('searchbox').fill('till')
  await expect(closedRows(page)).toHaveCount(1)
  await expect(closedRows(page)).toContainText(demo!.fullName)
  await closedRows(page).locator('[data-allow]').click()
  const allow = dialog(page, 'allow-repositories')
  await expect(allow.locator('[data-allow-names]')).toContainText(demo!.fullName)
  await expect(allow.locator('[data-allow-names]')).toContainText(hello!.fullName)
  await inBothColours(page, 'allow')
  await allow.getByRole('button', { name: words('allow') }).click()
  await expect(allow).toHaveCount(0)
  await expect(closedRows(page)).toHaveCount(0)
  await dialog(page, 'closed-places').getByRole('button', { name: en('web.settings.workspaces.done') }).click()
  await expect(page.locator('[data-closed-workspaces]')).toHaveText(words('closed_one', { number: 1 }))

  // a second tab follows when it is looked at again
  const second = await page.context().newPage()
  await second.goto(gitPage(org))
  await expect(card(second)).toHaveAttribute('data-repository-rule', 'person')

  // back to the list: it is asked first too, and everything is open again
  await rule(page, 'list').click()
  await expect(ask).toContainText(words('beforeListOpens_one', { number: 1 }))
  await expect(ask.locator('[data-takes="accounts"]'), 'the account of its owner, which nothing else needs').toContainText(en('web.settings.git.commitNames.takesAccounts_one'))
  await ask.getByRole('button', { name: en('web.settings.git.commitNames.takeAway') }).click()
  await expect(card(page)).toHaveAttribute('data-repository-rule', 'list')
  await expect(page.locator('[data-closed-workspaces]')).toHaveCount(0)
  await second.evaluate(() => window.dispatchEvent(new Event('focus')))
  await expect(card(second)).toHaveAttribute('data-repository-rule', 'list')
  await second.close()
  await unlinkGithub(page)
  await signInAs(page, EDITOR, workspaces(org))
  await expect(page.locator('[data-group="shared"]')).toContainText('Shop')
  await expect(page.locator('[data-group="shared"]')).toContainText('Till')
  await expect(closedHere).toHaveCount(0)
})

test('somebody who may not read a repository of a workspace is added, and only an Owner lets them in by name', async ({ page, org, addMember, fakeGithub }) => {
  test.setTimeout(120_000)
  const { repositories: [hello] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const eddie = await addMember(org, EDITOR, 'editor')
  const victor = await addMember(org, VIEWER, 'viewer')
  const [own, his] = [(await madeUpWorkspaces(org, org.owner.userId, ['Shop']))[0]!, (await madeUpWorkspaces(org, eddie, ['Till']))[0]!]
  await holds(org, own, [hello!.id])
  await holds(org, his, [hello!.id])
  await fakeGithub.setCollaboratorRole(hello!.fullName, 'acme-owner', 'admin')
  await fakeGithub.setCollaboratorRole(hello!.fullName, AT_GITHUB, 'write')
  await choose(page, org, 'person')
  await signedInAtGithub(page, 'acme-owner')
  await linkAccount(page, org)

  await page.goto(`/o/${org.slug}/settings/workspaces`)
  const list = dialog(page, 'workspace-access')
  const row = (userId: string) => list.locator(`[data-access-user="${userId}"]`)
  await page.getByRole('button', { name: en('web.settings.workspaces.accessOf', { name: 'Shop' }) }).click()
  await list.getByLabel(en('web.settings.workspaces.person')).selectOption(victor)
  await list.getByRole('button', { name: en('web.settings.workspaces.add'), exact: true }).click()
  await expect(row(victor).locator('[data-place="not_linked"]')).toContainText(hello!.fullName)
  await expect(list).toContainText(words('addedClosed', { name: 'Victor Viewer', role: en('cloud.agents.role.viewer') }))
  await inBothColours(page, 'invite')
  await row(victor).locator('[data-allow]').click()
  await expect(dialog(page, 'allow-repositories')).toContainText(hello!.fullName)
  await dialog(page, 'allow-repositories').getByRole('button', { name: words('allow') }).click()
  await expect(row(victor).locator('[data-place="allowed"]')).toContainText(hello!.fullName)
  await shot(page, 'invited')

  // he may open it now, and sees no private repository anywhere else
  await signInAs(page, VIEWER, workspaces(org))
  await expect(page.locator('[data-group="shared"]')).toContainText('Shop')
  await expect(page.locator('[data-group="closed"]')).toHaveCount(0)

  // Eddie owns a workspace and is no Owner here: he reads who can let somebody in, and cannot do it
  await signInAs(page, EDITOR, workspaces(org))
  await unlinkGithub(page)
  await signedInAtGithub(page, AT_GITHUB)
  await linkAccount(page, org)
  await page.goto(`/o/${org.slug}/settings/workspaces`)
  await page.getByRole('button', { name: en('web.settings.workspaces.accessOf', { name: 'Till' }) }).click()
  await list.getByLabel(en('web.settings.workspaces.person')).selectOption(victor)
  await list.getByRole('button', { name: en('web.settings.workspaces.add'), exact: true }).click()
  await expect(row(victor).locator('[data-place="not_linked"]')).toContainText(words('closedAdmin'))
  await expect(row(victor).locator('[data-allow]')).toHaveCount(0)
  await page.goto('/account/git-accounts')
  await account(page, org).locator('[data-commit-unlink]').click()
  await page.getByRole('dialog').getByRole('button', { name: en('web.account.gitAccounts.unlink') }).click()
  await expect(account(page, org)).toHaveAttribute('data-state', 'link')
  await unlinkGithub(page)

  // the Owner takes it back: the workspace is closed for Victor at once
  await signInAs(page, org.owner.email, `/o/${org.slug}/settings/workspaces`)
  await page.getByRole('button', { name: en('web.settings.workspaces.accessOf', { name: 'Shop' }) }).click()
  await row(victor).locator('[data-take-back]').click()
  await expect(row(victor).locator('[data-place="not_linked"]')).toBeVisible()
  await expect(row(victor).locator('[data-place="allowed"]')).toHaveCount(0)
  await unlinkGithub(page)
  await signInAs(page, VIEWER, pageOf(org, own))
  await expect(closedPage(page)).toBeVisible()
})

test('@speed 1,000 closed places and 1,000 repositories: the pages are there within a second', async ({ page, org, addMember, fakeGithub }) => {
  test.setTimeout(180_000)
  const { installationId, repositories: [hello] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const eddie = await addMember(org, EDITOR, 'editor')
  await systemSql([
    `insert into repositories (id, org_id, installation_id, external_id, full_name, default_branch, private, provider, html_url, clone_url, synced_at) select gen_random_uuid(), '${org.id}', '${installationId}', (900000000 + (random() * 90000000)::int)::text, ${literal(`${hello!.fullName}-`)} || n, 'main', true, 'github', 'https://github.example/x', 'https://github.example/x.git', now() from generate_series(1, 999) n`,
    `insert into workspaces (id, org_id, name, owner_user_id, kind, desired_state, state, provider) select gen_random_uuid(), '${org.id}', 'Many ' || n, '${org.owner.userId}', 'interactive', 'stopped', 'stopped', 'none' from generate_series(1, 1000) n`,
    `insert into workspace_repositories (workspace_id, org_id, repository_id, position) select w.id, w.org_id, '${hello!.id}', 0 from workspaces w where w.org_id = '${org.id}'`,
    `insert into workspace_access (workspace_id, user_id, org_id, role) select w.id, '${eddie}', w.org_id, 'editor' from workspaces w where w.org_id = '${org.id}'`,
  ])
  await choose(page, org, 'person')
  await expect.poll(async () => await systemSql([`select count(distinct workspace_id) as closed from workspace_access_held where org_id = '${org.id}'`]), { timeout: 60_000 }).toContain('"1000"')
  /** Inside the application, as a person goes there; the first load of the development server says nothing of these pages. */
  const times = async (from: string, go: () => Promise<void>, there: Locator) => {
    const took: number[] = []
    for (let n = 0; n < 9; n++) {
      if (n === 0) await page.goto(from)
      else await page.goBack()
      await expect(there).toHaveCount(0)
      const began = Date.now()
      await go()
      await expect(there).toBeVisible()
      // at the first one the development server still makes the page
      if (n > 0) took.push(Date.now() - began)
    }
    return took
  }
  const settingsNav = page.getByRole('navigation').getByRole('link', { name: 'Git', exact: true })
  const pill = page.locator('[data-closed-workspaces="1000"]')
  const card = await times(`/o/${org.slug}/settings/general`, () => settingsNav.click(), pill)
  const places: number[] = []
  for (let n = 0; n < 8; n++) {
    const began = Date.now()
    await pill.click()
    await expect(closedRows(page).nth(49)).toBeVisible()
    places.push(Date.now() - began)
    await page.keyboard.press('Escape')
    await expect(closedRows(page)).toHaveCount(0)
  }
  await signInAs(page, EDITOR, workspaces(org))
  await unlinkGithub(page)
  const [[one]] = JSON.parse(await systemSql([`select id, name from workspaces where org_id = '${org.id}' limit 1`])) as [[MadeUpWorkspace]]
  const closed = await times(pageOf(org, one), () => closedPage(page).getByRole('link', { name: mine('allWorkspaces') }).click(), page.locator('[data-closed-workspace]').nth(999))
  const slowest = Object.fromEntries(Object.entries({ card, places, closed }).map(([what, took]) => [what, Math.max(...took)]))
  console.log(`[web-e2e] the slowest of 8 openings with 1,000 entries, in ms: ${JSON.stringify(slowest)}, of ${JSON.stringify({ card, places, closed })}`)
  for (const [what, took] of Object.entries({ card, places, closed })) {
    if (await budgetCounts(page)) expect(took.toSorted((x, y) => x - y)[4], `${what}: the middle one`).toBeLessThan(1_000)
    expect(Math.max(...took), `${what}: the slowest, on a busy machine`).toBeLessThan(2_000)
  }
})

test('somebody alone in their own space is not asked which repositories they may see, and can always go back to seeing all of them', async ({ page }) => {
  await signInAs(page, MEMBER, '/')
  const mia = platformClient(page.request)
  const { org: space } = await mia.call('me.personalSpace.create', {})
  const chooses = (by: 'list' | 'person') => mia.call('git.settings.update', { params: { orgId: space.id }, body: { repositories: { by } } })
  await setFlag(FLAG, '--allow-org', space.slug)
  try {
    // the platform reads its switches every few seconds
    await expect(() => chooses('list')).toPass({ timeout: 40_000 })
    await page.goto(`/o/${space.slug}/settings/git`)
    await expect(page.locator('[data-person-access-switch]')).toBeVisible()
    await expect(card(page)).toHaveCount(0)
    // a program of theirs chose it
    await chooses('person')
    await page.reload()
    await expect(card(page)).toHaveAttribute('data-repository-rule', 'person')
    expect(await card(page).innerText()).not.toMatch(/organisation|\badmins?\b|colleague|\bteam/i)
    await expectNoSidewaysScroll(page, 'the Git page of a personal space')
    await rule(page, 'list').click()
    await dialog(page, 'repository-rule').getByRole('button', { name: en('web.settings.git.commitNames.takeAway') }).click()
    await expect(card(page)).toHaveCount(0)
  } finally {
    await chooses('list')
    await setFlag(FLAG, '--remove-allow-org', space.slug)
  }
})

test('with the switch off nothing of it is there', async ({ page, org, addMember, fakeGithub }) => {
  const { repositories: [hello] } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
  const eddie = await addMember(org, EDITOR, 'editor')
  const [shop] = await madeUpWorkspaces(org, org.owner.userId, ['Shop'], [eddie])
  await holds(org, shop!, [hello!.id])
  await choose(page, org, 'person')
  await setFlag(FLAG, '--remove-allow-org', org.slug)
  await expect(async () => {
    await page.goto(gitPage(org))
    await expect(page.locator('[data-installation]')).toBeVisible()
    await expect(card(page)).toHaveCount(0, { timeout: 1_000 })
  }).toPass({ timeout: 60_000 })
  await expect(page.locator('[data-person-access-switch]')).toBeEnabled()
  // the place that the rule had closed is given back
  await expect(async () => {
    await signInAs(page, EDITOR, workspaces(org))
    await expect(page.locator('[data-group="shared"]')).toContainText('Shop', { timeout: 2_000 })
  }).toPass({ timeout: 90_000 })
  await expect(page.locator('[data-group="closed"], [data-rights-note]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/agents/new`)
  await expect(page.locator('main')).toContainText(hello!.fullName)
  await expect(page.locator('[data-rights-note]')).toHaveCount(0)
})
