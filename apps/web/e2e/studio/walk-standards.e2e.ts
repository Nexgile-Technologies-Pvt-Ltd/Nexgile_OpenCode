/**
 * The walk through the rules for standards (GRD-1, #2179), with Studio, two real Runtimes and four people:
 *
 * - Olivia switches SOC 2, ISO 27001 and PCI DSS on, Adam approves them, and both Runtimes have them.
 * - Ten letters with the numbers of made-up cards and made-up names: they are found, no model reads them, and they stand nowhere in the database.
 * - What is missing, and five things that somebody repairs: two in the settings file, two on pages of the Console, one answer. The page of Studio hears of each.
 * - The report for a time proves it with the runs, and the auditor goes from it to the evidence in the Console.
 *
 * The company is made by support/company.ts. With `ROUND=2` everything has other values.
 */
import { readFile } from 'node:fs/promises'
import type { Browser, Locator, Page } from '@playwright/test'
import { asksPerson, dayAfter, findLawSet, type WrittenRules } from '@nexgile/agent-spec/content-rules'
import { StudioRulesPeriod } from '@nexgile/platform-client'
import { savedAt } from '../support/downloads.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, signInAs, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { ADMIN, AUDITOR, EDITOR, FINANCE, foundCompany, openConsole, releaseBuild, tokenOf, type Company, type Place } from './support/company.ts'
import { approveRules, askForRules, rulesNow, rulesPath, writeRules } from './support/content-rules.ts'
import { longAgo } from './support/days.ts'
import { as as withRequest } from './support/releases.ts'
import { leaveStudio, openStudio, setGaps } from './support/studio.ts'
import { whereTheyStand } from './support/where-words-stand.ts'

const GROUPS = ['org', 'obs', 'opn', 'saf', 'lib', 'qua'] as const
const STANDARDS = ['soc2', 'iso-27001', 'pci-dss'] as const
const SOON = { timeout: 60_000 }

/** What a card looks like in a letter, and which name stands beside it. None of these belongs to anybody. */
const ROUNDS = [
  {
    names: ['Jonas Weber', 'Clara Petersen'], amount: 40, idle: 15, session: 8, days: 400, answer: 'The contract stands in folder 12.',
    cards: ['4111 1111 1111 1111', '4111111111111111', '4111-1111-1111-1111', '5555 5555 5555 4444', '5105105105105100', '3782 822463 10005', '371449635398431', '6011 1111 1111 1117', '3530 1113 3330 0000', '4012888888881881'],
  },
  {
    names: ['Aylin Demir', 'Söhnke Ölßner'], amount: 21, idle: 10, session: 4, days: 730, answer: 'Unterschrieben am 3. März, <b>Ordner 9</b> 🔒',
    cards: ['5200 8282 8282 8210', '6011000990139424', '3566-0020-2036-0505', '4242 4242 4242 4242', '378282246310005', '30569309025904', '6200 0000 0000 0005', '2223 0031 2200 3222', '4000056655665556', '3056 9300 0902 0004'],
  },
] as const
const ROUND = ROUNDS[process.env.ROUND === '2' ? 1 : 0]
const ANSWERED = 'All questions are answered.'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes switches, which the staging run may not')
  await openStudio(page.request, org)
  for (const group of GROUPS) await setGaps(page.request, org, group, true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  for (const group of GROUPS) await setGaps(page.request, org, group, false)
  await leaveStudio(page, org)
})

