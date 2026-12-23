/**
 * RPO-9 (#983): Git servers that only a relay in the company's network reaches, on the local stack. The relay is the real program
 * (`apps/relay`), started here beside the browser; the servers are the made-up ones of its database tests (`company-git.ts`): a GitLab and a
 * plain Git server, with a certificate of the company's own, under addresses that only this test knows.
 *
 * - Not offered while it is off. Without a relay the dialog says where one comes from; a server shows by itself once the relay names it. An
 *   Admin connects the GitLab: the repositories of the relay's file, which of them can only be read, and no other. They are chosen
 *   for a project and a workspace like any others. The token is on no page.
 * - Away: since when, on the card, in a new workspace and on the project's repositories. Removed: what is left to do in the file.
 * - A server that refuses the relay's token: said under the choice, and the next try works.
 * - By keyboard alone at 320 px, and nothing is cut off.
 */
import { fork, spawn, type ChildProcess } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import type { Page } from '@playwright/test'
import type { GitInstallation, Repository } from '@nexgile/platform-client'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { gotoReady } from '../support/load.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { clientOf, createProject, expect, openShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const VIEWER = 'viewer@acme.test'
const RELAY = resolve(import.meta.dirname, '../../../relay/src/main.ts')
const SERVERS = resolve(import.meta.dirname, '../../../platform-api/src/relay/__tests__/company-git.ts')
const BUN = process.env.NEXGILE_E2E_BUN ?? 'bun'
/** What the servers say when they run, and what they are asked (`company-git.ts`). Its own types bring platform-api into this app's type check. */
interface Started {
  addresses: Record<'gitlab' | 'plain', string>
  certificate: string
}
type Ask = { do: 'seen'; server: 'gitlab' } | { do: 'faults'; none: true } | { do: 'fault'; server: 'gitlab'; path: string; fault: { status: number; type: string; text: string }; times: number }

const words = (key: string, values?: Record<string, string | number>) => en(`web.settings.git.relay.${key}`, values)

/** The company's network: its Git servers, and the relay's folder. */
class Plant {
  readonly tag = randomUUID().slice(0, 8)
  readonly name = `Plant ${this.tag}`
  readonly folder = mkdtempSync(join(tmpdir(), 'nexgile-git-relay-e2e-'))
  /** The credential of the servers: it is in the relay's file and nowhere else. */
  readonly token = `made-up-token-${randomUUID()}`
  at!: Started
  said = ''
  private servers: ChildProcess | null = null
  private readonly programs = new Set<ChildProcess>()
  private readonly waiting = new Map<number, (answer: unknown) => void>()

  async open(): Promise<void> {
    const started = new Promise<unknown>((done) => this.waiting.set(0, done))
    const servers = (this.servers = fork(SERVERS, [this.token], { execPath: BUN, execArgv: [], stdio: ['ignore', 'ignore', 'inherit', 'ipc'], cwd: this.folder }))
    servers.on('message', ({ id, answer }: { id: number; answer: unknown }) => this.waiting.get(id)?.(answer))
    this.at = (await started) as Started
    writeFileSync(join(this.folder, 'token'), `${this.token}\n`)
    writeFileSync(join(this.folder, 'ca.pem'), this.at.certificate)
  }
  ask(what: Ask): Promise<unknown> {
    const id = this.waiting.size
    return new Promise((done) => {
      this.waiting.set(id, done)
      this.servers!.send({ id, ask: what })
    })
  }

  /** The relay's file; `names`: which of the two servers it has. */
  write(...names: Array<'gitlab' | 'plain'>): void {
    const of = {
      gitlab: { ref: 'gitlab', name: `GitLab ${this.tag}`, kind: 'gitlab', address: this.at.addresses.gitlab, token: { file: 'token' }, repositories: [{ path: 'plant/control', push: true }, { path: 'plant/read-me' }] },
      plain: { ref: 'scripts', name: `Scripts ${this.tag}`, kind: 'generic', address: this.at.addresses.plain, token: { file: 'token' }, repositories: [{ path: 'srv/tools.git' }] },
    }
    writeFileSync(join(this.folder, 'relay.json'), JSON.stringify({ server: stack.api, hosts: Object.values(this.at.addresses).map((address) => new URL(address).host), certificates: 'ca.pem', git: names.map((name) => of[name]), state: 'state' }))
  }

