/**
 * Environments beside workspaces (MCH-4, docs/cloud/environments.md, "A new workspace") in the browser.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; skips without them): a workspace made on the page starts from the version that the page
 * named; after a second build the open workspace says so, "Start fresh" makes another one beside it that has what the second build installed, and
 * the first one stays with what was changed in it. On any stack, with the answers put in: each thing that New workspace can say, on a computer and
 * on phones, and nothing of it without the switch.
 */
import { execFileSync, spawnSync } from 'node:child_process'
import type { Page } from '@playwright/test'
import { ENVIRONMENTS_LIMITS, type EnvironmentChoice, type EnvironmentVersion, type WorkspaceEnvironment } from '@nexgile/platform-client'
import { build } from '../src/settings/__tests__/environments-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test, type InstalledApp, type TestOrg } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { FLAG as OWN_MACHINES, picture, place, placesAre, placeSelect } from './support/machines-page.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { en } from './support/session-checks.ts'
import { sideways } from './support/sideways.ts'
import { asOwner, deleteWorkspaces, trustRepositories } from './support/workspace.ts'

const FLAG = 'cloud.environments'
const c = (key: string, values?: Record<string, string | number>) => en(`cloud.newWorkspace.environment.${key}`, values)
const w = (key: string, values?: Record<string, string | number>) => en(`cloud.workspace.environment.${key}`, values)
const e = (key: string, values?: Record<string, string | number>) => en(`web.settings.environments.${key}`, values)

const chosen = (page: Page) => page.locator('[data-chosen-environment]')
const notice = (page: Page) => page.locator('[data-newer-environment]')
const freshDialog = (page: Page) => page.locator('dialog[data-settings-dialog="start-fresh"]')
/** Names stand between signs that keep their direction apart (display.ts). */
const plain = async (text: Promise<string | null>) => ((await text) ?? '').replace(/[\u2066-\u2069]/g, '')

/** What a build installs is no file of the repository, so only a workspace that starts from it can have it. */
const INSTALLED = 'node_modules/ready/index.txt'
const describedAs = (installs: string) => `name: The shop\nsteps:\n  - mkdir -p node_modules/ready && echo "${installs}" > node_modules/ready/index.txt\n`

/** What a command in the workspace's own container prints; '' while there is none, or while the file is not there yet. */
function inWorkspace(workspaceId: string, command: string): string {
  const container = execFileSync('docker', ['ps', '-q', '--filter', `label=nexgile.workspace=${workspaceId}`, '--filter', 'name=^nexgile-runner-'], { encoding: 'utf8' }).trim()
  return container ? spawnSync('docker', ['exec', container, 'sh', '-c', command], { encoding: 'utf8', timeout: 30_000 }).stdout.trim() : ''
}

