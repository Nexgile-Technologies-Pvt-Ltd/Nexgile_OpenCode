/**
 * BTN-4, alarms from production in the web app, on the local stack (a fresh organisation per test, SPC-16's `specsTeam`): each
 * alarm is sent as a monitoring tool does it, to the project's address, without a session.
 *
 * - An alarm arrives while the page is open; 38 of them at the same moment are one message that says so, and the line of the last
 *   hour; the numbers go on without a reload and without an event, also after an answer that was lost. Over: it is Done; the next
 *   day it is the same message again. Words of the tool never become markup. A wrong secret and a body that is no JSON store
 *   nothing. A Viewer reads the same and has no control; another organisation is told nothing.
 * - Put into a theme it stands there with its title and its number, and is not Done by itself any more. The list and the item's
 *   page of before show it too, with the new screens off.
 * - "Began right after pull request 1 was merged", from the fake GitHub, with the job that really looks; and more different alarms than
 *   get a message of their own stand together in one, with the list.
 * - No serious or critical axe issue in light and dark; 1440 to 320 pixels, 200 % zoom and a finger, without a sideways scroll.
 * What the five tools send, what is one alarm, the limits, the hiding of addresses and credentials, and 1,000 calls in a minute are in
 * `apps/platform-api/src/feedback/alarms/__tests__/`.
 */
import type { Locator, Page } from '@playwright/test'
import type { FeedbackSummary, PlatformClient } from '@nexgile/platform-client'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { newRequestContext, platformClient } from '../support/platform.ts'
import { signedInRequestContext } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { sideways } from '../support/sideways.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, setNewScreens, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
/** Somebody of another organisation (globex-dev). */
const OUTSIDER = 'member@globex.test'
const MARKUP = '<img src=x onerror="window.__fbHit=1">'
/** A page reads its alarms again after a minute. (Not `runFor`: it would pass the time limit of the request that it starts, too.) */
const aMinuteLater = (page: Page) => page.clock.fastForward(61_000)

const newLine = (page: Page, key: string) => page.locator(`[data-desk-new="${key}"]`)
const themeLine = (page: Page, key: string) => page.locator(`[data-desk-theme="${key}"]`)
const alarmPart = (page: Page) => page.locator('[data-feedback-section="alarm"]')

/** An alarm in the form of Prometheus Alertmanager. */
const timeouts = (o: { status?: 'firing' | 'resolved'; summary?: string; name?: string } = {}) => {
  const labels = { alertname: o.name ?? 'PaymentTimeouts', service: 'Payment service', environment: 'production', severity: 'critical' }
  return {
    version: '4',
    status: o.status ?? 'firing',
    receiver: 'nexgile',
    groupKey: '{}',
    externalURL: 'https://alerts.example',
    alerts: [{ status: o.status ?? 'firing', labels, annotations: { summary: o.summary ?? '38 timeouts in 10 minutes', description: 'The bank did not answer.' }, startsAt: new Date().toISOString(), endsAt: o.status === 'resolved' ? new Date().toISOString() : '0001-01-01T00:00:00Z', generatorURL: 'https://prometheus.example/graph', fingerprint: 'c6eadffa33fcdf37' }],
  }
}

interface Watched {
  team: SpecsTeam
  key: string
  projectId: string
  client: PlatformClient
  /** What a monitoring tool does, and the status it gets back. */
  send(body: unknown, secret?: string): Promise<number>
  items(): Promise<FeedbackSummary[]>
  path(rest?: string): string
  dispose(): Promise<void>
}