  /** `nexgile-relay <command>` on the company's server. */
  run(...command: string[]): Promise<number | null> {
    const env = Object.fromEntries(Object.entries(process.env).filter(([name]) => !/^https?_proxy$/i.test(name)))
    const program = spawn(BUN, [RELAY, ...command, '--config', join(this.folder, 'relay.json')], { cwd: this.folder, stdio: ['ignore', 'pipe', 'pipe'], env })
    this.programs.add(program)
    for (const out of [program.stdout, program.stderr]) out.on('data', (text: Buffer) => (this.said += text.toString()))
    return new Promise((done, fail) => {
      program.on('error', fail)
      program.on('exit', (code) => {
        this.programs.delete(program)
        done(code)
      })
    })
  }
  stop(): void {
    for (const program of this.programs) program.kill('SIGTERM')
  }
  close(): void {
    for (const program of this.programs) program.kill('SIGKILL')
    this.servers?.kill('SIGKILL')
    rmSync(this.folder, { recursive: true, force: true })
  }
}

const gitPage = (team: SpecsTeam) => `/o/${team.orgSlug}/settings/git`
const connectButton = (page: Page) => page.locator('[data-host-connect="relay"]')
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="relay-git-connect"]')
const choice = (page: Page, name: string) => dialog(page).locator(`[data-relay-server="${name}"]`)
const card = (page: Page, account: string) => page.locator(`[data-installation="${account}"]`)
const showGit = (page: Page, team: SpecsTeam) => gotoReady(page, gitPage(team), () => expect(connectButton(page)).toBeVisible())

async function turnOn(team: SpecsTeam): Promise<void> {
  const keys = ['specs.knowledge_connected_sources', 'specs.knowledge_relay', 'cloud.git_relay'] as const
  for (const key of keys) await setFlag(key, '--allow-org', team.orgSlug)
  await expect
    .poll(async () => {
      const { flags } = await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })
      return keys.every((key) => flags[key])
    }, { timeout: 30_000 })
    .toBe(true)
}
/** A connection of the kind `relay`, and its program paired with it. */
async function pair(team: SpecsTeam, plant: Plant): Promise<void> {
  const client = clientOf(team)
  const { connection } = await client.call('specs.knowledgeConnections.create', { params: { orgId: team.orgId }, body: { kind: 'relay', name: plant.name } }, { idempotencyKey: randomUUID() })
  const { code } = await client.call('specs.knowledgeConnections.pairingCode', { params: { orgId: team.orgId, connectionId: connection.id } })
  expect(await plant.run('pair', code), plant.said).toBe(0)
}
/** What the platform answers from now on says that the relay went away at this time. The time after which it does is tested with the database. */
async function goAway(page: Page, at: string): Promise<void> {
  const away = <T extends Pick<GitInstallation, 'connection'> | Pick<Repository, 'relay'>>(item: T): T => {
    const relay = 'connection' in item ? item.connection?.relay : (item as Pick<Repository, 'relay'>).relay
    if (relay) Object.assign(relay, { problem: 'relay_away', lastSeenAt: at })
    return item
  }
  await page.route(/\/api\/v1\/orgs\/[^/]+\/(?:git\/installations|repositories)(?:\?|$)/, async (route) => {
    if (route.request().method() !== 'GET') return route.continue()
    const answer = await route.fetch()
    const body = (await answer.json()) as { items: Array<Pick<GitInstallation, 'connection'>> }
    await route.fulfill({ response: answer, json: { ...body, items: body.items.map(away) } })
  })
}

