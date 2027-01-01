/**
 * Confluence in depth (ACT-5, #2139) on its page: spaces, blog posts, versions, who may open a page, notes in the text and templates, each tried with a made-up Confluence before a package has it.
 * What a whole team works with, and who may open a page, waits for a yes, with what stands there before and after.
 */
import type { BrowserContext, Locator, Page } from '@playwright/test'
import { type Bench, expect, test } from './support/bench.ts'
import { fits } from './support/fits.ts'
import { looksRight } from './support/looks-right.ts'
import { settled } from './support/settled.ts'

const main = (page: Page) => page.getByRole('main')
const form = (page: Page) => main(page).getByRole('region', { name: /^(?:Try it|Ausprobieren): / })
const field = (page: Page, name: string | RegExp) => form(page).getByLabel(name).first()
const tries = (page: Page): Locator => main(page).getByRole('region', { name: 'What came back' }).locator('tbody[data-try-of]')
const german = (page: Page) => page.getByRole('combobox', { name: 'Language' }).selectOption('Deutsch')
const inConfluence = (bench: Bench, command: string, input: object) => bench.tell('inSystem', { system: 'confluence', command, input }) as Promise<any>
interface Shown { id: string; title: string; text: string; version: number; may_open: string[] | null; may_change: string[] | null }
interface Wiki { pages: Shown[]; posts: Shown[]; spaces: Array<{ key: string; name: string }> }
const wiki = (bench: Bench) => bench.tell('deskState', { system: 'confluence' }) as Promise<Wiki>
const pageCalled = async (bench: Bench, title: string): Promise<Shown> => (await wiki(bench)).pages.find((one) => one.title === title)!
/** A name that no other test has. */
const unique = (name: string): string => `${name} ${crypto.randomUUID().slice(0, 6)}`
const address = (bench: Bench, action?: string, connection = 'confluence') =>
  `${bench.address}/areas/visits/connections/ready/${connection}?connection=${connection}${action === undefined ? '' : `&action=${action}`}`

async function open(page: Page, bench: Bench, context: BrowserContext, action: string): Promise<void> {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await go(page, bench, action)
}
async function go(page: Page, bench: Bench, action: string): Promise<void> {
  await page.goto(address(bench, action))
  await expect(form(page)).toBeVisible()
  await settled(page)
  // what the example leaves out comes with a button
  const more = form(page).getByRole('button', { name: /more fields? that/ }).last()
  if (await more.isVisible()) await more.click()
}
async function press(page: Page): Promise<Locator> {
  const before = await tries(page).count()
  await form(page).getByRole('button', { name: 'Try it', exact: true }).click()
  await expect(tries(page)).toHaveCount(before + 1)
  await expect(tries(page).first()).not.toHaveAttribute('data-state', 'works', { timeout: 20_000 })
  return tries(page).first()
}
async function sayYes(page: Page, one: Locator): Promise<void> {
  await settled(page)
  await one.getByRole('button', { name: 'Yes, do it' }).click()
  await expect(one).toHaveAttribute('data-state', 'done', { timeout: 20_000 })
}
async function done(page: Page): Promise<Locator> {
  const one = await press(page)
  await expect(one).toHaveAttribute('data-state', 'done')
  return one
}
/** Only this one may open the page, whatever the example of the form says. */
async function nameWho(page: Page, who: string): Promise<void> {
  if ((await form(page).getByLabel(/^Who may open it/).count()) === 0) await form(page).getByRole('button', { name: /^Add/ }).first().click()
  await form(page).getByLabel(/^Who may open it/).last().fill(who)
}
/** The page of the drawing, with a version for each text. */
async function returns(bench: Bench): Promise<{ page: string; title: string }> {
  const title = unique('How we handle returns')
  const { page } = await inConfluence(bench, 'page', { space: 'SALES', title, text: 'A lamp can be returned within 14 days.\n\nAfter that it can be exchanged.' })
  await inConfluence(bench, 'change', { page: title, text: 'A lamp can be returned within 30 days.\n\nAfter that it can be exchanged.\n\nDamaged goods: see the list of cases.' })
  return { page, title }
}

