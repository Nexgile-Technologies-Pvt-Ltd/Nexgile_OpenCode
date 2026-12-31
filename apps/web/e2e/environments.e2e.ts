/**
 * MCH-3's page of environments (docs/cloud/environments.md) in the browser.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; skips without them): an owner adds a repository, its build runs in a container while the page
 * follows it, and a new workspace starts with what the build installed; then a step breaks, the page shows where and what it printed, and the version
 * before it stays in use. On any stack, with the platform's answers put in: what each state looks like, what editors, viewers and an organisation
 * without the switch see, the refusals, "Also for builds" at a secret, and axe at 1280 and 390 px.
 */
import type { Page, Route } from '@playwright/test'
import type { EnvironmentBuildDetails, EnvironmentBuildView, EnvironmentComparison, EnvironmentReading, EnvironmentView, EnvironmentWorkspaces } from '@nexgile/platform-client'
import { A, B, build, details, environment, step } from '../src/settings/__tests__/environments-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { signedInRequestContext } from './support/people.ts'
import { loadUntilShown } from './support/load.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { openTerminal } from './support/terminal.ts'
import { asOwner, deleteWorkspaces, trustRepositories } from './support/workspace.ts'

const FLAG = 'cloud.environments'
const environmentsPage = (org: TestOrg, query = '') => `/o/${org.slug}/settings/environments${query}`
const e = (key: string, values?: Record<string, string | number>) => en(`web.settings.environments.${key}`, values)

/** What the build installs is no file of the repository, so only a workspace that starts from it can have it. */
const DESCRIPTION = `steps:
  - mkdir -p node_modules/ready && echo "installed ahead" > node_modules/ready/index.txt
check: test -f node_modules/ready/index.txt
variables:
  SHOP_MODE: demo
`
const DEVCONTAINER = '{ "hostRequirements": { "cpus": 4 }, "image": "node:22", "forwardPorts": [5173] }\n'
const GITIGNORE = 'node_modules/\n'

