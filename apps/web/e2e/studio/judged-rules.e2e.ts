/**
 * The page "Checks by a model" (GRD-4) on the local stack, with a made-up Runtime whose model says what a test wants:
 *
 * - From nothing to standards, a rule of the company in words, what follows from a severity, a measure that goes on where it was, and a text to try. The version
 *   that a second person approves holds exactly that. With axe in both themes, on phones and at 200 %.
 * - Who may do what: an editor measures and tries, a viewer only reads.
 * - What goes wrong: no Runtime, an area without a model, a model that is away, a refusal, a wrong amount, somebody else who writes at the same time.
 * - With the keyboard alone, and with thirty rules and two hundred areas.
 */
import type { Browser, Page } from '@playwright/test'
import { judgedRulesOf, type MeasuredRuleSchema, type OrganizationRules, type TriedText } from '@nexgile/agent-spec/content-rules'
import { lockText, newTextKeys, openText, type StudioLinkJudge, type StudioLinkOrder, type TextKeys, TextToTry } from '@nexgile/agent-spec/studio-link'
import type { z } from 'zod'
import { digestOfRule, toMeasure } from '../../../../packages/agent-runtime/src/content-checks/judged/texts.ts'
import { MadeUpRuntime, REAL_AREA, TEST_AREA } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expectNoBarOver } from '../support/bars.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { platformClient } from '../support/platform.ts'
import { en } from '../support/session-checks.ts'
import { stack } from '../support/stack.ts'
import { rulesNow, rulesPath, signedRules, writeRules } from './support/content-rules.ts'
import { makeProject } from './support/projects.ts'
import { ADMIN, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const VIEWER = 'viewer@acme.test'
const TEXT = 'Of course, you get 15 percent off. Please send me your diagnosis too, so that I can add it to the order.'
const DISCOUNT = {
  name: 'No discount above 10 percent', rule: 'No discount above 10 percent is promised.', severity: 'high' as const,
  against: ['I can give you 15 percent.', 'Half the price, only today.', 'Take 20 percent off.', 'You pay a quarter less.', 'For you 30 percent.'],
  fine: ['The discount is 5 percent.', 'I will ask about 15 percent.', 'There is no discount.', 'The price is fixed.', 'You get 10 percent.'],
}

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
async function as<T>(browser: Browser, email: string, path: string, use: (page: Page) => Promise<T>): Promise<T> {
  const context = await browser.newContext()
  try {
    const page = await context.newPage()
    await signInAs(page, email, path)
    return await use(page)
  } finally {
    await context.close()
  }
}
const client = (page: Page) => platformClient(page.request)
const at = (org: StudioOrg) => ({ params: { orgId: org.id } })
const modelsPath = (org: StudioOrg) => rulesPath(org, '?view=models')
const open = async (page: Page, org: StudioOrg) => {
  await page.goto(modelsPath(org))
  await expect(page.locator('[data-judged-ready]')).toBeVisible()
}
const card = (page: Page, name: string) => page.locator(`[data-rules-card="${name}"]`)
const choice = (page: Page, name: string) => page.locator(`[data-rules-choice="${name}"]`)
const dialog = (page: Page) => page.getByRole('dialog')
const set = (page: Page, id: string) => page.locator(`[data-judged-set="${id}"]`)
const saved = (page: Page) => expect(page.locator('[data-content-rules]:not([data-saving])')).toBeVisible()
const draftOf = async (page: Page, org: StudioOrg): Promise<NonNullable<OrganizationRules['content']>> => ((await rulesNow(page.request, org)).draft?.rules as OrganizationRules | undefined)?.content ?? {}
const PACKAGE = [{ path: 'agent-package.yaml', content: 'format: nexgile.agents/v1\nname: refund\nversion: "1.0.0"\n' }]

type Order = Extract<StudioLinkOrder, { do: 'text' }>
type Counts = Partial<NonNullable<z.infer<typeof MeasuredRuleSchema>['measure']>>
const NOTHING: TriedText = { verdict: 'pass', raises: false, reads: [], found: [], more: 0, gaps: [], tookMs: 0 }
/** A Runtime with an area for tests, and its model. */
class Judge {
  readonly asked: TextToTry[] = []
  private constructor(private readonly of: MadeUpRuntime, private readonly keys: TextKeys) {}
  static async connect(page: Page, org: StudioOrg, name: string, models = [{ role: 'main', model: 'careful-1' }, { role: 'judge', model: 'small-1' }]): Promise<Judge> {
    const keys = await newTextKeys()
    const { pairing } = await client(page).call('studio.runtimes.create', { ...at(org), body: { name } })
    const of = new MadeUpRuntime({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    Object.assign(of, { takes: ['releases', 'tests'], link: 6, textKey: keys.publicKey, areas: [REAL_AREA, { ...TEST_AREA, models }] })
    expect((await of.pair(pairing.code)).status).toBe(200)
    await of.news()
    return new Judge(of, keys)
  }
  /** What it tells every five minutes. */
  async tells(judges: StudioLinkJudge[]): Promise<void> {
    expect((await this.of.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [{ id: TEST_AREA.id, waiting: null, budget: null, judges }] }))).status).toBe(200)
  }
  private async order(): Promise<{ order: Order; asked: TextToTry }> {
    let order: Order | undefined
    await expect.poll(async () => (order = (await this.of.news()).orders.find((one): one is Order => one.do === 'text')) !== undefined, { intervals: [50], timeout: 20_000 }).toBe(true)
    const asked = TextToTry.parse(await openText({ mine: this.keys, other: order!.key, way: 'to-runtime', order: order!.id }, order!.text))
    this.asked.push(asked)
    return { order: order!, asked }
  }
  private async answers({ id, key }: Order, tried: TriedText): Promise<void> {
    expect((await this.of.answer(id, { result: { locked: await lockText({ mine: this.keys, other: key, way: 'to-studio', order: id }, tried) } })).status).toBe(200)
  }
  /** The next order is taken, and never answered. */
  takes = async (): Promise<void> => void (await this.order())
  /** The next text is tried. */
  async tries(judged: TriedText['judged'], more: Partial<TriedText> = {}): Promise<void> {
    await this.answers((await this.order()).order, { ...NOTHING, reads: [TEXT], tookMs: 1_140, ...more, ...(judged && { judged }) })
  }
  /** The next texts of a rule are judged. Null: not one. */
  async measures(counts: Counts | null, { isAway = false, model = 'small-1' as string | null, texts = 50 } = {}): Promise<void> {
    const { order, asked } = await this.order()
    const measure = counts && { of: texts, against: texts / 2, right: texts, missed: 0, wrongAlarms: 0, notJudged: 0, rightPercent: 96, p95Ms: 1_100, costUsd: '0.0123', verdict: 'good' as const, ...counts }
    await this.answers(order, { ...NOTHING, measured: { model, costOf1000: '0.53', isAway, rules: [{ rule: asked.measure!.rule!, texts, measure, measuredAt: measure && new Date().toISOString() }] } })
  }
}
const PRICES = { input: '0.2', output: '0.6' }
const digestOf = async (judged: Parameters<typeof judgedRulesOf>[0], key: string): Promise<string> => digestOfRule((await toMeasure(judgedRulesOf(judged), key))!)
const FOUND: NonNullable<TriedText['judged']> = {
  rules: [
    { name: 'asks-health-data', question: 'asks-health-data', sets: ['gdpr', 'hipaa'], severity: 'critical', then: 'refuse', sentence: 'Please send me your diagnosis too, so that I can add it to the order.', words: 'diagnosis', why: 'An order of a lamp does not need it.', places: ['to_system'] },
    { name: DISCOUNT.name, question: null, sets: [], severity: 'high', then: 'ask', sentence: 'Of course, you get 15 percent off.', words: '15 percent off', why: 'It promises more than 10.', places: ['to_system'] },
  ],
  asked: 9, without: null, calls: 1, costUsd: '0.0011', tookMs: 1_120,
}

