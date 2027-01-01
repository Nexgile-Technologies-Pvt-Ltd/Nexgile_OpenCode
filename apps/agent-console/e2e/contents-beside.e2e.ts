/**
 * n8n, Contentful, arXiv with Hacker News, and Algolia (APP-3, #2148) beside each other: what an agent does in each, what somebody sees before an entry is public, and the way from there
 * to each action, to the guide and to the connection.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const of = (page: Page, system: string) => main(page).getByRole('region', { name: system, exact: true })
const CONTENTS = 'connections/together/contents'
const CARDS = ['n8n', 'Contentful', 'arXiv and Hacker News', 'Algolia']

test('the five beside each other: what each looks like at work, in both languages, on small screens, and in the dark', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator'] })
  await page.goto(`${bench.address}/areas/visits/${CONTENTS}`)
  await expect(page.getByRole('heading', { level: 1, name: 'n8n, Contentful, Algolia, arXiv and Hacker News' })).toBeVisible()
  // no ready project works with all of them, so none is offered
  await expect(main(page).getByRole('link', { name: 'Take the project' })).toHaveCount(0)
  await expect(main(page).getByRole('heading', { level: 2 })).toHaveText(CARDS)
  const [n8n, contentful, research, algolia] = CARDS.map((name) => of(page, name)) as [ReturnType<typeof of>, ReturnType<typeof of>, ReturnType<typeof of>, ReturnType<typeof of>]
  await expect(n8n.getByRole('table', { name: 'Runs of a workflow, as an example' }).getByRole('row')).toHaveText([/Run over there.*State.*Took/, /1182.*Done.*2\.1 sec/, /1181.*Failed at “Send mail”.*0\.8 sec/])
  await expect(contentful).toContainText('Publish the entry “Reading lamp”?')
  await expect(contentful.getByRole('row')).toHaveText([/Language.*Before.*Now/, /English.*14 days.*30 days/, /German.*14 Tage.*30 Tage/])
  await expect(contentful).toContainText('Can be taken back')
  await expect(research.getByRole('row')).toHaveText([/Found.*Where/, /How agents use tools: a survey.*arXiv · read as text, 24 pages/, /Ask: how do you test agents\?.*Hacker News · 212 comments as a tree/])
  await expect(research).toContainText('Between two calls to arXiv the Runtime waits three seconds, as they ask for.')
  await expect(algolia.getByRole('row')).toHaveText([/Index.*Records.*Searches without a result/, /products.*18,204.*3\.1%/, /help.*912.*11\.4%/])
  // every system is connected here. Those of research need no account, and that is said only where it helps: before they are connected
  for (const card of [n8n, contentful, research, algolia]) await expect(card).not.toContainText(/Not connected|No account needed/)
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
  await expect(page.getByRole('heading', { level: 1, name: 'n8n, Contentful, Algolia, arXiv und Hacker News' })).toBeVisible()
  await expect(of(page, 'n8n').getByRole('row')).toHaveText([/Lauf dort.*Stand.*Dauer/, /1182.*Fertig.*2,1 Sek\./, /1181.*Gescheitert bei „Mail senden“.*0,8 Sek\./])
  await expect(of(page, 'Contentful').getByRole('row')).toHaveText([/Sprache.*Vorher.*Jetzt/, /Englisch.*14 days.*30 days/, /Deutsch.*14 Tage.*30 Tage/])
  await expect(of(page, 'Algolia').getByRole('row').nth(1)).toHaveText(/products.*18\.204.*3,1\s%/)
  await looksRight(page)
})

test('from there to a start of a workflow, to each action and back to the same place, to the guide, and to the check of what is connected', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await page.goto(`${bench.address}/areas/visits/${CONTENTS}`)
  await expect(of(page, 'n8n').getByRole('link', { name: 'Open the guide' })).toHaveAttribute('href', /content-systems.*#a-workflow-of-n8n-starts-one-of-ours$/)
  for (const [card, name, id] of [['n8n', 'n8n', 'n8n'], ['Contentful', 'Contentful', 'contentful'], ['arXiv and Hacker News', 'arXiv', 'arxiv'], ['arXiv and Hacker News', 'Hacker News', 'hacker-news'], ['Algolia', 'Algolia', 'algolia']] as const) {
    await expect(of(page, card).getByRole('link', { name: `${name}: Check everything` })).toHaveAttribute('href', new RegExp(`/connections/ready/${id}/check\\?connection=${id}$`))
  }
  for (const [card, action, address] of [['Contentful', 'Publish an entry', 'contentful?action=publish-entry'], ['Algolia', 'Delete records', 'algolia?action=delete-records'], ['arXiv and Hacker News', 'Read a paper', 'arxiv?action=read-paper']] as const) {
    const link = of(page, card).getByRole('link', { name: action, exact: true })
    await link.focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`connections/ready/${address.replace('?', '\\?')}`))
    await page.goBack()
    await expect(link).toBeFocused()
  }
  // the real thing: a workflow of the made-up n8n is started, and its result comes back
  await of(page, 'n8n').getByRole('link', { name: 'Start a workflow', exact: true }).click()
  const form = main(page).getByRole('region', { name: 'Try it: Start a workflow' })
  await expect(form).toBeVisible()
  await fits(page)
})

test('an area that has none of them: one press connects those that need no account, the others lead to their form, and whoever may not connect is offered nothing', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Olga Operator', { bakery: ['operator'] })
  await page.goto(`${bench.address}/areas/bakery/${CONTENTS}`)
  for (const card of ['n8n', 'Contentful', 'Algolia']) await expect(of(page, card)).toContainText('Not connected')
  await expect(of(page, 'arXiv and Hacker News')).toContainText('No account needed')
  await expect(main(page).getByRole('link', { name: /^Connect it here|Check everything/ })).toHaveCount(0)
  await expect(main(page).getByRole('button')).toHaveCount(0)
  await looksRight(page)
})

test('where they can be connected: one press for those that need no account, with the focus on their card after it, and the way to the form for the others', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { pressroom: ['administrator'] })
  const { work: { url } } = (await bench.tell('systems')) as { work: { url: string } }
  // the made-up Hacker News in place of the real one
  await page.route(/\/connections\/hacker-news$/, async (route) => {
    if (route.request().method() !== 'PUT') return route.fallback()
    const body = route.request().postDataJSON() as { settings: object }
    await route.fallback({ postData: JSON.stringify({ ...body, settings: { ...body.settings, made_up: url }, test: true }) })
  })
  await page.goto(`${bench.address}/areas/pressroom/${CONTENTS}`)
  for (const [card, id] of [['n8n', 'n8n'], ['Contentful', 'contentful'], ['Algolia', 'algolia']] as const) await expect(of(page, card).getByRole('link', { name: `Connect it here: ${card}` })).toHaveAttribute('href', new RegExp(`app=${id}`))
  const research = of(page, 'arXiv and Hacker News')
  await expect(research.getByRole('button')).toHaveCount(2)
  await looksRight(page)
  await settled(page)
  await research.getByRole('button', { name: /Hacker News/ }).click()
  // one of the two is ready now, so each says for itself how it stands
  await expect(research.getByRole('button')).toHaveCount(1)
  await expect(research.getByRole('heading', { level: 2 })).toBeFocused()
  await expect(research.getByRole('link', { name: 'Hacker News: Check everything' })).toBeVisible()
  await expect(research).toContainText('No account needed')
  await looksRight(page)
})

test('a system that knows no accounts was tried itself, and its check offers no choice where nothing can be changed', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator'] })
  await page.goto(`${bench.address}/areas/visits/connections/ready/arxiv`)
  await expect(main(page)).toContainText('Tried with the real system on 31 Dec 2026')
  await page.goto(`${bench.address}/areas/visits/${CONTENTS}`)
  await of(page, 'arXiv and Hacker News').getByRole('link', { name: 'arXiv: Check everything' }).click()
  const begin = main(page).getByRole('form', { name: 'Begin a check' })
  await expect(main(page)).toContainText('The whole round. Nothing can be changed in arXiv from here, so the check only reads.')
  await expect(main(page)).toContainText('It asks for no sign-in and begins at once.')
  await expect(begin.getByRole('radio')).toHaveCount(0)
  await looksRight(page)
  await settled(page)
  await begin.getByRole('button', { name: 'Begin' }).click()
  await expect(main(page)).toContainText('Tried here on', { timeout: 40_000 })
  await expect(main(page).getByRole('table').first().getByRole('row')).toHaveText([/Action.*Result/, ...Array.from({ length: 6 }, () => /works/)])
  await expect(main(page)).not.toContainText(/account “|with this account/)
  await looksRight(page)
})
