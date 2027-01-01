/**
 * Limits of a unit over all its Runtimes (BLD-10, docs/agents/units.md#limits-over-several-runtimes) on the local stack, with made-up Runtimes that sign
 * their requests and go by their shares as the real one does:
 *
 * - The normal way: a first limit, two Runtimes that share it, how full it is, more for once with a reason, another amount, and none any more. With axe
 *   in both themes, on a phone and at 320 px, and once more with the keyboard alone.
 * - Closed with a reason; what the service refuses because of a unit above; whoever looks after the people writes limits, a Viewer reads them.
 * - Two people at once, a lost line, slow answers, and a sign-in that ends.
 * - 200 limits of a hundred Runtimes each open quickly.
 * - Every state of a Runtime, a hundred of them, twenty limits, names of any kind, Runtimes that the person does not see.
 *
 * The sums are tested in apps/platform-api/src/studio/units/__tests__, with real Runtimes in limits-in-runtimes.integration.ts.
 */
import type { APIRequestContext, Browser, Locator, Page } from '@playwright/test'
import { studioLimitId } from '@nexgile/agent-spec/studio-link'
import { STUDIO_UNIT_LIMIT_PER, STUDIO_UNIT_LIMIT_STATES, STUDIO_UNIT_LIMIT_WHAT, type StudioUnitDetail, type StudioUnitLimit, type StudioUnitLimitNow, type StudioUnitRight, type StudioUnitRules, type StudioUnitRuleSet } from '@nexgile/platform-client'
import { Sharer } from '../../../platform-api/src/studio/units/__tests__/made-up-sharer.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { Hands } from './support/hands.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const [ADMIN, EDITOR, MIA, VIEWER] = ['admin@acme.test', 'editor@acme.test', 'member@acme.test', 'viewer@acme.test']

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'org', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'org', false)
  await leaveStudio(page, org)
})

const say = (key: Parameters<typeof en>[0], values: Record<string, string> = {}) => Object.entries(values).reduce((text, [name, value]) => text.replaceAll(`{{${name}}}`, value), en(key))
const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
/** The card alone: a page this long is not in one picture. Safari's pictures end at 32,767 pixels: of a card with more, what the window shows. */
const shotOfCard = async (page: Page, name: string) => {
  const isTooLong = ((await card(page).boundingBox())?.height ?? 0) > 30_000
  await (isTooLong ? page : card(page)).screenshot({ path: test.info().outputPath(`${name}.png`), scale: 'css' })
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
async function as<T>(browser: Browser, email: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email)
    return await use(page)
  } finally {
    await context.close()
  }
}
const open = async (page: Page, org: StudioOrg, unitId?: string) => {
  await page.goto(`/o/${org.slug}/studio/units${unitId ? `/${unitId}` : ''}`)
  await expect(page.locator(`[data-unit-pane="${unitId ?? 'company'}"][data-ready]`)).toBeVisible()
}
const card = (page: Page) => page.locator('[data-unit-limits]')
const row = (page: Page, which: string) => page.locator(`[data-limit$="${which}"]`)
const deed = (page: Page, name: 'change' | 'more' | 'away') => page.locator(`[data-limit-deed="${name}"]`)
const dialog = (page: Page, name: 'limit' | 'more' | 'no-limit') => page.locator(`dialog[data-settings-dialog="studio-unit-rule-${name}"]`)
const per = (page: Page, name: string) => page.locator(`[data-limit-per="${name}"] input`)
const save = (page: Page) => page.locator('[data-rule-save]')
const why = (of: Locator) => of.locator('[data-release-words="unit-why"]')
const refused = (page: Page, key: string) => page.locator(`[data-unit-refused="studio.unit.refused.${key}"]`)
/** An open page asks again every few seconds. */
const SOON = { timeout: 20_000 }

const NO_RULES: StudioUnitRuleSet = { models: null, connections: null, monthUsd: null, approverOfUnit: false, content: [], limits: [] }
const DAY: StudioUnitLimit = { per: 'day', what: 'tokens', amount: '1000', atEnd: 'wait', timeZone: 'Europe/Berlin' }
const makeUnit = async (request: APIRequestContext, org: StudioOrg, name: string, parentId: string | null = null): Promise<StudioUnitDetail['unit']> =>
  (await platformClient(request).call('studio.units.create', { params: { orgId: org.id }, body: { name, parentId } })).unit
