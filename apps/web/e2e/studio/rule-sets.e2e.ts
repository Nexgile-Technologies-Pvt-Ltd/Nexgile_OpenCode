/**
 * The ready sets of rules for laws (SAF-8) on the local stack:
 *
 * - GDPR from the switch to the report: what is different, three answers, a second person approves, and the report says who and since when, with what the
 *   record of a Runtime holds. With the keyboard, with axe in both themes, on a phone and at 200 %.
 * - Who may do what: an editor and a viewer read and change nothing, and another company gets nothing.
 * - Two sets that want something different, a project without a word about groups, two people who answer at the same time, and a lost answer.
 * - A sign-in that ends while somebody types, a server that is away or slow, and Cancel: what was typed is there again, or was taken back.
 * - A thousand areas of Runtimes.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, Page } from '@playwright/test'
import { findLawSet, LAW_SET_IDS, type SetsInUse, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { StudioRulesReport } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, signInEnds, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { budgetCounts, percentile } from '../support/perf.ts'
import { en } from '../support/session-checks.ts'
import { approveRules, askForRules, rulesNow, rulesPath, RulesRuntime, signedRules, writeRules } from './support/content-rules.ts'
import { loseAnswers, serverAway, slowAnswer } from './support/lost-answers.ts'
import { ADMIN, as as withRequest, EDITOR, makeKey } from './support/releases.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'

const OLIVIA_OF_GLOBEX = 'owner@globex.test', VIEWER = 'viewer@acme.test'
const GDPR_ASKS = ['special', 'automated', 'processors'] as const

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
const ready = (page: Page) => expect(page.locator('[data-content-rules][data-ready]:not([data-saving])')).toBeVisible()
const open = async (page: Page, org: StudioOrg, query = '') => {
  await page.goto(rulesPath(org, query))
  await ready(page)
}
const dialog = (page: Page) => page.getByRole('dialog')
const row = (page: Page, set: string) => page.locator(`[data-rules-set="${set}"]`)
const rule = (page: Page, id: string) => page.locator(`[data-set-rule="${id}"]`)
const turn = async (page: Page, set: string, to: 'on' | 'off') => {
  await page.getByRole('switch', { name: en(`studio.contentRules.sets.of.${set}.title`) }).click()
  await dialog(page).locator(`[data-rules-set-turn="${to}"]`).click()
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
}
const turnOnItsPage = async (page: Page, to: 'on' | 'off') => {
  await page.locator('[data-rules-card="set-in-short"]').getByRole('switch').click()
  await dialog(page).locator(`[data-rules-set-turn="${to}"]`).click()
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
}
const answer = async (page: Page, id: string, says: string, words = '') => {
  await rule(page, id).locator('[data-rule-step="answer"]').click()
  await dialog(page).locator(`[data-set-says="${says}"]`).check()
  if (words) await dialog(page).locator('textarea').fill(words)
  await dialog(page).locator('[data-rules-save]').click()
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
}
const written = async (page: Page, org: StudioOrg): Promise<WrittenRules> => {
  const { draft, newest } = await rulesNow(page.request, org)
  return (draft ?? newest)!.rules as WrittenRules
}
const withSet = (id: keyof SetsInUse, more: object = {}): WrittenRules => ({ sets: { [id]: { edition: findLawSet(id).edition, adds: {}, ...more } } })
const at = (days = 0) => new Date(Date.now() - days * 86_400_000).toISOString()
const proofs = (over: object = {}) => ({
  at: at(), deletedRuns: 0, keepsDays: 365, list: { number: 41, digest: 'b'.repeat(64), at: at() },
  events: [{ type: 'content.checked', count: 1_204, first: at(50), last: at() }, { type: 'approval.said', count: 12, first: at(40), last: at(1) }], ...over,
})
const tells = async (runtime: RulesRuntime, areas: Array<{ id: string; proofs?: object }>, keepsBack: string[] = []) =>
  expect((await runtime.of.send('POST', '/now', JSON.stringify({ keepsBack, areas: areas.map((area) => ({ waiting: null, budget: null, ...area })) }))).status).toBe(200)
const savedFile = async (page: Page, format: 'pdf' | 'json') => {
  const [file] = await Promise.all([page.waitForEvent('download'), page.locator(`[data-set-report="${format}"]`).click()])
  return { name: file.suggestedFilename(), bytes: await readFile(await savedAt(file)) }
}

test('GDPR: switched on after a look at the difference, three questions answered, approved, and the report says who approved what', async ({ page, org, addMember, browser }) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  const plant = await RulesRuntime.connect(page.request, org, 'Kiel', ['finance', 'claims'])
  await as(browser, ADMIN, rulesPath(org), async (adam) => {
    await adam.setViewportSize({ width: 1440, height: 900 })
    await ready(adam)
    for (const set of LAW_SET_IDS) await expect(row(adam, set)).toHaveAttribute('data-on', 'false')
    await expect(row(adam, 'eu-ai-act')).toContainText('12 rules, 3 need your answer')
    await expect(row(adam, 'fair')).toContainText('Compares groups of people in tests')
    await expect(adam.locator('[data-rules-no-advice]')).toHaveText(en('studio.contentRules.sets.noAdvice'))

    // With the keyboard: nothing is different before somebody has seen what would be
    const gdpr = adam.getByRole('switch', { name: 'GDPR' })
    await gdpr.focus()
    await adam.keyboard.press('Space')
    await expect(dialog(adam)).toContainText('Names of people, what models read')
    await expectAccessible(adam)
    await shot(adam, 'difference')
    await adam.keyboard.press('Escape')
    await expect(dialog(adam)).toHaveCount(0)
    await expect(gdpr).toBeFocused()
    await expect(gdpr).toHaveAttribute('aria-checked', 'false')
    expect((await rulesNow(adam.request, org)).draft).toBeNull()

    await turn(adam, 'gdpr', 'on')
    await expect(gdpr).toHaveAttribute('aria-checked', 'true')
    await expect(row(adam, 'gdpr')).toContainText('9 rules, 3 need your answer')
    await expect(adam.locator('[data-rules-draft="draft"]')).toBeVisible()
    // the own rules are as empty as before: the set stands beside them
    const { sets, ...own } = await written(adam, org)
    expect([own, Object.keys(sets!)]).toEqual([{}, ['gdpr']])
    await expect(adam.locator('[data-rules-sets-add="gdpr"]')).toContainText('“GDPR” adds to these rules.')
    await adam.locator('[data-rules-all-that-holds]').click()
    await expect(dialog(adam)).toContainText('Account numbers (IBAN)')
    await expectAccessible(adam)
    await adam.keyboard.press('Escape')
    await expectAccessible(adam)
    await shot(adam, 'card')

    // Its page: each rule with its place in the law, and three questions that only a person can answer
    await row(adam, 'gdpr').getByRole('link').click()
    await expect(adam).toHaveURL(/[?&]set=gdpr$/)
    await expect(adam.getByRole('heading', { level: 2, name: 'GDPR' })).toBeFocused()
    await expect(adam.locator('[data-set-rule]')).toHaveCount(9)
    await expect(adam.locator('[data-set-count="needs_answer"]')).toHaveText('3')
    for (const id of GDPR_ASKS) await expect(rule(adam, id)).toHaveAttribute('data-state', 'needs_answer')
    await expect(rule(adam, 'special').locator('[data-set-law]')).toHaveAttribute('href', 'https://eur-lex.europa.eu/eli/reg/2016/679/art_9/oj')
    await expect(adam.locator('[data-set-report-of]')).toContainText('A report is there as soon as')
    await expect(adam.locator('[data-set-lawyer="no"]')).toHaveText('No lawyer and no auditor has checked it.')

    // No answer is chosen yet: it is said, and nothing is saved
    await rule(adam, 'special').locator('[data-rule-step="answer"]').click()
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam).getByRole('alert')).toHaveText('Choose an answer.')
    await expectAccessible(adam)
    await shot(adam, 'answer')
    await dialog(adam).locator('[data-set-says="yes"]').check()
    await dialog(adam).locator('textarea').fill('Only health data of our own staff.\nThe agreement is in folder 12.')
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam)).toHaveCount(0)
    await expect(rule(adam, 'special')).toHaveAttribute('data-state', 'kept')
    await expect(rule(adam, 'special').locator('[data-set-answer="yes"]')).toContainText('Written by Adam Admin on')
    await expect(rule(adam, 'special').locator('[data-rule-step="answer"]')).toBeFocused()
    await answer(adam, 'automated', 'yes')
    await answer(adam, 'processors', 'no', 'One contract is missing.')
    await expect(rule(adam, 'processors')).toHaveAttribute('data-state', 'not_kept')
    await expect(adam.locator('[data-set-count="needs_answer"]')).toHaveCount(0)

    // A lawyer: a name and a day that is not still to come
    await adam.locator('[data-set-lawyer-open]').click()
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam)).toContainText('Write the name.')
    await dialog(adam).getByLabel('Name').fill('Nora Notary')
    await dialog(adam).getByLabel('Day').fill('2099-01-01')
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam)).toContainText('This day is still to come.')
    await dialog(adam).getByLabel('Day').fill('2026-12-01')
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(adam.locator('[data-set-lawyer="yes"]')).toContainText('By Nora Notary, on Dec 1, 2026')
    await expectAccessible(adam)
    await shot(adam, 'page')
    await askForRules(adam.request, org)
  })

  // Olivia sees what is different, and approves it
  await open(page, org)
  await page.locator('[data-rules-review] textarea').fill('Read, and right.')
  await page.locator('[data-rules-approve]').click()
  await expect(page.locator('[data-rules-done]')).toContainText('Version 1')
  expect(await plant.takesIt()).toBe(1)
  await tells(plant, [{ id: 'finance', proofs: proofs() }, { id: 'claims', proofs: proofs({ events: [], deletedRuns: 7, list: null }) }])
  await expect(row(page, 'gdpr')).toContainText('9 rules, in use')

  await open(page, org, '?set=gdpr')
  await expect(page.locator('[data-set-report-of="1"]')).toBeVisible()
  await rule(page, 'minimise').locator('summary').click()
  await expect(rule(page, 'minimise').locator('[data-set-area="finance"] [data-set-proof-of="texts"]')).toHaveText(/^1,204, from .* to .*$/)
  await expect(rule(page, 'minimise').locator('[data-set-area="claims"] [data-state="deleted"]')).toHaveText('Deleted after its time')
  await shot(page, 'proof')

  const json = await savedFile(page, 'json')
  expect(json.name).toMatch(/gdpr.*\.json$/)
  const report = StudioRulesReport.parse(JSON.parse(json.bytes.toString()))
  const said = JSON.stringify(report)
  for (const words of ['Adam Admin', 'Olivia Owner', 'Read, and right.', 'The agreement is in folder 12.', 'One contract is missing.', 'Nora Notary', '"count":1204']) expect(said, words).toContain(words)
  const pdf = await savedFile(page, 'pdf')
  expect([pdf.name.endsWith('.pdf'), pdf.bytes.subarray(0, 5).toString()]).toEqual([true, '%PDF-'])
  await expect(page.locator('[data-set-report="pdf"]')).toBeEnabled()

  // On a phone and at 200 %
  for (const width of [390, 640]) {
    await page.setViewportSize({ width, height: 844 })
    await expectNoSidewaysScroll(page, `${width} px`)
    await expectAccessible(page)
    await shot(page, `width-${width}`)
  }

  // Switched off again: it says that three answers go, and only the set is gone
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.getByRole('switch', { name: 'GDPR' }).click()
  await expect(dialog(page).locator('[data-rules-set-answers-go="3"]')).toBeVisible()
  await dialog(page).locator('[data-rules-set-turn="off"]').click()
  await expect(dialog(page)).toHaveCount(0)
  await ready(page)
  expect(await written(page, org)).toEqual({})
  await expect(rule(page, 'minimise')).toHaveAttribute('data-state', 'not_kept')
})

test('who may do what: an editor and a viewer read each set and its report and change nothing, and another company gets nothing', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of (?:403|404)/)
  await addMember(org, ADMIN, 'admin')
  await addMember(org, EDITOR, 'editor')
  await addMember(org, VIEWER, 'viewer')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, withSet('gdpr', { answers: { special: { says: 'yes', words: 'Only our own staff.' } } }))
  for (const email of [EDITOR, VIEWER]) {
    await as(browser, email, rulesPath(org), async (other) => {
      await ready(other)
      const switches = other.locator('[data-rules-set] [role="switch"]')
      await expect(switches).toHaveCount(LAW_SET_IDS.length)
      for (const one of await switches.all()) await expect(one).toBeDisabled()
      await row(other, 'gdpr').getByRole('link').click()
      await expect(rule(other, 'special').locator('[data-set-answer="yes"]')).toContainText('Only our own staff.')
      await expect(other.locator('[data-rule-step="answer"], [data-rule-step="holds"], [data-set-lawyer-open], [data-set-newer]')).toHaveCount(0)
      expect(JSON.stringify(JSON.parse((await savedFile(other, 'json')).bytes.toString()))).toContain('Only our own staff.')
      await expectAccessible(other)
    })
  }
  await withRequest(OLIVIA_OF_GLOBEX, async (grace) => {
    for (const path of ['', '/gdpr/report?format=json', '/gdpr/report?format=pdf']) expect((await grace.get(`/api/v1/orgs/${org.id}/studio/content-rules/sets${path}`)).status(), path).toBe(404)
  })
  // An address that names no set is the page itself, and a set of a draft that nobody approved has no report
  await open(page, org, '?set=no-such-law')
  await expect(page.locator('[data-rules-card="sets"]')).toBeVisible()
  await open(page, org, '?set=hipaa')
  await expect(page.locator('[data-set-report]')).toHaveCount(0)
  expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/content-rules/sets/hipaa/report?format=json`)).status()).toBe(404)
})

test('two sets that want something different: the stricter holds, and the page says so', async ({ page, org }) => {
  await writeRules(page.request, org, { content: { places: { to_model: { name: 'note' } } } })
  await open(page, org)
  await turn(page, 'gdpr', 'on')
  await turn(page, 'hipaa', 'on')
  await expect(page.locator('[data-rules-sets-add="gdpr hipaa"]')).toContainText('GDPR and HIPAA add to these rules.')
  const { sets, ...own } = await written(page, org)
  expect(own).toEqual({ content: { places: { to_model: { name: 'note' } } } })
  // the same rule in the words of the people who wrote it is stricter than both
  await writeRules(page.request, org, { content: { places: { to_model: { name: 'refuse' } } }, sets } as WrittenRules)
  await open(page, org, '?set=gdpr')
  await expect(rule(page, 'minimise').locator('[data-set-stricter]')).toContainText('Names of people, what models read')
  await expect(rule(page, 'minimise').locator('[data-set-stricter]')).toContainText('because of your own rules')
  await expect(rule(page, 'minimise')).toHaveAttribute('data-state', 'kept')
  await expectAccessible(page)
  await shot(page, 'stricter')
})

test('two people answer at the same time, one switches the set off meanwhile, and an answer of the server gets lost', async ({ page, org, addMember, browser, consoleGuard }) => {
  consoleGuard.allow(/status of 409|ERR_FAILED|ERR_CONNECTION|Failed to load/)
  await addMember(org, ADMIN, 'admin')
  await writeRules(page.request, org, withSet('gdpr'))
  await open(page, org, '?set=gdpr')
  await as(browser, ADMIN, rulesPath(org, '?set=gdpr'), async (adam) => {
    await ready(adam)
    await answer(page, 'special', 'yes', 'Olivia wrote this.')
    // Adam's page still shows the version before. It says so, keeps his words, and both answers are there after a second press
    await rule(adam, 'automated').locator('[data-rule-step="answer"]').click()
    await dialog(adam).locator('[data-set-says="no"]').check()
    await dialog(adam).locator('textarea').fill('Adam wrote this.')
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam).locator('[data-rules-refused]')).toContainText('Somebody else changed these rules meanwhile')
    await expect(rule(adam, 'special').locator('[data-set-answer="yes"]')).toHaveCount(1)
    await dialog(adam).locator('[data-rules-save]').click()
    await expect(dialog(adam)).toHaveCount(0)
    await ready(adam)
    await expect(rule(adam, 'special')).toHaveAttribute('data-state', 'kept')
    const { answers } = (await written(page, org)).sets!.gdpr!
    expect([answers!.special!.words, answers!.automated!.words]).toEqual(['Olivia wrote this.', 'Adam wrote this.'])
    expect(answers!.special!.by).not.toBe(answers!.automated!.by)

    // The answer of the server gets lost on the way: the answer of the person is there once
    await loseAnswers(adam, /content-rules\/draft$/, 1)
    await answer(adam, 'processors', 'yes', 'Once.')
    expect((await written(page, org)).sets!.gdpr!.answers!.processors!.words).toBe('Once.')

    // Olivia switches the set off while Adam still has a question open: his answer has no place any more, and nothing comes back by it
    await open(page, org, '?set=gdpr')
    await rule(adam, 'special').locator('[data-rule-step="answer"]').click()
    await turnOnItsPage(page, 'off')
    // his page may read the rules again at any moment, and then the question closes under his hand
    const press = (what: string) => dialog(adam).locator(what).click({ timeout: 2_000 }).catch(() => {})
    await press('[data-set-says="no"]')
    await expect.poll(async () => (await press('[data-rules-save]'), dialog(adam).count()), { timeout: 30_000 }).toBe(0)
    await expect(rule(adam, 'special')).toHaveAttribute('data-state', 'needs_answer')
    expect((await written(page, org)).sets).toBeUndefined()
  })
})

test('what must not get lost: a sign-in that ends in the middle of an answer, a server that is away or slow, and Cancel', async ({ page, org, browser, consoleGuard }) => {
  test.slow()
  consoleGuard.allow(/status of (?:401|502)/)
  await writeRules(page.request, org, withSet('gdpr'))
  // A sign-in of its own, so that its end is not the end of the one that the other tests use
  const context = await browser.newContext()
  try {
    const his = await context.newPage()
    const [form, topics] = [rulesPath(org, '?set=gdpr'), rulesPath(org)]
    const signIn = async (path: string) => {
      await signInAs(his, org.owner.email, path, { fresh: true })
      await his.goto(path)
      await ready(his)
    }
    const kept = () => his.evaluate(() => Object.entries(window.sessionStorage).filter(([name]) => name.includes('.rules.')).map(([, words]) => String(words)).join('\n'))
    const words = dialog(his).locator('textarea')
    await signIn(form)
    await rule(his, 'special').locator('[data-rule-step="answer"]').click()
    await dialog(his).locator('[data-set-says="yes"]').check()
    await words.fill('Only health data of our own staff.\nThe agreement is in folder 12.')
    await signInEnds(his, dialog(his).locator('[data-rules-save]'))
    await signIn(form)
    await rule(his, 'special').locator('[data-rule-step="answer"]').click()
    await expect(words).toHaveValue('Only health data of our own staff.\nThe agreement is in folder 12.')
    await dialog(his).locator('[data-set-says="yes"]').check()

    // The server is away: it is said, and what was typed stays until it is back
    const away = await serverAway(his, /content-rules\/draft$/)
    await dialog(his).locator('[data-rules-save]').click()
    await expect(dialog(his).locator('[data-rules-save]')).toBeEnabled()
    await expect(words).toHaveValue('Only health data of our own staff.\nThe agreement is in folder 12.')
    await away.back()
    // The server takes its time: the button says so, and a second press does nothing
    const slow = await slowAnswer(his, /content-rules\/draft$/, { method: 'PUT' })
    await dialog(his).locator('[data-rules-save]').click()
    await slow.reached
    await expect(dialog(his).locator('[data-rules-save]')).toBeDisabled()
    await expect(dialog(his).locator('[data-rules-save]')).toHaveText(en('studio.contentRules.saving'))
    await slow.arrive()
    await expect(dialog(his)).toHaveCount(0)
    await expect(rule(his, 'special')).toHaveAttribute('data-state', 'kept')
    expect(await kept(), 'it is saved').toBe('')

    // Cancel takes back what was typed
    await rule(his, 'special').locator('[data-rule-step="answer"]').click()
    await words.fill('No.')
    expect(await kept()).toContain('No.')
    await his.keyboard.press('Escape')
    await rule(his, 'special').locator('[data-rule-step="answer"]').click()
    await expect(words).toHaveValue('Only health data of our own staff.\nThe agreement is in folder 12.')
    // Somebody else writes another answer while his words wait in the tab: they do not go over it
    await words.fill('Typed before Olivia wrote.')
    await writeRules(page.request, org, withSet('gdpr', { answers: { special: { says: 'no', words: 'Olivia wrote this.' } } }))
    await his.reload()
    await ready(his)
    await rule(his, 'special').locator('[data-rule-step="answer"]').click()
    await expect(words).toHaveValue('Olivia wrote this.')
    await his.keyboard.press('Escape')

    // The other forms of these rules do the same, and secret words do not stay in the browser
    await his.goto(topics)
    await ready(his)
    await his.locator('[data-rules-add="topic"]').click()
    await dialog(his).locator('[data-rules-name]').fill('Legal advice')
    await dialog(his).locator('textarea').fill('What a contract means for somebody.')
    await his.reload()
    await ready(his)
    await his.locator('[data-rules-add="topic"]').click()
    await expect(dialog(his).locator('[data-rules-name]')).toHaveValue('Legal advice')
    await expect(dialog(his).locator('textarea')).toHaveValue('What a contract means for somebody.')
    await his.keyboard.press('Escape')
    await his.locator('[data-rules-add="own"]').click()
    await dialog(his).locator('[data-rules-lines="words"]').fill('Falkenhorst')
    expect(await kept()).toContain('Falkenhorst')
    await dialog(his).locator('[data-rules-make-secret]').check()
    await expect.poll(kept).toBe('')
    await dialog(his).locator('[data-rules-lines="words"]').fill('Falkenhorst\nFalcon')
    expect(await kept()).toBe('')
  } finally {
    await context.close()
  }

  // What the Runtimes tell cannot be read: the rules stand there all the same, with one sentence and a way to try again
  const away = await serverAway(page, /content-rules\/sets$/)
  await open(page, org, '?set=gdpr')
  await expect(page.locator('[data-set-rule]')).toHaveCount(9)
  const again = page.locator('[data-rules-set-page]').getByRole('button', { name: en('common.retry') })
  await expect(again).toBeVisible({ timeout: 20_000 })
  await expectAccessible(page)
  await away.back()
  await again.click()
  await expect(again).toHaveCount(0)
  await expect(page.locator('[data-rules-set-page][data-seen]')).toBeVisible()
})

test('a project whose tests compare no groups: only a person knows whether it decides about people', async ({ page, org }) => {
  await writeRules(page.request, org, withSet('fair'))
  await open(page, org, '?set=fair')
  await expect(rule(page, 'groups')).toHaveAttribute('data-state', /not_known|needs_answer/)
  await expect(rule(page, 'groups').locator('[data-set-law]')).toHaveAttribute('target', '_blank')
  await expectAccessible(page)
  await shot(page, 'fair')
})

test('@speed a thousand areas: the page of a set is open within a second', async ({ page, org, addMember }, testInfo) => {
  test.slow()
  await addMember(org, ADMIN, 'admin')
  await makeKey(page.request, org, 'Key of 2027')
  await signedRules(page, org, withSet('gdpr'))
  for (let n = 1; n <= 10; n++) {
    const ids = Array.from({ length: 100 }, (_, i) => `area-${i + 1}`)
    const runtime = await RulesRuntime.connect(page.request, org, `Runtime ${n}`, ids)
    await runtime.takesIt()
    await tells(runtime, ids.map((id) => ({ id, proofs: proofs() })))
  }
  const took: number[] = []
  for (let time = 0; time < 20; time++) {
    await open(page, org)
    const link = row(page, 'gdpr').getByRole('link')
    took.push(await link.evaluate((element: HTMLElement) => new Promise<number>((done) => {
      const start = performance.now()
      const look = () => (document.querySelectorAll('[data-rules-set-page][data-seen] [data-set-rule]').length === 9 ? done(performance.now() - start) : requestAnimationFrame(look))
      element.click()
      look()
    })))
  }
  const read: number[] = []
  for (let time = 0; time < 20; time++) {
    const start = performance.now()
    expect((await page.request.get(`/api/v1/orgs/${org.id}/studio/content-rules/sets`)).status()).toBe(200)
    read.push(Math.round(performance.now() - start))
  }
  // what the server needs for 1,000 areas, and then what the page needs to show the set
  const p95 = percentile(took, 0.95) + percentile(read, 0.95)
  console.log(`the page of a set with 1,000 areas: p95 ${p95} ms; half of them ${percentile(read, 0.5)} ms to read and ${percentile(took, 0.5)} ms to show`)
  testInfo.annotations.push({ type: 'measured', description: `a set with 1,000 areas p95 ${p95} ms` })
  if (await budgetCounts(page)) expect(p95).toBeLessThan(1_000)
  await rule(page, 'minimise').locator('summary').click()
  await rule(page, 'minimise').locator('[data-set-all-areas]').click()
  await expect(rule(page, 'minimise').locator('[data-set-area]')).toHaveCount(1_000)
})
