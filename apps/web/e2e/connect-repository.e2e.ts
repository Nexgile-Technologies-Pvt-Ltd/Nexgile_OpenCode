/**
 * WEB-04's "Connect with Git" journeys on the local stack with the fake GitHub: the owner of a fresh organisation
 * installs the App from New workspace through the fake install page and PLT-05's callback, and New workspace lists the
 * account's repositories; an editor without install rights; the time zone preset; a double click on Create; the New
 * workspace form's rules; a quota refusal on create; the kill switch; axe at 390 px on the empty home and each New
 * workspace step (the journeys above check them at 1280 px). The Git page's own tests, its callback errors included,
 * are WEB-07's git-settings.e2e.ts.
 *
 * The journeys on the workspace page and its runner connection (WEB-05 M1: the start-up view's checkout and trust
 * phases, the project page, two repositories, a failed clone, the way back after the trust, an editor who waits for the
 * owner, axe on each phase) need runner containers (`NEXGILE_DEV_RUNNERS=provider`) and skip without them;
 * `startup-phases.test.ts` covers the same phases with a fake runner.
 */
import type { Page, Request } from '@playwright/test'
import { platformScript } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { stack } from './support/stack.ts'
import { addModelConnection, allowFakeGithubFavicon, asOwner, createSettledWorkspace, deleteWorkspaces, runnerCall, trustAndOpen } from './support/workspace.ts'

/** The `POST …/workspaces` requests this page sends. */
function recordCreates(page: Page): Request[] {
  const creates: Request[] = []
  page.on('request', (request) => {
    if (request.method() === 'POST' && /\/api\/v1\/orgs\/[^/]+\/workspaces$/.test(new URL(request.url()).pathname)) creates.push(request)
  })
  return creates
}

/** Chooses repositories on New workspace by their `owner/name`. */
async function choose(page: Page, ...fullNames: string[]): Promise<void> {
  for (const name of fullNames) await page.getByRole('checkbox', { name }).check()
}

