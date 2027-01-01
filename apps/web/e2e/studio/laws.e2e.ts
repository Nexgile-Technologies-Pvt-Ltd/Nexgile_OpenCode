/**
 * "Laws and standards" and the report for a time (GRD-1, docs/agents/rules-for-laws.md) on the local stack, with a made-up Runtime that tells how its settings
 * stand and what each day held:
 *
 * - Each standard from the switch to nothing missing: what brings the most first, a setting that somebody repairs in the Runtime and that goes from the
 *   page by itself, an answer, a number of their own, "This is not about us" with its reason, and a point that no rule meets.
 * - The report of a month: what did not hold with the day and the person, a day that nobody told, its four files, a time that cannot be, and an empty month.
 * - Who may do what, two standards that ask for different days, a server that is away or slow, a phone, the keyboard, both themes and 200 %.
 * - All sets at once: what several ask for stands there once with all their names. A request of a person from California, from the day it came to the report (GRD-2).
 * - A thousand areas.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { AREA_FACT_IDS, AREA_FACTS, type AreaFactId, askedTogether, asksPerson, dayAfter, findLawSet, isLeast, LAW_SET_IDS, type LawSetId, numberOf, POINT_LISTS, pointsOfSet, switchedOn, wantedOf, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { StudioRulesPeriod } from '@nexgile/platform-client'
import { unzipSync } from 'fflate'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { signInAgain, STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { rulesNow, rulesPath, RulesRuntime, signedRules, writeRules } from './support/content-rules.ts'
import { longAgo } from './support/days.ts'
import { serverAway, slowAnswer } from './support/lost-answers.ts'
import { ADMIN, as as withRequest, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, pressTab, setGaps, type StudioOrg } from './support/studio.ts'

const OWNER_OF_GLOBEX = 'owner@globex.test', VIEWER = 'viewer@acme.test'
const STANDARDS = ['soc2', 'iso-27001', 'pci-dss', 'ccpa', 'fedramp', 'mas', 'pdpa-sg', 'privacy-au', 'ism', 'pspf', 'irap'] as const satisfies readonly LawSetId[]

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

/** Every setting as every rule of these standards wants it. */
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

