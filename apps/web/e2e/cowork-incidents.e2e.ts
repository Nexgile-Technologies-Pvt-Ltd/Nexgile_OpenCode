/**
 * The page Alerts and incidents of Cowork (AUT-6, docs/cloud/alerts-and-incidents.md) on the local stack, with a made-up Bitbucket and a made-up Slack. The incidents stand in the database as the
 * platform writes them; threads that look into made-up alarms in containers are in `cowork-incidents-stories.e2e.ts`.
 *
 * - The form: from nothing to an agent, a message to try the channel, changed, turned off, removed. What is wrong stands under its field.
 * - An incident with its report, time line, messages and draft; every state; the list with its search. The card on the alarm in Specs and on the page Automations.
 * - A Viewer changes nothing, another organisation finds nothing. Two people at once, an answer that is lost, a sign-in that ends, the service away.
 * - The switch: off, and turned off while the page is open. 1,000 incidents, the keyboard alone, axe in both themes, 390 and 360 px.
 */
import type { Page } from '@playwright/test'
import { INCIDENT_STATES } from '@nexgile/platform-client'
import { setFlag } from './support/admin.ts'
import { expectNoSeriousViolations } from './support/axe.ts'
import { expect, signedInRequestContext, signInAs, test, type TestOrg } from './support/fixtures.ts'
import { agentOf, alarmInSpecs, belongsTo, incidentWorld, madeUpIncidents, reportOf, setIncidents, type IncidentWorld, type MadeUpIncident } from './support/incidents.ts'
import { STAGING_DIR } from './support/people.ts'
import { budgetCounts } from './support/perf.ts'
import { platformClient } from './support/platform.ts'
import { en } from './support/session-checks.ts'
import { expectNoSidewaysScroll } from './studio/support/studio.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await setFlag('cloud.bitbucket', '--allow-org', org.slug)
  await setIncidents(page.request, org, true)
  await page.setViewportSize({ width: 1440, height: 900 })
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await signInAs(page, org.owner.email, '/unsubscribe')
  await setIncidents(page.request, org, false)
  await setFlag('cloud.bitbucket', '--remove-allow-org', org.slug)
})

/** The webhook of a channel of the made-up Slack. */
const HOOK = `https://hooks.slack.com/services/T0MADEUPTM/B0MADEUPBOT/${['general', 'made', 'up'].join('-')}`
const words = (key: string, values?: Record<string, string | number>) => en(`web.incidents.${key}`, values)
const pathOf = (org: TestOrg, rest = '') => `/o/${org.slug}/agents/incidents${rest}`
const field = (page: Page, name: string) => page.locator(`[data-field="${name}"]`)
const save = (page: Page) => page.locator('[data-save-agent]')
const row = (page: Page, title: string) => page.locator('[data-incident]').filter({ hasText: title })
const rows = (page: Page) => page.locator('[data-incident]')
async function open(page: Page, org: TestOrg, rest = ''): Promise<void> {
  await page.goto(pathOf(org, rest))
  await expect(page.locator('[data-incidents-page]')).toBeVisible()
}
async function inBothThemes(page: Page, name?: string): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
    if (name) await shot(page, `${name}-${colorScheme}`)
  }
}
/** For the closing comment and the guide: `SHOTS=<folder>`. */
async function shot(page: Page, name: string): Promise<void> {
  const folder = process.env.SHOTS
  if (folder) await page.screenshot({ path: `${folder}/incidents-${name}.png`, fullPage: true })
}
const MESSAGE = 'Checkout answers 500 since 3:02. Most likely #209, live since 2:58.'
const reported = (world: IncidentWorld, over: Partial<MadeUpIncident> = {}): MadeUpIncident => ({
  title: 'Checkout answers 500 since 3:02', times: 38, report: reportOf(world),
  events: [{ kind: 'alarm', at: 3, data: { text: 'error rate over 5 %', source: 'Grafana', n: 38 } }, { kind: 'begun', at: 4 }, { kind: 'report', at: 7 }],
  messages: [{ kind: 'report', at: 7, text: MESSAGE, links: [{ label: 'Report', url: `${process.env.NEXGILE_E2E_BASE_URL ?? 'http://localhost:5180'}/x` }] }], ...over,
})

