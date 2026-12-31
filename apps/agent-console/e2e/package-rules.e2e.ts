/** The rules for texts that packages add to those of an area (SAF-1): which package asks for what, and only where that is stricter than the area. */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const AREA = 'priory'
/** The area counts mail addresses in what comes in and hides them from models already, and refuses the worst threats. */
const REFUNDS = {
  data: [{ kinds: ['email', 'passport', 'secret'], then: 'hide' }, { kinds: ['birth_date'], places: ['to_system'], then: 'refuse' }],
  own: [{ name: 'Project names', words: ['Kingfisher'], places: ['to_model', 'to_system'], then: 'ask' }],
  topics: [{ name: 'Legal advice', about: 'Whether somebody has a right, or how a lawsuit would end.', then: 'approval' }],
  harm: [{ kinds: ['hate', 'threats'], level: 'medium', places: ['input'], then: 'refuse' }, { kinds: ['sexual'], places: ['input'], then: 'ask' }],
  orders_wait: true,
}
const LONG = `<b>${'Donaudampfschifffahrt'.repeat(5)}</b> مراجعة`

const picture = async (of: Locator, name: string): Promise<void> => {
  if (process.env.PICTURES) await of.screenshot({ path: `${process.env.PICTURES}/package-${name}.png` })
}
const section = (page: Page): Locator => page.getByRole('region', { name: /^(What packages add|Was Pakete zusätzlich verlangen)$/ })
const open = (page: Page, bench: Bench) => page.goto(`${bench.address}/areas/${AREA}/overview`)
/** Each line of a package as `what | where | what happens`. */
const linesIn = (card: Locator): Promise<string[]> =>
  card.locator('dl > div').evaluateAll((lines) => lines.map((line) => [...line.children].map((cell) => (cell as HTMLElement).innerText.replaceAll('\n', ' ').trim()).join(' | ')))
const withContent = (context: BrowserContext, change: (content: any) => object) =>
  context.route(`**/api/v1/areas/${AREA}`, async (route) => {
    const answer = await route.fetch()
    const area = await answer.json()
    return route.fulfill({ response: answer, json: { ...area, content: { ...area.content, ...change(area.content) } } })
  })

const WORDS = {
  'en-GB': {
    about: 'A package can ask for more than this area does, never for less.', from: 'From the package Refunds, version 1.0.',
    lines: [
      'Dates of birth | What goes out | Refused',
      'Email addresses | What comes in, Documents, systems, What goes out | Hidden',
      'Passport numbers | All texts | Hidden',
      'Project names (2) Words or a pattern of this package | What models read, What goes out | A person decides',
      'Legal advice Whether somebody has a right, or how a lawsuit would end. | What goes out | The next change of this run waits for a person',
      'Sexual content | What comes in | A person decides',
      'Hate, Threats: from “medium” | What comes in | Refused',
      'Text that gives orders to a model, and what is hidden in a text | All texts | The next change of this run waits for a person',
    ],
  },
  'de-DE': {
    about: 'Ein Paket kann mehr verlangen als dieser Bereich, nie weniger.', from: 'Aus dem Paket Refunds, Version 1.0.',
    lines: [
      'Geburtsdaten | Was hinausgeht | Abgelehnt',
      'E-Mail-Adressen | Was hereinkommt, Dokumente, Systeme und Was hinausgeht | Verborgen',
      'Passnummern | Alle Texte | Verborgen',
      'Project names (2) Wörter oder ein Muster dieses Pakets | Was Modelle lesen, Was hinausgeht | Eine Person entscheidet',
      'Legal advice Whether somebody has a right, or how a lawsuit would end. | Was hinausgeht | Die nächste Änderung dieses Laufs wartet auf eine Person',
      'Sexuelle Inhalte | Was hereinkommt | Eine Person entscheidet',
      'Hass, Drohungen: ab „mittel“ | Was hereinkommt | Abgelehnt',
      'Text, der einem Modell Anweisungen gibt, und was in einem Text versteckt ist | Alle Texte | Die nächste Änderung dieses Laufs wartet auf eine Person',
    ],
  },
} as const

test('without such a package the page says nothing of it, also when one asks only for what the area does already', async ({ browser, bench }) => {
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { [AREA]: ['auditor'] })
  const page = await context.newPage()
  await bench.tell('packageRules', { area: AREA, name: 'nothing-more', title: 'Nothing more', rules: { data: [{ kinds: ['card'], then: 'hide' }, { kinds: ['email'], places: ['to_model'], then: 'note' }] } })
  await open(page, bench)
  await expect(page.getByRole('heading', { name: 'Nobody looks for this' })).toBeVisible()
  await expect(section(page)).toHaveCount(0)
  await context.close()
})

