/**
 * WLK-6 (#2288): the twenty functions of Specs that people use most, done to their end by an Editor, a Commenter, a Viewer and a guest with the
 * whole project. Whoever may do it, does it, and the platform has it afterwards. To whoever may not, it is not offered.
 *
 * `specs-offered-by-role.e2e.ts` presses everything that a role is offered; this one says what each role must be offered and what comes of it.
 * All four work in one project at the same time, as people do. `NEXGILE_PICTURES=<folder>` keeps a picture of each function for each role.
 */
import { mkdirSync } from 'node:fs'
import { join } from 'node:path'
import type { Page } from '@playwright/test'
import { setFlag } from '../support/admin.ts'
import type { BigProject } from './support/big-project.ts'
import { shareConnection } from './support/chat-turns.ts'
import { chooseMode, closeDocumentMenu, documentActions, modesOffered, runDocumentAction, selectionActions, stepsOffered } from './support/document-actions.ts'
import { savedWord } from './support/document-files.ts'
import { itemField } from './support/item-screen.ts'
import { openPanel, showTab } from './support/side-panel.ts'
import { caretAtEndOf, editorContent, selectText, storedMarkdown, untilStored } from './support/spec-editor.ts'
import { closeGuests, letInProject } from './support/specs-guests.ts'
import { clientOf, expect, openShown, specsPaths, test } from './support/specs-fixtures.ts'

const COMMENTER = 'member@acme.test'
const VIEWER = 'viewer@acme.test'
const PICTURES = process.env.NEXGILE_PICTURES

type Role = 'editor' | 'commenter' | 'viewer' | 'guest'
interface Place {
  role: Role
  page: Page
  shop: BigProject
  /** The spec that this role reads and writes in: each has its own, so that nobody waits for somebody else. */
  spec: { slug: string; requirements: string }
  open(path: string): Promise<void>
  openText(): Promise<void>
}
/** `true`: done to its end. `false`: it is not offered. */
type Doing = (at: Place) => Promise<boolean>

const main = (page: Page) => page.locator('#main')
/** Whether it is offered: a page has three seconds to show it. */
const isThere = (page: Page, selector: string) => page.locator(selector).filter({ visible: true }).first().waitFor({ timeout: 3_000 }).then(() => true, () => false)

