/**
 * MCH-5: Docker and system packages of workspaces (docs/cloud/docker-in-a-workspace.md) in the browser.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them): an owner sets the limits, a container starts from the terminal
 * with an image that is made of the workspace's own files (nothing is fetched), the card of the workstream shows it with its port, which opens in the
 * Browser panel, a refused container says why, and "Delete everything", the workspace's switch and the organisation's each do what they say. On any
 * stack, with the platform's answers put in: what editors and viewers see, a place that cannot have Docker, a change by somebody else, the usage of a
 * period, the hosts under Network access, and axe at 1280 and 390 px.
 */
import type { Page, Route } from '@playwright/test'
import type { OrgContainers, UsageContainers } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { inTerminal, newChat, readyWorkspace, shot } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { asOwner, deleteWorkspaces } from './support/workspace.ts'

const FLAG = 'cloud.containers'
const settings = (org: TestOrg, page: string) => `/o/${org.slug}/settings/${page}`
const c = (key: string, values?: Record<string, string | number>) => en(`web.settings.workspaces.containers.${key}`, values)
const d = (key: string, values?: Record<string, string | number>) => en(`cloud.docker.${key}`, values)

const read = (page: Page, path: string) => page.evaluate((file) => (window as unknown as { electronAPI: { readFile(path: string): Promise<string> } }).electronAPI.readFile(file).catch(() => ''), path)

