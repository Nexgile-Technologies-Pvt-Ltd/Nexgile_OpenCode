/** The rules of the whole organisation (SAF-1): which lines of an area come from them, the version that holds, and how somebody who administers every area takes one. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { saidIn } from './support/said.ts'

const AREA = 'assembly'
const RULES = {
  content: {
    places: { input: { birth_date: 'hide', email: 'note' }, to_model: { birth_date: 'hide' } },
    shownToPeople: [],
    own: [{ name: 'Project names', words: ['Kingfisher'], then: 'ask' }],
    topics: [{ name: 'Takeovers', about: 'Buying another company, or being bought', then: 'refuse' }],
    harm: { places: { input: { threats: { medium: 'refuse' } } } },
    sources: { least: '0.9', below: 'try_again' },
  },
  checks: { 'export-control': { places: ['to_system'], away: 'stop' }, 'azure-content-safety': { places: ['input'] }, 'model-armor': { places: ['input'] } },
  models: { names: ['made-up*'], labels: ['eu'] },
  memory: { services: ['agentcore', 'vertex'] },
  outside: { places: ['e2b'] },
  clouds: { services: ['azure-content-safety', 'model-armor'] },
}
const picture = async (page: Page, name: string, of: Page | Locator = page): Promise<void> => {
  if (process.env.PICTURES) await of.screenshot({ path: `${process.env.PICTURES}/rules-${name}.png`, ...(of === page && { fullPage: true }) })
}
const card = (page: Page): Locator => page.getByRole('region', { name: /^(Rules of the organization|Regeln der Organisation)$/ })
const open = async (page: Page, bench: Bench, area = AREA): Promise<Locator> => {
  await page.goto(`${bench.address}/areas/${area}/overview`)
  await expect(card(page).getByRole('paragraph').first()).toBeVisible()
  // a button takes no press in the first moment of a page (`settled`)
  await page.waitForTimeout(800)
  return card(page)
}
const everywhere = async (bench: Bench, context: BrowserContext, name = 'Olivia'): Promise<void> => {
  const { areas } = await bench.tell('rules', { number: 1, rules: {} })
  await bench.signInAs(context, name, Object.fromEntries(areas.map((area: string) => [area, ['administrator']])))
}
/** As if this Runtime were connected with Studio: no Studio is here. Its real link is tested in `organization-rules.integration.ts` of the Runtime. */
const withStudio = (context: BrowserContext, more: object = {}) =>
  context.route('**/organization-rules', async (route) => {
    const answer = await route.fetch()
    return route.fulfill({ response: answer, json: { ...(await answer.json()), studio: { organization: 'Acme' }, ...more } })
  })
test.afterEach(({ bench }) => bench.tell('endRules'))

