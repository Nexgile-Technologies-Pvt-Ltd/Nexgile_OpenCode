/** Pictures that a model made for an agent (#2027): marked on every page and in the file, one of two proposals is chosen, and what a refusal says to a person. */
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits, THUMB } from './support/fits.ts'
import { heardOn, listen } from './support/heard.ts'
import { answerOf, talking } from './support/talk.ts'

interface Drawing { name: string; words: string; size?: 'square' | 'wide' | 'tall'; number?: number; agent?: string; model?: string }
const WAY: Drawing = { name: 'Way of a parcel', words: 'The way of a parcel through our stock, in four steps, without words', number: 2 }
const SHELF: Drawing = { name: 'Shelf', words: 'A shelf with four parcels', size: 'square' }
/** What a program finds in the file when somebody asks it where the picture is from. */
const MARK = 'http://cv.iptc.org/newscodes/digitalsourcetype/trainedAlgorithmicMedia'
const MARKED = 'Picture made by a model, marked as such'

async function open(bench: Bench, context: BrowserContext, draws: Drawing[], { name = 'Olga', roles = ['operator'], at = -1 } = {}) {
  const made: { run: string; files: string[] } = await bench.tell('files', { area: 'gouache', files: [{ name: 'order.png' }], writes: draws.map((one) => ({ draws: one })) })
  await bench.signInAs(context, name, { gouache: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/gouache/runs/${made.run}/files/${made.files.at(at)}`)
  return { page, ...made }
}
const main = (page: Page): Locator => page.getByRole('main')
const group = (page: Page, name = 'What the run made'): Locator => page.getByRole('region', { name })
const row = (page: Page, name: string): Locator => group(page).getByRole('listitem').filter({ hasText: name })
const shown = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true })
const drawn = (page: Page | Locator, name: string): Locator => page.getByRole('img', { name: `${name}: a picture that a model made` })
const phone = (browser: Browser, options: BrowserContextOptions): Promise<BrowserContext> => browser.newContext({ hasTouch: true, isMobile: true, locale: 'de-DE', ...options })
/** The browser has loaded it, and it is not an empty frame. */
const isThere = async (picture: Locator) => {
  // a picture is asked for when somebody comes near it
  await picture.evaluate((one) => one.scrollIntoView({ block: 'center' }))
  await expect(picture).toBeVisible()
  await expect.poll(() => picture.evaluate((one: HTMLImageElement) => one.naturalWidth)).toBeGreaterThan(0)
}

test('two proposals stand at the run, marked as made by a model, and so is the file that somebody downloads', async ({ context, bench }) => {
  const { page, run, files } = await open(bench, context, [WAY])
  await expect(group(page).getByRole('listitem')).toHaveCount(2)
  for (const name of ['Way of a parcel 1.png', 'Way of a parcel 2.png']) await expect(row(page, name)).toContainText(MARKED)
  const view = shown(page, 'Way of a parcel 2.png')
  await isThere(drawn(view, 'Way of a parcel 2.png'))
  await expect(view).toContainText(/Picture · \d+ kB · made by a model for the agent “illustrator”, and marked as such · /)
  await expect(view.getByRole('figure')).toContainText(`${MARKED}The model made-up-image-1 made this picture. It is marked as such here, and in the file itself when somebody downloads it. 1,536 × 1,024 pixels`)
  await expectAccessible(page)
  await view.getByText('What the model was told to draw').click()
  await expect(view).toContainText(WAY.words)
  await expectAccessible(page)

  const [download] = await Promise.all([page.waitForEvent('download'), row(page, 'Way of a parcel 1.png').getByRole('link', { name: 'Download: Way of a parcel 1.png' }).click()])
  expect(download.suggestedFilename()).toBe('Way of a parcel 1.png')
  const bytes = await (await context.request.get(`${bench.address}/api/v1/areas/gouache/files/${files[1]}/content`)).body()
  expect(bytes.includes(MARK)).toBe(true)

  // the other proposal is one press away, and the address of the page names it
  await row(page, 'Way of a parcel 1.png').getByRole('link', { name: `Way of a parcel 1.png ${MARKED}` }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${run}/files/${files[1]}$`))
  await isThere(drawn(shown(page, 'Way of a parcel 1.png'), 'Way of a parcel 1.png'))
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    for (const width of [1440, 1280, 640]) {
      await page.setViewportSize({ width, height: 900 })
      await fits(page)
    }
    await expectAccessible(page)
  }
})

