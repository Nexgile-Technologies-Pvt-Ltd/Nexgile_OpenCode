/**
 * X, YouTube, Instagram and Instantly (APP-2, #2147): what somebody reads of them before they connect one, and the page that shows what they do together in the ready
 * project "Answer mentions and comments".
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'

const main = (page: Page) => page.getByRole('main')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const of = (page: Page, system: string) => main(page).getByRole('region', { name: new RegExp(`^${system}: \\d+ (actions|Aktionen)$`) })
const TOGETHER = 'connections/together/answer-comments'
const ALL = ['X', 'YouTube', 'Instagram', 'Instantly']

test('what the four do together: an answer as a person sees it first, what became of the others, the actions of each, and the way to the project', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { newsroom: ['administrator'] })
  await page.goto(`${bench.address}/areas/newsroom/${TOGETHER}`)
  await expect(page.getByRole('heading', { level: 1, name: 'X, YouTube, Instagram and Instantly together' })).toBeVisible()
  const example = main(page).getByRole('region', { name: 'Mentions and comments, 21 Jan 2027' })
  await expect(example).toContainText('@acme-lamps')
  await expect(example.getByText('Public', { exact: true })).toBeVisible()
  await expect(example).toContainText('It goes out at once after a yes, or at the time that the person chooses')
  await expect(example).toContainText('One comment is an insult. It got no answer.')
  await expect(example.getByRole('table')).toContainText('1,200')
  await expect(main(page).getByRole('link', { name: 'Take the project' })).toHaveAttribute('href', /^http:\/\/[^/]+\/ready-projects\/answer-comments$/)
  for (const [system, count] of [['X', 13], ['YouTube', 17], ['Instagram', 12], ['Instantly', 21]] as const) await expect(of(page, system)).toContainText(`${system}: ${count} actions`)
  await looksRight(page)
  await german(page)
  await expect(page.getByRole('heading', { level: 1, name: 'X, YouTube, Instagram und Instantly zusammen' })).toBeVisible()
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')

  // an action opens in full, and "back" comes here again, to the same link
  const answer = of(page, 'Instagram').getByRole('link', { name: 'Answer a comment' })
  await answer.click()
  await expect(page).toHaveURL(/connections\/ready\/instagram\?action=answer-comment/)
  await page.goBack()
  await expect(answer).toBeFocused()
})

test('in the catalogue: found by the words of people in both languages, and what each is like before somebody connects it', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { newsroom: ['administrator'] })
  await page.goto(`${bench.address}/areas/newsroom/connections?list=ready`)
  const search = main(page).getByRole('searchbox', { name: 'Find a system or a task' })
  for (const [words, found] of [
    ['write a tweet', 'Write a post in X'], ['Erwähnungen lesen', 'Read who names the account in X'], ['upload a video', 'Bring a video in YouTube'], ['Video hochladen', 'Bring a video in YouTube'],
    ['answer a comment', 'Answer a comment in Instagram'], ['Kommentar beantworten', 'Answer a comment in YouTube'], ['cold mails', 'Make a campaign in Instantly'], ['Kampagne starten', 'Start a campaign in Instantly'],
  ] as const) {
    await search.fill(words)
    await expect(main(page).getByRole('link', { name: found, exact: true }), words).toBeVisible()
  }
  await search.fill('')
  const facts = (system: string) => main(page).getByRole('list', { name: `What ${system} is like` }).getByRole('listitem')
  const open = async (system: string): Promise<void> => {
    await main(page).getByRole('list', { name: 'Ready connections' }).getByRole('button').filter({ has: page.getByText(system, { exact: true }) }).click()
    await expect(main(page).getByRole('heading', { level: 2, name: system, exact: true })).toBeFocused()
  }
  for (const [system, start] of [['X', 'Somebody names the account'], ['YouTube', 'A new comment'], ['Instagram', 'A new comment and A new message'], ['Instantly', 'An answer to a campaign']] as const) {
    await open(system)
    await expect(facts(system).filter({ hasText: 'Asks a person first' })).toContainText(/public|to many/)
    await expect(facts(system).filter({ hasText: 'Starts work' })).toContainText(start)
    await expect(main(page)).toContainText('Tried with a made-up service')
  }
  await looksRight(page)
  await german(page)
  await fits(page)
  await main(page).getByRole('link', { name: 'Mit X, YouTube und Instagram: das fertige Projekt „Answer mentions and comments“' }).click()
  await expect(page).toHaveURL(new RegExp(`/${TOGETHER}$`))
})

test('an area that has none of them: whoever may not connect a system is offered nothing that would refuse them', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Olga Operator', { bakery: ['operator'] })
  await page.goto(`${bench.address}/areas/bakery/${TOGETHER}`)
  for (const system of ALL) await expect(of(page, system)).toContainText('Not connected')
  await expect(main(page).getByRole('link', { name: /^Connect it here/ })).toHaveCount(0)
  await looksRight(page)
})