/** A project with the new screens on and an address for alarms. */
async function watched(team: SpecsTeam, key: string, roles: Record<string, 'editor' | 'viewer'>): Promise<Watched> {
  await setNewScreens(team, true)
  const project = await createProject(team, { name: `Storefront ${key}`, key })
  for (const [email, role] of Object.entries(roles)) await addProjectMember(team, project.id, email, role)
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }
  const { url } = await client.call('specs.feedbackAlarms.make', { params, body: { madeAt: null } })
  const { pathname } = new URL(url)
  const tool = await newRequestContext()
  return {
    team,
    key,
    projectId: project.id,
    client,
    send: async (body, secret) => (await tool.post(secret ? pathname.replace(/[^/]+$/, secret) : pathname, { headers: { 'content-type': 'application/json' }, data: Buffer.from(typeof body === 'string' ? body : JSON.stringify(body)) })).status(),
    items: async () => (await client.call('specs.feedback.list', { params, query: {} })).items,
    path: (rest = '') => `${specsPaths.project(team.orgSlug, key)}/feedback${rest}`,
    dispose: () => tool.dispose(),
  }
}

/** Picks a line up with the mouse and lets it go in the middle of another; the desk drags with pointer events. */
async function dragOnto(from: Locator, to: Locator): Promise<void> {
  const page = from.page()
  const [a, b] = [(await from.boundingBox())!, (await to.boundingBox())!]
  await page.mouse.move(a.x + a.width / 2, a.y + a.height / 2)
  await page.mouse.down()
  await page.mouse.move(a.x + a.width / 2 + 12, a.y + a.height / 2 - 12, { steps: 4 })
  await expect(page.locator('[data-desk-overlay]')).toBeVisible()
  await page.mouse.move(b.x + b.width / 2, b.y + b.height / 2, { steps: 8 })
  await expect(page.locator('[data-desk-over]')).toHaveCount(1)
  await page.mouse.up()
}

