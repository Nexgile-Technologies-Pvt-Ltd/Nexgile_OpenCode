/** Hate, threats, sexual content and self-harm in an area (SAF-4): what everybody reads, and what an administrator changes, with a reason and with a second one where more goes through. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'

const card = (page: Page): Locator => page.getByRole('region', { name: /^(Harmful content|Verletzende Inhalte)$/ })
const picture = async (page: Page, name: string): Promise<void> => {
  if (process.env.PICTURES) await page.screenshot({ path: `${process.env.PICTURES}/harm-${name}.png`, fullPage: true })
}
const open = async (page: Page, bench: Bench, area: string): Promise<Locator> => {
  await page.goto(`${bench.address}/areas/${area}/overview`)
  await expect(card(page)).toBeVisible()
  // a button takes no press in the first moment of a page (`settled`), and here a page can have none
  await page.waitForTimeout(800)
  return card(page)
}
const harmOf = async (page: Page, bench: Bench, area: string) => (await (await page.request.get(`${bench.address}/api/v1/areas/${area}`)).json()).content.harm
/** Saves what was chosen, and says why. */
async function save(page: Page, reason = 'The works council wants it'): Promise<Locator> {
  await card(page).getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByRole('textbox', { name: 'Why? It stands in the record.' }).fill(reason)
  await dialog.getByRole('button', { name: 'Save' }).click()
  return dialog
}
const MORE = 'The levels, who is told, and what people read'

const WORDS = {
  'en-GB': { choices: ['Stop from “medium”', 'Stop from “low”', 'Stop from “low”', 'Ask a person'], subjects: ['Hate', 'Threats', 'Sexual content', 'Self-harm'], how: 'Checked by a small model inside your network. No text leaves it.', more: MORE, told: 'Told at once: Operator, care-team.' },
  'de-DE': { choices: ['Ab „mittel“ stoppen', 'Ab „leicht“ stoppen', 'Ab „leicht“ stoppen', 'Eine Person fragen'], subjects: ['Hass', 'Drohungen', 'Sexuelle Inhalte', 'Selbstverletzung'], how: 'Geprüft von einem kleinen Modell in Ihrem Netz. Kein Text verlässt es.', more: 'Die Stufen, wer davon erfährt und was Personen lesen', told: 'Sofort erfahren davon: Betrieb, care-team.' },
} as const
for (const [locale, words] of Object.entries(WORDS)) {
  test(`whoever only reads sees the four subjects, the levels and what people read, and cannot change anything: ${locale}`, async ({ browser, bench }) => {
    for (const [role, colorScheme, width] of [['auditor', 'light', 1440], ['operator', 'dark', 1280], ['approver', 'light', 390], ['builder', 'dark', 320], ['administrator', 'light', 768]] as const) {
      const context = await browser.newContext({ locale, colorScheme, viewport: { width, height: 900 }, reducedMotion: 'reduce' })
      // the settings file alone says it here, so an administrator reads it too
      await bench.signInAs(context, 'Ada', { convent: [role] })
      const page = await context.newPage()
      const rules = await open(page, bench, 'convent')
      await expect(rules.getByRole('term')).toHaveText([...words.subjects])
      await expect(rules.getByRole('definition').filter({ visible: true })).toHaveText([...words.choices])
      await expect(rules.getByText(words.how)).toBeVisible()
      await picture(page, `read-${locale}-${width}`)
      await rules.getByText(words.more).click()
      await expect(rules.getByRole('term')).toHaveText([...words.subjects, ...words.subjects])
      await expect(rules.getByText(words.told)).toBeVisible()
      await expect(rules.getByText('0800 123')).toHaveCount(2)
      await expect(rules.getByRole('combobox')).toHaveCount(0)
      await expect(rules.getByRole('button')).toHaveCount(0)
      if (role === 'administrator') await expect(rules).toContainText(locale === 'en-GB' ? 'Only the settings file of this installation changes this.' : 'Das ändert nur die Einstellungsdatei dieser Installation.')
      await fits(page)
      await expectAccessible(page)
      await picture(page, `read-more-${locale}-${width}`)
      await context.close()
    }
  })
}