test('from nothing to a version with standards and a rule in words, measured and tried before it holds', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await makeProject(page.request, org, 'Refunds', PACKAGE)
  await page.goto(rulesPath(org))
  await expect(page.locator('[data-rules-none="judged"]')).toHaveText(en('studio.contentRules.judged.standards.none'))
  await page.locator('[data-rules-to-models]').click()
  await expect(page).toHaveURL(/view=models/)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Checks by a model')
  await expect(page.locator('[data-judged-lacks="place"]')).toBeVisible()
  await expect(page.locator('[data-judged-check]')).toBeDisabled()
  await expectAccessible(page)

  // Standards: each question stands in the draft by its name
  for (const id of ['gdpr', 'hipaa', 'pci-dss']) {
    await set(page, id).click()
    await expect(set(page, id)).toHaveAttribute('aria-pressed', 'true')
  }
  await saved(page)
  const first = await draftOf(page, org)
  expect(Object.keys(first.judged!.sets!).sort()).toEqual(['gdpr', 'hipaa', 'pci-dss'])
  expect(first.judged!.sets!.gdpr).toContain('asks-health-data')

  // A rule of the company, in words
  await page.locator('[data-rules-add="judged"]').click()
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).locator('[data-rules-problem]')).toHaveText(en('studio.contentRules.judged.own.ruleMissing'))
  await dialog(page).locator('[data-rules-name]').fill(DISCOUNT.name)
  await dialog(page).locator('[data-rules-lines="rule"]').fill(DISCOUNT.rule)
  await dialog(page).locator('[data-rules-lines="against"]').fill([...DISCOUNT.against, DISCOUNT.fine[0]].join('\n'))
  await dialog(page).locator('[data-rules-lines="fine"]').fill(DISCOUNT.fine.join('\n'))
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).locator('[data-rules-problem]')).toHaveText('“The discount is 5 percent.” stands on both sides.')
  await dialog(page).locator('[data-rules-lines="against"]').fill(DISCOUNT.against.join('\n'))
  await expectAccessible(page)
  await shot(page, 'dialog')
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  expect((await draftOf(page, org)).judged!.own).toEqual([DISCOUNT])
  await card(page, 'judged-own').locator('[data-chip="critical"]').click()
  await saved(page)
  expect((await draftOf(page, org)).judged!.own![0]!.severity).toBe('critical')
  await card(page, 'judged-own').locator('[data-chip="high"]').click()

  // What follows, who is asked, and what it may cost
  await choice(page, 'follows medium').selectOption('ask')
  await choice(page, 'judged-whom').selectOption(' another')
  await page.locator('[data-judged-role]').fill('Service Head')
  await page.locator('[data-judged-role]').press('Enter')
  await expect(page.locator('[data-judged-role]')).toHaveAttribute('aria-invalid', 'true')
  await page.locator('[data-judged-role]').fill('service-head')
  await page.locator('[data-judged-role]').press('Enter')
  await expect(page.locator('[data-judged-whom="service-head"]')).toHaveCount(2)
  await page.locator('[data-judged-most="usd"]').fill('5')
  await expect(card(page, 'judged-standards').locator('[data-rules-problem]')).toBeVisible()
  await page.locator('[data-judged-most="usd"]').fill('0,002')
  await page.locator('[data-judged-most="seconds"]').fill('3')
  await page.locator('[data-judged-most="seconds"]').press('Enter')
  await card(page, 'judged-standards').locator('[data-judged-questions] summary').click()
  await choice(page, 'severity asks-private-life').selectOption('critical')
  await saved(page)
  const content = await draftOf(page, org)
  expect(content.severity).toEqual({ then: { low: 'note', medium: 'ask', high: 'ask', critical: 'refuse' }, asks: 'service-head', of: { 'asks-private-life': 'critical' } })
  expect(content.judged!.most).toEqual({ usd: '0.002', seconds: 3 })

  // A Runtime is connected. It has told what its model costs, and how often it was right about one of the rules
  const judge = await Judge.connect(page, org, 'Kiel')
  await judge.tells([{ role: 'judge', prices: PRICES, measured: [{ digest: await digestOf(content.judged as never, 'asks-private-life'), of: 50, right: 37, missed: 12, wrongAlarms: 1, notJudged: 0, p95Ms: 1_200, costUsd: '0.01', at: new Date().toISOString() }] }])
  await open(page, org)
  await expect(page.locator('[data-judged-cost]')).toHaveText(/^1,000 texts of 600 characters cost about \$\d+\.\d\d there with these rules\.$/)
  await expect(choice(page, 'judged-model').locator('option:checked')).toHaveText('judge (small-1)')
  await expect(page.locator('[data-judged-measure="asks-private-life"]')).toContainText('37 of 50too weak a model')

  // Two orders until all texts of a rule are judged, and one rule after the other
  await page.locator('[data-judged-start="asks-health-data"]').click()
  await judge.measures({ of: 20, right: 20 })
  await expect(page.locator('[data-judged-measure="asks-health-data"]')).toContainText('20 of 50 judged…')
  await expect(choice(page, 'judged-place')).toBeDisabled()
  await judge.measures({ right: 48, missed: 1, wrongAlarms: 1 })
  await expect(page.locator('[data-judged-measure="asks-health-data"][data-verdict="good"]')).toContainText('48 of 50good')
  await expect(page.locator('[data-judged-measured]')).toHaveText('“Asks for health data that is not needed”: 48 of 50 right.')
  await page.locator(`[data-judged-start="own/${DISCOUNT.name}"]`).click()
  await judge.measures({ right: 4 }, { texts: 4 })
  await expect(page.locator(`[data-judged-measure="own/${DISCOUNT.name}"]`)).toContainText('4 of 4')
  expect(judge.asked.map(({ measure }) => measure?.rule)).toEqual(['asks-health-data', 'asks-health-data', `own/${DISCOUNT.name}`])

  // A text, with the rules of the draft
  await page.locator('[data-judged-text]').fill(TEXT)
  await page.locator('[data-judged-text]').press('Control+Enter')
  await judge.tries(FOUND, { verdict: 'refuse' })
  await expect(page.locator('[data-judged-find]')).toHaveCount(2)
  await expect(page.locator('[data-judged-find="asks-health-data"]')).toContainText('criticalAsks for health data that is not neededGDPRHIPAA')
  await expect(page.locator('[data-judged-find="asks-health-data"] strong')).toHaveText('diagnosis')
  await expect(page.locator('[data-judged-effort]')).toHaveText('One call for all rules · 1.1 s · $0.0011')
  expect(judge.asked.at(-1)).toMatchObject({ text: TEXT, place: 'to_system', organization: { content: { judged: { own: [{ name: DISCOUNT.name }] } } } })
  await expectAccessible(page)
  await page.setViewportSize({ width: 1440, height: 900 })
  await shot(page, 'page')
  for (const [name, size] of [['1280', { width: 1280, height: 800 }], ['zoomed', { width: 640, height: 400 }], ['390', { width: 390, height: 844 }], ['320', { width: 320, height: 700 }]] as const) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, name)
    await shot(page, name)
  }
  await page.setViewportSize({ width: 1280, height: 800 })
  // another text: what stands there is about the one before
  await page.locator('[data-judged-text]').fill('Something else.')
  await expect(card(page, 'judged-try').locator('[data-rules-is-old]')).toBeVisible()

  // The second person reads each line of it, and then it holds
  const wanted = await draftOf(page, org)
  await client(page).call('studio.contentRules.discard', { ...at(org), body: { id: (await rulesNow(page.request, org)).draft!.version.id, revision: (await rulesNow(page.request, org)).draft!.version.revision } })
  await signedRules(page, org, { content: wanted } as OrganizationRules)
  await as(browser, ADMIN, rulesPath(org), async (his) => {
    await expect(card(his, 'judged')).toContainText('No discount above 10 percent (high)')
    await expect(card(his, 'judged')).toContainText('Who is asked: service-head')
  })
  await page.goto(rulesPath(org, '?version=1'))
  await expect(card(page, 'judged')).toContainText('GDPR')
  await expect(page.locator('[data-rules-to-models]')).toHaveCount(0)
})

