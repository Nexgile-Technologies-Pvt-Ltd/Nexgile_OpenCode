/**
 * DBR-6 (#1017) in the web app on the local stack (a fresh organisation per test): the plan of a made-up night of 60 batch
 * jobs, which stands in a scheduler and not in the code.
 *
 * - An Editor imports the plan by keyboard: a file with names only is refused with the reason, a circle is said and stops
 *   nothing, and a double click makes one plan. The jobs stand in their order, chain by chain; To look at has the circle.
 * - The export of Control-M corrects it and keeps the durations that it does not have. The map is a system design document:
 *   written once, then brought up to date by suggestions. The usual durations go to the measurements.
 * - A Viewer reads all of it and changes nothing; somebody without a role finds no page; the kill switch leaves the rows.
 * - The plan beside the code: with the project's agent asleep it says so. Its answer is stubbed here in the browser: the
 *   runner of the local stack is an older one. The platform's part runs in `config-tables/__tests__/batch-jobs.integration.ts`,
 *   the search in the code in `packages/code-graph/src/__tests__/jobs.test.ts`.
 */
import type { Page } from '@playwright/test'
import { NIGHT, nightWith } from '../../../../packages/spec-model/src/__tests__/night-batch.ts'
import { planControlMXml, planCsv } from '../../../platform-api/src/specs/config-tables/__tests__/made-up-plans.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { en } from '../support/session-checks.ts'
import { connectModel } from './support/connect-model.ts'
import { addProjectMember, clientOf, createProject, expect, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'member@acme.test'
const KEY = 'SHO'

const j = (key: string, values?: Record<string, string | number>) => en(`specs.configTables.jobs.${key}`, values)
const plans = (team: SpecsTeam, id = '') => `${specsPaths.project(team.orgSlug, KEY)}/config-tables${id && `/${id}`}`
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="import-config-table"]')
const problem = (page: Page) => dialog(page).locator('[data-config-import-problem]')
const row = (page: Page, name: string) => page.locator(`[data-config-job="${name}"]`)
const list = (page: Page, total: number, view = 'all') => page.locator(`[data-config-jobs="${total}"][data-config-jobs-view="${view}"]`)
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)
const file = (content: string, name = 'night.csv', mimeType = 'text/csv') => ({ name, mimeType, buffer: Buffer.from(content) })
const choose = (page: Page, chosen: ReturnType<typeof file>) => dialog(page).locator('[data-config-file]').setInputFiles(chosen)

