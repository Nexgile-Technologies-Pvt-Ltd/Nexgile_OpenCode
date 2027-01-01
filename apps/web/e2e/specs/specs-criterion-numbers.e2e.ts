/**
 * The numbers of acceptance criteria while a person edits them, on the local stack: a criterion's id is its number as
 * written, so the page shows that number, no edit changes the number of a criterion that was there, and a criterion
 * taken out with Backspace leaves one list. The whole number (1.3) stands there from the first moment
 * a page shows its text, and it stays while a colleague writes. A guest reads the same numbers.
 */
import type { Page } from '@playwright/test'
import { expect, specsPaths, test } from './support/specs-fixtures.ts'
import { closeGuests, letIn, letInProject } from './support/specs-guests.ts'
import { caretAtEndOf, editorContent, editorSpec, openDocument, seedDocument, storedMarkdown, untilStored } from './support/spec-editor.ts'

const EDITOR = 'editor@acme.test'
const criteria = (...lines: string[]) => lines.join('\n')
const requirements = (list: string) => `# Requirements Document: Pay a bill\n\n## Requirements\n\n### Requirement 1: Pay\n\n**User Story:** As a citizen, I want to pay my bill, so that it is settled.\n\n#### Acceptance Criteria\n\n${list}\n`
const listOf = (markdown: string) => markdown.split('#### Acceptance Criteria\n\n')[1]!.trim()

/** The number the browser draws before each criterion: it counts from the list's start, and an item's `value` sets it. */
const shownNumbers = (page: Page) => editorContent(page).locator('ol').evaluateAll((lists) => (lists as HTMLOListElement[]).map((list) => {
  let number = list.start - 1
  return [...list.children].map((item) => (number = item.hasAttribute('value') ? (item as HTMLLIElement).value : number + 1))
}))

test.afterEach(closeGuests)

test('a criterion added between two and one taken out: the others keep their numbers, for a colleague too, and the page shows them', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const id = target.documents.requirements!
  await seedDocument(team, id, requirements(criteria('1. THE system SHALL show the bill', '2. THE system SHALL take a card', '3. THE system SHALL refuse an expired card', '4. THE system SHALL send a receipt')))
  await openDocument(page, team, target, 'requirements')
  const colleague = team.people[EDITOR]!.page
  await openDocument(colleague, team, target, 'requirements')

  await caretAtEndOf(page, 'THE system SHALL take a card')
  await page.keyboard.press('Enter')
  await page.keyboard.type('THE system SHALL take a bank transfer')
  await untilStored(team, id, (markdown) => listOf(markdown) === criteria('1. THE system SHALL show the bill', '2. THE system SHALL take a card', '5. THE system SHALL take a bank transfer', '3. THE system SHALL refuse an expired card', '4. THE system SHALL send a receipt'), 'the new criterion is number 5')
  expect(await shownNumbers(page)).toEqual([[1, 2, 5, 3, 4]])
  await expect.poll(() => shownNumbers(colleague)).toEqual([[1, 2, 5, 3, 4]])

  // its words, then the empty item, then the line it stood on
  await caretAtEndOf(page, 'THE system SHALL refuse an expired card')
  for (let i = 0; i < 'THE system SHALL refuse an expired card'.length + 2; i++) await page.keyboard.press('Backspace')
  await untilStored(team, id, (markdown) => listOf(markdown) === criteria('1. THE system SHALL show the bill', '2. THE system SHALL take a card', '5. THE system SHALL take a bank transfer', '4. THE system SHALL send a receipt'), 'criterion 3 is gone and there is one list')
  expect(await shownNumbers(page)).toEqual([[1, 2, 5, 4]])
  await page.keyboard.type(' too')
  await untilStored(team, id, (markdown) => listOf(markdown).includes('5. THE system SHALL take a bank transfer too'), 'the caret is behind the criterion above')
  await expect.poll(() => shownNumbers(colleague)).toEqual([[1, 2, 5, 4]])

  // the same after a reload, and Ctrl+Z on what is typed next changes no number
  await page.reload()
  await expect.poll(() => shownNumbers(page)).toEqual([[1, 2, 5, 4]])
  await caretAtEndOf(page, 'THE system SHALL show the bill')
  await page.keyboard.press('Enter')
  await page.keyboard.type('x')
  await untilStored(team, id, (markdown) => listOf(markdown).includes('\n6. x\n'), 'a sixth criterion')
  await page.keyboard.press('ControlOrMeta+z')
  await expect.poll(async () => listOf(await storedMarkdown(team, id)), { timeout: 20_000 }).toBe(criteria('1. THE system SHALL show the bill', '2. THE system SHALL take a card', '5. THE system SHALL take a bank transfer too', '4. THE system SHALL send a receipt'))
})