test('BTN-4: 38 alarms are one message with its number and its last hour, which go on without a reload; over it is Done, and back again the same one', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
  const w = await watched(team, 'ALA', { [EDITOR]: 'editor', [VIEWER]: 'viewer' })
  const page = team.people[EDITOR]!.page
  try {
    await page.clock.install()
    await openShown(page, team, w.path(), page.getByRole('heading', { name: en('specs.help.empty.feedback.heading') }))

    // it arrives while the page is open
    expect(await w.send(timeouts())).toBe(200)
    const line = newLine(page, 'FB-1')
    await expect(line).toContainText('Payment service: 38 timeouts in 10 minutes', { timeout: 30_000 })
    await expect(line.locator('[data-desk-way="alarm"]')).toContainText(en('specs.feedback.source.alarm'))
    await expect(line.locator('svg.lucide-siren').first()).toBeAttached()

    // 37 more at the same moment: one message, and the page says so after its next reading
    expect(new Set(await Promise.all(Array.from({ length: 37 }, () => w.send(timeouts()))))).toEqual(new Set([200]))
    expect((await w.items()).map((i) => [i.key, i.source, i.times, i.alarm?.state, i.alarm?.lastHour.reduce((a, b) => a + b, 0)])).toEqual([['FB-1', 'alarm', 38, 'firing', 38]])
    await aMinuteLater(page)
    await expect(line).toContainText(/Alarm from production, 38 times, last/)
    await expect(line.getByRole('img', { name: '38 times in the last hour' })).toBeVisible()

    // its page: goes on, how often, the hour, and where it came from
    await line.getByRole('link').click()
    const part = alarmPart(page)
    await expect(part.locator('[data-alarm-state="firing"]')).toHaveText(en('specs.feedback.alarm.goesOn'))
    await expect(part.locator('[data-alarm-comes="38"]')).toContainText(/^38 times, last/)
    await expect(part.locator('[data-alarm-closes]')).toBeVisible()
    await expect(part.locator('[data-alarm-fact="service"]')).toContainText('Payment service')
    await expect(part.locator('[data-alarm-link]')).toHaveAttribute('href', 'https://prometheus.example/graph')
    await expect(page.locator('[data-feedback-history]')).toContainText('Sent by Prometheus Alertmanager')
    const hour = part.getByRole('table', { name: en('specs.feedback.alarm.hourTable') })
    await expect(hour.getByRole('row')).toHaveCount(13)
    await expect(hour.getByRole('row').filter({ hasText: '38' })).toHaveCount(1)
    await part.locator('[data-alarm-hour-part="11"]').hover()
    await expect(part.locator('[data-alarm-part="11"]')).toContainText(en('specs.feedback.alarm.lastPart', { minutes: 5 }))

    // the next one while somebody reads: an answer that is lost changes nothing, the one after it says 39
    expect(await w.send(timeouts({ summary: '41 timeouts in 10 minutes' }))).toBe(200)
    team.people[EDITOR]!.consoleGuard.allow(/Failed to load resource|ERR_FAILED/)
    let lost = 0
    await page.route('**/api/v1/orgs/*/feedback/*', (route) => (lost++, route.abort()))
    await aMinuteLater(page)
    await expect.poll(() => lost).toBeGreaterThan(0)
    await expect(part.locator('[data-alarm-comes="38"]')).toBeVisible()
    await page.unroute('**/api/v1/orgs/*/feedback/*')
    await aMinuteLater(page)
    await expect(part.locator('[data-alarm-comes="39"]')).toBeVisible()
    await expect(line).toContainText('Payment service: 41 timeouts in 10 minutes')
    await expect(page.locator('[data-feedback-problem]')).toHaveCount(0)

    // over: Done by itself, nothing is left to sort; the page says since when
    expect(await w.send(timeouts({ status: 'resolved' }))).toBe(200)
    expect((await w.items()).map((i) => [i.key, i.status, i.alarm?.state])).toEqual([['FB-1', 'done', 'resolved']])
    await aMinuteLater(page)
    await expect(part.locator('[data-alarm-state="resolved"]')).toBeVisible()
    await expect(line).toHaveCount(0)
    await expect(part.locator('[data-alarm-closes]')).toHaveCount(0)

    // the same day again: the same message, open again
    expect(await w.send(timeouts())).toBe(200)
    expect((await w.items()).map((i) => [i.key, i.status, i.times, i.alarm?.state])).toEqual([['FB-1', 'new', 40, 'firing']])
    await aMinuteLater(page)
    await expect(line).toBeVisible()
    await expect(part.locator('[data-alarm-state="firing"]')).toBeVisible()

    // a wrong secret, and a body that is no JSON: nothing is stored
    expect(await w.send(timeouts({ name: 'Other' }), `nfa_${'A'.repeat(54)}`)).toBe(404)
    expect(await w.send('{"name": "x"')).toBe(400)
    // one of a list that says nothing: none of them is stored, so that the tool can send them again
    expect(await w.send([{ name: 'Basket' }, {}])).toBe(422)
    expect(await w.items()).toHaveLength(1)
    // words that would run if they were ever made into elements, and long ones
    expect(await w.send([{ name: MARKUP, title: MARKUP, text: MARKUP, service: MARKUP, severity: MARKUP }, { title: 'x'.repeat(5_000), text: 'y'.repeat(20_000) }])).toBe(200)
    const items = await w.items()
    expect(items).toHaveLength(3)
    for (const { key } of items) {
      await openShown(page, team, w.path(`/${key}`), alarmPart(page))
      expect(await sideways(page), key).toEqual([])
    }
    expect(await page.evaluate(() => (window as unknown as { __fbHit?: number }).__fbHit ?? 0)).toBe(0)

    // a Viewer reads the same and changes nothing
    const viewer = team.people[VIEWER]!.page
    await openShown(viewer, team, w.path('/FB-1'), alarmPart(viewer))
    await expect(alarmPart(viewer).locator('[data-alarm-comes="40"]')).toBeVisible()
    await expect(newLine(viewer, 'FB-1').locator('svg.lucide-siren').first()).toBeVisible()
    await expect(viewer.locator('[data-feedback-item] select, [data-desk-new-menu], [data-desk-choose]')).toHaveCount(0)

    const outsider = await signedInRequestContext(OUTSIDER)
    try {
      const other = platformClient(outsider.request)
      const params = { orgId: team.orgId, projectId: w.projectId }
      const status = (run: Promise<unknown>) => run.then(() => 200, (e: { status?: number }) => e.status)
      expect(await Promise.all([status(other.call('specs.feedbackAlarms.read', { params })), status(other.call('specs.feedbackAlarms.make', { params, body: { madeAt: null } })), status(other.call('specs.feedback.list', { params, query: {} })), status(other.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: items[0]!.id } }))])).toEqual([404, 404, 404, 404])
    } finally {
      await outsider.request.dispose()
    }
  } finally {
    await w.dispose()
  }
})