const WORDS = {
  'en-GB': {
    holds: 'Version 8 of Acme holds in every area of this Runtime', approved: 'Written by adam@acme.test. Approved by olivia@acme.test on', reason: 'Reason: “Dates of birth stay out”', through: 'Otto did it at the server.',
    models: 'Models that may be asked: made-up*. Only connections to models with the label eu.', memory: 'What agents remember may leave this network only to Bedrock AgentCore and Vertex AI Memory Bank.', outside: 'Code and browsers of agents may run outside of this network only at E2B.', clouds: 'Only these services of clouds may check texts: Azure AI Content Safety and Google Model Armor.', who: 'Only a person who administers every area of this Runtime can change something here.',
    notHeld: ['checks.model-armor: the settings file names no server for this check.', 'content.topics: this area has no model that looks for topics.'], mark: 'Organization',
    above: 'Rules of Acme, version 8, hold here too', harm: 'Threats: ', birth: 'Hidden also from the people who decide, because the organization says so: dates of birth',
    sources: /^Sources of answers Organization$/, asks: 'At least 90% of the sentences of each answer need a source. With fewer, the agent answers once more, and then a person decides.',
  },
  'de-DE': {
    holds: 'Version 8 von Acme gilt in jedem Bereich dieser Runtime', approved: 'Geschrieben von adam@acme.test. Freigegeben von olivia@acme.test am', reason: 'Grund: „Dates of birth stay out“', through: 'Otto hat es am Server getan.',
    models: 'Modelle, die gefragt werden dürfen: made-up*. Nur Verbindungen zu Modellen mit dem Merkmal eu.', memory: 'Was Agenten sich merken, darf dieses Netz nur zu Bedrock AgentCore und Vertex AI Memory Bank verlassen.', outside: 'Code und Browser von Agenten dürfen außerhalb dieses Netzes nur bei E2B laufen.', clouds: 'Nur diese Dienste von Clouds dürfen Texte prüfen: Azure AI Content Safety und Google Model Armor.', who: 'Hier kann nur jemand etwas ändern, der jeden Bereich dieser Runtime verwaltet.',
    notHeld: ['checks.model-armor: die Einstellungsdatei nennt keinen Server für diese Prüfung.', 'content.topics: dieser Bereich hat kein Modell, das nach Themen sucht.'], mark: 'Organisation',
    above: 'Auch die Regeln von Acme, Version 8, gelten hier', harm: 'Drohungen: ', birth: 'Auch für die Personen verborgen, die entscheiden, weil die Organisation es so will: Geburtsdaten',
    sources: /^Quellen der Antworten Organisation$/, asks: 'Mindestens 90\u00a0% der Sätze jeder Antwort brauchen eine Quelle. Sind es weniger, antwortet der Agent noch einmal, und dann entscheidet eine Person.',
  },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`whoever only reads sees the version, what of it does not hold, and which lines come from it: ${locale}`, async ({ browser, bench }) => {
    await bench.tell('rules', { number: 8, rules: RULES, reason: 'Dates of birth stay out', isTaken: true })
    for (const [role, colorScheme, width] of [['auditor', 'light', 1440], ['operator', 'dark', 390], ['administrator', 'light', 320]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      await bench.signInAs(context, 'Ada', { [AREA]: [role] })
      const page = await context.newPage()
      const rules = await open(page, bench)
      for (const said of [words.holds, words.approved, words.reason, words.through, words.models, words.memory, words.outside, words.clouds, words.who]) await expect(rules).toContainText(said)
      await expect(rules.getByRole('listitem')).toHaveText([...words.notHeld])
      await expect(rules.locator('button, input')).toHaveCount(0)
      const main = page.getByRole('main')
      await expect(main).toContainText(words.above)
      await expect(main).toContainText(words.birth)
      await expect(main).toContainText(words.harm)
      await expect(main.getByRole('heading', { name: words.sources })).toBeVisible()
      await expect(main).toContainText(words.asks)
      // above the lines, dates of birth, an own word, a topic, the harmful content, the sources, and two checks that the area does not ask itself
      const marks = main.getByText(words.mark, { exact: true })
      await expect(marks).toHaveCount(8)
      await expect(main.locator('dt', { hasText: 'Project names' })).toHaveText(['Project names ' + words.mark, 'Project names (2) '])
      await expect(main.locator('dt', { hasText: 'Takeovers' })).toContainText(words.mark)
      await expect(main.locator('dt, label', { hasText: 'Export control' })).toContainText(words.mark)
      await fits(page)
      await expectAccessible(page)
      await picture(page, `read-${locale}-${width}`)
      await context.close()
    }
  })
}

test('a service of a cloud that the organization does not name is off, and nobody can switch it on or send it a text', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { floodgate: ['administrator'] })
  await bench.tell('settings', { area: 'floodgate', by: 'person-1', changes: [{ name: 'checks', value: { personal: { places: ['input'], away: 'stop', found: 'ask' } }, reason: 'For a test' }] })
  await bench.tell('rules', { number: 8, rules: RULES, isTaken: true })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/floodgate/overview`)
  const clouds = page.getByRole('region', { name: 'Check of your cloud' })
  const [personal, amazon] = ['Azure AI Language', 'Amazon Bedrock Guardrails'].map((name) => clouds.getByRole('listitem').filter({ hasText: name })) as [Locator, Locator]
  // what the area has chosen stays, to be taken out or to hold again
  await expect(personal.getByRole('switch')).toBeChecked()
  await expect(personal.getByRole('switch')).toBeEnabled()
  await expect(amazon.getByRole('switch')).toBeDisabled()
  for (const line of [personal, amazon]) await expect(line).toContainText('The rules of the organization let no text go to this service, so it is not asked.')
  await clouds.getByText('Where they are asked, and a test').click()
  await clouds.getByRole('button', { name: 'Compare “Azure AI Language” with the check of the Runtime' }).click()
  await expect(clouds.getByRole('alert')).toContainText('Nothing was sent to it. The rules of the organization name the services of clouds that may check texts, and this one is not among them.')
  await expectAccessible(page)
  await picture(page, 'forbidden-cloud', clouds)
  await bench.tell('endRules')
  await page.reload()
  await expect(personal).not.toContainText('The rules of the organization')
  await expect(amazon.getByRole('switch')).toBeEnabled()
  await context.close()
})

test('in an area without the page of the rules they hold all the same, and the lines say so', async ({ browser, bench }) => {
  await bench.asWritten('parish')
  await bench.tell('rules', { number: 8, rules: RULES, isTaken: true })
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { parish: ['auditor'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/parish/overview`)
  const main = page.getByRole('main')
  await expect(main).toContainText('Rules of Acme, version 8, hold here too')
  // this area does not have the part that would hold the sentences against their sources, so it promises nothing
  await expect(main).not.toContainText('Sources of answers')
  await expect(card(page)).toHaveCount(0)
  expect((await page.request.get(`${bench.address}/api/v1/areas/parish/organization-rules`)).status()).toBe(404)
  await bench.tell('endRules')
  await page.reload()
  await expect(main).toContainText('Personal data')
  await expect(main).not.toContainText('hold here too')
  await expect(main.getByText('Organization', { exact: true })).toHaveCount(0)
  await context.close()
})