test('a GitLab that only the relay reaches: connected with the repositories of the relay\'s file, chosen for a project and a workspace, away, and removed', async ({ page, browser, specsTeam }) => {
  test.setTimeout(240_000)
  const plant = new Plant()
  try {
    await plant.open()
    const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
    const account = new URL(plant.at.addresses.gitlab).host
    const project = await createProject(team, { name: 'Shop', key: 'SHP' })

    // not offered until it is turned on for the organisation
    await gotoReady(page, gitPage(team), () => expect(page.locator('[data-host-connect="bitbucket"]')).toBeVisible())
    await expect(connectButton(page)).toHaveCount(0)
    await turnOn(team)
    await showGit(page, team)

    // no relay yet, then one that names no Git server, and the server by itself once it does
    await connectButton(page).click()
    await expect(dialog(page).locator('[data-relay-servers="no-relay"]')).toContainText(words('noRelay'))
    await expect(dialog(page).locator('[data-host-save]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    plant.write()
    await pair(team, plant)
    await expect(dialog(page).locator('[data-relay-servers="no-server"]')).toHaveText(words('noServer'), { timeout: 20_000 })
    plant.write('gitlab', 'plain')
    const ran = plant.run('run')
    await expect(choice(page, `GitLab ${plant.tag}`)).toContainText(plant.at.addresses.gitlab, { timeout: 30_000 })
    await expect(choice(page, `Scripts ${plant.tag}`)).toContainText(plant.name)

    // nothing chosen; then the GitLab
    await dialog(page).locator('[data-host-save]').click()
    await expect(dialog(page).getByText(words('serverMissing')).last()).toBeVisible()
    await expectNoSeriousViolations(page)
    await choice(page, `GitLab ${plant.tag}`).getByRole('radio').check()
    await dialog(page).locator('[data-host-save]').click()
    await expect(dialog(page)).toHaveCount(0)
    await expect(page.locator('[data-host-saved]')).toHaveText(words('connected_other', { account, number: 2 }))
    const its = card(page, account)
    await expect(its.locator('[data-connection-relay="ok"]')).toContainText(plant.name)
    await expect(its.locator('[data-repository="plant/control"]')).toBeVisible()
    await expect(its.locator('tr', { has: page.locator('[data-repository="plant/read-me"]') }).locator('[data-repository-read-only]')).toHaveText(words('readOnly'))
    await expect(its.locator('tr', { has: page.locator('[data-repository="plant/control"]') }).locator('[data-repository-read-only]')).toHaveCount(0)
    // its webhook is not set up, and everything else works
    await expect(its.locator('[data-connection-function="push"]')).toHaveAttribute('data-state', 'works')
    await expect(its.locator('[data-connection-function="drift"]')).toHaveText(new RegExp(words('functions.needsWebhook')))
    await expectNoSeriousViolations(page)
    // the token's own list has one more, which the relay's file does not name
    const shown = await page.content()
    expect([shown.includes('plant/pay'), shown.includes(plant.token)]).toEqual([false, false])

    // connected once: the other is still there to choose
    await connectButton(page).click()
    await expect(choice(page, `Scripts ${plant.tag}`)).toBeVisible()
    await expect(choice(page, `GitLab ${plant.tag}`)).toHaveCount(0)
    await expect(dialog(page).locator('[data-host-again]')).toContainText(`GitLab ${plant.tag}`)
    await page.keyboard.press('Escape')

    // the relay's own card names its servers
    await gotoReady(page, `/o/${team.orgSlug}/settings/connections`, () => expect(page.locator('[data-git-server="gitlab"]')).toBeVisible())
    await expect(page.locator('[data-git-server="gitlab"]')).toContainText(en('web.settings.connections.relay.gitReached'))

    // a Viewer sees the connection, and can change nothing
    const viewer = team.people[VIEWER]!.page
    await gotoReady(viewer, gitPage(team), () => expect(card(viewer, account).locator('[data-repository="plant/control"]')).toBeVisible())
    await expect(connectButton(viewer)).toHaveCount(0)
    await expect(card(viewer, account).locator('[data-replace-sign-in], [data-hooks]')).toHaveCount(0)

    // the project's repositories, and a new workspace
    const repositories = `${specsPaths.project(team.orgSlug, 'SHP')}/settings/repositories`
    await openShown(page, team, repositories, page.locator('[data-repository-select]'))
    await page.locator('[data-repository-select]').selectOption({ label: 'plant/control' })
    await page.locator('[data-connect-button]').click()
    await expect(page.locator('[data-repository-name]')).toHaveText('plant/control')
    expect(await plant.ask({ do: 'seen', server: 'gitlab' })).toEqual(expect.arrayContaining([expect.objectContaining({ isKnown: true })]))

    // the relay is away
    await goAway(page, new Date(Date.now() - 5 * 60_000).toISOString())
    await openShown(page, team, repositories, page.locator('[data-relay-problem="relay_away"]'))
    await expect(page.locator('[data-relay-problem="relay_away"]')).toHaveText(/^The relay has not answered since .*\d.*\.$/)
    await gotoReady(page, `/o/${team.orgSlug}/agents/new`, () => expect(page.locator('[data-relay-problem]')).toBeVisible())
    await expect(page.locator('[data-relay-problem]')).toContainText(en('cloud.newWorkspace.installations.relayStops'))
    await expectNoSeriousViolations(page)
    await showGit(page, team)
    await expect(its.locator('[data-connection-relay="relay_away"]')).toContainText(words('help.away'))
    await expect(its.locator('[data-connection-function="clone"]')).toHaveAttribute('data-state', 'token')
    await expectNoSeriousViolations(page)
    await page.unrouteAll({ behavior: 'wait' })

    // removed: nothing of it is left here, and the page says what is left there
    await its.getByRole('button', { name: en('web.settings.git.removeOf', { account }) }).click()
    await page.locator('dialog[open] input').fill(account)
    await page.locator('dialog[open]').getByRole('button', { name: en('web.settings.git.remove'), exact: true }).click()
    await expect(page.locator('[data-git-removed]')).toContainText(words('stillInFile'))
    await expect(its).toHaveCount(0)
    expect((await clientOf(team).call('repositories.list', { params: { orgId: team.orgId }, query: { limit: 100 } })).items).toEqual([])
    expect(plant.said).not.toContain(plant.token)
    expect(project.key).toBe('SHP')
    plant.stop()
    expect(await ran).toBe(0)
  } finally {
    plant.close()
  }
})

test('a server that refuses the relay\'s token is said under the choice, and connects on the next try', async ({ page, browser, specsTeam, consoleGuard }) => {
  consoleGuard.allow(/status of 400/)
  test.setTimeout(150_000)
  const plant = new Plant()
  try {
    await plant.open()
    plant.write('gitlab')
    const team = await specsTeam(browser, [])
    await turnOn(team)
    await pair(team, plant)
    void plant.run('run')
    await showGit(page, team)
    await connectButton(page).click()
    await choice(page, `GitLab ${plant.tag}`).getByRole('radio').check({ timeout: 40_000 })
    await plant.ask({ do: 'fault', server: 'gitlab', path: '/api/v4/', fault: { status: 401, type: 'application/json', text: '{"message":"401 Unauthorized"}' }, times: 1000 })
    await dialog(page).locator('[data-host-save]').click()
    await expect(dialog(page).getByText(en('cloud.gitRelay.problem.refused')).last()).toBeVisible({ timeout: 60_000 })
    // the first choice has the focus, and nothing was stored
    await expect(choice(page, `GitLab ${plant.tag}`).getByRole('radio')).toBeFocused()
    expect((await clientOf(team).call('git.installations.list', { params: { orgId: team.orgId } })).items).toEqual([])
    await expectNoSeriousViolations(page)
    await plant.ask({ do: 'faults', none: true })
    await dialog(page).locator('[data-host-save]').click()
    await expect(page.locator('[data-host-saved]')).toBeVisible({ timeout: 60_000 })
  } finally {
    plant.close()
  }
})

test.describe('at 320 px', () => {
  test.use({ viewport: { width: 320, height: 720 } })

  test('by keyboard alone: choose a server, connect it, and change its relay; nothing is cut off', async ({ page, browser, specsTeam }) => {
    test.setTimeout(150_000)
    const plant = new Plant()
    try {
      await plant.open()
      plant.write('gitlab', 'plain')
      const team = await specsTeam(browser, [])
      await turnOn(team)
      await pair(team, plant)
      void plant.run('run')
      await showGit(page, team)
      const tabTo = async (target: ReturnType<Page['locator']>) => {
        for (let i = 0; i < 60; i++) {
          if (await target.evaluate((el) => el === document.activeElement).catch(() => false)) return
          await page.keyboard.press('Tab')
        }
        await expect(target).toBeFocused()
      }
      const fits = async () => {
        expect(await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth)).toBeLessThanOrEqual(0)
        for (const part of await page.locator('dialog[open] [data-dialog-body]').all()) expect(await part.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThanOrEqual(0)
      }
      await tabTo(connectButton(page))
      await page.keyboard.press('Enter')
      await expect(choice(page, `Scripts ${plant.tag}`)).toBeVisible({ timeout: 40_000 })
      await tabTo(choice(page, `GitLab ${plant.tag}`).getByRole('radio'))
      await page.keyboard.press('Space')
      await page.keyboard.press('ArrowDown')
      await expect(choice(page, `Scripts ${plant.tag}`).getByRole('radio')).toBeChecked()
      await fits()
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Enter')
      const account = new URL(plant.at.addresses.plain).host
      const its = card(page, account)
      await expect(its.locator('[data-repository="srv/tools"]')).toBeVisible({ timeout: 60_000 })
      // a server without a REST API is for workspaces alone, and this one is only read
      await expect(its.locator('[data-connection-function]')).toHaveCount(2)
      await expect(its.locator('[data-connection-function="push"]')).toHaveAttribute('data-state', 'scope')
      await fits()
      await expectNoSeriousViolations(page)

      const change = page.locator('dialog[data-settings-dialog="relay-git-credential"]')
      await tabTo(its.locator('[data-replace-sign-in]'))
      await page.keyboard.press('Enter')
      await expect(change.locator('[data-relay-server]')).toHaveCount(1)
      await tabTo(change.getByRole('radio'))
      await page.keyboard.press('Space')
      await fits()
      await expectNoSeriousViolations(page)
      await page.keyboard.press('Enter')
      await expect(page.locator('[data-host-saved]')).toContainText(words('replaced_one', { account, number: 1 }), { timeout: 60_000 })
    } finally {
      plant.close()
    }
  })
})