const shot = (page: Page, name: string) => page.screenshot({ path: test.info().outputPath(`${name}.png`), fullPage: true })
const main = (page: Page) => page.getByRole('main')
const dialog = (page: Page) => page.getByRole('dialog')
const ready = (page: Page) => expect(page.locator('[data-content-rules][data-ready]:not([data-saving])')).toBeVisible()
const line = (page: Page, rule: string) => page.locator(`[data-laws-rule="${rule}"]`)
/** The Console takes no press in the first moment of a button, which can be the second one of a double click before it. */
const pressUntil = (button: Locator, worked: () => Promise<void>) => expect(async () => {
  if (await button.isVisible()) await button.click()
  await worked()
}).toPass({ timeout: 30_000 })
const digits = (card: string) => card.replaceAll(/\D/g, '')
const consoleOf = async (browser: Browser, place: Place, email: string): Promise<Page> => {
  const page = await openConsole(browser, place, email)
  page.setDefaultTimeout(30_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  return page
}

test('three standards from the switch to the report: cards that nobody keeps, five repairs, and the runs that prove it', async ({ page, org, addMember, browser, consoleGuard, requestGuard }) => {
  test.setTimeout(900_000)
  page.setDefaultTimeout(30_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  consoleGuard.allow(/status of 40[34]/)
  const people = {
    eddie: await addMember(org, EDITOR, 'editor'), mia: await addMember(org, FINANCE, 'editor'),
    adam: await addMember(org, ADMIN, 'admin'), victor: await addMember(org, AUDITOR, 'viewer'),
  }
  let company: Company | null = null
  try {
    company = await foundCompany(page, org, people)
    const { kiel, austin } = company
    const both = [kiel, austin]
    await withRequest(FINANCE, async (mia) => releaseBuild(page, org, company!, { token: await tokenOf(mia, org, 'Build server'), version: '1.1.0', number: 411, message: 'Limit of a refund', base: 1 }))
    await Promise.all(both.map((place) => place.tell('install', { package: 'refund' })))
    const missing = (rule: string) => line(page, rule)

    await test.step('Olivia switches three standards on, and Adam approves them', async () => {
      await page.goto(rulesPath(org, '?view=sets'))
      await ready(page)
      for (const id of STANDARDS) {
        await page.locator(`[data-law="${id}"]`).getByRole('switch').click()
        await dialog(page).locator('[data-rules-set-turn="on"]').click()
        await expect(dialog(page)).toHaveCount(0)
        await expect(page.locator(`[data-law="${id}"]`)).toHaveAttribute('data-on', 'true')
        await ready(page)
      }
      await askForRules(page.request, org, 'For the audit.')
      await withRequest(ADMIN, (adam) => approveRules(adam, org))
      await page.goto(rulesPath(org))
      await expect(page.locator('[data-rules-badge="good"]')).toHaveText('Version 2 works everywhere', { timeout: 90_000 })
    })

    await test.step('Ten letters with cards and names: no model reads them, and nothing keeps them', async () => {
      await Promise.all(both.map((place) => place.tell('heard')))
      const runs = await Promise.all(ROUND.cards.map((card, i) => both[i % 2]!.tell<{ runId: string; state: string }>('letter', {
        amount: `${ROUND.amount + i}.00`, invoice: `inv-${1001 + i}`, words: `My card is ${card}, valid until 12/29. ${ROUND.names[i % 2]!}`,
      })))
      expect(runs.map(({ state }) => state).filter((state) => state === 'failed' || state === 'canceled')).toEqual([])
      const heard = JSON.stringify(await Promise.all(both.map((place) => place.tell('heard'))))
      expect(heard).toContain('My card is [')
      for (const card of ROUND.cards) {
        for (const written of new Set([card, digits(card)])) {
          expect(heard, `a model read ${written}`).not.toContain(written)
          for (const place of both) expect(await place.tell('find', { word: written }), `${place.area} keeps ${written}`).toEqual([])
        }
      }
      for (const name of ROUND.names) expect(heard, `a model read ${name}`).not.toContain(name)
      const victor = await consoleOf(browser, kiel, AUDITOR)
      await victor.goto(`${kiel.address}/areas/kiel/runs/${runs[0]!.runId}`)
      await expect(main(victor)).toContainText('My card is')
      await expect(main(victor)).not.toContainText(ROUND.cards[0]!)
      await shot(victor, '1-the-case')
      await victor.context().close()
    })

    await test.step('Nobody has told how the settings stand: the page says which part is off, and Adam turns it on in the Console', async () => {
      await page.goto(rulesPath(org, '?view=sets&set=soc2'))
      await expect(missing('idle-minutes')).toHaveAttribute('data-state', 'not_known', SOON)
      await missing('idle-minutes').locator('[data-rule-step="repair"]').click()
      await expect(dialog(page).locator('[data-set-how="areaNotTold"]')).toContainText('the part “Rules of the organization”')
      await page.keyboard.press('Escape')
      for (const place of both) {
        const adam = await consoleOf(browser, place, ADMIN)
        await adam.goto(`${place.address}/areas/${place.area}/new-parts`)
        await main(adam).getByRole('button', { name: 'Turn on … Rules of the organization' }).click()
        await dialog(adam).getByLabel('Why? It goes into the record.').fill('For the audit')
        await dialog(adam).getByRole('button', { name: 'Turn it on' }).click()
        await expect(dialog(adam)).toHaveCount(0)
        await adam.context().close()
      }
      await expect(missing('idle-minutes')).toHaveAttribute('data-state', 'not_kept', SOON)
      // both have told everything
      await expect(page.locator('[data-laws-rule][data-state="not_known"]')).toHaveCount(0, SOON)
    })

    await test.step('What is missing, and who has to do it', async () => {
      for (const rule of ['idle-minutes', 'alerts', 'budgets', 'network-limited', 'providers']) await expect(missing(rule)).toBeVisible(SOON)
      await expectNoSeriousViolations(page)
      await shot(page, '2-missing')
    })
    const kept = async () => Number(await page.locator('[data-law="soc2"]').getAttribute('data-kept'))
    const before = await kept()

    await test.step('1 and 2: the settings file of both Runtimes', async () => {
      const lists: Record<string, string> = {}
      for (const place of both) {
        const { settingsFile } = await place.tell<{ settingsFile: string }>('settingsFile')
        lists[place.area] = settingsFile
        const hosts = [...new Set([...settingsFile.matchAll(/https?:\/\/([^/:"\s]+)/g)].map(([, host]) => host!))]
        await place.tell('settings', { change: [['  contentRules: true\n', '  contentRules: true\n  tellsConsole: true\n'], ['signIn:\n', `signIn:\n  idleMinutes: ${ROUND.idle}\n  sessionHours: ${ROUND.session}\n`], ['network: { noProxy: [127.0.0.1] }', `network: { noProxy: [127.0.0.1], only: [${[...hosts, '127.0.0.1'].filter((one, i, all) => all.indexOf(one) === i).join(', ')}] }`]] })
      }
      await expect(missing('idle-minutes')).toHaveCount(0, SOON)
      await expect(missing('network-limited')).toHaveCount(0, SOON)
    })

    await test.step('3 and 4: Adam sets an alert and a limit in the Console of both', async () => {
      for (const place of both) {
        const adam = await consoleOf(browser, place, ADMIN)
        await adam.goto(`${place.address}/areas/${place.area}/alerts`)
        await main(adam).getByRole('button', { name: /^Turn on all/ }).click()
        await dialog(adam).getByLabel('Reason, for the record').fill('SOC 2 asks for it')
        await pressUntil(dialog(adam).getByRole('button', { name: 'Turn on now' }), () => expect(dialog(adam)).toHaveCount(0, { timeout: 2_000 }))
        await expect(main(adam).getByRole('switch', { checked: true }).first()).toBeVisible()
        await adam.goto(`${place.address}/areas/${place.area}/limits`)
        await main(adam).getByRole('link', { name: 'New limit' }).click()
        await main(adam).getByLabel('At most').fill('250')
        await pressUntil(main(adam).getByRole('button', { name: 'Keep', exact: true }), () => expect(dialog(adam)).toBeVisible({ timeout: 2_000 }))
        await dialog(adam).getByLabel('Reason, for the record').fill('SOC 2 asks for it')
        await pressUntil(dialog(adam).getByRole('button', { name: 'Keep it' }), () => expect(dialog(adam)).toHaveCount(0, { timeout: 2_000 }))
        await adam.context().close()
      }
      await expect(missing('alerts')).toHaveCount(0, SOON)
      await expect(missing('budgets')).toHaveCount(0, SOON)
    })

    await test.step('5: Olivia answers a question', async () => {
      await missing('providers').locator('[data-rule-step="answer"]').click()
      await dialog(page).locator('[data-set-says="yes"]').check()
      await dialog(page).locator('textarea').fill(ROUND.answer)
      await dialog(page).locator('[data-rules-save]').click()
      await expect(dialog(page)).toHaveCount(0)
      await expect(missing('providers')).toHaveCount(0)
      expect(await kept()).toBe(before + 5)
      await shot(page, '3-repaired')
    })

    await test.step('The report for a time proves it with the runs, and leads to the evidence', async () => {
      // the other questions of the three are answered too, and approved
      const { draft } = await rulesNow(page.request, org)
      const rules = draft!.rules as WrittenRules
      for (const id of STANDARDS) {
        const set = rules.sets![id]!
        set.answers = { ...Object.fromEntries(findLawSet(id).rules.filter(asksPerson).map((rule) => [rule.id, { says: 'yes' as const, words: ROUND.answer }])), ...set.answers }
      }
      await writeRules(page.request, org, rules as never)
      await askForRules(page.request, org, ANSWERED)
      await withRequest(ADMIN, (adam) => approveRules(adam, org))
      await page.goto(rulesPath(org))
      await expect(page.locator('[data-rules-badge="good"]')).toHaveText('Version 3 works everywhere', { timeout: 90_000 })
      // a report is about days that are over: what happened today becomes a day that is over in both places. In the night of Kiel it is still the day before in Austin
      const yesterday = (timeZone: string) => dayAfter(new Intl.DateTimeFormat('en-CA', { timeZone, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date()), -1)
      const day = [yesterday('Europe/Berlin'), yesterday('America/Chicago')].toSorted()[0]!
      for (const place of both) {
        await place.tell('stop')
        await place.tell('start')
        await place.tell('dayOver', { day })
      }
      await longAgo(org, 3)
      const asked = `?view=report&from=${day}&to=${day}`
      const texts = page.locator('[data-time-set="pci-dss"] [data-time-rule="cards"]')
      await expect(async () => {
        await page.goto(rulesPath(org, asked))
        await page.locator('[data-time-set="pci-dss"] [data-segment="rules"]').click({ timeout: 5_000 })
        await expect(texts.locator('[data-time-proof="texts"]')).toBeVisible({ timeout: 2_000 })
      }).toPass({ timeout: 120_000 })
      await expect(texts).toHaveAttribute('data-verdict', 'held')
      await shot(page, '4-the-report')
      const [saved] = await Promise.all([page.waitForEvent('download'), page.locator('[data-time-save="json"]').click()])
      const text = (await readFile(await savedAt(saved))).toString()
      const report = StudioRulesPeriod.parse(JSON.parse(text))
      await test.info().attach('report.json', { body: text })
      expect(report.sets.map(({ id }) => id)).toEqual([...STANDARDS])
      for (const word of [...ROUND.cards, ...ROUND.cards.map(digits), ...ROUND.names]) expect(text, 'the report has a text of a case').not.toContain(word)

      for (const address of [kiel.address, kiel.signIn]) requestGuard.allow(new URL(address).origin)
      const [console] = await Promise.all([page.context().waitForEvent('page'), page.locator('[data-time-days="kiel"] a').click()])
      console.setDefaultTimeout(30_000)
      await console.getByRole('button', { name: /sign in/i }).or(console.getByRole('link', { name: /sign in/i })).first().click()
      await console.getByText(AUDITOR).first().click()
      await console.waitForURL(`${kiel.address}/areas/kiel/evidence**`)
      await expect(main(console).getByRole('table', { name: 'What the record counts' })).toBeVisible()
      // of the days of this month, with today: who changed what
      await console.goto(`${kiel.address}/areas/kiel/evidence`)
      await expect(main(console).getByRole('table', { name: 'Who changed what' })).toContainText('SOC 2 asks for it')
      await expectNoSeriousViolations(console)
      await shot(console, '5-the-evidence')
      await console.close()
    })

    await test.step('Eddie reads what is missing, and no report and no name of who changed something', async () => {
      const context = await browser.newContext()
      const his = await context.newPage()
      await signInAs(his, EDITOR)
      await his.goto(rulesPath(org, '?view=sets&set=soc2'))
      await ready(his)
      await expect(his.locator('[data-laws-to-report], [data-rule-step="answer"], [data-rule-step="holds"]')).toHaveCount(0)
      for (const one of await his.locator('[data-law] [role="switch"]').all()) await expect(one).toBeDisabled()
      await context.close()
    })
    await test.step('No table, no log and no file has a card, in both Runtimes and in Studio, and Studio has no name out of a letter', async () => {
      const cards = [...new Set(ROUND.cards.flatMap((card) => [card, digits(card)]))]
      for (const place of both) {
        // the search does find what has to be there
        expect(await place.tell('find', { word: 'My card is [' }), place.area).toContain('runs')
        expect(await place.tell('find', { word: 'listening' }), place.area).toContain('the log')
        for (const card of cards) expect(await place.tell('find', { word: card }), `${place.area} keeps ${card}`).toEqual([])
      }
      const found = await whereTheyStand(org, [ANSWERED, org.id, ...cards, ...ROUND.names, 'My card is ['])
      expect(found[ANSWERED]).toContain('studio_content_rules')
      expect(found[org.id]).toContain('platform-api.log')
      for (const word of [...cards, ...ROUND.names, 'My card is [']) expect(found[word], word).toEqual([])
    })
  } finally {
    await company?.close()
  }
})