test('every action stands under what it is about, in both languages, with whether it reads, changes or asks first, and is found by the words of people', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await page.goto(address(bench))
  await expect(page.getByRole('heading', { level: 1, name: 'Confluence' })).toBeVisible()
  for (const heading of ['Spaces and posts', 'Versions', 'Who may open a page', 'Beside the text']) await expect(main(page).getByRole('rowheader', { name: heading, exact: true })).toBeVisible()
  const line = (action: string) => main(page).getByRole('row').filter({ has: page.getByRole('link', { name: action, exact: true }) })
  for (const [action, effect] of [
    ['Make a space', 'Asks a person first'], ['List the pages of a space', 'Reads'], ['Make a blog post', 'Changes'], ['List the versions of a page', 'Reads'], ['Compare two versions of a page', 'Reads'],
    ['Go back to a version', 'Asks a person first'], ['Restrict a page', 'Asks a person first'], ['Open a page again', 'Asks a person first'], ['Answer a note in the text', 'Changes'], ['Copy a page', 'Sometimes asks a person first'], ['Make a page from a template', 'Changes'],
  ] as const) await expect(line(action), action).toContainText(effect)
  await looksRight(page)
  const search = main(page).getByRole('searchbox', { name: 'Find an action' })
  for (const [words, found] of [['what changed between two versions', 'Compare two versions'], ['undo the last edit of a page', 'Go back to a version'], ['alte Version wiederherstellen', 'Go back to a version'], ['who can see this page', 'Read who may open'], ['Vorlage', 'Find templates'], ['announce something', 'Make a blog post']] as const) {
    await search.fill(words)
    await expect(main(page).getByRole('link', { name: new RegExp(`^${found}`) }).first(), words).toBeVisible()
  }
  await search.fill('')
  await german(page)
  for (const heading of ['Bereiche und Beiträge', 'Versionen', 'Wer eine Seite öffnen darf', 'Neben dem Text']) await expect(main(page).getByRole('rowheader', { name: heading, exact: true })).toBeVisible()
  await fits(page)
  await looksRight(page)
})

test('two versions stand beside each other in lines: what is gone, what is new, and how much that is', async ({ page, context, bench }) => {
  const { page: number } = await returns(bench)
  await open(page, bench, context, 'compare-versions')
  await expect(form(page)).toContainText('Nothing is changed')
  await field(page, /^Number of the page/).fill(number)
  await field(page, /^Number of a version/).fill('1')
  await done(page)
  const beside = main(page).locator('[data-line-by-line]')
  await expect(beside.locator('del')).toHaveText([/A lamp can be returned within 14 days\./])
  await expect(beside.locator('ins')).toHaveText([/within 30 days\./, /Damaged goods: see the list of cases\./])
  await expect(beside).toContainText('After that it can be exchanged.')
  await expect(beside).toContainText('2 lines new, 1 gone.')
  await looksRight(page)
  await page.setViewportSize({ width: 390, height: 844 })
  await fits(page)
  await german(page)
  await expect(beside).toContainText('2 Zeilen neu, 1 weg.')
  await fits(page)
  await looksRight(page)
})

test('who may open a page changes after a yes, with the names before and after, and the page opens again the same way', async ({ page, context, bench }) => {
  const { page: number, title } = await returns(bench)
  await open(page, bench, context, 'restrict-page')
  await field(page, /^Number of the page/).fill(number)
  await nameWho(page, 'group:Finance')
  const waits = await press(page)
  await expect(waits).toContainText('Waits for your yes')
  const names = waits.getByRole('table').first()
  await expect(names).toContainText('Finance')
  await expect(names).toContainText('Olivia Owner')
  await expect(names).toContainText(/Everybody who may open/)
  await looksRight(page)
  // nobody has changed anything by now
  expect((await pageCalled(bench, title)).may_open).toBeNull()
  await sayYes(page, waits)
  expect((await pageCalled(bench, title)).may_open).toEqual(expect.arrayContaining(['Finance', 'Olivia Owner']))

  await go(page, bench, 'open-page-again')
  await field(page, /^Number of the page/).fill(number)
  const opens = await press(page)
  // wider is never without a person, and it names for whom
  await expect(opens).toContainText('Waits for your yes')
  await expect(opens.getByRole('table').first()).toContainText(/Everybody who may open/)
  await looksRight(page)
  await sayYes(page, opens)
  expect((await pageCalled(bench, title)).may_open).toBeNull()
})