const give = (request: APIRequestContext, org: StudioOrg, unitId: string, userId: string, may: StudioUnitRight) => platformClient(request).call('studio.units.addPerson', { params: { orgId: org.id, unitId }, body: { kind: 'person', id: userId, may } })
const limitsAre = (request: APIRequestContext, org: StudioOrg, place: string, limits: StudioUnitLimit[], was = 0) =>
  platformClient(request).call('studio.units.setRules', { params: { orgId: org.id, place }, body: { rules: { ...NO_RULES, limits }, was } })

const connect = async (request: APIRequestContext, org: StudioOrg, name: string, unitId: string): Promise<Sharer> => {
  const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name, unitId } })
  const program = new Sharer({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
  program.takes = ['releases', 'rules']
  expect((await program.pair(pairing.code)).status).toBe(200)
  return program
}
/** They ask until each of them goes by a share. */
const share = async (id: string, ...those: Sharer[]) => {
  await expect(async () => {
    for (const one of those) await one.asks()
    for (const one of those) expect(one.share(id) ?? 0).toBeGreaterThan(0)
  }).toPass({ timeout: 45_000 })
  // what the last one said is news for the first
  for (const one of [...those, ...those]) await one.asks()
}

for (const hasMouse of [true, false]) {
  test(`a first limit for two Runtimes, more for once, another amount, and none any more${hasMouse ? '' : ', with the keyboard alone'}`, async ({ page, org }) => {
    test.slow()
    const hands = new Hands(page, hasMouse)
    const europe = await makeUnit(page.request, org, 'Europe')
    const [kiel, lyon] = [await connect(page.request, org, 'Kiel', europe.id), await connect(page.request, org, 'Lyon', europe.id)]
    await open(page, org, europe.id)
    await expect(card(page).locator('[data-limits-none]')).toHaveText(en('studio.unit.limits.none.you'))

    // nothing goes without an amount, and the field says so
    await hands.press(page.locator('[data-limit-new]'))
    await expect(page.locator('[data-limit-amount]')).toBeFocused()
    await hands.press(save(page))
    await expect(page.locator('[data-limit-amount]')).toBeFocused()
    await expect(dialog(page, 'limit')).toContainText(en('studio.unit.limits.wrong.missing'))
    await hands.write(page.locator('[data-limit-amount]'), '500,000')
    await hands.choose(page.locator('[data-limit-what]'), en('studio.unit.limits.what.tokens'))
    await hands.mark(per(page, 'any_24_hours'))
    await expect(page.locator('[data-limit-zone]')).toHaveCount(0)
    await expect(page.locator('[data-limit-read]')).toContainText('500,000 tokens in any 24 hours')
    await hands.choose(page.locator('[data-limit-end]'), en('studio.unit.limits.end.slow'))
    await expectAccessible(page)
    if (hasMouse) await shot(page, 'new')
    await hands.press(save(page))
    await expect(page.locator('[data-limit-said="new"]')).toBeVisible()
    await expect(row(page, 'any_24_hours tokens')).toContainText(en('studio.unit.limits.at.slow'))
    // until they have heard of it, the page says who works without it
    await expect(row(page, 'any_24_hours tokens').locator('[data-limit-without="2"]')).toBeVisible()

    const id = studioLimitId(europe.id, 'given', 'any_24_hours', 'tokens')
    await share(id, kiel, lyon)
    expect((kiel.share(id) ?? 0) + (lyon.share(id) ?? 0)).toBe(500_000)
    await kiel.uses(180_000, 1, id).asks()
    await lyon.uses(230_000, 1, id).asks()
    await expect(row(page, 'any_24_hours tokens').locator('[data-limit-used]')).toHaveText('410,000', SOON)
    await expect(row(page, 'any_24_hours tokens')).toContainText('2 Runtimes share it')
    await expect(row(page, 'any_24_hours tokens').locator('[data-limit-without]')).toHaveCount(0)
    await hands.press(row(page, 'any_24_hours tokens').locator('[data-limit-open]'))
    await expect(page.locator('[data-limit-runtime]')).toHaveCount(2)
    await expect(page.locator('[data-limit-runtime]').filter({ hasText: 'Kiel' })).toContainText('180,000 tokens used of its share of')
    await expect(page.locator('[data-limit-runtime]').filter({ hasText: 'Lyon' })).toHaveAttribute('data-state', 'goes')
    await expectAccessible(page)
    if (hasMouse) {
      await shotOfCard(page, 'shares')
      for (const width of [768, 390, 320]) {
        await page.setViewportSize({ width, height: 800 })
        await expectNoSidewaysScroll(page, `the limits at ${width}`)
        await expectNoSeriousViolations(page)
        await shotOfCard(page, `shares-${width}`)
      }
      await page.setViewportSize({ width: 1440, height: 900 })
    }

    // more for once has a reason, and an end
    await hands.press(deed(page, 'more'))
    await hands.write(page.locator('[data-limit-more-amount]'), '100000')
    await hands.press(save(page))
    await expect(why(dialog(page, 'more'))).toBeFocused()
    await hands.write(why(dialog(page, 'more')), 'fair in Vienna')
    await expectAccessible(page)
    if (hasMouse) await shot(page, 'more')
    await hands.press(save(page))
    await expect(page.locator('[data-limit-said="more"]')).toBeVisible()
    await expect(row(page, 'any_24_hours tokens').locator('[data-limit-amount-of]')).toHaveText('600,000 tokens')
    await expect(page.locator('[data-limit-given]')).toContainText('100,000 tokens of it were given for once')
    await expect(page.locator('[data-unit-rules]')).toContainText(say('studio.unit.rules.why', { why: 'fair in Vienna' }))

    // another amount: what was given for once stays, and the focus comes back to the button
    await hands.press(deed(page, 'change'))
    await expect(page.locator('[data-limit-amount]')).toHaveValue('500,000')
    await expect(per(page, 'any_24_hours')).toBeChecked()
    await hands.write(page.locator('[data-limit-amount]'), '700000')
    await hands.press(save(page))
    await expect(row(page, 'any_24_hours tokens').locator('[data-limit-amount-of]')).toHaveText('800,000 tokens')
    await expect(deed(page, 'change')).toBeFocused()

    await hands.press(deed(page, 'away'))
    await expect(dialog(page, 'no-limit')).toContainText(en('studio.unit.limits.away.text'))
    await expectAccessible(page)
    await hands.press(save(page))
    await expect(card(page)).toHaveAttribute('data-unit-limits', '0')
    await expect(page.locator('[data-limit-said="away"]')).toBeVisible()
    await expect(card(page).getByRole('heading')).toBeFocused()
    await expect(async () => { await kiel.asks(); expect(kiel.limits.size).toBe(0) }).toPass(SOON)
  })
}

test('from above: a unit can be stricter, never looser; closed with a reason; who writes and who reads', async ({ page, org, addMember, browser }) => {
  test.slow()
  const [eddie, victor, mia] = [await addMember(org, EDITOR, 'editor'), await addMember(org, VIEWER, 'viewer'), await addMember(org, MIA, 'editor')]
  const europe = await makeUnit(page.request, org, 'Europe')
  await give(page.request, org, europe.id, eddie, 'people')
  await give(page.request, org, europe.id, mia, 'manage')
  await give(page.request, org, europe.id, victor, 'look')
  await limitsAre(page.request, org, 'company', [DAY])

  // Eddie looks after the people, the budget and the limits
  await as(browser, EDITOR, async (other) => {
    await open(other, org, europe.id)
    await expect(row(other, 'day tokens')).toContainText(en('studio.unit.limits.for.company'))
    await row(other, 'day tokens').locator('[data-limit-open]').click()
    await expect(other.locator('[data-limit-depth]')).toBeVisible()
    await expect(other.locator('[data-limit-deed]')).toHaveCount(0)
    await other.locator('[data-limit-new]').click()
    await other.locator('[data-limit-amount]').fill('1500')
    await other.locator('[data-limit-what]').selectOption('tokens')
    await expect(per(other, 'day')).toBeChecked()
    await save(other).click()
    await expect(refused(other, 'looser.limits')).toContainText('1,000 tokens a day')
    await other.locator('[data-limit-amount]').fill('800')
    await save(other).click()
    await expect(card(other)).toHaveAttribute('data-unit-limits', '2')
    // the same time and the same thing once more
    await other.locator('[data-limit-new]').click()
    await other.locator('[data-limit-amount]').fill('0')
    await expect(other.locator('[data-limit-read]')).toHaveText(en('studio.unit.limits.form.closes'))
    await expect(other.locator('[data-limit-end]')).toHaveCount(0)
    await other.locator('[data-limit-what]').selectOption('tokens')
    await save(other).click()
    await expect(other.locator('[data-limit-taken]')).toBeVisible()
    await expect(dialog(other, 'limit')).toContainText(en('studio.unit.limits.wrong.closed'))
    await other.locator('[data-limit-what]').selectOption('runs')
    await per(other, 'month').check()
    await other.locator('[data-limit-says]').fill('Ask your lead for a room of your own.')
    await expectAccessible(other)
    await save(other).click()
    await expect(row(other, 'month runs').locator('[data-limit-closed]')).toBeVisible()
    await expect(row(other, 'month runs')).toContainText('“Ask your lead for a room of your own.”')
    // nothing is given for once to what is closed
    await row(other, 'month runs').locator('[data-limit-open]').click()
    await expect(deed(other, 'change')).toBeVisible()
    await expect(deed(other, 'more')).toHaveCount(0)
    await shotOfCard(other, 'closed')
  })
  // Mia manages the unit, and goes by the clock that is there already. What Eddie wrote is hers too
  await as(browser, MIA, async (hers) => {
    await open(hers, org, europe.id)
    await hers.locator('[data-limit-new]').click()
    await expect(hers.locator('[data-limit-zone]')).toHaveValue('Europe/Berlin')
    await hers.keyboard.press('Escape')
    await row(hers, `${europe.id} own day tokens`).locator('[data-limit-open]').click()
    await expect(deed(hers, 'more')).toBeVisible()
  })
  await as(browser, VIEWER, async (other) => {
    await open(other, org, europe.id)
    await expect(card(other)).toHaveAttribute('data-unit-limits', '3')
    await row(other, 'month runs').locator('[data-limit-open]').click()
    await expect(other.locator('[data-limit-depth]')).toBeVisible()
    await expect(other.locator('[data-limit-new], [data-limit-deed]')).toHaveCount(0)
  })
})

test('two people at once, a lost line and slow answers: nothing is lost, and nothing happens twice', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/ERR_FAILED|status of 409/)
  await addMember(org, ADMIN, 'admin')
  await limitsAre(page.request, org, 'company', [DAY])
  await open(page, org)
  await row(page, 'day tokens').locator('[data-limit-open]').click()
  await deed(page, 'change').click()
  await page.locator('[data-limit-amount]').fill('900')
  // Adam writes one meanwhile
  await as(browser, ADMIN, (other) => limitsAre(other.request, org, 'company', [DAY, { ...DAY, per: 'hour', amount: '100' }], 1))
  await save(page).click()
  await expect(refused(page, 'meanwhile')).toBeVisible()
  await expect(card(page)).toHaveAttribute('data-unit-limits', '2')
  // the page shows both now, so the next press goes by them, and Adam's stays
  await expect(page.locator('[data-limit-amount]')).toHaveValue('900')
  const RULES = `**/orgs/${org.id}/studio/units/company/rules`
  await page.route(RULES, (route) => (route.request().method() === 'PUT' ? route.abort() : route.continue()))
  await save(page).click()
  await expect(dialog(page, 'limit').getByText(en('cloud.common.offline'))).toBeVisible()
  await page.unroute(RULES)
  let sent = 0
  await page.route(RULES, async (route) => {
    if (route.request().method() === 'PUT') { sent++; await new Promise((resolve) => setTimeout(resolve, 1_500)) }
    await route.continue().catch(() => {})
  })
  await save(page).dblclick()
  await expect(save(page)).toBeDisabled()
  await expect(page.locator('[data-limit-said="change"]')).toBeVisible()
  expect(sent).toBe(1)
  await expect(row(page, 'day tokens').locator('[data-limit-amount-of]')).toHaveText('900 tokens')
  await expect(row(page, 'hour tokens').locator('[data-limit-amount-of]')).toHaveText('100 tokens')
})

