/**
 * MCH-9's machines that an organisation connects itself (docs/cloud/own-machines.md) in the browser.
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; skips without them) this computer is the machine, behind the proxy of a made-up company that
 * opens each connection (`support/company.ts`): an owner pairs it on the page, a new workspace runs there, a thread in it fixes the failing test and its
 * pull request opens; the machine goes away for a minute and comes back, the workspace stops and starts on the same disk, and the machine is removed. A
 * second one: its terminal answers a key as fast as one of ours, and an app that runs there has a preview address. On any stack, with the platform's answers put in: what each state looks like, the keys, the refusals, who sees the page at all, and axe at 1440 and 390 px.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import type { Page, Route } from '@playwright/test'
import type { Machine, MachineList } from '@nexgile/platform-client'
import { GPU, id, key, machine as machineOf, withCards } from '../src/settings/__tests__/machines-fixtures'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { Company } from './support/company.ts'
import { expect, test, type TestOrg } from './support/fixtures.ts'
import { DEV_GH_HOST, connectModel, goldenModel, GREET_PATH, pushedBranch, THREAD_TITLE } from './support/golden.ts'
import { loadUntilShown } from './support/load.ts'
import { OwnMachine } from './support/machine.ts'
import { signedInRequestContext } from './support/people.ts'
import { platformClient } from './support/platform.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { cardState, threadCard } from './support/scripted.ts'
import { en } from './support/session-checks.ts'
import { stack } from './support/stack.ts'
import { asOwner, createReadyWorkspace, deleteWorkspaces, trustRepositories } from './support/workspace.ts'

const FLAG = 'cloud.own_machines'
const MODELS = 'models.company.test'
const machinesPage = (org: TestOrg, query = '') => `/o/${org.slug}/settings/machines${query}`
const m = (key: string, values?: Record<string, string | number>) => en(`web.settings.machines.${key}`, values)
const row = (page: Page, name: string) => page.locator('[data-settings-table="machines"] tbody tr', { hasText: name })
/** The runners of a workspace on this computer, as Docker has them. */
const runnersHere = (workspaceId: string) =>
  execFileSync('docker', ['ps', '--filter', `label=nexgile.workspace=${workspaceId}`, '--filter', 'name=nexgile-runner', '--format', '{{.Names}}'], { encoding: 'utf8' }).split('\n').filter(Boolean)
const picture = async (page: Page, name: string, fullPage = false) => {
  if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/${name}.png`, fullPage })
}

/** A company behind its proxy, and a machine that stands in it. The names lead to the servers of the stack: the machine finds none of them without the proxy. */
async function companyWithMachine(): Promise<{ company: Company; machine: OwnMachine }> {
  const [web, github] = [new URL(stack.web), new URL(stack.fakeGithub)]
  const company = await new Company({
    [web.host]: { port: Number(web.port) },
    [DEV_GH_HOST]: { to: `https://localhost:${DEV_GH_HOST.split(':')[1]}` },
    [`host.docker.internal:${github.port}`]: { port: Number(github.port) },
    [`${MODELS}:443`]: { to: stack.fakeLlm },
  }).open()
  return { company, machine: new OwnMachine({ server: stack.web, name: 'build-01', proxy: company.proxy, certificates: company.certificates }) }
}