test('the whole way: a space, three pages and a post are made, a page is closed, two versions are compared, and the old one comes back', async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const key = `W${crypto.randomUUID().slice(0, 6).replaceAll('-', '').toUpperCase()}`
  await open(page, bench, context, 'make-space')
  await field(page, /^Key of the new space/).fill(key)
  await field(page, /^Name/).fill('Move 2027')
  await field(page, /^Key of the kind of space/).fill('com.atlassian.confluence.plugins.confluence-software-project:sp-space-blueprint')
  const space = await press(page)
  await expect(space).toContainText('Waits for your yes')
  await sayYes(page, space)

  const titles = ['Plan of the move', 'Who does what', 'Questions'].map(unique)
  for (const [at, title] of titles.entries()) {
    await go(page, bench, 'make-page')
    await field(page, /^Key of the space/).fill(key)
    await field(page, /^Title/).fill(title)
    await field(page, /^Text/).fill(`The van comes on **Monday**.\n\n- [ ] Pack box ${at + 1}`)
    // the form begins with an example, which stands below a page of another space
    await field(page, /^Number of the page above it/).fill('')
    await done(page)
  }
  await go(page, bench, 'make-post')
  await field(page, /^Key of the space/).fill(key)
  await field(page, /^Title/).fill('We are moving')
  await field(page, /^Text/).fill('On the first of March.')
  await done(page)
  expect((await wiki(bench)).posts.map(({ title }) => title)).toContain('We are moving')

  await go(page, bench, 'list-pages-of-space')
  await field(page, /^Key of the space/).fill(key)
  const tree = await done(page)
  for (const title of titles) await expect(tree).toContainText(title)

  // one of them is for a few only
  await go(page, bench, 'restrict-page')
  await field(page, /^Number of the page/).fill((await pageCalled(bench, titles[1]!)).id)
  await nameWho(page, 'group:Finance')
  await sayYes(page, await press(page))
  const { may_open: few } = await pageCalled(bench, titles[1]!)
  expect(few).toEqual(expect.arrayContaining(['Finance', 'Olivia Owner']))
  expect((await pageCalled(bench, titles[2]!)).may_open).toBeNull()

  const plan = await pageCalled(bench, titles[0]!)
  await go(page, bench, 'change-page')
  await field(page, /^Number of the page/).fill(plan.id)
  // the example adds a line, and this puts one word in the place of another
  await field(page, /^Text to add at the end/).fill('')
  await field(page, /^A piece of the text/).fill('**Monday**')
  await field(page, /^What comes in its place/).fill('**Tuesday**')
  await done(page)
  expect((await pageCalled(bench, titles[0]!)).text).toContain('The van comes on Tuesday.')

  await go(page, bench, 'compare-versions')
  await field(page, /^Number of the page/).fill(plan.id)
  await field(page, /^Number of a version/).fill('1')
  await expect((await done(page)).locator('[data-line-by-line]')).toContainText('1 line new, 1 gone.')

  await go(page, bench, 'go-back-to-version')
  await field(page, /^Number of the page/).fill(plan.id)
  await field(page, /^Number of a version/).fill('1')
  const back = await press(page)
  await expect(back).toContainText('Waits for your yes')
  await looksRight(page)
  await sayYes(page, back)
  // nothing is lost: the old text is a new version
  expect(await pageCalled(bench, titles[0]!)).toMatchObject({ text: expect.stringContaining('The van comes on Monday.'), version: 3 })
})

test('what Confluence on own servers offers to no program stands at the end of its list, with why', async ({ page, context, bench }) => {
  await bench.signInAs(context, 'Adam Admin', { visits: ['administrator', 'builder'] })
  await page.goto(address(bench, undefined, 'confluence-data-center'))
  await expect(main(page).getByRole('link', { name: 'Compare two versions of a page', exact: true })).toBeVisible()
  await expect(main(page).getByRole('link', { name: 'Copy a page', exact: true })).toHaveCount(0)
  await expect(main(page)).toContainText('What Confluence Data Center offers to no program')
  await looksRight(page)
  await page.setViewportSize({ width: 320, height: 720 })
  await german(page)
  await fits(page)
  await looksRight(page)
})

test('a space with 1,000 pages: they are there on the page, and the page of Confluence opens in a second', { tag: '@speed' }, async ({ page, context, bench }) => {
  test.setTimeout(180_000)
  const key = `L${crypto.randomUUID().slice(0, 6).replaceAll('-', '').toUpperCase()}`
  await inConfluence(bench, 'space', { space: key, title: 'A large space', pages: 1_000 })
  await open(page, bench, context, 'list-pages-of-space')
  await field(page, /^Key of the space/).fill(key)
  const found = await done(page)
  await expect(found).toContainText(/[\d,]+ entries/)
  await looksRight(page)
  const took: number[] = []
  for (let time = 0; time < 21; time++) {
    const began = performance.now()
    await page.goto(address(bench, time % 2 === 0 ? undefined : 'compare-versions'))
    await expect(main(page).getByRole('link', { name: 'Compare two versions of a page', exact: true })).toBeVisible()
    took.push(performance.now() - began)
  }
  took.sort((a, b) => a - b)
  console.log(`the page of Confluence, 21 times: ${Math.round(took[10]!)} ms in the middle, ${Math.round(took[19]!)} ms p95`)
  expect(took[19]!).toBeLessThan(1_000)
})
