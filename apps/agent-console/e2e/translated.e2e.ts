/**
 * The Console while the browser translates it, for whoever reads neither English nor German. The translator (`@nexgile/ui/translator`) does to the
 * page what Chrome's does: it takes each text out and puts others in its place, here the same in « ».
 */
import type { Locator, Page } from '@playwright/test'
import { translate } from '@nexgile/ui/translator'
import { expect, test } from './support/bench.ts'
import { atWork } from './support/work.ts'

const main = (page: Page): Locator => page.getByRole('main')
const said = (words: string): string => `«${words}»`
/** What ends a page: React does not find what it wants to take away. */
const errorsOf = (page: Page): string[] => {
  const errors: string[] = []
  // so WebKit names a question of the page that nobody waits for any more, because the next page comes
  page.on('pageerror', ({ message }) => void (message.endsWith('due to access control checks.') || errors.push(message)))
  page.on('console', (one) => { if (one.type() === 'error' && /not a child|NotFoundError/.test(one.text())) errors.push(one.text()) })
  return errors
}

test('an employee asks, reads the answer and goes from page to page', async ({ bench, browser }) => {
  const context = await browser.newContext({ locale: 'pl-PL' })
  const { page } = await atWork(bench, context, { area: 'desk-one' })
  const errors = errorsOf(page)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Refunds')
  await page.evaluate(translate, false)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(said('Refunds'))
  const field = page.getByRole('textbox')
  for (const time of [1, 2]) {
    await field.fill('What are the rules?')
    await field.press('Enter')
    // the answer grows word by word on the translated page, and stands there once
    await expect(main(page).getByRole('listitem').filter({ hasText: 'Within 30 days.' }).locator('strong')).toHaveText(Array(time).fill(said('Within 30 days.')))
    await expect(field).toHaveValue('')
  }
  await expect(main(page).getByRole('list', { name: 'Messages' }).getByText(said('What are the rules?'))).toHaveCount(2)
  for (const to of ['forms', 'cases', 'chat']) {
    await page.locator(`a[href$="/work/desk-one/${to}"]`).first().click()
    await expect(page).toHaveURL(new RegExp(`/work/desk-one/${to}`))
    await expect(page.getByRole('heading', { level: 1 })).toHaveText(/^«[^«»]+»$/)
  }
  expect(errors).toEqual([])
  await context.close()
})

test('every page of an area changes its words when somebody chooses the other language, and no old word stays', async ({ bench, context }) => {
  test.setTimeout(180_000)
  await bench.signInAs(context, 'Adam Admin', { finance: ['administrator', 'builder', 'operator', 'auditor'] })
  const page = await context.newPage()
  const errors = errorsOf(page)
  await page.goto(`${bench.address}/areas/finance/overview`)
  await expect(page.getByRole('navigation').first().getByRole('link', { name: 'Overview' })).toBeVisible()
  const paths = await page.getByRole('navigation').first().getByRole('link').evaluateAll((links) => links.map((link) => (link as HTMLAnchorElement).href))
  expect(paths.length).toBeGreaterThan(10)
  const words = async (): Promise<string[]> => (await main(page).innerText()).split('\n').map((line) => line.replace(/\d+/g, '0').trim()).filter((line) => line !== '')
  const ready = async (): Promise<void> => {
    await expect(page.getByRole('heading', { level: 1 })).toBeVisible()
    await page.waitForLoadState('networkidle')
    await page.evaluate(translate, true)
  }
  const wrong: string[] = []
  for (const path of paths) {
    await page.goto(path)
    await ready()
    await page.getByRole('banner').getByRole('combobox').selectOption('Deutsch')
    await expect(page.locator('html')).toHaveAttribute('lang', 'de')
    await page.waitForLoadState('networkidle')
    const changed = await words()
    await page.reload()
    await ready()
    const fresh = await words()
    const old = changed.filter((line) => !fresh.includes(line))
    if (old.length > 0) wrong.push(`${new URL(path).pathname}: ${old.join(' | ')}`)
    await page.getByRole('banner').getByRole('combobox').selectOption('English')
  }
  expect(wrong).toEqual([])
  expect(errors).toEqual([])
})