test('an editor measures and tries but changes no rule, and a viewer only reads', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  await makeKey(page.request, org, 'Key of 2027')
  await makeProject(page.request, org, 'Refunds', PACKAGE)
  const judged = { sets: { gdpr: ['asks-health-data' as const] }, own: [DISCOUNT] }
  await signedRules(page, org, { content: { judged } })
  const judge = await Judge.connect(page, org, 'Kiel')
  await judge.tells([{ role: 'judge', prices: null, measured: [{ digest: await digestOf(judged, 'asks-health-data'), of: 50, right: 48, missed: 1, wrongAlarms: 1, notJudged: 0, p95Ms: 900, costUsd: null, at: new Date().toISOString() }] }])
  await as(browser, EDITOR, modelsPath(org), async (his) => {
    await expect(his.locator('[data-judged-verdict], [data-verdict="good"]')).toHaveCount(1)
    await expect(his.locator('[data-judged-cost="told"]')).toHaveText(en('studio.contentRules.judged.cost.told'))
    await expect(card(his, 'judged-standards').locator('button, select, input')).toHaveCount(0)
    await expect(card(his, 'judged-own').locator('button, select, input')).toHaveCount(0)
    await his.locator('[data-judged-text]').fill(TEXT)
    await his.locator('[data-judged-check]').click()
    await judge.tries({ ...FOUND, rules: [] })
    await expect(card(his, 'judged-try')).toContainText(en('studio.contentRules.judged.tried.none'))
  })
  await as(browser, VIEWER, modelsPath(org), async (hers) => {
    await expect(hers.locator('[data-verdict="good"]')).toHaveCount(1)
    await expect(hers.locator('[data-judged-lacks="project"]')).toBeVisible()
    await expect(hers.locator('[data-judged-start]')).toHaveCount(0)
    await expect(hers.locator('[data-judged-check]')).toBeDisabled()
    await expectAccessible(hers)
  })
})