test('the sign-in ends while a limit is written: what was typed is there again after the next one, and gone after Cancel', async ({ org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 40[139]/)
  await addMember(org, ADMIN, 'admin')
  await as(browser, ADMIN, async (other) => {
    await open(other, org)
    await other.locator('[data-limit-new]').click()
    await other.locator('[data-limit-amount]').fill('75')
    await per(other, 'any_7_days').check()
    await why(dialog(other, 'limit')).fill('The fair is over')
    await signInEnds(other, save(other))
    await signInAs(other, ADMIN, `/o/${org.slug}/studio/units`, { fresh: true })
    await open(other, org)
    await other.locator('[data-limit-new]').click()
    await expect(other.locator('[data-limit-amount]')).toHaveValue('75')
    await expect(per(other, 'any_7_days')).toBeChecked()
    await expect(why(dialog(other, 'limit'))).toHaveValue('The fair is over')
    await dialog(other, 'limit').getByRole('button', { name: en('common.cancel') }).click()
    await other.locator('[data-limit-new]').click()
    await expect(other.locator('[data-limit-amount]')).toHaveValue('')
  })
})

test('@speed of 200 limits, as many as can hold in one place, each of a hundred Runtimes: the page opens quickly and shows the first ones', async ({ page, org }) => {
  test.slow()
  const europe = await makeUnit(page.request, org, 'Europe')
  await limitsAre(page.request, org, europe.id, [DAY])
  const runtimes = Array.from({ length: 100 }, (_, at): StudioUnitLimitNow['runtimes'][number] => ({ id: `0198a000-0000-7000-8003-${String(at).padStart(12, '0')}`, name: `Plant ${at}`, share: '10', used: String(at % 10), state: 'goes', toldAt: new Date().toISOString() }))
  const RULES = `**/studio/units/${europe.id}/rules`
  const rules = await platformClient(page.request).call('studio.units.rules', { params: { orgId: org.id, place: europe.id } })
  // twenty of each set, of as many units as can stand above each other
  const of = (at: number) => ({ id: `0198a000-0000-7000-8004-${String(Math.floor(at / 21)).padStart(12, '0')}`, name: `Unit ${Math.floor(at / 21)}` })
  const which = (at: number) => ({ per: STUDIO_UNIT_LIMIT_PER[at % 7]!, what: STUDIO_UNIT_LIMIT_WHAT[Math.floor(at / 7) % 3]! })
  const all = Array.from({ length: 200 }, (_, at) => at)
  const body: StudioUnitRules = {
    ...rules,
    here: { ...rules.here, limits: all.map((at) => ({ of: of(at), layer: 'given', limit: { ...which(at), amount: '1000', atEnd: 'wait', timeZone: which(at).per.startsWith('any') ? null : 'UTC' } })) },
    limitsNow: all.map((at) => ({ ...rules.limitsNow[0]!, ...which(at), of: of(at), layer: 'given', amount: '1000', used: '450', runtimes })),
  }
  await page.route(RULES, (route) => route.fulfill({ json: body }))
  const counts = await budgetCounts(page)
  await page.goto(`/o/${org.slug}/studio/units`)
  const took: number[] = []
  // the first visit does not count
  for (let look = 0; look <= (counts ? 20 : 2); look++) {
    const ms = await page.locator(`[data-unit-link="${europe.id}"]`).evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const from = performance.now()
      const ready = () => (document.querySelectorAll('[data-unit-limits="200"] [data-limit]').length === 12 ? done(performance.now() - from) : requestAnimationFrame(ready))
      element.click()
      ready()
    }))
    if (look > 0) took.push(ms)
    await page.locator('[data-unit-link="company"]').click()
    await expect(page.locator('[data-unit-pane="company"][data-ready]')).toBeVisible()
  }
  test.info().annotations.push({ type: 'limits: opened, p95', description: `${percentile(took, 0.95)} ms (${took.map(Math.round).join(', ')})` })
  if (counts) expect(percentile(took, 0.95)).toBeLessThan(1_000)
})

