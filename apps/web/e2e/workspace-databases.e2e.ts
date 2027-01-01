/**
 * MCH-6: PostgreSQL, MySQL and Redis beside a cloud workspace (docs/cloud/databases-in-a-workspace.md) in the browser. (`databases.e2e.ts` is about the
 * databases of a team, which Cowork asks through the platform.)
 *
 * With runner containers (`NEXGILE_DEV_RUNNERS=provider`; the tests skip without them): somebody turns the databases on in a workspace that is open
 * already, names the file that fills one, and the next terminal has them; a file that stops in line 300, a wrong port and a file that is missing are said
 * at their place; two people at the same moment; who may only read it, with and without the page; another organisation; answers that come late or are an
 * error; a sign-in that ends while somebody types; a long name; an environment that is built ahead with them; and the platform's switch turned off again.
 * The programs themselves, kills, a full disk and other versions with data are in `infra/runner/databases-smoke.ts`.
 */
import type { Locator, Page } from '@playwright/test'
import type { SideServicesState } from '@nexgile/shared/protocol'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, test } from './support/fixtures.ts'
import { loadUntilShown } from './support/load.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from './support/runners.ts'
import { stack } from './support/stack.ts'
import { inTerminal, newChat, readyWorkspace, shot, type Target } from './support/screen.ts'
import { en } from './support/session-checks.ts'
import { openTerminal } from './support/terminal.ts'
import { animationsDone } from './support/waits.ts'
import { asOwner, deleteWorkspaces, runnerCall, trustRepositories } from './support/workspace.ts'

const FLAG = 'cloud.side_services'
const d = (key: string, values?: Record<string, string | number>) => en(`cloud.sideServices.${key}`, values)

const TABLES = 40
const SHOP = Array.from({ length: TABLES }, (_, i) => `CREATE TABLE shelf_${i + 1} (id int PRIMARY KEY, name text NOT NULL);\nINSERT INTO shelf_${i + 1} VALUES (1, 'Lamp „Mond“ 🌙 ${i + 1}');`).join('\n')
/** 299 lines that go through, and one that does not. */
const STOPS = `CREATE TABLE half (id int);\n${Array.from({ length: 298 }, (_, i) => `INSERT INTO half VALUES (${i});`).join('\n')}\nINSERT INTO nowhere VALUES (1);\n`
const LONG = `db/${'Ünï-'.repeat(20)}<b>عربي</b>-🌙.sql`
const FILES = { 'db/seed.sql': `${SHOP}\n`, 'db/stops.sql': STOPS, 'db/visitors.redis': 'SET greeting "Good evening"\n', [LONG]: 'CREATE TABLE long_name (id int);\n' }

type Api = { sideServices: { state(): Promise<SideServicesState> }; readFile(path: string): Promise<string> }
const read = (page: Page, path: string) => page.evaluate((file) => (window as unknown as { electronAPI: Api }).electronAPI.readFile(file).catch(() => ''), path)

const dialog = (page: Page) => page.getByTestId('project-settings-dialog')
const card = (page: Page) => dialog(page).getByTestId('workspace-databases')
const row = (page: Page, kind: string) => card(page).getByTestId(`database-${kind}`)
const stateOf = (page: Page, kind: string) => card(page).getByTestId(`database-state-${kind}`)

async function openCard(page: Page): Promise<void> {
  const menu = page.getByTestId('project-name-menu')
  const inList = page.getByRole('main').getByRole('button', { name: 'hello-world', exact: true }).first()
  await expect(menu.or(inList).first()).toBeVisible({ timeout: 60_000 })
  if (!await menu.isVisible()) await inList.click()
  await menu.click()
  await page.getByTestId('project-menu-settings').click()
  await dialog(page).locator('[data-settings-section="environment"]').click()
  await expect(card(page)).toBeVisible({ timeout: 60_000 })
  await card(page).scrollIntoViewIfNeeded()
}

const ready = (page: Page, kind: string, timeout = 60_000) => expect(stateOf(page, kind)).toHaveAttribute('data-status', 'ready', { timeout })

