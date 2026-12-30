/**
 * Google Maps, LinkedIn and Apollo (APP-1, #2146): what somebody reads of them before they connect one, the page that shows what they do together, and an area
 * that has none of them and gets all three on the pages.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'

const main = (page: Page) => page.getByRole('main')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const of = (page: Page, system: string) => main(page).getByRole('region', { name: new RegExp(`^${system}: \\d+ (actions|Aktionen)$`) })
const TOGETHER = 'connections/together/prepare-visit'

test('what the three do together: an example of the page, the actions of each, whether the area has them, and the way to the project', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator'] })
  await page.goto(`${bench.address}/areas/visits/${TOGETHER}`)
  await expect(page.getByRole('heading', { level: 1, name: 'Google Maps, LinkedIn and Apollo together' })).toBeVisible()
  await expect(main(page).getByRole('region', { name: 'Visit at Northwind Lamps, 21 Jan 2027' })).toContainText('38 minutes by car. Leave at 08:10, with the traffic of a Thursday.')
  // it opens in Studio, which finds the organisation of the person by itself
  await expect(main(page).getByRole('link', { name: 'Take the project' })).toHaveAttribute('href', /^http:\/\/[^/]+\/ready-projects\/prepare-visit$/)
  await expect(of(page, 'Google Maps')).toContainText('Google Maps: 9 actions')
  await expect(of(page, 'LinkedIn')).toContainText('has to let your app in')
  await expect(of(page, 'LinkedIn')).toContainText('No account yet')
  await expect(of(page, 'Apollo')).toContainText('An action that costs money over there says how much before, and a person says yes first.')
  await looksRight(page)
  await german(page)
  await expect(page.getByRole('heading', { level: 1, name: 'Google Maps, LinkedIn und Apollo zusammen' })).toBeVisible()
  await looksRight(page)
  await page.getByRole('combobox', { name: 'Sprache' }).selectOption('English')

  // an action opens in full, and "back" comes here again, to the same link
  await of(page, 'Google Maps').getByRole('link', { name: 'Find a way' }).click()
  await expect(page).toHaveURL(/connections\/ready\/google-maps\?action=find-way/)
  await expect(main(page).getByRole('heading', { name: 'Find a way' })).toBeVisible()
  await page.goBack()
  await expect(of(page, 'Google Maps').getByRole('link', { name: 'Find a way' })).toBeFocused()
  await main(page).getByRole('link', { name: 'Ready connections' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ready connections' })).toBeFocused()
})

test('in the catalogue: found by the words of people in both languages, and what each is like before somebody connects it', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator'] })
  await page.goto(`${bench.address}/areas/visits/connections?list=ready`)
  const search = main(page).getByRole('searchbox', { name: 'Find a system or a task' })
  for (const [words, found] of [['how long does it take to drive', 'Find a way in Google Maps'], ['Fahrzeit mit Verkehr', 'Find a way in Google Maps'], ['publish a post', 'Write a post in LinkedIn'], ['Beitrag veröffentlichen', 'Write a post in LinkedIn'], ['new contacts at a company', 'Find people in Apollo'], ['Ansprechpartner finden', 'Find people in Apollo']] as const) {
    await search.fill(words)
    await expect(main(page).getByRole('link', { name: found, exact: true }), words).toBeVisible()
  }
  await search.fill('')
  const facts = (system: string) => main(page).getByRole('list', { name: `What ${system} is like` }).getByRole('listitem')
  const open = async (system: string): Promise<void> => {
    await main(page).getByRole('list', { name: 'Ready connections' }).getByRole('button').filter({ has: page.getByText(system, { exact: true }) }).click()
    await expect(main(page).getByRole('heading', { level: 2, name: system })).toBeFocused()
  }
  await open('LinkedIn')
  await expect(facts('LinkedIn')).toHaveText(['10 actions', 'Signs in as a person', 'Asks a person first: what is public and what deletes for good', 'Starts work: A new comment'])
  await expect(main(page)).toContainText('Tried with a made-up service')
  await expect(main(page)).toContainText(/LinkedIn has to let your app in/)
  await looksRight(page)
  await open('Google Maps')
  await expect(facts('Google Maps')).toHaveText(['9 actions', 'Signs in with a key'])
  await open('Apollo')
  await expect(facts('Apollo')).toHaveText(['26 actions', 'Signs in with a key', 'Asks a person first: what costs money and what starts a program', 'Starts work: Somebody has saved a person and A deal was changed'])
  await german(page)
  await expect(main(page).getByRole('list', { name: 'Was Apollo ausmacht' })).toContainText('Fragt zuerst einen Menschen: was Geld kostet und was ein Programm startet')
  await fits(page)
  await main(page).getByRole('link', { name: 'Mit Google Maps und LinkedIn: das fertige Projekt „Prepare a visit“' }).click()
  await expect(page).toHaveURL(new RegExp(`/${TOGETHER}$`))
})

test('the page of a system says what leaves the record, whom its maker has to let in, and with which others it works', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Bea Builder', { visits: ['builder'] })
  await page.goto(`${bench.address}/areas/visits/connections/ready/linkedin`)
  const terms = main(page).getByRole('link', { name: 'The terms of LinkedIn' })
  await expect(terms).toHaveAttribute('href', 'https://learn.microsoft.com/en-us/linkedin/marketing/data-storage-requirements')
  await expect(main(page).getByRole('link', { name: 'How to ask LinkedIn' })).toHaveAttribute('href', /^https:\/\//)
  await expect(main(page).getByRole('link', { name: 'With Google Maps and Apollo: the ready project “Prepare a visit”' })).toBeVisible()
  await looksRight(page)
  await german(page)
  await fits(page)
  // a system without such a project has no line about one
  await page.goto(`${bench.address}/areas/visits/connections/ready/jira`)
  await expect(page.getByRole('heading', { level: 1, name: 'Jira' })).toBeVisible()
  await expect(main(page)).not.toContainText('das fertige Projekt')
})

test('nobody has a Studio, nothing is connected, and an address that leads nowhere', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Olga Operator', { bakery: ['operator'] })
  await context.route('**/api/v1/areas/bakery/connections', async (route) => {
    const answer = await route.fetch()
    return route.fulfill({ response: answer, json: { ...(await answer.json()), studio: null } })
  })
  await page.goto(`${bench.address}/areas/bakery/${TOGETHER}`)
  await expect(main(page)).toContainText('It is in the app store of Studio. This Runtime has no Studio yet.')
  await expect(main(page).getByRole('link', { name: 'Take the project' })).toHaveCount(0)
  for (const system of ['Google Maps', 'LinkedIn', 'Apollo']) await expect(of(page, system)).toContainText('Not connected')
  // whoever may not connect a system is offered nothing that would refuse them
  await expect(main(page).getByRole('link', { name: /^Connect it here/ })).toHaveCount(0)
  await page.goto(`${bench.address}/areas/bakery/connections/together/no-such-thing`)
  await expect(main(page)).toContainText('No ready project has this address.')
  await main(page).getByRole('link', { name: 'Ready connections' }).click()
  await expect(page.getByRole('heading', { level: 1, name: 'Ready connections' })).toBeVisible()
})