test('1.3 stands where the list counts 3, in every frame: when the page opens, and while a colleague writes', async ({ page, browser, specsTeam }) => {
  const team = await specsTeam(browser, [{ email: EDITOR, orgRole: 'editor' }])
  const target = await editorSpec(team, { [EDITOR]: 'editor' })
  const id = target.documents.requirements!
  await seedDocument(team, id, requirements(criteria('1. THE system SHALL show the bill', '2. THE system SHALL take a card', '3. THE system SHALL refuse an expired card')))
  // what each frame shows, when it is another picture than the one before
  await page.addInitScript(() => {
    const frames: string[] = ((window as unknown as { frames: string[] }).frames = [])
    const look = () => {
      const items = [...document.querySelectorAll('.spec-editor-content ol > li')].filter((item) => item.textContent!.includes('SHALL'))
      const now = items.map((item) => item.querySelector('[data-place-number]')?.getAttribute('data-place-number') ?? 'none').join(' ')
      if (now !== '' && now !== frames.at(-1)) frames.push(now)
      requestAnimationFrame(look)
    }
    look()
  })
  const frames = () => page.evaluate(() => (window as unknown as { frames: string[] }).frames)
  await openDocument(page, team, target, 'requirements')
  await expect(editorContent(page).locator('[data-place-number="1.3"]')).toBeVisible()
  expect(await frames()).toEqual(['1.1 1.2 1.3'])

  const colleague = team.people[EDITOR]!.page
  await openDocument(colleague, team, target, 'requirements')
  await caretAtEndOf(colleague, 'THE system SHALL take a card')
  await colleague.keyboard.type(' of any bank', { delay: 40 })
  await expect(editorContent(page)).toContainText('THE system SHALL take a card of any bank')
  expect(await frames()).toEqual(['1.1 1.2 1.3'])
  // one more in the middle: it gets its number a moment later, and the others keep theirs meanwhile
  await colleague.keyboard.press('Enter')
  await colleague.keyboard.type('THE system SHALL say which card it took', { delay: 20 })
  await expect.poll(async () => (await frames()).at(-1)).toBe('1.1 1.2 1.4 1.3')
  expect((await frames()).filter((one) => one.replace(' none', '').replace(' 1.4', '') !== '1.1 1.2 1.3')).toEqual([])
})

test('guests of the project and of this one page read the same numbers, as text and not as a button', async ({ page, browser, specsTeam }) => {
  test.setTimeout(150_000)
  const team = await specsTeam(browser, [])
  const target = await editorSpec(team, {})
  const id = target.documents.requirements!
  await seedDocument(team, id, requirements(criteria('1. THE system SHALL show the bill', '2. THE system SHALL take a card')))
  await openDocument(page, team, target, 'requirements')
  await expect(editorContent(page).locator('button[data-number]')).toHaveCount(2)

  const ofProject = await letInProject(browser, page, { id: team.orgId }, target.project.id, 'commenter', specsPaths.spec(team.orgSlug, target.project.key, target.spec.slug, 'requirements'))
  const ofPage = await letIn(browser, page, { id: team.orgId, slug: team.orgSlug }, target.project.id, id, { role: 'commenter' })
  for (const guest of [ofProject, ofPage]) {
    const numbers = editorContent(guest.page).locator('ol > li .spec-place-number')
    await expect(numbers).toHaveCount(2, { timeout: 30_000 })
    expect(await numbers.evaluateAll((all) => all.map((one) => [one.tagName, one.getAttribute('data-number'), getComputedStyle(one, '::before').content]))).toEqual([['SPAN', '1.1', '"1.1"'], ['SPAN', '1.2', '"1.2"']])
    expect(guest.refused).toEqual([])
  }
  // each stays with its criterion while somebody writes one between them
  await caretAtEndOf(page, 'THE system SHALL show the bill')
  await page.keyboard.press('Enter')
  await page.keyboard.type('THE system SHALL say when it is due', { delay: 20 })
  for (const guest of [ofProject, ofPage]) {
    await expect.poll(() => editorContent(guest.page).locator('ol > li .spec-place-number').evaluateAll((all) => all.map((one) => one.getAttribute('data-number')))).toEqual(['1.1', '1.3', '1.2'])
  }
})