test('who administers every area takes a version from its signed file, and a wrong one says why', async ({ browser, bench }) => {
  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, reducedMotion: 'reduce' })
  await everywhere(bench, context)
  const page = await context.newPage()
  const rules = await open(page, bench)
  await expect(rules).toContainText('No rules of an organization hold here. Each area has only its own.')
  await expect(rules).toContainText('This Runtime has no connection to Studio.')
  await expectAccessible(page)
  const take = async (name: string, buffer: Buffer): Promise<void> => {
    await rules.getByLabel('Signed file').setInputFiles({ name, mimeType: 'application/json', buffer })
    await rules.getByRole('button', { name: 'Take this version' }).click()
  }
  const file = async (number: number, of: object = RULES) => Buffer.from((await bench.tell('rules', { number, rules: of })).file, 'base64')
  await rules.getByRole('button', { name: 'Take this version' }).click()
  await expect(rules.getByRole('alert')).toHaveText('Choose a file first.')
  await expectAccessible(page)
  await take('empty.json', Buffer.alloc(0))
  await expect(rules.getByRole('alert')).toHaveText('This file is empty.')
  await take('holiday.json', Buffer.from('{"what":"else"}'))
  await expect(rules.getByRole('alert')).toContainText('The file holds no version of the rules of an organization, or it is damaged.')
  const eight = await file(8)
  const changed = JSON.parse(eight.toString()) as { payload: string }
  changed.payload = Buffer.from(Buffer.from(changed.payload, 'base64').toString().replace('"hide"', '"note"')).toString('base64')
  await take('changed.json', Buffer.from(JSON.stringify(changed)))
  await expect(rules.getByRole('alert')).toContainText('The signature does not fit the file.')
  await expect(rules).toContainText('No rules of an organization hold here.')
  await take('version-8.json', eight)
  await expect(saidIn(rules)).toHaveText(['Version 8 holds in every area now.'])
  await expect(rules).toContainText('Version 8 of Acme holds in every area of this Runtime')
  await expect(rules).toContainText('Olivia did it on this page.')
  // the lines below know it at once
  await expect(page.getByRole('main')).toContainText('Rules of Acme, version 8, hold here too')
  await expectAccessible(page)
  await picture(page, 'taken')
  await take('version-7.json', await file(7))
  await expect(rules.getByRole('alert')).toContainText('This version, or a newer one, holds here already.')
  await expect(saidIn(rules)).toHaveCount(0)
  await take('version-9.json', await file(9, {}))
  await expect(saidIn(rules)).toHaveText(['Version 9 holds in every area now.'])
  await expect(page.getByRole('main').getByText('Organization', { exact: true })).toHaveCount(1)
  await context.close()
})

test('whether versions of Studio come in: yes and no, each with a reason, with the keyboard and on a telephone', async ({ browser, bench }) => {
  for (const viewport of [{ width: 1280, height: 900 }, { width: 390, height: 800 }]) {
    await bench.tell('endRules')
    const context = await browser.newContext({ viewport, reducedMotion: 'reduce' })
    await everywhere(bench, context)
    await withStudio(context)
    const page = await context.newPage()
    const rules = await open(page, bench)
    await rules.getByRole('button', { name: 'Take the rules from Studio', exact: true }).press('Enter')
    const dialog = page.getByRole('dialog')
    await expect(dialog).toContainText('Each version that a second person approves in Studio then holds in every area of this Runtime')
    await expectAccessible(page)
    await picture(page, `take-${viewport.width}`)
    await dialog.getByRole('textbox').fill('We follow the organization 🧾')
    await dialog.getByRole('button', { name: 'Take them from now on' }).press('Enter')
    await expect(rules).toContainText('What Acme approves in Studio holds here within a minute.')
    await expect(rules).toContainText('Reason: “We follow the organization 🧾”')
    await expect(rules.getByRole('button', { name: 'Take the rules from Studio', exact: true })).toHaveCount(0)
    await fits(page)
    await rules.getByRole('button', { name: 'Do not take the rules from Studio' }).click()
    await dialog.getByRole('textbox').fill('We look at them first')
    await dialog.getByRole('button', { name: 'Do not take them' }).click()
    await expect(rules).toContainText('What Acme approves in Studio does not come in by itself.')
    await expectAccessible(page)
    await context.close()
  }
})

