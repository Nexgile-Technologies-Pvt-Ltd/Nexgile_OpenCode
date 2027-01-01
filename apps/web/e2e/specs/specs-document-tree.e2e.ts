/**
 * PGE-4 (#1884): the one tree beside a document, on the local stack (a fresh organisation per test, `specsTeam`).
 *
 * - The way through: the tree has the overview, the folders with the specs in them, the documents and the features, each once, in the
 *   order of the Contents view. The open document shows its requirements with their numbers. A press on one moves the text there
 *   without loading the page again, marks it for two seconds and puts it in the address: shared, reloaded and gone back to, it leads
 *   there again.
 * - The search finds a name, a number and the words of a requirement in another document; its press opens that document there, and what
 *   was searched for is still there.
 * - A comment of a kind shows at its requirement, its document and its folders within five seconds for everybody, orange for whom it
 *   waits; settled it is gone everywhere. So does a difference from the code, once however many places it has, and an open point. The filters show what is open, what is mine and what is not agreed.
 * - Suggestions that wait have a pencil with their number at their document and its folders, here and in the tree of the features, for
 *   everybody, within five seconds; accepted or rejected, it is gone.
 * - Rename, move, a new page here, a new folder, take out and delete with the menu of a row, drag and drop, and Alt with the arrows:
 *   shown at once, said in words, and there for the others. What cannot be says why.
 * - The open document is always in sight, also when somebody else puts it into a folder that is closed. What was closed stays closed,
 *   after a reload and in a second tab. Beside a design stand the designs.
 * - A Viewer has the tree without anything to change it. Who has a part of the project has that part of the tree, and no sum of the
 *   rest. Another organisation gets nothing.
 * - Without an answer: Try again. Without the numbers: the tree without them. Slow: it waits at its place. A move that is refused goes
 *   back.
 * - The keyboard alone, 390 and 320 pixels with a finger, twice as large, a name of 300 letters, five levels; axe, light and dark.
 */
import type { Locator, Page } from '@playwright/test'
import { expectNoSeriousViolations } from '../support/axe.ts'
import { signInNew } from '../support/people.ts'
import { en } from '../support/session-checks.ts'
import { dragOnto } from './support/drag.ts'
import { basketDifference, basketShop, decideDifference, found } from './support/differences.ts'
import { comment } from './support/findings.ts'
import { editorContent, seedDocument } from './support/spec-editor.ts'
import { clientOf, expect, openShown, reloadShown, specsPaths, test, userIdOf, type SpecsTeam } from './support/specs-fixtures.ts'
import { closeGuests, newAddress, newGuest, signedInNow } from './support/specs-guests.ts'
import { expectLines, requirement, requirementsText, rowOf, treeLines, treeOf, treeShop } from './support/tree-shop.ts'

const EDDIE = 'editor@acme.test'
const VICTOR = 'viewer@acme.test'
const TEAM = [{ email: EDDIE, orgRole: 'editor' as const }, { email: VICTOR, orgRole: 'viewer' as const }]
const ROLES = { [EDDIE]: 'editor' as const, [VICTOR]: 'viewer' as const }
/** What somebody else changed shows within this time. */
const SOON = { timeout: 5_000, intervals: [100] }

const ready = (page: Page) => page.locator('[data-editor-ready="true"]')
const heading = (page: Page, name: string | RegExp) => editorContent(page).getByRole('heading', { name })
const mark = (page: Page) => page.locator('[data-search-block]')
const hashOf = (page: Page) => new URL(page.url()).hash
const nameOf = (page: Page, title: string) => rowOf(page, title).locator('.tree-name')
const current = (page: Page) => treeOf(page).locator('[aria-current="page"] .tree-name')
const said = (page: Page) => page.locator('[data-tree-said]')
const search = (page: Page) => page.locator('[data-tree-search]')
const sideways = (page: Page) => page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)
const focusedRow = (page: Page) => page.evaluate(() => (document.activeElement?.getAttribute('role') === 'treeitem' ? document.activeElement.querySelector('.tree-name > span:last-child')!.textContent : document.activeElement?.outerHTML.slice(0, 120)))

const SAVED_ROWS = ['    001 Survives sign-in', '    002 Old baskets', ...Array.from({ length: 10 }, (_, i) => `    ${String(i + 3).padStart(3, '0')} Rule ${i + 3} of a saved basket`)]
/** What the product is and what it can do: with "Specs in full depth" the features stand before the folders of the changes. */
const TOP = ['Product overview', 'Sign in', '  By a code']
const AFTER_SAVED = ['  Basket merge', 'Checkout', '  Payment', '    Card payment', '  Order confirmation', 'The shop as a whole']
/** The whole tree while Saved basket is open. */
const TREE = [...TOP, 'Basket', '  Saved basket', ...SAVED_ROWS, ...AFTER_SAVED]
/** While Order confirmation is open. */
const ORDER = [...TOP, 'Basket', '  Saved basket', '  Basket merge', 'Checkout', '  Payment', '    Card payment', '  Order confirmation', '    001 What the mail says', 'The shop as a whole']

/** The requirement below Order confirmation, while that stands in a folder and while it stands in none. */
const [WORDS, WORDS_UP] = ['    001 What the mail says', '  001 What the mail says']

async function openAt(page: Page, team: SpecsTeam, url: string): Promise<void> {
  page.setDefaultTimeout(20_000)
  await page.setViewportSize({ width: 1440, height: 900 })
  await openShown(page, team, url, ready(page))
  await expect(treeOf(page)).toBeVisible()
}
/** Opens the menu of a row and chooses from it, as a person with a mouse. */
async function choose(page: Page, title: string, action: string): Promise<void> {
  await rowOf(page, title).hover()
  await rowOf(page, title).locator('[data-row-menu]').click()
  await page.locator(`[data-row-actions] [data-row-action="${action}"]`).click()
}
const actionsOf = async (page: Page, title: string): Promise<string[]> => {
  await rowOf(page, title).click({ button: 'right' })
  const all = await page.locator('[data-row-actions] [data-row-action]').evaluateAll((items) => items.map((item) => item.getAttribute('data-row-action')!))
  await page.keyboard.press('Escape')
  await expect(page.locator('[data-row-actions]')).toHaveCount(0)
  return all
}
const requests = (page: Page, part: RegExp): string[] => {
  const seen: string[] = []
  page.on('request', (request) => part.test(request.url()) && seen.push(request.url()))
  return seen
}

