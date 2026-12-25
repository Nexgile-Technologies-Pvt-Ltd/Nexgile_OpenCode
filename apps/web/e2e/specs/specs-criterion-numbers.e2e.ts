/**
 * The numbers of acceptance criteria while a person edits them, on the local stack: a criterion's id is its number as
 * written, so the page shows that number, no edit changes the number of a criterion that was there, and a criterion
 * taken out with Backspace leaves one list.
 */
import type { Page } from '@playwright/test'
import { expect, test } from './support/specs-fixtures.ts'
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