/** An image out of the workspace's own Python: nothing has to be fetched. Its container serves the folder that it starts in. */
const IMAGE = `set -e
cd "$(mktemp -d "$HOME/.cache/image.XXXX")"
{ command -v python3 | xargs realpath; python3 -c 'import sys, sysconfig; print(sysconfig.get_path("stdlib"))'; } > names
ldd "$(head -1 names)" $(find "$(tail -1 names)/lib-dynload" -name '*.so') | grep -oE '/[^ ]+\\.so[^ ]*' | sort -u >> names
tar -chf - --exclude=test --exclude=__pycache__ --exclude=site-packages -T names 2> /dev/null | docker import -c "ENTRYPOINT [\\"$(head -1 names)\\"]" - shop:test
`

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.use({ actionTimeout: 20_000 })
  test.afterEach(async ({ org }) => {
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test('a container from the terminal is in the workstream\'s card with its port, and each switch does what it says', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(420_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)

    await page.goto(settings(org, 'workspaces'))
    const panel = page.locator('[data-org-containers]')
    await expect(panel).toHaveAttribute('data-org-containers', 'on')
    await panel.getByLabel(c('memory')).selectOption('1024')
    await panel.getByLabel(c('disk')).selectOption('4')
    await panel.getByRole('button', { name: c('save') }).click()
    await expect(panel).toContainText(c('savedLimits'))

    const { folder } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel }, 'medium', { 'image.sh': IMAGE, 'site/index.html': '<title>Shop</title><h1>Shop in a container</h1>\n' })
    const dialog = page.getByTestId('project-settings-dialog')
    const open = async () => {
      if (await page.getByTestId('project-header-icon').count() === 0) await page.getByRole('main').getByRole('button', { name: 'hello-world', exact: true }).first().click()
      await page.getByTestId('project-header-icon').click()
      await dialog.locator('[data-settings-section="environment"]').click()
      await dialog.getByTestId('system-packages').scrollIntoViewIfNeeded()
    }
    const card = dialog.getByTestId('docker')
    await open()
    await expect(card).toHaveAttribute('data-status', 'ready')
    await expect(card).toContainText(d('limits', { used: '0 MB', disk: '4 GB', memory: '1 GB' }))
    await expectNoSeriousViolations(page, { include: '[data-testid="project-settings-dialog"]' })
    await shot(page, 'docker-ready')
    await page.keyboard.press('Escape')

    await newChat(page)
    await inTerminal(page, 'bash image.sh && docker run -d --name web -p 8080:8080 -v "$PWD/site:/site" -w /site shop:test -m http.server 8080 && docker run --privileged shop:test -V > refused.txt 2>&1; echo over > over.txt')
    // An empty chat goes with its terminal when the person leaves it
    await expect.poll(() => read(page, `${folder}/over.txt`), { timeout: 60_000 }).toContain('over')
    await open()
    await expect(card).toHaveAttribute('data-status', 'running', { timeout: 90_000 })
    await expect(card.getByTestId('docker-port-8080')).toBeVisible({ timeout: 60_000 })
    await expect(card.getByRole('status')).toContainText('1 container runs')
    await shot(page, 'docker-running')
    expect(await read(page, `${folder}/refused.txt`)).toContain('Not allowed in a workspace: --privileged')

    await card.getByTestId('docker-port-8080').click()
    await expect(dialog).toHaveCount(0)
    await expect(page.locator('[data-browser-live-view]')).toHaveAttribute('data-live-state', 'live', { timeout: 60_000 })
    await expect(page.locator('[data-browser-live-view]')).toBeInViewport()
    await shot(page, 'docker-page')

    await open()
    await card.getByRole('switch').click()
    await expect(card).toHaveAttribute('data-status', 'turned-off', { timeout: 30_000 })
    await expect(card.getByTestId('docker-port-8080')).toHaveCount(0)
    await card.getByRole('switch').click()
    await expect(card).toHaveAttribute('data-status', 'ready')
    await card.getByTestId('docker-reset').click()
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: d('reset.title') }))
    await question.getByRole('button', { name: d('reset.button') }).click()
    await expect(page.getByText(d('reset.done'))).toBeVisible({ timeout: 30_000 })
    await expect(card).toContainText(d('limits', { used: '0 MB', disk: '4 GB', memory: '1 GB' }))

    // A name that Debian does not have, or no way to Debian: said, and nothing is added
    const packages = dialog.getByTestId('system-packages')
    await packages.getByLabel(d('packages.names')).fill('no such thing!')
    await expect(packages).toContainText(d('packages.wrong', { name: 'thing!' }))
    await expect(packages.getByRole('button', { name: d('packages.add') })).toBeDisabled()

    // An admin turns it off for everybody: the card says who can turn it on
    await asOwner(org, async (client) => {
      const { version, memoryMb, diskGb } = await client.call('orgs.containers.get', { params: { orgId: org.id } })
      await client.call('orgs.containers.set', { params: { orgId: org.id }, body: { isOn: false, memoryMb, diskGb, version } })
    })
    await expect(card).toHaveAttribute('data-status', 'not-allowed', { timeout: 60_000 })
    await expect(card.getByRole('switch')).toHaveCount(0)
    await expect(card).toContainText('turned off for your organisation')
    // And without the switch of the platform nothing of it is there
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await expect(card).toHaveCount(0, { timeout: 60_000 })
  })
})

