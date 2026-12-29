/**
 * What a person does with a work item on the new screens (WRK-2): a field that has no value is not there, so it is added first; one that
 * is written is text until it is pressed; what is done with the item as a whole is in the menu of the line above it. `at`: the side
 * sheet, or the page.
 */
import { expect, type Locator, type Page } from '@playwright/test'
import { HAS_NEW_SCREENS } from './specs-fixtures.ts'

export type ItemPlace = Page | Locator
const pageOf = (at: ItemPlace): Page => ('page' in at ? at.page() : at)

const CHOSEN = ['assignee', 'priority', 'phase', 'type']
/** The state, or a field that is chosen from a list, and one that is being written. */
export const itemField = (at: ItemPlace, name: string): Locator => at.locator(`[data-item-field="${name}"]`)
/** The name of an item: a box on the screens of before, for somebody who may change it. */
export const itemTitle = (at: ItemPlace): Locator => at.locator('[data-item-title], [data-item-field="title"]').first()
export const itemRow = (at: ItemPlace, name: string): Locator => at.locator(`[data-item-field-row="${name}"]`)
/** Whether the list of a field is drawn by the page. Firefox and Safari show the one of the system, which no test can see or press. */
export const drawsItsList = (field: Locator): Promise<boolean> => field.evaluate((at) => getComputedStyle(at).appearance === 'base-select')
/** A press and a choice, as a person does it. */
export async function chooseIn(field: Locator, label: string): Promise<void> {
  if (!(await drawsItsList(field))) return void (await field.selectOption({ label }))
  await field.click()
  await field.getByRole('option', { name: label }).click()
}

/** The fields that are shown, in their order. */
export const itemRows = (at: ItemPlace): Promise<string[]> => at.locator('[data-item-field-row]').evaluateAll((all) => all.map((one) => (one as HTMLElement).dataset.itemFieldRow!))

/** Opens **Add a field** and chooses something in it. */
export async function addToItem(at: ItemPlace, what: string): Promise<void> {
  await at.locator('[data-item-add-field]').click()
  await pageOf(at).locator(`[data-item-add="${what}"]`).click()
}

/** Gives a field a value, whether it has one or not. For a list: the value, or `{ label }`. Written ones are saved with Enter. */
export async function setItemField(at: ItemPlace, name: string, value: string | { label: string }): Promise<void> {
  const page = pageOf(at)
  if (name === 'status') {
    await itemField(at, name).selectOption(value)
    return
  }
  if (CHOSEN.includes(name)) {
    if ((await itemField(at, name).count()) > 0) return void (await itemField(at, name).selectOption(value))
    await addToItem(at, name)
    const entry = typeof value === 'string' ? page.locator(`[data-item-add-value="${value}"]`) : page.locator('[data-item-add-value]').filter({ hasText: value.label })
    // The list beside the menu is there before it has its place: a pointer that goes to it too early closes it
    await expect(entry).toBeInViewport()
    await entry.click()
    return
  }
  const open = at.locator(`[data-item-field-open="${name}"]`)
  if ((await open.count()) > 0) await open.click()
  else await addToItem(at, name)
  await expect(itemField(at, name)).toBeFocused()
  await itemField(at, name).fill(typeof value === 'string' ? value : value.label)
  await itemField(at, name).press('Enter')
}

/**
 * The box in which something is written, on the screens of before and on the new ones: there it was always open, here it comes with its
 * field, or with **Add a field**.
 */
export async function itemBox(at: ItemPlace, what: string, box = `[data-item-field="${what}"]`): Promise<Locator> {
  const found = at.locator(box)
  if ((await found.count()) > 0) return found
  const open = at.locator(`[data-item-field-open="${what}"]`)
  if ((await open.count()) > 0) await open.click()
  else await addToItem(at, what)
  await expect(found.first()).toBeVisible()
  return found
}

/** Unfolds a section of an item where it is folded; on the screens of before each is open. */
export async function unfoldInItem(at: ItemPlace, name: string): Promise<void> {
  const fold = at.locator(`[data-item-fold="${name}"]:not([data-open])`).getByRole('button').first()
  if ((await fold.count()) > 0) await fold.click()
}

/** The history of an item, unfolded where it is folded. */
export async function itemHistory(at: ItemPlace): Promise<Locator> {
  const history = at.locator('[data-item-history]')
  await expect(history).toBeAttached({ timeout: 30_000 })
  await unfoldInItem(at, 'history')
  return history
}

/** The same with the keyboard: to the menu, down to the entry, Enter. */
export async function inItemMenuByKey(at: ItemPlace, entry: string): Promise<void> {
  const page = pageOf(at)
  const menu = at.locator('[data-item-menu], [data-page-bar-menu]')
  if ((await menu.count()) === 0) return void (await at.locator(entry).press('Enter'))
  await menu.press('Enter')
  const all = page.locator('[data-page-bar-entries] [role^="menuitem"]')
  await expect(all.first()).toBeFocused()
  const steps = await all.evaluateAll((every, wanted) => every.findIndex((one) => one.matches(wanted)), entry)
  expect(steps, `the menu of the item has ${entry}`).toBeGreaterThanOrEqual(0)
  for (let at = 1; at <= steps; at++) {
    await page.keyboard.press('ArrowDown')
    await expect(all.nth(at)).toBeFocused()
  }
  await page.keyboard.press('Enter')
}

/** The chats that were shared on an item, unfolded where they are folded. */
export async function unfoldChats(at: ItemPlace): Promise<void> {
  const chats = at.locator('[data-item-shared-chats]')
  await expect(chats).toBeAttached({ timeout: 30_000 })
  const fold = at.locator('[data-item-fold="chats"]:not([data-open])').getByRole('button').first()
  if ((await fold.count()) > 0) await fold.click()
  await expect(chats).toBeVisible()
}

/** Chooses something in the menu of the line above the item; on the screens of before it is a button of the page. */
export async function inItemMenu(at: ItemPlace, entry: string): Promise<void> {
  if ((await at.locator('[data-item-menu], [data-page-bar-menu]').count()) === 0) return void (await at.locator(entry).click())
  await at.locator('[data-item-menu], [data-page-bar-menu]').click()
  await pageOf(at).locator(`[data-page-bar-entries] ${entry}`).click()
}

/**
 * A field that the item's ticket sets: closed, and it says where it can be changed. On the screens of before that is a box that nobody can
 * write in, on the new ones text beside a way to the ticket; there a field without a value (`''`) is not shown at all.
 */
export async function expectSetInTicket(at: ItemPlace, name: string, set: { value: string; shown: string }, sentence: string): Promise<void> {
  if (HAS_NEW_SCREENS) {
    await expect(itemField(at, name)).toHaveCount(0)
    await expect(at.locator(`[data-item-field-open="${name}"]`)).toHaveCount(0)
    if (name === 'status') await expect(at.locator('.item-state')).toHaveAttribute('data-item-status', set.value)
    else if (set.value === '') return expect(itemRow(at, name)).toHaveCount(0)
    else await expect(itemRow(at, name)).toContainText(set.shown)
    return expect(at.locator(`[data-set-in-jira="${name}"]`)).toHaveText(sentence)
  }
  await expect(itemField(at, name)).toHaveValue(set.value)
  await expect(itemField(at, name)).toBeDisabled()
  await expect(itemField(at, name)).toHaveAccessibleDescription(sentence)
}

/** A day (`2027-01-09`) as an item shows it. */
export const shownDay = (day: string): string => new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(new Date(`${day}T00:00:00Z`))
