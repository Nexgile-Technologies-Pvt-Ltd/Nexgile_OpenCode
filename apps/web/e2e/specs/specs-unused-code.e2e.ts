/**
 * DBR-8 (#1019) in the web app on the local stack (a fresh organisation per test): code that is probably never used.
 *
 * - An Editor imports what production called, by keyboard: a file that is no list is refused with the reason, 30 days show the
 *   warning before anything is stored, a double click makes one list, a coverage file is only that. With the project's agent
 *   asleep the page says so. A Viewer reads all of it and changes nothing; somebody without a role finds no page; the kill switch.
 * - A repository with 120 such pieces of code comes in pages, by view and by words. Its answer is stubbed here in the browser.
 * - The last one starts the project's agent for real (runner containers, `NEXGILE_DEV_RUNNERS=provider`,
 *   docs/cloud/local-stack.md) with the made-up old system: its unused program and routines are found, the one that a table calls
 *   by name is not claimed, a list confirms them, a long recovery run leaves the file out by name, and a person puts it back.
 *
 * What a list says of the code is tested in `apps/platform-api/src/specs/unused-code/__tests__`, the search in the code in
 * `packages/code-graph/src/__tests__/unused.test.ts`.
 */
import type { Page } from '@playwright/test'
import { UnusedCode, type UnusedCodeItem } from '@nexgile/platform-client'
import { UNUSED_SYSTEM } from '../../../../packages/code-graph/src/__tests__/unused-system.ts'
import { LCOV, PROGRAMS, ROUTINES } from '../../../platform-api/src/specs/unused-code/__tests__/made-up-lists.ts'
import { setFlag } from '../support/admin.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import type { FakeGithubHelpers } from '../support/fixtures.ts'
import { NEEDS_RUNNER_CONTAINERS, runnerContainers } from '../support/runners.ts'
import { en } from '../support/session-checks.ts'
import { shareConnection } from './support/chat-turns.ts'
import { addProjectMember, clientOf, createProject, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

const EDITOR = 'editor@acme.test'
const VIEWER = 'viewer@acme.test'
const OUTSIDER = 'member@acme.test'
const KEY = 'PAY'

const u = (key: string, values?: Record<string, string | number>) => en(`specs.unusedCode.${key}`, values)
const unused = (team: SpecsTeam, query = '') => `${specsPaths.project(team.orgSlug, KEY)}/unused-code${query}`
const dialog = (page: Page) => page.locator('dialog[data-settings-dialog="import-usage-list"]')
const problem = (page: Page) => dialog(page).locator('[data-usage-problem]')
const warning = (page: Page) => dialog(page).locator('[data-usage-warning]')
const list = (page: Page, name: string) => page.locator(`[data-usage-list="${name}"]`)
const code = (page: Page, view: string) => page.locator(`[data-unused-code="${view}"]`)
const piece = (page: Page, name: string) => page.locator(`[data-unused-piece="${name}" i]`)
const day = (back: number) => new Date(Date.now() - back * 86_400_000).toISOString().slice(0, 10)
const file = (text: string, name = 'calls.csv') => ({ name, mimeType: 'text/csv', buffer: Buffer.from(text) })
const choose = (page: Page, chosen: ReturnType<typeof file>) => dialog(page).locator('[data-usage-file]').setInputFiles(chosen)

async function expectFits320(page: Page): Promise<void> {
  await page.setViewportSize({ width: 320, height: 720 })
  await expect.poll(() => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectNoSeriousViolations(page)
  await page.setViewportSize({ width: 1280, height: 800 })
}

/** A private project with its people, connected to the account's `payroll-demo`. */
async function payroll(team: SpecsTeam, fakeGithub: FakeGithubHelpers) {
  const client = clientOf(team)
  const { repositories } = await fakeGithub.installApp(team.org, { repositories: ['payroll-demo'] })
  const repository = repositories[0]!
  const project = await createProject(team, { name: 'Payroll', key: KEY, visibility: 'private' })
  for (const [who, role] of [[EDITOR, 'editor'], [VIEWER, 'viewer']] as const) if (team.people[who]) await addProjectMember(team, project.id, who, role)
  const params = { orgId: team.orgId, projectId: project.id }
  await client.call('specs.repositories.connect', { params, body: { gitRepositoryId: repository.id } })
  return { client, params, project, repository }
}

test('DBR-8: what production called, imported by keyboard: refusals, 30 days with the warning, coverage; the agent asleep; a Viewer, nobody else, the switch off', async ({ browser, specsTeam, fakeGithub, consoleGuard }) => {
  test.setTimeout(300_000)
  consoleGuard.allow(/status of (403|404|422)/)
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }, { email: OUTSIDER, orgRole: 'editor' }])
  for (const person of Object.values(team.people)) person!.consoleGuard.allow(/status of (403|404|422)/)
  const { client, params } = await payroll(team, fakeGithub)
  const { page } = team.people[EDITOR]!
  const reader = team.people[VIEWER]!.page
  const outsider = team.people[OUTSIDER]!.page

  await test.step('from Design by keyboard; nobody looked yet, and the agent is asleep', async () => {
    await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design?view=text`, page.locator('[data-design-unused-code]'))
    await page.locator('[data-design-unused-code]').getByRole('link', { name: u('link.open') }).press('Enter')
    await expect(page.locator('[data-unused-never]')).toHaveText(u('look.none'))
    await expect(page.locator('[data-usage-none]')).toHaveText(u('lists.none'))
    await expect(page.locator('[data-unused-code]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await page.locator('[data-unused-look]').press('Enter')
    await expect(page.locator('[data-uses-state="asleep"]')).toContainText(u('machine.asleep'))
    await expect(page.locator('[data-uses-start]')).toBeVisible()
    await expectNoSeriousViolations(page)
    await expectFits320(page)
  })

  await test.step('a file that is no list is refused with the reason, before anything is stored', async () => {
    await page.locator('[data-usage-import]').press('Enter')
    await expect(dialog(page).getByRole('heading', { level: 2 })).toHaveText(u('import.title'))
    await expect(dialog(page).locator('[data-usage-submit]')).toBeDisabled()
    await choose(page, file(''))
    await expect(problem(page)).toContainText(en('specs.tableFile.empty'))
    await choose(page, file('PROGRAM;OWNER\nPAYROLL;team a\nOLDPROG;team b\n'))
    await expect(problem(page)).toContainText(u('refused.noCalls'))
    await choose(page, file('PROGRAM;RUNS\nPAYROLL;365\nOLDPROG;many\n'))
    await expect(problem(page)).toContainText(u('refused.callsUnread', { rows: '3' }))
    expect((await client.call('specs.unusedCode.get', { params, query: {} })).lists).toEqual([])
  })

  await test.step('30 days show the warning before the import, 13 months do not; a double click makes one list', async () => {
    await choose(page, file(PROGRAMS))
    await expect(dialog(page).locator('[data-usage-chosen]')).toHaveText(u('import.holds_other', { file: 'calls.csv', names: 4, called: 3 }))
    await expect(dialog(page).locator('[data-usage-sample] li').first()).toContainText('PAYROLL')
    await expect(dialog(page).locator('[data-usage-kind]')).toHaveValue('programs')
    await dialog(page).locator('[data-usage-submit]').press('Enter')
    await expect(dialog(page).locator('[data-usage-name]')).toBeFocused()
    await expect(dialog(page)).toContainText(u('import.nameMissing'))
    await page.keyboard.type('Mainframe, production')
    await dialog(page).locator('[data-usage-to]').fill(day(1))
    await dialog(page).locator('[data-usage-from]').fill(day(500))
    await expect(warning(page)).toBeEmpty()
    await dialog(page).locator('[data-usage-from]').fill(day(30))
    await expect(warning(page)).toContainText(u('import.short', { months: 13 }))
    await expectNoSeriousViolations(page)
    await page.screenshot({ path: test.info().outputPath('import-list.png') })
    await expectFits320(page)
    await dialog(page).locator('[data-usage-submit]').dblclick()
    await expect(list(page, 'Mainframe, production')).toBeVisible()
    await expect(page.locator('[data-usage-imported]')).toHaveText(u('lists.imported', { list: 'Mainframe, production' }))
    await expect(list(page, 'Mainframe, production')).toContainText(u('lists.short', { months: 13 }))
    const { lists } = await client.call('specs.unusedCode.get', { params, query: {} })
    expect(lists).toHaveLength(1)
    expect(lists[0]).toMatchObject({ kind: 'programs', from: day(30), to: day(1), short: true, entries: 4, seen: 3 })
  })

  await test.step('a coverage file is coverage and nothing else, and it is removed again', async () => {
    await page.locator('[data-usage-import]').click()
    await choose(page, { name: 'lcov.info', mimeType: 'text/plain', buffer: Buffer.from(LCOV) })
    await expect(dialog(page).locator('[data-usage-coverage="lcov"]')).toContainText(u('kind.coverage'))
    await expect(dialog(page).locator('[data-usage-kind]')).toHaveCount(0)
    await dialog(page).locator('[data-usage-name]').fill('Shop, production')
    await dialog(page).locator('[data-usage-from]').fill(day(500))
    await dialog(page).locator('[data-usage-to]').fill(day(1))
    await dialog(page).locator('[data-usage-to]').press('Enter')
    await expect(list(page, 'Shop, production')).toContainText(u('kind.coverage'))
    await expect(list(page, 'Shop, production')).not.toContainText(u('lists.short', { months: 13 }))
    await page.locator('[data-usage-remove="Shop, production"]').press('Enter')
    const asked = page.locator('dialog[data-settings-dialog="remove-usage-list"]')
    await expect(asked).toContainText(u('removal.title', { list: 'Shop, production' }))
    await expectNoSeriousViolations(page)
    await asked.getByRole('button', { name: u('lists.remove') }).click()
    await expect(list(page, 'Shop, production')).toHaveCount(0)
    await expect(list(page, 'Mainframe, production')).toBeVisible()
  })

  await test.step('a Viewer reads the lists and changes nothing; somebody without a role finds no page', async () => {
    await openShown(reader, team, unused(team), list(reader, 'Mainframe, production'))
    await expect(reader.locator('[data-unused-look], [data-usage-import], [data-usage-remove]')).toHaveCount(0)
    await expect(reader.locator('[data-unused-never]')).toHaveText(u('look.noneReader'))
    await expectNoSeriousViolations(reader)
    await outsider.goto(unused(team))
    await expect(outsider.getByRole('heading', { level: 1 })).toHaveText(en('web.shell.notFound.title'))
  })

  await test.step('the switch off: the page says so and Design has no link; it comes back as it was', async () => {
    await setFlag('specs.unused_code', '--deny-org', team.orgSlug)
    try {
      await expect(async () => {
        await reloadShown(page, team, page.locator('h1'))
        await expect(page.locator('[data-unused-off]')).toBeVisible({ timeout: 3_000 })
      }).toPass({ timeout: 60_000 })
      await expect(page.locator('[data-usage-lists]')).toHaveCount(0)
      await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/design?view=text`, page.locator('[data-design-uses]'))
      await expect(page.locator('[data-design-unused-code]')).toHaveCount(0)
    } finally {
      await setFlag('specs.unused_code', '--remove-deny-org', team.orgSlug)
    }
    await expect(async () => {
      await openShown(page, team, unused(team), page.locator('h1'))
      await expect(list(page, 'Mainframe, production')).toBeVisible({ timeout: 3_000 })
    }).toPass({ timeout: 60_000 })
  })
})

