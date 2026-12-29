/** Files that a run has written (#2025): their pages, their versions and what is different between them, without a download, and the yes that is for exactly one of them. */
import type { Browser, BrowserContext, BrowserContextOptions, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { heardOn, listen } from './support/heard.ts'
import { answerOf, invoice, talking } from './support/talk.ts'

interface Writing { content: string; name?: string; as?: string; data?: object; agent?: string; template?: string; pdf?: boolean }
const letter = (days: number, more = ''): Writing => ({
  name: 'Letter to the supplier', template: 'claim.docx',
  content: `# Claim about the delivery 4711\n\nDear Ms Example,\n\nplease send the parts that are missing within ${days} days.\n${more}\n| Part | Ordered | Came |\n| --- | --- | --- |\n| Pump P-20 | 12 | 3 |\n\nKind regards`,
})
const DIFFERENCES: Writing = { name: 'Differences', as: 'xlsx', content: 'Differences', data: Array.from({ length: 14 }, (_, n) => ({ part: `P-${n + 1}`, ordered: 12, came: n })) as object }
/** More than two pages of the made-up service that prints. */
const LONG: Writing = { name: 'Terms', content: Array.from({ length: 60 }, (_, n) => `Paragraph ${n + 1} of the terms.`).join('\n\n') }

async function open(bench: Bench, context: BrowserContext, area: string, writes: Writing[], { roles = ['operator'], at = -1, went = [] as object[] } = {}) {
  const made: { run: string; files: string[] } = await bench.tell('files', { area, files: [{ name: 'invoice.png' }], writes, went })
  await bench.signInAs(context, 'Olga', { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/runs/${made.run}/files/${made.files.at(at)}`)
  return { page, ...made }
}
const group = (page: Page, name = 'What the run made'): Locator => page.getByRole('region', { name })
const row = (page: Page, name: string): Locator => group(page).getByRole('listitem').filter({ hasText: name })
const shown = (page: Page, name: string): Locator => page.getByRole('region', { name, exact: true })
const picture = (page: Page, name: string | RegExp = /^Page 1 of/): Locator => page.getByRole('img', { name })
const fits = async (page: Page) => expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
const phone = (browser: Browser, options: BrowserContextOptions): Promise<BrowserContext> => browser.newContext({ hasTouch: true, isMobile: true, locale: 'de-DE', ...options })

test('a letter in two versions: its pages stand there without a download, and what has changed is marked', async ({ context, bench }) => {
  await listen(context)
  const { page, run, files } = await open(bench, context, 'scribe', [letter(30), DIFFERENCES, letter(14, '\nWithout them our line stands still.\n')])
  const view = shown(page, 'Letter to the supplier.docx')
  await expect(picture(page, /^Page 1 of 1 of Letter to the supplier\.docx$/)).toBeVisible()
  // the list says what each one is, also how many pages somebody has just counted
  await expect(group(page).getByRole('listitem')).toHaveCount(2)
  await expect(row(page, 'Letter to the supplier.docx')).toContainText('1 page, from the template “claim” · version 2')
  await expect(row(page, 'Differences.xlsx')).toContainText('1 sheet, 15 rows')
  await expect(group(page, 'What came in').getByRole('listitem')).toHaveCount(1)
  await expect(view).toContainText(/Word document · \d+ kB · written by the workflow from the template “claim\.docx” · /)
  await expectAccessible(page)

  // the file itself is one press away, in the list and beside its pages
  const [download] = await Promise.all([page.waitForEvent('download'), row(page, 'Letter to the supplier.docx').getByRole('link', { name: 'Download: Letter to the supplier.docx' }).click()])
  expect(download.suggestedFilename()).toBe('Letter to the supplier.docx')
  await expect(view.getByRole('link', { name: 'Download: Letter to the supplier.docx' })).toHaveAttribute('href', new RegExp(`/files/${files[3]}/content$`))

  // the words of it, for whoever does not see the picture
  await view.getByText('The text of this file').click()
  await expect(view.getByRole('region', { name: 'The text of Letter to the supplier.docx' })).toContainText('please send the parts that are missing within 14 days.')
  await expectAccessible(page)

  const versions = view.getByRole('combobox', { name: 'Version' })
  await expect(versions).toHaveValue(files[3]!)
  await expect(versions.getByRole('option')).toHaveText(['Version 2 of 2', /^Version 1, .*2026/])
  await view.getByRole('button', { name: 'Compare with 1' }).click()
  const compared = view.getByRole('region', { name: 'What has changed from version 1 to version 2' })
  await expect(compared).toContainText('1 place is different. What went is struck through, and what came is bold.')
  await expect(compared.locator('del')).toHaveText(['Gone: 30'])
  await expect(compared.locator('ins')).toHaveText(['New: 14', /New:\s+Without them our line stands still\./])
  await expect.poll(async () => (await heardOn(page)).filter(({ by }) => by === 'voice').map(({ text }) => text.trim())).toContain('1 place is different. What went is struck through, and what came is bold.')
  await expect(picture(page)).toHaveCount(0)
  await expectAccessible(page)
  await view.getByRole('button', { name: 'Compare with 1' }).click()
  await expect(picture(page)).toBeVisible()

  // the older version has an address of its own, and the row of the letter stays chosen
  await versions.focus()
  await versions.selectOption(files[1]!)
  await expect(page).toHaveURL(new RegExp(`/runs/${run}/files/${files[1]}$`))
  await expect(view).toContainText('This is version 1. The newest one is version 2.')
  await expect(versions).toBeFocused()
  await expect(row(page, 'Letter to the supplier.docx').getByRole('link').first()).toHaveAttribute('aria-current', 'true')
  await page.reload()
  await expect(view).toContainText('This is version 1. The newest one is version 2.')
  await expect(view).toContainText('written by the workflow')
  // the other one is the newer one now, and the comparison still goes from the older to the newer
  await view.getByRole('button', { name: 'Compare with 2' }).click()
  await expect(view.getByRole('region', { name: 'What has changed from version 1 to version 2' })).toContainText('1 place is different.')
  await page.goBack()
  await expect(versions).toHaveValue(files[3]!)
})

test('a long letter has pages to go through, a table has its rows, and a text its lines', async ({ context, bench }) => {
  const { page, run } = await open(bench, context, 'quill', [{ name: 'Note', as: 'md', content: '# A note\n\nTwo <b>signs</b>: <w:p> and =1+1' }, DIFFERENCES, LONG])
  await expect(picture(page, 'Page 1 of 3 of Terms.docx')).toBeVisible()
  await page.getByRole('button', { name: 'Next page' }).click()
  await expect(page).toHaveURL(/\/2$/)
  await expect(picture(page, 'Page 2 of 3 of Terms.docx')).toBeVisible()
  await page.reload()
  await expect(picture(page, 'Page 2 of 3 of Terms.docx')).toBeVisible()
  await row(page, 'Differences.xlsx').getByRole('link').first().click()
  await expect(shown(page, 'Differences.xlsx').getByRole('table')).toContainText('P-14')
  await expect(shown(page, 'Differences.xlsx').getByRole('button', { name: /Compare/ })).toHaveCount(0)
  await expectAccessible(page)
  await row(page, 'Note.md').getByRole('link').first().click()
  await expect(shown(page, 'Note.md').getByRole('region', { name: 'The text of Note.md' })).toContainText('Two <b>signs</b>: <w:p> and =1+1')
  await expectAccessible(page)
  // an address with a file of nobody, and one with a page that is not there
  await page.goto(`${bench.address}/areas/quill/runs/${run}/files/file-00000000-0000-4000-8000-000000000000`)
  await expect(page.getByText('This file is not here. It was deleted, it does not belong to this case, or it is not for you. Choose one from the list.')).toBeVisible()
})

test('rows and versions: three of a table, each compared with any other, and one with the same words', async ({ context, bench }) => {
  const table = (came: number): Writing => ({ name: 'Differences', as: 'csv', content: 'Differences', data: [{ part: 'P-1', came }, { part: 'P-2', came: 5 }] })
  const { page, files } = await open(bench, context, 'inkwell', [table(1), table(2), table(3), { name: 'Offer', content: 'Nothing in **common** with the other' }, { name: 'Offer', content: 'Nothing in common with the other' }])
  // the words are the same, the look is another
  await page.getByRole('button', { name: 'Compare with 1' }).click()
  await expect(shown(page, 'Offer.docx')).toContainText('The words of both versions are the same. Their look or a picture can still be different.')
  await row(page, 'Differences.csv').getByRole('link').first().click()
  const view = shown(page, 'Differences.csv')
  await expect(view.getByRole('table')).toContainText('P-2')
  await view.getByRole('button', { name: 'Compare with 2' }).click()
  await expect(view.locator('del')).toHaveText(['Gone: 2'])
  await view.getByRole('combobox', { name: 'Compare with' }).selectOption(files[1]!)
  await expect(view.getByRole('region', { name: 'What has changed from version 1 to version 3' })).toBeVisible()
  await expect(view.locator('del')).toHaveText(['Gone: 1'])
  await expectAccessible(page)
})

test('the service that prints is away: the text stands there, and the pages come when it is back', async ({ context, bench }) => {
  await bench.tell('printer', { isAway: true })
  try {
    const { page } = await open(bench, context, 'blotter', [letter(30)])
    const view = shown(page, 'Letter to the supplier.docx')
    await expect(view).toContainText('The pages cannot be drawn at the moment. They come by themselves. Until then, this is the text of the file.')
    await expect(view.getByRole('region', { name: /^The text of/ })).toContainText('Pump P-20')
    await expectAccessible(page)
    // it takes its time: the page says that it waits
    await bench.tell('printer', { waits: 3_000 })
    await page.reload()
    await expect(view).toContainText('The pages are being drawn. A long file takes a minute.')
    await expect(picture(page)).toBeVisible()
  } finally {
    await bench.tell('printer', {})
  }
})

test('nothing is done before somebody has said yes, and the yes is for exactly the version that stands there', async ({ context, browser, bench }) => {
  const { page, run, files } = await open(bench, context, 'typeset', [letter(30), letter(14)])
  const ask = (file: string) => bench.tell('ask', { area: 'typeset', run, role: 'typeset-lead', title: 'Send the letter', amount: null, limits: [], input: { to: 'supplier@parts.test', letter: file }, requestKey: `send ${file}` })
  const { id } = await ask(files[2]!)
  await page.reload()
  await expect(shown(page, 'Letter to the supplier.docx')).toContainText('Nothing is done with this version before “typeset lead” has said yes.')
  await shown(page, 'Letter to the supplier.docx').getByRole('combobox', { name: 'Version' }).selectOption(files[1]!)
  await expect(shown(page, 'Letter to the supplier.docx')).toContainText('This is version 1.')
  await expect(page.getByText('Nothing is done with this version')).toHaveCount(0)

  const lead = await browser.newContext()
  await bench.signInAs(lead, 'Ada', { typeset: ['typeset-lead'] })
  const inbox = await lead.newPage()
  await inbox.goto(`${bench.address}/areas/typeset/inbox/${id}`)
  const behind = inbox.getByRole('region', { name: 'The files of the case' })
  await expect(behind).toContainText('written by the workflow from the template “claim.docx”')
  // it is open at once, because the action names it
  await expect(picture(inbox, 'Page 1 of 1 of Letter to the supplier.docx')).toBeVisible()
  await behind.getByRole('button', { name: 'Compare with 1' }).click()
  await expect(behind.locator('ins')).toHaveText(['New: 14'])
  await expectAccessible(inbox)
  await behind.getByRole('combobox', { name: 'Version' }).selectOption(files[1]!)
  await expect(behind).toContainText('Your decision is about another version than the one that is shown here.')
  await behind.getByRole('button', { name: /^Close the pages/ }).click()
  await expect(behind.getByRole('combobox')).toHaveCount(0)

  // a newer version has come since the question was asked
  const { id: older } = await ask(files[1]!)
  await inbox.goto(`${bench.address}/areas/typeset/inbox/${older}`)
  await expect(behind).toContainText('Your decision is about version 1. A newer one is there now: version 2.')
  await lead.close()
})

test('whoever is asked whether a letter is right reads it on the page of the question, and no other file of the case', async ({ context, browser, bench }) => {
  const { run, files } = await open(bench, context, 'errata', [letter(30), letter(14)])
  const { id } = await bench.tell('question', { area: 'errata', run, role: 'errata-reader', title: 'Is the letter right?', text: `Is the new letter right? It is ${files[2]}, and the one before was ${files[1]}.`, form: { type: 'object', properties: { answer: { type: 'string', title: 'Is it right?' } }, required: ['answer'] } })
  const reader = await browser.newContext()
  await bench.signInAs(reader, 'Rita', { errata: ['errata-reader'] })
  const page = await reader.newPage()
  await page.goto(`${bench.address}/areas/errata/inbox/${id}`)
  const main = page.getByRole('main')
  await expect(main.getByRole('link', { name: 'Letter to the supplier.docx' })).toHaveCount(2)
  await main.getByRole('textbox', { name: 'Is it right?' }).fill('The name of Ms Example')
  await main.getByRole('button', { name: 'Look at the pages: Letter to the supplier.docx' }).first().click()
  await expect(picture(page, 'Page 1 of 1 of Letter to the supplier.docx')).toBeVisible()
  await main.getByRole('button', { name: 'Compare with 1' }).click()
  await expect(main.locator('ins')).toHaveText(['New: 14'])
  await expectAccessible(page)
  await main.getByRole('button', { name: /^Close the pages/ }).click()
  await expect(picture(page)).toHaveCount(0)
  // what somebody has begun to write is still there
  await expect(main.getByRole('textbox', { name: 'Is it right?' })).toHaveValue('The name of Ms Example')
  const opens = async (file: string) => (await reader.request.get(`${bench.address}/api/v1/areas/errata/files/${file}/content`)).status()
  expect([await opens(files[2]!), await opens(files[0]!)]).toEqual([200, 404])
  await reader.close()

  // an employee answers on the pages for employees, and reads the same there
  const employee = await browser.newContext()
  await bench.signInAs(employee, 'Emil', { errata: ['employee', 'errata-reader'] })
  const work = await employee.newPage()
  await work.goto(`${bench.address}/work/errata/cases/asked/${id}`)
  const question = work.getByRole('main')
  await expect(question).toContainText('Is the new letter right? It is Letter to the supplier.docx, and the one before was Letter to the supplier.docx.')
  await question.getByRole('button', { name: 'Look at the pages: Letter to the supplier.docx' }).first().click()
  await expect(picture(work, 'Page 1 of 1 of Letter to the supplier.docx')).toBeVisible()
  await expectAccessible(work)
  await employee.close()
})

test('on a phone in German, with the keyboard, and with a name that is long', async ({ browser, bench }) => {
  const context = await phone(browser, { viewport: { width: 360, height: 740 } })
  const name = `Schreiben an die Donaudampfschifffahrtsgesellschaft über zwölf Pumpen ${'ä'.repeat(60)} شركة المثال`
  const { page } = await open(bench, context, 'galley', [{ ...letter(30), name }, { ...letter(14), name, agent: 'clerk' }])
  await expect(picture(page, /^Seite 1 von 1 von/)).toBeVisible()
  await expect(group(page, 'Was der Lauf erstellt hat')).toContainText('1 Seite, aus der Vorlage „claim“ · Version 2')
  await expect(page.getByRole('main')).toContainText('vom Agenten „clerk“ geschrieben, aus der Vorlage „claim.docx“')
  await fits(page)
  for (const control of [page.getByRole('button', { name: 'Mit 1 vergleichen' }), page.getByRole('combobox', { name: 'Version' }), page.getByRole('link', { name: /^Herunterladen/ }).first(), page.getByRole('link', { name: /^Herunterladen/ }).last()]) {
    const box = await control.boundingBox()
    expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44)
  }
  await expectAccessible(page)
  await page.getByRole('button', { name: 'Mit 1 vergleichen' }).focus()
  await page.keyboard.press('Enter')
  await expect(page.locator('ins')).toHaveText(['Neu: 14'])
  await fits(page)
  await expectAccessible(page)
  await context.close()
})

test('in a conversation the letter of the agent stands below the answer, and a person looks at its pages and at what is new in the next one', async ({ bench, context }) => {
  const number = invoice()
  const { page, write, get, conversation } = await talking(bench, context, `Write a letter about ${number}, please`, { area: 'talk-letter' })
  const name = `Letter about ${number}.docx`
  const main = page.getByRole('main')
  await expect(main).toContainText(`The letter about ${number} is there.`)
  await expect(main.getByText('wrote 1 file')).toBeVisible()
  const letter = page.getByRole('figure').filter({ hasText: name })
  await expect(letter).toContainText('Word document')
  await letter.getByRole('button', { name: `Look at the pages: ${name}` }).click()
  await expect(letter.getByRole('img', { name: `Page 1 of 1 of ${name}` })).toBeVisible()
  await expectAccessible(page)
  // the same letter with other words is its second version, and the first one stays below the first answer
  await write(`Write a letter about ${number} in 14 days`)
  await expect(letter).toHaveCount(2)
  await expect.poll(async () => (await answerOf({ get, conversation }, 2)).state).toBe('answered')
  await letter.nth(1).getByRole('button', { name: `Look at the pages: ${name}` }).click()
  await expect(letter.nth(1)).toContainText('Version 2 of 2')
  await letter.nth(1).getByRole('button', { name: 'Compare with 1' }).click()
  await expect(letter.nth(1).locator('ins')).toHaveText([/^New:\s+in 14 days$/])
  await expectAccessible(page)
  await fits(page)
})

const IN_LIBRARY = { connection: 'contracts', kind: 'sharepoint', there: '01ABC' }
const AT_TICKET = { connection: 'tickets', kind: 'servicenow', there: '0b1c' }

test('below the files stands where they went, and the way there opens in a new tab', async ({ context, bench }) => {
  // the pages of the other systems, which a test does not ask
  await context.route(/^https:\/\/[a-z]+\.example\.com\//, (route) => route.fulfill({ contentType: 'text/html', body: `<title>There</title>` }))
  const { page } = await open(bench, context, 'outbox', [letter(30), DIFFERENCES], {
    went: [
      { file: 1, is: { ...IN_LIBRARY, folder: 'Claims/2026', address: 'https://files.example.com/Claims/2026/Letter.docx' } },
      { file: 1, is: { ...AT_TICKET, table: 'incident', record: 'INC0012', address: 'https://desk.example.com/incident.do?sys_id=12' } },
      { file: 2, is: { connection: 'archive', kind: 'sftp', there: '2026/Differences.xlsx', folder: '2026' } }, { gone: { connection: 'archive', kind: 'sftp', there: '2026/Differences.xlsx' } },
    ],
  })
  const went = page.getByRole('region', { name: 'Where the files went' })
  const lines = went.getByRole('listitem')
  await expect(lines).toHaveCount(3)
  await expect(lines.nth(0)).toContainText(/^Put into SharePoint, folder Claims\/2026, at \d\d:\d\dLetter to the supplier\.docx · contractsOpen$/)
  await expect(lines.nth(1)).toContainText(/^Added to ticket INC0012 in ServiceNow, at \d\d:\d\dLetter to the supplier\.docx · tickets/)
  await expect(lines.nth(2)).toContainText(/^Put into archive, folder 2026, at \d\d:\d\dDifferences\.xlsxTaken away again at \d\d:\d\d$/)
  await expectAccessible(page)
  const opened = context.waitForEvent('page')
  await lines.nth(0).getByRole('link', { name: 'Open Letter to the supplier.docx in SharePoint' }).click()
  const there = await opened
  await expect(there).toHaveURL('https://files.example.com/Claims/2026/Letter.docx')
  // the page over there does not hear from which case somebody came
  expect(await there.evaluate(() => [document.referrer, window.opener])).toEqual(['', null])
  // and the whole record says the same
  await page.goto(page.url().replace(/\/files.*$/, '/events'))
  await expect(page.getByRole('main')).toContainText('A file is in “contracts” now.')
  await expect(page.getByRole('main')).toContainText('A file was taken away from “archive”.')
})

test('where files went, on a phone in German and at twice the size, with a folder that is long', async ({ browser, bench }) => {
  const context = await phone(browser, { viewport: { width: 320, height: 700 } })
  const folder = `Schadensfälle/${'Donaudampfschifffahrt'.repeat(6)}/2026`
  const { page } = await open(bench, context, 'courier', [letter(30)], { went: [{ file: 1, is: { ...IN_LIBRARY, folder, address: 'https://files.example.com/x', isNew: false } }] })
  const line = page.getByRole('region', { name: 'Wohin die Dateien gingen' }).getByRole('listitem')
  await expect(line).toContainText(`Abgelegt in SharePoint, Ordner ${folder}, um `)
  await expect(line).toContainText('dort lag schon eine mit diesem Namen')
  const box = await line.getByRole('link', { name: /^Öffnen/ }).boundingBox()
  expect(Math.min(box!.width, box!.height)).toBeGreaterThanOrEqual(44)
  await fits(page)
  await expectAccessible(page)
  await context.close()
})