const row = (page: Page, name: string) => page.locator('[data-settings-table="environments"] tbody tr', { hasText: name })
const version = (page: Page, number: number, state: string) => page.locator(`[data-build="${number}"][data-build-state="${state}"]`)

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(420_000)

  test('a repository is built ahead, a new workspace starts with it, and one that breaks changes nothing', async ({ page, org, fakeGithub }) => {
    const installed = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    const repository = installed.repositories[0]!
    await fakeGithub.pushCommit(repository.fullName, { '.gitignore': GITIGNORE, '.nexgile/environment.yaml': DESCRIPTION, '.devcontainer/devcontainer.json': DEVCONTAINER }, 'Say what the shop needs')
    await setFlag(FLAG, '--allow-org', org.slug)
    try {
      await page.goto(environmentsPage(org))
      await expect(page.getByRole('heading', { level: 1, name: e('title') })).toBeVisible()
      await expect(page.getByText(e('empty'))).toBeVisible()
      await page.getByRole('button', { name: e('add') }).click()
      const dialog = page.locator('dialog[data-settings-dialog="add-environment"]')
      await dialog.locator(`[data-repository="${repository.fullName}"]`).click()
      await dialog.getByRole('button', { name: e('addAndBuild') }).click()
      await expect(dialog).toHaveCount(0)
      await expect(page.getByText(e('added', { name: 'shop-demo' }))).toBeVisible()

      await expect(version(page, 1, 'good')).toBeVisible({ timeout: 240_000 })
      await expect(row(page, 'shop-demo')).toContainText(e('state.good'))
      await expect(row(page, 'shop-demo')).toContainText(e('version', { number: 1 }))
      const block = version(page, 1, 'good')
      await expect(block.locator('[data-build-row]')).toHaveCount(5)
      await expect(block.locator('[data-row-state="done"]')).toHaveCount(5)
      await expect(block.locator('[data-build-file]')).toContainText('SHOP_MODE: demo')
      await expect(block.locator('[data-build-not-understood]')).toContainText('hostRequirements')
      await block.getByRole('button', { name: e('logShow') }).click()
      await expect(block.getByRole('log')).toContainText('No secret in')
      await expectNoSeriousViolations(page)

      const workspaceId = await asOwner(org, async (client) => {
        const { workspace } = await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Starts ahead', repositoryIds: [repository.id] } })
        await expect.poll(async () => (await client.call('workspaces.get', { params: { orgId: org.id, workspaceId: workspace.id } })).workspace.state, { timeout: 120_000, intervals: [500, 1_000] }).toBe('running')
        return workspace.id
      })
      expect(workspaceId).toBeTruthy()
      await page.reload()
      await expect(page.locator('[data-environment-when]')).toContainText(e('workspaces_one', { count: 1 }))

      await fakeGithub.pushCommit(repository.fullName, { '.nexgile/environment.yaml': 'steps:\n  - echo before\n  - echo "no such package" >&2; exit 3\n' }, 'A step that breaks')
      await page.getByRole('button', { name: e('buildNow') }).click()
      await expect(version(page, 2, 'failed')).toBeVisible({ timeout: 240_000 })
      await expect(row(page, 'shop-demo')).toContainText(e('state.failedStays', { number: 2, used: 1 }))
      await expect(page.locator('[data-build-failure="step_failed"]')).toBeVisible()
      await expect(page.getByRole('log')).toContainText('no such package')
      await expect(page.getByText(e('goodStays', { number: 1 }))).toBeVisible()
      await expectNoSeriousViolations(page)
    } finally {
      await deleteWorkspaces(org)
      await setFlag(FLAG, '--remove-allow-org', org.slug)
    }
  })

  test('a real build is watched, stopped and started again; two versions are compared; back to the first, and a workspace opens with it', async ({ page, org, fakeGithub, consoleGuard }) => {
    test.setTimeout(600_000)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    const repository = repositories[0]!
    const says = (word: string, slow = '') => `steps:\n  - mkdir -p node_modules/ready && echo "${word}" > node_modules/ready/index.txt\n${slow}check: test -f node_modules/ready/index.txt\n`
    const push = (text: string, message: string) => fakeGithub.pushCommit(repository.fullName, { '.gitignore': GITIGNORE, '.nexgile/environment.yaml': text }, message)
    await push(says('the first', '  - for i in $(seq 1 600); do echo "line $i"; sleep 0.2; done\n'), 'A step that takes two minutes')
    await setFlag(FLAG, '--allow-org', org.slug)
    try {
      await page.goto(environmentsPage(org))
      await page.getByRole('button', { name: e('add') }).click()
      const dialog = page.locator('dialog[data-settings-dialog="add-environment"]')
      await dialog.locator(`[data-repository="${repository.fullName}"]`).click()
      await dialog.getByRole('button', { name: e('addAndBuild') }).click()

      // watched: the lines arrive while the step runs, without a reload
      const building = page.locator('[data-build="1"]')
      await expect(building.locator('[data-row-state="running"]')).toBeVisible({ timeout: 180_000 })
      if (!(await building.getByRole('log').count())) await building.getByRole('button', { name: e('logShow') }).click()
      await expect(building.getByRole('log')).toContainText('line 5', { timeout: 30_000 })
      const before = (await building.getByRole('log').innerText()).split('\n').length
      await expect.poll(async () => (await building.getByRole('log').innerText()).split('\n').length, { timeout: 15_000 }).toBeGreaterThan(before)

      // stopped, with what it printed until then
      await page.getByRole('button', { name: e('stop'), exact: true }).click()
      await expect(version(page, 1, 'stopped')).toBeVisible({ timeout: 60_000 })
      await expect(row(page, 'shop-demo')).toContainText(e('state.stopped', { number: 1 }))
      await expect(page.getByRole('button', { name: e('buildNow') })).toBeEnabled()

      // started again, from what the repository says now
      await push(says('the first'), 'Without the slow step')
      await page.getByRole('button', { name: e('buildNow') }).click()
      await expect(version(page, 2, 'good')).toBeVisible({ timeout: 240_000 })
      await push(says('the second'), 'Another word')
      await page.getByRole('button', { name: e('buildNow') }).click()
      await expect(version(page, 3, 'good')).toBeVisible({ timeout: 240_000 })

      // what differs
      const line = page.locator('[data-environment-compared="2:3"]')
      await expect(line).toContainText(e('compare.descriptionChanged'))
      await line.getByRole('button', { name: e('compare.open') }).click()
      const compared = page.locator('dialog[data-settings-dialog="compare-versions"]')
      await expect(compared.locator('[data-line="removed"]')).toContainText('the first')
      await expect(compared.locator('[data-line="added"]')).toContainText('the second')
      await compared.getByRole('button', { name: en('common.close') }).last().click()

      // back to the first, and a workspace has what that one installed
      await page.locator('[data-version-use="2"]').click()
      await expect(page.locator('[data-environment-pin="2"]')).toBeVisible()
      await expectNoSeriousViolations(page)
      const workspaceId = await asOwner(org, async (client) => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'From the first', repositoryIds: [repository.id] } })).workspace.id)
      await page.goto(`/o/${org.slug}/agents/w/${workspaceId}`)
      await loadUntilShown(page, async () => {}, page.getByRole('button', { name: en('cloud.ai.skipForNow') }), { guard: consoleGuard, timeout: 240_000 })
      await page.getByRole('button', { name: en('cloud.ai.skipForNow') }).click()
      await trustRepositories(page)
      const terminal = await openTerminal(page)
      await terminal.run('echo "it holds: $(cat node_modules/ready/index.txt)"', /^it holds: the first$/m)
    } finally {
      await deleteWorkspaces(org)
      await setFlag(FLAG, '--remove-allow-org', org.slug)
    }
  })
})