test('where nobody looks for it, everybody reads that, and an administrator switches it on with the four lists of the picture', async ({ browser, bench }) => {
  const reader = await browser.newContext()
  await bench.signInAs(reader, 'Rita', { haven: ['operator'] })
  const other = await reader.newPage()
  await expect(await open(other, bench, 'haven')).toContainText('Nobody looks for hate, threats, sexual content or self-harm in the texts of this area.')
  await expect(card(other).getByRole('button')).toHaveCount(0)

  const context = await browser.newContext({ viewport: { width: 1440, height: 1100 }, reducedMotion: 'reduce' })
  await bench.signInAs(context, 'Ada', { haven: ['administrator'] })
  const page = await context.newPage()
  const rules = await open(page, bench, 'haven')
  await rules.getByRole('button', { name: 'Look for harmful content' }).click()
  await expect(rules.getByRole('combobox', { name: 'Self-harm' })).toHaveValue('ask')
  for (const [subject, choice] of [['Hate', 'Stop from “medium”'], ['Threats', 'Stop from “low”'], ['Sexual content', 'Stop from “low”']] as const) await rules.getByRole('combobox', { name: subject }).selectOption({ label: choice })
  await expectAccessible(page)
  await picture(page, 'four-lists')
  await rules.getByRole('button', { name: 'Save' }).click()
  const dialog = page.getByRole('dialog')
  await expect(dialog.getByRole('listitem')).toHaveText(['Hate: Stop from “medium”. Until now: Let through.', 'Threats: Stop from “low”. Until now: Let through.', 'Sexual content: Stop from “low”. Until now: Let through.', 'Self-harm: Ask a person; What goes out: Note. Until now: Let through.'].map((line) => line.replace('; What goes out: Note', '')))
  await expect(dialog).toContainText('It holds within five seconds, also for work that has begun.')
  await expectAccessible(page)
  await picture(page, 'save')
  // without a reason nothing is sent
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(dialog.getByRole('alert').first()).toBeVisible()
  await dialog.getByRole('textbox').fill('Wir haben Drohungen bekommen 🧾 <b>x</b>')
  await dialog.getByRole('button', { name: 'Save' }).click()
  await expect(rules).toContainText('Saved. It holds within five seconds.')
  await expect(rules.getByRole('button', { name: 'Save' })).toHaveCount(0)
  expect(await harmOf(page, bench, 'haven')).toMatchObject({
    places: { input: { hate: { low: 'let_through', medium: 'refuse', high: 'refuse' }, threats: { low: 'refuse' }, self_harm: { low: 'ask', high: 'ask' } }, from_outside: { sexual: { low: 'refuse' } }, to_system: { hate: { medium: 'refuse' }, self_harm: { high: 'note' } }, to_model: { hate: { high: 'let_through' } } },
    away: 'wait', tell: ['operator'],
  })
  await page.reload()
  await expect(rules.getByRole('combobox', { name: 'Hate' })).toHaveValue('refuse_medium')
  await other.reload()
  await expect(card(other).getByRole('definition').filter({ visible: true })).toHaveText([...WORDS['en-GB'].choices])
  await context.close()
  await reader.close()
})

test('to let more through needs a second administrator: they read what changes and agree, and nobody agrees to their own', async ({ browser, bench }) => {
  await bench.tell('harm', { area: 'shelter', harm: { places: { input: { threats: 'refuse', hate: 'note' } }, tell: ['operator', 'approver'] } })
  const [first, second] = [await browser.newContext({ reducedMotion: 'reduce' }), await browser.newContext({ reducedMotion: 'reduce', viewport: { width: 390, height: 800 } })]
  await bench.signInAs(first, 'Ada', { shelter: ['administrator'] })
  await bench.signInAs(second, 'Max', { shelter: ['administrator'] })
  const [page, theirs] = [await first.newPage(), await second.newPage()]
  const rules = await open(page, bench, 'shelter')
  // the file does not say it and somebody wrote it for one place alone, so the list has no one word for it
  await expect(rules.getByRole('combobox', { name: 'Threats' }).getByRole('option', { selected: true })).toHaveText('Not the same everywhere')
  await expect(rules).toContainText('Threats: What comes in: Stop from “low”')
  await rules.getByRole('combobox', { name: 'Threats' }).selectOption({ label: 'Ask a person' })
  await rules.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toContainText('More goes through than before. So another administrator has to agree first.')
  await page.getByRole('dialog').getByRole('textbox').fill('We lose too many letters')
  await page.getByRole('dialog').getByRole('button', { name: 'Save' }).click()
  await expect(rules).toContainText('A change waits for another administrator')
  await expect(rules.getByRole('button', { name: 'Agree' })).toHaveCount(0)
  await expect(rules.getByRole('button', { name: 'Take it back' })).toBeVisible()
  expect((await harmOf(page, bench, 'shelter')).places.input.threats.low).toBe('refuse')

  const other = await open(theirs, bench, 'shelter')
  await expect(other).toContainText('Ada asked for it on')
  await expect(other).toContainText('We lose too many letters')
  await expect(other).toContainText('Threats: Ask a person. Until now: What comes in: Stop from “low”.')
  await fits(theirs)
  await expectAccessible(theirs)
  await picture(theirs, 'agree-390')
  await other.getByRole('button', { name: 'Agree' }).click()
  await theirs.getByRole('dialog').getByRole('button', { name: 'Agree' }).click()
  await expect(other.getByRole('button', { name: 'Agree' })).toHaveCount(0)
  await expect(other.getByRole('combobox', { name: 'Threats' })).toHaveValue('ask')
  expect((await harmOf(page, bench, 'shelter')).places.input.threats.low).toBe('ask')

  // one more, which is taken back
  await open(page, bench, 'shelter')
  await rules.getByText(MORE).click()
  await rules.getByRole('checkbox', { name: 'Approver' }).uncheck()
  await save(page)
  await rules.getByRole('button', { name: 'Take it back' }).click()
  await page.getByRole('dialog').getByRole('textbox').fill('A mistake')
  await page.getByRole('dialog').getByRole('button', { name: 'Take it back' }).click()
  await expect(rules).not.toContainText('A change waits')
  expect((await harmOf(page, bench, 'shelter')).tell).toEqual(['operator', 'approver'])
  await first.close()
  await second.close()
})