async function expectFits320(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** The sort and the merge wait for each other: the twenty regions between them are in the circle too. */
const CIRCLE = nightWith({ BILSRT: { waitsForJobs: ['BILEXT', 'BILMRG'] } })

test('the plan of a night: an import by keyboard with a circle in it, the jobs in their order, the map, another import, the measurements, a Viewer, nobody else, the switch off', async ({ browser, specsTeam, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (403|404|409|422)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: OUTSIDER, orgRole: 'editor' }])
  for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (403|404|409|422)/)
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  await addProjectMember(team, project.id, EDITOR, 'editor')
  await addProjectMember(team, project.id, VIEWER, 'viewer')
  const { page } = team.people[EDITOR]!
  const reader = team.people[VIEWER]!.page
  const outsider = team.people[OUTSIDER]!.page
  const client = clientOf(team)
  const params = { orgId: team.orgId, projectId: project.id }

  await test.step('a file that says nothing of its jobs is refused with the reason, before anything is stored', async () => {
    await openShown(page, team, plans(team), page.locator('[data-config-import-jobs]'))
    await expect(page.getByText(j('intro'))).toBeVisible()
    await page.locator('[data-config-import-jobs]').press('Enter')
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(j('title'))
    await expect(dialog(page).locator('[data-config-import-submit]')).toBeDisabled()
    await choose(page, file('job\nA\nB\n'))
    await expect(problem(page)).toContainText(j('refused.nothingSaid'))
    await choose(page, file('<shop><order/></shop>', 'orders.xml', 'text/xml'))
    await expect(problem(page)).toContainText(j('refused.unknownXml'))
    await choose(page, file('job,after,minutes\nA,B,5\nA,C,7\n'))
    await expect(problem(page)).toContainText(j('refused.twice', { rows: '2, 3' }))
    expect((await client.call('specs.configTables.list', { params })).items).toEqual([])
  })

  await test.step('criterion 3: a circle is said and does not stop the import; a double click makes one plan', async () => {
    await choose(page, file(planCsv(CIRCLE)))
    await expect(dialog(page).locator('[data-config-chosen]')).toHaveText(j('holds_other', { file: 'night.csv', jobs: 60 }))
    await expect(dialog(page).locator('[data-config-jobs-format]')).toContainText(j('inChains_other', { chains: 4 }))
    await expect(dialog(page).locator('[data-config-jobs-format="table"]')).toContainText(j('format.table'))
    await expect(dialog(page).locator('[data-config-jobs-notice="circles"]')).toContainText('BILSRT → BILMRG')
    await expect(dialog(page).locator('[data-config-column], [data-config-key]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('import-plan.png') })
    await expectFits320(page)
    await dialog(page).locator('[data-config-name]').fill(' ')
    await dialog(page).locator('[data-config-import-submit]').press('Enter')
    await expect(dialog(page).locator('[data-config-name]')).toBeFocused()
    await expect(dialog(page)).toContainText(j('nameMissing'))
    await dialog(page).locator('[data-config-name]').fill('Night <b>batch</b> 🌙')
    await dialog(page).locator('[data-config-day]').fill(day(20))
    await dialog(page).locator('[data-config-import-submit]').dblclick()
    await expect(page.locator('[data-config-about="1"]')).toBeVisible()
    const { items } = await client.call('specs.configTables.list', { params })
    expect(items).toHaveLength(1)
    expect(items[0]).toMatchObject({ kind: 'jobs', name: 'Night <b>batch</b> 🌙', rows: 60, takenOn: day(20) })
  })
  const { items: [plan] } = await client.call('specs.configTables.list', { params })

  await test.step('the jobs in a circle are to look at', async () => {
    await expect(list(page, 60)).toBeVisible()
    await expect(page.locator('[data-config-jobs-circles]')).toContainText('BILSRT → BILMRG')
    await expect(row(page, 'BILSRT').locator('[data-config-in-circle]')).toHaveText(j('inCircle'))
    await page.locator('[data-config-view="look"]').press('Enter')
    await expect(list(page, 22, 'look')).toBeVisible()
    await expect(page.locator('[data-config-job]')).toHaveCount(22)
    await expect(row(page, 'BILEXT')).toHaveCount(0)
    await expectNoSeriousViolations(page)
  })

  await test.step('another import from Control-M: the circle is gone, and the durations that it does not have stay', async () => {
    await page.locator('[data-config-again]').click()
    await choose(page, file(planControlMXml(nightWith({ PAYEND: null, STATS: { waitsForJobs: ['BKPDB', 'NOSUCH'] } })), 'night.xml', 'text/xml'))
    await expect(dialog(page).locator('[data-config-jobs-format="control_m_xml"]')).toBeVisible()
    await expect(dialog(page).locator('[data-config-jobs-notice="kept"]')).toBeVisible()
    await expect(dialog(page).locator('[data-config-jobs-notice="unknownWaits"]')).toHaveText(j('unknownWaits_other', { names: 2 }))
    await expect(dialog(page).locator('[data-config-jobs-notice="circles"], [data-config-name]')).toHaveCount(0)
    await dialog(page).locator('[data-config-day]').fill(day(10))
    await dialog(page).locator('[data-config-import-submit]').click()
    await expect(page.locator('[data-config-said="2"]')).toBeVisible()
    await expect(list(page, 59)).toBeVisible()
    await expect(page.locator('[data-config-jobs-circles]')).toHaveCount(0)
    await expect(row(page, 'PAYCALC')).toContainText(j('hours', { hours: 1, minutes: 30 }))
    await page.locator('[data-config-view="look"]').click()
    await expect(row(page, 'STATS').locator('[data-config-unknown-job="NOSUCH-ENDED-OK"]')).toBeVisible()
    // a condition that no job of the export sets: something outside of it, such as a file
    await expect(row(page, 'BILPRT').locator('[data-config-unknown-job="FILE-PROD.BIL.INVOICES"]')).toBeVisible()
    await page.locator('[data-config-view="all"]').click()
  })

  await test.step('criterion 1: each job stands after those that it waits for, with its waits as the plan has them', async () => {
    await page.locator('[data-config-again]').click()
    await choose(page, file(planCsv()))
    await dialog(page).locator('[data-config-day]').fill(day(5))
    await dialog(page).locator('[data-config-import-submit]').click()
    await expect(page.locator('[data-config-said="3"]')).toBeVisible()
    await expect(list(page, 60)).toBeVisible()
    const shown = await page.locator('[data-config-job]').evaluateAll((rows) => rows.map((one) => ({ name: one.getAttribute('data-config-job')!, place: Number(one.getAttribute('data-config-job-place')) })))
    expect(shown.map((job) => job.place)).toEqual(NIGHT.map((_, i) => i + 1))
    const place = new Map(shown.map((job) => [job.name, job.place]))
    for (const job of NIGHT) for (const wait of job.waitsForJobs) expect([job.name, wait, place.get(wait)! < place.get(job.name)!]).toEqual([job.name, wait, true])
    // a job that waits for twenty others names the first of them, then all
    await expect(row(page, 'BILMRG')).toContainText('BILR12')
    await expect(row(page, 'BILMRG')).not.toContainText('BILR13')
    await row(page, 'BILMRG').locator('[data-config-names-more]').press('Enter')
    await expect(row(page, 'BILMRG')).toContainText('BILR20')
    await expect(page.locator('[data-config-chain-jobs="1"]')).toContainText(j('chain_other', { number: 1, jobs: 23, first: 'BILEXT', last: 'BILMRG' }))
    await expect(page.locator('[data-config-chain-jobs="alone"]')).toContainText(j('alone'))
    await expect(row(page, 'PAYCALC')).toContainText('01:00')
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('jobs.png'), fullPage: true })
    await expectFits320(page)
  })

  await test.step('one chain, words that are searched, and words that nothing has', async () => {
    await page.locator('[data-config-chain]').selectOption('3')
    await expect(list(page, 12)).toBeVisible()
    await expect(row(page, 'BILEXT')).toHaveCount(0)
    await page.locator('[data-config-search]').fill('ledger 🧾')
    await page.locator('[data-config-search]').press('Enter')
    await expect(page.locator('[data-config-jobs-shown]')).toHaveText(j('none'))
    await page.locator('[data-config-search]').fill('payt')
    await page.locator('[data-config-search]').press('Enter')
    await expect(row(page, 'PAYTIM')).toBeVisible()
    await expect(row(page, 'PAYSLP')).toHaveCount(0)
    // the chain and the words are in the address
    await reloadShown(page, team, row(page, 'PAYTIM'))
    await expect(page.locator('[data-config-chain]')).toHaveValue('3')
    await expect(page.locator('[data-config-search]')).toHaveValue('payt')
    await expect(row(page, 'PAYSLP')).toHaveCount(0)
    await page.locator('[data-config-chain]').selectOption('')
    await page.locator('[data-config-search]').fill('')
    await page.locator('[data-config-search]').press('Enter')
    await expect(list(page, 60)).toBeVisible()
  })

  const map = page.locator('[data-config-job-map]')
  const written = map.locator('[data-config-map-link]')
  await test.step('the map: written once, a second time nothing is new, and it opens as a system design document', async () => {
    await expect(map.locator('[data-config-map-code], [data-config-map-link]')).toHaveCount(0)
    await map.locator('[data-config-map-write]').press('Enter')
    await expect(map.locator('[data-config-map-said]')).toContainText(j('map.written'))
    await expect(written).toHaveText('Batch jobs: Night <b>batch</b> 🌙')
    await expect(map.locator('[data-config-map-write]')).toHaveText(j('map.suggest'))
    await map.locator('[data-config-map-write]').click()
    await expect(map.locator('[data-config-map-said]')).toContainText(j('map.nothingNew'))
    await expectNoSeriousViolations(page)
    const href = await written.getAttribute('href')
    await written.click()
    await expect(page).toHaveURL(new RegExp(`${href!.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}$`))
    await expect(page.getByRole('heading', { name: /Chain 1/ }).first()).toBeVisible({ timeout: 30_000 })
    await expect(page.getByText('PAYCALC').first()).toBeVisible()
    // a chain is drawn, not shown as text
    await expect(page.locator('[data-mermaid-state="drawn"]').first()).toBeVisible({ timeout: 30_000 })
    await page.screenshot({ path: test.info().outputPath('map.png'), fullPage: true })
    await page.goBack()
    await expect(written).toBeVisible()
  })

  await test.step('the usual durations and latest ends go to the measurements once', async () => {
    const hand = map.locator('[data-config-map-measure="64"]')
    await expect(hand).toHaveText(j('measure.button_other', { times: 64 }))
    await hand.press('Enter')
    await expect(map.locator('[data-config-map-said]')).toContainText(j('measure.done_other', { names: 64 }))
    await hand.click()
    await expect(map.locator('[data-config-map-said]')).toContainText(j('measure.already'))
    await map.locator('[data-config-map-said]').getByRole('link').click()
    await expect(page.getByText('PAYCALC: usual duration').first()).toBeVisible({ timeout: 30_000 })
    await page.goBack()
    await expect(written).toBeVisible()
  })

  await test.step('somebody else imported the plan meanwhile: nothing is written of the old one', async () => {
    const other = planCsv(nightWith({ PAYCALC: { minutes: 240 } }))
    await client.call('specs.configTables.import', { params: { ...params, tableId: plan!.id }, body: { file: { name: 'night.csv', content: Buffer.from(other).toString('base64') }, takenOn: day(1), version: 3, jobs: {} } })
    await map.locator('[data-config-map-write]').click()
    await expect(page.locator('[data-config-about="4"]')).toBeVisible()
    await expect(row(page, 'PAYCALC').locator('[data-config-late]')).toBeVisible()
    await map.locator('[data-config-map-write]').click()
    await expect(map.locator('[data-config-map-said]')).toContainText(/suggestion/)
    await expect(written).toBeVisible()
  })

  await test.step('a Viewer reads all of it and changes nothing; somebody without a role finds no page', async () => {
    await openShown(reader, team, plans(team, plan!.id), row(reader, 'BILEXT'))
    await expect(reader.locator('[data-config-map-link]')).toBeVisible()
    await expect(reader.locator('[data-config-again], [data-config-remove], [data-config-map-write], [data-config-map-measure], [data-config-ask-agent]')).toHaveCount(0)
    await openShown(reader, team, plans(team), reader.locator('[data-config-kind="jobs"]'))
    await expect(reader.locator('[data-config-import-jobs]')).toHaveCount(0)
    await outsider.goto(plans(team, plan!.id))
    await expect(outsider.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  })

  await test.step('the switch off: the rows of the plan stay, and it comes back as it was', async () => {
    // the server knows it a moment later; each page is opened after that, and has the time that a slow browser needs for it
    const isOn = async () => (await clientOf(team).call('flags.org', { params: { orgId: team.orgId } })).flags['specs.job_plans']
    await setFlag('specs.job_plans', '--deny-org', team.orgSlug)
    try {
      await expect.poll(isOn, { timeout: 60_000 }).toBe(false)
      await page.goto(plans(team, plan!.id))
      await expect(page.locator('[data-config-plans-off]')).toHaveText(j('off'))
      await expect(page.locator('[data-config-row]').first()).toBeVisible()
      await expect(page.locator('[data-config-job], [data-config-job-map], [data-config-again]')).toHaveCount(0)
      await openShown(page, team, plans(team), page.locator('[data-config-import-flags]'))
      await expect(page.locator('[data-config-import-jobs]')).toHaveCount(0)
    } finally {
      await setFlag('specs.job_plans', '--remove-deny-org', team.orgSlug)
    }
    await expect.poll(isOn, { timeout: 60_000 }).toBe(true)
    await openShown(page, team, plans(team, plan!.id), row(page, 'BILEXT'))
  })
})