test('the standards from the switch to nothing missing: what brings the most stands first, and each thing goes when somebody has repaired it', async ({ page, org, addMember, browser }) => {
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
    await expect(adam.locator('[data-law]')).toHaveCount(LAW_SET_IDS.length)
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
  // there is no project yet whose tests could compare groups of people
  // an assessment is counted by the points of the assessor, and nobody has answered those without a rule
  const expected = (id: LawSetId) => (id === 'irap' ? pointsOfSet(findLawSet(id)).filter(({ rules }) => rules.length > 0) : findLawSet(id).rules.filter(({ held }) => held.by !== 'groups')).length
  for (const id of STANDARDS) await expect(card(page, id)).toHaveAttribute('data-kept', String(expected(id)), { timeout: 30_000 })
  await expect(page.locator('[data-laws-nothing]')).toHaveText(en('studio.contentRules.sets.laws.everyRule'))
  const left = pointsOfSet(findLawSet('iso-27001')).filter(({ list, rules }) => list === 'yours' && rules.length === 0)
  await expect(page.locator('[data-laws-left]')).toHaveAttribute('data-laws-left', String(left.length))
  await expectAccessible(page)
  await expectFits(page, 'laws')
  await page.locator('[data-laws-left-show]').press('Enter')
  await expect(page.locator('[data-rules-choice="laws-list"]')).toBeFocused()
  await expect(page.locator('[data-laws-point]')).toHaveCount(pointsOfSet(findLawSet('iso-27001')).filter(({ list }) => list === 'yours').length)
  await expect(page.locator('[data-laws-point][data-state="outside"]')).toHaveCount(left.length)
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
    return { name: saved.suggestedFilename(), bytes: await readFile(await savedAt(saved)) }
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

test('a question that several sets ask is answered once: it goes to each that says the same until now, and an answer that stands elsewhere is there to be taken', async ({ page, org, addMember, browser }) => {
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  const four = on('soc2', 'iso-27001', 'mas', 'irap')
  const asked: WrittenRules = { ...four, sets: { ...four.sets, mas: { ...four.sets!.mas!, answers: { providers: { says: 'no', words: 'Two of them have not written to us yet.' } } } } }
  await signedRules(page, org, asked)
  const question = line(page, 'providers')
  const goesToo = dialog(page).locator('[data-set-goes-too]')
  await open(page, org, '?view=sets&set=soc2')
  await expect(question).toHaveAttribute('data-state', 'needs_answer')
  await question.locator('[data-rule-step="answer"]').click()
  // what stands in MAS is in the fields, and says from where it is
  await expect(dialog(page).locator('[data-set-given="mas"]')).toContainText('This answer stands in MAS already')
  await expect(dialog(page).locator('[data-set-says="no"]')).toBeChecked()
  await expect(dialog(page).locator('textarea')).toHaveValue('Two of them have not written to us yet.')
  await expect(goesToo).toBeChecked()
  await expect(goesToo).toHaveAttribute('data-set-goes-too', '2')
  await expect(dialog(page)).toContainText('The same question stands in ISO 27001 and IRAP, papers for it. Save this answer there too.')
  await expectNoSeriousViolations(page)
  await dialog(page).locator('[data-set-says="yes"]').check()
  await dialog(page).locator('textarea').fill('The register of suppliers, page 3.')
  await saveDialog(page)
  await expect(question).toHaveCount(0)
  for (const [set, state] of [['iso-27001', 'kept'], ['irap', 'kept'], ['mas', 'not_kept']] as const) {
    await open(page, org, `?view=sets&set=${set}`)
    await tab(page, 'rules')
    await expect(question, set).toHaveAttribute('data-state', state)
    await expect(question, set).toContainText(state === 'kept' ? 'The register of suppliers, page 3.' : 'The answer is no.')
  }
  // for this set alone
  await open(page, org, '?view=sets&set=iso-27001')
  await line(page, 'incident-plan').locator('[data-rule-step="answer"]').click()
  await expect(dialog(page).locator('[data-set-given]')).toHaveCount(0)
  await expect(goesToo).toHaveAttribute('data-set-goes-too', '3')
  await goesToo.uncheck()
  await dialog(page).locator('[data-set-says="yes"]').check()
  await saveDialog(page)
  await expect(line(page, 'incident-plan')).toHaveCount(0)
  await open(page, org, '?view=sets&set=soc2')
  await expect(line(page, 'incident-plan')).toHaveAttribute('data-state', 'needs_answer')
})

test('@speed all sets at once: what several ask for stands there once with all their names, and the page is there within a second', async ({ page, org, addMember }, testInfo) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on(...LAW_SET_IDS))
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel', ['finance'])
  await kiel.takesIt()
  await tells(kiel, { finance: { idle_minutes: 45 } })
  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, org, '?view=sets&set=ccpa')
  await expect(page.locator('[data-law][data-on="true"]')).toHaveCount(LAW_SET_IDS.length)
  // each setting stands there once, and names every set that asks for it
  const same = askedTogether(on(...LAW_SET_IDS))
  expect(same.length).toBeGreaterThan(1)
  await expect(page.locator('[data-laws-same]')).toHaveCount(same.length)
  for (const { fact, asks } of same) {
    const row = page.locator(`[data-laws-same="${fact}"]`)
    await expect(row).toHaveCount(1)
    for (const { set } of asks) await expect(row).toContainText(en(`studio.contentRules.sets.of.${set}.title`))
    await expect(row.locator('strong')).toHaveCount(1)
  }
  await expect(line(page, 'told-of-ai')).toHaveAttribute('data-state', 'needs_answer')
  await expectAccessible(page)
  await shot(page, 'all-sets')
  await expectFits(page, 'all-sets')
  // Nobody may take the list for an approval of the product
  await expect(page.locator('[data-laws-note="fedramp"]')).toHaveCount(1)
  await card(page, 'fedramp').getByRole('link').click()
  await expect(page.locator('[data-laws-set="fedramp"]')).toBeVisible()
  await expect(page.locator('[data-laws-note="fedramp"]')).toContainText(en('studio.contentRules.sets.of.fedramp.note'))
  await shot(page, 'fedramp')
  await tab(page, 'points')
  await expect(page.locator('[data-laws-point]')).toHaveCount(pointsOfSet(findLawSet('fedramp')).length)
  await shot(page, 'fedramp-points')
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
  await shot(page, 'first')
  const p95 = Math.round(percentile(took, 0.95))
  console.log(`laws and standards with ${LAW_SET_IDS.length} sets: p95 ${p95} ms`)
  testInfo.annotations.push({ type: 'measured', description: `laws and standards with ${LAW_SET_IDS.length} sets p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
})

test('what people of California asked about their own data: the report has the day it came and the day it was done, and nobody by name', async ({ page, org, addMember }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, answered(on('ccpa', 'soc2'), 'ccpa', 'soc2'))
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel', ['finance'])
  await kiel.takesIt()
  await tells(kiel, { finance: {} })
  await longAgo(org, 70)
  const asked = (number: number, more: object) => ({ number, what: 'delete', laws: ['ccpa'], came: day(60), due: day(15), answered: null, answer: null, done: null, ...more })
  const told: Record<string, object[]> = {
    [day(60)]: [asked(1, {}), asked(2, { what: 'no_sale', due: day(39) })], [day(30)]: [asked(1, { answered: day(30), answer: 'done', done: day(30) })],
    // more than a page shows at once
    [day(20)]: Array.from({ length: 58 }, (_, i) => asked(i + 3, { what: 'know', came: day(20), due: day(-25) })),
  }
  await sends(kiel, '/proofs', { days: Array.from({ length: 65 }, (_, i) => day(65 - i)).map((one) => ({ ...dayOf(one, 'finance', one > day(39) ? { requests_late: 1 } : {}), ...(told[one] && { requests: { list: told[one], left: 0 } }) })) })

  await page.setViewportSize({ width: 1440, height: 900 })
  await open(page, org, `?view=report&from=${day(64)}&to=${day(1)}`)
  await expect(page.locator('[data-time-ready]')).toBeVisible()
  const requests = page.locator('[data-time-requests]')
  await expect(requests).toHaveAttribute('data-time-requests', '60')
  await expect(requests).toHaveAttribute('data-late', '1')
  // the late one stands first
  await expect(page.locator('[data-time-request]').first()).toHaveAttribute('data-time-request', '2')
  await expect(page.locator('[data-time-request="2"]')).toContainText(en('studio.contentRules.sets.period.request.late'))
  const done = page.locator('[data-time-request="1"]')
  await page.locator('[data-time-all-requests]').click()
  await expect(page.locator('[data-time-request]')).toHaveCount(60)
  for (const ago of [60, 30]) await expect(done).toContainText(new Intl.DateTimeFormat('en-US', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day(ago)}T00:00:00Z`)))
  await expect(done).toHaveAttribute('data-late', 'false')
  // the days on which one of them was late break the rule of the set
  await expect(page.locator('[data-time-set="ccpa"] [data-time-rule="requests-in-time"]')).toHaveAttribute('data-verdict', 'broken')
  await expectAccessible(page)
  await shot(page, 'requests')
  await expectFits(page, 'requests')

  for (const format of ['json', 'csv', 'zip', 'pdf']) {
    const [saved] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-time-save="${format}"]`).click()])
    await expect(page.locator(`[data-time-save="${format}"]`)).toBeEnabled()
    const bytes = await readFile(await savedAt(saved))
    if (format === 'json') expect(StudioRulesPeriod.parse(JSON.parse(bytes.toString())).requests).toMatchObject({ count: 60, late: 1, open: 59, more: 0 })
    if (format === 'zip') expect(Object.keys(unzipSync(bytes)).join(' ')).toContain('requests')
    if (format === 'pdf') await saved.saveAs(test.info().outputPath('requests.pdf'))
  }
  // A standard gives nobody such a right, so its report has no such part
  await page.getByLabel(en('studio.contentRules.sets.time.set')).selectOption('soc2')
  await page.locator('[data-time-show]').click()
  await expect(page.locator('[data-time-set="soc2"]')).toBeVisible()
  await expect(requests).toHaveCount(0)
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

/** Presses Tab until the focus is there. It has to be seen on its way: a thing without a frame would be lost for whoever has no mouse. */
async function tabTo(page: Page, wanted: string): Promise<void> {
  for (let presses = 0; presses < 250; presses++) {
    const { isThere, isSeen, name } = await page.evaluate((selector) => {
      const at = document.activeElement
      // a heading that a page puts the focus on when it opens is for a screen reader, and no Tab comes to it
      if (!(at instanceof HTMLElement) || at === document.body || at.tabIndex < 0) return { isThere: false, isSeen: true, name: 'the page' }
      const seen = [at, at.parentElement, ...at.querySelectorAll('*')].filter((one) => one !== null).some((one) => {
        const { outlineStyle, outlineWidth, boxShadow } = getComputedStyle(one)
        return (outlineStyle !== 'none' && outlineWidth !== '0px') || boxShadow !== 'none'
      })
      // the calendar in a field for a day is a part of the browser, which puts its own frame around it
      const isCalendar = at instanceof HTMLInputElement && at.type === 'date' && !at.matches(':focus-visible')
      return { isThere: at.matches(selector), isSeen: seen || isCalendar, name: at.outerHTML.slice(0, 160) }
    }, wanted)
    expect(isSeen, `the focus can be seen at ${name}`).toBe(true)
    if (isThere) return
    await pressTab(page)
  }
  throw new Error(`No Tab comes to ${wanted}`)
}

test('the whole way with the keyboard alone, the same page in two tabs, and Enter pressed again while it works', async ({ page, org, addMember, context }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel')
  await tells(kiel, { finance: { unused_keys: 2 } })
  await page.emulateMedia({ reducedMotion: 'reduce' })
  const changes: string[] = []
  page.on('request', (one) => { if (one.method() !== 'GET' && one.url().includes('/content-rules')) changes.push(`${one.method()} ${new URL(one.url()).pathname}`) })
  const other = await context.newPage()
  await open(other, org, '?view=sets&set=pci-dss')
  await open(page, org, '?view=sets')
  // on: the difference first, then Enter twice at once. It is one change
  await tabTo(page, `[role="switch"][aria-label="${en('studio.contentRules.sets.of.pci-dss.title')}"], [data-law="pci-dss"] [role="switch"]`)
  await page.keyboard.press('Space')
  await expect(dialog(page)).toBeVisible()
  await tabTo(page, '[data-rules-set-turn="on"]')
  await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Enter')])
  await expect(dialog(page)).toHaveCount(0)
  await expect(card(page, 'pci-dss')).toHaveAttribute('data-on', 'true')
  await ready(page)
  // the other tab shows the same without a reload, or after the next look at it
  await other.bringToFront()
  await expect(card(other, 'pci-dss')).toHaveAttribute('data-on', 'true', { timeout: 60_000 })
  await page.bringToFront()

  await tabTo(page, '[data-law="pci-dss"] a')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-laws-set="pci-dss"]')).toBeVisible()
  await tabTo(page, '[data-laws-rule="unused-keys"] [data-rule-step="repair"]')
  await page.keyboard.press('Enter')
  await expect(dialog(page)).toBeVisible()
  await page.keyboard.press('Escape')
  await expect(line(page, 'unused-keys').locator('[data-rule-step="repair"]')).toBeFocused()

  await tabTo(page, '[data-laws-rule="second-factor"] [data-rule-step="answer"]')
  await page.keyboard.press('Enter')
  await tabTo(page, '[data-set-says]')
  // the arrows go through the answers of one question
  for (let i = 0; i < 4 && !(await dialog(page).locator('[data-set-says="yes"]').isChecked()); i++) await page.keyboard.press(i === 0 ? 'Space' : 'ArrowDown')
  await expect(dialog(page).locator('[data-set-says="yes"]')).toBeChecked()
  await tabTo(page, 'textarea')
  await page.keyboard.type('Our sign-in service asks for it.')
  await tabTo(page, '[data-rules-save]')
  await Promise.all([page.keyboard.press('Enter'), page.keyboard.press('Enter')])
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
  await expect(line(page, 'second-factor')).toHaveCount(0)
  const { draft } = await rulesNow(page.request, org)
  expect((draft!.rules as WrittenRules).sets!['pci-dss']!.answers).toMatchObject({ 'second-factor': { says: 'yes', words: 'Our sign-in service asks for it.' } })
  // one for the set and one for the answer, however often Enter was pressed
  expect(changes).toHaveLength(2)
  // the same page in the other tab, and a press there does not write over what the first one has said
  await other.bringToFront()
  await expect(line(other, 'second-factor')).toHaveCount(0, { timeout: 60_000 })
  await other.close()
})

test('the report with the keyboard alone: a time that is typed, the file, and back and forward again', async ({ page, org, browserName, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on('pci-dss'))
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel')
  await kiel.takesIt()
  await tells(kiel, { finance: { unused_keys: 2 } })
  await longAgo(org, 40)
  await sends(kiel, '/proofs', { days: [3, 2, 1].map((ago) => dayOf(day(ago), 'finance')) })
  await open(page, org, '?view=sets')
  await tabTo(page, '[data-laws-to-report]')
  await page.keyboard.press('Enter')
  const [from, to] = [page.getByLabel(en('studio.contentRules.sets.time.from')), page.getByLabel(en('studio.contentRules.sets.time.to'))]
  await expect(from).toBeVisible()
  const typed = (iso: string) => { const [year, month, date] = iso.split('-'); return `${month}${date}${year}` }
  for (const [field, value] of [[from, day(3)], [to, day(1)]] as const) {
    await tabTo(page, `#${(await field.getAttribute('id'))!.replaceAll(/[^\w-]/g, (sign) => `\\${sign}`)}`)
    // WebKit has a day that can be typed on a Mac only. On Linux, as on an iPhone, the field takes no letters: the calendar of the system sets it whole
    if (browserName === 'webkit') await field.fill(value)
    else await page.keyboard.type(typed(value))
    await expect(field).toHaveValue(value)
  }
  await tabTo(page, '[data-time-show]')
  await page.keyboard.press('Enter')
  await expect(page.locator('[data-time-ready]')).toBeVisible()
  await tabTo(page, '[data-time-save="json"]')
  const [saved] = await Promise.all([page.waitForEvent('download'), page.keyboard.press('Enter')])
  expect(StudioRulesPeriod.parse(JSON.parse((await readFile(await savedAt(saved))).toString())).sets.map(({ id }) => id)).toEqual(['pci-dss'])
  // back and forward: the same report, and nothing is asked anew of the person
  await page.goBack()
  await page.goForward()
  await expect(page.locator('[data-time-ready]')).toBeVisible()
  await expect(from).toHaveValue(day(3))
})