async function fill(page: Page, kind: string, file: string): Promise<void> {
  await row(page, kind).getByLabel(d('fill')).fill(file)
  await card(page).getByTestId(`database-save-${kind}`).click()
}

async function inEveryLook(page: Page, part: Locator, name: string): Promise<void> {
  for (const [look, colorScheme, width] of [['light', 'light', 1440], ['dark', 'dark', 1440], ['narrow', 'light', 1280], ['zoomed', 'dark', 720], ['phone', 'light', 390], ['small-phone', 'dark', 360]] as const) {
    await page.emulateMedia({ colorScheme })
    // 720 pixels wide and 450 high is what is left of 1440 at 200 %
    await page.setViewportSize({ width, height: width === 720 ? 450 : 900 })
    await expect(page.getByTestId('project-name-menu').or(page.getByRole('main').getByRole('button', { name: 'hello-world', exact: true })).or(part).first()).toBeVisible()
    if (!await part.isVisible()) await openCard(page)
    await part.scrollIntoViewIfNeeded()
    await animationsDone(page)
    await expectNoSeriousViolations(page, { include: '[data-testid="project-settings-dialog"]' })
    expect(await part.evaluate(node => node.scrollWidth - node.clientWidth), `${look}: the card does not scroll sideways`).toBeLessThanOrEqual(0)
    // Nothing in the first line of a database lies on something else there: its name, the version, the state and the button
    expect(await part.evaluate((node) => {
      const over: string[] = []
      for (const line of node.querySelectorAll('[data-testid^="database-"] > div:first-child')) {
        const boxes = [...line.querySelectorAll('span[id$="-name"], button, [role="status"], span:not(:has(*))')].filter(one => one.clientWidth > 1 && !one.parentElement!.closest('button')).map(one => ({ said: one.textContent, box: one.getBoundingClientRect() }))
        for (const [i, a] of boxes.entries()) for (const b of boxes.slice(i + 1)) {
          if (a.box.left < b.box.right && b.box.left < a.box.right && a.box.top < b.box.bottom && b.box.top < a.box.bottom && a.said !== b.said) over.push(`${a.said} / ${b.said}`)
        }
      }
      return over
    }), `${look}: nothing overlaps`).toEqual([])
    expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth), `${look}: nor does the page`).toBeLessThanOrEqual(0)
    await shot(page, `databases-${name}-${look}`)
  }
  await page.emulateMedia({ colorScheme: null })
  await page.setViewportSize({ width: 1440, height: 900 })
  if (!await part.isVisible()) await openCard(page)
}

/** The page's own connection to the workspace, whose answers to one channel come late, or are an error. */
async function answersTo(page: Page, channel: string) {
  const state = { answer: 'comes' as 'comes' | 'fails' | 'slow', asked: 0 }
  await page.routeWebSocket(/\/workspaces\/[^/]+\/rpc(\?|$)/, (ws) => {
    const server = ws.connectToServer()
    ws.onMessage((message) => {
      const text = String(message)
      if (text.includes(`"${channel}"`)) {
        state.asked++
        const { id } = JSON.parse(text) as { id: string }
        if (state.answer === 'fails') return ws.send(JSON.stringify({ id, type: 'response', channel, error: { code: 'HANDLER_ERROR', message: 'The disk is full.' } }))
        if (state.answer === 'slow') return void setTimeout(() => server.send(message), 5_000)
      }
      server.send(message)
    })
  })
  return state
}