/** The terminal of a new chat, with the keyboard; its last line, and how long a key takes until it stands there (the middle of `keys`, in ms). */
async function openTerminal(page: Page) {
  await page.getByTestId('project-threads-button').click()
  await page.getByTestId('threads-panel-new-chat').click()
  await expect(page.getByRole('button', { name: en('shortcuts.sendMessage') })).toBeVisible()
  await page.getByRole('button', { name: en('terminal.togglePane'), exact: true }).click()
  await expect(page.locator('[data-terminal]').first()).toHaveAttribute('data-terminal-state', 'running', { timeout: 60_000 })
  const rows = page.locator('[data-terminal-view] .xterm-rows')
  const screen = async () => (await rows.locator('> div').evaluateAll(all => all.map(one => (one.textContent ?? '').replace(/\u00a0/g, ' ').trimEnd()))).join('\n').trimEnd()
  const shows = (text: string | RegExp) => expect.poll(screen, { timeout: 30_000 }).toMatch(text)
  await shows(/\$\s*$/)
  await page.locator('[data-terminal-view]').first().click()
  return {
    async run(command: string, until: string | RegExp): Promise<void> {
      await page.keyboard.type(command)
      await page.keyboard.press('Enter')
      await shows(until)
    },
    async keyDelay(keys = 40): Promise<number> {
      const took: number[] = []
      for (let i = 0; i < keys; i++) {
        const letter = 'abcdefghij'[i % 10]!
        await rows.evaluate((el, letter) => {
          const text = () => el.textContent!.replace(/\s/g, '').length
          const state = window as unknown as { keyTook: Promise<number> }
          state.keyTook = new Promise((resolve) => {
            const before = text()
            window.addEventListener('keydown', (event) => {
              if (event.key !== letter) return
              const at = performance.now()
              const seen = new MutationObserver(() => {
                if (text() <= before) return
                seen.disconnect()
                resolve(performance.now() - at)
              })
              seen.observe(el, { childList: true, subtree: true, characterData: true })
            }, { capture: true, once: true })
          })
        }, letter)
        await page.keyboard.press(letter)
        took.push(await page.evaluate(() => (window as unknown as { keyTook: Promise<number> }).keyTook))
      }
      await page.keyboard.press('Control+U')
      return took.sort((a, b) => a - b)[Math.floor(keys / 2)]!
    },
  }
}