test('the list of all files of the area says it too', async ({ context, bench }) => {
  const { page, files } = await open(bench, context, [SHELF], { roles: ['auditor'] })
  await page.goto(`${bench.address}/areas/gouache/files`)
  await expect(main(page).getByRole('rowheader').filter({ has: page.locator(`a[href$="${files[1]}"]`) })).toContainText('Shelf.pngPicture made by a model')
  await expectAccessible(page)
})

test('the record of the run says that a model made it, with which words and with which model', async ({ context, bench }) => {
  const { page, run } = await open(bench, context, [SHELF])
  await page.goto(`${bench.address}/areas/gouache/runs/${run}`)
  await expect(main(page)).toContainText('had a picture made by a model, and it is marked as such')
  await expect(main(page)).toContainText(SHELF.words)
  await expect(main(page)).toContainText('made-up-image-1')
})

test('a second picture with the same name is its next version, and both stand beside each other', async ({ context, bench }) => {
  await listen(context)
  const { page } = await open(bench, context, [SHELF, { ...SHELF, words: 'A shelf with four parcels, and one of them is open' }])
  await expect(row(page, 'Shelf.png')).toContainText(`${MARKED} · version 2`)
  const view = shown(page, 'Shelf.png')
  await isThere(drawn(view, 'Shelf.png'))
  await view.getByRole('button', { name: 'Compare with 1' }).click()
  await expect(drawn(view, 'Shelf.png')).toHaveCount(2)
  for (const picture of await drawn(view, 'Shelf.png').all()) await isThere(picture)
  await expectAccessible(page)
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text.trim())).toContain('Version 1 and version 2 stand beside each other. Pictures are not compared in words.')
  await page.setViewportSize({ width: 320, height: 800 })
  await fits(page)
})

test('whoever is asked which of two proposals they want sees both, chooses one, and opens no other file of the case', async ({ context, browser, bench }) => {
  const { run, files } = await open(bench, context, [WAY, SHELF])
  const { id } = await bench.tell('question', {
    area: 'gouache', run, role: 'trainer', title: 'Which picture for the training page?', text: `Here are two: ${files[1]} and ${files[2]}.`,
    form: { type: 'object', properties: { choice: { type: 'string', enum: ['1', '2'], title: 'Which one?' } }, required: ['choice'] },
  })
  const trainer = await browser.newContext()
  await bench.signInAs(trainer, 'Tara', { gouache: ['trainer'] })
  const page = await trainer.newPage()
  await page.goto(`${bench.address}/areas/gouache/inbox/${id}`)
  for (const name of ['Way of a parcel 1.png', 'Way of a parcel 2.png']) {
    await expect(main(page)).toContainText(name)
    await main(page).getByRole('button', { name: new RegExp(`: ${name}$`) }).click()
    await isThere(drawn(main(page), name))
  }
  await expect(main(page).getByText(MARKED, { exact: true })).toHaveCount(2)
  await expectAccessible(page)
  const opens = async (file: string) => (await trainer.request.get(`${bench.address}/api/v1/areas/gouache/files/${file}/content`)).status()
  expect([await opens(files[1]!), await opens(files[2]!), await opens(files[3]!), await opens(files[0]!)]).toEqual([200, 200, 404, 404])
  await main(page).getByRole('radio', { name: '2' }).check()
  await main(page).getByRole('button', { name: 'Send the answer' }).click()
  await expect(main(page)).toContainText('Your answer to “Which picture for the training page?” is in.')
  await trainer.close()
})

