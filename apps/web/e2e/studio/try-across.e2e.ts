/**
 * A question over several sources, asked in the chat under "Try it" of a project (ACR-4, #2459, docs/agents/questions-across.md): with a real Runtime, the five systems of the made-up company
 * Lumina Lamps and a scripted model.
 *
 * - The whole way: the sentence, the lines, and for each system what it was asked for, its rows, its size and its time, with the statement behind a button; a number that is made of several
 *   systems; a mistake that is refused before a system is asked; a system that says no; no row in what stands on the page about a source.
 * - The same on a phone (390 and 320 px), with the keyboard alone, and with axe in both themes.
 * - Where the part is off in the area, a draft that needs it is not tried, and the page names the part.
 *
 * With ACROSS_PICTURES=<folder> it writes pictures of the card.
 */
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { filesOfAgent } from '../../../../infra/dev/company/agent.ts'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { expect, test } from '../support/fixtures.ts'
import { STAGING_DIR } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { makeProject, type TextFile } from './support/projects.ts'
import { startConnected } from './support/runtime-program.ts'
import { expectNoSidewaysScroll, leaveStudio, openStudio, setGaps, type StudioOrg } from './support/studio.ts'
import { triesPath } from './support/tries.ts'

test.beforeEach(async ({ page, org }) => {
  test.skip(!!STAGING_DIR(), 'it changes a switch, which the staging run may not')
  await openStudio(page.request, org)
  await setGaps(page.request, org, 'cht', true)
})
test.afterEach(async ({ page, org }) => {
  await page.goto('about:blank').catch(() => {})
  await setGaps(page.request, org, 'cht', false)
  await leaveStudio(page, org)
})

const lamps = (page: Page, org: StudioOrg) => makeProject(page.request, org, 'Lumina Lamps', [...filesOfAgent()].map(([path, content]): TextFile => ({ path, content })))
const card = (page: Page) => page.locator('[data-try-table="ask-company"]').last()
const sources = (page: Page) => card(page).locator('[data-sources-asked]')
const lastAnswer = (page: Page) => page.locator('[data-chat-column=""] [data-answer]').last()
const send = async (page: Page, text: string) => {
  await page.locator('[data-chat-text]').fill(text)
  await page.keyboard.press('Enter')
}
const says = async (page: Page, question: string, words: string | RegExp) => {
  await send(page, question)
  await expect(lastAnswer(page)).toContainText(words, { timeout: 45_000 })
  await expect(lastAnswer(page)).toHaveAttribute('data-answer-state', 'done', { timeout: 45_000 })
}
async function expectAccessible(page: Page): Promise<void> {
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await expectNoSeriousViolations(page)
  }
}
const picture = async (page: Page, name: string) => {
  if (!process.env.ACROSS_PICTURES) return
  for (const colorScheme of ['dark', 'light'] as const) {
    await page.emulateMedia({ colorScheme })
    await page.screenshot({ path: join(process.env.ACROSS_PICTURES, `${name}-${colorScheme}.png`) })
  }
}

test('one question over three systems: what each of them was asked, and how the answer was put together', async ({ page, org }) => {
  test.setTimeout(300_000)
  await page.setViewportSize({ width: 1440, height: 1000 })
  const project = await lamps(page, org)
  const runtime = await startConnected(page.request, org, 'lamps-runtime-program.ts', 'Hamburg')
  try {
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await says(page, 'How many orders do we have from customers with an open claim, by region?', 'Most of these orders come from the North')
    await expect(card(page).locator('[data-bar]').or(card(page).locator('tbody tr')).first()).toBeVisible()
    await card(page).locator('[data-how-asked] > summary').click()
    // the CRM is asked twice: a match of the map finds the accounts of clients without a number, and an account can have got another number since
    await expect(sources(page).locator('[data-source]')).toHaveCount(5)
    for (const name of ['CRM', 'ERP', 'Support']) await expect(sources(page)).toContainText(name)
    const here = sources(page).locator('[data-source="here"]')
    await expect(here).toContainText(en('studio.try.table.how.sources.together'))
    await sources(page).scrollIntoViewIfNeeded()
    await expectAccessible(page)
    await picture(page, 'wide')

    // the statement of one system, with the keyboard alone
    const erp = sources(page).locator('[data-source]', { hasText: 'ERP' })
    await erp.getByRole('button').focus()
    await page.keyboard.press('Enter')
    await expect(erp.getByRole('button')).toHaveAttribute('aria-expanded', 'true')
    await expect(sources(page).locator('[data-source-sql]')).toHaveCount(1)
    await expect(sources(page).locator('[data-source-sql] pre')).toContainText('"dbo"."VBAK"')
    await picture(page, 'statement')
    // what stands here of the sources is no row of one, and no key
    expect(await sources(page).innerText()).not.toMatch(/C-\d{6}|\b0{3,}\d{3,}/)
    await expectNoSeriousViolations(page)

    for (const width of [390, 320]) {
      await page.setViewportSize({ width, height: 844 })
      await sources(page).scrollIntoViewIfNeeded()
      await expectNoSidewaysScroll(page, `the sources of an answer at ${width} px`)
      await expectAccessible(page)
      await picture(page, `phone-${width}`)
    }
    await page.setViewportSize({ width: 1440, height: 1000 })
    // it stands there as before after a reload
    await page.reload()
    await expect(lastAnswer(page)).toContainText('Most of these orders come from the North')
    await card(page).locator('[data-how-asked] > summary').click()
    await expect(sources(page).locator('[data-source]')).toHaveCount(5)

    // a number that is made of several systems is worked out from a question to each of them
    await says(page, "Ask exactly: SELECT region, turnover, claims_per_1000_orders FROM customer WHERE during('2026') GROUP BY region", 'This is what the systems say')
    await card(page).locator('[data-how-asked] > summary').click()
    await expect(sources(page).locator('[data-source]').nth(3)).toBeVisible()
    await expect(card(page)).toContainText('East')
    await picture(page, 'numbers')

    // a mistake is refused before a system is asked, and the model puts it right
    await says(page, 'How many orders with an open claim? Get it wrong first', 'Most of these orders come from the North')

    // one system says no: one sentence, and no half answer
    const cards = await page.locator('[data-try-table="ask-company"]').count()
    await runtime.tell('revoke select on all tables in schema support from public; do $$ declare r text; begin for r in select rolname from pg_roles where rolname like \'lamps_support_%\' loop execute format(\'revoke select on all tables in schema support from %I\', r); end loop; end $$')
    await says(page, 'How many orders do we have from customers with an open claim, by region?', 'There is no answer to this now.')
    await expect(page.locator('[data-try-table="ask-company"]')).toHaveCount(cards)
  } finally {
    await runtime.close()
  }
})

test('where the part is off in the area, the page names it', async ({ page, org }) => {
  test.setTimeout(180_000)
  const project = await lamps(page, org)
  const runtime = await startConnected(page.request, org, 'lamps-runtime-program.ts', 'Hamburg', 'off')
  try {
    await page.goto(triesPath(org, project, { chat: 'new' }))
    await send(page, 'How many orders do we have from customers with an open claim, by region?')
    await expect(page.locator('main')).toContainText('Questions across sources', { timeout: 45_000 })
    await expect(page.locator('[data-try-table="ask-company"]')).toHaveCount(0)
    await expectNoSeriousViolations(page)
    await picture(page, 'off')
  } finally {
    await runtime.close()
  }
})
