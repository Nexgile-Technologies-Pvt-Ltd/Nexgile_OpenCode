/**
 * WEB-04's "Connect with Git" journeys on the local stack with the fake GitHub: the owner of a fresh organisation
 * installs the App from New workspace through the fake install page and PLT-05's callback, and New workspace lists the
 * account's repositories; the Git return page's error messages; an editor without install rights; the time zone
 * preset; a double click on Create; the New workspace form's rules; a quota refusal on create; the kill switch; axe
 * at 390 px on the empty home and each New workspace step (the journeys above check them at 1280 px).
 *
 * The journeys that need the workspace page and its runner connection (the start-up view's checkout and trust phases,
 * the project page, two repositories, a failed clone) are `test.fixme('needs WEB-05 M1')`: WEB-05 M1 turns them on.
 * `startup-phases.test.ts` covers those phases with a fake runner meanwhile.
 */
import { execFile } from 'node:child_process'
import { join } from 'node:path'
import { promisify } from 'node:util'
import type { Page, Request } from '@playwright/test'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { REPO_ROOT, signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'

const run = promisify(execFile)
const PLATFORM_DIR = join(REPO_ROOT, 'apps', 'platform-api')

/**
 * A platform-api script against the local stack (PLT-01 step 2: run from the package folder with the stack's env).
 * The env file names paths as `${NEXGILE_REPO_ROOT}/…`, which Bun expands from the process environment.
 */
async function platformScript(args: string[]): Promise<string> {
  const env = { ...process.env, NEXGILE_REPO_ROOT: REPO_ROOT }
  const { stdout } = await run('bun', ['--env-file=../../infra/.env.local', ...args], { cwd: PLATFORM_DIR, env, timeout: 60_000 })
  return stdout
}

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

async function deleteWorkspaces(org: TestOrg): Promise<void> {
  const { request } = await signedInRequestContext(org.owner.email)
  try {
    const client = platformClient(request)
    const { items } = await client.call('workspaces.list', { params: { orgId: org.id }, query: { kind: 'interactive', limit: 100 } })
    for (const ws of items) await client.call('workspaces.delete', { params: { orgId: org.id, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => {})
  } finally {
    await request.dispose()
  }
}

test.describe('installing the App', () => {
  test('the owner installs from New workspace on the fake install page and sees the account’s repositories', async ({ page, org }) => {
    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.getByRole('heading', { level: 2, name: en('cloud.agents.empty.title') })).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.getByRole('button', { name: en('cloud.agents.newWorkspace') }).click()
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/agents/new`)
    const install = page.getByRole('button', { name: en('cloud.github.install') })
    await expect(install).toBeVisible()
    await expectNoSeriousViolations(page)
    await install.click()

    // The fake GitHub's install page (WEB-04 step 10): keep the suggested account, choose both repositories
    await expect(page).toHaveURL(new RegExp(`^${stack.fakeGithub.replace(/[.*+?^${}()|[\]\\/]/g, '\\$&')}/apps/[^/]+/installations/new\\?`))
    const account = await page.getByLabel(/account/i).inputValue()
    expect(account).toMatch(/^e2e-[0-9a-f]{6}$/)
    await page.getByRole('checkbox', { name: /hello-world/ }).check()
    await page.getByRole('checkbox', { name: /specs-demo/ }).check()
    await page.getByRole('button', { name: /install/i }).click()

    // PLT-05's callback brings the person back to the Git page
    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/settings/git?installed=1`)
    await expect(page.getByRole('heading', { level: 1, name: en('cloud.github.installed.title') })).toBeVisible()
    await expect(page.getByText(account, { exact: true })).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.getByRole('button', { name: en('cloud.github.createWorkspace') }).click()

    await expect(page).toHaveURL(`${stack.web}/o/${org.slug}/agents/new`)
    await expect(page.getByRole('checkbox', { name: `${account}/hello-world` })).toBeVisible({ timeout: 20_000 })
    await expect(page.getByRole('checkbox', { name: `${account}/specs-demo` })).toBeVisible()
    await expect(page.getByRole('button', { name: en('cloud.github.install') })).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  test('the Git page says what went wrong for each callback error, never the raw value', async ({ page, org }) => {
    await page.goto(`/o/${org.slug}/settings/git?error=already_attached&account=other-org`)
    await expect(page.getByRole('alert')).toContainText(en('cloud.github.installError.already_attached'))
    await expect(page.getByRole('alert')).toContainText('other-org')
    await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toBeVisible()
    await expectNoSeriousViolations(page)

    await page.goto(`/o/${org.slug}/settings/git?error=github_unavailable`)
    await expect(page.getByRole('alert')).toHaveText('GitHub did not answer. Try again in a moment.')
    await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toBeVisible()

    const raw = '<b>meteor_strike</b>'
    await page.goto(`/o/${org.slug}/settings/git?error=${encodeURIComponent(raw)}`)
    await expect(page.getByRole('alert')).toHaveText(en('cloud.github.installError.other'))
    await expect(page.locator('body')).not.toContainText('meteor_strike')
  })

  test('an editor in an organisation without an installation is asked to ask an owner or admin, with no install button', async ({ page, org, addMember, signInAs }) => {
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', `/o/${org.slug}/agents/new`)
    await expect(page.getByText(en('cloud.newWorkspace.askAdmin', { org: org.name }))).toBeVisible()
    await expect(page.getByRole('button', { name: en('cloud.common.copyLink') })).toBeVisible()
    await expect(page.getByRole('button', { name: en('cloud.github.install') })).toHaveCount(0)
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

  test('the time zone is preset to the browser’s, and a double click on Create sends one request and makes one workspace', async ({ page, org }) => {
    const creates = recordCreates(page)
    await page.goto(`/o/${org.slug}/agents/new`)
    await choose(page, `${installed.account}/hello-world`)
    await expect(page.getByLabel(en('cloud.newWorkspace.name.label'))).toHaveValue('hello-world')
    // The context runs in Asia/Kolkata; Chromium's ICU names it by its older IANA link, Asia/Calcutta. The preset is
    // whatever name the browser resolves, and the platform takes either (isTimeZone).
    const browserZone = await page.evaluate(() => Intl.DateTimeFormat().resolvedOptions().timeZone)
    expect(['Asia/Kolkata', 'Asia/Calcutta']).toContain(browserZone)
    await expect(page.getByLabel(en('cloud.newWorkspace.timeZone.label'))).toHaveValue(browserZone)
    await expectNoSeriousViolations(page)

    await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).dblclick()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
    expect(creates).toHaveLength(1)
    const body = creates[0]!.postDataJSON() as { name: string; repositoryIds: string[]; timeZone: string }
    expect(body).toEqual({ name: 'hello-world', repositoryIds: [installed.repositories[0]!.id], timeZone: browserZone })
    expect(creates[0]!.headers()['idempotency-key']).toMatch(/^[0-9a-f-]{36}$/)

    await page.goto(`/o/${org.slug}/agents`)
    await expect(page.locator('[data-group="yours"] tbody tr')).toHaveCount(1)
    await expect(page.locator('[data-group="yours"]')).toContainText(`${installed.account}/hello-world`)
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
    await expect(alert).toContainText(en('cloud.agents.quota.workspaces', { limit: 1 }))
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
    await expect(page.getByRole('button', { name: en('cloud.github.install') })).toBeVisible()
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

test.describe('the start-up view (needs the workspace page)', () => {
  test('starting, checking out and trusting a repository, then the project opens', async () => {
    test.fixme(true, 'needs WEB-05 M1')
  })

  test('a workspace with two repositories shows both and opens the first one’s project', async () => {
    test.fixme(true, 'needs WEB-05 M1')
  })

  test('a failed clone shows RUN-03’s failed state with Try again, which reaches ready after the fault is cleared', async () => {
    test.fixme(true, 'needs WEB-05 M1')
  })

  test('a workspace editor waits for the owner to trust, and the runner refuses their trust call', async () => {
    test.fixme(true, 'needs WEB-05 M1')
  })

  test('axe on each start-up phase at 1280 px and 390 px, and names with HTML shown as text', async () => {
    test.fixme(true, 'needs WEB-05 M1')
  })
})
