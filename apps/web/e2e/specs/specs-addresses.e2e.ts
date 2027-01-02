/**
 * The address says what a page shows (QAL): whoever filters a list, sorts it or opens something beside it has the same after a reload, in a
 * second tab with the copied address, and after Back from another page. And what the address says is what stands there: the page's own entry
 * in the menu shows the whole list again, and Back brings the filter back.
 */
import { randomUUID } from 'node:crypto'
import type { Locator, Page } from '@playwright/test'
import { clientOf, expect, isInDepth, openShown, reloadShown, specsPaths, test, type SpecsTeam } from './support/specs-fixtures.ts'

/** A list of the project: its field to choose or to look for something, or its buttons of which one is pressed. */
interface List {
  path: string
  field?: string
  buttons?: string
  value: string
  /** The field is behind the button **Filters**, which is open again only when somebody presses it. */
  isFolded?: true
  /** No menu and no line of links leads to it, so nobody can press the entry of the page that they are on. `before`: with `specs.full_depth` the menu names it. */
  hasNoEntry?: true | 'before'
}

/** What the list says that it shows. */
const chosen = (page: Page, { field, buttons }: List): Promise<string> =>
  field ? page.locator(field).inputValue() : page.locator(`[${buttons}][aria-pressed="true"]`).evaluate((button, name) => button.getAttribute(name) ?? '', buttons!)
const control = (page: Page, { field, buttons, isFolded }: List): Locator => page.locator(isFolded ? '[data-filters-open]' : (field ?? `[${buttons}][aria-pressed="true"]`))

async function choose(page: Page, { field, buttons, value, isFolded }: List): Promise<void> {
  // opened in this tab before, they still are: the page is found as it was left (#2508)
  const fold = page.locator('[data-filters-open]')
  if (isFolded && (await fold.getAttribute('aria-expanded')) !== 'true') await fold.click()
  if (!field) return page.locator(`[${buttons}="${value}"]`).click()
  const at = page.locator(field)
  if ((await at.evaluate((one) => one.tagName)) === 'SELECT') return void (await at.selectOption(value))
  await at.fill(value)
  await at.press('Enter')
}
/** Without its host, as the entries of the menu are written. */
const addressOf = (page: Page): string => page.url().slice(new URL(page.url()).origin.length)

/** One list: its filter, then each way to come back to it. */
async function followsItsAddress(page: Page, team: SpecsTeam, base: string, list: List): Promise<void> {
  await test.step(list.path, async () => {
    const own = `${base}${list.path}`
    const shows = async (value: string, address: string, at = page) => {
      await expect.poll(() => chosen(at, list), { message: `${list.path} shows ${value}` }).toBe(value)
      await expect.poll(() => addressOf(at)).toBe(address)
    }
    await openShown(page, team, own, control(page, list))
    const plain = await chosen(page, list)
    expect(plain).not.toBe(list.value)
    await choose(page, list)
    await expect.poll(() => new URL(page.url()).search).not.toBe('')
    const filtered = addressOf(page)
    await shows(list.value, filtered)

    await reloadShown(page, team, control(page, list))
    await shows(list.value, filtered)
    const second = await page.context().newPage()
    await openShown(second, team, filtered, control(second, list))
    await shows(list.value, filtered, second)
    await second.close()

    // Another page, and back
    await page.locator(`a[href="${base}"]`).first().click()
    await expect.poll(() => addressOf(page)).toBe(base)
    await page.goBack()
    await shows(list.value, filtered)
    if (list.hasNoEntry === 'before' ? !(await isInDepth(team)) : list.hasNoEntry) return expect(page.locator(`a[href="${own}"]`)).toHaveCount(0)

    // The page's own entry shows all of it, Back what was chosen, and Forward all of it again
    await page.locator(`a[href="${own}"]`).first().click()
    await shows(plain, own)
    await page.goBack()
    await shows(list.value, filtered)
    await page.goForward()
    await shows(plain, own)
  })
}