test('every state of a Runtime, a hundred of them, twenty limits and names of any kind fit at every width', async ({ page, org }) => {
  test.slow()
  const long = `Rückerstattung für größere Beträge 🧾💶 <b>fett</b> مشروع الرواتب ${'Überprüfungsverantwortlichkeit'.repeat(6)}`.slice(0, 200)
  const europe = await makeUnit(page.request, org, long)
  const limits = STUDIO_UNIT_LIMIT_PER.flatMap((one) => STUDIO_UNIT_LIMIT_WHAT.map((what): StudioUnitLimit => ({ per: one, what, amount: what === 'money' ? '9999999.99' : '1000000000', atEnd: 'refuse', timeZone: one.startsWith('any') ? null : 'America/Argentina/ComodRivadavia', says: long.replace(/\p{Cf}/gu, '') }))).slice(0, 20)
  await limitsAre(page.request, org, europe.id, limits)
  const runtimes = Array.from({ length: 100 }, (_, at): StudioUnitLimitNow['runtimes'][number] => {
    const state = STUDIO_UNIT_LIMIT_STATES[at % STUDIO_UNIT_LIMIT_STATES.length]!
    return { id: `0198a000-0000-7000-8003-${String(at).padStart(12, '0')}`, name: at < 5 ? `${long.slice(0, 95)} ${at}` : `Plant ${at}`, share: state === 'unheard' ? '0' : '9999999.99', used: state === 'unheard' ? null : at === 7 ? null : '1234567.89', state, toldAt: state === 'unheard' ? null : new Date(Date.now() - 7_200_000).toISOString() }
  })
  await page.route(`**/studio/units/${europe.id}/rules`, async (route) => {
    const answer = await route.fetch()
    const rules = (await answer.json()) as StudioUnitRules
    await route.fulfill({ response: answer, json: { ...rules, runtimes: { all: 104, take: 90, divides: 80 }, limitsNow: rules.limitsNow.map((now, at) => (at > 0 ? now : { ...now, used: '9999999.99', isUsedPartly: true, runtimes, others: { count: 4, share: '12', used: '3', unheard: 2 } })) } satisfies StudioUnitRules })
  })
  await open(page, org, europe.id)
  await expect(card(page).locator('[data-limit]')).toHaveCount(12)
  await card(page).locator('[data-limit-all]').click()
  await expect(card(page).locator('[data-limit]')).toHaveCount(20)
  const first = page.locator('[data-limit]:has([data-limit-without])').first()
  await expect(first.locator('[data-limit-without="22"]')).toBeVisible()
  await first.locator('[data-limit-open]').click()
  await expect(page.locator('[data-limit-runtime]')).toHaveCount(12)
  await expect(page.locator('[data-limit-runtime]').first()).toHaveAttribute('data-state', 'unheard')
  await expect(page.locator('[data-limit-others="4"]')).toContainText('4 more Runtimes that you do not see')
  await page.locator('[data-limit-depth] [data-limit-all]').click()
  await expect(page.locator('[data-limit-runtime]')).toHaveCount(100)
  for (const state of STUDIO_UNIT_LIMIT_STATES) await expect(page.locator(`[data-limit-runtime][data-state="${state}"]`).first()).toBeVisible()
  await expect(page.locator('[data-limits-runtimes="80 of 104"]')).toBeVisible()
  await expect(page.locator('main')).toContainText('<b>fett</b> مشروع الرواتب')
  // 1280 pixels at 200 % are 640
  for (const width of [1440, 1280, 1024, 640, 390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await expectNoSidewaysScroll(page, `the limits at ${width}`)
  }
  await expectAccessible(page)
  await shotOfCard(page, 'states-320')
  for (const [name, which] of [['change', 'limit'], ['more', 'more'], ['away', 'no-limit']] as const) {
    await deed(page, name).first().click()
    await expect(dialog(page, which)).toContainText('<b>fett</b>')
    await expectNoSidewaysScroll(page, `${name} at 320`)
    await page.keyboard.press('Escape')
    await expect(dialog(page, which)).toHaveCount(0)
    await expect(deed(page, name).first()).toBeFocused()
  }
  await page.setViewportSize({ width: 1440, height: 900 })
  await shotOfCard(page, 'states')
})