test.describe('with a real machine', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.setTimeout(600_000)

  test('a machine behind a company proxy is paired, a thread on it opens a pull request, it goes away and comes back, and is removed', async ({ page, org, fakeGithub, scriptedModel, consoleGuard }) => {
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['hello-world'] })
    const repo = repositories[0]!.fullName
    await setFlag(FLAG, '--allow-org', org.slug)
    await asOwner(org, client => client.call('orgs.egress.set', { params: { orgId: org.id }, body: { allowedHosts: [MODELS] } }))
    const { company, machine } = await companyWithMachine()
    try {
      // 1. The page makes a key, and says so when the machine is there
      await page.goto(machinesPage(org))
      await expect(page.getByRole('heading', { level: 1, name: m('heading') })).toBeVisible()
      await expect(page.getByText(m('empty'))).toBeVisible()
      await page.locator('[data-machine-pair]').click()
      const commands = page.locator('[data-pair-commands]')
      await expect(commands).toContainText(`--server ${stack.web}`)
      const key = /NXM(?:-[0-9A-Z]{4}){4}/.exec(await commands.innerText())![0]
      await expectNoSeriousViolations(page)
      await picture(page, 'machines-pair')
      expect(await machine.type('pair', key, '--no-service')).toContain('build-01')
      const came = page.locator('[data-pair-came]')
      await expect(came).toContainText(m('pair.paired', { name: 'build-01' }))
      machine.start()
      await expect(came).toContainText(m('pair.ready'), { timeout: 60_000 })
      await expect(row(page, 'build-01')).toContainText(m('state.works'))
      await picture(page, 'machines-paired')
      await page.locator('[data-pair-close]').click()

      // 2. A new workspace on it
      await page.goto(`/o/${org.slug}/agents/new`)
      await page.getByRole('checkbox', { name: repo }).check({ timeout: 20_000 })
      await page.getByLabel(en('cloud.newWorkspace.place.label'), { exact: true }).selectOption({ label: en('cloud.newWorkspace.place.ownMachines') })
      await picture(page, 'machines-new-workspace', true)
      await page.getByRole('button', { name: en('cloud.newWorkspace.create') }).click()
      await expect(page).toHaveURL(new RegExp(`/o/${org.slug}/agents/w/[0-9a-f-]{36}$`))
      const workspaceUrl = page.url()
      const workspaceId = workspaceUrl.split('/').at(-1)!
      await expect(page.locator('[data-runs-on="works"]')).toContainText(en('cloud.workspace.machine.works', { name: 'build-01' }))
      await picture(page, 'machines-workspace-starts')
      await loadUntilShown(page, async () => {}, page.locator('[data-workspace-app]'), { guard: consoleGuard, timeout: 240_000 })
      await trustRepositories(page)
      const projectRoute = new URL(page.url()).searchParams.get('route')!

      // 3. A thread fixes the test, through the company's proxy: the model, the push and the pull request
      const before = await fakeGithub.branches(repo)
      const { model } = await scriptedModel(goldenModel(Promise.resolve()), { reply: 'Ready.' })
      await connectModel(page, { org, repo, workspaceUrl, workspaceId, projectRoute }, { baseUrl: `https://${MODELS}/v1`, model })
      const input = page.getByTestId('project-chat-input')
      await input.fill(THREAD_TITLE)
      await input.press('Enter')
      const branch = await pushedBranch(fakeGithub, repo, before, 180_000)
      await expect(cardState(page, THREAD_TITLE)).toHaveAttribute('data-thread-state', 'finished', { timeout: 120_000 })
      await threadCard(page, THREAD_TITLE).locator('[data-pr-action="create_pr"]').click()
      await expect(page.locator('[data-chat-kind="pr-card"]').first()).toHaveAttribute('data-pr-state', 'open', { timeout: 30_000 })
      expect((await fakeGithub.pullRequests(repo)).filter(pr => pr.state === 'open' && pr.head.ref === branch)).toHaveLength(1)
      expect(await fakeGithub.readFile(repo, GREET_PATH, branch)).toContain("name.trim() || 'world'")
      await picture(page, 'machines-pull-request')
      expect(company.asked).toEqual(expect.arrayContaining([new URL(stack.web).host, DEV_GH_HOST, `${MODELS}:443`]))

      // 4. The company's network is away while the workspace is open: each page says so, and goes on by itself when it is back
      const banner = page.getByText(en('transport.cloud.machineAway'), { exact: true })
      company.lost()
      await expect(banner).toBeVisible({ timeout: 10_000 })
      const elsewhere = await page.context().newPage()
      await elsewhere.goto(machinesPage(org))
      const state = row(elsewhere, 'build-01').locator('[data-machine-state]')
      await expect(state).toHaveAttribute('data-machine-state', 'bad', { timeout: 60_000 })
      await picture(elsewhere, 'machines-away')
      await picture(page, 'machines-away-open')
      const opener = await page.context().newPage()
      await opener.goto(workspaceUrl)
      await expect(opener.locator('[data-runs-on="away"]')).toBeVisible({ timeout: 20_000 })
      await picture(opener, 'machines-away-opened')
      // a minute: long enough for the pages to have grown slow to try again
      await expect(state).toHaveText(/ (?:5\d sec|\d+ min)$/, { timeout: 100_000 })
      company.back()
      const back = Date.now()
      await expect(banner).toHaveCount(0, { timeout: 20_000 })
      const seconds = (Date.now() - back) / 1000
      console.log(`the open workspace was back ${seconds} s after the network`)
      expect(seconds).toBeLessThan(10)
      await expect(opener.locator('[data-workspace-app]')).toBeVisible({ timeout: 40_000 })
      await opener.close()
      await expect(state).toHaveAttribute('data-machine-state', 'good', { timeout: 30_000 })
      await input.fill('Still here')
      await input.press('Enter')
      const said = page.getByText('Still here', { exact: true })
      await expect(said).toBeVisible()

      // 5. Stopped and started: the same disk
      const target = { params: { orgId: org.id, workspaceId } }
      await asOwner(org, client => client.call('workspaces.stop', target))
      await expect.poll(async () => (await asOwner(org, client => client.call('workspaces.get', target))).workspace.state, { timeout: 60_000 }).toBe('stopped')
      expect(runnersHere(workspaceId)).toEqual([])
      await page.goto(workspaceUrl)
      await expect(page.locator('[data-workspace-app]')).toBeVisible({ timeout: 120_000 })
      await page.goto(`${workspaceUrl}?route=${encodeURIComponent(projectRoute)}`)
      await expect(said).toBeVisible({ timeout: 60_000 })
      await expect(page.locator('[data-chat-kind="pr-card"]').first()).toHaveAttribute('data-pr-state', 'open', { timeout: 30_000 })
      expect(runnersHere(workspaceId)).toHaveLength(1)

      // 6. The machine is removed: the workspace cannot start any more, and can be deleted
      await row(elsewhere, 'build-01').locator('[data-machine-open]').click()
      await elsewhere.locator('[data-machine-remove]').click()
      const remove = elsewhere.getByRole('dialog')
      await expect(remove.locator('[data-machine-remove-workspaces]')).toBeVisible()
      await expectNoSeriousViolations(elsewhere)
      await picture(elsewhere, 'machines-remove')
      await remove.getByRole('textbox').fill('build-01')
      await remove.getByRole('button', { name: m('remove.confirm') }).click()
      await expect(elsewhere.getByText(m('empty'))).toBeVisible()
      await expect(page.getByText(en('cloud.workspace.error.machine_removed'))).toBeVisible({ timeout: 60_000 })
      await expect(page.getByRole('button', { name: en('cloud.common.tryAgain') })).toHaveCount(0)
      await picture(page, 'machines-removed-open')
      await elsewhere.goto(`/o/${org.slug}/settings/workspaces`)
      await expect(elsewhere.locator('[data-runs-on="removed"]')).toContainText('build-01')
      await picture(elsewhere, 'machines-removed-list')
      consoleGuard.allow(new RegExp(`/workspaces/${workspaceId}$`))
      await page.locator('[data-startup="failed"]').getByRole('button', { name: en('cloud.agents.action.delete'), exact: true }).click()
      const confirm = page.getByRole('dialog')
      await confirm.getByRole('textbox').fill('hello-world')
      await confirm.getByRole('button', { name: en('cloud.workspace.delete.confirm') }).click()
      await expect.poll(async () => (await asOwner(org, client => client.call('workspaces.list', { params: { orgId: org.id } }))).items.length, { timeout: 60_000 }).toBe(0)
    } finally {
      company.back()
      await deleteWorkspaces(org)
      await machine.remove()
      await company.close()
      await setFlag(FLAG, '--remove-allow-org', org.slug)
      if (process.env.NEXGILE_E2E_PICTURES) console.log(JSON.stringify({ refused: company.refused, said: machine.said.slice(-40) }, null, 1))
    }
  })

  test('a key in its terminal shows as fast as on a runner of ours, and an app that runs there has a preview address', async ({ page, org, fakeGithub, fakeModel, consoleGuard, requestGuard }) => {
    const [flags, target] = [[FLAG, 'cloud.previews'], { orgId: org.id }]
    for (const flag of flags) await setFlag(flag, '--allow-org', org.slug)
    await asOwner(org, client => client.call('orgs.egress.set', { params: target, body: { allowedHosts: [MODELS] } }))
    const { company, machine } = await companyWithMachine()
    try {
      const { key } = await asOwner(org, client => client.call('machines.keys.create', { params: target, body: {} }))
      await machine.type('pair', key, '--no-service')
      machine.start()
      await expect.poll(async () => (await asOwner(org, client => client.call('machines.list', { params: target }))).items[0]?.isReady, { timeout: 60_000 }).toBe(true)

      const model = { baseUrl: `https://${MODELS}/v1`, model: fakeModel.model }
      const files = { 'diary.py': readFileSync(join(import.meta.dirname, 'support', 'preview-apps', 'diary.py'), 'utf8') }
      await createReadyWorkspace(page, org, { fakeGithub, model: fakeModel, guard: consoleGuard }, { name: 'ours' })
      const ours = await (await openTerminal(page)).keyDelay()
      const { workspace } = await createReadyWorkspace(page, org, { fakeGithub, model, guard: consoleGuard }, { name: 'theirs', files, runsOn: 'own_machines' })
      const terminal = await openTerminal(page)
      const theirs = await terminal.keyDelay()
      console.log(`a key took ${ours.toFixed(1)} ms on a runner of ours, and ${theirs.toFixed(1)} ms on the machine behind its proxy`)
      expect(theirs - ours).toBeLessThan(60)

      await terminal.run('clear; python3 diary.py 8000 &', /localhost:8000/)
      const place = { ...target, workspaceId: workspace.id }
      const { preview } = await platformClient(page.request).call('previews.create', { params: place, body: { port: 8000, audience: 'org', namesVisitors: false } })
      const app = await page.context().newPage()
      app.setDefaultTimeout(30_000)
      requestGuard.allow(new URL(preview.url).origin)
      await app.goto(preview.url)
      await app.getByLabel('Your name').fill('Olivia')
      await app.getByRole('button', { name: 'Sign in' }).click()
      await expect(app.getByRole('heading', { level: 1 })).toHaveText('The diary of Olivia')
      await expect(app.locator('#live')).toHaveText('connected')
      await app.getByLabel('File').setInputFiles({ name: 'song.txt', mimeType: 'text/plain', buffer: Buffer.alloc(3_000_001, 'a') })
      await app.getByRole('button', { name: 'Upload' }).click()
      await expect(app.locator('#bytes')).toHaveText(/^3000\d{3}$/)
      await app.goBack()
      await expect(app.locator('#live')).toHaveText('connected')
      await picture(app, 'machines-preview')
      // It ends: what is open is cut there too
      await platformClient(page.request).call('previews.end', { params: { ...place, previewId: preview.id } })
      await expect(app.locator('#live')).toHaveText(/^closed /, { timeout: 12_000 })
      await app.close()
    } finally {
      await deleteWorkspaces(org)
      await machine.remove()
      await company.close()
      for (const flag of flags) await setFlag(flag, '--remove-allow-org', org.slug)
    }
  })
})