test('two lines for a field of one line stay two words, and what does not fit is said', async ({ bench, context }) => {
  await bench.signInAs(context, 'Adam Admin', { treasury: ['administrator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/treasury/limits?new=yes`)
  const box = main(page).getByRole('region', { name: 'New limit', exact: true })
  const paste = async (field: Locator, text: string): Promise<void> => {
    await field.focus()
    await field.evaluate((element, text) => {
      const data = new DataTransfer()
      data.setData('text/plain', text)
      // Firefox's event drops what it is given, so it is put there afterwards
      const event = Object.defineProperty(new ClipboardEvent('paste', { bubbles: true, cancelable: true }), 'clipboardData', { value: data })
      if (element.dispatchEvent(event)) document.execCommand('insertText', false, text)
    }, text)
  }
  const amount = box.getByLabel('At most')
  await paste(amount, '12.50\n')
  await expect(amount).toHaveValue('12.50')
  await box.getByRole('button', { name: 'Keep', exact: true }).click()
  const dialog = page.getByRole('dialog')
  const reason = dialog.getByLabel('Reason, for the record')
  const most = Number(await reason.getAttribute('maxlength'))
  expect(most).toBeGreaterThan(100)
  await paste(reason, 'x'.repeat(most + 7))
  await expect(reason).toHaveValue('x'.repeat(most))
  await expect(dialog.getByRole('alert').filter({ hasText: `Only ${most.toLocaleString('en')} characters fit here. The last 7 characters of what you pasted were left out.` })).toBeVisible()
  await reason.fill('So that nobody is surprised')
  await expect(dialog.getByText('characters fit here')).toHaveCount(0)
})

test('what somebody has to type stays as it is: the name of the account of a connection', async ({ bench, context }) => {
  await bench.signInAs(context, 'Ada Admin', { assay: ['administrator'] })
  const page = await context.newPage()
  const errors = errorsOf(page)
  await page.goto(`${bench.address}/areas/assay/connections/ready/todoist/check?connection=tasks`)
  await expect(page.getByRole('heading', { name: 'Check everything', level: 1 })).toBeVisible()
  await page.evaluate(translate, true)
  // another test may have left the result of a check
  const [again, changes] = [main(page).getByRole('button', { name: said('Check once more') }), main(page).getByRole('radio', { name: said('Also make, change and delete things') })]
  await expect(again.or(changes)).toBeVisible()
  if (await again.isVisible()) await again.click()
  await changes.check()
  await expect(main(page)).toContainText(`${said('The connection signs in as “')}Mia Member${said('”.')}`)
  await main(page).getByRole('textbox', { name: said('Name of the account') }).fill('Mia Member')
  expect(errors).toEqual([])
})

test('words that somebody marks in a real case are those of the case, and not the ones of the translator', async ({ bench, context }) => {
  await bench.tell('service', { area: 'fugue' })
  const { runs: [run] } = await bench.tell('judged', { area: 'fugue', runs: [{ agent: 'help-desk', number: 'ticket-88', question: 'The lamp of room 214 is dark.', ago: 1, judges: [] }] })
  await bench.signInAs(context, 'Olga Operator', { fugue: ['operator'] })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/fugue/runs/${run}`)
  await main(page).getByRole('button', { name: 'Make a test from ticket-88' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Make a test from ticket-88' })).toBeVisible()
  const field = main(page).locator('[data-field="mark"]')
  const mark = (words: string): Promise<void> => main(page).locator('font, p, dd, span').filter({ hasText: words }).last().evaluate((element) => getSelection()!.selectAllChildren(element))
  await page.evaluate(translate, true)
  await mark(said('The lamp of room 214 is dark.'))
  await expect(field).toContainText(said('Your browser has translated the text above, so what you mark there is not what the case holds. Show the original first, or write it here as it was written.'))
  await expect(field.getByRole('textbox')).toHaveValue('')
  await expect(page.getByRole('status').first()).toContainText('Your browser has translated the text above')
  await field.getByRole('textbox').fill('room 214')
  await field.getByRole('textbox').press('Enter')
  await expect(field.getByRole('textbox')).toHaveValue('')
  await expect(main(page).getByRole('region', { name: 'What goes into the test' })).not.toContainText('214')
  // the original again
  await page.reload()
  await mark('is dark.')
  await expect(field.getByRole('textbox')).toHaveValue(/is dark\.$/)
  await expect(field).toContainText('Mark it in the text above, or write it here.')
})