test('BTN-4: in a theme an alarm stands with its title and its number, and is not Done by itself; the pages of before show it too', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const w = await watched(team, 'ALB', { [EDITOR]: 'editor' })
  const page = team.people[EDITOR]!.page
  try {
    const { theme } = await w.client.call('specs.themes.create', { params: { orgId: team.orgId, projectId: w.projectId }, body: { title: 'Payment gives up too early' } })
    for (let n = 0; n < 3; n++) expect(await w.send(timeouts())).toBe(200)
    await openShown(page, team, w.path(`/themes/${theme.key}`), newLine(page, 'FB-1'))
    await dragOnto(newLine(page, 'FB-1').getByRole('link'), themeLine(page, theme.key))
    await expect(page.locator('[data-desk-moved]')).toBeVisible()
    await expect(themeLine(page, theme.key).locator('[data-desk-people]')).toHaveText('3 alarms')
    const report = page.locator('[data-desk-report="FB-1"]')
    await expect(report.locator('[data-desk-alarm]')).toHaveText('Payment service: 38 timeouts in 10 minutes')
    await expect(report).toContainText(/3 times, last/)
    await expect(report.locator('[data-desk-words]')).toHaveCount(0)

    // over: somebody works on it, so it stays where it is
    expect(await w.send(timeouts({ status: 'resolved' }))).toBe(200)
    expect((await w.items()).map((i) => [i.status, i.theme?.key, i.alarm?.state])).toEqual([['triaged', theme.key, 'resolved']])

    // the list of before inside the new screens, and the pages of before without them
    await openShown(page, team, w.path('?view=list&source=alarm'), page.locator('[data-feedback-row="FB-1"]'))
    await expect(page.locator('[data-feedback-row="FB-1"]')).toContainText(en('specs.feedback.source.alarm'))
    await setNewScreens(team, false)
    await openShown(page, team, w.path(), page.locator('[data-feedback-row="FB-1"]'))
    await expect(page.locator('[data-feedback-desk]')).toHaveCount(0)
    await expect(page.locator('[data-feedback-times="3"]')).toHaveText('3 times')
    await openShown(page, team, w.path('/FB-1'), alarmPart(page))
    await expect(alarmPart(page).locator('[data-alarm-state="resolved"]')).toBeVisible()
    await expectNoSeriousViolations(page)
  } finally {
    await w.dispose()
  }
})