test.describe('databases beside a workspace', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)
  test.use({ actionTimeout: 20_000 })
  test.beforeEach(async ({ org }) => { await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug) })
  test.afterEach(async ({ org }) => {
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await deleteWorkspaces(org)
  })

  test('the normal way: on in an open workspace, filled, in the next terminal, and there again after a stop', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(480_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    const { folder } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel }, 'medium', FILES)
    await openCard(page)
    for (const kind of ['postgres', 'mysql', 'redis']) await expect(row(page, kind)).toHaveAttribute('data-on', 'false')
    await expectNoSeriousViolations(page, { include: '[data-testid="project-settings-dialog"]' })
    await shot(page, 'databases-off')

    // With the keyboard only
    const postgres = row(page, 'postgres').getByRole('switch', { name: 'PostgreSQL' })
    await postgres.focus()
    await page.keyboard.press('Space')
    await ready(page, 'postgres')
    await expect(row(page, 'postgres')).toContainText('DATABASE_URL')
    const file = row(page, 'postgres').getByLabel(d('fill'))
    await file.focus()
    await page.keyboard.type('db/seed.sql')
    // Twice at once: it is taken once
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await expect(card(page).getByTestId('database-save-postgres')).toHaveCount(0)
    await expect(card(page).getByTestId('database-filled-postgres')).toContainText('db/seed.sql', { timeout: 60_000 })
    await row(page, 'redis').getByRole('switch', { name: 'Redis' }).click()
    await ready(page, 'redis')
    await expect(row(page, 'redis')).toContainText('REDIS_URL')
    await expect(card(page)).toContainText(d('threads'))
    await inEveryLook(page, card(page), 'on')
    await page.keyboard.press('Escape')
    await expect(dialog(page)).toHaveCount(0)

    await newChat(page)
    const count = `psql -Atc "select count(*) from pg_tables where schemaname = 'public'"`
    await inTerminal(page, `${count} > tables.txt; psql -Atc "select name from shelf_7" >> tables.txt; psql -c "create table mine as select 7 as n"; redis-cli --raw SET mine 7 >> tables.txt; echo over >> tables.txt`)
    await expect.poll(() => read(page, `${folder}/tables.txt`), { timeout: 60_000 }).toBe(`${TABLES}\nLamp „Mond“ 🌙 7\nOK\nover\n`)

    // Off keeps what is in it; the variables and the port go
    await openCard(page)
    await postgres.click()
    await expect(row(page, 'postgres')).toHaveAttribute('data-on', 'false')
    await expect(stateOf(page, 'postgres')).toHaveCount(0)
    await postgres.click()
    await ready(page, 'postgres')
    // Every choice, the log and more variables
    await card(page).getByTestId('database-more-postgres').click()
    await expect(card(page).getByTestId('database-log-postgres')).toContainText('db/seed.sql fills it')
    await row(page, 'postgres').getByLabel(d('alsoAs')).fill('SHOP_DATABASE_URL')
    await card(page).getByTestId('database-save-postgres').click()
    await expect(row(page, 'postgres')).toContainText('SHOP_DATABASE_URL')
    await page.reload()
    await openCard(page)
    await expect(row(page, 'postgres')).toContainText('SHOP_DATABASE_URL')
    await expect(row(page, 'postgres').getByLabel(d('fill'))).toHaveValue('db/seed.sql')
    await page.keyboard.press('Escape')
    await newChat(page)
    await inTerminal(page, `psql "$SHOP_DATABASE_URL" -Atc "select n from mine" > again.txt; echo over >> again.txt`)
    await expect.poll(() => read(page, `${folder}/again.txt`), { timeout: 60_000 }).toBe('7\nover\n')

    // Emptying asks first, and fills it again as at the beginning
    await openCard(page)
    await card(page).getByTestId('database-empty-postgres').click()
    const question = page.getByRole('alertdialog').or(page.getByRole('dialog', { name: d('empty.title', { name: 'PostgreSQL' }) }))
    await expect(question).toContainText(d('empty.textFill', { file: 'db/seed.sql' }))
    await animationsDone(page)
    await shot(page, 'databases-empty')
    await page.keyboard.press('Escape')
    await expect(question).toHaveCount(0)
    await expect(dialog(page)).toBeVisible()
    await card(page).getByTestId('database-empty-postgres').click()
    await question.getByRole('button', { name: d('empty.button') }).click()
    await expect(question).toHaveCount(0)
    await ready(page, 'postgres')
    await page.keyboard.press('Escape')
    await newChat(page)
    await inTerminal(page, `${count} > emptied.txt; echo over >> emptied.txt`)
    await expect.poll(() => read(page, `${folder}/emptied.txt`), { timeout: 60_000 }).toBe(`${TABLES}\nover\n`)

    // Without the platform's switch nothing of it is there, and what was in it stays for the day that it comes back
    await openCard(page)
    await setFlag(FLAG, '--remove-allow-org', org.slug)
    await expect(card(page)).toHaveCount(0, { timeout: 60_000 })
    await setFlag(FLAG, '--enabled', 'true', '--allow-org', org.slug)
    await expect(row(page, 'postgres')).toHaveAttribute('data-on', 'true', { timeout: 60_000 })
  })

  test('a file that stops in line 300, one that is missing, a wrong port, and a long name', async ({ page, org, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(420_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    await readyWorkspace(page, org, { fakeGithub, model: fakeModel }, 'medium', FILES)
    await openCard(page)
    await row(page, 'postgres').getByRole('switch').click()
    await ready(page, 'postgres')
    const filled = card(page).getByTestId('database-filled-postgres')
    await fill(page, 'postgres', 'db/stops.sql')
    await expect(filled).toContainText('db/stops.sql', { timeout: 60_000 })
    await expect(filled).toHaveAttribute('role', 'alert')
    await expect(filled).toContainText('300')
    await expect(filled).toContainText('nowhere')
    await inEveryLook(page, card(page), 'stops')
    // The server is there and empty: the next file fills it
    await fill(page, 'postgres', 'db/missing.sql')
    await expect(filled).toContainText('There is no file db/missing.sql in the workspace.')
    await fill(page, 'postgres', LONG)
    await expect(filled).toContainText(LONG)
    await expect(filled).not.toHaveAttribute('role', 'alert')
    await expect(filled.locator('b')).toHaveCount(0)
    await inEveryLook(page, card(page), 'long')

    // What cannot be is said at its field, and nothing is sent
    const field = row(page, 'postgres').getByLabel(d('fill'))
    await field.fill('../secret.sql')
    await expect(row(page, 'postgres').getByRole('alert')).toHaveText(d('problem.fill'))
    await expect(field).toHaveAttribute('aria-invalid', 'true')
    await expect(card(page).getByTestId('database-save-postgres')).toBeDisabled()
    await row(page, 'postgres').getByRole('button', { name: en('common.cancel') }).click()
    await expect(field).toHaveValue(LONG)
    await card(page).getByTestId('database-more-postgres').click()
    await row(page, 'postgres').getByLabel(d('port')).fill('80')
    await expect(row(page, 'postgres').getByRole('alert')).toHaveText(d('problem.port'))
    await row(page, 'postgres').getByLabel(d('port')).fill('6379')
    await expect(row(page, 'postgres').getByRole('alert')).toHaveCount(0)
    await card(page).getByTestId('database-save-postgres').click()
    await expect(card(page).getByTestId('database-save-postgres')).toHaveCount(0)
    // Redis has the same port as usual: it cannot be turned on beside it, and the page says why
    await row(page, 'redis').getByRole('switch').click()
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('cloud.docker.failed') })).toBeVisible()
    await expect(row(page, 'redis')).toHaveAttribute('data-on', 'false')
    await shot(page, 'databases-port-taken')
  })

  test('answers that come late or are an error, two people at once, and a sign-in that ends: nothing typed is lost', async ({ page, org, fakeGithub, fakeModel, consoleGuard, signInAs, browser }) => {
    test.setTimeout(420_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|401 \(Unauthorized\)|HANDLER_ERROR|The disk is full/)
    // The last route that is set wins, and `readyWorkspace` sets one of its own: this one goes on the page that is loaded again
    const { route } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel }, 'medium', FILES)
    const answers = await answersTo(page, 'side-services:set')
    await page.reload()
    await openCard(page)
    const postgres = row(page, 'postgres')

    answers.answer = 'slow'
    await postgres.getByRole('switch').click()
    // While it is on its way nobody can press again
    await expect(postgres.getByRole('switch')).toBeDisabled()
    await expect(card(page).getByTestId('database-saving-postgres')).toBeVisible()
    await shot(page, 'databases-slow')
    await ready(page, 'postgres')
    await expect(postgres.getByRole('switch')).toBeEnabled()
    expect(answers.asked).toBe(1)

    answers.answer = 'fails'
    await fill(page, 'postgres', 'db/seed.sql')
    await expect(page.locator('[data-sonner-toast]').filter({ hasText: 'The disk is full.' })).toBeVisible()
    await expect(postgres.getByLabel(d('fill'))).toHaveValue('db/seed.sql')
    await shot(page, 'databases-error')

    // Another person changes it meanwhile: this one is told, sees what stands there now, and the text is still there
    answers.answer = 'comes'
    const context = await browser.newContext({ baseURL: stack.web, viewport: { width: 1280, height: 900 } })
    const second = await context.newPage()
    await signInAs(second, org.owner.email, `${new URL(page.url()).pathname}?route=${encodeURIComponent(route)}`)
    await openCard(second)
    await fill(second, 'postgres', 'db/stops.sql')
    await expect(second.getByTestId('database-filled-postgres')).toContainText('300', { timeout: 60_000 })
    await expect(page.getByTestId('database-filled-postgres')).toContainText('300')
    await expect(postgres.getByLabel(d('fill'))).toHaveValue('db/seed.sql')
    await context.close()

    // The sign-in ends: after signing in again the text is there, and is saved
    const path = new URL(page.url()).pathname + new URL(page.url()).search
    await page.reload()
    await openCard(page)
    await expect(postgres.getByLabel(d('fill'))).toHaveValue('db/seed.sql')
    await page.context().clearCookies()
    await page.reload()
    await page.waitForURL(url => url.pathname === '/sign-in')
    await signInAs(page, org.owner.email, path)
    await openCard(page)
    await expect(postgres.getByLabel(d('fill'))).toHaveValue('db/seed.sql')
    await card(page).getByTestId('database-save-postgres').click()
    await expect(page.getByTestId('database-filled-postgres')).toContainText('db/seed.sql', { timeout: 60_000 })
  })

  test('who may: an editor changes it, a viewer reads it, and another organisation finds nothing', async ({ page, org, addMember, signInAs, fakeGithub, fakeModel, consoleGuard }) => {
    test.setTimeout(420_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state|WebSocket connection to|404 \(Not Found\)/)
    const { target, route } = await readyWorkspace(page, org, { fakeGithub, model: fakeModel }, 'medium', FILES)
    const path = `${new URL(page.url()).pathname}?route=${encodeURIComponent(route)}`
    const choice = { isOn: true, version: '16', port: 5432, fill: '', variables: [] }
    const people: Array<[role: 'editor' | 'viewer', email: string]> = [['editor', 'editor@acme.test'], ['viewer', 'viewer@acme.test']]
    for (const [role, email] of people) {
      const userId = await addMember(org, email, 'editor')
      await asOwner(org, client => client.call('workspaces.access.set', { params: { ...target, userId }, body: { role } }))
      await page.context().clearCookies()
      await signInAs(page, email, path)
      await openCard(page)
      if (role === 'editor') {
        await row(page, 'postgres').getByRole('switch').click()
        await ready(page, 'postgres')
        continue
      }
      await ready(page, 'postgres')
      await expect(row(page, 'postgres').getByRole('switch')).toBeDisabled()
      await expect(row(page, 'postgres').getByLabel(d('fill'))).toBeDisabled()
      await expect(card(page).getByTestId('database-empty-postgres')).toHaveCount(0)
      await card(page).getByTestId('database-more-postgres').click()
      await expect(row(page, 'postgres')).toContainText(d('log.editors'))
      await expect(card(page).getByTestId('database-log-postgres')).toHaveCount(0)
      await expectNoSeriousViolations(page, { include: '[data-testid="project-settings-dialog"]' })
      await shot(page, 'databases-viewer')
      // The same without the page
      for (const [channel, args] of [['side-services:set', ['postgres', { ...choice, isOn: false }, choice]], ['side-services:empty', ['postgres']], ['side-services:log', ['postgres']]] as const) {
        const answer = await runnerCall(page, target, channel, [...args])
        expect([channel, answer.kind]).toEqual([channel, 'error'])
      }
      await ready(page, 'postgres')
    }
    await page.context().clearCookies()
    await signInAs(page, 'owner@globex.test')
    expect((await runnerCall(page, target as Target, 'side-services:state')).kind, 'no socket for another organisation').toBe('closed')
    // Who turned it on stands in the audit log, without an address or a password
    const { items } = await asOwner(org, client => client.call('audit.list', { params: { orgId: org.id }, query: { action: 'workspace.side_service_changed', limit: 50 } }))
    expect(items.length).toBeGreaterThan(0)
    expect(items[0]!.details).toMatchObject({ service: 'postgres', change: 'on' })
    expect(JSON.stringify(items)).not.toMatch(/password|postgres(ql)?:\/\//)
  })

  test('an environment that is built ahead with databases: a step migrates them, and a new workspace begins with the data and passwords of its own', async ({ page, org, fakeGithub, consoleGuard }) => {
    test.setTimeout(600_000)
    consoleGuard.allow(/WebSocket is already in CLOSING or CLOSED state/)
    const { repositories } = await fakeGithub.installApp(org, { repositories: ['shop-demo'] })
    const repository = repositories[0]!
    await fakeGithub.pushCommit(repository.fullName, {
      '.gitignore': 'node_modules/\n',
      'db/seed.sql': "CREATE TABLE lamps (name text);\nINSERT INTO lamps VALUES ('Moon'), ('Sun');\n",
      '.nexgile/environment.yaml': `services:
  postgres: { version: 17, fill: db/seed.sql, variables: [SHOP_DATABASE_URL] }
  redis: {}
steps:
  - psql "$SHOP_DATABASE_URL" -c "alter table lamps add stock int not null default 5"
  - redis-cli SET visits 41
  - mkdir -p node_modules && printenv PGPASSWORD | sha256sum > node_modules/of-the-build
check: test "$(psql -Atc 'select sum(stock) from lamps')" = 10 && test "$(redis-cli INCR visits)" = 42
`,
    }, 'Databases that are filled ahead')
    await setFlag('cloud.environments', '--allow-org', org.slug)
    try {
      await page.goto(`/o/${org.slug}/settings/environments`)
      await page.getByRole('button', { name: en('web.settings.environments.add') }).click()
      const dialog = page.locator('dialog[data-settings-dialog="add-environment"]')
      await dialog.locator(`[data-repository="${repository.fullName}"]`).click()
      await dialog.getByRole('button', { name: en('web.settings.environments.addAndBuild') }).click()
      await expect(page.locator('[data-build="1"][data-build-state="good"], [data-build="1"][data-build-state="failed"]')).toBeVisible({ timeout: 240_000 })
      await shot(page, 'databases-built-ahead')
      await expect(page.locator('[data-build="1"][data-build-state="good"]')).toBeVisible()

      const workspaceId = await asOwner(org, async (client) => (await client.call('workspaces.create', { params: { orgId: org.id }, body: { name: 'Filled ahead', repositoryIds: [repository.id] } })).workspace.id)
      await page.goto(`/o/${org.slug}/agents/w/${workspaceId}`)
      await loadUntilShown(page, async () => {}, page.getByRole('button', { name: en('cloud.ai.skipForNow') }), { guard: consoleGuard, timeout: 240_000 })
      await page.getByRole('button', { name: en('cloud.ai.skipForNow') }).click()
      await trustRepositories(page)
      const terminal = await openTerminal(page)
      await terminal.run(`echo "it holds: $(psql -Atc 'show server_version_num' | cut -c1-2) $(psql -Atc 'select sum(stock) from lamps') $(redis-cli GET visits)"`, /^it holds: 17 10 42$/m)
      await terminal.run('printenv PGPASSWORD | sha256sum | diff -q - node_modules/of-the-build > /dev/null && echo "password: the same" || echo "password: another"', /^password: another$/m)
    } finally {
      await setFlag('cloud.environments', '--remove-allow-org', org.slug)
    }
  })
})