const FUNCTIONS: ReadonlyArray<readonly [name: string, who: Record<Role, boolean>, doing: Doing]> = [
  ['the home of the project', all(), async ({ page, open }) => {
    await open('')
    // the numbers of its five stages, not only the grey lines before them
    await expect(page.locator('[data-stages="ready"]')).toContainText(/pages written/, { timeout: 20_000 })
    return true
  }],
  ['read a requirement', all(), async ({ page, openText }) => {
    await openText()
    await expect(editorContent(page)).toContainText('Prices are checked again')
    return true
  }],
  ['write in the text', only('editor'), async ({ page, shop, spec, openText }) => {
    await openText()
    if (!(await modesOffered(page)).includes('editing')) {
      await expect(editorContent(page)).not.toHaveAttribute('data-editor-mode', 'editing')
      return false
    }
    await chooseMode(page, 'editing')
    await caretAtEndOf(page, 'say so beside the item')
    await page.keyboard.type(' at once')
    await untilStored(shop.team, spec.requirements, (text) => text.includes('say so beside the item at once'), 'the words that were typed')
    return true
  }],
  ['suggest a change', all('viewer'), async ({ page, shop, spec, openText }) => {
    await openText()
    if (!(await modesOffered(page)).includes('suggesting')) return false
    await chooseMode(page, 'suggesting')
    await caretAtEndOf(page, 'the price of the day of the order')
    await page.keyboard.type(' in euros')
    await expect(async () => {
      const { items } = await clientOf(shop.team).call('specs.suggestions.list', { params: { orgId: shop.team.orgId, documentId: spec.requirements } })
      expect(items.some((one) => /in euros/.test(JSON.stringify(one)))).toBe(true)
    }).toPass({ timeout: 20_000 })
    expect(await storedMarkdown(shop.team, spec.requirements)).not.toContain('of the order in euros')
    return true
  }],
  ['comment on words', all('viewer'), async ({ page, shop, spec, openText }) => {
    await openText()
    await selectText(page, 'Old baskets are cleared')
    // the menu beside selected words comes a moment after them, for who has something in it
    const isOffered = await page.locator('[data-selection-menu]').waitFor({ timeout: 3_000 }).then(() => true, () => false)
    if (!isOffered || !(await selectionActions(page)).some((one) => /comment/.test(one))) return false
    await page.keyboard.press('Control+Alt+KeyM')
    const form = page.locator('[data-new-comment]')
    await form.locator('[data-comment-input]').fill('Who is told about it?')
    await form.locator('[data-comment-send]').click()
    await expect(async () => {
      const { items } = await clientOf(shop.team).call('specs.comments.listThreads', { params: { orgId: shop.team.orgId, documentId: spec.requirements } })
      expect(items.some((one) => one.comments.some((c) => c.body === 'Who is told about it?'))).toBe(true)
    }).toPass({ timeout: 20_000 })
    return true
  }],
  ['answer a comment', all('viewer'), async ({ page, shop, spec, openText }) => {
    await openText()
    await showTab(page, 'comments')
    const thread = page.locator('[data-comment-thread-item]').filter({ hasText: 'Is this right?' }).first()
    await expect(thread).toBeVisible({ timeout: 20_000 })
    await thread.locator('button').first().click()
    const view = page.locator('[data-comment-thread-view]')
    await expect(view).toContainText('Is this right?')
    if (!(await isThere(page, '[data-comment-thread-view] [data-comment-input]'))) return false
    await view.locator('[data-comment-input]').last().fill('Yes, it is.')
    await view.locator('[data-comment-send]').last().click()
    await expect(async () => {
      const { items } = await clientOf(shop.team).call('specs.comments.listThreads', { params: { orgId: shop.team.orgId, documentId: spec.requirements } })
      expect(items.some((one) => one.comments.some((c) => c.body === 'Yes, it is.'))).toBe(true)
    }).toPass({ timeout: 20_000 })
    return true
  }],
  ['accept a suggestion', only('editor'), async ({ page, openText }) => {
    await openText()
    await openPanel(page, 'suggestions')
    const waiting = page.locator('[data-suggestions-pending] > li')
    if ((await waiting.count()) === 0) return false
    const accept = waiting.first().locator('[data-suggestion-accept]')
    if ((await accept.count()) === 0) return false
    await accept.click()
    await expect(page.locator('[data-suggestions-decided] > li').first()).toHaveAttribute('data-suggestion-status', 'accepted', { timeout: 20_000 })
    return true
  }],
  ['approve the requirements', none(), async ({ page, openText }) => {
    await openText()
    return (await stepsOffered(page, 'requirements')).includes('approve')
  }],
  ['find a feature in the list and open it', all(), async ({ page, open }) => {
    await open('/features')
    const link = main(page).getByRole('link', { name: 'Saved basket', exact: true }).first()
    await expect(link).toBeVisible({ timeout: 20_000 })
    await link.click()
    await expect(page).toHaveURL(/\/features\/saved-basket/)
    await expect(editorContent(page)).toContainText('What the shop does today')
    return true
  }],
  ['the map of the product', all(), async ({ page, open }) => {
    await open('/design')
    await expect(page.locator('[data-map-box]').first()).toBeVisible({ timeout: 20_000 })
    await expect(main(page)).toContainText('Checkout service')
    return true
  }],
  ['a work item beside its list', all(), async ({ page, shop, open }) => {
    await open('/items')
    const row = page.locator(`[data-work-item-row="${shop.items[2]}"] [data-work-item-title]`)
    await expect(row).toBeVisible({ timeout: 20_000 })
    await row.click()
    await expect(page.locator(`[data-side-sheet="item:${shop.items[2]}"] [data-item-title]`)).toBeVisible({ timeout: 20_000 })
    return true
  }],
  ['change the state of a work item', only('editor'), async ({ page, shop, open }) => {
    await open(`/items/${shop.items[15]}`)
    await expect(page.locator('[data-item-title]').first()).toBeVisible({ timeout: 20_000 })
    const state = itemField(page, 'status')
    if ((await state.count()) === 0 || !(await state.isEnabled()) || !(await state.evaluate((one) => one instanceof HTMLSelectElement))) return false
    await state.selectOption('in_progress')
    await expect.poll(async () => (await clientOf(shop.team).call('specs.workItems.get', { params: { orgId: shop.team.orgId, key: shop.items[15]! } })).status, { timeout: 20_000 }).toBe('in_progress')
    return true
  }],
  ['write a work item', only('editor'), async ({ page, shop, open }) => {
    await open('/items')
    await expect(page.locator('[data-work-item-row]').first()).toBeVisible({ timeout: 20_000 })
    const begin = main(page).getByRole('button', { name: /^(New work item|New item|Write a work item)$/ }).filter({ visible: true })
    if ((await begin.count()) === 0) return false
    await begin.first().click()
    await page.locator('[data-new-item-title]').fill('Say how long a basket is kept')
    await page.locator('[data-new-item-create]').click()
    await expect(async () => {
      const { items } = await clientOf(shop.team).call('specs.workItems.list', { params: { orgId: shop.team.orgId, projectId: shop.project.id }, query: { limit: 50 } })
      expect(items.some((one) => one.title === 'Say how long a basket is kept')).toBe(true)
    }).toPass({ timeout: 20_000 })
    return true
  }],
  ['ask the agent about the page', { editor: true, commenter: true, viewer: true, guest: false }, async ({ page, openText }) => {
    await openText()
    if (!(await documentActions(page)).includes('agent.chat')) return false
    await runDocumentAction(page, 'agent.chat')
    const box = page.locator('[data-chat-question]').filter({ visible: true }).first()
    await expect(box).toBeVisible({ timeout: 20_000 })
    await box.fill('Which baskets are cleared, and when?')
    const sent = page.waitForResponse((answer) => /\/agent-chats\/[^/]+\/messages$/.test(new URL(answer.url()).pathname) && answer.request().method() === 'POST')
    await box.press('Enter')
    expect((await sent).ok()).toBe(true)
    await expect(page.locator('[data-chat-message]').first()).toContainText('Which baskets are cleared')
    return true
  }],
  ['search', all(), async ({ page, shop, open }) => {
    await open('')
    await page.keyboard.press('Control+Shift+F')
    if (!(await page.locator('[data-search-input]').waitFor({ timeout: 3_000 }).then(() => true, () => false))) return false
    await page.locator('[data-search-input]').fill('warehouse')
    await page.keyboard.press('Enter')
    await expect(page).toHaveURL(new RegExp(`/o/${shop.team.orgSlug}/specs/search`))
    await expect(main(page)).toContainText('Address of the warehouse', { timeout: 20_000 })
    return true
  }],
  ['read a file of Knowledge', all(), async ({ page, shop, open }) => {
    await open(`/knowledge/${shop.files[0]}`)
    await expect(main(page)).toContainText('A saved basket is kept for 90 days', { timeout: 20_000 })
    return true
  }],
  ['write a page of Knowledge', only('editor'), async ({ page, open }) => {
    await open('/knowledge')
    await expect(page.locator('[data-knowledge-tree="ready"]')).toBeVisible({ timeout: 20_000 })
    if (!(await isThere(page, '[data-tree-add-button]'))) return false
    await page.locator('[data-tree-add-button]').click()
    // a Commenter has a page of their own there, and none for the team
    if (!(await isThere(page, '[data-tree-add="page"]'))) return false
    await page.locator('[data-tree-add="page"]').click()
    const dialog = page.getByRole('dialog')
    await dialog.getByLabel('Name', { exact: true }).fill('How we pack a parcel')
    await dialog.getByRole('button', { name: 'Write', exact: true }).click()
    await expect(editorContent(page)).toBeVisible({ timeout: 20_000 })
    return true
  }],
  ['send feedback', all('guest'), async ({ role, page, shop, open }) => {
    await open('/feedback')
    if (!(await isThere(page, '[data-page-bar-menu]'))) return false
    await page.locator('[data-page-bar-menu]').click()
    if (!(await isThere(page, '[data-new-feedback-open]'))) return false
    await page.locator('[data-new-feedback-open]').click()
    await page.locator('[data-new-feedback] input[name="title"]').fill(`Words of the ${role}`)
    await page.locator('[data-new-feedback] textarea[name="body"]').fill('The basket is easy to find now.')
    await page.locator('[data-new-feedback-send]').click()
    await expect(async () => {
      const { items } = await clientOf(shop.team).call('specs.feedback.list', { params: { orgId: shop.team.orgId, projectId: shop.project.id }, query: { limit: 50 } })
      expect(items.some((one) => one.title === `Words of the ${role}`)).toBe(true)
    }).toPass({ timeout: 20_000 })
    return true
  }],
  ['how complete the page is', all(), async ({ page, openText }) => {
    await openText()
    await openPanel(page, 'depth')
    await expect(page.locator('[data-depth-panel] [data-depth-requirement]')).toHaveCount(3, { timeout: 20_000 })
    return true
  }],
  ['the page as a Word file', all(), async ({ page, openText }) => {
    await openText()
    if (!(await documentActions(page)).includes('doc-files.download')) return false
    const word = await savedWord(page, async () => {
      await runDocumentAction(page, 'doc-files.download')
      await page.locator('[data-document-file-start]').click()
    })
    expect(word.text).toContain('Prices are checked again')
    return true
  }],
]