test.describe('installing the App', () => {
  test('the owner installs from New workspace on the fake install page and sees the account’s repositories', async ({ page, org, consoleGuard }) => {
    allowFakeGithubFavicon(consoleGuard)
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 2, name: en('cloud.agents.empty.title') })).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.getByRole('button', { name: en('cloud.agents.newWorkspace') }).click()
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/agents/new`)
    const install = page.getByRole('button', { name: en('cloud.github.connect') })
    await expect(install).toBeVisible()
    await expectNoSeriousViolations(page)
    await install.click()

    // The fake GitHub's install page (WEB-04 step 10): keep the suggested account, choose both repositories
    await expect(page).toHaveURL(new RegExp(`^${stack.fakeGithub.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/apps/[^/]+/installations/new\\?`))
    // the field by its exact name: a repository's description on the page may say "accounts" (shop-demo's does)
    const account = await page.getByRole('textbox', { name: 'Account', exact: true }).inputValue()
    expect(account).toMatch(/^e2e-[0-9a-f]{6}$/)
    await page.getByRole('checkbox', { name: /hello-world/ }).check()
    await page.getByRole('checkbox', { name: /specs-demo/ }).check()
    await page.getByRole('button', { name: /install/i }).click()

    // PLT-05's callback brings the person back to WEB-07's Git page (`?installed=1`, then taken out of the address)
    await expect(page.locator('[data-git-installed]')).toContainText(en('cloud.github.installed.title'))
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/git`)
    await expect(page.getByRole('heading', { level: 2, name: account })).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.getByRole('button', { name: en('cloud.github.createWorkspace') }).click()

    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/agents/new`)
    await expect(page.getByRole('checkbox', { name: `${account}/hello-world` })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('checkbox', { name: `${account}/specs-demo` })).toBeVisible()
    await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  test('an editor in an organisation without an installation is asked to ask an owner or admin, with no install button', async ({ page, org, addMember, signInAs }) => {
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', `/o/${org.slug}/agents/new`)
    await expect(page.getByText(en('cloud.newWorkspace.askAdmin', { org: org.name }))).toBeVisible()
    await expect(page.getByRole('button', { name: en('cloud.common.copyLink') })).toBeVisible()
    await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })
})

test.describe('creating a workspace', () => {
  test.use({ timezoneId: 'Asia/Kolkata' })

  let installed: InstalledApp

  test.beforeEach(async ({ org, fakeGithub }) => {
    installed = await fakeGithub.installApp(org)
  })

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('after Refresh list a repository that the host knows since a moment ago appears by itself, as the page says', async ({ page, org, consoleGuard }) => {
    const isNew = ({ fullName }: { fullName: string }) => fullName === installed.repositories.at(-1)!.fullName
    let isKnown = false
    await page.route(/\/repositories\?/, async (route) => {
      const response = await route.fetch()
      const body = (await response.json()) as { items: Array<{ fullName: string }> }
      await route.fulfill({ response, json: isKnown ? body : { ...body, items: body.items.filter(one => !isNew(one)) } })
    })
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/new`), page.getByRole('checkbox', { name: installed.repositories[0]!.fullName }), { guard: consoleGuard })
    const added = page.getByRole('checkbox', { name: installed.repositories.at(-1)!.fullName })
    await expect(added).toHaveCount(0)
    const readAgain = page.waitForResponse(/\/repositories\?/)
    await page.getByRole('button', { name: en('cloud.newWorkspace.refresh.label') }).click()
    const said = page.getByText(en('cloud.newWorkspace.refresh.queued', { host: 'GitHub' }))
    await expect(said).toBeVisible()
    await readAgain
    isKnown = true
    await expect(added).toBeVisible({ timeout: 15_000 })
    await expect(said).toHaveCount(0, { timeout: 20_000 })
  })

  test('the time zone is preset to the browser’s, and a double click on Create sends one request and makes one workspace', async ({ page, org, consoleGuard }) => {
    const creates = recordCreates(page)
    const repository = `${installed.account}/hello-world`
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/new`), page.getByRole('checkbox', { name: repository }), { guard: consoleGuard })
    await choose(page, repository)
    await expect(page.getByLabel(en('cloud.newWorkspace.name.label'))).toHaveValue('hello-world')
    // The context runs in Asia/Kolkata; Chromium's and WebKit's ICU name it by its older IANA link, Asia/Calcutta. The
    // form presets the zone by its current name (WEB-12, `format.ts`), which the platform takes (isTimeZone).
    const browserZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(['Asia/Kolkata', 'Asia/Calcutta']).toContain(browserZone)
    await expect(page.getByLabel(en('cloud.newWorkspace.timeZone.label'))).toHaveValue('Asia/Kolkata')
    await expectNoSeriousViolations(page)

    // The workspace page has loaded (its start-up view): leaving while the dev server still sends its module would
    // log the aborted import as an error. In CI a Docker network that came or went cut that module short (the page then
    // stays on the shell's error boundary), so the page loads again then; the create is not sent again.
    const create = page.getByRole('button', { name: en('cloud.newWorkspace.create') })
    await loadUntilShown(page, () => create.dblclick(), page.locator('[data-startup]'), { guard: consoleGuard, timeout: 30_000 })
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
    expect(creates).toHaveLength(1)
    const body = creates[0]!.postDataJSON() as { name: string; repositoryIds: string[]; timeZone: string; resourceClass: string }
    expect(body).toEqual({ name: 'hello-world', repositoryIds: [installed.repositories[0]!.id], timeZone: 'Asia/Kolkata', resourceClass: 'small' })
    expect(creates[0]!.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)

    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents`), page.locator('[data-group="yours"]'), { guard: consoleGuard })
    await expect(page.locator('[data-group="yours"] tbody tr')).toHaveCount(1)
    await expect(page.locator('[data-group="yours"]')).toContainText(repository)
  })

  test('a quota refusal on create says which limit and links to the usage page', async ({ page, org, consoleGuard }) => {
    // The browser logs the create's 402, which is what this test is about
    consoleGuard.allow(/status of 402/)
    const { request } = await signedInRequestContext(org.owner.email)
    try {
      await platformClient(request).call('workspaces.create', { params: { orgId: org.id }, body: { name: 'first', repositoryIds: [installed.repositories[0]!.id] } })
    } finally {
      await request.dispose()
    }
    const plans = await platformScript(['scripts/plans.ts', 'list'])
    const plan = /^\s*(\S+)/m.exec(plans.split('\n').find(line => /default|free/i.test(line)) ?? plans)?.[1] ?? 'default'
    await platformScript(['scripts/plans.ts', 'assign', '--org', org.id, '--plan', plan, '--override', 'workspaces.max=1', '--operator', 'e2e'])

    await page.goto(`/o/${org.slug}/agents/new`)
    await choose(page, `${installed.account}/specs-demo`)
    await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
    const alert = page.getByRole('alert')
    await expect(alert).toContainText(en('cloud.agents.quota.workspaces', { limit: 1, used: 1 }))
    const usage = alert.getByRole('link', { name: en('cloud.agents.quota.usageLink') })
    await expect(usage).toHaveAttribute('href', `/o/${org.slug}/settings/usage`)
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/agents/new`)
  })

  test('with the create flag off for the organisation, New workspace is disabled and a create answers feature_disabled', async ({ page, org }) => {
    // OPS-16's switch, for this organisation only (`flags kill` would turn it off for every parallel test)
    const set = (...extra: string[]) => platformScript(['src/admin/cli.ts', 'flags', 'set', 'cloud.workspace.create', ...extra, '--reason', 'e2e', '--operator', 'e2e@example.test'])
    await set('--deny-org', org.slug)
    try {
      const { request } = await signedInRequestContext(org.owner.email)
      try {
        const refused = await platformClient(request).call('workspaces.create', { params: { orgId: org.id }, body: { name: 'x', repositoryIds: [installed.repositories[0]!.id] } }).catch((e: unknown) => e)
        expect(refused).toMatchObject({ status: 403, code: 'feature_disabled' })
      } finally {
        await request.dispose()
      }
      await page.goto(`/o/${org.slug}/agents`)
      await expect(page.getByText(en('cloud.agents.empty.title'))).toBeVisible()
      const button = page.getByRole('button', { name: en('cloud.agents.newWorkspace') })
      await expect(button).toBeDisabled({ timeout: 60_000 })
      await expect(button).toHaveAccessibleDescription(en('web.flags.disabled'))
    } finally {
      await set('--remove-deny-org', org.slug)
    }
    await page.reload()
    await expect(page.getByRole('button', { name: en('cloud.agents.newWorkspace') })).toBeEnabled({ timeout: 60_000 })
  })
})

test.describe('the New workspace form', () => {
  // the repositories are made up in the page, so the platform would know no environment for them
  test.use({ partsOff: ['cloud.environments'] })

  /** Answers the organisation's installations and repositories from the test (1 installation, `count` repositories). */
  async function mockRepositories(page: Page, org: TestOrg, count: number): Promise<void> {
    const installationId = '00000000-0000-4000-8000-00000000a001'
    await page.route(`**/api/v1/orgs/${org.id}/git/installations`, route => route.fulfill({ json: { items: [{ id: installationId, provider: 'github', accountLogin: 'mock-account', accountType: 'Organization', repositorySelection: 'selected', suspended: false, createdAt: '2026-11-30T00:00:00.000Z', connection: null }] } }))
    await page.route(`**/api/v1/orgs/${org.id}/repositories?**`, route => route.fulfill({
      json: {
        items: Array.from({ length: count }, (_, i) => ({
          id: `00000000-0000-4000-8000-0000000b${String(i).padStart(4, '0')}`,
          installationId,
          provider: 'github',
          fullName: `mock-account/repo-${i}`,
          defaultBranch: 'main',
          private: false,
          archived: i === count - 1,
          htmlUrl: `${stack.fakeGithub}/mock-account/repo-${i}`,
          cloneUrl: `${stack.fakeGithub}/mock-account/repo-${i}.git`,
          pushedAt: null,
          syncedAt: '2026-11-30T00:00:00.000Z',
          host: new URL(stack.fakeGithub).host,
          canPush: true,
          credentialState: 'valid',
        })),
        nextCursor: null,
      },
    }))
  }

  test('no repository, an 81-character name and a sixth repository keep Create disabled; archived ones are hidden', async ({ page, org }) => {
    const creates = recordCreates(page)
    await mockRepositories(page, org, 8)
    await page.goto(`/o/${org.slug}/agents/new`)
    const create = page.getByRole('button', { name: en('cloud.newWorkspace.create') })
    await expect(page.getByRole('checkbox', { name: 'mock-account/repo-0' })).toBeVisible()
    await expect(page.getByRole('checkbox', { name: 'mock-account/repo-7' })).toHaveCount(0)
    await expect(create).toBeDisabled()

    await choose(page, ...[0, 1, 2, 3, 4].map(i => `mock-account/repo-${i}`))
    const sixth = page.getByRole('checkbox', { name: 'mock-account/repo-5' })
    await expect(sixth).toBeDisabled()
    await expect(sixth).toHaveAccessibleDescription(en('cloud.newWorkspace.maxRepositories', { max: 5 }))
    await expect(page.getByText(en('cloud.newWorkspace.maxRepositories', { max: 5 }))).toBeVisible()
    await expect(create).toBeEnabled()

    const name = page.getByLabel(en('cloud.newWorkspace.name.label'))
    await name.fill('n'.repeat(81))
    await expect(page.getByText(en('cloud.newWorkspace.name.tooLong'))).toBeVisible()
    await expect(name).toHaveAttribute('aria-invalid', 'true')
    await expect(create).toBeDisabled()
    await name.fill('n'.repeat(80))
    await expect(create).toBeEnabled()
    await expectNoSeriousViolations(page)
    expect(creates).toHaveLength(0)
  })

  test('a name with HTML is shown as text', async ({ page, org }) => {
    await mockRepositories(page, org, 2)
    page.on('dialog', dialog => { throw new Error(`a dialog opened: ${dialog.message()}`) })
    await page.goto(`/o/${org.slug}/agents/new`)
    await choose(page, 'mock-account/repo-0')
    const name = page.getByLabel(en('cloud.newWorkspace.name.label'))
    await name.fill('<img src=x onerror=alert(1)>')
    await expect(name).toHaveValue('<img src=x onerror=alert(1)>')
    await expect(page.locator('img[src="x"]')).toHaveCount(0)
  })
})

test.describe('at 390 px', () => {
  test.use({ viewport: { width: 390, height: 844 } })

  test('axe on the empty home, the install step and the editor’s ask step', async ({ page, org, addMember, signInAs }) => {
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 2, name: en('cloud.agents.empty.title') })).toBeVisible()
    await expectNoSeriousViolations(page)

    await page.goto(`/o/${org.slug}/agents/new`)
    await expect(page.getByRole('button', { name: en('cloud.github.connect') })).toBeVisible()
    await expectNoSeriousViolations(page)

    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', `/o/${org.slug}/agents/new`)
    await expect(page.getByText(en('cloud.newWorkspace.askAdmin', { org: org.name }))).toBeVisible()
    await expectNoSeriousViolations(page)
  })

  test('axe on the repository step, with a repository chosen and with a name too long', async ({ page, org, fakeGithub }) => {
    const installed = await fakeGithub.installApp(org)
    await page.goto(`/o/${org.slug}/agents/new`)
    const repository = page.getByRole('checkbox', { name: `${installed.account}/hello-world` })
    await expect(repository).toBeVisible({ timeout: 20_000 })
    await expectNoSeriousViolations(page)

    await repository.check()
    await expect(page.getByLabel(en('cloud.newWorkspace.name.label'))).toHaveValue('hello-world')
    await expectNoSeriousViolations(page)

    await page.getByLabel(en('cloud.newWorkspace.name.label')).fill('n'.repeat(81))
    await expect(page.getByText(en('cloud.newWorkspace.name.tooLong'))).toBeVisible()
    await expectNoSeriousViolations(page)
  })
})

/** New workspace with `fullNames` chosen and Create; resolves on the workspace page with its id. */
async function createFromNewWorkspace(page: Page, org: TestOrg, ...fullNames: string[]): Promise<string> {
  await page.goto(`/o/${org.slug}/agents/new`)
  await choose(page, ...fullNames)
  await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
  await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
  return new URL(page.url()).pathname.split('/').pop()!
}

/**
 * Records what the start-up view shows, in order: each current step (`step:<n>`) and each repository row's state
 * (`<owner/repo>:<state>`). A phase can be short (the runner takes connections only once its first checkout is done,
 * RUN-03's readiness), so the test reads the record rather than racing the screen.
 */
async function recordStartup(page: Page): Promise<() => Promise<string[]>> {
  await page.addInitScript(() => {
    const seen: string[] = []
    ;(window as unknown as { __startup: string[] }).__startup = seen
    const add = (entry: string) => {
      if (!seen.includes(entry)) seen.push(entry)
    }
    const note = () => {
      const current = document.querySelector('[data-startup] ol [aria-current="step"]')
      if (current) add(`step:${[...current.parentElement!.children].indexOf(current) + 1}`)
      for (const row of document.querySelectorAll('[data-repository]')) add(`${row.getAttribute('data-repository')}:${row.getAttribute('data-state')}`)
    }
    new MutationObserver(note).observe(document, { subtree: true, childList: true, attributes: true, attributeFilter: ['data-state', 'aria-current'] })
  })
  return () => page.evaluate(() => (window as unknown as { __startup?: string[] }).__startup ?? [])
}

test.describe('the start-up view', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test.afterEach(async ({ org }) => {
    await deleteWorkspaces(org)
  })

  test('starting and checking out a repository, then the project opens and trust is asked there', async ({ page, org, fakeGithub, fakeModel }) => {
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const repo = `${installed.account}/hello-world`
    const startup = await recordStartup(page)
    await createFromNewWorkspace(page, org, repo)

    // Step 1: the platform starts the workspace
    await expect(page.getByText(en('cloud.workspace.startup.starting'))).toBeVisible()
    await expect(page.getByRole('list', { name: en('cloud.workspace.startup.stepsLabel') }).locator('[aria-current="step"]'))
      .toHaveText(en('cloud.workspace.startup.stepOf', { step: 1, total: 2, label: en('cloud.workspace.startup.step.platform') }))

    // Step 2: the checkout; then the shared app mounts by itself, with the hello-world project as its first screen
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 120_000 })
    expect((await startup()).filter(entry => entry.startsWith('step:'))).toEqual(['step:1', 'step:2'])
    const route = new URL(page.url()).searchParams.get('route')
    expect(route).toMatch(/^projects\/project\/[a-z0-9-]+$/)
    await expect(page).toHaveTitle(`hello-world · ${org.name}`)
    // A new workspace has no AI connection, so the shared app asks for one first (WEB-06 step 7)
    await expect(page.getByRole('heading', { name: en('onboarding.providerForm.title') })).toBeVisible()
    await addModelConnection(page, fakeModel)
    await page.reload()
    await expect(page.getByRole('heading', { level: 1, name: 'hello-world' })).toBeVisible({ timeout: 60_000 })
    expect(new URL(page.url()).searchParams.get('route')).toBe(route)
    // Threads run only in a repository the owner trusts: the project's page asks, and the notice goes with the answer
    const notice = page.getByText(en('threads.folder.untrustedBody', { folder: 'hello-world' }))
    await expect(notice).toBeVisible()
    await page.getByRole('button', { name: en('chat.folderTrust.action') }).click()
    await expect(notice).toHaveCount(0)
  })

  test('a workspace with two repositories shows both, opens the first one’s project, and a route in the address opens the other', async ({ page, org, fakeGithub, fakeModel }) => {
    const installed = await fakeGithub.installApp(org)
    const names = [`${installed.account}/hello-world`, `${installed.account}/specs-demo`]
    const id = await createFromNewWorkspace(page, org, ...names)
    const workspace = await asOwner(org, async client => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: id } })).workspace)
    const main = workspace.repositories[0]!.fullName
    expect(names).toContain(main)

    await trustAndOpen(page, fakeModel)
    await expect(page.getByRole('heading', { level: 1, name: main.split('/')[1]! })).toBeVisible()

    // WEB-15's notification link: a `route` in the address opens that project instead of the main one
    const other = names.find(name => name !== main)!.split('/')[1]!
    const slug = await page.evaluate(async (folder) => {
      const api = (window as unknown as { electronAPI: { getWorkspaces(): Promise<Array<{ id: string }>>; getProjects(id: string): Promise<Array<{ config: { slug: string; workingDirectory?: string } }>> } }).electronAPI
      const [runnerWorkspace] = await api.getWorkspaces()
      const projects = await api.getProjects(runnerWorkspace!.id)
      return projects.find(p => (p.config.workingDirectory ?? '').replace(/\/+$/, '').endsWith(`/${folder}`))?.config.slug ?? null
    }, other)
    expect(slug).not.toBeNull()
    const route = `projects/project/${slug}`
    await page.goto(`/o/${org.slug}/agents/w/${id}?route=${encodeURIComponent(route)}`)
    await expect(page.getByRole('heading', { level: 1, name: other })).toBeVisible({ timeout: 60_000 })
    expect(new URL(page.url()).searchParams.get('route')).toBe(route)

    await page.goto(`/o/${org.slug}/agents`)
    for (const name of names) await expect(page.locator(`tr[data-workspace-id="${id}"]`)).toContainText(name)
  })

  test('a failed clone shows RUN-03’s failed state with Try again, which opens the workspace after the fault is cleared', async ({ page, org, fakeGithub }) => {
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const repo = `${installed.account}/hello-world`
    await fakeGithub.setFault(repo, 503)
    try {
      await createFromNewWorkspace(page, org, repo)
      const row = page.locator(`[data-repository="${repo}"]`)
      await expect(row).toHaveAttribute('data-state', 'failed', { timeout: 120_000 })
      await expect(row).toContainText(en('cloud.workspace.repository.state.failed'))
      await expect(row.locator('.text-destructive')).toHaveText(/\S/)
      // A failed checkout never opens the workspace by itself
      await expect(page.locator('[data-workspace-app]')).toBeHidden()

      await fakeGithub.clearFaults()
      await row.getByRole('button', { name: en('cloud.common.tryAgain') }).click()
      await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
    } finally {
      await fakeGithub.clearFaults()
    }
  })

  test('sent here to trust a repository, the person goes back once: the workspace they open again keeps them in it (HND-02)', async ({ page, org, fakeGithub }) => {
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const ws = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
    const at = (path: string) => (url: URL) => url.pathname === path
    const [workspacePage, specs] = [`/o/${org.slug}/agents/w/${ws.id}`, `/o/${org.slug}/specs`]
    const app = page.locator('[data-workspace-app]')

    await page.goto(`${workspacePage}?returnTo=${encodeURIComponent(specs)}`)
    await page.getByRole('button', { name: en('cloud.trust.trust') }).click({ timeout: 120_000 })
    await expect(page).toHaveURL(at(specs))

    // Without a reload: the page that sent the person back is still mounted
    await page.goBack()
    await expect(app).toBeVisible({ timeout: 60_000 })
    await expect(page).toHaveURL(at(workspacePage))
    expect(new URL(page.url()).searchParams.has('returnTo')).toBe(false)

    // And so it stays when they look at Specs in between
    await page.locator('[data-product-link="specs"]').click()
    await expect(page).toHaveURL(at(specs))
    await expect(app).toBeHidden()
    await page.goBack()
    await expect(app).toBeVisible()
    await expect(page).toHaveURL(at(workspacePage))
  })

  test('a workspace editor reads that only the owner may trust, and the runner refuses their trust call', async ({ page, org, fakeGithub, addMember, signInAs }) => {
    const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const repo = `${installed.account}/hello-world`
    const ws = await createSettledWorkspace(org, { name: 'hello-world', repositoryIds: [installed.repositories[0]!.id] })
    const editorId = await addMember(org, 'editor@acme.test', 'editor')
    await asOwner(org, client => client.call('workspaces.access.set', { params: { orgId: org.id, workspaceId: ws.id, userId: editorId }, body: { role: 'editor' } }))

    await signInAs(page, 'editor@acme.test', `/o/${org.slug}/agents/w/${ws.id}`)
    await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 120_000 })

    // The editor's own runner connection: the summary is readable, the trust call is refused
    const target = { orgId: org.id, workspaceId: ws.id }
    const status = await runnerCall(page, target, 'cloud-workspace:get-status')
    expect(status.kind).toBe('result')
    const checkout = (status as { result: { repositories: Array<{ path: string; nameWithOwner: string }> } }).result.repositories.find(r => r.nameWithOwner === repo)!
    const summary = await runnerCall(page, target, 'cloud-workspace:get-trust-summary', [checkout.path])
    expect(summary).toMatchObject({ kind: 'result', result: { trusted: null } })
    const headSha = (summary as { result: { headSha: string } }).result.headSha
    const refused = await runnerCall(page, target, 'cloud-workspace:trust-repository', [checkout.path, headSha])
    expect(refused).toMatchObject({ kind: 'error', code: 'FORBIDDEN_ROLE' })
    const after = await runnerCall(page, target, 'cloud-workspace:get-trust-summary', [checkout.path])
    expect(after).toMatchObject({ kind: 'result', result: { trusted: null } })
    // On the way of Run in cloud, which needs a trusted repository, the start-up view waits for the owner and says so
    await page.goto(`/o/${org.slug}/agents/w/${ws.id}?returnTo=${encodeURIComponent(`/o/${org.slug}/specs`)}`)
    await expect(page.locator('[data-waiting-owner]')).toHaveText(`${en('cloud.trust.waiting')} ${repo}`, { timeout: 60_000 })
    await expect(page.getByRole('button', { name: en('cloud.trust.trust') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  for (const width of [1280, 390]) {
    test(`axe on each start-up phase at ${width} px, and a name with HTML shown as text`, async ({ page, org, fakeGithub }) => {
      await page.setViewportSize({ width, height: 900 })
      page.on('dialog', dialog => { throw new Error(`a dialog opened: ${dialog.message()}`) })
      const installed = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
      const repo = `${installed.account}/hello-world`
      const name = '<img src=x onerror=alert(1)>'
      const shot = (phase: string) => page.screenshot({ path: test.info().outputPath(`startup-${phase}-${width}.png`), fullPage: true })

      // 1. Starting: the platform's answer held at `starting` while the test looks
      let holdState: string | null = 'starting'
      await page.route(/\/api\/v1\/orgs\/[^/]+\/workspaces\/[0-9a-f-]{36}$/, async (route) => {
        if (!holdState || route.request().method() !== 'GET') return route.fallback()
        const response = await route.fetch()
        const body = await response.json() as { workspace: Record<string, unknown> }
        // A workspace that failed is not asked to run any more, until somebody tries again
        const failed = holdState === 'failed' ? { stateReason: 'start_timeout', desiredState: 'stopped' } : {}
        await route.fulfill({ response, json: { workspace: { ...body.workspace, state: holdState, ...failed } } })
      })
      // 2. The runner connection held before its handshake, so "Connecting to the workspace…" stays
      let holdSocket = true
      const held: Array<{ close(options?: { code?: number; reason?: string }): Promise<void> }> = []
      await page.routeWebSocket(/\/rpc(\?|$)/, (ws) => {
        if (holdSocket) held.push(ws)
        else ws.connectToServer()
      })
      await fakeGithub.setFault(repo, 503)
      try {
        await page.goto(`/o/${org.slug}/agents/new`)
        await choose(page, repo)
        await page.getByLabel(en('cloud.newWorkspace.name.label')).fill(name)
        await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
        await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
        await expect(page.getByText(en('cloud.workspace.startup.starting'))).toBeVisible()
        await expect(page.locator('[data-startup] h2')).toHaveText(name)
        await expect(page.locator('img[src="x"]')).toHaveCount(0)
        await expectNoSeriousViolations(page)
        await shot('starting')

        holdState = null
        await expect(page.getByText(en('cloud.workspace.startup.connecting'))).toBeVisible({ timeout: 120_000 })
        await expectNoSeriousViolations(page)
        await shot('connecting')
        // A runner takes connections once its repositories are there: a longer wait is shown as the checkout it is
        await expect(page.getByText(en('cloud.workspace.startup.checkingOutAll'), { exact: true })).toBeVisible({ timeout: 15_000 })
        await expect(page.getByText(en('cloud.workspace.startup.checkoutTime'))).toBeVisible()
        await expectNoSeriousViolations(page)
        await shot('checking-out')

        // 3. A failed checkout (the fault was set before Create)
        holdSocket = false
        for (const ws of held) await ws.close({ code: 4108, reason: 'gateway_restarting' })
        const row = page.locator(`[data-repository="${repo}"]`)
        await expect(row).toHaveAttribute('data-state', 'failed', { timeout: 120_000 })
        await expectNoSeriousViolations(page)
        await shot('checkout-failed')

        // 4. Trust, which only somebody who goes back to Run in cloud is asked for here
        await fakeGithub.clearFaults()
        await row.getByRole('button', { name: en('cloud.common.tryAgain') }).click()
        await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 60_000 })
        await page.goto(`${new URL(page.url()).pathname}?returnTo=${encodeURIComponent(`/o/${org.slug}/specs`)}`)
        await expect(page.getByRole('button', { name: en('cloud.trust.trust') })).toBeVisible({ timeout: 60_000 })
        await expectNoSeriousViolations(page)
        await shot('trust')

        // 5. The platform's failed state, with Try again
        holdState = 'failed'
        await page.reload()
        await expect(page.getByText(en('cloud.workspace.error.start_timeout'))).toBeVisible({ timeout: 30_000 })
        await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toBeVisible()
        await expectNoSeriousViolations(page)
        await shot('failed')
        await expect(page.locator('img[src="x"]')).toHaveCount(0)
      } finally {
        holdState = null
        await fakeGithub.clearFaults()
      }
    })
  }
})