const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
const refuse = (route: Route, status: number, code: string, details: unknown = {}) => route.fulfill({ status, json: { error: { code, message: 'refused', requestId: 'r', details } } })

interface Answers extends Partial<MachineList> {
  items: Machine[]
  workspaces?: Array<{ id: string; name: string; state: string; owner: { userId: string; displayName: string } }>
  people?: Array<{ userId: string; displayName: string }>
}

/** The platform's answers of this page, put in. It gives back each request that would change something; `change` answers those. */
async function answerWith(page: Page, org: TestOrg, answers: Answers, change: (route: Route, path: string) => Promise<void> = route => route.abort()): Promise<string[]> {
  const asked: string[] = []
  const root = `/api/v1/orgs/${org.id}/machines`
  await page.route(url => url.pathname.startsWith(root), async (route) => {
    const path = new URL(route.request().url()).pathname.slice(root.length)
    if (route.request().method() !== 'GET') {
      asked.push(`${route.request().method()} ${path} ${route.request().postData() ?? ''}`.trim())
      return change(route, path)
    }
    const { items, keys = [], pairings = [], newestVersion = '1.8.0', workspaces = [], people = [] } = answers
    if (path === '') return route.fulfill({ json: { items, keys, pairings, newestVersion } })
    const one = items.find(m => path === `/${m.id}`)
    return one ? route.fulfill({ json: { machine: one, workspaces, people } }) : refuse(route, 404, 'not_found')
  })
  return asked
}

