/**
 * "Laws and standards" and the report for a time (GRD-1, docs/agents/rules-for-laws.md) on the local stack, with a made-up Runtime that tells how its settings
 * stand and what each day held:
 *
 * - The three standards from the switch to nothing missing: what brings the most first, a setting that somebody repairs in the Runtime and that goes from the
 *   page by itself, an answer, a number of their own, "This is not about us" with its reason, and a point that no rule meets.
 * - The report of a month: what did not hold with the day and the person, a day that nobody told, its four files, a time that cannot be, and an empty month.
 * - Who may do what, two standards that ask for different days, a server that is away or slow, a phone, the keyboard, both themes and 200 %.
 * - A thousand areas.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { AREA_FACT_IDS, AREA_FACTS, type AreaFactId, asksPerson, dayAfter, findLawSet, isLeast, type LawSetId, numberOf, POINT_LISTS, pointsOfSet, switchedOn, wantedOf, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { StudioRulesPeriod } from '@nexgile/platform-client'
import { unzipSync } from 'fflate'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { rulesNow, rulesPath, RulesRuntime, signedRules, writeRules } from './support/content-rules.ts'
import { longAgo } from './support/days.ts'
import { serverAway, slowAnswer } from './support/lost-answers.ts'
import { ADMIN, as as withRequest, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const OWNER_OF_GLOBEX = 'owner@globex.test', VIEWER = 'viewer@acme.test'
const STANDARDS = ['soc2', 'iso-27001', 'pci-dss'] as const satisfies readonly LawSetId[]

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'saf', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'saf', false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
/** Two widths of a phone, and a window at 200 %. */
async function expectFits(page: Page, name: string): Promise<void> {
  for (const width of [320, 390, 640]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `${name}, ${width} px`)
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await expectAccessible(page)
  await shot(page, `${name}-phone`)
  await page.setViewportSize({ width: 1440, height: 900 })
}
async function as<T>(browser: Browser, email: string, path: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext({ viewport: { width: 1440, height: 900 } })
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    return await use(page)
  } finally {
    await context.close()
  }
}
const ready = (page: Page) => expect(page.locator('[data-content-rules][data-ready]:not([data-saving])')).toBeVisible()
const open = async (page: Page, org: StudioOrg, query: string) => {
  await page.goto(rulesPath(org, query))
  await ready(page)
}
const dialog = (page: Page) => page.getByRole('dialog')
const card = (page: Page, set: string) => page.locator(`[data-law="${set}"]`)
const line = (page: Page, rule: string) => page.locator(`[data-laws-rule="${rule}"]`)
const tab = async (page: Page, which: 'missing' | 'rules' | 'points') => {
  await page.locator(`[data-segments="laws-tab"] [data-segment="${which}"]`).click()
  await expect(page.locator('[data-laws-set]')).toHaveAttribute('data-tab', which)
}
const kept = async (page: Page, set: string) => Number(await card(page, set).getAttribute('data-kept'))
const saveDialog = async (page: Page) => {
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
}

// ── what a Runtime tells ─────────────────────────────────────────────────────