for (const [locale, words] of Object.entries(WORDS)) {
  test(`whoever has a role in the area reads what each package adds, and where it comes from: ${locale}`, async ({ browser, bench }) => {
    await bench.tell('packageRules', { area: AREA, name: 'refunds', title: 'Refunds', rules: REFUNDS })
    await bench.tell('packageRules', { area: AREA, name: 'long-name', title: LONG, rules: { data: [{ kinds: ['ip_address'], then: 'note' }] } })
    for (const [role, colorScheme, width] of [['auditor', 'light', 1440], ['operator', 'dark', 390], ['administrator', 'light', 320], ['operator', 'light', 820]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      await bench.signInAs(context, 'Ada', { [AREA]: [role] })
      const page = await context.newPage()
      await open(page, bench)
      const adds = section(page)
      await expect(adds).toContainText(words.about)
      const card = adds.getByRole('region', { name: words.from })
      await expect(card).toBeVisible()
      expect(await linesIn(card)).toEqual([...words.lines])
      // what a package writes is only ever text
      await expect(adds.getByRole('region', { name: LONG })).toBeVisible()
      await expect(adds.locator('b')).toHaveCount(0)
      await fits(page)
      await expectAccessible(page)
      await picture(adds, `${locale}-${width}`)
      await context.close()
    }
  })
}

test('a package whose runs wait says why, and files that cannot be read are no empty list', async ({ browser, bench }) => {
  await bench.tell('packageRules', { area: AREA, name: 'refunds', title: 'Refunds', rules: REFUNDS })
  const context = await browser.newContext({ reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { [AREA]: ['operator'] })
  const page = await context.newPage()
  await withContent(context, ({ packages }) => ({ packages: packages.map((one: { name: string }) => ({ ...one, waits: one.name === 'refunds' ? 'too_little_memory' : null })) }))
  await open(page, bench)
  await expect(section(page).getByRole('region', { name: 'Refunds' })).toContainText('The runs of this package take nothing in now')
  await expect(section(page).getByText('The runs of this package take nothing in now')).toHaveCount(1)
  await expectAccessible(page)
  await context.unrouteAll()
  await withContent(context, () => ({ packages: null }))
  await open(page, bench)
  await expect(section(page)).toContainText('What packages ask for cannot be read now')
  await expect(section(page).locator('dl')).toHaveCount(0)
  await expectAccessible(page)
  await context.close()
})

const LIST = { topics: [{ name: 'Parcels', about: 'Where a parcel is, and when it comes.', examples: ['Where is it?'] }, { name: LONG, about: LONG, examples: [] }], sure: 'strict', several: 'refuse', then: 'say', says: { any: 'I help with parcels.' }, away: 'wait' }
const FITS = {
  'en-GB': { title: 'Topics of the agents here', sense: 'Texts without sense', parts: ['A text has to fit each of these lists.', 'The search by meaning says what a text is about.', 'It says: “I help with parcels.”', 'very sure'], lines: ['Its agents speak about these topics alone: Bills', 'Random letters'], at: 'What comes to an agent', least: 'from 95% sure' },
  'de-DE': { title: 'Themen der Agenten hier', sense: 'Texte ohne Sinn', parts: ['Ein Text muss zu jeder dieser Listen passen.', 'Die Suche nach der Bedeutung sagt', 'Es heißt dann: „I help with parcels.“', 'sehr sicher'], lines: ['Seine Agenten sprechen nur über diese Themen: Bills', 'Zufällige Buchstaben'], at: 'Was zu einem Agenten kommt', least: 'ab 95' },
} as const
for (const [locale, words] of Object.entries(FITS)) {
  test(`what agents speak about, and texts without sense, of the organisation, the area and a package (GRD-5): ${locale}`, async ({ browser, bench }) => {
    await bench.tell('packageRules', { area: AREA, name: 'refunds', title: 'Refunds', rules: REFUNDS })
    for (const [colorScheme, width] of [['light', 1440], ['dark', 390], ['light', 320]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      await bench.signInAs(context, 'Ada', { [AREA]: ['auditor'] })
      const page = await context.newPage()
      await open(page, bench)
      await expect(section(page)).toBeVisible()
      await expect(page.getByRole('region', { name: words.title })).toHaveCount(0)
      const sense = { least: '0.95', then: 'refuse', says: null }
      const bills = { ...LIST, topics: [{ name: 'Bills', about: 'What a bill says.', examples: [] }] }
      await withContent(context, ({ packages }) => ({
        onlyTopics: [LIST, bills], sense, topicsBy: 'meaning', organization: { name: 'Acme', number: 3, from: ['onlyTopics.0'], harm: null, leftOut: { readable: [], shownToPeople: [] } },
        packages: packages.map((one: { name: string }) => (one.name === 'refunds' ? { ...one, data: [], own: [], topics: [], harm: [], ordersWait: false, onlyTopics: [bills], sense } : one)),
      }))
      await open(page, bench)
      const topics = page.getByRole('region', { name: words.title })
      for (const part of words.parts) await expect(topics).toContainText(part)
      // only the first list is of the organisation
      await expect(topics.locator('dl')).toHaveCount(2)
      await expect(topics.locator('dl').first().locator('span')).toHaveCount(1)
      await expect(topics.locator('dl').nth(1).locator('span')).toHaveCount(0)
      await expect(topics.locator('b')).toHaveCount(0)
      await expect(page.getByRole('region', { name: words.sense })).toContainText(words.least)
      const lines = await linesIn(section(page).getByRole('region', { name: /Refunds/ }))
      expect(lines).toHaveLength(2)
      for (const [index, line] of words.lines.entries()) for (const part of [line, words.at]) expect(lines[index]).toContain(part)
      await fits(page)
      await expectAccessible(page)
      await picture(topics, `topics-${locale}-${width}`)
      await context.close()
    }
  })
}