test('DBR-8: 120 pieces of code come in pages, by view and by words, in the address', async ({ browser, specsTeam, fakeGithub }) => {
  test.setTimeout(180_000)
  const team = await specsTeam(browser, [{ email: VIEWER, orgRole: 'viewer' }])
  const { client, params } = await payroll(team, fakeGithub)
  const { page } = team.people[VIEWER]!
  const real = await client.call('specs.unusedCode.get', { params, query: {} })
  const all = Array.from({ length: 120 }, (_, i): UnusedCodeItem => ({
    name: `OLD${String(i).padStart(3, '0')}`, what: 'program', in: null, file: `cobol/part-${Math.floor(i / 40)}/OLD${i}.cbl`, line: 2, url: null, lines: 100, why: 'nothing_uses', by: null, runs: null,
    class: 'probably_unused', seen: null, notSeen: { from: '2026-06-01', to: '2026-06-30', short: true }, leftOut: true, kept: null,
  }))
  /** While it is set, the next page is on its way. */
  let way: Promise<void> | null = null
  await page.route(/\/api\/.*\/unused-code\?/, async (route) => {
    await way
    const query = new URL(route.request().url()).searchParams
    const [view, words, offset] = [query.get('view') ?? 'probably_unused', (query.get('search') ?? '').toLowerCase(), Number(query.get('offset') ?? 0)]
    const found = view === 'probably_unused' ? all.filter((one) => `${one.name} ${one.file}`.toLowerCase().includes(words)) : []
    return route.fulfill({
      json: UnusedCode.parse({
        ...real, look: { commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', at: new Date().toISOString(), by: null, files: 900, cut: true, named: [], namedTotal: 0 }, short: true,
        counts: { probably_unused: 120, candidate: 0, not_seen: 0, used: 0, kept: 0 }, leftOut: { files: 120, lines: 12_000 }, items: found.slice(offset, offset + 50), total: found.length, allowed: [],
      }),
    })
  })
  const total = page.locator('[data-unused-total]')
  const says = (first: number, last: number, of: number) => u('code.shown_other', { first, last, total: of })
  await openShown(page, team, unused(team), code(page, 'probably_unused'))
  await expect(page.locator('[data-unused-left-out="120"]')).toHaveText(u('summary.leftOut_other', { files: 120, lines: '12,000' }))
  await expect(page.locator('[data-unused-short]')).toContainText(u('summary.short', { months: 13 }))
  await expect(total).toHaveText(says(1, 50, 120))
  await expect(page.locator('[data-unused-folder]')).toHaveCount(2)
  await expect(page.locator('[data-unused-keep]')).toHaveCount(0)
  await expectNoSeriousViolations(page)
  await expectFits320(page)
  let arrives = () => {}
  way = new Promise((done) => { arrives = done })
  await page.locator('[data-unused-next]').press('Enter')
  // the first page stands there until the second one comes, and says so
  await expect(page.locator('[data-unused-code]')).toHaveAttribute('aria-busy', 'true')
  await expect(page.locator('[data-unused-next]')).toBeDisabled()
  await expect(total).toHaveText(says(1, 50, 120))
  await expect(piece(page, 'OLD049')).toBeVisible()
  arrives()
  await expect(total).toHaveText(says(51, 100, 120))
  await expect(total).toBeFocused()
  await page.locator('[data-unused-next]').press('Enter')
  await expect(total).toHaveText(says(101, 120, 120))
  await expect(page.locator('[data-unused-next]')).toBeDisabled()
  await expect(piece(page, 'OLD119')).toBeVisible()
  // other words begin at the first page
  await page.locator('[data-unused-search]').fill('part-1/')
  await page.locator('[data-unused-search]').press('Enter')
  await expect(total).toHaveText(says(1, 40, 40))
  await page.locator('[data-unused-search]').fill('no such 程序')
  await page.locator('[data-unused-search]').press('Enter')
  await expect(total).toHaveText(u('none.found', { words: 'no such 程序' }))
  // what is looked for is in the address too
  await reloadShown(page, team, total)
  await expect(page.locator('[data-unused-search]')).toHaveValue('no such 程序')
  await expect(total).toHaveText(u('none.found', { words: 'no such 程序' }))
  // the view is in the address, so Back goes to the one before; the words stay, and with none the address says nothing about them
  await page.locator('[data-unused-view]').selectOption('kept')
  await expect(code(page, 'kept')).toBeVisible()
  await expect(page).toHaveURL(/unused-code\?view=kept&q=/)
  await page.locator('[data-unused-search]').fill('')
  await page.locator('[data-unused-search]').press('Enter')
  await expect(page).toHaveURL(/unused-code\?view=kept$/)
  await page.goBack()
  await expect(page.locator('[data-unused-search]')).toHaveValue('no such 程序')
  await page.goBack()
  await expect(code(page, 'probably_unused')).toBeVisible()
})

test('DBR-8: whoever types on in the search while a piece of code is put back goes on typing there when the answer comes', async ({ browser, specsTeam, fakeGithub }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const { client, params } = await payroll(team, fakeGithub)
  const { page } = team.people[EDITOR]!
  const real = await client.call('specs.unusedCode.get', { params, query: {} })
  const pieces = ['OLD1', 'OLD2'].map((name): UnusedCodeItem => ({
    name, what: 'program', in: null, file: `cobol/${name}.cbl`, line: 2, url: null, lines: 100, why: 'nothing_uses', by: null, runs: null,
    class: 'probably_unused', seen: null, notSeen: null, leftOut: true, kept: null,
  }))
  await page.route(/\/api\/.*\/unused-code(\?|$)/, (route) => route.fulfill({
    json: UnusedCode.parse({
      ...real, look: { commit: 'c0ffee1234567890c0ffee1234567890c0ffee12', at: new Date().toISOString(), by: null, files: 9, cut: false, named: [], namedTotal: 0 }, short: false,
      counts: { probably_unused: 2, candidate: 0, not_seen: 0, used: 0, kept: 0 }, leftOut: { files: 2, lines: 200 }, items: pieces, total: 2,
    }),
  }))
  let answers = () => {}
  const asked = new Promise<void>((done) => { answers = done })
  await page.route(/\/unused-code\/kept$/, async (route) => { await asked; await route.fulfill({ status: 204 }) })
  const total = page.locator('[data-unused-total]')
  const search = page.locator('[data-unused-search]')
  await openShown(page, team, unused(team), code(page, 'probably_unused'))

  // who waits there with the keyboard goes on from the line that counts them
  const first = page.waitForResponse(/\/unused-code\/kept$/)
  await piece(page, 'OLD1').locator('[data-unused-keep]').press('Enter')
  answers()
  await first
  await expect(total).toBeFocused()

  // and who types meanwhile is left where they are
  const second = new Promise<void>((done) => { answers = done })
  await page.unroute(/\/unused-code\/kept$/)
  await page.route(/\/unused-code\/kept$/, async (route) => { await second; await route.fulfill({ status: 204 }) })
  const answered = page.waitForResponse(/\/unused-code\/kept$/)
  await piece(page, 'OLD2').locator('[data-unused-keep]').click()
  await search.click()
  await page.keyboard.type('pay')
  answers()
  await answered
  await expect(piece(page, 'OLD2').locator('[data-unused-keep]')).toBeEnabled()
  await page.keyboard.type('roll')
  await expect(search).toHaveValue('payroll')
  await expect(search).toBeFocused()
})

test.describe('with the agent\'s machine', () => {
  test.skip(!runnerContainers(), NEEDS_RUNNER_CONTAINERS)

  test('DBR-8: the old system\'s unused code is found and confirmed, a recovery run leaves its files out by name, and a person puts one back', async ({ browser, specsTeam, scriptedModel, fakeGithub }) => {
    test.setTimeout(900_000)
    const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }, { email: VIEWER, orgRole: 'viewer' }])
    const { client, params, repository } = await payroll(team, fakeGithub)
    await fakeGithub.pushCommit(repository.fullName, UNUSED_SYSTEM, 'The old system')
    // without an AI connection that the agent can use, the start of a run says what is missing and has no form
    await shareConnection(team, await scriptedModel(() => ({ content: 'ok' }), { reply: 'ok' }))
    const { page } = team.people[EDITOR]!
    const reader = team.people[VIEWER]!.page
    try {
      await test.step('the look: started once, followed until it is there; nothing is confirmed yet', async () => {
        await openShown(page, team, unused(team), page.locator('[data-unused-look]'))
        await page.locator('[data-unused-look]').click()
        await page.locator('[data-uses-start]').click()
        await expect(code(page, 'candidate')).toBeVisible({ timeout: 420_000 })
        for (const name of ['OLDPROG', 'OLD_API.NEVER_CALLED', 'CLEAN_UP']) await expect(piece(page, name)).toHaveAttribute('data-unused-class', 'candidate')
        await expect(piece(page, 'CLEAN_UP')).toContainText(u('why.onlyUnused', { name: 'NEVER_CALLED' }))
        await expect(page.locator('[data-unused-left-out="0"]')).toBeVisible()
        await expect(page.locator('[data-unused-short]')).toHaveCount(0)
        // called by a name that stands in a table: not claimed, and the place is a link
        await expect(piece(page, 'OLD_API.CALLED_BY_NAME')).toHaveCount(0)
        const named = page.locator('[data-unused-named-piece="OLD_API.CALLED_BY_NAME" i]')
        await expect(named.locator('[data-uses-file="db/job_table.sql"]')).toHaveAttribute('href', new RegExp(`/${repository.fullName}/blob/[0-9a-f]{40}/db/job_table.sql#L1$`))
        await expectNoSeriousViolations(page)
        await code(page, 'candidate').screenshot({ path: test.info().outputPath('unused-candidates.png') })
      })

      await test.step('two lists of 18 months confirm the program and the routine that did not run', async () => {
        for (const [text, name] of [[PROGRAMS, 'Mainframe'], [ROUTINES, 'Database']] as const) {
          await page.locator('[data-usage-import]').click()
          await choose(page, file(text))
          await dialog(page).locator('[data-usage-name]').fill(name)
          await dialog(page).locator('[data-usage-from]').fill(day(550))
          await dialog(page).locator('[data-usage-to]').fill(day(1))
          await dialog(page).locator('[data-usage-submit]').click()
          await expect(list(page, name).locator('[data-usage-matched]')).toBeVisible()
        }
        await expect(code(page, 'probably_unused')).toBeVisible()
        await expect(piece(page, 'OLDPROG')).toHaveAttribute('data-unused-whole', '')
        await expect(piece(page, 'OLDPROG')).toContainText(u('code.leftOut'))
        // its package holds other code, so the file stays in a run
        await expect(piece(page, 'OLD_API.NEVER_CALLED')).toContainText(u('code.staysIn'))
        // nothing calls it but code that is unused itself
        await expect(piece(page, 'CLEAN_UP')).toHaveAttribute('data-unused-whole', '')
        await expect(piece(page, 'PAYROLL')).toHaveCount(0)
        await expectNoSeriousViolations(page)
        await code(page, 'probably_unused').screenshot({ path: test.info().outputPath('unused-confirmed.png') })
        await expectFits320(page)
        await page.locator('[data-unused-view]').selectOption('used')
        await expect(piece(page, 'TAXCALC')).toContainText(u('said.seen_other', { calls: 12, list: 'Mainframe' }))
      })

      await test.step('a long recovery run leaves the file out, by name, with the way to put it back', async () => {
        // with specs.full_depth the form stands on the page and starts the run at once
        const inDepth = await isInDepth(team)
        const start = page.locator(inDepth ? '[data-start-form]' : '[data-recovery-plan]')
        await openShown(page, team, `${specsPaths.project(team.orgSlug, KEY)}/recovery`, start)
        await (inDepth ? page.locator('[data-start-more] summary') : start).click()
        await expect(page.locator('[data-recovery-with-unused]')).toBeVisible()
        await expect(page.locator('[data-recovery-with-unused]')).not.toBeChecked()
        await page.locator(inDepth ? '[data-start-go]' : '[data-recovery-save]').click()
        await expect(page.locator(inDepth ? '[data-recovery-run-state]' : '[data-recovery-run-state="planned"]')).toBeVisible({ timeout: 60_000 })
        await page.locator('[data-recovery-left-out] summary').click()
        const left = page.locator('[data-recovery-left-reason="unused"]')
        await expect(left.locator('[data-recovery-left-named]')).toContainText('db/clean_up.sql')
        await expectNoSeriousViolations(page)
        await left.screenshot({ path: test.info().outputPath('unused-in-run.png') })
        await left.locator('[data-recovery-unused-link]').press('Enter')
        await expect(piece(page, 'CLEAN_UP')).toBeVisible()
      })

      await test.step('put back by keyboard: a Viewer sees by whom, without a reload, and has no button; left out again', async () => {
        await openShown(reader, team, unused(team), piece(reader, 'CLEAN_UP'))
        await expect(reader.locator('[data-unused-keep]')).toHaveCount(0)
        await page.locator('[data-unused-keep="CLEAN_UP"]').press('Enter')
        await expect(piece(page, 'CLEAN_UP')).toHaveCount(0)
        await expect(page.locator('[data-unused-total]')).toBeFocused()
        await expect(piece(reader, 'CLEAN_UP')).toHaveCount(0)
        await reader.locator('[data-unused-view]').selectOption('kept')
        await expect(piece(reader, 'CLEAN_UP').locator('[data-unused-kept]')).toBeVisible()
        await expect(reader.locator('[data-unused-keep]')).toHaveCount(0)
        const known = await client.call('specs.unusedCode.get', { params, query: { view: 'kept' } })
        expect(known.items.map((one) => [one.name, one.leftOut, one.kept?.by?.name])).toEqual([['CLEAN_UP', false, 'Eddie Editor']])
        await page.locator('[data-unused-view]').selectOption('kept')
        await page.locator('[data-unused-keep="CLEAN_UP"]').click()
        await expect(page.locator('[data-unused-total]')).toHaveText(u('none.kept'))
      })
    } finally {
      const { items } = await client.call('workspaces.list', { params: { orgId: team.orgId }, query: { kind: 'specs_agent' } })
      for (const ws of items) await client.call('workspaces.delete', { params: { orgId: team.orgId, workspaceId: ws.id }, body: { confirmName: ws.name } }).catch(() => undefined)
    }
  })
})