/** Every setting as every rule of the three standards wants it. */
const RIGHT = Object.fromEntries(AREA_FACT_IDS.map((fact) => {
  const bounds = STANDARDS.flatMap((id) => findLawSet(id).rules).flatMap((rule) => { const wanted = wantedOf(rule, undefined); return wanted?.fact === fact ? [wanted.bound] : [] })
  return [fact, bounds.length === 0 ? 0 : isLeast(bounds[0]!) ? Math.max(...bounds.map(numberOf)) : Math.min(...bounds.map(numberOf))]
})) as Record<AreaFactId, number>
type Facts = Partial<Record<AreaFactId, number | null>>
const DAY = 86_400_000
const at = (ago = 0) => new Date(Date.now() - ago * DAY).toISOString()
const day = (ago = 0) => dayAfter(at().slice(0, 10), -ago)
const DANA = { at: at(2), how: 'page', event: 812, by: 'Dana Osei' }
const proofs = (keepsDays: number | null) => ({
  at: at(), deletedRuns: 0, keepsDays, list: { number: 41, digest: 'b'.repeat(64), at: at() },
  events: [{ type: 'content.checked', count: 1_204, first: at(50), last: at() }, { type: 'approval.said', count: 12, first: at(40), last: at(1) }, { type: 'run.started', count: 88, first: at(50), last: at() }],
})
const factsOf = (wrong: Facts) => AREA_FACT_IDS.filter((fact) => fact !== 'record_days').map((fact) => ({ fact, value: wrong[fact] === undefined ? RIGHT[fact] : wrong[fact], changed: fact in wrong ? DANA : null }))
const sends = async (runtime: RulesRuntime, path: string, body: object) => {
  const { status, body: said } = await runtime.of.send('POST', path, JSON.stringify(body))
  expect([status, JSON.stringify(said).slice(0, 300)]).toEqual([200, expect.any(String)])
}
/** How each of these areas stands now. What is not named is right. It asks first: with that Studio hears which areas there are. */
const tells = async (runtime: RulesRuntime, areas: Record<string, Facts>, over: object = {}) => {
  await runtime.asks()
  await sends(runtime, '/now', { keepsBack: [], console: 'https://agents.kiel.example.com/console/', areas: Object.entries(areas).map(([id, wrong]) => ({ id, waiting: null, budget: null, proofs: proofs(wrong.record_days === undefined ? 400 : wrong.record_days), facts: factsOf(wrong) })), ...over })
}
const COUNTS = { runs: [30, null], texts: [12, 0], approvals: [3, 0], decisions: [9, null], settings: [1, 0], keys: [0, null], roles: [0, null], releases: [1, 0], lists: [24, 0], sign_ins: [5, 0], faults: [0, 0], stops: [0, null], answers: [0, null], deleted: [0, null] }
const dayOf = (one: string, area: string, wrong: Facts = {}) => ({
  day: one, area, counts: COUNTS, whole: true,
  facts: Object.fromEntries([['rules_version', [1, 1]], ...AREA_FACT_IDS.map((fact) => { const value = wrong[fact] === undefined ? (fact === 'record_days' ? 400 : RIGHT[fact]) : wrong[fact]; return [fact, [value, value]] })]),
})

const on = (...ids: LawSetId[]): WrittenRules => ids.reduce((all, id) => switchedOn(all, findLawSet(id)), {} as WrittenRules)
const answered = (rules: WrittenRules, ...ids: LawSetId[]): WrittenRules => ({
  ...rules, sets: { ...rules.sets, ...Object.fromEntries(ids.map((id) => [id, { ...rules.sets![id]!, answers: Object.fromEntries(findLawSet(id).rules.filter(asksPerson).map((rule) => [rule.id, { says: 'yes', words: 'It stands in folder 12.' }])) }])) },
})

// ── what is missing ──────────────────────────────────────────────────────────