test.describe('with the answers put in', () => {
  test.beforeEach(async ({ org }) => setFlag(FLAG, '--allow-org', org.slug))
  test.afterEach(async ({ org }) => setFlag(FLAG, '--remove-allow-org', org.slug))

  test('each state in the table, one machine below it, on a computer and on a phone', async ({ page, org }) => {
    const items = [
      machineOf({ lastSeenAt: ago(0) }),
      withCards([GPU], { id: id(2), name: 'gpu-lab', load: { processors: 88, memory: 60, disk: 40, diskFreeGiB: 900 }, workspaces: 1 }),
      machineOf({ id: id(3), name: 'old-rack', state: 'away', awaySince: ago(12), lastSeenAt: ago(12), workspaces: 2, running: 0 }),
      machineOf({ id: id(4), name: 'small', state: 'paused', pausedAt: ago(60), workspaces: 0, running: 0 }),
      machineOf({ id: id(5), name: 'museum', state: 'outdated', version: '0.9.0', update: { state: 'off', version: null, at: null, problem: null } }),
      machineOf({ id: id(6), name: 'new-one', isReady: false, workspaces: 0, running: 0, load: null }),
      machineOf({ id: id(7), name: 'late', notice: { kind: 'clock', at: ago(1) } }),
      machineOf({ id: id(8), name: 'crowded', notice: { kind: 'full', at: ago(1) } }),
    ]
    await answerWith(page, org, {
      items, workspaces: [{ id: id(70), name: 'shop-demo', state: 'running', owner: { userId: id(90), displayName: 'Olivia Owner' } }, { id: id(71), name: 'warehouse', state: 'stopped', owner: { userId: id(91), displayName: 'Eddie Editor' } }],
      people: [{ userId: id(91), displayName: 'Eddie Editor' }],
    })
    await page.setViewportSize({ width: 1440, height: 1000 })
    await page.goto(machinesPage(org))
    for (const [name, text] of [['build-01', m('state.works')], ['old-rack', 'Away for 12 min'], ['small', m('state.paused')], ['museum', m('state.outdated')], ['new-one', m('state.gettingReady')], ['late', m('state.clock')], ['crowded', m('state.full')]] as const) {
      await expect(row(page, name).locator('[data-machine-state]'), name).toHaveText(text)
    }
    await expect(row(page, 'gpu-lab')).toContainText('48 GB')
    await expectNoSeriousViolations(page)
    await picture(page, 'machines-states', true)

    // One of them below the table; the address names it, so that a link opens the same one
    await row(page, 'gpu-lab').locator('[data-machine-open]').click()
    const details = page.locator('section, article, div').filter({ has: page.locator('#settings-machine') }).last()
    await expect(page.locator('[data-machine-workspaces]')).toContainText('warehouse')
    expect(new URL(page.url()).searchParams.get('machine')).toBe(id(2))
    await page.reload()
    await expect(page.locator('[data-machine-workspaces]')).toContainText('Eddie Editor')
    await expect(details).toBeVisible()
    await expectNoSeriousViolations(page)
    await picture(page, 'machines-details', true)

    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true)
    await expectNoSeriousViolations(page)
    await picture(page, 'machines-phone', true)
  })

  test('a key is made, copied, ends and is withdrawn; the commands of the container; the platform refuses a second-too-many', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of (403|409|429)/)
    const answers: Answers = { items: [], keys: [key({ id: id(51), expiresAt: ago(-30) })] }
    const KEY = 'NXM-7K2M-94QD-BX3T-0WHP'
    let answer: (route: Route) => Promise<void> = route => refuse(route, 409, 'limit_reached', { limit: 20, what: 'keys' })
    const asked = await answerWith(page, org, answers, route => answer(route))
    await page.goto(machinesPage(org))
    await expect(page.locator('[data-machine-key]')).toHaveCount(1)
    await page.locator('[data-machine-pair]').click()
    await expect(page.getByText(m('problem.tooManyKeys', { limit: 20 }))).toBeVisible()
    await expect(page.locator('[data-pair-machine]')).toHaveCount(0)

    answer = route => route.fulfill({ status: 201, json: { key: KEY, info: key({ createdAt: ago(0), expiresAt: ago(-60) }) } })
    await page.locator('[data-machine-pair]').click()
    const commands = page.locator('[data-pair-commands]')
    await expect(commands).toContainText(`sudo ./nexgile-machine pair ${KEY}`)
    await expect(commands).toContainText('/api/v1/machines/programs/nexgile-machine-linux-$(uname -m)')
    await page.getByRole('tab', { name: m('pair.linux') }).press('ArrowRight')
    await expect(page.getByRole('tab', { name: m('pair.container') })).toBeFocused()
    await expect(commands).toContainText(`docker exec nexgile-machine nexgile-machine pair ${KEY}`)
    await expectNoSeriousViolations(page)
    await picture(page, 'machines-pair-container')
    await page.setViewportSize({ width: 390, height: 844 })
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth), 'nothing is wider than a phone').toBe(true)
    await expectNoSeriousViolations(page)
    await picture(page, 'machines-pair-phone', true)

    // The key stands nowhere but in this page: after a reload it is only one of the keys that wait
    answers.keys = [key(), key({ id: id(51), expiresAt: ago(-30) })]
    await page.reload()
    await expect(page.locator('[data-machine-key]')).toHaveCount(2)
    expect(await page.content()).not.toContain(KEY)
    answer = async (route) => {
      answers.keys = [key()]
      await route.fulfill({ status: 204 })
    }
    await page.locator(`[data-machine-key="${id(51)}"] [data-machine-key-withdraw]`).click()
    await page.getByRole('dialog').getByRole('button', { name: m('keys.withdraw') }).click()
    await expect(page.locator('[data-machine-key]')).toHaveCount(1)
    expect(asked).toEqual(['POST /keys {}', 'POST /keys {}', `DELETE /keys/${id(51)}`])
  })

  test('pause, rename, trusted people only and Remove, and what the page says when each is refused', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of (400|404|409)/)
    const answers: Answers = { items: [machineOf({ lastSeenAt: ago(0) })] }
    let answer: (route: Route) => Promise<void> = route => refuse(route, 404, 'not_found')
    const change = (over: Partial<Machine>) => async (route: Route) => {
      answers.items = [{ ...answers.items[0]!, ...over }]
      await route.fulfill({ json: { machine: answers.items[0] } })
    }
    const asked = await answerWith(page, org, answers, route => answer(route))
    await page.goto(machinesPage(org, `?machine=${id(1)}`))
    await row(page, 'build-01').locator('[data-machine-pause]').click()
    await expect(page.getByText(m('problem.gone'))).toBeVisible()
    answer = change({ state: 'paused', pausedAt: ago(0) })
    await row(page, 'build-01').locator('[data-machine-pause]').click()
    await expect(row(page, 'build-01').locator('[data-machine-state]')).toHaveText(m('state.paused'))
    answer = change({ state: 'works', pausedAt: null })
    await row(page, 'build-01').locator('[data-machine-resume]').click()
    await expect(row(page, 'build-01').locator('[data-machine-state]')).toHaveText(m('state.works'))

    await page.locator('[data-machine-rename]').click()
    const rename = page.getByRole('dialog')
    await rename.getByRole('textbox').fill('build-01b')
    answer = change({ name: 'build-01b' })
    await rename.getByRole('textbox').press('Enter')
    await expect(rename).toHaveCount(0)
    await expect(row(page, 'build-01b')).toBeVisible()

    answer = change({ trustedOnly: true })
    await page.locator('[data-machine-trusted]').click()
    await expect(page.locator('[data-machine-people]')).toBeVisible()
    await expectNoSeriousViolations(page)

    await page.locator('[data-machine-remove]').click()
    const remove = page.getByRole('dialog')
    const confirm = remove.getByRole('button', { name: m('remove.confirm') })
    await remove.getByRole('textbox').fill('build-01')
    await expect(confirm).toBeDisabled()
    await remove.getByRole('textbox').fill('build-01b')
    answer = route => refuse(route, 409, 'confirm_mismatch')
    await confirm.click()
    await expect(remove.getByText(m('problem.nameMismatch'))).toBeVisible()
    answer = async (route) => {
      answers.items = []
      await route.fulfill({ status: 204 })
    }
    await confirm.click()
    await expect(remove).toHaveCount(0)
    await expect(page.getByText(m('removed', { name: 'build-01b' }))).toBeVisible()
    await expect(page.getByText(m('empty'))).toBeVisible()
    const path = `/${id(1)}`
    expect(asked).toEqual([
      `PATCH ${path} {"paused":true}`, `PATCH ${path} {"paused":true}`, `PATCH ${path} {"paused":false}`, `PATCH ${path} {"name":"build-01b"}`, `PATCH ${path} {"trustedOnly":true}`,
      `DELETE ${path} {"confirmName":"build-01b"}`, `DELETE ${path} {"confirmName":"build-01b"}`,
    ])
  })

  test('a list that cannot be read is tried again', async ({ page, org, consoleGuard }) => {
    consoleGuard.allow(/status of 500/)
    await page.route(`**/api/v1/orgs/${org.id}/machines`, route => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'broken', requestId: 'req-7' } } }))
    await page.goto(machinesPage(org))
    await expect(page.locator('main')).toContainText('req-7')
    await expect(page.locator('[data-machine-pair]')).toHaveCount(0)
    await page.unrouteAll({ behavior: 'wait' })
    await page.getByRole('button', { name: en('common.retry') }).click()
    await expect(page.getByText(m('empty'))).toBeVisible()
    await expect(page.locator('[data-machine-pair]')).toBeEnabled()
  })
})