test.describe('on the pages of the settings', () => {
  const A = '01a2273d-97a2-7000-9e62-900000000001'
  const stored = (over: Partial<OrgContainers> = {}): OrgContainers => ({ isOn: true, memoryMb: 2048, diskGb: 8, version: 3, places: { works: 2, cannot: 0, reason: null }, ...over })
  const WHY = 'Docker is not available in this workspace: its machine has an ARM processor, and Docker needs one of the kind x86-64.'
  const answers = (page: Page, answer: (route: Route) => Promise<void>) => page.route(/\/api\/v1\/orgs\/[^/]+\/settings\/containers$/, answer)
  const panel = (page: Page) => page.locator('[data-org-containers]')

  test.beforeEach(async ({ org }) => { await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug) })
  test.afterEach(async ({ org }) => { await setFlag(FLAG, '--remove-allow-org', org.slug) })

  test('an owner turns it off and on, and somebody else\'s change is shown before it is written over', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/409 \(Conflict\)/)
    await page.goto(settings(org, 'workspaces'))
    await expect(panel(page)).toHaveAttribute('data-org-containers', 'on')
    await panel(page).getByRole('switch', { name: c('label') }).click()
    await expect(panel(page)).toContainText(c('savedOff'))
    await page.reload()
    await expect(panel(page)).toHaveAttribute('data-org-containers', 'off')
    await asOwner(org, client => client.call('orgs.containers.set', { params: { orgId: org.id }, body: { isOn: true, memoryMb: 4096, diskGb: 24, version: 1 } }))
    await panel(page).getByRole('switch').click()
    await expect(panel(page)).toContainText(c('changedElsewhere'))
    await expect(panel(page)).toHaveAttribute('data-org-containers', 'on')
    await expect(panel(page).getByLabel(c('memory'))).toHaveValue('4096')
    await expectNoSeriousViolations(page)
    await shot(page, 'docker-settings')
    await page.setViewportSize({ width: 390, height: 844 })
    await expectNoSeriousViolations(page)
    await panel(page).scrollIntoViewIfNeeded()
    await shot(page, 'docker-settings-phone')
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(390)
  })

  test('an editor and a viewer read it; without the switch there is nothing', async ({ page, org, addMember, signInAs }) => {
    await addMember(org, 'editor@acme.test', 'editor')
    await signInAs(page, 'editor@acme.test', settings(org, 'workspaces'))
    await expect(panel(page)).toContainText(c('onReadOnly', { memory: '2 GB', disk: '8 GB' }))
    await expect(panel(page).getByRole('switch')).toHaveCount(0)
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await page.reload()
    await expect(page.locator('#settings-workspaces')).toBeVisible()
    await expect(panel(page)).toHaveCount(0)
  })

  test('where no machine can have it, it cannot be turned on and the page says why', async ({ page, org }) => {
    await answers(page, route => route.fulfill({ json: stored({ isOn: false, places: { works: 0, cannot: 2, reason: WHY } }) }))
    await page.goto(settings(org, 'workspaces'))
    await expect(panel(page)).toContainText(c('notPossible', { reason: WHY }))
    await expect(panel(page).getByRole('switch')).toBeDisabled()
  })

  test('the use of a period, and the hosts of images under Network access', async ({ page, org }) => {
    const usage: UsageContainers = {
      period: { start: '2026-12-01', end: '2026-12-31' }, more: 0, total: { workspaces: 1, seconds: 5_400 },
      items: [{ workspaceId: A, workspaceName: 'shop', isGone: false, seconds: 5_400, memoryBytes: 1.5 * 1024 ** 3, diskBytes: 3 * 1024 ** 3, packages: 2, packagesBytes: 700 * 1024 ** 2 }],
    }
    await page.route(/\/api\/v1\/orgs\/[^/]+\/usage\/containers/, route => route.fulfill({ json: usage }))
    await page.goto(settings(org, 'usage'))
    await expect(page.locator(`[data-usage-container="${A}"]`)).toContainText(/shop.*1 hr 30 min.*1.5 GB.*3 GB.*2 \(700 MB\)/)
    await expectNoSeriousViolations(page)
    await page.locator('[data-usage-containers]').scrollIntoViewIfNeeded()
    await shot(page, 'docker-usage')

    await page.goto(settings(org, 'network'))
    await page.getByRole('button', { name: en('web.settings.network.presetDockerHub') }).click()
    await page.getByRole('button', { name: en('web.settings.network.presetDebian') }).click()
    await expect(page.locator('[data-network-hosts]')).toHaveValue(/registry-1\.docker\.io[^]*deb\.debian\.org/)
    await shot(page, 'docker-network')
    await page.getByRole('button', { name: en('web.settings.network.save') }).click()
    await expect.poll(async () => (await asOwner(org, client => client.call('orgs.egress.get', { params: { orgId: org.id } }))).allowedHosts).toContain('auth.docker.io')
  })
})