test('the three standards from the switch to nothing missing: what brings the most stands first, and each thing goes when somebody has repaired it', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel', ['finance', 'claims'])
  await tells(kiel, { finance: { idle_minutes: null, unused_keys: 2, alerts_on: 0 }, claims: { idle_minutes: 45 } })
  await as(browser, ADMIN, rulesPath(org), async (adam) => {
    await ready(adam)
    await adam.locator('[data-rules-to-laws]').click()
    await expect(adam).toHaveURL(/[?&]view=sets$/)
    await expect(adam.getByRole('heading', { level: 1 })).toHaveText(en('studio.contentRules.sets.laws.title'))
    await expect(adam.locator('[data-law]')).toHaveCount(8)
    for (const id of STANDARDS) {
      const title = en(`studio.contentRules.sets.of.${id}.title`)
      await adam.getByRole('switch', { name: title }).click()
      await dialog(adam).locator('[data-rules-set-turn="on"]').click()
      await expect(dialog(adam)).toHaveCount(0)
      await expect(card(adam, id)).toHaveAttribute('data-on', 'true')
      await ready(adam)
    }
    // It went into a draft: nobody has approved it yet, and the page says so
    await expect(adam.locator('[data-laws-draft="1"]')).toBeVisible()

    await card(adam, 'pci-dss').getByRole('link').click()
    await expect(adam).toHaveURL(/set=pci-dss/)
    const table = adam.locator('[data-laws-set="pci-dss"]')
    await expect(table).toBeVisible()
    await expect(card(adam, 'pci-dss').getByRole('link')).toHaveAttribute('aria-current', 'true')
    await expect(adam.locator('[data-laws-as-of]')).toContainText('Dec 30, 2026')
    await expect(adam.locator('[data-laws-read]')).toContainText(en('studio.contentRules.sets.lawyer.no'))
    const brings = await adam.locator('[data-laws-rule]').evaluateAll((rows) => rows.map((row) => Number((row as HTMLElement).dataset.brings)))
    expect(brings.length).toBeGreaterThan(5)
    expect(brings).toEqual(brings.toSorted((a, b) => b - a))
    // A setting that is wrong: how it stands, where, and who changed it
    await expect(line(adam, 'idle-minutes')).toHaveAttribute('data-state', 'not_kept')
    for (const words of ['never', 'Kiel, claims and Kiel, finance', 'Dana Osei']) await expect(line(adam, 'idle-minutes').locator('[data-laws-proof]')).toContainText(words)
    await expectAccessible(adam)
    await shot(adam, 'missing')

    // 1. Repair, with the keyboard: where it is changed, and how each area stands. Escape goes back to the button
    const repair = line(adam, 'unused-keys').locator('[data-rule-step="repair"]')
    await repair.focus()
    await adam.keyboard.press('Enter')
    await expect(dialog(adam).locator('[data-set-area-now="finance"]')).toHaveAttribute('data-right', 'false')
    await expect(dialog(adam).locator('[data-set-area-now="claims"]')).toHaveAttribute('data-right', 'true')
    await expect(dialog(adam).locator('[data-set-changed-by="Dana Osei"]')).toHaveCount(1)
    await expect(dialog(adam).locator(`[data-set-area-now="finance"] [data-set-to-page="${'page' in AREA_FACTS.unused_keys ? AREA_FACTS.unused_keys.page : ''}"]`)).toHaveAttribute('href', /^https:\/\/agents\.kiel\.example\.com\/console\/.*finance/)
    await expectAccessible(adam)
    await shot(adam, 'repair')
    await adam.keyboard.press('Escape')
    await expect(dialog(adam)).toHaveCount(0)
    await expect(repair).toBeFocused()
    const before = await kept(adam, 'pci-dss')
    // Dana takes the two keys back and writes the minutes in the Console: both rows go by themselves, within a minute
    await tells(kiel, { finance: { alerts_on: 0 }, claims: {} })
    await expect(line(adam, 'unused-keys')).toHaveCount(0, { timeout: 60_000 })
    await expect(line(adam, 'idle-minutes')).toHaveCount(0)
    expect(await kept(adam, 'pci-dss')).toBe(before + 2)

    // 2. An answer: "Not about us" asks why, because an auditor does
    await line(adam, 'second-factor').locator('[data-rule-step="answer"]').click()
    await dialog(adam).locator('[data-set-says="not_ours"]').check()
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam).locator('[data-rules-problem]')).toHaveText(en('studio.contentRules.sets.holds.whyMissing'))
    await dialog(adam).locator('[data-set-says="yes"]').check()
    await dialog(adam).locator('textarea').fill('Our sign-in service asks for it.')
    await saveDialog(adam)
    await expect(line(adam, 'second-factor')).toHaveCount(0)
    expect(await kept(adam, 'pci-dss')).toBe(before + 3)

    // 3. The standard names no number: theirs is stricter, and the area breaks it
    await tab(adam, 'rules')
    await line(adam, 'secret-age').locator('[data-rule-step="holds"]').click()
    await dialog(adam).locator('[data-set-holds="own"]').check()
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam)).toContainText('Write a whole number from 1 to')
    await expectAccessible(adam)
    await dialog(adam).getByLabel(en('studio.contentRules.sets.can.secret-age.own')).fill('30')
    await shot(adam, 'own-number')
    await saveDialog(adam)
    await expect(line(adam, 'secret-age')).toHaveAttribute('data-state', 'not_kept')

    // 4. A rule that is not about them, with the reason
    await line(adam, 'virus').locator('[data-rule-step="holds"]').click()
    await dialog(adam).locator('[data-set-holds="not_ours"]').check()
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam).getByRole('alert')).toHaveText(en('studio.contentRules.sets.holds.whyMissing'))
    await dialog(adam).locator('textarea').fill('No file ever comes in.')
    await saveDialog(adam)
    await expect(line(adam, 'virus')).toHaveAttribute('data-state', 'not_ours')
    await expect(line(adam, 'virus').locator('[data-laws-proof]')).toContainText('No file ever comes in.')

    // 5. A point of the standard that no rule meets
    await tab(adam, 'points')
    const points = pointsOfSet(findLawSet('pci-dss'))
    await expect(adam.locator('[data-laws-point]')).toHaveCount(points.length)
    for (const list of POINT_LISTS) expect(await adam.locator(`[data-laws-point][data-list="${list}"]`).count(), list).toBe(points.filter((point) => point.list === list).length)
    const { id: point } = points.find(({ list, rules }) => list === 'yours' && rules.length === 0)!
    const row = adam.locator(`[data-laws-point="${point}"]`)
    await expect(row).toHaveAttribute('data-state', 'outside')
    await row.locator('[data-laws-answer]').click()
    await dialog(adam).locator('[data-set-says="yes"]').check()
    await dialog(adam).locator('textarea').fill('The data center does it. <b>Folder 9</b> 🔒 مجلد')
    await saveDialog(adam)
    await expect(row).toHaveAttribute('data-state', 'kept')
    await expect(row).toContainText('<b>Folder 9</b> 🔒 مجلد')
    await expectAccessible(adam)

    // Finding one of many, and nothing
    await adam.locator('[data-laws-search]').fill(point)
    await expect(row).toBeVisible()
    await adam.locator('[data-laws-search]').fill('zebra 12')
    await expect(adam.locator('[data-laws-nothing]')).toHaveText(en('studio.contentRules.sets.laws.foundNone'))
    await adam.locator('[data-laws-search]').fill('')
    await adam.getByLabel(en('studio.contentRules.sets.laws.list')).selectOption('not_touched')
    await expect(adam.locator('[data-laws-point]')).toHaveCount(points.filter(({ list }) => list === 'not_touched').length)
    await expectFits(adam, 'points')

    // What two standards ask for of the same setting, and which one holds
    await expect(adam.locator('[data-laws-same="idle_minutes"]')).toContainText('after 15 minutes at the latest')
    const { draft } = await rulesNow(adam.request, org)
    const { answers } = (draft!.rules as WrittenRules).sets!['pci-dss']!
    expect(answers).toMatchObject({ 'second-factor': { says: 'yes' }, 'secret-age': { says: 'yes', value: 30 }, virus: { says: 'not_ours', words: 'No file ever comes in.' } })
  })

  // Everything answered and approved, and every setting right: nothing is missing, and the page says that too
  await signedRules(page, org, answered(on(...STANDARDS), ...STANDARDS))
  await kiel.takesIt()
  await tells(kiel, { finance: {}, claims: {} })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, org, '?view=sets&set=iso-27001')
  for (const id of STANDARDS) await expect(card(page, id)).toHaveAttribute('data-kept', String(findLawSet(id).rules.length), { timeout: 30_000 })
  await expect(page.locator('[data-laws-nothing]')).toHaveText(en('studio.contentRules.sets.laws.nothing'))
  await expectAccessible(page)
  await expectFits(page, 'laws')
  // Its own page has every rule, and Back comes to the list
  await page.locator('[data-laws-whole="iso-27001"]').click()
  await expect(page.locator('[data-set-rule]')).toHaveCount(findLawSet('iso-27001').rules.length)
  await expect(page.locator('[data-set-count="kept"]')).toHaveText(String(findLawSet('iso-27001').rules.length))
  await expectAccessible(page)
  await expectFits(page, 'set')
  await page.goBack()
  await expect(page.locator('[data-laws-set="iso-27001"]')).toBeVisible()
})