test.afterEach(closeGuests)

test.describe('the tree beside a document', () => {
  test('from the overview to one requirement: a press moves the text there, marks it and puts it in the address', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const shop = await treeShop(await specsTeam(browser, TEAM), ROLES)
    const { team, url } = shop
    await openAt(page, team, url('saved'))
    await expectLines(page, TREE)
    await expect(current(page)).toHaveText('Saved basket')
    await expect(page.getByRole('navigation', { name: en('specs.frame.tree') })).toBeVisible()
    await expectNoSeriousViolations(page)

    // The same page all the way: nothing is loaded again
    await page.evaluate(() => { (window as unknown as { __same: boolean }).__same = true })
    const isSame = () => page.evaluate(() => (window as unknown as { __same?: boolean }).__same === true)
    const scroller = page.locator('[data-frame-scroll]')
    await nameOf(page, 'Rule 9 of a saved basket').click()
    await expect(heading(page, /Rule 9 of a saved basket/)).toBeInViewport({ ratio: 1 })
    expect(hashOf(page)).toBe('#REQ-SAV-009')
    await expect(mark(page)).toHaveText(/Rule 9 of a saved basket/)
    await expect(treeOf(page).locator('[aria-current="location"] .tree-name')).toHaveText('009 Rule 9 of a saved basket')
    // Two seconds, and it is a page as any other
    await expect(mark(page)).toHaveCount(0, { timeout: 4_000 })
    expect(await isSame()).toBe(true)
    // The same row once more, after reading somewhere else
    await scroller.evaluate((element) => element.scrollTo(0, 0))
    await expect(heading(page, /Rule 9 of a saved basket/)).not.toBeInViewport()
    await nameOf(page, 'Rule 9 of a saved basket').click()
    await expect(heading(page, /Rule 9 of a saved basket/)).toBeInViewport()
    await expect(mark(page)).toBeVisible()

    // Another one, and back with the browser
    await nameOf(page, 'Survives sign-in').click()
    await expect(heading(page, /Survives sign-in/)).toBeInViewport()
    await page.goBack()
    expect(hashOf(page)).toBe('#REQ-SAV-009')
    await expect(heading(page, /Rule 9 of a saved basket/)).toBeInViewport()
    expect(await isSame()).toBe(true)
    await reloadShown(page, team, ready(page))
    await expect(heading(page, /Rule 9 of a saved basket/)).toBeInViewport()

    // The address for somebody else, and one of a single criterion
    const eddie = team.people[EDDIE]!.page
    await openAt(eddie, team, page.url())
    await expect(heading(eddie, /Rule 9 of a saved basket/)).toBeInViewport()
    await openAt(eddie, team, url('card', 'requirements', '#AC-CAR-002.1'))
    await expect(editorContent(eddie).getByText('to try another card').last()).toBeInViewport()
    // One that is not there: the document from its start, and the page says why
    const gone = (key: string, number: string) => eddie.getByText(en(`specs.editor.placeGone.${key}`, { number }), { exact: true }).first()
    await openAt(eddie, team, url('card', 'requirements', '#REQ-CAR-009'))
    await expect(heading(eddie, 'Card payment')).toBeInViewport()
    await expect(gone('requirement', 'REQ-CAR-009')).toBeVisible()
    await openAt(eddie, team, url('card', 'requirements', '#AC-CAR-002.9'))
    await expect(gone('criterion', 'AC-CAR-002.9')).toBeVisible()

    // A new requirement is a new row soon after it was written
    await editorContent(page).getByText('Rule 12 of a saved basket').last().click()
    await page.keyboard.press('Control+End')
    await page.keyboard.press('Enter')
    await page.keyboard.press('Enter')
    await page.keyboard.type('### REQ-SAV-013: A basket for two')
    await expect(rowOf(page, 'A basket for two')).toBeVisible({ timeout: 25_000 })
    await nameOf(page, 'A basket for two').click()
    await expect(heading(page, /A basket for two/)).toBeInViewport()
  })

  test('the search finds names, numbers and words in the text, and leads to the requirement of another document', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url } = await treeShop(await specsTeam(browser, TEAM), ROLES)
    await openAt(page, team, url('order'))
    await expectLines(page, ORDER)
    await page.locator('[data-tree-filter-button]').click()
    await expect(search(page)).toBeFocused()
    await page.keyboard.type('old baskets')
    await expectLines(page, ['Basket', '  Saved basket', '    002 Old baskets'])
    await expect(page.locator('[data-tree-found]')).toHaveText(en('specs.tree.found_one').replace('{{count}}', '1'))
    await expectNoSeriousViolations(page)
    await nameOf(page, 'Old baskets').click()
    await expect(page).toHaveURL(new RegExp(`${url('saved')}#REQ-SAV-002$`))
    await expect(heading(page, /Old baskets/)).toBeInViewport()
    // What was looked for is still there, for the next one
    await expect(search(page)).toHaveValue('old baskets')
    await expect(rowOf(page, 'Old baskets')).toHaveAttribute('aria-current', 'location')

    // Words that no name has; accents and capitals do not matter; a number; nothing
    await search(page).fill('Try ANOTHER cárd')
    await expectLines(page, ['Checkout', '  Payment', '    Card payment', '      002 The card is refused'])
    await search(page).fill('sav-007')
    await expectLines(page, ['Basket', '  Saved basket', '    007 Rule 7 of a saved basket'])
    await search(page).fill('nothing like it')
    await expect(page.locator('[data-document-tree-empty]')).toHaveText(en('specs.tree.nothingFound'))
    await expect(page.locator('[data-tree-found]')).toHaveText(en('specs.tree.found_other').replace('{{count}}', '0'))
    // A script is text like any other, and a very long search is cut where the field ends
    await search(page).fill('<img src=x onerror=alert(1)>')
    await expect(page.locator('[data-document-tree-empty]')).toBeVisible()
    await search(page).fill('basket '.repeat(60))
    expect((await search(page).inputValue()).length).toBeLessThanOrEqual(200)
    await expect(rowOf(page, 'Saved basket')).toBeVisible()
    // Escape clears it, and once more closes it
    await search(page).press('Escape')
    await expect(search(page)).toHaveValue('')
    await search(page).press('Escape')
    await expect(search(page)).toHaveCount(0)
    await expect(page.locator('[data-tree-filter-button]')).toBeFocused()
    await expectLines(page, TREE)
  })

  test('what is open: at the requirement, the document and the folders within five seconds for everybody, orange for whom it waits, and gone once it is settled', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const shop = await treeShop(await specsTeam(browser, TEAM), ROLES)
    const { team, specs, url } = shop
    const eddie = team.people[EDDIE]!.page
    await openAt(page, team, url('saved'))
    await openAt(eddie, team, url('merge'))
    await expectLines(page, TREE)
    const savedId = specs.saved.documents.requirements!
    const lines = (one: Page) => treeLines(one).then((all) => all.filter((line) => line.includes('(')))

    // Eddie asks Olivia: hers is orange, his is grey, everywhere it counts
    const asks = await comment(team, savedId, { exact: 'SHALL do a reminder before my basket is emptied', kind: 'missing', body: `@[Olivia](user:${team.owner.userId}) how long before?` }, EDDIE)
    await expect.poll(() => lines(page), SOON).toEqual(['Basket (1!)', '  Saved basket (1!)', '    002 Old baskets (dot!)'])
    await expect.poll(() => lines(eddie), SOON).toEqual(['Basket (1)', '  Saved basket (1)'])
    const one = en('specs.tree.flags_one').replace('{{count}}', '1')
    await expect(rowOf(page, 'Old baskets')).toHaveAttribute('aria-label', `002 Old baskets, ${en('specs.tree.flagsMine_one').replace('{{flags}}', one).replace('{{count}}', '1')}`)
    await expect(rowOf(eddie, 'Saved basket')).toHaveAttribute('aria-label', `Saved basket, ${one}`)
    await expectNoSeriousViolations(page)

    // A second one there, one for the merge, and one in Payment two folders down
    await comment(team, savedId, { exact: 'SHALL do my basket after I signed in', kind: 'unclear', body: 'All of it?' })
    await comment(team, specs.merge.documents.requirements!, { exact: 'SHALL do what "One basket after sign-in" needs', kind: 'contradicts', body: 'Not so.' })
    await comment(team, specs.card.documents.requirements!, { exact: 'SHALL do to try another card', kind: 'unclear', body: 'Which one?' })
    // a normal comment is no flag
    await comment(team, savedId, { exact: 'SHALL do what "Rule 5 of a saved basket" needs', body: 'Good.' })
    await expect.poll(() => lines(page), SOON).toEqual(['Basket (3!)', '  Saved basket (2!)', '    001 Survives sign-in (dot)', '    002 Old baskets (dot!)', '  Basket merge (1)', 'Checkout (1)', '  Payment (1)', '    Card payment (1)'])

    // The filters: with something open, only mine, only not agreed
    await page.locator('[data-tree-filter-button]').click()
    const only = page.locator('[data-tree-only]')
    await only.selectOption('flags')
    await expectLines(page, ['Basket (3!)', '  Saved basket (2!)', '    001 Survives sign-in (dot)', '    002 Old baskets (dot!)', '  Basket merge (1)', '    001 One basket after sign-in (dot)', 'Checkout (1)', '  Payment (1)', '    Card payment (1)', '      002 The card is refused (dot)'])
    await only.selectOption('mine')
    await expectLines(page, ['Basket (3!)', '  Saved basket (2!)', '    002 Old baskets (dot!)'])
    await expectNoSeriousViolations(page)
    await only.selectOption('notAgreed')
    await expectLines(page, ['Basket (3!)', '  Saved basket (2!)', '  Basket merge (1)', 'Checkout (1)', '  Payment (1)', '    Card payment (1)', '  Order confirmation'])
    // it is said that something is left out, also after a reload
    await reloadShown(page, team, ready(page))
    await expect(only).toHaveValue('notAgreed')
    await expect(page.locator('[data-tree-filter-button]')).toHaveAttribute('data-on', '')
    await only.selectOption('all')

    // Settled by Eddie while Olivia looks on: less in every number above it
    await clientOf(team, eddie).call('specs.comments.resolve', { params: { orgId: team.orgId, threadId: asks.id }, body: {} })
    await expect.poll(() => lines(page), SOON).toEqual(['Basket (2)', '  Saved basket (1)', '    001 Survives sign-in (dot)', '  Basket merge (1)', 'Checkout (1)', '  Payment (1)', '    Card payment (1)'])
    await expect.poll(() => lines(eddie), SOON).toEqual(['Basket (2)', '  Saved basket (1)', '  Basket merge (1)', '    001 One basket after sign-in (dot)', 'Checkout (1)', '  Payment (1)', '    Card payment (1)'])
  })

  test('a difference from the code and an open point count within five seconds, once each, until they are decided', async ({ page, browser, specsTeam, fakeGithub }) => {
    test.setTimeout(180_000)
    const team = await specsTeam(browser, [])
    const shop = await basketShop(team, fakeGithub)
    const url = specsPaths.spec(team.orgSlug, shop.project.key, shop.spec.slug, 'requirements')
    await openAt(page, team, url)
    const lines = () => treeLines(page)
    await expect.poll(lines).toEqual(['Saved basket', '  1 The basket stays'])
    // on two documents of the spec, with a mark on each: one thing to decide
    await found(shop, [basketDifference(shop)])
    await expect.poll(lines, SOON).toEqual(['Saved basket (1!)', '  1 The basket stays (dot!)'])
    const params = { orgId: team.orgId, projectId: shop.project.id }
    const { point } = await clientOf(team).call('specs.openPoints.create', { params, body: { kind: 'assumption', title: 'Does a guest have a basket?', assumed: 'Yes', links: [{ documentId: shop.requirements, anchor: '1.1' }] } })
    await expect.poll(lines, SOON).toEqual(['Saved basket (2!)', '  1 The basket stays (dot!)'])
    await clientOf(team).call('specs.openPoints.decide', { params: { ...params, number: point.number }, body: { outcome: 'confirmed', reason: 'Asked.', updatedAt: point.updatedAt } })
    await expect.poll(lines, SOON).toEqual(['Saved basket (1!)', '  1 The basket stays (dot!)'])
    await decideDifference(shop, { answer: 'code_wrong', reason: 'Customer service promised 90 days.' })
    await expect.poll(lines, SOON).toEqual(['Saved basket', '  1 The basket stays'])
  })

  test('suggestions that wait: a pencil at the document and its folders for everybody, in the tree of the features too, and gone once somebody decided', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const shop = await treeShop(await specsTeam(browser, TEAM), ROLES)
    const { team, specs, features, url } = shop
    const [eddie, victor] = [team.people[EDDIE]!.page, team.people[VICTOR]!.page]
    const [asEddie, client] = [clientOf(team, team.people[EDDIE]!), clientOf(team)]
    const suggest = async (documentId: string, exact: string, text: string) => (await asEddie.call('specs.suggestions.create', { params: { orgId: team.orgId, documentId }, body: { kind: 'replace', anchor: { quote: { exact } }, text } })).id
    const decide = (how: 'accept' | 'reject', suggestionId: string) => client.call(`specs.suggestions.${how}`, { params: { orgId: team.orgId, suggestionId } })
    /** The rows with a pencil, with its number. */
    const pencils = (one: Page) => one.locator('.document-tree > li').evaluateAll((rows) => rows.flatMap((row) => { const mark = row.querySelector('[data-suggestions-mark]'); return mark ? [`${row.querySelector('.tree-name > span:last-child')!.textContent} ${mark.getAttribute('data-suggestions-mark')}`] : [] }))
    const words = (count: number) => en(`specs.tree.suggestions_${count === 1 ? 'one' : 'other'}`).replace('{{count}}', String(count))
    const featureRow = (one: Page) => one.locator('[data-feature-row="sign-in"]')
    await openAt(page, team, url('order'))
    await openAt(victor, team, url('card', 'design'))
    await openShown(eddie, team, `${specsPaths.project(team.orgSlug, 'TREE')}/features`, featureRow(eddie))
    expect([await pencils(page), await pencils(victor)]).toEqual([[], []])
    await expect(eddie.locator('[data-suggestions-mark]')).toHaveCount(0)

    // two in one document, one in a design, one in a feature: each at its document, and summed up above it
    const saved = specs.saved.documents.requirements!
    const first = await suggest(saved, 'SHALL do a reminder before my basket is emptied', 'SHALL send a reminder before the basket is emptied')
    const second = await suggest(saved, 'SHALL do what "Rule 5 of a saved basket" needs', 'SHALL do nothing')
    const inDesign = await suggest(specs.card.documents.design!, 'The provider keeps the card.', 'We keep no card.')
    const inFeature = await suggest(features['sign-in'], 'Who somebody is.', 'How we know who somebody is.')
    await expect.poll(() => pencils(page), SOON).toEqual(['Sign in 1', 'Basket 2', 'Saved basket 2'])
    await expect.poll(() => pencils(victor), SOON).toEqual(['Checkout 1', 'Payment 1', 'Card payment 1'])
    await expect(featureRow(eddie).locator('[data-suggestions-mark="1"]')).toBeVisible(SOON)
    await expect(featureRow(eddie)).toHaveAccessibleName(new RegExp(words(1)))
    await expect(rowOf(page, 'Saved basket')).toHaveAttribute('aria-label', `Saved basket, ${words(2)}`)
    // it is no open point: the filter for what is open leaves it out, and beside one both are said
    await comment(team, saved, { exact: 'SHALL do my basket after I signed in', kind: 'unclear', body: 'All of it?' })
    await expect(rowOf(page, 'Saved basket')).toHaveAttribute('aria-label', `Saved basket, ${en('specs.tree.flags_one').replace('{{count}}', '1')}, ${words(2)}`, SOON)
    for (const colorScheme of ['light', 'dark'] as const) for (const one of [page, eddie]) {
      await one.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(one)
    }
    const fits = (one: Page) => one.locator('.frame-tree-body').evaluate((element) => element.scrollWidth <= element.clientWidth)
    expect([await sideways(page), await fits(page)]).toEqual([0, true])
    for (const width of [390, 320]) {
      await eddie.setViewportSize({ width, height: 800 })
      await expect.poll(() => sideways(eddie)).toBe(0)
    }

    // decided one after the other: every number follows, without a reload
    await decide('accept', first)
    await expect.poll(() => pencils(page), SOON).toEqual(['Sign in 1', 'Basket 1', 'Saved basket 1'])
    for (const each of [second, inDesign]) await decide('reject', each)
    await expect.poll(() => pencils(page), SOON).toEqual(['Sign in 1'])
    await expect.poll(() => pencils(victor), SOON).toEqual([])
    await decide('accept', inFeature)
    await expect.poll(() => pencils(page), SOON).toEqual([])
    await expect(eddie.locator('[data-suggestions-mark]')).toHaveCount(0, SOON)
  })

  test('a spec, a folder and a feature are renamed, moved, made and taken out, with the menu, by dragging and with the keyboard, and the others see it', async ({ page, browser, specsTeam }) => {
    test.setTimeout(300_000)
    const shop = await treeShop(await specsTeam(browser, TEAM), ROLES)
    const { team, url } = shop
    const eddie = team.people[EDDIE]!.page
    await openAt(page, team, url('order'))
    await openAt(eddie, team, url('order'))
    await expectLines(page, ORDER)

    await test.step('rename: a spec, a folder, and the open document keeps its place', async () => {
      await choose(page, 'Basket merge', 'rename')
      const field = page.getByRole('dialog').getByRole('textbox').first()
      await expect(field).toHaveValue('Basket merge')
      await field.fill('Two baskets')
      await page.locator('[data-item-rename-save]').click()
      await expect(rowOf(page, 'Two baskets')).toBeVisible()
      await expect(rowOf(eddie, 'Two baskets')).toBeVisible(SOON)
      // the focus is where the person was
      await expect.poll(() => page.evaluate(() => document.activeElement?.closest('[role="treeitem"]')?.getAttribute('title'))).toBe('Two baskets')
      await choose(page, 'Payment', 'rename')
      await page.getByRole('dialog').getByRole('textbox').first().fill('Paying')
      await page.locator('[data-folder-save]').click()
      await expect(rowOf(eddie, 'Paying')).toBeVisible(SOON)
      await expect(current(page)).toHaveText('Order confirmation')
    })

    await test.step('move with the menu: into a folder, out of it, and one step up', async () => {
      await choose(page, 'Card payment', 'move')
      await page.getByRole('dialog').getByRole('radio', { name: 'Basket' }).check()
      await page.locator('[data-move-save]').click()
      const moved = [...TOP, 'Basket', '  Saved basket', '  Two baskets', '  Card payment', 'Checkout', '  Paying', '  Order confirmation', WORDS, 'The shop as a whole']
      await expectLines(page, moved)
      await expectLines(eddie, moved)
      await choose(page, 'Card payment', 'up')
      await expectLines(page, [...TOP, 'Basket', '  Saved basket', '  Card payment', '  Two baskets', ...moved.slice(7)])
      await expect(said(page)).toContainText('Card payment')
      await choose(page, 'Two baskets', 'takeOut')
      await expectLines(page, [...TOP, 'Basket', '  Saved basket', '  Card payment', 'Checkout', '  Paying', '  Order confirmation', WORDS, 'The shop as a whole', 'Two baskets'])
    })

    await test.step('by dragging: a spec into a folder, a folder into another one, and what cannot be', async () => {
      await dragOnto(rowOf(page, 'Two baskets'), rowOf(page, 'Paying'))
      await expectLines(page, [...TOP, 'Basket', '  Saved basket', '  Card payment', 'Checkout', '  Paying', '    Two baskets', '  Order confirmation', WORDS, 'The shop as a whole'])
      await dragOnto(rowOf(page, 'Paying'), rowOf(page, 'Basket'))
      const all = [...TOP, 'Basket', '  Saved basket', '  Card payment', '  Paying', '    Two baskets', 'Checkout', '  Order confirmation', WORDS, 'The shop as a whole']
      await expectLines(page, all)
      await expectLines(eddie, all)
      // a folder never goes into one that is in it, and a feature is no part of a folder
      await dragOnto(rowOf(page, 'Basket'), rowOf(page, 'Paying'))
      await expect(said(page)).toHaveAttribute('data-tree-said', 'refused')
      await dragOnto(rowOf(page, 'Sign in'), rowOf(page, 'Checkout'))
      await expectLines(page, all)
    })

    await test.step('with the keyboard alone: Alt and the arrows', async () => {
      await rowOf(page, 'Order confirmation').focus()
      await page.keyboard.press('Alt+ArrowLeft')
      await expectLines(page, [...TOP, 'Basket', '  Saved basket', '  Card payment', '  Paying', '    Two baskets', 'Checkout', 'The shop as a whole', 'Order confirmation', WORDS_UP])
      expect(await focusedRow(page)).toBe('Order confirmation')
      // in no folder there is no order: it says so, and nothing moves
      await page.keyboard.press('Alt+ArrowUp')
      await expect(said(page)).toHaveAttribute('data-tree-said', 'refused')
      await rowOf(page, 'Checkout').focus()
      await page.keyboard.press('Alt+ArrowUp')
      const up = [...TOP, 'Checkout', 'Basket', '  Saved basket', '  Card payment', '  Paying', '    Two baskets', 'The shop as a whole', 'Order confirmation', WORDS_UP]
      await expectLines(page, up)
      await expectLines(eddie, up)
    })

    await test.step('a new folder, a new page in it, and the folder deleted with what is in it kept', async () => {
      await page.locator('[data-tree-add-button]').click()
      await page.locator('[data-tree-add="folder"]').click()
      await page.getByRole('dialog').getByRole('textbox').first().fill('Delivery')
      await page.locator('[data-folder-save]').click()
      await expect(rowOf(page, 'Delivery')).toBeVisible()
      // the person is faster than the page, which reads the folders for three seconds: the new page is in this folder all the same
      await page.route('**/contents', async (route) => {
        await new Promise((done) => setTimeout(done, 3_000))
        await route.fallback().catch(() => {})
      })
      await choose(page, 'Delivery', 'newSpec')
      // the page New change, which keeps the folder; the dialog stands behind its "More choices"
      await expect(page.locator('[data-change-form] textarea')).toBeFocused()
      await page.locator('[data-more-choices]').click()
      await page.getByRole('dialog').getByRole('textbox').first().fill('Delivery address')
      await page.locator('[data-create-spec]').click()
      await expect(ready(page)).toBeVisible({ timeout: 30_000 })
      await page.unroute('**/contents')
      await expect(current(page)).toHaveText('Delivery address')
      await expect(rowOf(page, 'Delivery address')).toHaveAttribute('aria-level', '2')
      await choose(page, 'Delivery', 'delete')
      await page.locator('[data-folder-delete]').click()
      await expect(rowOf(page, 'Delivery')).toHaveCount(0)
      await expect(current(page)).toHaveText('Delivery address')
      await expect(rowOf(page, 'Delivery address')).toHaveAttribute('aria-level', '1')
    })

    await test.step('features: out of the one above and under it again', async () => {
      const code = rowOf(page, 'By a code')
      await expect(code).toHaveAttribute('aria-level', '2')
      await code.focus()
      await page.keyboard.press('Alt+ArrowLeft')
      await expect(code).toHaveAttribute('aria-level', '1')
      await dragOnto(code, rowOf(page, 'Sign in'))
      await expect(code).toHaveAttribute('aria-level', '2')
      expect(await actionsOf(page, 'Sign in')).toContain('down')
    })
  })

  test('the open document is always in sight, what was closed stays closed, and beside a design stand the designs', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const shop = await treeShop(await specsTeam(browser, TEAM), ROLES)
    const { team, url, specs, folders, project } = shop
    await openAt(page, team, url('saved'))
    await expectLines(page, TREE)
    // Closed: the open document, and a folder that has nothing to do with it
    await rowOf(page, 'Saved basket').hover()
    await rowOf(page, 'Saved basket').locator('[data-tree-toggle]').click()
    await rowOf(page, 'Checkout').click()
    const closed = [...TOP, 'Basket', '  Saved basket', '  Basket merge', 'Checkout', 'The shop as a whole']
    await expectLines(page, closed)
    await reloadShown(page, team, ready(page))
    await expectLines(page, closed)
    const second = await page.context().newPage()
    await openAt(second, team, url('saved'))
    await expectLines(second, closed)
    await second.close()

    // The next document opens to its requirements, and its folders although they were closed
    await openAt(page, team, url('card'))
    const card = [...TOP, 'Basket', '  Saved basket', '  Basket merge', 'Checkout', '  Payment', '    Card payment', '      001 Pay by card', '      002 The card is refused', '  Order confirmation', 'The shop as a whole']
    await expectLines(page, card)
    // Somebody else puts it into a folder that is closed here: it stays in sight
    await nameOf(page, 'Saved basket').click()
    await expect(current(page)).toHaveText('Saved basket')
    await rowOf(page, 'Basket').click()
    await expect(current(page)).toHaveCount(0)
    await rowOf(page, 'Basket').click()
    await expect(current(page)).toHaveText('Saved basket')
    await clientOf(team, team.people[EDDIE]).call('specs.contents.move', { params: { orgId: team.orgId, projectId: project.id }, body: { entries: [{ kind: 'spec', id: specs.saved.id }], to: folders.payment } })
    await expect(rowOf(page, 'Saved basket')).toHaveAttribute('aria-level', '3', SOON)
    await expect(current(page)).toHaveText('Saved basket')
    await expect(current(page)).toBeInViewport()

    // The designs: those of the specs in their folders, and of the shop as a whole
    await openAt(page, team, url('card', 'design'))
    await expect(page.getByRole('navigation', { name: en('specs.tree.designs') })).toBeVisible()
    await expect.poll(() => treeLines(page).then((lines) => lines.filter((line) => !/^ {4,}\S/.test(line) || line.includes('Card') || line.includes('Overview')))).toEqual(expect.arrayContaining(['Basket', '  Basket merge', 'Checkout', '  Payment', '    Card payment', '      Overview', 'The shop as a whole']))
    const designs = (await treeLines(page)).join('\n')
    expect(designs).not.toMatch(/Product overview|Features/)
    // and of each feature, the smaller under the larger
    expect(designs).toMatch(/By feature\n {2}Sign in\n {4}By a code$/)
    await nameOf(page, 'Architecture').first().click()
    await expect(heading(page, 'Architecture')).toBeInViewport()
    expect(hashOf(page)).toBe('#architecture')
    await expectNoSeriousViolations(page)
    await nameOf(page, 'Basket merge').click()
    await expect(page).toHaveURL(new RegExp(`${url('merge', 'design')}$`))
  })

  test('who may only read, who has a part, and who has nothing', async ({ page, browser, specsTeam }) => {
    test.setTimeout(240_000)
    const shop = await treeShop(await specsTeam(browser, [...TEAM, { email: 'member@acme.test', orgRole: 'editor' }]), ROLES)
    const { team, url, project, specs } = shop
    await comment(team, specs.saved.documents.requirements!, { exact: 'SHALL do my basket after I signed in', kind: 'unclear', body: 'All of it?' })

    const viewer = team.people[VICTOR]!.page
    await openAt(viewer, team, url('saved'))
    await expect(rowOf(viewer, 'Basket').locator('[data-count="1"]')).toBeVisible()
    await expect(viewer.locator('[data-tree-add-button]')).toHaveCount(0)
    await expect(viewer.locator('.document-tree [data-row-menu]')).toHaveCount(0)
    await expect(viewer.locator('.document-tree [draggable="true"]')).toHaveCount(0)
    await rowOf(viewer, 'Basket merge').focus()
    await viewer.keyboard.press('Alt+ArrowUp')
    await expect(said(viewer)).toHaveAttribute('data-tree-said', 'refused')
    await nameOf(viewer, 'Old baskets').click()
    await expect(heading(viewer, /Old baskets/)).toBeInViewport()

    // Of the project only the feature By a code, with the one spec that changes it
    const mia = team.people['member@acme.test']!
    const client = clientOf(team)
    await client.call('specs.features.setForSpec', { params: { orgId: team.orgId, specId: specs.merge.id }, body: { documentIds: [shop.features['by-code']] } })
    await client.call('specs.areas.put', { params: { orgId: team.orgId, projectId: project.id, userId: userIdOf(team, 'member@acme.test') }, body: { role: 'editor', documentIds: [shop.features['by-code']] } })
    mia.consoleGuard.allow(/status of 40[34]/)
    await openAt(mia.page, team, url('merge'))
    await expect.poll(() => treeLines(mia.page)).toEqual(['By a code', '  Overview', '  Words', '  Requirements', '  Rules', '  Not part of this', '  Changes', '    Basket merge', '      001 One basket after sign-in'])

    // A guest with the whole project reads the tree; one of another company gets nothing of it
    const email = newAddress('guest')
    const invited = await client.call('specs.guests.invite', { params: { orgId: team.orgId, projectId: project.id }, body: { email, wholeProject: true, role: 'viewer', endsOn: new Date(Date.now() + 10 * 86_400_000).toISOString().slice(0, 10) } })
    if (invited.result !== 'invited') throw new Error('was a guest already')
    const guest = await newGuest(browser, email)
    await signInNew(guest.page, email, '/account')
    await guest.page.goto(invited.acceptUrl)
    signedInNow(guest)
    await guest.page.locator('[data-guest-open]').click()
    await expect(guest.page.locator('[data-guest-open]')).toHaveCount(0)
    await openAt(guest.page, team, url('saved'))
    await expect(rowOf(guest.page, 'Old baskets')).toBeVisible()
    await expect(guest.page.locator('[data-tree-add-button], .document-tree li:not([data-kind="features"]) [data-row-menu]')).toHaveCount(0)

    const other = await newGuest(browser, 'owner@globex.test')
    other.consoleGuard.allow(/status of 404/)
    await signInNew(other.page, 'owner@globex.test', '/account')
    const answers: number[] = []
    other.page.on('response', (response) => { if (response.url().includes(project.id)) answers.push(response.status()) })
    await other.page.goto(url('saved'))
    await expect(other.page.getByRole('heading', { level: 1, name: en('web.shell.notFound.title') })).toBeVisible()
    await expect(treeOf(other.page)).toHaveCount(0)
    expect(answers.filter((status) => status < 400)).toEqual([])
    for (const path of ['tree', 'tree/search?q=basket']) expect((await other.page.request.get(`/api/v1/orgs/${team.orgId}/spec-projects/${project.id}/contents/${path}`)).status()).toBe(404)
  })

  test('no answer, no numbers, slow answers, and a move that is refused', async ({ page, browser, specsTeam, consoleGuard }) => {
    test.setTimeout(240_000)
    consoleGuard.allow(/Failed to load resource/)
    const shop = await treeShop(await specsTeam(browser, TEAM), ROLES)
    const { team, url } = shop
    const failed = { status: 500, contentType: 'application/json', body: '{"error":{"code":"internal","message":"made up"}}' }
    const READS = /\/contents\/tree(\?|$)/
    let isBroken = true
    await page.route(READS, (route) => (isBroken ? route.fulfill(failed) : route.continue()))
    await page.setViewportSize({ width: 1440, height: 900 })
    await openShown(page, team, url('saved'), ready(page))
    const again = page.locator('nav[data-frame-part="tree"]').getByRole('button', { name: en('specs.project.retry') })
    await expect(again).toBeVisible()
    await expect(heading(page, /Survives sign-in/)).toBeVisible()
    isBroken = false
    await again.click()
    await expectLines(page, TREE)
    await page.unroute(READS)

    // What is open cannot be counted: the tree without numbers, and no filter that needs them
    await comment(team, shop.specs.saved.documents.requirements!, { exact: 'SHALL do my basket after I signed in', kind: 'unclear', body: 'All of it?' })
    await expect(rowOf(page, 'Basket').locator('[data-count="1"]')).toBeVisible(SOON)
    await page.route(READS, async (route) => {
      const answer = (await (await route.fetch()).json()) as { counted: boolean }
      await route.fulfill({ json: { ...answer, counted: false } })
    })
    await openAt(page, team, url('saved'))
    await expect(page.locator('[data-tree-uncounted]')).toHaveText(en('specs.tree.uncounted'))
    await expectLines(page, TREE)
    await page.locator('[data-tree-filter-button]').click()
    await expect(page.locator('[data-tree-only] option:disabled')).toHaveCount(2)
    await page.unroute(READS)

    // The texts cannot be searched: the names still are, and it says so
    const SEARCHES = /\/contents\/tree\/search\?/
    await page.route(SEARCHES, (route) => route.fulfill(failed))
    await search(page).fill('old baskets')
    await expect(page.locator('[data-tree-found]')).toContainText(en('specs.tree.searchFailed'))
    await expect(rowOf(page, 'Old baskets')).toBeVisible()
    await page.unroute(SEARCHES)
    await search(page).press('Escape')
    await search(page).press('Escape')

    // Refused: back at its place, and it says why
    const MOVES = /\/contents\/move(\?|$)/
    await page.route(MOVES, (route) => route.fulfill({ status: 409, contentType: 'application/json', body: '{"error":{"code":"conflict","message":"made up"}}' }))
    await choose(page, 'Basket merge', 'takeOut')
    await expect(said(page)).toHaveAttribute('data-tree-said', 'refused')
    await expect(rowOf(page, 'Basket merge')).toHaveAttribute('aria-level', '2')
    await page.unroute(MOVES)
    // Pressed twice, quickly: once done is enough
    const moves = requests(page, MOVES)
    await rowOf(page, 'Basket merge').focus()
    await page.keyboard.press('Alt+ArrowUp')
    await page.keyboard.press('Alt+ArrowUp')
    await expect(rowOf(page, 'Basket merge')).toHaveAttribute('aria-posinset', '1')
    await expect.poll(() => moves.length).toBe(1)

    // Three seconds for every answer: the tree waits at its place, the text does not wait for it
    await page.route(/\/api\/v1\/orgs\//, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 3_000))
      await route.continue().catch(() => {})
    })
    await page.goto(url('saved'))
    await expect(page.locator('nav[data-frame-part="tree"]').getByText(en('specs.contents.loading'))).toBeAttached({ timeout: 45_000 })
    await expect(treeOf(page)).toBeVisible({ timeout: 45_000 })
    await page.unroute(/\/api\/v1\/orgs\//)
  })

  test('the keyboard alone: rows, levels and numbers are said, and Enter leads into the text', async ({ page, browser, specsTeam }) => {
    test.setTimeout(180_000)
    const { team, url } = await treeShop(await specsTeam(browser, TEAM), ROLES)
    await openAt(page, team, url('merge'))
    const tree = page.getByRole('tree', { name: en('specs.frame.tree') })
    await expect(tree).toBeVisible()
    await expect(tree.getByRole('treeitem', { name: 'Card payment' })).toHaveAttribute('aria-level', '3')
    const step = async (keys: string, row: string) => {
      await page.keyboard.press(keys)
      await expect.poll(() => focusedRow(page), { message: keys }).toBe(row)
    }
    // One stop for Tab: the row of the open document
    await page.locator('[data-tree-add-button]').focus()
    await expect(treeOf(page).locator('li[tabindex="0"]')).toHaveCount(1)
    await rowOf(page, 'Basket merge').focus()
    await step('ArrowDown', 'One basket after sign-in')
    await step('ArrowUp', 'Basket merge')
    await step('ArrowLeft', 'Basket merge')
    await expect(rowOf(page, 'Basket merge')).toHaveAttribute('aria-expanded', 'false')
    await step('ArrowLeft', 'Basket')
    await step('ArrowRight', 'Saved basket')
    await step('ArrowRight', 'Saved basket')
    await expect(rowOf(page, 'Saved basket')).toHaveAttribute('aria-expanded', 'true')
    await step('ArrowRight', 'Survives sign-in')
    await step('ArrowDown', 'Old baskets')
    await step('End', 'The shop as a whole')
    await step('Home', 'Product overview')
    await step('c', 'Checkout')
    // The menu of a row by keyboard, and back to the row
    await page.keyboard.press('Tab')
    await page.keyboard.press('Enter')
    await expect(page.locator('[data-row-actions]')).toBeVisible()
    await page.keyboard.press('Escape')
    await expect(rowOf(page, 'Checkout').locator('[data-row-menu]')).toBeFocused()
    await step('ArrowLeft', 'Checkout')
    // A requirement of another document
    await rowOf(page, 'Old baskets').focus()
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp('#REQ-SAV-002$'))
    await expect(heading(page, /Old baskets/)).toBeInViewport()
    await expect(rowOf(page, 'Old baskets')).toHaveAttribute('aria-current', 'location')
  })

  test('long names, five levels, equal names and nothing at all; on a phone with a finger, twice as large, light and dark', async ({ browser, page, specsTeam }) => {
    test.setTimeout(240_000)
    const shop = await treeShop(await specsTeam(browser, TEAM), ROLES)
    const { team, url, project, specs, folders } = shop
    const client = clientOf(team)
    const params = { orgId: team.orgId, projectId: project.id }
    let parentId = folders.payment
    for (const name of ['Third level', 'Fourth level', 'A fifth level with a name that is much longer than the tree is wide']) parentId = (await client.call('specs.contents.addFolder', { params, body: { name, parentId } })).folderId
    await client.call('specs.contents.move', { params, body: { entries: [{ kind: 'spec', id: specs.order.id }], to: parentId } })
    const long = `Ein sehr langer Name ${'und noch ein Wort '.repeat(20)}`.slice(0, 300).trim()
    await seedDocument(team, specs.order.documents.requirements!, requirementsText('Order confirmation', [requirement('ORD-001', long), requirement('ORD-002', 'By mail'), requirement('ORD-002', 'By mail'), requirement('ORD-004', 'سلة المشتريات')]))

    await openAt(page, team, url('order'))
    await expect(rowOf(page, 'By mail')).toHaveCount(2)
    await expect(rowOf(page, 'سلة المشتريات')).toBeVisible()
    await expect(current(page)).toHaveText('Order confirmation')
    expect(await rowOf(page, 'Order confirmation').getAttribute('aria-level')).toBe('6')
    // each of the two of the same name has its own place
    await nameOf(page, 'By mail').nth(1).click()
    expect(decodeURIComponent(hashOf(page))).toBe('#REQ-ORD-002~2')
    // on the fifth level there is no folder to make
    expect(await actionsOf(page, 'A fifth level with a name that is much longer than the tree is wide')).not.toContain('newFolder')
    expect(await actionsOf(page, 'Fourth level')).toContain('newFolder')
    const fits = (one: Page) => one.locator('.frame-tree-body').evaluate((element) => element.scrollWidth <= element.clientWidth)
    expect([await sideways(page), await fits(page)]).toEqual([0, true])
    for (const colorScheme of ['light', 'dark'] as const) {
      await page.emulateMedia({ colorScheme })
      await expectNoSeriousViolations(page)
    }
    // twice as large is half the window
    await page.setViewportSize({ width: 720, height: 450 })
    await page.locator('[data-frame-open-tree]').click()
    await expect(rowOf(page, 'By mail').nth(1)).toBeInViewport()
    expect(await sideways(page)).toBeLessThanOrEqual(0)

    const context = await browser.newContext({ storageState: await page.context().storageState(), viewport: { width: 390, height: 844 }, hasTouch: true, isMobile: true, baseURL: new URL(page.url()).origin })
    try {
      const phone = await context.newPage()
      await openShown(phone, team, url('saved'), ready(phone))
      const openTree = async () => {
        await phone.locator('[data-frame-open-tree]').tap()
        await expect(treeOf(phone)).toBeVisible()
      }
      await openTree()
      expect(await fits(phone)).toBe(true)
      const small = () => treeOf(phone).evaluate((element) => [...element.querySelectorAll<HTMLElement>('li, .tree-name, .tree-arrow, [data-row-menu]')].filter((one) => one.getBoundingClientRect().height < 36).map((one) => one.outerHTML.slice(0, 80)))
      expect(await small()).toEqual([])
      await expectNoSeriousViolations(phone)
      // the arrow opens and closes, the name leads there, and the text is what shows then
      await rowOf(phone, 'Checkout').locator('[data-tree-toggle]').tap()
      await expect(rowOf(phone, 'Checkout')).toHaveAttribute('aria-expanded', 'false')
      await nameOf(phone, 'Rule 8 of a saved basket').tap()
      await expect(treeOf(phone)).toBeHidden()
      await expect(heading(phone, /Rule 8 of a saved basket/)).toBeInViewport()
      await openTree()
      await phone.setViewportSize({ width: 320, height: 640 })
      expect([await sideways(phone) <= 0, await fits(phone)]).toEqual([true, true])
      // a menu stands at its button, with the tree behind it
      const isAt = async (button: Locator) => {
        const [menu, from] = await Promise.all([phone.getByRole('menu').boundingBox(), button.boundingBox()])
        return !!menu && !!from && Math.min(Math.abs(menu.y - (from.y + from.height)), Math.abs(from.y - (menu.y + menu.height))) < 12
      }
      for (const button of [phone.locator('[data-tree-add-button]'), rowOf(phone, 'Basket merge').locator('[data-row-menu]')]) {
        await button.tap()
        await expect.poll(() => isAt(button)).toBe(true)
        await phone.keyboard.press('Escape')
        await expect(phone.getByRole('menu')).toHaveCount(0)
        await expect(treeOf(phone)).toBeVisible()
        await expect(button).toBeFocused()
      }
      await rowOf(phone, 'Basket merge').locator('[data-row-menu]').tap()
      await phone.locator('[data-row-action="move"]').tap()
      await expect(phone.getByRole('dialog')).toBeVisible()
      expect(await sideways(phone)).toBeLessThanOrEqual(0)
    } finally {
      await context.close()
    }
  })
})
