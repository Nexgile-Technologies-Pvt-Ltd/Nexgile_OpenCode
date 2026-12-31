/**
 * Classes of information (GRD-3): which class the case of a run has and why, what holds for it, a higher one that counts at once, a lower one to which a second person agrees,
 * and a class that a person says when they start a run or give a file.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'
import { signInEnds } from './support/sign-in-ends.ts'

const OFFICER = ['operator', 'case-officer']
const LETTER = 'PROTECTED\n\nThe visit of Kestrel is on Friday.\n\nPROTECTED'
const FORM = {
  triggers: '- { id: desk, kind: manual, title: At the desk }', needs: 'order', testInput: { order: 'A-1' },
  more: '    papers: { type: array, title: Papers, maxItems: 5, items: { type: string, format: file } }\n',
}
let count = 0
const newOrder = (): string => `C-${Date.now()}-${(count += 1)}`
const card = (page: Page): Locator => page.locator('section[data-class]')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const button = (where: Page | Locator, name: string): Locator => where.getByRole('button', { name, exact: true })
const hears = (page: Page, words: string): Promise<void> => expect(page.locator('[role=status].sr-only').first()).toContainText(words, { timeout: 30_000 })
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/classes-${name}.png`, fullPage: true })
}

async function signedIn(bench: Bench, context: BrowserContext, name: string, area: string, roles = OFFICER): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  return context.newPage()
}
/** Starts a run over the page's own way in, as this person. */
async function startRun(page: Page, bench: Bench, area: string, input: object, more: object = {}): Promise<string> {
  const answer = await page.request.post(`${bench.address}/api/v1/areas/${area}/workflows/returns/runs`, { headers: { origin: new URL(bench.address).origin }, data: { input: { order: newOrder(), ...input }, ...more } })
  expect(answer.status(), await answer.text()).toBe(201)
  return (await answer.json()).runId
}
async function openRun(page: Page, bench: Bench, area: string, run: string): Promise<void> {
  await page.goto(`${bench.address}/areas/${area}/runs/${run}`)
  await expect(card(page)).toBeVisible()
  await settled(page)
}


const WORDS = {
  'en-GB': {
    title: 'Class of information', none: 'None', give: 'Give it a class', raise: 'Give a higher class', lower: 'Ask for a lower class', why: 'What says so', marked: 'PROTECTED: A text in it is marked so.',
    needs: ['Only the models of these connections read it: own-au.', 'The connection of the model needs this label: australia.', 'It goes to no system, no channel and no mail.', 'Only people with this role see it: case-officer.'],
    story: 'The case is PROTECTED from here on: a text in it is marked so.',
  },
  'de-DE': {
    title: 'Klasse der Informationen', none: 'Keine', give: null, raise: null, lower: null, why: null, marked: null, needs: null, story: null,
  },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`the page of a run says which class its case has, why, and what holds for it: ${locale}`, async ({ browser, bench }) => {
    await bench.tell('starts', { area: 'citadel', ...FORM })
    let [marked, plain] = ['', '']
    for (const [colorScheme, width, roles] of [['light', 1440, OFFICER], ['dark', 768, ['auditor', 'case-officer']], ['light', 390, OFFICER], ['dark', 320, OFFICER]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      const page = await signedIn(bench, context, 'Cara', 'citadel', [...roles])
      marked ||= await startRun(page, bench, 'citadel', { note: LETTER })
      plain ||= await startRun(page, bench, 'citadel', { note: 'Good morning' })
      await openRun(page, bench, 'citadel', marked)
      await expect(card(page)).toHaveAttribute('data-class', 'protected')
      await expect(card(page).getByRole('heading', { name: words.title })).toBeVisible()
      await expect(card(page).locator('p')).toHaveCount(4)
      if (words.needs) {
        await expect(card(page).locator('p')).toHaveText([...words.needs])
        await expect(card(page).getByRole('listitem')).toHaveText([new RegExp(`^${words.marked}`)])
        await expect(page.getByRole('main')).toContainText(words.story!)
      }
      // an auditor reads and changes nothing
      await expect(card(page).getByRole('button')).toHaveCount((roles as readonly string[]).includes('operator') ? 2 : 0)
      await fits(page)
      await expectAccessible(page)
      await picture(page, `card-${locale}-${width}`)
      await openRun(page, bench, 'citadel', plain)
      await expect(card(page)).toHaveAttribute('data-class', 'none')
      await expect(card(page)).toContainText(words.none)
      await expect(card(page).getByRole('button')).toHaveCount((roles as readonly string[]).includes('operator') ? 1 : 0)
      await context.close()
    }
  })
}

