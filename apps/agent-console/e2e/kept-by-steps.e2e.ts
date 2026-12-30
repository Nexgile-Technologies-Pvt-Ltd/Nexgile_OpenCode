/**
 * What the steps of workflows keep in a knowledge base (KNW-10, #2164), on the pages of the Console: which packages may do it, from which run a document came, what a
 * run has kept, and what a release says before somebody activates it.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { expectAccessible } from './support/axe.ts'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { madeBase } from './support/bases.ts'

const AREA = 'servicedesk'
const OWNER = 'librarian'
const WRITERS = 'Packages whose workflows bring documents'
const main = (page: Page): Locator => page.getByRole('main')
const dialog = (page: Page): Locator => page.getByRole('dialog')
const at = (bench: Bench, path: string): string => `${bench.address}/areas/${AREA}/${path}`
/** The value beside a name of the head of a run. */
const fact = (page: Page, name: string): Locator => main(page).locator('dl > div').filter({ has: page.getByRole('term').filter({ hasText: new RegExp(`^${name}$`) }) }).getByRole('definition')
const baseOf = (bench: Bench, more: Parameters<typeof madeBase>[1] = {}): Promise<string> => madeBase(bench, { area: AREA, title: 'Solutions of the help desk', owner: OWNER, agents: ['closed-tickets'], writers: ['closed-tickets'], ...more })
const signIn = (bench: Bench, context: BrowserContext, roles: string[]) => bench.signInAs(context, 'Ada Admin', { [AREA]: roles })

test('nobody may write at the beginning: the release says where it is allowed, the page of the base allows it, and a second person sees who may', async ({ page, context, bench }) => {
  const base = await baseOf(bench, { writers: [] })
  const { releaseId } = await bench.tell('tickets', { area: AREA, base, isActive: false })
  await signIn(bench, context, ['administrator', 'operator'])
  await page.goto(at(bench, `releases/${releaseId}`))
  const notice = main(page).getByText('These knowledge bases take no documents from its workflows yet').locator('..')
  await expect(notice).toContainText(`“${base}”: until then, each step that brings a document there ends with a problem.`)
  await expect(notice).toContainText(`under “Who may”, at “${WRITERS}”`)
  await expectAccessible(page)
  // it stops nobody who knows it
  await bench.tell('tickets', { area: AREA, base })

  await notice.getByRole('link', { name: 'Who may' }).click()
  await expect(main(page)).toContainText('Agents of the package closed-tickets')
  await expect(main(page).locator('[data-who="writers"]')).toHaveCount(0)
  // a release that asks for it has not got it, and the page does not say that it brings something
  await expect(main(page)).toContainText('Workflows that want to bring documents, and may not yet')
  await expect(main(page)).not.toContainText('Workflows that bring documents')
  await main(page).getByRole('button', { name: 'Change' }).click()
  const list = dialog(page).getByRole('group', { name: WRITERS })
  await expect(list).toContainText('takes out only those of its own package')
  const box = list.getByRole('checkbox', { name: 'Close a ticket and keep the solution' })
  await expect(box).not.toBeChecked()
  await box.press('Space')
  await expectAccessible(page)
  await dialog(page).getByRole('button', { name: 'Save' }).click()
  await expect(main(page).locator('[data-who="writers"]')).toContainText('Workflows of the package closed-tickets')
  await expect(main(page).locator('[data-who="writers"]')).toContainText('Add documents, and replace or take out those that they brought themselves')
  await expect(main(page)).toContainText('Workflows that bring documents')
  await expect(main(page)).not.toContainText('may not yet')
  await expect(main(page)).toContainText('Close a ticket (close-ticket)')

  // the release has nothing to say about it any more
  await page.goto(at(bench, `releases/${releaseId}`))
  await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
  await expect(main(page)).not.toContainText('take no documents from its workflows')
})