test('with a finger at 390 and 320 pixels: everything that can be pressed is large enough, and nothing moves for whoever wants less of it', async ({ page, org, browser, addMember }) => {
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on('pci-dss'))
  const kiel = await RulesRuntime.connect(page.request, org, 'Kiel')
  await kiel.takesIt()
  await tells(kiel, { finance: { unused_keys: 2 } })
  await longAgo(org, 40)
  await sends(kiel, '/proofs', { days: [3, 2, 1].map((ago) => dayOf(day(ago), 'finance')) })
  const phone = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, reducedMotion: 'reduce' })
  try {
    const touched = await phone.newPage()
    for (const query of ['', '?view=personal', '?view=models', '?view=sets&set=pci-dss', '?set=pci-dss', `?view=report&from=${day(3)}&to=${day(1)}`]) {
      await open(touched, org, query)
      if (query.includes('report')) await expect(touched.locator('[data-time-ready]')).toBeVisible()
      for (const width of [390, 320]) {
        await touched.setViewportSize({ width, height: 844 })
        const small = await touched.getByRole('main').locator('button, a, select, input:not([type="radio"], [type="checkbox"]), [role="switch"]').evaluateAll((all) => all.filter((el) => {
          const { width: wide, height } = el.getBoundingClientRect()
          // a link in a sentence is as high as its line (WCAG 2.2, 2.5.8), and what nobody sees is not pressed
          const isInText = el.tagName === 'A' && getComputedStyle(el).display === 'inline'
          return !isInText && height > 0 && el.checkVisibility() && (height < 24 || wide < 24)
        }).map((el) => `${Math.round(el.getBoundingClientRect().height)} ${el.outerHTML.replaceAll(/ class="[^"]*"/g, '').slice(0, 140)}`))
        expect.soft(small, `${query} at ${width} px`).toEqual([])
      }
      const moving = await touched.evaluate(() => document.getAnimations().filter((one) => one.playState === 'running' && Number(one.effect?.getComputedTiming().duration) > 1).length)
      expect(moving, query).toBe(0)
    }
    await open(touched, org, '?view=sets&set=pci-dss')
    await line(touched, 'unused-keys').locator('[data-rule-step="repair"]').tap()
    await expect(dialog(touched).locator('[data-set-area-now="finance"]')).toBeVisible()
  } finally {
    await phone.close()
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

test('an answer that somebody types: the server is away, the sign-in ends, and another person answers at the same moment', async ({ page, org, addMember, consoleGuard }) => {
  consoleGuard.allow(/status of (401|409|502)/)
  await addMember(org, ADMIN, 'admin')
  // a sign-in of its own: the one in the middle ends the one before it, and that is another test's too when it comes out of the run's cache
  await signInAs(page, org.owner.email, '/', { fresh: true })
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, on('soc2'))
  const question = line(page, 'providers')
  const words = dialog(page).locator('textarea')
  const begin = async (says: string) => {
    await open(page, org, '?view=sets&set=soc2')
    await question.locator('[data-rule-step="answer"]').click()
    await dialog(page).locator('[data-set-says="yes"]').check()
    await words.fill(says)
  }
  const save = dialog(page).locator('[data-rules-save]')
  const refused = dialog(page).getByRole('alert')
  await begin('Contract 12, signed.')
  const away = await serverAway(page, /content-rules\/draft$/)
  await save.click()
  await expect(refused).toBeVisible({ timeout: 20_000 })
  await expect(words).toHaveValue('Contract 12, signed.')
  await expectAccessible(page)
  await away.back()

  // the sign-in ends: the page of the sign-in comes, and after it the same page with the words that were typed
  await page.route(/content-rules\/draft$/, (route) => route.fulfill({
    status: 401, contentType: 'application/json', body: JSON.stringify({ error: { code: 'reauth_required', message: 'Sign in again.', requestId: 'req_e2e_laws', details: { signInUrl: '/api/v1/auth/sign-in?prompt=login&returnTo=%2F' } } }),
  }), { times: 1 })
  await save.click()
  await signInAgain(page, page.getByRole('button', { name: /owner@acme\.test/ }))
  await ready(page)
  await question.locator('[data-rule-step="answer"]').click()
  await expect(words).toHaveValue('Contract 12, signed.')

  // Adam answers the same question first: Olivia hears of it, and does not write over him
  await withRequest(ADMIN, async (adam) => {
    const rules = structuredClone(on('soc2')) as WrittenRules
    rules.sets!.soc2!.answers = { providers: { says: 'no', words: 'Nobody has a contract yet.' } } as never
    await writeRules(adam, org, rules as never)
  })
  await dialog(page).locator('[data-set-says="yes"]').check()
  await save.click()
  await expect(refused).toBeVisible({ timeout: 20_000 })
  await expect(words).toHaveValue('Contract 12, signed.')
  const { draft } = await rulesNow(page.request, org)
  expect((draft!.rules as WrittenRules).sets!.soc2!.answers).toMatchObject({ providers: { says: 'no', words: 'Nobody has a contract yet.' } })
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