/** What is planned, written and tested. */
const PLANNED: readonly List[] = [
  { path: '/items', field: '[data-views-filters] input[type="search"]', value: 'basket' },
  { path: '/requirements', field: '[data-filter="type"]', value: 'feature', isFolded: true },
  { path: '/requirements', field: '[data-filter="phase"]', value: 'requirements', isFolded: true },
  { path: '/contents', field: '[data-index-filter]', value: 'basket', hasNoEntry: true },
  { path: '/features', field: '[data-feature-filter]', value: 'basket' },
  { path: '/tests', field: 'main input[type="search"]', value: 'card' },
  { path: '/tests/runs', field: 'main input[type="search"]', value: 'release' },
  { path: '/tests/bugs', field: 'main input[type="search"]', value: 'card' },
]
/** What comes in, is not settled yet or was found. */
const CAME_IN: readonly List[] = [
  { path: '/changes', buttons: 'data-change-filter', value: 'in_review' },
  { path: '/open-points', field: '[data-point-filter-state]', value: 'all' },
  { path: '/urgent-fixes', field: '[data-urgent-filter]', value: 'open', hasNoEntry: true },
  { path: '/requests', field: '[data-request-filter]', value: 'all', hasNoEntry: true },
  { path: '/security', field: '[data-security-findings] select', value: 'dismissed' },
  { path: '/checks', buttons: 'data-rule-checks-show', value: 'answered', hasNoEntry: 'before' },
  { path: '/feedback/themes', field: '[data-filter="theme-sort"]', value: 'quotes' },
]

test('a filtered list of the plan is the same after a reload, in a second tab and after Back; its entry in the menu shows all of it', async ({ bigProject, page }) => {
  test.setTimeout(240_000)
  const { team, project } = await bigProject()
  for (const list of PLANNED) await followsItsAddress(page, team, specsPaths.project(team.orgSlug, project.key), list)
})

test('a filtered list of what came in is the same after a reload, in a second tab and after Back; its entry in the menu shows all of it', async ({ bigProject, page }) => {
  test.setTimeout(240_000)
  const { team, project, documents } = await bigProject()
  // The states of the change requests stand above their list once it has two of them
  const at = { orgId: team.orgId, projectId: project.id }
  const asked = { title: 'Gift cards', askedBy: 'The shop', why: 'People ask for them.', what: 'Take gift cards.', places: [{ documentId: documents.requirements!, anchor: '1.1', change: 'changed' as const }], effortDays: 3, dateStays: true }
  const { request } = await clientOf(team).call('specs.changeRequests.create', { params: at, body: asked }, { idempotencyKey: randomUUID() })
  await clientOf(team).call('specs.changeRequests.send', { params: { ...at, number: request.number }, body: { version: request.version } })
  for (const list of CAME_IN) await followsItsAddress(page, team, specsPaths.project(team.orgSlug, project.key), list)
})

test('the page Work beside an open item: a filter chosen meanwhile stays when the item closes, and the entry Work closes both until Back', async ({ bigProject, page }) => {
  test.setTimeout(180_000)
  const { team, project, items } = await bigProject()
  const own = `${specsPaths.project(team.orgSlug, project.key)}/items`
  const field = page.locator('[data-views-filters] input[type="search"]')
  const row = page.locator(`[data-sheet-link="item:${items[0]}"]`).first()
  const sheet = page.locator('[data-side-sheet]')
  const look = async (words: string) => {
    await field.fill(words)
    await field.press('Enter')
    await expect.poll(() => new URL(page.url()).searchParams.get('q')).toBe(words || null)
  }
  const shows = async (words: string, isBeside: boolean) => {
    await expect(field).toHaveValue(words)
    await expect(sheet).toHaveCount(isBeside ? 1 : 0)
    await expect.poll(() => [...new URL(page.url()).searchParams.keys()].sort()).toEqual([...(words ? ['q'] : []), ...(isBeside ? ['sheet'] : [])])
  }
  await openShown(page, team, own, row)
  const { title } = await clientOf(team).call('specs.workItems.get', { params: { orgId: team.orgId, key: items[0]! }, query: {} })
  const first = title.split(' ')[0]!
  await row.click()
  await shows('', true)

  // A filter that was chosen while the item is open is not lost with it: neither by Back nor by the button that closes it
  await look(first)
  await shows(first, true)
  await page.goBack()
  await shows(first, false)
  await row.click()
  await shows(first, true)
  await sheet.locator('[data-sheet-close]').click()
  await shows(first, false)

  // The entry of the menu begins anew, without the item and without the filter; Back brings both
  await row.click()
  await shows(first, true)
  await page.locator(`[data-project-menu] a[href="${own}"]`).click()
  await shows('', false)
  await page.goBack()
  await shows(first, true)
  await page.goBack()
  await shows(first, false)
  await page.goForward()
  await page.goForward()
  await shows('', false)
})