test('from nothing to an agent that is set up, tried, changed, turned off and removed', async ({ page, org }) => {
  const world = await incidentWorld(page.request, org, ['shop', 'payment-service'])
  await page.goto(`/o/${org.slug}/agents`)
  await page.locator('[data-open-incidents]').click()
  await expect(page.locator('[data-incidents-empty]')).toBeVisible()
  await expect(page).toHaveTitle(new RegExp(`^${words('title')}`))
  await inBothThemes(page, 'nothing-yet')

  await page.locator('[data-set-up-incidents]').click()
  await expect(page.locator('[data-agent-form="new"]')).toBeVisible()
  // the one Specs project that hears alarms is chosen, and of two repositories a person chooses
  await save(page).click()
  await expect(page.locator('[data-pick-many="repositories"]')).toContainText(words('form.wrong.repositories'))
  await expect(page.locator('[data-pick-many="repositories"] input').first()).toBeFocused()
  await inBothThemes(page, 'form')
  await page.locator('[data-pick-many="repositories"]').getByText(world.repositories[0]!.fullName).click()
  await expect(field(page, 'workspace')).toHaveValue(world.workspace.id)
  await field(page, 'name').fill('Night watch <b>ü 🚨')
  await page.locator('[data-words="severities"] [data-word="critical"]').click()
  await page.locator('[data-words="services"] input').fill('checkout')
  await page.locator('[data-words="services"] input').press('Enter')
  await field(page, 'commands').fill('kubectl logs; rm -rf /')
  await page.locator('[data-choice="tell:webhook"]').click()
  await save(page).click()
  await expect(page.getByText(words('form.wrong.commands'))).toBeVisible()
  await expect(page.getByText(words('form.wrong.address'))).toBeVisible()
  await field(page, 'commands').fill('kubectl logs\nkubectl get')
  await field(page, 'address').fill(HOOK)
  await save(page).click()

  const card = page.locator('[data-incident-agent]')
  await expect(card).toHaveCount(1)
  await expect(page.locator('[data-page-said]')).toHaveText(words('form.added', { name: 'Night watch <b>ü 🚨' }))
  await expect(card).toContainText('Night watch <b>ü 🚨')
  await expect(card.locator('[data-set-up="alarms"]')).toContainText('critical')
  await expect(card.locator('[data-set-up="tells"]')).toContainText('hooks.slack.com')
  await expect(card).not.toContainText('MADEUP')
  await expect(page.locator('[data-incidents-none]')).toHaveText(words('noneYet'))
  await inBothThemes(page, 'set-up')
  await card.locator('[data-test-message]').click()
  await expect(card.locator('[data-test-said]')).toHaveText(words('setUp.testSent'))

  await card.locator('[data-change-agent]').click()
  await expect(page.locator('[data-agent-form="change"]')).toBeVisible()
  await expect(field(page, 'address')).toHaveValue('')
  await expect(field(page, 'commands')).toHaveValue('kubectl logs\nkubectl get')
  // more than the organisation allows for one thread: the form says what counts
  const budget = page.getByLabel(words('form.budget'))
  await expect(page.getByText(words('form.budgetHint'))).toBeVisible()
  await budget.fill('80')
  await expect(page.getByText(words('form.budgetLess', { amount: '$50.00' }))).toBeVisible()
  await field(page, 'per-day').fill('5')
  await save(page).click()
  await expect(page.locator('[data-page-said]')).toHaveText(words('form.saved', { name: 'Night watch <b>ü 🚨' }))
  const [agent] = (await platformClient(page.request).call('incidents.agents.list', { params: { orgId: org.id } })).items
  expect(agent).toMatchObject({ perDay: 5, budgetUsd: 80, tell: 'webhook', tells: 'hooks.slack.com', services: ['checkout'], readCommands: ['kubectl logs', 'kubectl get'] })
  await card.locator('[data-turn-agent]').click()
  await expect(card.locator('[data-agent-on="false"]')).toBeVisible()

  await page.goto(`/o/${org.slug}/settings/automations`)
  await expect(page.locator('[data-incident-agents="1"]')).toHaveText(en('specs.automations.org.alerts.agents_one', { count: 1, n: 1, on: 0 }))
  await inBothThemes(page, 'automations')
  await page.locator('[data-look-into-alerts="open"]').click()
  await card.locator('[data-change-agent]').click()
  await page.locator('[data-remove-agent]').click()
  await page.getByRole('dialog').getByRole('button', { name: words('form.remove') }).click()
  await expect(page.locator('[data-incidents-empty]')).toBeVisible()
})

