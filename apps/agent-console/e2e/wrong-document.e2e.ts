/** Something in a document was wrong for a while (docs/agents/knowledge-bases.md): from the document to the answers that it has touched, and from there to people who look at them again. */
import type { Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { handIn } from './support/bases.ts'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { answerOf, talking } from './support/talk.ts'

const [AREA, BASE] = ['cited-scan', 'notes']
const main = (page: Page): Locator => page.getByRole('main')
const reads = (page: Page): Locator => page.locator('[data-reads]')
const chip = (page: Page): Locator => page.getByRole('group', { name: 'Which runs' }).getByRole('combobox', { name: 'Document read' })
const lamps = (more: string): string => `A lamp can be returned within 30 days.\n\n${more}`

async function looksRight(page: Page): Promise<void> {
  const size = page.viewportSize()!
  for (const width of [390, 320]) {
    await page.setViewportSize({ width, height: 800 })
    await fits(page)
    await expectAccessible(page)
  }
  await page.setViewportSize(size)
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectAccessible(page)
  }
}

test('from a wrong document to every answer that it has touched, and to people who look at them again', async ({ bench, context, browser }) => {
  test.slow()
  const file = `lamps-${crypto.randomUUID().slice(0, 8)}.md`
  await bench.tell('citedAnswers', { area: AREA })
  const olga = await browser.newContext()
  await bench.signInAs(olga, 'Olga Operates', { [AREA]: ['operator', 'editors', 'approver'] })
  await handIn(bench, olga, BASE, file, lamps('It costs 49 euros.'), AREA)
  const talk = await talking(bench, context, 'Can I return a lamp?', { area: AREA })
  await answerOf(talk, 1)
  await handIn(bench, olga, BASE, file, lamps('It costs 39 euros.'), AREA)
  await talk.write('And the second lamp?')
  await answerOf(talk, 2)
  // this answer reads nothing, and has the one before it
  await talk.write('Thank you')
  await answerOf(talk, 3)
  await handIn(bench, olga, BASE, file, lamps('It costs 49 euros, and not 39.'), AREA)

  const page = await olga.newPage()
  const ofDocument = `${bench.address}/areas/${AREA}/knowledge-bases/${BASE}/document?name=${file}`
  await page.goto(ofDocument)
  await reads(page).getByText('Which runs have read it').click()
  const rows = reads(page).locator('[data-read]')
  await expect(rows).toHaveCount(2)
  await expect(rows.first()).toContainText(/The text of version \d+.*1/)
  // the text of now was read by nobody, so nothing is chosen
  await expect(reads(page)).toContainText('Choose a version.')
  await looksRight(page)
  const wrong = (await rows.first().getAttribute('data-read'))!
  // the version is looked at, and then it is chosen already
  await rows.first().getByRole('link', { name: `The text of version ${wrong}` }).click()
  await expect(main(page)).toContainText('It costs 39 euros.')
  await reads(page).getByText('Which runs have read it').click()
  await expect(reads(page).getByRole('checkbox', { name: `Choose The text of version ${wrong}` })).toBeChecked()
  await reads(page).getByRole('link', { name: 'Show the runs that these versions have touched' }).click()

  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Runs')
  await expect(chip(page).locator('option:checked')).toHaveText(`Document read: ${BASE}/${file}, version ${wrong}, and what rests on it`)
  const list = main(page).locator('tbody tr')
  await expect(list).toHaveCount(2)
  await looksRight(page)

  // only those that have read it themselves
  await chip(page).selectOption({ label: 'Write its number …' })
  const form = page.getByRole('group', { name: 'Document read' })
  await expect(form.getByRole('textbox', { name: 'Numbers of documents, one on each line' })).toHaveValue(`knowledge/${BASE}/${file}`)
  await expect(form.getByRole('textbox', { name: /^Only these versions/ })).toHaveValue(wrong)
  const rests = form.getByRole('checkbox', { name: /^Also runs that rest on one/ })
  await expect(rests).toBeChecked()
  await looksRight(page)
  await rests.uncheck()
  await form.getByRole('button', { name: 'Show' }).click()
  await expect(list).toHaveCount(1)
  await expect(chip(page)).toBeFocused()
  await page.goBack()
  await expect(list).toHaveCount(2)

  // and people look at both again
  await main(page).getByRole('link', { name: 'Recheck these runs' }).click()
  await expect(main(page)).toContainText('2 runs')
  await expect(main(page)).toContainText(`Document read: ${BASE}/${file}, version ${wrong}, and what rests on it`)

  // somebody takes it out, and can still ask who has read it
  const gone = await olga.request.post(`${bench.address}/api/v1/areas/${AREA}/knowledge-bases/${BASE}/changes?wait=15`, { headers: { origin: new URL(bench.address).origin }, data: { remove: [file] } })
  expect([gone.ok(), gone.ok() ? '' : await gone.text()]).toEqual([true, ''])
  await page.goto(ofDocument)
  await expect(main(page)).toContainText('This document is not here')
  await reads(page).getByText('Which runs have read it').click()
  await expect(rows).toHaveCount(2)
  await looksRight(page)

  // whoever only changes documents hears how many, and has no way to the runs of others
  const eddie = await browser.newContext()
  await bench.signInAs(eddie, 'Eddie Editor', { [AREA]: ['editors'] })
  const his = await eddie.newPage()
  await his.goto(ofDocument)
  await reads(his).getByText('Which runs have read it').click()
  await expect(reads(his).locator('[data-read]')).toHaveCount(2)
  await expect(reads(his).getByRole('link', { name: /Show the runs/ })).toHaveCount(0)
  await expect(reads(his).getByRole('checkbox')).toHaveCount(0)
  await looksRight(his)

  // in German, on both pages
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await page.reload()
  await reads(page).getByText('Welche Läufe es gelesen haben').click()
  await reads(page).getByRole('checkbox', { name: `Der Text von Version ${wrong} auswählen` }).check()
  await looksRight(page)
  await reads(page).getByRole('link', { name: 'Läufe zeigen, die diese Versionen berührt haben' }).click()
  await expect(list).toHaveCount(2)
  await looksRight(page)
  await page.getByRole('group', { name: 'Welche Läufe' }).getByRole('combobox', { name: 'Gelesenes Dokument' }).selectOption({ label: 'Nummer schreiben …' })
  await looksRight(page)
})
