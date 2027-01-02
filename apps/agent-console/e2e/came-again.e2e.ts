/**
 * A second letter comes about the same case (#2215, docs/agents/came-again.md): it begins no second run, and whoever has to say yes reads it first, also when it comes while they have
 * the question open. Whoever looks after the runs finds the cases in which nobody has read it.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { expect, test, type Bench } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { settled } from './support/settled.ts'

const main = (page: Page): Locator => page.getByRole('main')
const notice = (page: Page): Locator => main(page).locator('[data-came-again]')
const later = (page: Page): Locator => main(page).locator('[data-came-later]')
const yes = (page: Page): Locator => main(page).getByRole('button', { name: /^Book a refund/ })

async function open(bench: Bench, context: BrowserContext, name: string, area: string, path: string, roles: string[]): Promise<Page> {
  await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(`${bench.address}/areas/${area}/${path}`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  return page
}
const comes = (bench: Bench, area: string, more: object): Promise<{ runId: string; invoiceId: string; cameAs: Array<number | null> }> => bench.tell('secondLetter', { area, ...more })

test('it comes while somebody has the question open: what they have written stays, and a yes waits until they have read it', async ({ bench, context }) => {
  const { invoiceId, runId } = await comes(bench, 'tenon', { comes: [{ amount: '900.00', note: 'It came broken.' }] })
  const page = await open(bench, context, 'Lea', 'tenon', 'inbox', ['finance-lead'])
  await main(page).getByRole('listitem').filter({ hasText: invoiceId }).getByRole('link').click()
  await expect(yes(page)).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  await settled(page)
  await main(page).getByRole('button', { name: 'No, with a reason' }).click()
  const reason = main(page).getByLabel('Why not?')
  await reason.fill('I want to ask the shop')

  await comes(bench, 'tenon', { by: 'api', invoiceId, comes: [{ amount: '80.00', note: 'Only the lid was broken.' }] })
  await expect(notice(page)).toBeVisible({ timeout: 20_000 })
  await expect(notice(page)).toContainText('Something else came for this case')
  await expect(notice(page)).toContainText('over the access key Mailbox')
  await expect(notice(page)).toContainText('The run goes on with what it began with. A yes is for that, and not for what came.')
  await expect(notice(page).getByRole('listitem')).toHaveText([/^Amount.*EUR\s80\.00.*EUR\s900\.00/s, /^What they wrote.*Only the lid was broken\..*It came broken\./s])
  await expect(reason).toHaveValue('I want to ask the shop')
  await expect(main(page).getByText('Something else has just come for this case')).toBeVisible()
  await expect(yes(page)).toHaveCount(0)
  await expectAccessible(page)
  await fits(page)

  await settled(page)
  await main(page).getByRole('button', { name: 'I have read it' }).click()
  await expect(main(page).getByText('Something else has just come for this case')).toHaveCount(0)
  await settled(page)
  await yes(page).click()
  await expect(main(page).getByRole('heading', { level: 1 })).not.toHaveText(/Book a refund/)

  const operators = await context.browser()!.newContext()
  const story = await open(bench, operators, 'Olga', 'tenon', `runs/${runId}`, ['operator'])
  await expect(main(story).getByText('Lea has read what came for the case.')).toBeVisible()
  await expect(main(story).getByText('Something else came for this case, over the access key “Mailbox”. No second run began.')).toBeVisible()
  await expect(later(story)).toContainText(/Lea read it on /)
  await expect(later(story).getByRole('button', { name: 'I have read it' })).toHaveCount(0)
  await operators.close()
})

test('nobody has read it: the page Problems says so, and an operator reads it on the page of the run, which goes on then', async ({ bench, context, browser }) => {
  const { runId, invoiceId } = await comes(bench, 'spokeshave', { flow: 'waits', comes: [{ amount: '900.00' }, { amount: '80.00' }, { amount: '70.00', note: 'Call me.' }] })
  await comes(bench, 'spokeshave', { comes: [{ amount: '700.00' }, { amount: '700.00' }] })
  const page = await open(bench, context, 'Olga', 'spokeshave', 'problems', ['operator'])
  await expect(main(page)).toContainText('For 1 case, something else came after its run had begun, such as a second letter, and nobody has read it.')
  await main(page).getByRole('link', { name: 'Read what came' }).click()
  const rows = main(page).getByRole('region', { name: 'List of runs' }).getByRole('row').filter({ hasText: 'INV-' })
  await expect(rows).toHaveCount(1)
  await rows.getByRole('link', { name: invoiceId }).click()
  await expect(later(page).getByRole('listitem').filter({ hasText: 'nobody has read it yet' })).toHaveCount(2)
  await expect(later(page)).toContainText('The run stands still until somebody who looks after the runs has read it')
  // the stop says who set it and why, in the language of the reader
  await expect(main(page)).toContainText(/The Runtime stopped it by itself on .*Something else came for the case of this run\. It goes on when somebody has read it\./s)
  await expect(main(page)).not.toContainText('came-again')
  await expect(later(page)).toContainText(/What they wrote.*Call me\..*Nothing/s)
  await expectAccessible(page)
  await fits(page)

  // the one who has to say yes, in German on a small dark screen
  const small = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  const german = await open(bench, small, 'Lea', 'spokeshave', 'inbox', ['finance-lead'])
  const entry = main(german).getByRole('listitem').filter({ hasText: invoiceId })
  await expect(entry).toContainText('Zum Fall kam noch etwas')
  await expect(main(german).getByText('Zum Fall kam noch etwas')).toHaveCount(1)
  await entry.getByRole('link').click()
  await expect(notice(german)).toContainText('Zu diesem Fall kam noch etwas, 2-mal')
  await expect(notice(german)).toContainText('Mit einem Ja sagen Sie, dass Sie es gelesen haben.')
  await fits(german)
  await expectAccessible(german)
  await small.close()

  await settled(page)
  await later(page).getByRole('button', { name: 'I have read it' }).click()
  await expect(later(page)).toContainText('Your name stands in the record, with the time.')
  await expect(later(page)).toContainText(/Olga read it on /)
  await expect(later(page)).not.toContainText('nobody has read it yet')
  await expect(later(page)).not.toContainText('The run stands still')
  await page.goto(`${bench.address}/areas/spokeshave/problems`)
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Read what came' })).toHaveCount(0)
  // on paper it stands there too, without the button
  await page.goto(`${bench.address}/areas/spokeshave/runs/${runId}/print`)
  await expect(later(page)).toContainText(/Olga read it on /)
})

test('a letter that says nothing but thanks: nobody has to read it, nothing waits for it, and it stands with the run', async ({ bench, context, browser }) => {
  const { runId, invoiceId } = await comes(bench, 'mortise', { by: 'api', flow: 'waits', comes: [{ amount: '900.00', note: 'It came broken.' }, { amount: '900.00', note: 'Thank you so much for your quick help!' }] })
  const page = await open(bench, context, 'Lea', 'mortise', 'inbox', ['finance-lead'])
  const entry = main(page).getByRole('listitem').filter({ hasText: invoiceId })
  await expect(entry).not.toContainText('Something else came')
  await entry.getByRole('link').click()
  await expect(yes(page)).toBeVisible()
  await expect(notice(page)).toHaveCount(0)
  // one more comes while they have the page open
  await comes(bench, 'mortise', { by: 'api', flow: 'waits', invoiceId, comes: [{ amount: '900.00', note: 'Thanks again!' }] })
  await settled(page)
  await yes(page).click()
  await expect(main(page).getByRole('heading', { level: 1 })).not.toHaveText(/Book a refund/)

  const operators = await browser.newContext()
  const story = await open(bench, operators, 'Olga', 'mortise', `runs/${runId}`, ['operator'])
  await expect(later(story).locator('[data-only-thanks]')).toHaveText(Array<string>(2).fill('It says nothing but thanks. Nobody has to read it.'))
  await expect(later(story)).toContainText('Thank you so much for your quick help!')
  await expect(later(story)).not.toContainText('nobody has read it yet')
  await expect(later(story).getByRole('button', { name: 'I have read it' })).toHaveCount(0)
  await expect(main(story).getByText('A letter came for this case that says nothing but thanks. Nobody has to read it, and no second run began.')).toHaveCount(2)
  await expectAccessible(story)
  await fits(story)
  await story.goto(`${bench.address}/areas/mortise/problems`)
  await expect(main(story).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main(story).getByRole('link', { name: 'Read what came' })).toHaveCount(0)
  await operators.close()

  // in German, on a small dark screen: a letter that asks for something before one that does not
  const other = await comes(bench, 'mortise', { by: 'api', comes: [{ amount: '700.00' }, { amount: '70.00', note: 'Only the lid was broken.' }, { amount: '70.00', note: 'Vielen Dank!' }] })
  const small = await browser.newContext({ locale: 'de-DE', viewport: { width: 320, height: 640 }, colorScheme: 'dark' })
  const german = await open(bench, small, 'Olga', 'mortise', `runs/${other.runId}`, ['operator'])
  await expect(later(german).getByText('Darin steht nur ein Dank. Niemand muss das lesen.')).toHaveCount(1)
  await expect(later(german).getByText('noch nicht gelesen')).toHaveCount(1)
  await expectAccessible(german)
  await fits(german)
  await settled(german)
  await later(german).getByRole('button', { name: 'Ich habe es gelesen' }).click()
  await expect(later(german)).toContainText(/Olga hat es am .* gelesen/)
  await expect(later(german)).not.toContainText('Seitdem kam noch etwas')
  await small.close()
})

test('whoever enters the same case once more hears whether what they wrote stands there, and whoever is asked a question reads it above the form', async ({ bench, context, browser }) => {
  const { invoiceId, runId } = await comes(bench, 'dovetail', { flow: 'asks', comes: [{ amount: '900.00' }] })
  const page = await open(bench, context, 'Cleo', 'dovetail', 'starts/bookings.asks.by-hand', ['clerk', 'operator'])
  const enter = async (amount: string): Promise<void> => {
    await main(page).getByLabel('Invoice').fill(invoiceId)
    await main(page).getByLabel('Amount').fill(amount)
    await settled(page)
    await main(page).getByRole('button', { name: 'Start the run' }).click()
  }
  await enter('900')
  await expect(main(page).getByText('This case has a run already, so nothing new was started.')).toBeVisible()
  await expect(main(page).getByText('What you entered says something else')).toHaveCount(0)
  await enter('80')
  await expect(main(page).getByText('What you entered says something else, so it stands with that run now. Whoever decides there reads it first.')).toBeVisible()
  await fits(page)
  await expectAccessible(page)
  await main(page).getByRole('link', { name: 'Look at the run' }).click()
  await expect(page).toHaveURL(new RegExp(`/runs/${runId}$`))
  await expect(later(page)).toContainText(/entered by Cleo/)

  const other = await browser.newContext()
  const asked = await open(bench, other, 'Lea', 'dovetail', 'inbox', ['finance-lead'])
  await main(asked).getByRole('listitem').filter({ hasText: invoiceId }).getByRole('link').click()
  await expect(notice(asked)).toContainText('The run goes on with what it began with.')
  await expect(notice(asked)).not.toContainText('A yes')
  await main(asked).getByLabel('Words').fill('It is 900')
  await expectAccessible(asked)
  await settled(asked)
  await main(asked).getByRole('button', { name: 'Send the answer' }).click()
  await expect(notice(asked)).toHaveCount(0)
  await other.close()
})