function all(...without: Role[]): Record<Role, boolean> {
  return { editor: true, commenter: true, viewer: true, guest: true, ...Object.fromEntries(without.map((role) => [role, false])) }
}
function only(...those: Role[]): Record<Role, boolean> {
  return { ...none(), ...Object.fromEntries(those.map((role) => [role, true])) }
}
function none(): Record<Role, boolean> {
  return { editor: false, commenter: false, viewer: false, guest: false }
}

test.afterEach(closeGuests)

test('the twenty functions that people use most, as Editor, Commenter, Viewer and guest: done to the end by who may, and not offered to who may not', async ({ browser, bigProject, scriptedModel }) => {
  test.setTimeout(900_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: COMMENTER, orgRole: 'editor', role: 'commenter' }, { email: VIEWER, orgRole: 'viewer', role: 'viewer' }] })
  const { team, project } = shop
  // two of the twenty are there in full depth only: how complete a page is, and the search in the header
  await setFlag('specs.full_depth', '--enabled', 'true', '--allow-org', team.orgSlug)
  await shareConnection(team, await scriptedModel(() => ({ content: 'After 90 days.' }), { reply: 'After 90 days.' }))
  const base = specsPaths.project(team.orgSlug, project.key)
  const client = clientOf(team)
  const guest = await letInProject(browser, team.owner.page, { id: team.orgId }, project.id, 'commenter', base)
  const people: Record<Role, Page> = { editor: shop.editor.page, commenter: team.people[COMMENTER]!.page, viewer: team.people[VIEWER]!.page, guest: guest.page }
  // each has a spec of their own whose requirements nobody approved yet, with a comment and a suggestion that wait
  const roles = Object.keys(people) as Role[]
  const specs = new Map(roles.map((role, at) => [role, shop.specs[4 + at]!]))
  for (const [, spec] of specs) {
    const documentId = spec.documents.find((d) => d.kind === 'requirements')!.id
    const params = { orgId: team.orgId, documentId }
    await client.call('specs.comments.createThread', { params, body: { anchor: { type: 'quote', quote: { exact: 'keep the higher number', prefix: '', suffix: '' } }, body: 'Is this right?' } })
    await client.call('specs.suggestions.create', { params, body: { kind: 'replace', anchor: { quote: { exact: 'send the customer an email' } }, text: 'send the customer one email' } })
  }

  const wrong: string[] = []
  if (PICTURES) mkdirSync(PICTURES, { recursive: true })
  const walk = async (role: Role) => {
    const page = people[role]
    // a press that finds nothing is one line of the answer, not the end of the walk
    page.setDefaultTimeout(20_000)
    const spec = specs.get(role)!
    page.on('response', (answer) => {
      const { pathname } = new URL(answer.url())
      if ([401, 403, 404].includes(answer.status()) && pathname.startsWith('/api/')) wrong.push(`${role}: ${answer.status()} ${answer.request().method()} ${pathname}`)
    })
    const open = async (path: string) => {
      await openShown(page, team, `${base}${path}`, page.locator('h1').first())
    }
    const openText = async () => {
      await open(`/s/${spec.slug}/requirements`)
      await expect(page.locator('[data-editor-ready="true"]')).toBeVisible({ timeout: 30_000 })
      // they come back from another window: the page reads again what may have changed
      await page.evaluate(() => window.dispatchEvent(new Event('focus')))
    }
    const place: Place = { role, page, shop, spec: { slug: spec.slug, requirements: spec.documents.find((d) => d.kind === 'requirements')!.id }, open, openText }
    for (const [at, [name, who, doing]] of FUNCTIONS.entries()) {
      const answer = await doing(place).then((done) => (done ? 'done' : 'not offered'), (error: Error) => `failed: ${error.message.split('\n').slice(0, 3).join(' ')}`)
      if (PICTURES) await page.waitForLoadState('networkidle', { timeout: 3_000 }).catch(() => {})
      if (PICTURES) await page.screenshot({ path: join(PICTURES, `${String(at + 1).padStart(2, '0')}-${role}.png`) }).catch(() => {})
      console.log(`[used most] ${role}: ${name}: ${answer}`)
      if (answer !== (who[role] ? 'done' : 'not offered')) wrong.push(`${role}: ${name}: ${answer}`)
      await closeDocumentMenu(page).catch(() => {})
    }
  }
  await Promise.all(roles.map(walk))
  expect(wrong).toEqual([])
})