test('a higher class counts at once, a lower one when a second person agrees, and the record has each of them', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'redoubt', ...FORM })
  const [cara, carl] = [await signedIn(bench, await browser.newContext(), 'Cara', 'redoubt'), await signedIn(bench, await browser.newContext(), 'Carl', 'redoubt')]
  const run = await startRun(cara, bench, 'redoubt', {})
  await openRun(cara, bench, 'redoubt', run)
  // no class is chosen by itself, and nothing goes without one
  await button(card(cara), 'Give it a class').click()
  await cara.waitForTimeout(800)
  await expect(dialog(cara)).toContainText('It counts at once.')
  await button(dialog(cara), 'Give it this class').click()
  await expect(dialog(cara)).toContainText('Choose a class.')
  await expect(dialog(cara).getByLabel('New class')).toBeFocused()
  await expect(dialog(cara).getByLabel('New class').locator('option')).toHaveText(['Choose one', 'UNOFFICIAL', 'OFFICIAL', 'OFFICIAL: Sensitive', 'PROTECTED', 'SECRET', 'TOP SECRET'])
  await expectAccessible(cara)
  await dialog(cara).getByLabel('New class').selectOption({ label: 'PROTECTED' })
  await picture(cara, 'raise')
  // pressed twice: once is enough
  await button(dialog(cara), 'Give it this class').dblclick()
  await expect(dialog(cara)).toHaveCount(0)
  await hears(cara, 'It is PROTECTED from now on.')
  await expect(card(cara)).toHaveAttribute('data-class', 'protected')
  await expect(card(cara).getByRole('listitem')).toHaveText([/^PROTECTED: Cara has said so\./])
  await expect(cara.getByRole('main')).toContainText('Cara gave the case the class PROTECTED.')

  // the person writes a reason and leaves the window: what they have typed is not lost by a second look, and nothing was asked
  await button(card(cara), 'Ask for a lower class').click()
  await cara.waitForTimeout(800)
  await dialog(cara).getByLabel(/^Now it is PROTECTED/).selectOption({ label: 'OFFICIAL' })
  await button(dialog(cara), 'Ask').click()
  await expect(dialog(cara).getByLabel('Why it can be lower')).toBeFocused()
  await dialog(cara).getByLabel('Why it can be lower').fill('The visit is <b>over</b>, and it was in the papers.')
  await expectAccessible(cara)
  await picture(cara, 'lower')
  await button(dialog(cara), 'Ask').click()
  await expect(dialog(cara)).toHaveCount(0)
  await hears(cara, 'Asked. Until another person agrees, the class stays as it is.')
  await expect(card(cara)).toHaveAttribute('data-class', 'protected')
  await expect(card(cara).locator('[data-change]')).toContainText('Cara wants the case to be OFFICIAL and no longer PROTECTED.')
  await expect(card(cara).locator('[data-change]')).toContainText('“The visit is <b>over</b>, and it was in the papers.”')
  await expect(card(cara).locator('[data-change]').getByRole('button')).toHaveText(['Take it back'])
  // once it is asked, nobody asks for it again
  await button(card(cara), 'Ask for a lower class').click()
  await expect(dialog(cara)).toContainText('Somebody has asked for a lower class already.')
  await cara.keyboard.press('Escape')

  // of very many only the newest come at once, and both pages say that there are more
  await carl.route('**/class-changes', async (route) => {
    const response = await route.fetch()
    await route.fulfill({ response, json: { ...(await response.json()), more: true } })
  })
  await carl.goto(`${bench.address}/areas/redoubt/inbox`)
  await carl.getByRole('link', { name: 'More than 1 cases and files wait for a second person who agrees to a lower class.' }).click()
  await expect(carl.getByRole('main')).toContainText('These are the newest 1. The older ones stand here as soon as some of these are decided.')
  await carl.unroute('**/class-changes')

  // the second person finds it above the inbox
  await carl.goto(`${bench.address}/areas/redoubt/inbox`)
  await settled(carl)
  await carl.getByRole('link', { name: '1 case or file waits for a second person who agrees to a lower class.' }).click()
  await expect(carl.getByRole('heading', { level: 1, name: 'Lower classes that wait for a second person' })).toBeVisible()
  const asked = carl.locator('[data-change]')
  await expect(asked).toHaveCount(1)
  await expect(asked.getByRole('button')).toHaveText(['Agree', 'Do not agree'])
  await fits(carl)
  await expectAccessible(carl)
  await picture(carl, 'questions')
  await carl.waitForTimeout(800)
  await button(asked, 'Agree: The case itself').click()
  await carl.waitForTimeout(800)
  await expect(dialog(carl)).toContainText('Let it go down to OFFICIAL?')
  await dialog(carl).getByRole('textbox').fill('Seen in the papers.')
  await button(dialog(carl), 'Agree').click()
  await expect(dialog(carl)).toHaveCount(0)
  await hears(carl, 'The lower class counts from now on.')
  await expect(asked).toHaveCount(0)
  await expect(carl.getByRole('main')).toContainText('Nothing waits here.')
  await openRun(carl, bench, 'redoubt', run)
  await expect(card(carl)).toHaveAttribute('data-class', 'official')
  await expect(card(carl).locator('p').first()).not.toContainText('own-au')
  await card(carl).getByText('What says so').click()
  await expect(card(carl)).toContainText('Two people have said that this does not count any more.')
  await expect(card(carl)).toContainText('Carl agreed.')
  await expect(card(carl)).toContainText('“Seen in the papers.”')
  await expect(carl.getByRole('main')).toContainText('Carl agreed: the case is OFFICIAL and no longer PROTECTED.')
  await fits(carl)
  await expectAccessible(carl)
  await picture(carl, 'lowered')
  await Promise.all([cara, carl].map((page) => page.context().close()))
})