test('two standards that ask for different days: both numbers stand there with their names, and the stricter holds', async ({ page, org }) => {
  const [soc2, iso] = [on('soc2').sets!.soc2!, on('iso-27001').sets!['iso-27001']!]
  await writeRules(page.request, org, { sets: { soc2: { ...soc2, answers: { 'log-stays': { says: 'yes', value: 700 } } }, 'iso-27001': { ...iso, answers: { 'log-stays': { says: 'yes', value: 500 } } } } } as WrittenRules)
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel')
  await tells(kiel, { finance: { record_days: 600 } })
  await open(page, org, '?view=sets&set=soc2')
  const same = page.locator('[data-laws-same="record_days"]')
  for (const words of ['700 days or more', 'SOC 2', '500 days or more', 'ISO 27001']) await expect(same).toContainText(words)
  await expect(same.locator('strong')).toContainText('700')
  await expect(line(page, 'log-stays')).toHaveAttribute('data-state', 'not_kept')
  await card(page, 'iso-27001').getByRole('link').click()
  await expect(page.locator('[data-laws-set="iso-27001"]')).toBeVisible()
  await expect(line(page, 'log-stays')).toHaveCount(0)
})

test('a Runtime that says nothing, one that takes no rules and one that keeps everything back: none of them counts as kept', async ({ page, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on('pci-dss'))
  // no Runtime yet: the page says what to do first
  await open(page, org, '?view=sets&set=pci-dss')
  await expect(line(page, 'idle-minutes')).toHaveAttribute('data-state', 'not_known')
  await line(page, 'idle-minutes').locator('[data-rule-step="repair"]').click()
  await expect(dialog(page).locator('[data-set-how="noArea"]')).toBeVisible()
  await expect(dialog(page).locator('[data-set-goes-to]')).toHaveAttribute('href', /studio\/runtimes/)
  await page.keyboard.press('Escape')
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel')
  kiel.takes = false
  await tells(kiel, { finance: {} })
  await open(page, org, '?view=sets&set=pci-dss')
  await expect(line(page, 'cards')).toHaveAttribute('data-state', /not_k/)
  await line(page, 'cards').locator('[data-rule-step="repair"]').click()
  await expect(dialog(page).locator('[data-set-how="notTaken"]')).toBeVisible()
  await expectAccessible(page)
  await page.keyboard.press('Escape')
  await sends(kiel, '/now', { keepsBack: ['proofs'], areas: [{ id: 'finance', waiting: null, budget: null }] })
  await open(page, org, '?view=sets&set=pci-dss')
  await line(page, 'idle-minutes').locator('[data-rule-step="repair"]').click()
  await expect(dialog(page).locator('[data-set-area-now="finance"]')).toContainText(en('studio.contentRules.sets.proofState.kept_back'))
})