test('the plan beside the code: the agent asleep, then a wait that is missing, jobs that only one of the two has, and the rules of one chain asked of the agent', async ({ browser, page: owner, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(180_000)
  consoleGuard.allow(/status of 409/)
  const team = await specsTeam(browser, [])
  const { orgId } = team
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
  const project = await createProject(team, { name: 'Shop', key: KEY, visibility: 'private' })
  const params = { orgId, projectId: project.id }
  const client = clientOf(team)
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repositories[0]!.id } })
  const { table } = await client.call('specs.configTables.create', {
    params, body: { file: { name: 'night.csv', content: file(planCsv()).buffer.toString('base64') }, takenOn: day(20), name: 'Night batch', key: ['job'], jobs: {} },
  })
  const code = owner.locator('[data-config-jobs-code]')
  await openShown(owner, team, plans(team, table.id), code.locator('[data-uses-state="asleep"]'))
  await expect(code).toContainText(j('machine.asleep'))
  await expectNoSeriousViolations(owner)

  await test.step('while nobody can say which code the project has, no map is written that leaves it out', async () => {
    consoleGuard.allow(/status of 500/)
    const list = /\/repositories\?/
    await owner.route(list, (route) => route.fulfill({ status: 500, json: { error: { code: 'internal', message: 'x' } } }))
    const map = owner.locator('[data-config-job-map]')
    await reloadShown(owner, team, map)
    const unread = map.locator('[data-specs-problem="specs.project.notRead.repositories"]')
    await expect(unread).toBeVisible()
    await expect(map.locator('[data-config-map-write]')).toBeDisabled()
    await expect(map.locator('[data-config-map-code]')).toHaveCount(0)
    await owner.unroute(list)
    await unread.getByRole('button', { name: 'Retry', exact: true }).click()
    await expect(map.locator('[data-config-map-code]')).toBeVisible()
    await expect(map.locator('[data-config-map-write]')).toBeEnabled()
    await expect(unread).toHaveCount(0)
  })

  await test.step('the map with a repository that does not answer says so, and offers the plan alone', async () => {
    const map = owner.locator('[data-config-job-map]')
    await map.locator('[data-config-map-write]').click()
    await expect(map).toContainText(j('map.codeSilent'))
    await expect(map.locator('[data-config-map-link]')).toHaveCount(0)
    await map.locator('[data-config-map-code]').selectOption({ label: j('map.noCode') })
    await map.locator('[data-config-map-write]').click()
    await expect(map.locator('[data-config-map-said]')).toContainText(j('map.written'))
    await expect(map).not.toContainText(j('map.codeSilent'))
  })

  const at = (name: string) => ({ file: `jobs/${name}.jcl`, line: 1, url: `https://github.example/shop/blob/c0ffee1/jobs/${name}.jcl#L1` })
  await owner.route('**/config-tables/*/jobs/code?*', (route) =>
    route.fulfill({
      json: {
        state: 'answered', commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', found: 57, withFiles: 55,
        findings: [{ what: 'missing', job: 'PAYTAX', other: 'PAYCALC', files: ['PROD.PAY.LEDGER'], filesTotal: 1 }], findingsTotal: 1,
        notInCode: [{ job: 'HEALTH', runs: 'HEALTH' }], notInCodeTotal: 1, noProgram: [{ job: 'STK010', program: 'STK010P', ...at('STK010') }], noProgramTotal: 1,
        notInPlan: [{ job: 'ODDJOB', programs: ['ODDPGM'], ...at('ODDJOB') }], notInPlanTotal: 1, unknownFiles: [], unknownFilesTotal: 0, cut: false,
      },
    }),
  )
  await reloadShown(owner, team, code.locator('[data-config-jobs-part="findings"]'))
  await expect(code.locator('[data-config-finding="missing"]')).toHaveText(j('code.missing', { job: 'PAYTAX', other: 'PAYCALC', files: 'PROD.PAY.LEDGER' }))
  await expect(code.locator('[data-config-jobs-part="notInCode"]')).toContainText('HEALTH')
  await expect(code.locator('[data-config-jobs-part="noProgram"]')).toContainText(j('code.runs', { job: 'STK010', runs: 'STK010P' }))
  await expect(code.locator('[data-config-jobs-part="notInPlan"]').getByRole('link')).toHaveAttribute('href', /ODDJOB\.jcl#L1$/)
  await expectNoSeriousViolations(owner)
  await code.screenshot({ path: test.info().outputPath('jobs-code.png') })
  await expectFits320(owner)

  await test.step('the rules of one chain: the request and the skill stand ready, and nothing is sent', async () => {
    await connectModel(team)
    await reloadShown(owner, team, code.locator('[data-config-jobs-part="findings"]'))
    await owner.locator('[data-config-ask-agent="3"]').press('Enter')
    const drawer = owner.locator('[data-agent-drawer]')
    await expect(drawer).toBeVisible()
    await expect(drawer.locator('[data-chat-question]')).toHaveValue(j('request_other', { number: 3, plan: 'Night batch', jobs: 12, first: 'PAYTIM', last: 'PAYEND' }), { timeout: 30_000 })
    await expect(drawer.locator('[data-chat-skill="reverse-engineering"]')).toBeVisible()
  })
})