test('two people at once, one after the other of a question that is gone, and a question that is taken back', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'barbican', ...FORM })
  const [cara, carl, dora] = await Promise.all(['Cara', 'Carl', 'Dora'].map(async (name) => signedIn(bench, await browser.newContext(), name, 'barbican')))
  const run = await startRun(cara!, bench, 'barbican', { note: LETTER })
  const ask = async (to: string): Promise<void> => {
    const said = await cara!.request.post(`${bench.address}/api/v1/areas/barbican/runs/${run}/class-changes`, { headers: { origin: new URL(bench.address).origin }, data: { from: 'protected', to, reason: 'It is over' } })
    expect(said.status(), await said.text()).toBe(200)
  }
  await ask('official')
  await Promise.all([carl!, dora!].map(async (page) => {
    await openRun(page, bench, 'barbican', run)
    await button(card(page), 'Agree: The case itself').click()
    await page.waitForTimeout(800)
  }))
  // both press: one of them has decided, the other reads that somebody has
  await Promise.all([carl!, dora!].map((page) => button(dialog(page), 'Agree').click()))
  const late = (await Promise.all([carl!, dora!].map(async (page) => {
    await expect.poll(async () => (await dialog(page).count()) === 0 || /Somebody has decided about it already|The class has changed in the meantime/.test(await dialog(page).innerText())).toBe(true)
    return (await dialog(page).count()) > 0
  })))
  expect(late.filter(Boolean).length).toBeLessThanOrEqual(1)
  for (const page of [carl!, dora!]) {
    await page.keyboard.press('Escape')
    await openRun(page, bench, 'barbican', run)
    await expect(card(page)).toHaveAttribute('data-class', 'official')
    await expect(card(page).locator('[data-change]')).toHaveCount(0)
  }

  // taken back by who has asked, while another person has the window open
  const again = await startRun(cara!, bench, 'barbican', { note: LETTER })
  await cara!.request.post(`${bench.address}/api/v1/areas/barbican/runs/${again}/class-changes`, { headers: { origin: new URL(bench.address).origin }, data: { from: 'protected', to: null, reason: 'It was a try' } })
  await openRun(carl!, bench, 'barbican', again)
  await expect(card(carl!).locator('[data-change]')).toContainText('Cara wants the case to have no class and no longer be PROTECTED.')
  await button(card(carl!), 'Do not agree: The case itself').click()
  await openRun(cara!, bench, 'barbican', again)
  await button(card(cara!), 'Take it back: The case itself').click()
  await cara!.waitForTimeout(800)
  await button(dialog(cara!), 'Take it back').click()
  await expect(dialog(cara!)).toHaveCount(0)
  await expect(card(cara!).locator('[data-change]')).toHaveCount(0)
  await button(dialog(carl!), 'Do not agree').click()
  await expect(dialog(carl!)).toContainText('Somebody has decided about it already.')
  await Promise.all([cara!, carl!, dora!].map((page) => page.context().close()))
})