// ── the report for a time ────────────────────────────────────────────────────

test('the report of a month: the day that broke a rule and who changed it, a day that nobody told, its four files, and a time that cannot be', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 404/)
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, answered(on('soc2', 'pci-dss'), 'soc2', 'pci-dss'))
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel', ['finance', 'claims'])
  await kiel.takesIt()
  await tells(kiel, { finance: {}, claims: {} })
  await longAgo(org, 40)
  // 30 days of two areas. In finance nobody had to sign in again on two of them, and of one day claims told nothing
  const days = Array.from({ length: 30 }, (_, i) => day(30 - i))
  await sends(kiel, '/proofs', { days: days.flatMap((one, i) => [dayOf(one, 'finance', i === 10 || i === 11 ? { idle_minutes: null } : {}), ...(i === 20 ? [] : [dayOf(one, 'claims')])]) })

  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, org, '?view=sets')
  await page.locator('[data-laws-to-report]').click()
  await expect(page.locator('[data-time-form]')).toBeVisible()
  await expect(page.locator('[data-time-ready]')).toHaveCount(0)
  // A time that cannot be: nothing is asked, and the sentence stands at the field
  const [from, to] = [page.getByLabel(en('studio.contentRules.sets.time.from')), page.getByLabel(en('studio.contentRules.sets.time.to'))]
  await from.fill(days.at(-1)!)
  await to.fill(days[0]!)
  await page.locator('[data-time-show]').click()
  await expect(page.locator('[data-time-form]')).toContainText(en('studio.contentRules.sets.time.wrong.before'))
  await expectAccessible(page)
  await from.fill(days[0]!)
  await to.fill(days.at(-1)!)
  await page.locator('[data-time-show]').click()
  await expect(page).toHaveURL(new RegExp(`from=${days[0]}&to=${days.at(-1)}`))
  await expect(page.locator('[data-time-ready]')).toBeVisible()

  const pci = page.locator('[data-time-set="pci-dss"]')
  const idle = pci.locator('[data-time-rule="idle-minutes"]')
  await expect(idle).toHaveAttribute('data-verdict', 'broken')
  await expect(idle.locator('[data-time-area="finance"]')).toContainText('never')
  await expect(idle.locator('[data-time-area="finance"] [data-time-evidence]')).toHaveAttribute('href', /^https:\/\/agents\.kiel\.example\.com\/console\/.*evidence/)
  await expect(page.locator('[data-time-days="claims"] [data-time-missing="1"]')).toBeVisible()
  await expect(page.locator('[data-time-days="finance"] [data-time-missing="0"]')).toBeVisible()
  await expect(page.locator('[data-time-version="1"]')).toContainText('Olivia Owner')
  await expectAccessible(page)
  await shot(page, 'report')
  await pci.locator('[data-segment="points"]').click()
  await expect(pci.locator('[data-time-point]')).toHaveCount(pointsOfSet(findLawSet('pci-dss')).length)
  await expectFits(page, 'report')

  // Its files say the same, and hold nothing of a case
  const file = async (format: string) => {
    const [saved] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-time-save="${format}"]`).click()])
    await expect(page.locator(`[data-time-save="${format}"]`)).toBeEnabled()
    return { name: saved.suggestedFilename(), bytes: await readFile(await saved.path()) }
  }
  const json = await file('json')
  const made = StudioRulesPeriod.parse(JSON.parse(json.bytes.toString()))
  expect(made.sets.map(({ id }) => id)).toEqual(['soc2', 'pci-dss'])
  expect(made.sets[1]!.rules.find(({ id }) => id === 'idle-minutes')).toMatchObject({ verdict: 'broken', areas: expect.arrayContaining([expect.objectContaining({ area: 'finance', wrong: 2, wrong_days: [days[10], days[11]] })]) })
  const pdf = await file('pdf')
  expect(pdf.bytes.subarray(0, 5).toString()).toBe('%PDF-')
  expect((await file('csv')).bytes.toString()).toContain('idle')
  const zip = await file('zip')
  expect(Object.keys(unzipSync(zip.bytes)).length).toBeGreaterThan(2)
  for (const { name } of [json, pdf, zip]) expect(name).toContain(days[0]!)

  // One set, and one Runtime
  await page.getByLabel(en('studio.contentRules.sets.time.set')).selectOption('soc2')
  await page.locator('[data-time-show]').click()
  await expect(page.locator('[data-time-set="pci-dss"]')).toHaveCount(0)
  await expect(page.locator('[data-time-set="soc2"]')).toBeVisible()
  await page.goBack()
  await expect(page.locator('[data-time-set="pci-dss"]')).toBeVisible()

  // A time that begins before anything was approved says since when, and one that was over before that has no report
  await open(page, org, `?view=report&from=${day(50)}&to=${day(1)}`)
  await expect(page.locator(`[data-time-set="pci-dss"] [data-time-first="${day(40)}"]`)).toBeVisible()
  await open(page, org, `?view=report&from=${day(80)}&to=${day(60)}`)
  await expect(page.locator('[data-time-nothing]')).toBeVisible()
  await expectAccessible(page)

  // The Admin reads it too. An editor and a viewer do not, whatever they press or call
  const query = `from=${days[0]}&to=${days.at(-1)}`
  await as(browser, ADMIN, rulesPath(org, `?view=report&${query}`), (adam) => expect(adam.locator('[data-time-ready]')).toBeVisible())
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  for (const email of [EDITOR, VIEWER]) {
    await as(browser, email, rulesPath(org, `?view=report&${query}`), async (other) => {
      await expect(other.locator('[data-time-not-yours]')).toBeVisible()
      await expect(other.locator('[data-time-form], [data-time-ready]')).toHaveCount(0)
      for (const path of [`report?${query}`, `report/file?${query}&format=json`]) expect((await other.request.get(`/api/v1/orgs/${org.id}/studio/content-rules/${path}`)).status(), `${email} ${path}`).toBe(403)
      await open(other, org, '?view=sets&set=pci-dss')
      await expect(other.locator('[data-laws-to-report]')).toHaveCount(0)
      for (const one of await other.locator('[data-law] [role="switch"]').all()) await expect(one).toBeDisabled()
      await tab(other, 'rules')
      await expect(other.locator('[data-rule-step="answer"], [data-rule-step="holds"]')).toHaveCount(0)
      await tab(other, 'points')
      await expect(other.locator('[data-laws-answer]')).toHaveCount(0)
    })
  }
  await withRequest(OWNER_OF_GLOBEX, async (grace) => {
    for (const path of [`report?${query}`, `report/file?${query}&format=pdf`, 'sets']) expect((await grace.get(`/api/v1/orgs/${org.id}/studio/content-rules/${path}`)).status(), path).toBe(404)
  })
})

test('the longest names, with letters of every kind: they stand on each page as they were typed, and nothing is cut or lies over something else', async ({ page, org, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on('pci-dss'))
  const name = 'Werk Süd <b>7</b> 🏭 مصنع '.padEnd(100, 'Überlandstraße')
  const area = 'a'.repeat(63)
  const runtime = await RulesRuntime.connect(page.request, org, name, [area])
  await runtime.takesIt()
  await tells(runtime, { [area]: { idle_minutes: null } })
  await longAgo(org, 40)
  await sends(runtime, '/proofs', { days: [3, 2, 1].map((ago) => dayOf(day(ago), area, { idle_minutes: null })) })
  for (const [view, there] of [['sets', '[data-laws]'], ['sets&set=pci-dss', '[data-law]'], [`report&from=${day(3)}&to=${day(1)}`, '[data-time-ready]']] as const) {
    await open(page, org, `?view=${view}`)
    await expect(page.locator(there).first()).toBeVisible()
    await expect(page.getByRole('main')).toContainText(view.startsWith('report') ? name : area)
    await expectFits(page, `names-${view.split('&')[0]}`)
  }
})

test('a server that is slow or away: the page waits, says one sentence, and what was asked for is still there', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of 502/)
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on('pci-dss'))
  const report = `?view=report&from=${day(20)}&to=${day()}`
  const slow = await slowAnswer(page, /content-rules\/report$/, { method: 'GET' })
  await page.goto(rulesPath(org, report))
  await slow.reached
  await expect(page.getByText(en('studio.contentRules.sets.time.reading'))).toBeVisible()
  await slow.arrive()
  await expect(page.locator('[data-time-ready]')).toBeVisible()
  await expect(page.locator('[data-time-last]')).toBeVisible()
  const away = await serverAway(page, /content-rules\/report/)
  await page.locator('[data-time-save="json"]').click()
  await expect(page.locator('[data-rules-refused]')).toBeVisible({ timeout: 20_000 })
  await page.reload()
  const again = page.locator('[data-time-report]').getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible({ timeout: 20_000 })
  await expectAccessible(page)
  await away.back()
  await again.click()
  await expect(page.locator('[data-time-ready]')).toBeVisible()
  await expect(page.getByLabel(en('studio.contentRules.sets.time.from'))).toHaveValue(day(20))
})

test('@speed a thousand areas: what is missing stands there within a second', async ({ page, org, addMember }, testInfo) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on(...STANDARDS))
  for (let n = 1; n <= 10; n++) {
    const ids = Array.from({ length: 100 }, (_, i) => `area-${i + 1}`)
    const runtime = await RulesRuntime.connect(page.request, org, `Runtime ${n}`, ids)
    await runtime.takesIt()
    await tells(runtime, Object.fromEntries(ids.map((id, i) => [id, i % 3 === 0 ? { idle_minutes: 90, unused_keys: i } : {}])))
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await open(page, org, '')
    took.push(await page.locator('[data-rules-to-laws]').evaluate((link: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelector('[data-laws][data-seen] [data-laws-rule="idle-minutes"][data-state="not_kept"]') ? done(performance.now() - start) : requestAnimationFrame(look))
      link.click()
      look()
    })))
  }
  const read: number[] = []
  for (let time = 0; time < 20; time++) {
    const start = performance.now()
    expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/content-rules/sets`)).status()).toBe(200)
    read.push(Math.round(performance.now() - start))
  }
  const p95 = percentile(took, 0.95) + percentile(read, 0.95)
  console.log(`laws and standards with 1,000 areas: p95 ${p95} ms; half of them ${percentile(read, 0.5)} ms to read and ${percentile(took, 0.5)} ms to show`)
  testInfo.annotations.push({ type: 'measured', description: `laws and standards with 1,000 areas p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await line(page, 'idle-minutes').locator('[data-rule-step="repair"]').click()
  await expect(dialog(page).locator('[data-set-area-now]')).toHaveCount(20)
  await dialog(page).locator('[data-set-all-areas]').click()
  await expect(dialog(page).locator('[data-set-area-now]')).toHaveCount(1_000)
})