test.describe('with runner containers', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(480_000)
  test.afterEach(async ({ page, org }) => {
    await page.goto('about:blank')
    await deleteWorkspaces(org)
    await setFlag(FLAG, '--remove-allow-org', org.slug)
  })

  test('a workspace starts from the version that the page named; a newer one is offered, and Start fresh makes another one beside it', async ({ page, org, fakeGithub, consoleGuard, addMember, signInAs }) => {
    const installed = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    const repository = installed.repositories[0]!
    await fakeGithub.pushCommit(repository.fullName, { '.gitignore': 'node_modules/\n', '.nexgile/environment.yaml': describedAs('version one') }, 'Say what the shop needs')
    await setFlag(FLAG, '--allow-org', org.slug)
    const good = (environmentId: string, number: number) => expect.poll(() => asOwner(org, async client => (await client.call('environments.get', { params: { orgId: org.id, environmentId } })).environment.used?.number ?? null), { timeout: 240_000, intervals: [1_000] }).toBe(number)
    const environmentId = await asOwner(org, async client => (await client.call('environments.create', { params: { orgId: org.id }, body: { repositoryId: repository.id } })).environment.id)

    // While the first build runs, the page says that a workspace would start without it
    await page.goto(`/o/${org.slug}/agents/new`)
    await page.getByRole('checkbox', { name: repository.fullName }).check({ timeout: 20_000 })
    await expect(chosen(page)).toContainText(c('building').replace('{{name}}', '').trim())
    await good(environmentId, 1)
    // ... and by itself that there is one, once it is good
    await expect(chosen(page)).toHaveAttribute('data-chosen-environment', environmentId, { timeout: 40_000 })
    expect(await plain(chosen(page).textContent())).toContain('The shop, version 1')
    await expectNoSeriousViolations(page)
    await chosen(page).scrollIntoViewIfNeeded()
    await picture(page, 'environments-new-workspace')
    await page.getByLabel(en('cloud.newWorkspace.name.label'), { exact: true }).fill('Shop work')
    await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
    await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}`))
    const first = /\/w\/([0-9a-f-]{36})/.exec(page.url())![1]!
    await expect.poll(() => inWorkspace(first, `cat "$(find /data -path '*/${INSTALLED}' | head -1)"`), { timeout: 120_000, intervals: [1_000] }).toBe('version one')
    await trustRepositories(page).catch(() => {})
    await expect(notice(page)).toHaveCount(0)

    // A second build: the open workspace offers it
    await fakeGithub.pushCommit(repository.fullName, { '.nexgile/environment.yaml': describedAs('version two') }, 'The shop needs more')
    await asOwner(org, client => client.call('environments.build', { params: { orgId: org.id, environmentId } }).catch((error: unknown) => { if (!String(error).includes('conflict')) throw error }))
    await good(environmentId, 2)
    await loadUntilShown(page, () => page.reload(), notice(page), { guard: consoleGuard })
    expect(await plain(notice(page).textContent())).toContain('There is a newer version of the environment The shop: 2. This workspace began with version 1.')
    await picture(page, 'environments-newer')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    await page.emulateMedia({ colorScheme: 'light' })

    // With the keyboard alone: the window says what comes along and what stays, Escape goes back to the button
    const button = notice(page).getByRole('button', { name: w('startFresh') })
    await button.focus()
    await page.keyboard.press('Enter')
    await expect(freshDialog(page)).toBeVisible()
    expect(await plain(freshDialog(page).getByRole('heading').first().textContent())).toBe('Start fresh from The shop, version 2')
    await expect(freshDialog(page).locator('[data-fresh-list="keeps"]')).toContainText(repository.fullName)
    await expect(freshDialog(page).locator('[data-fresh-list="leaves"]')).toContainText(w('fresh.notPushed'))
    await expect(freshDialog(page).getByRole('textbox')).toHaveValue('Shop work 2')
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
      await picture(page, `environments-fresh-${colorScheme}`)
    }
    await page.emulateMedia({ colorScheme: 'light' })
    await page.keyboard.press('Escape')
    await expect(freshDialog(page)).toHaveCount(0)
    await expect(button).toBeFocused()

    await page.keyboard.press('Enter')
    await freshDialog(page).getByRole('textbox').fill('Shop work, fresh')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(url => url.pathname.includes('/agents/w/') && !url.pathname.includes(first), { timeout: 20_000 })
    const second = /\/w\/([0-9a-f-]{36})/.exec(page.url())![1]!
    await expect.poll(() => inWorkspace(second, `cat "$(find /data -path '*/${INSTALLED}' | head -1)"`), { timeout: 120_000, intervals: [1_000] }).toBe('version two')
    expect(inWorkspace(first, `cat "$(find /data -path '*/${INSTALLED}' | head -1)"`), 'the first one keeps what it began with').toBe('version one')
    await expect(notice(page)).toHaveCount(0)

    // Settings of the old one say it too, and its "Not now" holds after a reload
    await loadUntilShown(page, () => page.goto(`/o/${org.slug}/agents/w/${first}`), notice(page), { guard: consoleGuard })
    await notice(page).getByRole('button', { name: w('notNow') }).click()
    await expect(notice(page)).toHaveCount(0)
    await page.goto(`/o/${org.slug}/agents`)
    const row = page.locator(`tr[data-workspace-id="${first}"]`)
    await row.getByRole('button', { name: en('cloud.agents.action.settings') }).click()
    const of = page.locator('[data-workspace-environment]')
    await expect(of).toContainText('version 1')
    await expect(of).toContainText(w('newer').split('{{')[0]!)
    await expect(of.getByRole('button', { name: w('startFresh') })).toBeVisible()
    await expectNoSeriousViolations(page)
    await page.keyboard.press('Escape')

    // The page of the environment names both, each with its version
    await page.goto(`/o/${org.slug}/settings/environments?environment=${environmentId}`)
    await expect(page.locator(`[data-environment-workspace="${first}"]`)).toContainText(e('version', { number: 1 }))
    await expect(page.locator(`[data-environment-workspace="${second}"]`)).toContainText(e('version', { number: 2 }))
    await expect(page.locator(`[data-environment-workspace="${second}"]`).getByRole('link')).toHaveAttribute('href', new RegExp(second))
    await expectNoSeriousViolations(page)
    await page.locator('[data-environment-workspace]').first().scrollIntoViewIfNeeded()
    await picture(page, 'environments-workspaces')

    // Somebody else sees how many there are, and none of them
    await addMember(org, 'viewer@acme.test', 'viewer')
    await signInAs(page, 'viewer@acme.test', `/o/${org.slug}/settings/environments?environment=${environmentId}`)
    await expect(page.locator('[data-environment-workspaces-others="2"]')).toHaveText(e('usedBy.others_other', { count: 2 }))
    await expect(page.locator('[data-environment-workspace]')).toHaveCount(0)
  })
})

test.describe('with the answers put in', () => {
  let installed: InstalledApp
  test.beforeEach(async ({ org, fakeGithub }) => {
    installed = await fakeGithub.installApp(org, { repositories: ['shop-demo', 'hello-world'] })
    await setFlag(FLAG, '--allow-org', org.slug)
  })
  test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

  const ENVIRONMENT = '0198a000-0000-7000-8000-00000000000e'
  const version = (over: Partial<EnvironmentVersion> = {}): EnvironmentVersion => ({ id: ENVIRONMENT, name: 'The shop', folder: '', repositories: [{ id: installed.repositories[0]!.id, fullName: installed.repositories[0]!.fullName, removed: false }], build: build({ number: 14 }), pinned: false, ...over })
  const none: EnvironmentChoice = { environment: null, cloned: [], coming: null }
  /** The answer, and what the page asked for. */
  async function choiceIs(page: Page, org: TestOrg, answer: () => EnvironmentChoice): Promise<string[]> {
    const asked: string[] = []
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/environment-choice`, (route) => {
      asked.push(new URL(route.request().url()).searchParams.get('repositoryIds') ?? '')
      return route.fulfill({ json: answer() })
    })
    return asked
  }

  test('what New workspace can say of the environment, on a computer and on phones, in both themes', async ({ page, org }) => {
    const [shop, hello] = [installed.repositories.find(r => r.fullName.endsWith('shop-demo'))!, installed.repositories.find(r => r.fullName.endsWith('hello-world'))!]
    const long = 'A name of an environment that somebody wrote without an end '.repeat(4).slice(0, ENVIRONMENTS_LIMITS.nameChars).trim()
    let answer: EnvironmentChoice = { environment: version(), cloned: [], coming: null }
    const asked = await choiceIs(page, org, () => answer)
    await page.goto(`/o/${org.slug}/agents/new`)
    // Nothing is chosen, nothing is asked
    await expect(page.getByRole('checkbox', { name: shop.fullName })).toBeVisible({ timeout: 20_000 })
    await expect(chosen(page)).toHaveCount(0)
    expect(asked).toEqual([])
    await page.getByRole('checkbox', { name: shop.fullName }).check()
    await expect(chosen(page)).toContainText(c('ready'))
    expect(await plain(chosen(page).textContent())).toContain('Environment: The shop, version 14')
    await expect(chosen(page).getByRole('link', { name: c('show') })).toHaveAttribute('href', `/o/${org.slug}/settings/environments?environment=${ENVIRONMENT}&version=14`)
    expect(asked.at(-1)).toBe(shop.id)

    // Another choice is asked again; the answer of the one before does not stay
    answer = { environment: version({ pinned: true, name: long }), cloned: [hello.id], coming: null }
    await page.getByRole('checkbox', { name: hello.fullName }).check()
    await expect(chosen(page)).toContainText(c('chosen'))
    expect(asked.at(-1)!.split(',').toSorted()).toEqual([shop.id, hello.id].toSorted())
    expect(await plain(chosen(page).textContent())).toContain(`${hello.fullName} is not part of it and is cloned at the start.`)
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    for (const width of [390, 360]) {
      await page.setViewportSize({ width, height: 844 })
      expect(await sideways(page), `${width} px`).toEqual([])
    }
    await expectNoSeriousViolations(page)
    await chosen(page).scrollIntoViewIfNeeded()
    await picture(page, 'environments-new-workspace-phone')
    await page.setViewportSize({ width: 1280, height: 900 })

    const coming = { id: ENVIRONMENT, name: 'The shop', folder: '', repositories: version().repositories }
    for (const [next, says] of [
      [{ ...none, coming: { ...coming, building: true } }, 'The shop is being built for the first time.'],
      [{ ...none, coming: { ...coming, building: false } }, 'No version of The shop went well yet'],
      [none, 'Nothing is built ahead for this choice.'],
    ] as const) {
      answer = next
      await page.getByRole('checkbox', { name: hello.fullName }).uncheck()
      await page.getByRole('checkbox', { name: hello.fullName }).check()
      await expect.poll(() => plain(chosen(page).textContent())).toContain(`${c('label')}: ${c('none')}`)
      expect(await plain(chosen(page).textContent())).toContain(says)
    }
  })

  test('on a machine of the customer the page says that it starts without one', async ({ page, org }) => {
    await setFlag(OWN_MACHINES, '--allow-org', org.slug)
    try {
      await choiceIs(page, org, () => ({ environment: version(), cloned: [], coming: null }))
      await placesAre(page, org, () => ({ items: [{ kind: 'cloud', problem: null, isUsual: true, cards: [] }, { kind: 'own_machines', problem: null, isUsual: false, cards: [] }], rule: null, conflict: null }))
      await page.goto(`/o/${org.slug}/agents/new`)
      await page.getByRole('checkbox', { name: installed.repositories[0]!.fullName }).check({ timeout: 20_000 })
      await expect(chosen(page)).toContainText(c('ready'))
      await placeSelect(page).selectOption({ label: place('ownMachines') })
      await expect(chosen(page)).toContainText(c('elsewhere'))
      await expect(chosen(page).getByRole('link')).toHaveCount(0)
      await placeSelect(page).selectOption({ label: place('cloud') })
      await expect(chosen(page)).toContainText(c('ready'))
    } finally {
      await setFlag(OWN_MACHINES, '--remove-allow-org', org.slug)
    }
  })

  test('an answer that does not come stands in nobody\'s way, and without the switch nothing is asked', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/503/)
    let asked = 0
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/environment-choice`, (route) => {
      asked++
      return route.fulfill({ status: 503, json: { error: { code: 'unavailable', message: 'x', requestId: 'r' } } })
    })
    await page.goto(`/o/${org.slug}/agents/new`)
    await page.getByRole('checkbox', { name: installed.repositories[0]!.fullName }).check({ timeout: 20_000 })
    await expect.poll(() => asked).toBeGreaterThan(0)
    await expect(chosen(page)).toHaveCount(0)
    await expect(page.getByRole('button', { name: en('cloud.newWorkspace.create') })).toBeEnabled()

    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await page.goto(`/o/${org.slug}/agents/new`)
    const before = asked
    await page.getByRole('checkbox', { name: installed.repositories[0]!.fullName }).check({ timeout: 20_000 })
    await expect(page.getByRole('button', { name: en('cloud.newWorkspace.create') })).toBeEnabled()
    await expect(chosen(page)).toHaveCount(0)
    expect(asked).toBe(before)
  })

  test('Start fresh from the settings of a workspace: what comes along, and what happens when it is slow, refused or lost', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/500|409|429/)
    const { id } = await asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Shop work', repositoryIds: [installed.repositories[0]!.id] } })).workspace)
    let of: WorkspaceEnvironment = { began: { ...version({ build: build({ number: 13 }) }), gone: false }, newer: version({ name: '<b>Laden</b> \u05d7\u05e0\u05d5\u05ea 🛒' }), mayStartFresh: true, fresh: { people: 2, secrets: 1, skills: 3, ruleSets: 1, connections: 1, removed: 0 } }
    const asked: Array<{ key: string | undefined; body: unknown }> = []
    let answer: { status: number; json: unknown; ms?: number } = { status: 500, json: { error: { code: 'internal', message: 'x', requestId: 'r' } } }
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/workspaces/${id}/environment`, route => route.fulfill({ json: of }))
    await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/workspaces/${id}/start-fresh`, async (route) => {
      asked.push({ key: route.request().headers()['idempotency-key'], body: route.request().postDataJSON() })
      const { ms = 0, ...now } = answer
      await new Promise(resolve => setTimeout(resolve, ms))
      await route.fulfill(now).catch(() => {})
    })
    try {
      const settings = async () => {
        await page.goto(`/o/${org.slug}/agents`)
        await page.locator(`[data-workspace-id="${id}"]`).getByRole('button', { name: en('cloud.agents.action.settings') }).click()
      }
      await settings()
      const part = page.locator('[data-workspace-environment]')
      await expect(part).toContainText('version 13')
      await part.getByRole('button', { name: w('startFresh') }).click()
      const dialog = freshDialog(page)
      // The name stands there as it was typed
      expect(await plain(dialog.getByRole('heading').first().textContent())).toBe('Start fresh from <b>Laden</b> \u05d7\u05e0\u05d5\u05ea 🛒, version 14')
      await expect(dialog.locator('[data-fresh-list="keeps"] li')).toHaveCount(6)
      await expect(dialog.locator('[data-fresh-list="leaves"]')).toContainText(w('fresh.connections_one', { count: 1 }))
      for (const width of [390, 360]) {
        await page.setViewportSize({ width, height: 844 })
        expect(await sideways(page), `${width} px`).toEqual([])
      }
      await expectNoSeriousViolations(page)
      await picture(page, 'environments-fresh-phone')
      await page.setViewportSize({ width: 1280, height: 900 })

      const name = dialog.getByRole('textbox')
      const make = dialog.getByRole('button', { name: w('fresh.make'), exact: true })
      await name.fill('')
      await expect(make).toBeDisabled()
      await name.fill('Written with care')
      // 500: a sentence, the name is still there, and the second try is the same request
      await make.click()
      await expect(dialog.getByRole('alert').or(dialog.locator('[data-problem]')).first()).toBeVisible()
      await expect(name).toHaveValue('Written with care')
      // Slow, and pressed twice: asked once
      answer = { ...answer, ms: 2_000 }
      await name.press('Enter')
      await expect(dialog.getByRole('button', { name: w('fresh.making') })).toBeDisabled()
      await name.press('Enter')
      await expect(make).toBeEnabled({ timeout: 10_000 })
      expect(asked).toHaveLength(2)
      expect(asked[1]).toEqual(asked[0]!)
      expect(asked[0]!.body).toEqual({ name: 'Written with care' })
      // It is gone meanwhile: said once, and there is nothing to press
      of = { ...of, newer: null, mayStartFresh: false, fresh: null }
      answer = { status: 409, json: { error: { code: 'conflict', message: 'x', requestId: 'r', details: { reason: 'nothing_newer' } } } }
      await make.click()
      await expect(dialog).toContainText(w('fresh.over'))
      await expect(make).toBeDisabled()
      await dialog.getByRole('button', { name: en('cloud.common.cancel') }).click()
      await expect(part).toContainText(w('newest'))
      await expect(part.getByRole('button')).toHaveCount(0)
    } finally {
      await deleteWorkspaces(org)
    }
  })

  test('the platform refuses who may not: a viewer starts nothing fresh, another organisation finds no workspace', async ({ org, addMember }) => {
    const { id: workspaceId } = await asOwner(org, async client => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Not theirs', repositoryIds: [installed.repositories[0]!.id] } })).workspace)
    await addMember(org, 'viewer@acme.test', 'viewer')
    try {
      for (const [email, fresh, reads] of [['viewer@acme.test', 403, 403], ['owner@globex.test', 404, 404]] as const) {
        const { request } = await signedInRequestContext(email)
        try {
          const client = platformClient(request)
          expect(await client.call('workspaces.get', { params: { orgId: org.id, workspaceId } }).catch(error => error), email).toMatchObject({ status: reads })
          expect(await client.call('environments.ofWorkspace', { params: { orgId: org.id, workspaceId } }).catch(error => error), email).toMatchObject({ status: reads })
          expect(await client.call('environments.startFresh', { params: { orgId: org.id, workspaceId }, body: { name: 'x' } }).catch(error => error), email).toMatchObject({ status: fresh })
        } finally {
          await request.dispose()
        }
      }
    } finally {
      await deleteWorkspaces(org)
    }
  })
})