const C = '0198a000-0000-7000-8000-00000000000c'
const D = '0198a000-0000-7000-8000-00000000000d'
const FILES: EnvironmentReading['files'] = [
  { repository: 'acme/shop-demo', path: '.nexgile/environment.yaml', text: 'from: .devcontainer\npackages: [libvips]\nsteps: [npm ci]\ncheck: npm test -- --run smoke\nrebuild: nightly\nsecrets: [NPM_TOKEN]\n' },
  { repository: 'acme/shop-demo', path: '.devcontainer/devcontainer.json', text: '{ "hostRequirements": { "cpus": 4 } }\n' },
]
const reading: EnvironmentReading = {
  name: null, files: FILES, notes: [{ file: '.devcontainer/devcontainer.json', field: 'hostRequirements', state: 'not_understood', code: 'unknown' }], problems: [],
  packages: [], features: [], variables: [], secrets: ['NPM_TOKEN'], ports: [],
}

interface Answers {
  items: EnvironmentView[]
  mayManage?: boolean
  supported?: boolean
  versions?: EnvironmentBuildView[]
  build?(environmentId: string, number: number): EnvironmentBuildDetails
  /** The lines of the first step, when they are not the two that a good build has. */
  log?: readonly string[]
  compare?(from: number, to: number): EnvironmentComparison
  workspaces?: EnvironmentWorkspaces
}

/**
 * The platform's answers of this page, put in: states that a real build passes in a moment or reaches once in a thousand times. It gives back
 * each request that would change something,; `change` answers those.
 */
async function answerWith(page: Page, org: TestOrg, answers: Answers, change: (route: Route, path: string) => Promise<void> = route => route.abort()): Promise<string[]> {
  const asked: string[] = []
  const root = `/api/v1/orgs/${org.id}/environments`
  await page.route(url => url.pathname.startsWith(root), async (route) => {
    const { pathname, searchParams } = new URL(route.request().url())
    const path = pathname.slice(root.length)
    if (route.request().method() !== 'GET') {
      asked.push(`${route.request().method()} ${path} ${route.request().postData() ?? ''}`.trim())
      return change(route, path)
    }
    if (path === '') return route.fulfill({ json: { items: answers.items, mayManage: answers.mayManage ?? true, supported: answers.supported ?? true } })
    const [, id = '', kind, number, log] = path.split('/')
    const one = answers.items.find(item => item.id === id)
    if (!one) return route.fulfill({ status: 404, json: { error: { code: 'not_found', message: 'gone', requestId: 'r' } } })
    if (log) {
      const [after, limit] = [Number(searchParams.get('after') ?? 0), Number(searchParams.get('limit') ?? 1_000)]
      const all = answers.log ?? ['added 1,180 packages in 1m', 'Tests  42 passed']
      const lines = all.slice(after, after + limit).map((text, index) => ({ seq: after + index + 1, step: answers.log ? 0 : Math.min(after + index, 1), at: '2026-12-31T01:01:00.000Z', text }))
      return route.fulfill({ json: { lines, after: after + lines.length, more: after + lines.length < all.length, ended: true } })
    }
    const version = (n: number) => [...(answers.versions ?? []), one.latest, one.used].find(b => b?.number === n)
    if (kind === 'compare') {
      const [from, to] = [Number(searchParams.get('from')), Number(searchParams.get('to'))]
      return route.fulfill({ json: answers.compare?.(from, to) ?? { from: version(from), to: version(to), files: [], packages: null, commits: [] } })
    }
    if (!kind) return route.fulfill({ json: { environment: one, mayManage: true } })
    if (kind === 'workspaces') return route.fulfill({ json: answers.workspaces ?? { items: [], nextCursor: null, others: one.workspaces } })
    if (!number) {
      const all = answers.versions ?? [one.latest, one.used].filter((b, index, list): b is EnvironmentBuildView => b !== null && list.findIndex(other => other?.number === b.number) === index)
      const [from, limit] = [Number(searchParams.get('cursor') ?? 0), Number(searchParams.get('limit') ?? 50)]
      return route.fulfill({ json: { items: all.slice(from, from + limit), nextCursor: from + limit < all.length ? String(from + limit) : null } })
    }
    return route.fulfill({ json: { build: version(Number(number)), details: answers.build?.(id, Number(number)) ?? details({ reading, steps: [step(), step({ kind: 'check', label: 'npm test -- --run smoke', ms: 31_000 })] }) } })
  })
  return asked
}

const refuse = (route: Route, status: number, code: string, details?: unknown) => route.fulfill({ status, json: { error: { code, message: 'refused', requestId: 'r', details } } })