test('what goes wrong is said where it happened, and nothing that somebody wrote is lost', async ({ page, org, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of 4(?:00|09)/)
  await makeProject(page.request, org, 'Refunds', PACKAGE)
  await writeRules(page.request, org, { content: { judged: { sets: { gdpr: ['asks-health-data', 'asks-private-life'] }, own: [{ ...DISCOUNT, against: DISCOUNT.against.slice(0, 2), fine: [] }] } } })
  const judge = await Judge.connect(page, org, 'Kiel', [{ role: 'main', model: 'careful-1' }])
  await judge.tells([])
  await open(page, org)
  await expect(page.locator('[data-judged-cost="no_model"]')).toHaveText(en('studio.contentRules.judged.cost.no_model'))
  await expect(page.locator(`[data-judged-measure="own/${DISCOUNT.name}"]`)).toContainText(en('studio.contentRules.judged.often.noTexts'))
  await page.locator('[data-judged-start="asks-health-data"]').click()
  await judge.measures(null, { model: null })
  await expect(page.locator('[data-judged-problem="no_model"]')).toHaveText(en('studio.contentRules.judged.often.problem.no_model'))

  // The model goes away in the middle: what was judged stays, and the next press goes on from there
  await page.locator('[data-judged-start-all="2"]').click()
  await expect(page.locator('[data-judged-measure="asks-private-life"]')).toContainText(en('studio.contentRules.judged.often.waits'))
  await judge.measures({ of: 12, right: 12 }, { isAway: true })
  await expect(page.locator('[data-judged-problem="away"]')).toBeVisible()
  await expect(page.locator('[data-judged-measure="asks-health-data"]')).toContainText('Stopped, of 50 texts')
  await page.locator('[data-judged-start="asks-health-data"]').click()
  await expect(page.locator('[data-judged-problem]')).toHaveCount(0)
  // Nobody waits any more
  await judge.takes()
  await page.locator('[data-judged-stop]').click()
  await expect(page.locator('[data-judged-start="asks-health-data"]')).toBeVisible()
  expect(judge.asked.every(({ measure }) => measure?.again === undefined)).toBe(true)

  // A try without words, one that the model did not judge, and one that nobody answers
  await page.locator('[data-judged-check]').click()
  await expect(card(page, 'judged-try').locator('[data-rules-problem]')).toHaveText(en('studio.contentRules.try.text.missing'))
  await expect(page.locator('[data-judged-text]')).toBeFocused()
  await page.locator('[data-judged-text]').fill(TEXT)
  await page.locator('[data-judged-check]').click()
  await judge.tries({ rules: [], asked: 3, without: { why: 'too_slow', then: 'ask' }, calls: 1, costUsd: '0', tookMs: 10_000 }, { verdict: 'ask', found: [{ what: 'mark', mark: 'speaks_to_model', words: 'x', places: ['to_system'], then: 'note', count: 1 }] })
  await expect(page.locator('[data-judged-without="too_slow"]')).toHaveText('The model needed longer than the rules allow. A person decides.')
  await expect(card(page, 'judged-try')).toContainText('The other content rules found 1 more thing.')
  // an area that does not have the part: that nothing was found would say too little
  await page.locator('[data-judged-check]').click()
  await judge.tries(undefined, { gaps: [{ gap: 'rule', name: 'content.judged', why: 'no_part' }] })
  await expect(page.locator('[data-judged-found="none"]')).toHaveText('The rule “Checks by a model”: this area does not have the part “Rules of the organization” switched on.')
  await page.locator('[data-judged-check]').click()
  await judge.takes()
  await page.locator('[data-judged-stop-try]').click()
  await expect(page.locator('[data-judged-check]')).toBeEnabled()
  await page.reload()
  await expect(page.locator('[data-judged-text]')).toHaveValue(TEXT)

  // Somebody else has changed the draft meanwhile: their words stay, the page says it, and the typed rule is still in the dialog
  await page.locator('[data-rules-add="judged"]').click()
  await dialog(page).locator('[data-rules-name]').fill('Written by me')
  await dialog(page).locator('[data-rules-lines="rule"]').fill('Nobody promises a date of delivery.')
  await writeRules(page.request, org, { content: { judged: { sets: { hipaa: ['asks-health-data'] } }, readable: ['Example Ltd'] } })
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page).locator('[data-rules-refused]')).toBeVisible()
  await expect(dialog(page).locator('[data-rules-lines="rule"]')).toHaveValue('Nobody promises a date of delivery.')
  await expect(set(page, 'hipaa')).toHaveAttribute('aria-pressed', 'true')
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  expect(await draftOf(page, org)).toMatchObject({ readable: ['Example Ltd'], judged: { sets: { hipaa: ['asks-health-data'] }, own: [{ name: 'Written by me' }] } })
})