test('only owners and admins have the page; the platform refuses editors and viewers, another organisation finds nothing, and without the switch there is no page', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of (403|404)/)
  await setFlag(FLAG, '--allow-org', org.slug)
  const link = page.getByRole('navigation', { name: en('web.settings.navLabel') }).getByRole('link', { name: m('title') })
  const asks = async (email: string) => {
    const { request } = await signedInRequestContext(email)
    try {
      const client = platformClient(request)
      const status = (call: Promise<unknown>) => call.then(() => 200, (error: { status?: number }) => error.status)
      return [
        await status(client.call('machines.list', { params: { orgId: org.id } })),
        await status(client.call('machines.keys.create', { params: { orgId: org.id }, body: {} })),
        await status(client.call('machines.get', { params: { orgId: org.id, machineId: id(1) } })),
      ]
    } finally {
      await request.dispose()
    }
  }
  try {
    for (const [email, role, status] of [['admin@acme.test', 'admin', [200, 200, 404]], ['editor@acme.test', 'editor', [403, 403, 403]], ['viewer@acme.test', 'viewer', [403, 403, 403]]] as const) {
      await addMember(org, email, role)
      await signInAs(page, email, machinesPage(org))
      if (role === 'admin') {
        await expect(link).toHaveAttribute('aria-current', 'page')
        await expect(page.locator('[data-machine-pair]')).toBeVisible()
      } else {
        await expect(page.locator('main')).toBeVisible()
        await expect(link).toHaveCount(0)
        await expect(page.locator('[data-machine-pair]')).toHaveCount(0)
        await expect(page.getByRole('heading', { name: m('heading') })).toHaveCount(0)
      }
      expect(await asks(email), role).toEqual([...status])
    }
    expect(await asks('owner@globex.test')).toEqual([404, 404, 404])
  } finally {
    await setFlag(FLAG, '--remove-allow-org', org.slug)
  }
  await signInAs(page, 'admin@acme.test', machinesPage(org))
  await expect(page.locator('main')).toBeVisible()
  await expect(link).toHaveCount(0)
  await expect(page.locator('[data-machine-pair]')).toHaveCount(0)
})