test('in a conversation the proposals stand below the answer, and a refusal says in plain words why there is none', async ({ context, bench }) => {
  const { page, write, get, conversation } = await talking(bench, context, 'Draw 2 pictures of the way of a parcel through our stock', { area: 'talk-drawing' })
  await expect(main(page)).toContainText('Here are 2 proposals. Which one do you like?')
  await expect(main(page).getByText('had pictures made 1 time')).toBeVisible()
  const pictures = main(page).getByRole('figure')
  await expect(pictures).toHaveCount(2)
  for (const number of [1, 2]) {
    await isThere(drawn(main(page), `Way of a parcel ${number}.png`))
    await expect(pictures.nth(number - 1)).toContainText('A picture made by a model, marked as such')
  }
  await expectAccessible(page)
  // both are there after a reload too
  await page.reload()
  await expect(pictures).toHaveCount(2)
  const after = async (turn: number, words: string) => {
    await write(words)
    await expect.poll(async () => (await answerOf({ get, conversation }, turn)).state).toBe('answered')
  }
  // a person by name: our rule, before anything goes out
  await after(2, 'Draw 1 picture of Ilka Brandtner beside a shelf')
  await expect(main(page)).toContainText('I have no picture for you.')
  // the provider refuses the words, and nobody asks it again with others
  await after(3, 'Draw 1 picture of [refuse] a shelf')
  await expect(main(page).getByText(/I have no picture for you\. .*refuses these words/)).toBeVisible()
  await expect(pictures).toHaveCount(2)
  await expectAccessible(page)
  await fits(page)
})

test('on a phone in German, with a name that is long, and with the keyboard', async ({ browser, bench }) => {
  const context = await phone(browser, { viewport: { width: 320, height: 640 } })
  const name = `Weg eines Pakets durch das Lager der Donaudampfschifffahrtsgesellschaft ${'ä'.repeat(50)} شركة المثال`
  const { page } = await open(bench, context, [{ ...SHELF, name }, { ...SHELF, name, words: `${'Donaudampfschifffahrt'.repeat(12)} <b>ohne</b> Wörter` }])
  const made = group(page, 'Was der Lauf erstellt hat')
  await expect(made).toContainText('Von einem Modell erstelltes Bild, als solches gekennzeichnet · Version 2')
  await isThere(page.getByRole('img', { name: /: ein Bild, das ein Modell erstellt hat$/ }))
  await fits(page)
  const words = page.getByText('Was das Modell zeichnen sollte')
  await words.focus()
  await page.keyboard.press('Enter')
  await expect(main(page)).toContainText('<b>ohne</b> Wörter')
  await fits(page)
  for (const control of [words, page.getByRole('button', { name: 'Mit 1 vergleichen' }), page.getByRole('link', { name: /^Herunterladen/ }).last()]) expect((await control.boundingBox())!.height).toBeGreaterThan(THUMB)
  await expectAccessible(page)
  await context.close()
})

test('an administrator reads who makes the pictures, what one costs, and tests the model', async ({ context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { gouache: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/gouache/models`)
  const card = main(page).getByRole('region', { name: 'Role “picture”', exact: true })
  await expect(card).toContainText('One picture costs USD 0.05 at most. An agent can ask for 4 at once.')
  await expect(card).toContainText('So far this was tried with a made-up service that follows the documents of the maker, and not with a real account.')
  await expect(card).toContainText('made-up-image-1')
  await card.getByRole('button', { name: 'Test' }).click()
  await expect(page.getByRole('status').first()).toContainText('The test is over: 1 of 1 is good.')
  await card.getByText('Can do 1 of 1').click()
  await expect(card.getByText(/^Makes pictures, /)).toBeVisible()
  await expectAccessible(page)

  await page.goto(`${bench.address}/areas/gouache/models/choose?kind=pictures`)
  const table = main(page).getByRole('table', { name: 'Choose a model' })
  await expect(table.getByRole('row').filter({ hasText: 'made-up-image-1' })).toContainText('at most USD 0.05 for each picture')
  await expect(table).toContainText('Makes pictures for agents')
  await expectAccessible(page)
  await table.getByRole('link', { name: 'made-up-image-1' }).click()
  await expect(main(page)).toContainText('A model that makes pictures is chosen in the settings of the area, with its price for each picture.')
  await expectAccessible(page)
  await fits(page)
})