test('a run says what it has kept, the document says from which run it came, and the next version replaces the first one', async ({ page, context, bench }) => {
  const base = await baseOf(bench)
  await bench.tell('tickets', { area: AREA, base })
  const { runId: first } = await bench.tell('closedTicket', { area: AREA, number: 2091, solution: 'Clean the narrow glass beside the large one.' })
  const { runId: second } = await bench.tell('closedTicket', { area: AREA, number: 2091, solution: 'Clean the narrow glass, and restart it.' })
  await signIn(bench, context, ['operator', OWNER])
  await page.goto(at(bench, `runs/${second}`))
  const kept = fact(page, 'In knowledge bases')
  await expect(kept).toContainText('Solution of ticket 2091')
  await expect(kept).toContainText('There since version 2')
  await expect(main(page)).toContainText('Keep the solution')
  await expectAccessible(page)

  await kept.getByRole('link', { name: 'Solution of ticket 2091' }).click()
  await expect(main(page).getByRole('heading', { level: 1 })).toHaveText('Solution of ticket 2091')
  await expect(main(page).locator('[data-came-from]')).toContainText('A workflow has brought it: Close a ticket (Close a ticket and keep the solution)')
  await expect(main(page)).toContainText('Clean the narrow glass, and restart it.')
  await expectAccessible(page)
  await main(page).locator('[data-came-from]').getByRole('link').click()
  await expect(page).toHaveURL(new RegExp(`/runs/${second}$`))

  // one document with two versions, and the list says who brought it
  await page.goto(at(bench, `knowledge-bases/${base}`))
  await expect(main(page).locator('[data-document]')).toHaveCount(1)
  await expect(main(page).locator('[data-document="ticket-2091"]')).toContainText('from “Close a ticket”')
  await page.goto(at(bench, `knowledge-bases/${base}/versions`))
  await expect(main(page)).toContainText('the workflow “Close a ticket”')
  await page.goto(at(bench, `knowledge-bases/${base}/document?name=ticket-2091&version=1`))
  await expect(main(page)).toContainText('Clean the narrow glass beside the large one.')
  await expect(main(page).locator('[data-came-from]').getByRole('link')).toHaveAttribute('href', new RegExp(`/runs/${first}$`))
  await page.goto(at(bench, 'knowledge-bases'))
  await expect(main(page).getByRole('row').filter({ hasText: base }).or(main(page).getByRole('row').filter({ hasText: 'Solutions of the help desk' })).first()).toContainText('Workflows')
})

test('where the owner has to say yes, the run leads to the version that waits, and after the yes the document is there', async ({ page, context, bench }) => {
  const base = await baseOf(bench, { needsApproval: true })
  await bench.tell('tickets', { area: AREA, base })
  const { runId } = await bench.tell('closedTicket', { area: AREA, number: 7, isAsked: true })
  await signIn(bench, context, ['operator', OWNER])
  await page.goto(at(bench, `runs/${runId}`))
  const kept = fact(page, 'In knowledge bases')
  await expect(kept).toContainText('Version 1 waits for the owner')
  await kept.getByRole('link', { name: 'in Solutions of the help desk' }).click()
  await main(page).getByRole('button', { name: 'Approve' }).click()
  await dialog(page).getByRole('button', { name: 'Approve' }).click()
  await expect(main(page)).toContainText('Ready')
  await page.goto(at(bench, `runs/${runId}`))
  await expect(fact(page, 'In knowledge bases')).toContainText('There since version 1')
  await expect(fact(page, 'State')).toContainText('Done', { timeout: 30_000 })
})

test('in German, in the dark and in a window of 320 pixels everything has room', async ({ page, context, bench }) => {
  // as long as a name may be, and with everything in it that a name can have
  const base = await baseOf(bench, { title: `<b>Hilfe</b> äöüß 🙂 שלום עולם ${'Donaudampfschifffahrtsgesellschaft'.repeat(6)}`.slice(0, 200) })
  await bench.tell('tickets', { area: AREA, base })
  const { runId } = await bench.tell('closedTicket', { area: AREA, number: 12, subject: 'Donaudampfschifffahrtsgesellschaftskapitän '.repeat(3).trim() })
  await signIn(bench, context, ['administrator', 'operator', OWNER])
  await page.goto(at(bench, `runs/${runId}`))
  await page.getByRole('combobox', { name: 'Language' }).selectOption('de')
  await expect(page.locator('html')).toHaveAttribute('lang', 'de')
  await page.emulateMedia({ colorScheme: 'dark' })
  await page.setViewportSize({ width: 320, height: 700 })
  for (const path of [`runs/${runId}`, `knowledge-bases/${base}`, `knowledge-bases/${base}/document?name=ticket-12`, `knowledge-bases/${base}/who`]) {
    await page.goto(at(bench, path))
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
    await expect(main(page)).toContainText('<b>Hilfe</b> äöüß 🙂 שלום עולם')
    await expect(main(page)).toContainText(path.endsWith('/who') ? 'Abläufe des Pakets closed-tickets' : path.startsWith('runs') ? 'Da seit Version 1' : 'Close a ticket')
    await fits(page)
    await expectAccessible(page)
  }
  for (const tab of ['sources', 'how', 'test', 'versions']) {
    await page.goto(at(bench, `knowledge-bases/${base}/${tab}`))
    await expect(main(page).getByRole('heading', { level: 1 })).toBeVisible()
    await expect(main(page).getByRole('progressbar')).toHaveCount(0)
    await fits(page)
  }
})