test('an incident: the report, the time line, what the team was told, the draft, and the alarm in Specs', async ({ page, org }) => {
  const world = await incidentWorld(page.request, org)
  const itemId = await alarmInSpecs(page.request, world, '38 answers with 500 in 5 minutes', 38)
  const { id: agentId } = await agentOf(page.request, world, { severities: ['critical'], mayRepair: true })
  const pullRequest = `https://bitbucket.org/${world.repositories[0]!.fullName}/pull-requests/217`
  const [id] = await madeUpIncidents(world, agentId, [reported(world, { repair: { state: 'ready', number: 217, url: pullRequest } })])
  await belongsTo(world, id!, itemId)
  await open(page, org)
  await expect(row(page, 'Checkout answers 500')).toContainText('Most likely: #209 opens a connection for each request')
  await row(page, 'Checkout answers 500').getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`${id}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Checkout answers 500 since 3:02')
  await expect(page.locator('[data-alarm-count]')).toHaveText('38 alarms, one thread')
  await expect(page.locator('[data-cause]')).toHaveCount(2)
  await expect(page.locator('[data-do-now]')).toContainText('#217')
  await expect(page.locator('[data-time]')).toHaveCount(5)
  await expect(page.locator('[data-message-kind="report"]')).toContainText(MESSAGE)
  await expect(page.locator('[data-incident-agent]')).toBeVisible()
  await inBothThemes(page, 'report')

  await page.locator('[data-make-draft]').press('Enter')
  const draft = page.locator('[data-draft-text]')
  await expect(draft).toHaveValue(/#209/)
  // the button is gone, and whoever works with the keyboard is at what it made
  await expect(page.getByRole('heading', { name: words('draft.title') })).toBeFocused()
  await draft.fill(`${await draft.inputValue()}\nWe raised the limit at 3:20.`)
  // what is typed is there after a reload too
  await page.reload()
  await expect(draft).toHaveValue(/We raised the limit at 3:20\.$/)
  await page.locator('[data-save-draft]').press('Enter')
  await expect(page.locator('[data-draft-said]')).toHaveText(words('draft.saved'))
  // the same form goes on: a new one would take the focus away while "Saved" is read out
  await expect(page.locator('[data-save-draft]')).toBeFocused()
  await expect(draft).toHaveValue(/We raised the limit at 3:20\.$/)
  await inBothThemes(page)
  expect((await platformClient(page.request).call('incidents.get', { params: { orgId: org.id, incidentId: id! } })).draft).toMatchObject({ version: 2, by: { userId: org.owner.userId } })
  // once more in the same form, and nothing is left over as unsent after a reload
  await draft.fill('All is well since 3:25.')
  await page.locator('[data-save-draft]').press('Enter')
  await expect(page.locator('[data-draft="3"] [data-draft-said]')).toHaveText(words('draft.saved'))
  await page.reload()
  await expect(draft).toHaveValue('All is well since 3:25.')
  await expect(page.locator('[data-save-draft]')).toBeDisabled()

  // the alarm in Specs says what was found out, and leads back
  await page.goto(`/o/${org.slug}/specs/${world.project.key}/feedback/FB-1`)
  const card = page.locator('[data-feedback-section="incidents"]')
  await expect(card.locator('[data-alarm-incident="1"]')).toContainText('#209 opens a connection for each request')
  await inBothThemes(page, 'alarm-in-specs')
  await card.locator('[data-open-incident]').click()
  await expect(page).toHaveURL(new RegExp(`${id}$`))

  for (const width of [390, 360]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `an incident at ${width} px`)
    await expect(page.locator('[data-cause="2"]')).toContainText(words('report.speaksAgainst'))
  }
  await inBothThemes(page, 'phone')
  await open(page, org)
  await expectNoSidewaysScroll(page, 'the list on a phone')
  await open(page, org, `/set-up/${agentId}`)
  await expect(page.locator('[data-agent-form="change"]')).toBeVisible()
  await expectNoSidewaysScroll(page, 'the form on a phone')
  await inBothThemes(page, 'phone-form')
})

test('every state has its words, and the list is searched', async ({ page, org }) => {
  const world = await incidentWorld(page.request, org)
  const { id: agentId } = await agentOf(page.request, world)
  const strange = `${'ä'.repeat(60)} <b>bold</b> 🚨 שלום ${'x'.repeat(90)}`
  const unknown = reportOf(world, { found: false, title: 'The search is slow at times', causes: [], summary: 'Nothing in the logs or numbers explains it.', repair: undefined, notLooked: [{ what: 'The log of the search', why: 'Its source gave no answer.' }] })
  const ids = await madeUpIncidents(world, agentId, [
    ...INCIDENT_STATES.map((state): MadeUpIncident => ({ title: `One that is ${state}`, state, ...(state === 'not_looked' && { why: 'budget' }), ...(state === 'failed' && { why: 'no_report' }), ...(state === 'reported' && { report: reportOf(world) }), ago: 100 })),
    { title: 'The search is slow at times', service: 'search', report: unknown, ago: 50, isOver: true },
    { title: strange, ago: 10, isStorm: true, times: 1_200 },
  ])
  await open(page, org)
  await expect(rows(page)).toHaveCount(8)
  await expect(rows(page).first()).toContainText(strange)
  await expect(row(page, 'not_looked')).toContainText(words('why.budget'))
  await expect(row(page, 'slow at times')).toContainText(words('notKnown'))
  await inBothThemes(page, 'list')
  await page.locator('[data-filter="over"]').click()
  await expect(rows(page)).toHaveCount(1)
  await expect(page).toHaveURL(/state=over/)
  await page.locator('[data-filter="all"]').click()
  await page.locator('[data-find]').fill('slow at')
  await expect(rows(page)).toHaveCount(1)
  await page.locator('[data-find]').fill('nothing like this')
  await expect(page.locator('[data-incidents-none]')).toHaveText(words('noneFound'))
  for (const [n, state] of INCIDENT_STATES.entries()) {
    await open(page, org, `/${ids[n]}`)
    await expect(page.locator(`[data-incident-page="${state}"]`)).toBeVisible()
    if (state !== 'reported') await expect(page.locator(`[data-no-report="${state}"]`)).toBeVisible()
    await expectNoSeriousViolations(page)
  }
  await open(page, org, `/${ids[6]}`)
  await expect(page.locator('[data-report="not-found"]')).toContainText(words('report.notKnown'))
  await expect(page.locator('[data-not-looked]')).toContainText('Its source gave no answer.')
  await inBothThemes(page, 'not-known')
  await open(page, org, `/${ids[7]}`)
  await page.setViewportSize({ width: 390, height: 844 })
  await expectNoSidewaysScroll(page, 'the longest words on a phone')
})

test('a Viewer reads and changes nothing, and another organisation finds nothing', async ({ page, org, addMember, signInAs, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  const world = await incidentWorld(page.request, org)
  const { id: agentId } = await agentOf(page.request, world, { note: 'Only for those who set it up.', readCommands: ['kubectl logs'] })
  const [id, waits] = await madeUpIncidents(world, agentId, [reported(world), { title: 'Nobody looked', state: 'not_looked', why: 'day_full' }])
  await addMember(org, 'viewer@acme.test', 'viewer')
  await signInAs(page, 'viewer@acme.test', '/unsubscribe')
  await open(page, org)
  await expect(rows(page)).toHaveCount(2)
  for (const name of ['[data-add-agent]', '[data-change-agent]', '[data-turn-agent]', '[data-test-message]']) await expect(page.locator(name)).toHaveCount(0)
  await expect(page.locator('[data-incident-agent]')).not.toContainText('kubectl')
  await open(page, org, `/${id}`)
  await expect(page.locator('[data-report]')).toBeVisible()
  for (const name of ['[data-make-draft]', '[data-look-again]', '[data-prepare-repair]', '[data-write-to-thread]']) await expect(page.locator(name)).toHaveCount(0)
  await open(page, org, `/${waits}`)
  await expect(page.locator('[data-look-now]')).toHaveCount(0)
  await inBothThemes(page)
  await open(page, org, '/set-up')
  await expect(page.locator('[data-only-admins]')).toBeVisible()
  await expect(page.locator('[data-agent-form]')).toHaveCount(0)
  await open(page, org, '/01890000-0000-7000-8000-000000000000')
  await expect(page.locator('[data-not-read]')).toContainText(words('problem.gone'))

  const stranger = await signedInRequestContext('owner@globex.test')
  for (const path of ['incidents', `incidents/${id}`, 'incident-agents']) expect((await stranger.request.get(`/api/v1/orgs/${org.id}/${path}`)).status()).toBe(404)
  await stranger.request.dispose()
})

test('two people at once, an answer that is lost, a sign-in that ends, and the service away', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of (?:401|409|500|503)|ERR_FAILED|Failed to load/)
  const world = await incidentWorld(page.request, org)
  const agent = await agentOf(page.request, world)
  const [id] = await madeUpIncidents(world, agent.id, [reported(world)])
  const client = platformClient(page.request)
  const params = { orgId: org.id, incidentId: id! }

  // the draft: somebody else saves first, and nothing is lost
  const { draft: made } = await client.call('incidents.draft.make', { params })
  await open(page, org, `/${id}`)
  const draft = page.locator('[data-draft-text]')
  await draft.fill('Mine.')
  await client.call('incidents.draft.save', { params, body: { text: 'Theirs.', version: made!.version } })
  await page.locator('[data-save-draft]').click()
  await expect(page.locator('[data-draft-other]')).toBeVisible()
  await expect(draft).toHaveValue('Mine.')
  await inBothThemes(page)
  await page.locator('[data-read-draft]').click()
  await expect(draft).toHaveValue('Theirs.')

  // the form: what is typed stays when the answer is lost, and pressed twice it is there once
  await open(page, org, '/set-up')
  await field(page, 'name').fill('A second one')
  await page.locator('[data-choice="tell:nobody"]').click()
  await page.route('**/incident-agents', (route) => (route.request().method() === 'POST' ? route.abort() : route.continue()))
  await save(page).click()
  await expect(page.locator('[data-sonner-toast]').filter({ hasText: en('cloud.common.offline') })).toBeVisible()
  await expect(field(page, 'name')).toHaveValue('A second one')
  await page.unroute('**/incident-agents')
  await page.reload()
  await expect(field(page, 'name')).toHaveValue('A second one')
  await save(page).dblclick()
  await expect(page.locator('[data-incident-agent]')).toHaveCount(2)

  // somebody else turned it off: the card says so, shows how it is now, and the next press works
  const other = await client.call('incidents.agents.change', { params: { orgId: org.id, agentId: agent.id }, body: { version: agent.version, isOn: false } })
  const card = page.locator(`[data-incident-agent="${agent.id}"]`)
  await card.locator('[data-turn-agent]').click()
  await expect(card.locator('[data-refused]')).toContainText(words('problem.changed'))
  await expect(card.locator('[data-agent-on="false"]')).toBeVisible()
  await card.locator('[data-turn-agent]').click()
  await expect(card.locator('[data-agent-on="true"]')).toBeVisible()
  await expect(card.locator('[data-refused]')).toHaveCount(0)

  // somebody else changed the agent while its form is open
  await open(page, org, `/set-up/${agent.id}`)
  await field(page, 'note').fill('The database takes 100 connections.')
  await client.call('incidents.agents.change', { params: { orgId: org.id, agentId: agent.id }, body: { version: other.version + 1, perDay: 7 } })
  await save(page).click()
  await expect(page.locator('[data-refused]')).toContainText(words('problem.changed'))
  await expect(field(page, 'note')).toHaveValue('The database takes 100 connections.')
  await page.locator('[data-read-again]').click()
  await expect(field(page, 'per-day')).toHaveValue('7')

  // the sign-in ends while a form is filled in
  await field(page, 'note').fill('Typed before the sign-in ended.')
  await page.context().clearCookies()
  await save(page).click()
  await expect(page).toHaveURL(/sign-in|login/)
  await signInAs(page, org.owner.email, pathOf(org, `/set-up/${agent.id}`))
  await open(page, org, `/set-up/${agent.id}`)
  await expect(field(page, 'note')).toHaveValue('Typed before the sign-in ended.')

  await page.route('**/api/v1/**/incidents**', (route) => route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: { code: 'unavailable', message: 'away', requestId: 'made-up' } }) }))
  await open(page, org)
  await expect(page.locator('[data-not-read]').first()).toBeVisible()
  await inBothThemes(page)
  await page.unroute('**/api/v1/**/incidents**')
  await page.locator('[data-not-read] [data-try-again]').first().click()
  await expect(rows(page)).toHaveCount(1)
})

test('with the keyboard alone: from the page to an agent, and an incident', async ({ page, org }) => {
  const world = await incidentWorld(page.request, org)
  await open(page, org)
  const tabTo = async (selector: string) => {
    for (let n = 0; n < 80; n++) {
      if (await page.evaluate((what) => document.activeElement?.matches(what) ?? false, selector)) return
      await page.keyboard.press('Tab')
    }
    throw new Error(`no way with the keyboard to ${selector}`)
  }
  await tabTo('[data-set-up-incidents]')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await tabTo('[data-field="name"]')
  await page.keyboard.press('ControlOrMeta+a')
  await page.keyboard.type('Night watch')
  await tabTo('[data-save-agent]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-incident-agent]')).toContainText('Night watch')
  const [agent] = (await platformClient(page.request).call('incidents.agents.list', { params: { orgId: org.id } })).items
  await madeUpIncidents(world, agent!.id, [reported(world)])
  await page.reload()
  await tabTo('[data-incident] a')
  await page.keyboard.press('Enter')
  await expect(page.getByRole('heading', { level: 1 })).toBeFocused()
  await tabTo('[data-make-draft]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-draft-text]')).toBeVisible()
  await page.goBack()
  await expect(rows(page)).toHaveCount(1)
})

test('@speed 1,000 incidents are there within a second, and are searched', async ({ page, org }) => {
  test.slow()
  const world = await incidentWorld(page.request, org)
  const { id: agentId } = await agentOf(page.request, world)
  const report = reportOf(world)
  for (let part = 0; part < 4; part++) await madeUpIncidents(world, agentId, Array.from({ length: 250 }, (_, n): MadeUpIncident => ({ title: `Trouble ${part * 250 + n}`, ago: 20_000 - part * 250 - n, report, isOver: n % 2 === 0 })), part * 250 + 1)
  await page.goto(`/o/${org.slug}/agents`)
  const times: number[] = []
  for (let n = 0; n <= 20; n++) {
    await expect(page.locator('[data-open-incidents]')).toBeVisible()
    const begun = Date.now()
    await page.locator('[data-open-incidents]').click()
    await expect(page.locator('[data-incidents-total="1000"]')).toBeVisible()
    await expect(rows(page)).toHaveCount(50)
    // the first one loads the program of the page, which the development server puts together at that moment
    if (n > 0) times.push(Date.now() - begun)
    await page.goBack()
  }
  const p95 = times.sort((a, b) => a - b)[Math.ceil(times.length * 0.95) - 1]!
  console.log(`[incidents] 1,000 incidents, from the press to the list: p50 ${times[9]} ms, p95 ${p95} ms`)
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1000)
  await open(page, org)
  await page.locator('[data-more]').click()
  await expect(rows(page)).toHaveCount(100)
  // each word counts for itself, in the name and in the number: the one that is called so, and the one with this number
  await page.locator('[data-find]').fill('Trouble 777')
  await expect(rows(page)).toHaveCount(2)
  await expect(rows(page)).toContainText(['#778', '#777'])
  await page.locator('[data-find]').fill('#778')
  await expect(rows(page)).toHaveCount(1)
})

test('with the switch off there is no page and no link, also when it is turned off while the page is open', async ({ page, org, consoleGuard }) => {
  consoleGuard.allow(/status of 403/)
  const world = await incidentWorld(page.request, org)
  const { id: agentId } = await agentOf(page.request, world)
  await madeUpIncidents(world, agentId, [reported(world)])
  await open(page, org)
  await expect(rows(page)).toHaveCount(1)
  await setFlag('cloud.incident_agent', '--remove-allow-org', org.slug)
  await expect.poll(async () => (await platformClient(page.request).call('flags.org', { params: { orgId: org.id } })).flags['cloud.incident_agent'], { timeout: 30_000 }).toBe(false)
  await page.locator('[data-find]').fill('Checkout')
  await expect(page.locator('[data-incidents-page]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/agents`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  await expect(page.locator('[data-open-incidents]')).toHaveCount(0)
  await page.goto(`/o/${org.slug}/settings/automations`)
  await expect(page.locator('[data-org-automations]')).toBeVisible()
  await expect(page.locator('[data-look-into-alerts]')).toHaveCount(0)
  await page.goto(pathOf(org))
  await expect(page.locator('[data-incidents-page]')).toHaveCount(0)
  await setIncidents(page.request, org, true)
  await open(page, org)
  await expect(rows(page)).toHaveCount(1)
})