test('a version that waits, one that was refused, and a settings file that decides: each says what to do', async ({ browser, bench }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { [AREA]: ['administrator'] })
  const page = await context.newPage()
  const says = { undecided: 'It holds here as soon as somebody says yes to the rules from Studio.', away: 'The Runtime asks again by itself.', unknown_key: 'Whoever looks after the Runtime adds it under “releases.keys”.', something_new: 'It could not be taken: something_new' }
  for (const [problem, words] of Object.entries(says)) {
    await context.unroute('**/organization-rules')
    await withStudio(context, { takes: problem === 'undecided' ? null : true, offered: { number: 9, problem } })
    const rules = await open(page, bench)
    await expect(rules).toContainText('Studio has version 9')
    await expect(rules).toContainText(words)
    // no role in the other areas
    await expect(rules.getByRole('button')).toHaveCount(0)
    await expectAccessible(page)
  }
  await context.unroute('**/organization-rules')
  await withStudio(context, { takes: false, isLocked: true, mayDecide: true })
  const rules = await open(page, bench)
  await expect(rules).toContainText('The settings file of this installation decides this.')
  await expect(rules.getByRole('button', { name: 'the rules from Studio' })).toHaveCount(0)
  await expect(rules.getByRole('button', { name: 'Take this version' })).toBeVisible()
  await context.close()
})

test('where agents may remember: the page says beside each service that the organisation forbids it, and what is connected stops', async ({ browser, bench, context }) => {
  const area = 'lychgate'
  const at = `${bench.address}/api/v1/areas/${area}/memory-service`
  const connect = async () => {
    const { key: _key, texts: _texts, ...setting } = await bench.tell('memoryCloud', { kind: 'vertex', fault: 'none' })
    const { offers } = (await (await context.request.get(at)).json()) as { offers: Array<{ id: string; change: number | null }> }
    return context.request.put(`${at}/vertex`, { headers: { origin: new URL(bench.address).origin }, data: { ...setting, replaces: offers.find(({ id }) => id === 'vertex')!.change, reason: 'We keep the memory of all agents there.' } })
  }
  await bench.signInAs(context, 'Adam', { [area]: ['administrator', 'operator'] })
  expect((await connect()).status()).toBe(200)
  await bench.tell('rules', { number: 8, rules: { memory: { services: [] } }, reason: 'It stays with us', isTaken: true })
  for (const [locale, colorScheme, width, stopped, forbidden] of [
    ['en-GB', 'light', 1280, 'The rules of the organization do not allow Vertex AI Memory Bank any more. No more texts go there, and no agent reads there.', 'The rules of the organization do not allow this service. Nobody can connect it here.'],
    ['de-DE', 'dark', 390, 'Die Regeln der Organisation erlauben Vertex AI Memory Bank nicht mehr. Es gehen keine Texte mehr dorthin, und kein Agent liest dort.', 'Die Regeln der Organisation erlauben diesen Dienst nicht. Niemand kann ihn hier verbinden.'],
  ] as const) {
    const other = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
    await bench.signInAs(other, 'Adam', { [area]: ['administrator', 'operator'] })
    const page = await other.newPage()
    await page.goto(`${bench.address}/areas/${area}/memory/where?service=agentcore`)
    const main = page.getByRole('main')
    await expect(main).toContainText(stopped)
    await expect(main).toContainText(forbidden)
    await expect(main.getByRole('button', { name: /AgentCore/ })).toHaveCount(0)
    // no key would help, and the page does not ask for one
    await expect(main.getByRole('button', { name: /key|Schlüssel/ })).toHaveCount(0)
    await expect(main).not.toContainText(/key is missing|Schlüssel fehlt/)
    await fits(page)
    await expectAccessible(page)
    await picture(page, `memory-${locale}`)
    await other.close()
  }
  expect((await connect()).status()).not.toBe(200)
  // what stands there can still be brought back
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/memory/where`)
  await page.waitForTimeout(750)
  await page.getByRole('button', { name: 'Bring it back', exact: true }).click()
  await page.getByRole('dialog').getByLabel('Reason, for the record').fill('The organization wants it so.')
  await page.getByRole('dialog').getByRole('button', { name: 'Bring it back', exact: true }).click()
  await expect(page.getByRole('main')).not.toContainText('No more texts go there', { timeout: 15_000 })
})