test('each level on its own, who is told, and what people read: a worse level never gets less care, and a text that helps nobody cannot be saved', async ({ page, context, bench }) => {
  // the area has a role of its own for this
  await bench.signInAs(context, 'Ada', { cloister: ['administrator', 'care-team'] })
  const rules = await open(page, bench, 'cloister')
  await rules.getByRole('button', { name: 'Look for harmful content' }).click()
  await rules.getByText(MORE).click()
  const hate = rules.getByRole('group', { name: 'Hate' })
  const level = (name: string): Locator => hate.getByRole('combobox', { name: new RegExp(`^“${name}”`) })
  await level('medium').selectOption({ label: 'Ask a person' })
  await expect(level('high')).toHaveValue('ask')
  await expect(level('low')).toHaveValue('let_through')
  await level('high').selectOption({ label: 'Stop' })
  await level('low').selectOption({ label: 'Note' })
  await expect(rules.getByRole('combobox', { name: 'Hate' }).first().getByRole('option', { selected: true })).toHaveText('Each level on its own')
  await level('high').selectOption({ label: 'Note' })
  await expect(level('medium')).toHaveValue('note')
  await level('high').selectOption({ label: 'Stop' })

  await rules.getByRole('checkbox', { name: 'Operator' }).uncheck()
  await expect(rules).toContainText('Somebody has to be told.')
  await rules.getByRole('checkbox', { name: 'Approver' }).check()
  await expect(rules).toContainText('Nobody has this role now: Approver.')
  await rules.getByRole('checkbox', { name: 'care-team' }).check()
  await rules.getByRole('checkbox', { name: 'Approver' }).uncheck()
  await expect(rules).not.toContainText('Nobody has this role now')
  const words = rules.getByRole('group', { name: 'What somebody reads who may hurt themselves' })
  await expect(words.getByRole('textbox')).toHaveCount(2)
  await expect(words.getByRole('textbox', { name: 'English' })).toHaveValue(/116 123/)
  await words.getByRole('textbox', { name: 'English' }).fill('Call us.')
  await rules.getByRole('button', { name: 'Save' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(words).toContainText('Write a sentence or two: at least 20 characters.')
  await expect(words.getByRole('textbox', { name: 'English' })).toBeFocused()
  await expectAccessible(page)
  await picture(page, 'details')
  // the details stay open while somebody writes on
  await words.getByRole('textbox', { name: 'English' }).pressSequentially(' Really, at once, please.')
  await expect(words.getByRole('textbox', { name: 'English' })).toBeFocused()
  await expect(words).not.toContainText('at least 20 characters')
  await words.getByRole('textbox', { name: 'English' }).fill('Please call us now: 0800 123.\nWe are there day and night.')
  await save(page)
  await expect(rules).toContainText('Saved. It holds within five seconds.')
  const harm = await harmOf(page, bench, 'cloister')
  expect(harm).toMatchObject({ places: { input: { hate: { low: 'note', medium: 'note', high: 'refuse' } } }, tell: ['care-team'] })
  // the German words stay beside the new English ones, so that nobody reads another language than their own
  expect(harm.says.self_harm.en).toBe('Please call us now: 0800 123.\nWe are there day and night.')
  expect(harm.says.self_harm.de).toContain('116 123')
  await words.getByRole('button', { name: 'Take the words of the program again' }).click()
  await save(page)
  await expect.poll(async () => (await harmOf(page, bench, 'cloister')).says.self_harm.en).toContain('116 123')
})

test('beside the settings file nothing can be chosen that lets more through', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { bastion: ['administrator'] })
  const rules = await open(page, bench, 'bastion')
  const options = (subject: string) => rules.getByRole('combobox', { name: subject }).first().getByRole('option').evaluateAll((all) => all.filter((one) => !(one as HTMLOptionElement).disabled).map((one) => one.textContent))
  expect(await options('Hate')).toEqual(['Stop from “low”', 'Stop from “medium”'])
  expect(await options('Threats')).toEqual(['Stop from “low”'])
  expect(await options('Self-harm')).toEqual(['Ask a person', 'Stop from “low”'])
  await rules.getByText(MORE).click()
  await expect(rules).toContainText('The settings file of this installation says some of this too. Here it can only be stricter.')
  await expect(rules.getByRole('checkbox', { name: 'care-team' })).toBeDisabled()
  await expect(rules.getByRole('checkbox', { name: 'Auditor' })).toBeEnabled()
  await rules.getByRole('combobox', { name: 'Hate' }).first().selectOption({ label: 'Stop from “low”' })
  await save(page)
  await expect(rules).toContainText('Saved.')
  expect((await harmOf(page, bench, 'bastion')).places.input.hate.low).toBe('refuse')
})