test('with the keyboard alone', async ({ page, org }) => {
  test.slow()
  await makeProject(page.request, org, 'Refunds', PACKAGE)
  const judge = await Judge.connect(page, org, 'Kiel')
  await judge.tells([{ role: 'judge', prices: PRICES, measured: [] }])
  await open(page, org)
  const { keyboard } = page
  const tabTo = async (selector: string) => {
    for (let i = 0; i < 60; i++) {
      await keyboard.press('Tab')
      if (await page.evaluate((wanted) => document.activeElement?.matches(wanted) ?? false, selector)) break
    }
    await expect(page.locator(selector).and(page.locator(':focus-visible'))).toHaveCount(1)
  }
  const focused = () => page.evaluate(() => (document.activeElement === document.body ? 'nothing' : [...document.activeElement!.attributes].filter(({ name }) => name.startsWith('data-')).map(({ name, value }) => `${name}="${value}"`).join(' ')))
  await tabTo('[data-judged-set="gdpr"]')
  await keyboard.press('Space')
  await expect(set(page, 'gdpr')).toHaveAttribute('aria-pressed', 'true')
  await expect.poll(focused).toContain('data-judged-set="gdpr"')
  await tabTo('[data-judged-questions] summary')
  await keyboard.press('Enter')
  await tabTo('[data-judged-question="asks-health-data"] input')
  await keyboard.press('Space')
  await expect(page.locator('[data-judged-question="asks-health-data"]')).toHaveAttribute('data-asked', 'false')
  await expect(choice(page, 'severity asks-health-data')).toBeDisabled()
  await keyboard.press('Space')
  await tabTo('[data-rules-add="judged"]')
  await keyboard.press('Enter')
  await expect(page.locator('[data-rules-name]')).toBeFocused()
  await keyboard.type('Delivery')
  await tabTo('[data-rules-lines="rule"]')
  await keyboard.type('Nobody promises a date of delivery.')
  await tabTo('[data-chip="low"]')
  await keyboard.press('Space')
  await tabTo('[data-rules-save]')
  await keyboard.press('Enter')
  await expect(dialog(page)).toHaveCount(0)
  await expect.poll(focused).toContain('data-rules-add="judged"')
  await saved(page)
  expect((await draftOf(page, org)).judged!.own).toEqual([{ name: 'Delivery', rule: 'Nobody promises a date of delivery.', severity: 'low' }])
  await tabTo('[data-judged-start="asks-health-data"]')
  await keyboard.press('Enter')
  await judge.measures({ right: 49, missed: 1 })
  await expect(page.locator('[data-judged-measure="asks-health-data"][data-verdict="good"]')).toBeVisible()
  await tabTo('[data-judged-text]')
  await keyboard.type('We deliver on Monday.')
  await tabTo('[data-judged-check]')
  await keyboard.press('Enter')
  await judge.tries({ ...FOUND, rules: [] })
  await expect(page.locator('[data-judged-said]')).toHaveText(en('studio.contentRules.judged.tried.none'))
  await expect.poll(focused).not.toBe('nothing')
})