test('whoever may not see a class gives it and does not find the case any more, and their sign-in can end before', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'rampart', ...FORM })
  const [otto, cara] = [await signedIn(bench, await browser.newContext(), 'Otto', 'rampart', ['operator']), await signedIn(bench, await browser.newContext(), 'Cara', 'rampart')]
  const run = await startRun(otto, bench, 'rampart', {})
  await openRun(otto, bench, 'rampart', run)
  await button(card(otto), 'Give it a class').click()
  await otto.waitForTimeout(800)
  await dialog(otto).getByLabel('New class').selectOption({ label: 'PROTECTED' })
  const comesBack = await signInEnds(otto)
  await button(dialog(otto), 'Give it this class').click()
  await expect(otto.getByRole('dialog', { name: /sign/i }).or(otto.getByText(/sign in/i)).first()).toBeVisible()
  await comesBack()
  await openRun(otto, bench, 'rampart', run)
  await expect(card(otto)).toHaveAttribute('data-class', 'none')
  await button(card(otto), 'Give it a class').click()
  await otto.waitForTimeout(800)
  await dialog(otto).getByLabel('New class').selectOption({ label: 'PROTECTED' })
  await button(dialog(otto), 'Give it this class').click()
  await otto.waitForURL(/\/areas\/rampart\/runs$/)
  await hears(otto, 'The case is PROTECTED now. Your roles do not see this class, so it is not in your list any more.')
  await expect(otto.getByRole('link', { name: /^C-/ })).toHaveCount(0)
  await otto.goto(`${bench.address}/areas/rampart/runs/${run}`)
  await expect(otto.getByRole('main')).not.toContainText('Class of information')
  expect((await otto.request.get(`${bench.address}/api/v1/areas/rampart/runs/${run}/class`)).status()).toBe(404)
  await openRun(cara, bench, 'rampart', run)
  await expect(card(cara)).toHaveAttribute('data-class', 'protected')
  await Promise.all([otto, cara].map((page) => page.context().close()))
})