test('what somebody opens before the settings are there stays open when they come', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { bastion: ['administrator'] })
  let goOn = (): void => {}
  const isTime = new Promise<void>((then) => (goOn = then))
  await page.route('**/areas/bastion/settings', async (route) => {
    await isTime
    await route.fallback()
  })
  const rules = await open(page, bench, 'bastion')
  await rules.getByText(MORE).click()
  await expect(rules.locator('details')).toHaveAttribute('open')
  await expect(rules.getByRole('combobox')).toHaveCount(0)
  goOn()
  await expect(rules.getByRole('combobox', { name: 'Hate' }).first()).toBeVisible()
  await expect(rules.locator('details')).toHaveAttribute('open')
  // and what somebody closes stays closed
  await rules.getByText(MORE).click()
  await expect(rules.locator('details')).not.toHaveAttribute('open')
})

test('two windows: whoever was slower is told, loses nothing by surprise, and sees what holds', async ({ page, context, bench }) => {
  await bench.tell('harm', { area: 'abode', harm: {} })
  await bench.signInAs(context, 'Ada', { abode: ['administrator'] })
  const rules = await open(page, bench, 'abode')
  await rules.getByRole('combobox', { name: 'Hate' }).selectOption({ label: 'Note' })
  await bench.tell('harm', { area: 'abode', harm: { places: { input: { threats: 'refuse' }, from_outside: { threats: 'refuse' }, to_system: { threats: 'refuse' } } } })
  const dialog = await save(page)
  await expect(dialog).toContainText('Somebody else has changed this since.')
  await dialog.getByRole('button', { name: 'Go back' }).click()
  await expect(page.getByRole('dialog')).toHaveCount(0)
  await expect(rules.getByRole('combobox', { name: 'Hate' })).toHaveValue('note')
  // an alert when it comes after the dialog has closed. What came behind the dialog is said by the voice of the page and stands here without a role (`ui/open-dialog.ts`)
  await expect(rules.getByText('Undo your changes to see what holds now.').filter({ visible: true })).toBeVisible()
  await rules.getByRole('button', { name: 'Undo my changes' }).click()
  await expect(rules.getByRole('combobox', { name: 'Threats' })).toHaveValue('refuse')
  await expect(rules.getByRole('combobox', { name: 'Hate' })).toHaveValue('let_through')
})

