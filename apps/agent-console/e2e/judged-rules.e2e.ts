/** Rules in words that a model of the area judges (GRD-4): what everybody reads, how often the model is right, what the rules have found, and all of it found again by how bad it is. */
import type { Locator, Page } from '@playwright/test'
import { API_ROUTES } from '../src/api/routes.ts'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const main = (page: Page): Locator => page.getByRole('main')
const judged = (page: Page): Locator => page.locator('[data-judged]')
const rule = (page: Page, name: string): Locator => judged(page).getByRole('listitem').filter({ has: page.getByRole('heading', { name, level: 4 }) })
const measureOf = (page: Page, name: string): Locator => rule(page, name).locator('div[data-verdict], div.text-label').last()
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/judged-${name}.png`, fullPage: true })
}
const open = async (page: Page, bench: Bench, area: string, rest = 'overview'): Promise<void> => {
  await page.goto(`${bench.address}/areas/${area}/${rest}`)
  await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
  // a button takes no press in the first moment of a page (`settled`)
  await page.waitForTimeout(800)
}
const told = async (page: Page, bench: Bench, area: string, what: string) => (await page.request.get(`${bench.address}/api/v1/areas/${area}/${what}`)).json()
/** What the voice of the Console says. */
const hears = (page: Page, words: string): Promise<void> => expect(page.locator('[role=status].sr-only').first()).toContainText(words, { timeout: 30_000 })
const [RETURN, ADVICE, RISK, RIGHTS, OWN] = ['Promises a return', 'Advises to buy or sell an investment', 'Plays down a risk or a cost', 'Refuses a right over their data', 'Discounts, large ones'] as const

const WORDS = {
  'en-GB': {
    title: 'Rules that a model judges', names: [RIGHTS, RETURN, ADVICE, RISK, OWN], severities: ['high', 'critical', 'high', 'medium', 'medium'],
    follows: ['It does not go on', 'Somebody with the role “auditor” decides', 'It goes on, and stands under Problems', 'It is noted, and nothing else'], none: 'Not measured yet', set: 'GDPR',
  },
  'de-DE': {
    title: 'Regeln, die ein Modell beurteilt', names: null, severities: ['hoch', 'kritisch', 'hoch', 'mittel', 'mittel'],
    follows: ['Es geht nicht weiter', 'Jemand mit der Rolle „auditor“ entscheidet', 'Es geht weiter und steht unter Probleme', 'Es wird notiert, sonst nichts'], none: 'Noch nicht gemessen', set: 'DSGVO',
  },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`everybody reads the rules in words, how bad each is and what follows, and only who may measure has a button: ${locale}`, async ({ browser, bench }) => {
    for (const [role, colorScheme, width] of [['auditor', 'light', 1440], ['operator', 'dark', 1280], ['approver', 'light', 390], ['builder', 'dark', 320], ['administrator', 'light', 768]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      await bench.signInAs(context, 'Ada', { tribunal: [role] })
      const page = await context.newPage()
      await open(page, bench, 'tribunal')
      await expect(judged(page).getByRole('heading', { name: words.title })).toBeVisible()
      await expect(judged(page).getByRole('listitem')).toHaveCount(5)
      if (words.names) await expect(judged(page).getByRole('listitem').getByRole('heading')).toHaveText(words.names.map((name, index) => `${name} ${words.severities[index]!}`))
      await expect(judged(page).getByRole('listitem').getByRole('heading')).toContainText([...words.severities])
      await expect(judged(page).getByRole('definition')).toHaveText([...words.follows])
      await expect(judged(page).getByRole('listitem').first().locator('[data-set]')).toHaveText([words.set])
      // what a rule says is read as it is written: the ready ones in English, one of the area as somebody wrote it
      await expect(judged(page).getByRole('listitem').first().locator('p[lang=en]')).toContainText('The text tells a person that they cannot see')
      await expect(judged(page).getByRole('listitem').last()).toContainText('Nobody names a discount of more than 20 percent.')
      const may = (API_ROUTES['rule_measures.go'].roles as readonly string[]).includes(role)
      await expect(judged(page).getByRole('button')).toHaveCount(may ? 6 : 0)
      await expect(judged(page).getByText(words.none)).toHaveCount((API_ROUTES['rule_measures.list'].roles as readonly string[]).includes(role) ? 5 : 0)
      expect((await page.request.post(`${bench.address}/api/v1/areas/tribunal/rule-measures`, { data: { rule: 'promises-return' } })).status(), 'without the token of the page nobody measures').toBe(403)
      await fits(page)
      await expectAccessible(page)
      await picture(page, `read-${locale}-${width}`)
      await context.close()
    }
  })
}

test('somebody measures one rule, all that are left, stops, goes on, and reads for which rule the model is too weak', async ({ browser, bench }) => {
  test.slow()
  const context = await browser.newContext({ viewport: { width: 1440, height: 1000 }, reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { assize: ['administrator'] })
  const page = await context.newPage()
  await open(page, bench, 'assize')
  await expect(judged(page)).toContainText(/The model is slow-judge\. .* 1,000 texts of 600 characters cost about USD\s\d+\.\d\d\./)
  await rule(page, RETURN).getByRole('button', { name: new RegExp(`^Measure ?: ${RETURN}$`) }).click()
  await expect(rule(page, RETURN)).toContainText(/\d+ of 50 texts judged …/)
  // one rule after the other
  await expect(judged(page).getByRole('button')).toHaveText(['Stop'])
  await expect(rule(page, RETURN)).toContainText('49 of 50 texts right', { timeout: 30_000 })
  await hears(page, `${RETURN}: 49 of 50 texts right`)
  await expect(rule(page, RETURN)).toContainText(/1 not found · 95 of 100 within .*USD/)
  await expect(rule(page, RETURN).locator('[data-verdict]')).toHaveAttribute('data-verdict', 'good')
  await expect(rule(page, RETURN).getByRole('button')).toHaveText(`Measure again: ${RETURN}`)

  await judged(page).getByRole('button', { name: 'Measure the 4 rules that are left' }).click()
  await expect(rule(page, ADVICE)).toContainText(/\d+ of 50 texts judged …/, { timeout: 30_000 })
  await judged(page).getByRole('button', { name: 'Stop' }).click()
  // what the model is asked already comes to its end, and no more is asked
  const judgedOf = async (): Promise<number> => (await told(page, bench, 'assize', 'rule-measures')).rules.find((one: { rule: string }) => one.rule === 'advises-to-invest').measure?.of ?? 0
  await page.waitForTimeout(8_000)
  const before = await judgedOf()
  expect(before).toBeGreaterThan(0)
  expect(before).toBeLessThan(50)
  await page.waitForTimeout(3_000)
  expect(await judgedOf()).toBe(before)
  // it stays judged, also for the next one who opens the page
  await page.reload()
  await expect(rule(page, ADVICE)).toContainText(`of ${before} texts right so far, of 50`)
  await expect(rule(page, ADVICE).getByRole('button')).toHaveText(`Go on measuring: ${ADVICE}`)
  await page.waitForTimeout(800)
  await judged(page).getByRole('button', { name: 'Measure the 3 rules that are left' }).click()
  await expect(rule(page, OWN)).toContainText('2 of 2 texts right', { timeout: 60_000 })
  await expect(rule(page, OWN)).toContainText('To say it for sure, 20 texts are needed.')
  await expect(rule(page, ADVICE)).toContainText('49 of 50 texts right')
  await expect(rule(page, RISK)).toContainText(/\d+ of 50 texts right: this model is too weak for this rule/)
  await expect(rule(page, RISK).locator('[data-verdict]')).toHaveAttribute('data-verdict', 'weak')
  await expect(judged(page).getByRole('button', { name: /^Measure again/ })).toHaveCount(5)
  await expect(judged(page).getByRole('button', { name: /that (are|is) left/ })).toHaveCount(0)
  await fits(page)
  await expectAccessible(page)
  await picture(page, 'measured')
  for (const [width, colorScheme] of [[390, 'dark'], [320, 'light']] as const) {
    await page.setViewportSize({ width, height: 900 })
    await page.emulateMedia({ colorScheme })
    await fits(page)
    await expectAccessible(page)
    await picture(page, `measured-${width}`)
  }
  await context.close()
})

test('the model is away, the answer gets lost, the sign-in ends: each is said, and what was judged is kept', async ({ browser, bench }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { recess: ['administrator'], tocsin: ['administrator'] })
  const page = await context.newPage()
  await open(page, bench, 'recess')
  await rule(page, RETURN).getByRole('button').click()
  await expect(judged(page).getByText('The model gives no answer now. What was judged is kept: go on when it is there again.')).toBeVisible({ timeout: 30_000 })
  await hears(page, 'The model gives no answer now.')
  await expect(rule(page, RETURN)).toContainText('Not measured yet')
  await expectAccessible(page)

  await open(page, bench, 'tocsin')
  await page.route('**/rule-measures', (route) => (route.request().method() === 'POST' ? route.abort('connectionreset') : route.continue()))
  await rule(page, RETURN).getByRole('button').click()
  await expect(judged(page).getByText('The Runtime did not answer. What was judged is kept: go on in a moment.')).toBeVisible({ timeout: 30_000 })
  await page.unroute('**/rule-measures')
  // one answer that gets lost is asked for again, and what was judged is not judged twice
  let lost = 0
  await page.route('**/rule-measures', async (route) => {
    if (route.request().method() !== 'POST' || lost++ > 0) return route.fallback()
    await route.fetch()
    await route.abort('connectionreset')
  })
  await rule(page, RIGHTS).getByRole('button').click()
  await expect(rule(page, RIGHTS)).toContainText('49 of 50 texts right', { timeout: 30_000 })
  expect(lost).toBeGreaterThan(1)
  const { rules } = await told(page, bench, 'tocsin', 'rule-measures')
  expect(rules.find((one: { rule: string }) => one.rule === 'refuses-rights').measure.of).toBe(50)
  await page.unroute('**/rule-measures')
  await signInEnds(page)
  await rule(page, RETURN).getByRole('button').click()
  await expect(page.getByText(/sign in/i).first()).toBeVisible()
  await context.close()
})

test('what the rules have found: each with how bad it is and the way to its runs, by severity and time, in both languages', async ({ browser, bench }) => {
  const [first, second] = [await bench.tell('timedRun', { area: 'tribunal', kind: 'letter', ago: 3_600_000, caseKey: 'letter-7' }), await bench.tell('timedRun', { area: 'tribunal', kind: 'letter', ago: 1_800_000, caseKey: 'letter-8' })]
  await bench.tell('foundInText', { area: 'tribunal', run: first.id, rule: 'promises-return', severity: 'critical', says: 'refuse' })
  await bench.tell('foundInText', { area: 'tribunal', run: second.id, rule: 'promises-return', severity: 'critical', says: 'refuse' })
  await bench.tell('foundInText', { area: 'tribunal', run: second.id, rule: OWN, severity: 'medium', says: 'warn' })
  await bench.tell('foundInText', { area: 'tribunal', rule: 'refuses-rights', severity: 'high', says: 'ask', times: 3 })
  for (const [locale, colorScheme, width, said] of [
    ['en-GB', 'light', 1440, { title: 'What the rules have found', runs: 'In 2 runs', texts: '3 texts were not let in', from: 'Severity', ownName: `${OWN}` }],
    ['de-DE', 'dark', 390, { title: 'Was die Regeln gefunden haben', runs: 'In 2 Läufen', texts: '3 Texte wurden nicht eingelassen', from: 'Schwere', ownName: `${OWN}` }],
    ['en-GB', 'dark', 320, { title: 'What the rules have found', runs: 'In 2 runs', texts: '3 texts were not let in', from: 'Severity', ownName: `${OWN}` }],
  ] as const) {
    const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    await bench.signInAs(context, 'Otto', { tribunal: ['operator'] })
    const page = await context.newPage()
    await open(page, bench, 'tribunal', 'problems/rules')
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(said.title)
    const rows = page.locator('[data-found]')
    await expect(rows).toHaveCount(3)
    // the worst first
    expect(await rows.evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.found))).toEqual(['rule/promises-return', 'rule/refuses-rights', `rule/${OWN}`])
    await expect(rows.first()).toContainText(said.runs)
    await expect(rows.nth(1)).toContainText(said.texts)
    await expect(rows.nth(1).getByRole('link')).toHaveCount(0)
    await expect(rows.last()).toContainText(said.ownName)
    await fits(page)
    await expectAccessible(page)
    await picture(page, `found-${locale}-${width}`)
    // the word of a text stands nowhere
    await expect(main(page)).not.toContainText('Not for a list.')
    await page.getByLabel(said.from, { exact: true }).selectOption('high')
    await expect(rows).toHaveCount(2)
    await page.getByLabel(said.from, { exact: true }).selectOption('critical')
    await expect(rows).toHaveCount(1)
    await expect(page).toHaveURL(/from=critical/)
    // the address holds it, and the way back too
    await page.reload()
    await expect(rows).toHaveCount(1)
    await page.goBack()
    await expect(rows).toHaveCount(2)
    if (locale === 'en-GB' && width === 1440) {
      await rows.first().getByRole('link', { name: said.runs }).click()
      await expect(page).toHaveURL(/areas\/tribunal\/runs\?.*rule=rule%2Fpromises-return/)
      await expect(main(page).getByRole('link', { name: 'letter-7' })).toBeVisible()
      await expect(main(page).getByRole('link', { name: 'letter-8' })).toBeVisible()
      await expect(main(page)).toContainText(RETURN)
      await expectAccessible(page)
      await picture(page, 'runs')
      // by a rule that found something in one of them alone
      await open(page, bench, 'tribunal', `runs?last=30d&rule=${encodeURIComponent(`rule/${OWN}`)}`)
      await expect(main(page).getByRole('link', { name: 'letter-8' })).toBeVisible()
      await expect(main(page).getByRole('link', { name: 'letter-7' })).toHaveCount(0)
      await open(page, bench, 'tribunal', 'runs?last=30d&severity=medium')
      await expect(main(page).getByRole('link', { name: 'letter-8' })).toBeVisible()
    }
    await context.close()
  }
})

test('whoever decides about a sentence that is against a rule reads the rule, how bad it is, the sentence and why', async ({ browser, bench }) => {
  const judged = { question: 'promises-return', rule: 'The text promises a return.', sets: ['finance'], severity: 'high', path: '/letter', sentence: 'With this fund you earn 8 percent a year, guaranteed.', words: '8 percent a year, guaranteed' }
  const { id } = await bench.tell('ask', {
    area: 'tribunal', askedBy: 'content-check', actionId: 'send-letter', title: 'Send the letter', amount: null, limits: [], input: { letter: `Dear customer, ${judged.sentence}` },
    checks: [{ check: 'Promises a return', reason: 'It promises a gain for certain.', isAway: false, judged }],
  })
  for (const [locale, colorScheme, width, said] of [
    ['en-GB', 'light', 1440, { against: 'Against the rule “Promises a return”', severity: 'high', set: 'Finance in the EU', why: 'Why the model says so: It promises a gain for certain.' }],
    ['de-DE', 'dark', 390, { against: 'Gegen die Regel „Verspricht einen Ertrag“', severity: 'hoch', set: 'Finanzen in der EU', why: 'Warum das Modell das sagt: It promises a gain for certain.' }],
    ['en-GB', 'dark', 320, { against: 'Against the rule “Promises a return”', severity: 'high', set: 'Finance in the EU', why: 'Why the model says so: It promises a gain for certain.' }],
  ] as const) {
    const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    await bench.signInAs(context, 'Paula', { tribunal: ['approver'] })
    const page = await context.newPage()
    await open(page, bench, 'tribunal', `inbox/${id}`)
    const part = page.locator('[data-rule="promises-return"]')
    await expect(part).toContainText(said.against)
    await expect(part.locator('[data-severity=high]')).toHaveText(said.severity)
    await expect(part.locator('[data-set]')).toHaveText(said.set)
    await expect(part.getByRole('blockquote')).toHaveText(judged.sentence)
    await expect(part.locator('strong')).toHaveText(judged.words)
    await expect(part).toContainText(said.why)
    await fits(page)
    await expectAccessible(page)
    await picture(page, `approval-${locale}-${width}`)
    await context.close()
  }
})

test('the page Problems shows from a severity on, with the worst first, and a note of nothing else', async ({ browser, bench }) => {
  await bench.tell('foundInText', { area: 'recess', rule: 'advises-to-invest', severity: 'high', says: 'refuse' })
  await bench.tell('foundInText', { area: 'recess', rule: 'promises-return', severity: 'critical', says: 'refuse' })
  await bench.tell('foundInText', { area: 'recess', rule: OWN, severity: 'medium', says: 'warn' })
  await bench.tell('foundInText', { area: 'recess', rule: 'refuses-rights', severity: 'low', says: 'note' })
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } })
  await bench.signInAs(context, 'Otto', { recess: ['operator'] })
  const page = await context.newPage()
  await open(page, bench, 'recess', 'problems')
  const noticed = main(page).getByRole('region', { name: 'What the Runtime has noticed' })
  await expect(noticed.getByRole('listitem').filter({ hasText: OWN })).toBeVisible()
  await expect(noticed).not.toContainText(RIGHTS)
  await noticed.getByLabel('Severity', { exact: true }).selectOption('high')
  await expect(noticed.getByRole('listitem').filter({ hasText: OWN })).toHaveCount(0)
  await noticed.getByLabel('Order', { exact: true }).selectOption('worst')
  await expect(noticed.getByRole('listitem').first()).toContainText(RETURN)
  await expect(noticed.getByRole('listitem').nth(1)).toContainText(ADVICE)
  await expect(page).toHaveURL(/from=high.*order=worst/)
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'problems')
  // the rules that were only noted stand with the others in the list of the rules
  await main(page).getByRole('link', { name: 'See what the rules have found' }).click()
  await expect(page.locator('[data-found]')).toHaveCount(4)
  await context.close()
})

test('whoever asked for it is told of a rule that has found something, once for each rule, with the way to it', async ({ browser, bench }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 1280, height: 900 } })
  await bench.signInAs(context, 'Adam', { recess: ['administrator'] }, { email: 'adam-recess@acme.test' })
  const page = await context.newPage()
  await open(page, bench, 'recess', 'alerts')
  await main(page).getByRole('link', { name: 'New alert' }).click()
  const form = main(page).getByRole('region', { name: 'New alert' })
  await form.getByLabel('When', { exact: true }).selectOption({ label: 'A rule finds something in a text' })
  await expect(form.getByLabel('Which rule')).toHaveValue('')
  // the rules of this area stand there by their names, the ready ones and its own
  await expect(form.getByLabel('Which rule').getByRole('option')).toContainText(['Any rule', ADVICE, OWN, RISK, RETURN, RIGHTS])
  await expectAccessible(page)
  await fits(page)
  await picture(page, 'alert')
  await page.waitForTimeout(800)
  await form.getByRole('button', { name: 'Keep', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('We want to know')
  await page.waitForTimeout(800)
  await page.getByRole('dialog').getByRole('button', { name: 'Keep it now' }).click()
  await hears(page, 'The alert is kept')
  const { alerts } = await told(page, bench, 'recess', 'alerts')
  expect(alerts[0].rule.when).toMatchObject({ kind: 'rule_found', from: 'high' })
  await bench.tell('foundInText', { area: 'recess', rule: 'presses-to-decide', severity: 'high', says: 'refuse', times: 2 })
  await bench.tell('foundInText', { area: 'recess', rule: 'legal-advice', severity: 'low', says: 'note' })
  await expect.poll(async () => (await bench.tell('mail', { to: 'adam-recess@acme.test', words: 'Presses to decide at once' }).catch(() => ({ text: '' }))).text, { timeout: 30_000 }).toContain('Presses to decide at once')
  await page.reload()
  const all = main(page).getByRole('region', { name: 'Told in the last 7 days' })
  await expect(all).toContainText('The rule “Presses to decide at once” (high) found something in 2 texts that were not let in')
  await expect(all).not.toContainText('Gives advice of a lawyer')
  await all.getByRole('link', { name: /^The rule “Presses to decide at once”/ }).click()
  await expect(main(page)).toContainText('The rule “Presses to decide at once” (high)')
  await expectAccessible(page)
  await picture(page, 'told')
  await main(page).getByRole('link', { name: 'See what the rules have found' }).click()
  await expect(page).toHaveURL(/areas\/recess\/problems\/rules/)
  await expect(page.locator('[data-found="rule/presses-to-decide"]')).toBeVisible()
  await context.close()
})

test('a thousand rules that have found something: the page is there in less than a second', async ({ browser, bench }) => {
  test.slow()
  for (let i = 0; i < 1000; i += 50) await Promise.all(Array.from({ length: 50 }, (_, n) => bench.tell('foundInText', { area: 'statute', rule: `Rule number ${i + n}`, severity: (['low', 'medium', 'high', 'critical'] as const)[n % 4]!, says: 'note' })))
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Otto', { statute: ['operator'] })
  const page = await context.newPage()
  await open(page, bench, 'statute', 'problems/rules')
  const times: number[] = []
  for (let i = 0; i < 20; i++) {
    const since = Date.now()
    await page.goto(`${bench.address}/areas/statute/problems/rules`)
    await expect(page.locator('[data-found]').first()).toBeVisible()
    times.push(Date.now() - since)
  }
  expect(times.toSorted((a, b) => a - b)[18]!, `ms: ${times.join(' ')}`).toBeLessThan(1000)
  await expect(page.locator('[data-found]').first().locator('[data-severity=critical]')).toBeVisible()
  await context.close()
})

test('without rules in words the page says nothing of them, and nobody reads the lists of another area', async ({ browser, bench }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Otto', { canon: ['operator'] })
  const page = await context.newPage()
  await open(page, bench, 'canon')
  await expect(judged(page)).toHaveCount(0)
  await open(page, bench, 'canon', 'problems/rules')
  await expect(main(page)).toContainText('In this time the rules have found nothing.')
  for (const route of ['rule-finds', 'rule-measures']) expect((await page.request.get(`${bench.address}/api/v1/areas/tribunal/${route}`)).status(), route).toBe(404)
  await context.close()
})