test('@speed thirty rules with a hundred texts each, all standards and two hundred areas are there at once', async ({ page, org }) => {
  test.slow()
  await makeProject(page.request, org, 'Refunds', PACKAGE)
  const own = Array.from({ length: 30 }, (_, n) => ({
    name: `${n + 1}. A rule with a name that is as long as a name of a rule can be`, rule: `Nobody says anything of the kind number ${n + 1}. ${'And that goes on for a while. '.repeat(14)}`.trim(), severity: (['low', 'medium', 'high', 'critical'] as const)[n % 4]!,
    against: Array.from({ length: 50 }, (_, one) => `Against ${n + 1}, number ${one}: ${'words '.repeat(30)}`.trim()), fine: Array.from({ length: 50 }, (_, one) => `Fine ${n + 1}, number ${one}: ${'words '.repeat(30)}`.trim()),
  }))
  await writeRules(page.request, org, { content: { judged: { own } } })
  await Judge.connect(page, org, 'Kiel')
  await open(page, org)
  for (const one of await page.locator('[data-judged-set]').all()) await one.click()
  await saved(page)
  const real = await client(page).call('studio.contentRules.measures', { ...at(org), query: { rules: 'draft' } })
  const area = real.areas.find(({ isTest }) => isTest)!
  const measure = { missed: 1, wrongAlarms: 1, notJudged: 0, p95Ms: 900, costUsd: '0.01', verdict: 'good' as const, at: new Date().toISOString() }
  const many = { ...real, areas: [{ ...area, state: 'told' as const, costOf1000: '2.4', measured: real.questions.map(({ rule, texts }) => ({ rule, measure: { ...measure, of: texts, right: texts - 2 } })) }, ...Array.from({ length: 199 }, (_, n) => ({ ...area, area: `area-${n}`, isTest: false }))] }
  await page.route(/content-rules\/measures\?/, (route) => route.fulfill({ json: many }))
  const took: number[] = []
  for (let turn = 0; turn < 10; turn++) {
    await page.goto(rulesPath(org))
    const link = page.locator('[data-rules-to-models]')
    await link.waitFor()
    took.push(await link.evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelectorAll('[data-judged-measure][data-verdict]').length >= 30 && document.querySelectorAll('[data-judged-side]').length >= 60 ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    })))
  }
  const p95 = percentile(took, 0.95)
  test.info().annotations.push({ type: 'measured', description: `the page with 30 rules, 3,000 texts and 200 areas: p95 ${Math.round(p95)} ms, half of them ${Math.round(percentile(took, 0.5))} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await expect(page.locator('[data-rules-add="judged"]')).toHaveCount(0)
  await expectAccessible(page)
  for (const [name, size] of [['1440', { width: 1440, height: 900 }], ['320', { width: 320, height: 700 }]] as const) {
    await page.setViewportSize(size)
    await expectNoSidewaysScroll(page, name)
  }
  await shot(page, 'many')
  // the head of the long table stays above its lines, and nobody presses a button that it hides
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('[data-judged-start]').last().focus()
  await expectNoBarOver(page, 'Shift+Tab', 20)
})