test('BTN-4: what was merged before an alarm began; and many alarms at once stand together', async ({ browser, specsTeam, fakeGithub, specsPrs }) => {
  test.setTimeout(300_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const repo = (await fakeGithub.installApp(team.org, { repositories: ['specs-demo'] })).repositories[0]!
  const w = await watched(team, 'ALC', { [EDITOR]: 'editor' })
  const page = team.people[EDITOR]!.page
  try {
    await w.client.call('specs.repositories.connect', { params: { orgId: team.orgId, projectId: w.projectId }, body: { gitRepositoryId: repo.id } })
    const docs = await specsPrs.openPullRequest(repo.fullName, { title: 'Words of the start page', head: 'words' })
    const number = await specsPrs.openPullRequest(repo.fullName, { title: 'Shorter waiting in the payment service', head: 'waiting' })
    for (const merged of [docs, number]) await specsPrs.mergePullRequest(repo.fullName, merged)
    expect(await w.send(timeouts())).toBe(200)
    await page.clock.install()
    await openShown(page, team, w.path('/FB-1'), alarmPart(page))
    // the job looks 15 seconds later, and the page reads it at its next minute
    await expect.poll(async () => (await w.client.call('specs.feedback.get', { params: { orgId: team.orgId, itemId: (await w.items())[0]!.id } })).item.alarm?.merges?.map((m) => m.number), { timeout: 90_000 }).toEqual([number])
    await aMinuteLater(page)
    const merge = alarmPart(page).locator(`[data-alarm-merge="${number}"]`)
    await expect(merge).toContainText(new RegExp(`Began (right|1 minute) after pull request ${number} was merged`))
    await expect(merge).toContainText(`Shorter waiting in the payment service, ${repo.fullName}`)
    await expect(alarmPart(page)).toContainText(en('specs.feedback.alarm.notWhy'))
    await expect(alarmPart(page).locator('[data-alarm-merge]')).toHaveCount(1)

    // 60 different ones in one call: 49 more messages, and one with the eleven that are too many
    expect(await w.send(Array.from({ length: 60 }, (_, n) => ({ name: `Disk ${n}`, title: `Disk ${n} is full`, service: `Store ${n}` })))).toBe(200)
    const all = await w.client.call('specs.feedback.list', { params: { orgId: team.orgId, projectId: w.projectId }, query: { query: 'Many alarms at once' } })
    expect(all.items.map((i) => [i.title, i.times])).toEqual([['Many alarms at once', 11]])
    await openShown(page, team, w.path(`/${all.items[0]!.key}`), alarmPart(page))
    await expect(alarmPart(page).locator('[data-alarm-many="11"] li')).toHaveCount(11)
    await expect(alarmPart(page).locator('[data-alarm-many]')).toContainText('Disk 59 is full')
    await expectNoSeriousViolations(page)
  } finally {
    await w.dispose()
  }
})

test('BTN-4: light and dark, 1440 to 320 pixels, 200 % zoom, and a phone with a finger', async ({ browser, specsTeam }) => {
  test.setTimeout(240_000)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const w = await watched(team, 'ALD', { [EDITOR]: 'editor' })
  const page = team.people[EDITOR]!.page
  try {
    for (let n = 0; n < 5; n++) expect(await w.send(timeouts({ summary: `${n} timeouts` }))).toBe(200)
    expect(await w.send({ name: 'long'.repeat(50), service: 'שירות התשלומים', text: `${'word '.repeat(300)}\n${'x'.repeat(400)}`, link: `https://alerts.example/${'a'.repeat(300)}` })).toBe(200)
    for (const key of ['FB-1', 'FB-2']) {
      await page.setViewportSize({ width: 1440, height: 900 })
      await openShown(page, team, w.path(`/${key}`), alarmPart(page))
      for (const colorScheme of ['light', 'dark'] as const) {
        await page.emulateMedia({ colorScheme })
        await expectNoSeriousViolations(page)
      }
      await page.emulateMedia({ colorScheme: 'light' })
      for (const width of [1440, 1280, 1024, 720, 640, 390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        await expect.poll(() => sideways(page), { message: `${key}: no sideways scroll at ${width} px` }).toEqual([])
        await expect(alarmPart(page)).toBeVisible()
      }
    }
    const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true })
    try {
      const touched = await phone.newPage()
      await touched.goto(w.path())
      await expect(newLine(touched, 'FB-1')).toContainText(/5 times, last/, { timeout: 45_000 })
      expect(await sideways(touched)).toEqual([])
      await newLine(touched, 'FB-1').getByRole('link').tap()
      const part = alarmPart(touched)
      await part.locator('[data-alarm-hour-part="11"]').tap()
      await expect(part.locator('[data-alarm-part="11"]')).toContainText('5')
      expect((await part.locator('[data-alarm-link]').boundingBox())!.height).toBeGreaterThanOrEqual(43.5)
      await expectNoSeriousViolations(touched)
    } finally {
      await phone.close()
    }
  } finally {
    await w.dispose()
  }
})