test('a person says the class at the start, and the files that they give have it too', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'sallyport', ...FORM })
  const context = await browser.newContext({ viewport: { width: 390, height: 900 } })
  const [cara, otto] = [await signedIn(bench, context, 'Cara', 'sallyport'), await signedIn(bench, await browser.newContext(), 'Otto', 'sallyport', ['operator'])]
  const form = async (page: Page): Promise<void> => {
    await page.goto(`${bench.address}/areas/sallyport/starts/orders.returns.desk`)
    await settled(page)
  }
  await form(cara)
  const field = cara.getByLabel('Class of information')
  await expect(field.locator('option')).toHaveText(['As the texts say', 'UNOFFICIAL', 'OFFICIAL', 'OFFICIAL: Sensitive', 'PROTECTED', 'SECRET', 'TOP SECRET'])
  await field.selectOption({ label: 'PROTECTED' })
  await cara.getByLabel(/^order/i).fill(newOrder())
  await cara.locator('[data-chooser]').setInputFiles({ name: 'plan of the visit.txt', mimeType: 'text/plain', buffer: Buffer.from('The visit is on Friday.') })
  await expect(cara.getByRole('listitem').filter({ hasText: 'plan of the visit.txt' })).toContainText('Is here')
  await fits(cara)
  await expectAccessible(cara)
  await picture(cara, 'start')
  await cara.getByRole('button', { name: 'Start the run' }).click()
  await cara.waitForURL(/\/runs\//)
  await expect(card(cara)).toHaveAttribute('data-class', 'protected')
  await card(cara).getByText('What says so').click()
  await expect(card(cara)).toContainText('PROTECTED: Cara has said so.')
  await expect(card(cara).locator('[data-file]')).toHaveText('plan of the visit.txt: PROTECTED. A person has said so.')
  await fits(cara)

  // whoever may not see it can begin it, and reads why they do not find it
  await form(otto)
  await otto.getByLabel('Class of information').selectOption({ label: 'PROTECTED' })
  const order = newOrder()
  await otto.getByLabel(/^order/i).fill(order)
  await otto.getByRole('button', { name: 'Start the run' }).click()
  await expect(otto.getByRole('main')).toContainText('The run has begun, and you may not see it')
  await expectAccessible(otto)
  await picture(otto, 'unseen')
  await otto.goto(`${bench.address}/areas/sallyport/runs`)
  await settled(otto)
  await expect(otto.getByRole('main')).not.toContainText(order)
  await cara.goto(`${bench.address}/areas/sallyport/runs`)
  await expect(cara.getByRole('main')).toContainText(order)
  await Promise.all([cara, otto].map((page) => page.context().close()))
})

test('the overview says what holds for each class, and an area without such rules says nothing of classes', async ({ browser, bench }) => {
  await bench.tell('starts', { area: 'palisade', ...FORM })
  for (const width of [1280, 320]) {
    const context = await browser.newContext({ viewport: { width, height: 900 } })
    await bench.signInAs(context, 'Olga', { casemate: ['operator'], palisade: ['operator'] })
    const page = await context.newPage()
    await page.goto(`${bench.address}/areas/casemate/overview`)
    const rules = page.locator('[data-classes]')
    await expect(rules).toContainText('A case in which nothing says a class counts as OFFICIAL.')
    await expect(rules).toContainText('Only the models of these connections read it: own-au.')
    await fits(page)
    await expectAccessible(page)
    await picture(page, `rules-${width}`)
    if (width === 1280) {
      const run = await startRun(page, bench, 'palisade', { note: LETTER })
      await page.goto(`${bench.address}/areas/palisade/runs/${run}`)
      await expect(page.getByRole('main')).toContainText('The run is done.')
      await expect(page.getByRole('main')).not.toContainText('Class of information')
      await page.goto(`${bench.address}/areas/palisade/starts/orders.returns.desk`)
      await settled(page)
      await expect(page.getByLabel('Class of information')).toHaveCount(0)
      await page.goto(`${bench.address}/areas/palisade/overview`)
      await expect(page.locator('[data-classes]')).toHaveCount(0)
    }
    await context.close()
  }
})