test.describe('with the answers put in', () => {
  test.beforeEach(async ({ org }) => setFlag(FLAG, '--allow-org', org.slug))
  test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

  const shop = environment({ id: A })
  const payments = environment({
    id: B, repositories: [{ id: B, fullName: 'acme/payment-service', removed: false }], used: build({ number: 8, bytes: 3_650_722_201 }),
    latest: build({ number: 9, state: 'failed', usable: false, failure: 'step_failed', bytes: null, progress: { step: 4, of: 5 } }),
  })
  const both = environment({
    id: C, repositories: [{ id: A, fullName: 'acme/shop-demo', removed: false }, { id: C, fullName: 'acme/warehouse', removed: false }], describedBy: 'organisation', description: 'repositories: [shop-demo, warehouse]\n',
    used: build({ number: 3 }), latest: build({ number: 4, state: 'building', phase: 'steps', usable: false, endedAt: null, seconds: null, bytes: null, progress: { step: 2, of: 5 } }),
  })

  test('each state in the table, the chosen one below it, its versions, on a computer and on a phone', async ({ page, org }) => {
    const versions = [build(), build({ number: 13, cause: 'nightly', causePath: null }), build({ number: 12, cause: 'nightly', causePath: null }), build({ number: 11, cause: 'person', causePath: null, askedBy: { userId: A, displayName: 'Olivia Owner' } })]
    await answerWith(page, org, { items: [shop, payments, both], versions })
    await page.setViewportSize({ width: 1440, height: 900 })
    await page.goto(environmentsPage(org))
    await expect(page.getByRole('navigation', { name: en('web.settings.navLabel') }).getByRole('link', { name: e('title') })).toHaveAttribute('aria-current', 'page')
    await expect(row(page, 'shop-demo').first()).toContainText(e('state.good'))
    await expect(row(page, 'payment-service')).toContainText(e('state.failedStays', { number: 9, used: 8 }))
    await expect(row(page, 'payment-service')).toContainText(e('stoppedAtStep', { step: 4 }))
    await expect(row(page, 'warehouse')).toContainText(e('state.step', { step: 2, of: 5 }))
    await expect(version(page, 14, 'good')).toContainText('npm test -- --run smoke')
    await expect(page.locator('[data-version]')).toHaveCount(4)
    await expect(page.locator('[data-version="14"]')).toContainText(e('nowUsed'))
    await expect(page.locator('[data-version="11"]')).toContainText(e('cause.person', { name: 'Olivia Owner' }))
    await expectNoSeriousViolations(page)
    if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/environments.png` })

    // An older version, then another environment; the address names it, so that a link opens the same one
    await page.locator('[data-version="13"]').getByRole('button', { name: e('versionLook', { number: 13 }) }).click()
    await expect(version(page, 13, 'good')).toBeVisible()
    await row(page, 'payment-service').getByRole('button').click()
    await expect(version(page, 9, 'failed')).toBeVisible()
    expect(new URL(page.url()).searchParams.get('environment')).toBe(B)
    await page.reload()
    await expect(version(page, 9, 'failed')).toBeVisible()

    await page.setViewportSize({ width: 390, height: 844 })
    await expect(row(page, 'payment-service')).toContainText(e('columnUsed'))
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true)
    await expectNoSeriousViolations(page)
    if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/environments-phone.png`, fullPage: true })
  })

  test('from a failed build to its reason in two clicks, back to a good version in one more, and out of the pin again', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const good = [build({ number: 8 }), build({ number: 7, cause: 'nightly', causePath: null }), build({ number: 6, usable: false, cause: 'nightly', causePath: null })]
    const broken = details({ reading, failedStep: 0, message: 'npm ci ended with exit code 1.', steps: [step({ state: 'failed', exitCode: 1 })] })
    const answers: Answers = { items: [shop, payments], versions: [payments.latest!, ...good], build: (_id, number) => (number === 9 ? broken : details({ reading })), log: ['npm error code ERESOLVE', 'npm error could not resolve react@19'] }
    let answer: (route: Route) => Promise<void> = route => refuse(route, 409, 'conflict', { reason: 'copy_gone', number: 7 })
    const asked = await answerWith(page, org, answers, route => answer(route))
    await page.goto(environmentsPage(org))
    // One: the environment. Its log is open at the step that failed.
    await row(page, 'payment-service').getByRole('button').click()
    await expect(page.locator('[data-build-failure="step_failed"]')).toBeVisible()
    await expect(page.getByRole('log')).toContainText('npm error could not resolve react@19')

    // Somebody cleaned up meanwhile: nothing changed, and the page says why
    await page.locator('[data-version-use="7"]').click()
    await expect(page.getByText(e('problem.copyGone', { number: 7 }))).toBeVisible()
    await expect(page.locator('[data-environment-pin]')).toHaveCount(0)
    await expect(page.locator('[data-version-use="6"]')).toHaveCount(0)

    // Two: the version of before. Enter, as whoever has no mouse presses it.
    const pinned = { ...payments, used: build({ number: 7 }), pin: { number: 7, by: { userId: A, displayName: 'Olivia Owner' }, at: new Date().toISOString() } }
    answer = async (route) => {
      answers.items = [shop, pinned]
      await route.fulfill({ json: { environment: pinned, mayManage: true } })
    }
    await page.locator('[data-version-use="7"]').press('Enter')
    await expect(page.locator('[data-environment-pin="7"]')).toContainText('Olivia Owner')
    await expect(page.locator('[data-version="7"]')).toContainText(e('nowUsed'))
    await expect(row(page, 'payment-service')).toContainText(e('pinnedShort'))
    await expect(page.locator('[data-environment-unpin]')).toBeFocused()
    await expectNoSeriousViolations(page)
    if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/environments-pin.png`, fullPage: true })

    answer = async (route) => {
      answers.items = [shop, payments]
      await route.fulfill({ json: { environment: payments, mayManage: true } })
    }
    await page.locator('[data-environment-unpin]').press('Enter')
    await expect(page.locator('[data-environment-pin]')).toHaveCount(0)
    await expect(page.locator('[data-environment-keep="8"]')).toBeFocused()
    expect(asked).toEqual([`PUT /${B}/pin {"number":7}`, `PUT /${B}/pin {"number":7}`, `DELETE /${B}/pin`])
  })

  test('a log that cannot be read: the state, the time and the step stay, and Try again reads on', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 500/)
    const broken = details({ reading, failedStep: 0, message: 'npm ci ended with exit code 1.', steps: [step({ state: 'failed', exitCode: 1 })] })
    await answerWith(page, org, { items: [payments], versions: [payments.latest!], build: () => broken, log: ['npm error code ERESOLVE'] })
    let away = true
    await page.route(url => url.pathname.endsWith('/log'), route => (away ? refuse(route, 500, 'internal') : route.fallback()))
    await page.goto(environmentsPage(org))
    await expect(page.locator('[data-build-failure="step_failed"]')).toBeVisible()
    await expect(page.locator('[data-build-message]')).toContainText('npm ci ended with exit code 1.')
    await expect(row(page, 'payment-service')).toContainText(e('state.failedStays', { number: 9, used: 8 }))
    await expect(page.locator('[data-build="9"] [data-row-state="failed"]')).toBeVisible()
    const again = page.locator('[data-build-log]').getByRole('button', { name: en('cloud.common.retry') })
    await expect(again).toBeVisible()
    await expectNoSeriousViolations(page)
    away = false
    await again.click()
    await expect(page.getByRole('log')).toContainText('npm error code ERESOLVE')
    await expect(again).toHaveCount(0)
  })

  test('two versions against each other: the line below the versions, and every package, line and commit in the window', async ({ page, org }) => {
    const versions = [build(), build({ number: 13, bytes: 2_235_983_462, commits: [{ repositoryId: A, branch: 'main', commit: '1111111c0000000000000000000000000000000a' }] }), build({ number: 12, state: 'failed', usable: false }), build({ number: 11 })]
    const added = Array.from({ length: 12 }, (_, i) => ({ ecosystem: 'npm' as const, name: `added-${i}`, from: [], to: ['1.0.0'], isDirect: false }))
    const changed = [{ ecosystem: 'npm' as const, name: 'vite', from: ['6.0.1'], to: ['6.0.3'], isDirect: true }, ...Array.from({ length: 30 }, (_, i) => ({ ecosystem: 'npm' as const, name: `inner-${i}`, from: ['1.0.0'], to: ['1.0.1'], isDirect: false }))]
    const asked: string[] = []
    await answerWith(page, org, {
      items: [shop], versions,
      compare: (from, to) => {
        asked.push(`${to} against ${from}`)
        return {
          from: versions.find(b => b.number === from)!, to: versions.find(b => b.number === to)!,
          files: [{ repository: 'acme/shop-demo', path: '.nexgile/environment.yaml', from: 'steps:\n  - npm install\ncheck: npm test\n', to: 'steps:\n  - npm ci\ncheck: npm test\n' }],
          packages: { changed, added, removed: [], counts: { changed: changed.length, added: 12, removed: 0 } },
          commits: [{ repositoryId: A, fullName: 'acme/shop-demo', from: '1111111c0000000000000000000000000000000a', to: '9f3ab21c0000000000000000000000000000000a', url: 'https://github.com/acme/shop-demo/compare/1111111...9f3ab21' }],
        }
      },
    })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(environmentsPage(org))
    const line = page.locator('[data-environment-compared="13:14"]')
    await expect(line).toContainText('14 against 13: other description, vite 6.0.1 → 6.0.3, 30 other packages changed, 12 packages more, +18 MB.')
    if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/environments-versions.png`, fullPage: true })
    await line.getByRole('button', { name: e('compare.open') }).click()
    const dialog = page.locator('dialog[data-settings-dialog="compare-versions"]')
    await expect(dialog.locator('[data-line="removed"]')).toContainText('- npm install')
    await expect(dialog.locator('[data-line="added"]')).toContainText('- npm ci')
    await expect(dialog.locator('[data-package="vite"]')).toContainText('6.0.1 → 6.0.3')
    await expect(dialog.locator('[data-package^="inner-"]')).toHaveCount(19)
    await dialog.getByRole('button', { name: e('compare.showAll', { number: 31 }) }).click()
    await expect(dialog.locator('[data-package^="inner-"]')).toHaveCount(30)
    await expect(dialog.getByRole('link', { name: e('compare.onHost') })).toHaveAttribute('href', /^https:\/\/github\.com\/acme\/shop-demo\/compare\//)
    await expectNoSeriousViolations(page)
    if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/environments-compare.png` })
    // Only versions that went well can be compared
    await expect(dialog.getByLabel(e('compare.from')).locator('option')).toHaveCount(3)
    await dialog.getByLabel(e('compare.from')).selectOption('11')
    await expect(dialog.locator('[data-comparison="11:14"]')).toBeVisible()
    expect(asked).toEqual(['14 against 13', '14 against 13', '14 against 11'])

    await page.setViewportSize({ width: 360, height: 780 })
    expect(await dialog.evaluate(el => el.scrollWidth <= el.clientWidth && document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true)
    await expectNoSeriousViolations(page)
    await dialog.getByRole('button', { name: en('common.close') }).last().click()
    await expect(line.getByRole('button')).toBeFocused()
  })

  test('300 versions, a log of 100,000 lines and names of 200 characters stay readable and quick', async ({ page, org }) => {
    const long = `acme/${'very-long-repository-name-'.repeat(8)}`.slice(0, 200)
    const versions = Array.from({ length: 300 }, (_, i) => build({ number: 300 - i, usable: i < 5, cause: 'watched', causePath: `${'deep/'.repeat(30)}${'x'.repeat(100)}.lock` }))
    const log = Array.from({ length: 100_000 }, (_, i) => `line ${i + 1} ✓ ${i % 50 === 0 ? 'x'.repeat(400) : 'installed'}`)
    await answerWith(page, org, { items: [environment({ repositories: [{ id: A, fullName: long, removed: false }], latest: versions[0]!, used: versions[0]! })], versions, log })
    await page.setViewportSize({ width: 360, height: 780 })
    await page.goto(environmentsPage(org))
    await expect(page.locator('[data-version]')).toHaveCount(10)
    await page.getByRole('button', { name: en('web.settings.table.loadMore') }).click()
    await expect(page.locator('[data-version]')).toHaveCount(20)
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true)
    // A version that the list has not read yet still has its address
    await page.goto(environmentsPage(org, `?environment=${A}&version=7`))
    await expect(version(page, 7, 'good')).toBeVisible()
    await page.getByRole('button', { name: e('logShow') }).click()
    const shown = page.getByRole('log')
    await expect(shown).toContainText('line 10000 ', { timeout: 15_000 })
    const more = page.getByRole('button', { name: e('logMore') })
    for (let read = 20_000; read <= 100_000; read += 10_000) {
      await more.click()
      await expect(shown).toContainText(`line ${read} `, { timeout: 20_000 })
    }
    await expect(page.locator('[data-build-log="ended"]')).toBeVisible()
    const waited = await page.evaluate(async () => {
      const at = performance.now()
      document.querySelector('[role="log"]')!.scrollTop = 0
      await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)))
      return performance.now() - at
    })
    expect(waited, 'scrolling through all of it').toBeLessThan(1_000)
  })

  test('Build now, Stop, Change and Delete, and what the page says when each is refused', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 409/)
    const answers: Answers = { items: [shop] }
    let answer: (route: Route) => Promise<void> = route => refuse(route, 409, 'conflict', { reason: 'already_building' })
    const asked = await answerWith(page, org, answers, route => answer(route))
    await page.goto(environmentsPage(org))

    await page.getByRole('button', { name: e('buildNow') }).click()
    await expect(page.getByText(e('problem.alreadyBuilding'))).toBeVisible()
    const running = build({ number: 15, state: 'waiting', usable: false, startedAt: null, endedAt: null, seconds: null, bytes: null, cause: 'person', causePath: null, commits: [] })
    answer = async (route) => {
      answers.items = [{ ...shop, latest: running }]
      await route.fulfill({ status: 201, json: { build: running, details: null } })
    }
    await page.getByRole('button', { name: e('buildNow') }).click()
    await expect(version(page, 15, 'waiting')).toBeVisible()
    await expect(row(page, 'shop-demo')).toContainText(e('version', { number: 14 }))

    answer = async (route) => {
      answers.items = [{ ...shop, latest: { ...running, stopping: true } }]
      await route.fulfill({ json: { build: { ...running, stopping: true }, details: null } })
    }
    await page.getByRole('button', { name: e('stop'), exact: true }).click()
    await expect(page.getByRole('button', { name: e('stopping') })).toBeDisabled()
    answers.items = [shop]
    await expect(page.getByRole('button', { name: e('buildNow') })).toBeVisible({ timeout: 10_000 })
    expect(asked).toEqual([`POST /${A}/builds`, `POST /${A}/builds`, `POST /${A}/builds/15/stop`])

    // Somebody else saved while the form was open: nothing is overwritten
    asked.length = 0
    await page.getByRole('button', { name: e('change'), exact: true }).click()
    const change = page.locator('dialog[data-settings-dialog="change-environment"]')
    await expect(change.getByRole('button', { name: e('save'), exact: true })).toBeDisabled()
    await change.getByLabel(e('nameLabel')).fill('The shop')
    answer = route => refuse(route, 409, 'version_conflict', { version: 2 })
    await change.getByRole('button', { name: e('save'), exact: true }).click()
    await expect(change.getByText(e('problem.changedMeanwhile'))).toBeVisible()
    expect(asked).toEqual([`PATCH /${A} ${JSON.stringify({ name: 'The shop', version: 1 })}`])
    answer = async (route) => {
      answers.items = [{ ...shop, name: 'The shop', version: 2 }]
      await route.fulfill({ json: { environment: answers.items[0], mayManage: true } })
    }
    await change.getByRole('button', { name: e('save'), exact: true }).click()
    await expect(change).toHaveCount(0)
    await expect(row(page, 'The shop')).toContainText('acme/shop-demo')

    await page.getByRole('button', { name: e('delete'), exact: true }).click()
    const gone = page.locator('dialog[data-settings-dialog="delete-environment"]')
    await expect(gone).toContainText(e('deleteText'))
    await expectNoSeriousViolations(page)
    answer = async (route) => {
      answers.items = []
      await route.fulfill({ status: 204 })
    }
    await gone.getByRole('button', { name: e('delete'), exact: true }).click()
    await expect(page.getByText(e('deleted', { name: 'The shop' }))).toBeVisible()
    await expect(page.getByText(e('empty'))).toBeVisible()
  })

  test('several repositories: the platform names each mistake of the text with its line, and nothing that was typed is lost', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of (400|409)/)
    const asked = await answerWith(page, org, { items: [both] }, (route) => {
      const body = route.request().postDataJSON() as { description?: string }
      return body.description?.includes('warehouse')
        ? refuse(route, 409, 'conflict', { reason: 'exists', environmentId: C })
        : refuse(route, 400, 'validation_failed', [{ path: 'body.description', message: 'line 3, steps: must be a list' }])
    })
    await page.goto(environmentsPage(org))
    await page.getByRole('button', { name: e('add') }).click()
    const dialog = page.locator('dialog[data-settings-dialog="add-environment"]')
    await dialog.getByRole('radio', { name: e('bySeveral') }).check()
    const text = dialog.locator('[data-environment-field="description"]')
    await text.fill('repositories: [shop-demo]\nname: Shop\nsteps: 7\n')
    await expectNoSeriousViolations(page)
    await dialog.getByRole('button', { name: e('addAndBuild') }).click()
    await expect(dialog.locator('[data-environment-problem] li')).toHaveText(['line 3, steps: must be a list'])
    await expect(text).toHaveValue('repositories: [shop-demo]\nname: Shop\nsteps: 7\n')
    await text.fill('repositories: [shop-demo, warehouse]\n')
    await expect(dialog.locator('[data-environment-problem]')).toHaveCount(0)
    await dialog.getByRole('button', { name: e('addAndBuild') }).click()
    await expect(dialog.getByText(e('problem.exists'))).toBeVisible()
    await dialog.getByRole('button', { name: e('showThere') }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator(`[data-environment="${C}"]`)).toBeVisible()
    expect(asked).toHaveLength(2)
  })

  test('a repository that is not connected any more, machines that cannot be copied, and a list that cannot be read', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 500/)
    const away = environment({ id: D, repositories: [{ id: D, fullName: 'acme/old-shop', removed: true }] })
    const answers: Answers = { items: [away], supported: false }
    await answerWith(page, org, answers)
    await page.goto(environmentsPage(org))
    await expect(row(page, 'old-shop')).toContainText(e('state.removed'))
    await expect(page.getByText(e('repositoryAway', { name: 'acme/old-shop' }))).toBeVisible()
    await expect(page.getByText(e('notSupported'))).toBeVisible()
    await expect(page.getByRole('button', { name: e('buildNow') })).toBeDisabled()
    await expect(page.getByRole('button', { name: e('add') })).toHaveCount(0)
    await expectNoSeriousViolations(page)

    await page.unrouteAll({ behavior: 'wait' })
    await page.route(`**/api/v1/orgs/${org.id}/environments`, route => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'broken', requestId: 'req-7' } } }))
    await page.reload()
    await expect(page.locator('main')).toContainText('req-7')
    await page.unrouteAll({ behavior: 'wait' })
    await answerWith(page, org, { items: [] })
    await page.getByRole('button', { name: en('common.retry') }).click()
    await expect(page.getByText(e('empty'))).toBeVisible()
  })
})

test('editors and viewers see the states and nothing of a build; the platform refuses them, and another organisation finds nothing', async ({ page, org, fakeGithub, addMember, signInAs }) => {
  const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
  await setFlag(FLAG, '--allow-org', org.slug)
  try {
    const shown = await asOwner(org, async client => (await client.call('environments.create', { params: { orgId: org.id }, body: { repositoryId: repositories[0]!.id } })).environment)
    for (const [email, role] of [['editor@acme.test', 'editor'], ['viewer@acme.test', 'viewer']] as const) {
      await addMember(org, email, role)
      await signInAs(page, email, environmentsPage(org))
      await expect(row(page, 'shop-demo')).toBeVisible()
      await expect(page.locator('[data-build-hidden]')).toContainText(e('hiddenRole'))
      for (const name of ['add', 'buildNow', 'stop', 'change', 'delete']) await expect(page.getByRole('button', { name: e(name), exact: true }), `${role}: ${name}`).toHaveCount(0)
      await expectNoSeriousViolations(page)
      const { request } = await signedInRequestContext(email)
      try {
        const refused = await platformClient(request).call('environments.build', { params: { orgId: org.id, environmentId: shown.id } }).catch(error => error)
        expect(refused, role).toMatchObject({ status: 403 })
      } finally {
        await request.dispose()
      }
    }
    const { request } = await signedInRequestContext('owner@globex.test')
    try {
      const hidden = await platformClient(request).call('environments.get', { params: { orgId: org.id, environmentId: shown.id } }).catch(error => error)
      expect(hidden).toMatchObject({ status: 404 })
    } finally {
      await request.dispose()
    }
  } finally {
    await setFlag(FLAG, '--remove-allow-org', org.slug)
  }
})

test('without the switch there is no page, no entry in the navigation and no "Also for builds"; with it a secret says so', async ({ page, org }) => {
  await page.goto(`/o/${org.slug}/settings/secrets`)
  const nav = page.getByRole('navigation', { name: en('web.settings.navLabel') })
  const add = page.getByRole('button', { name: en('web.settings.secrets.add'), exact: true })
  const dialog = page.locator('dialog[data-settings-dialog="add-secret"]')
  await add.click()
  await expect(dialog.locator('[data-secret-field="share"]')).toBeVisible()
  await expect(dialog.locator('[data-secret-field="for-builds"]')).toHaveCount(0)
  await expect(nav.getByRole('link', { name: e('title') })).toHaveCount(0)
  await page.goto(environmentsPage(org))
  await expect(page.locator('[data-settings-table="environments"]')).toHaveCount(0)
  await expect(page.getByRole('heading', { level: 1, name: e('title') })).toHaveCount(0)

  await setFlag(FLAG, '--allow-org', org.slug)
  try {
    await page.goto(`/o/${org.slug}/settings/secrets`)
    await expect(nav.getByRole('link', { name: e('title') })).toBeVisible()
    await add.click()
    await dialog.locator('[data-secret-field="name"]').fill('NPM_TOKEN')
    await dialog.getByLabel(en('web.settings.secrets.value'), { exact: true }).fill(`value-${Date.now()}`)
    await dialog.locator('[data-secret-field="for-builds"]').click()
    await expect(dialog).toContainText(en('web.settings.secrets.forBuildsHint'))
    await expectNoSeriousViolations(page)
    await dialog.getByRole('button', { name: en('web.settings.secrets.save'), exact: true }).click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-row-key="NPM_TOKEN"] [data-secret-for-builds="true"]')).toBeVisible()
    const listed = await asOwner(org, client => client.call('secrets.org.list', { params: { orgId: org.id } }))
    expect(listed.items.find(secret => secret.name === 'NPM_TOKEN')).toMatchObject({ forBuilds: true })
  } finally {
    await setFlag(FLAG, '--remove-allow-org', org.slug)
  }
})