test('with the keyboard alone, and with an answer that is slow, broken or lost', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { nest: ['administrator'] })
  const rules = await open(page, bench, 'nest')
  await rules.getByRole('button', { name: 'Look for harmful content' }).press('Enter')
  await rules.getByRole('combobox', { name: 'Threats' }).focus()
  for (let i = 0; i < 5; i++) await page.keyboard.press('ArrowDown')
  await expect(rules.getByRole('combobox', { name: 'Threats' })).toHaveValue('refuse')
  let fault: 'broken' | 'slow' | null = 'broken'
  await page.route('**/settings/content', async (route) => {
    if (fault === 'broken') return route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-9' } }) })
    await new Promise((done) => setTimeout(done, 1500))
    return route.fallback()
  })
  await page.keyboard.press('Tab')
  await page.keyboard.press('Tab')
  await rules.getByRole('button', { name: 'Save' }).focus()
  await page.keyboard.press('Enter')
  const dialog = page.getByRole('dialog')
  await page.keyboard.type('With the keyboard')
  await page.keyboard.press('Tab')
  await page.keyboard.press('Enter')
  await expect(dialog.getByRole('alert')).toContainText('r-9')
  await expect(dialog.getByRole('textbox')).toHaveValue('With the keyboard')
  fault = 'slow'
  await dialog.getByRole('button', { name: 'Save' }).press('Enter')
  await dialog.getByRole('button', { name: 'Save' }).press('Enter').catch(() => {})
  await expect(rules).toContainText('Saved. It holds within five seconds.')
  const { changes } = await (await page.request.get(`${bench.address}/api/v1/areas/nest/settings/changes?name=content`)).json()
  expect(changes).toHaveLength(1)
})

test('while the small model cannot work, the page says it and what follows', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { convent: ['operator'] })
  let away = 'wait'
  await page.route('**/api/v1/areas/convent', async (route) => {
    const answer = await (await route.fetch()).json()
    await route.fulfill({ json: { ...answer, content: { ...answer.content, harm: { ...answer.content.harm, away, notPossible: 'does_not_start' } } } })
  })
  await open(page, bench, 'convent')
  await expect(page.getByText('Harmful content cannot be looked for here')).toBeVisible()
  await expect(page.getByText('This area needs them, so it takes in nothing new, and its running work waits.', { exact: false })).toBeVisible()
  away = 'go_on'
  await page.reload()
  await expect(page.getByText('The work of this area goes on, and its record says for each text that nobody looked.')).toBeVisible()
  await expectAccessible(page)
})

test('a page without an answer of the settings still shows what holds', async ({ page, context, bench }) => {
  await bench.tell('harm', { area: 'shelter', harm: { places: { input: { sexual: 'refuse', threats: 'refuse' } }, tell: ['operator', 'approver'] } }).catch(() => {})
  await bench.signInAs(context, 'Ada', { shelter: ['administrator'] })
  await page.route('**/areas/shelter/settings', (route) => route.fulfill({ status: 500, contentType: 'application/json', body: JSON.stringify({ error: { code: 'internal', message: 'x', requestId: 'r-3' } }) }))
  const rules = await open(page, bench, 'shelter')
  await expect(rules.getByRole('term').first()).toBeVisible()
  await expect(rules.getByRole('alert')).toContainText('r-3')
  await expect(rules.getByRole('combobox')).toHaveCount(0)
})

test('a change of the other rules for texts waits: the card says so, leads to it, and offers nothing that could not be saved', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Ada', { nest: ['administrator'] })
  const setting = `${bench.address}/api/v1/areas/nest/settings/content`
  const settings = async () => (await (await page.request.get(`${bench.address}/api/v1/areas/nest/settings`)).json()).settings.find(({ name }: { name: string }) => name === 'content')
  const set = async (email: string) => {
    const { value, change } = await settings()
    const answer = await page.request.put(setting, { headers: { origin: new URL(bench.address).origin }, data: { value: { ...value, places: { ...value.places, to_model: { ...value.places.to_model, email } } }, replaces: change?.number ?? null, reason: 'For the newsletter' } })
    return (await answer.json()).state
  }
  expect(await set('hide')).toBe('changed')
  expect(await set('let_through')).toBe('waits')
  const rules = await open(page, bench, 'nest')
  await expect(rules).toContainText('Another change of the rules for texts waits for a second administrator. Nothing can be saved here until then.')
  await expect(rules.locator('button, select:enabled')).toHaveCount(0)
  await rules.getByRole('link', { name: 'Look at it' }).click()
  await expect(page.getByRole('heading', { name: 'Changes', level: 1 })).toBeVisible()
  await expect(page.getByRole('main')).toContainText('For the newsletter')
})
