/**
 * Long names of everything at once (SHL-6, #1883): the organisation, the project, a spec, its folder, a feature, a design, a work item, a
 * theme, a file of Knowledge with its folder, an automation and the person whose work it all is. Each name is as long as the app takes it, and
 * its last part is one word without a place to break. On a small phone, a phone, a laptop and a very wide screen:
 *
 * - no page is wider than the window, and no button, link or field reaches past its edge;
 * - a name that is cut off is there whole, as the tip of its element or as the name that a screen reader says;
 * - no name lies over a button or a link.
 */
import type { Browser, Page } from '@playwright/test'
import { sideways } from '../support/sideways.ts'
import { steady } from '../support/waits.ts'
import type { BigProject } from './support/big-project.ts'
import { showTab } from './support/side-panel.ts'
import { clientOf, expect, openShown, setNewScreens, specsPaths, test } from './support/specs-fixtures.ts'

const WORD = 'Rücksendekostenerstattungsantragsformularbearbeitungsrichtlinien'
/** `what`, then as many words as there is room for before the long one, so that the name has `chars` characters. */
function longName(what: string, chars: number): string {
  const words = `${what} for customers who send a parcel back from abroad and wait for their money since the end of the holidays, `
  const room = chars - WORD.length
  return (words.repeat(Math.ceil(room / words.length)).slice(0, room - 1).trimEnd() + ' ').padEnd(room, 'x') + WORD
}

const NAMES = {
  organisation: longName('Parcels', 80),
  person: longName('Ada', 80),
  project: longName('Returns', 120),
  specFolder: longName('Rules', 120),
  spec: longName('Refunds', 200),
  feature: longName('Refund', 200),
  design: longName('Service', 200),
  item: longName('Pay back', 300),
  theme: longName('Waiting', 200),
  file: longName('Talk', 200),
  folder: longName('Interviews', 100),
  automation: longName('Tell everybody', 100),
  message: longName('It takes long', 200),
}
const ADA = 'ada.long@names.test'

/** Gives everything its long name. The key of a message with one. */
async function rename({ team, project, specs, features, designs, items, files, themes, automationId }: BigProject): Promise<string> {
  const client = clientOf(team)
  const org = { orgId: team.orgId }
  const inProject = { ...org, projectId: project.id }
  await client.call('orgs.update', { params: org, body: { name: NAMES.organisation } })
  await clientOf(team, team.people[ADA]!).call('me.update', { body: { displayName: NAMES.person } })
  await client.call('specs.projects.update', { params: inProject, body: { name: NAMES.project } })
  await client.call('specs.specs.update', { params: { ...org, specId: specs[0]!.id }, body: { title: NAMES.spec } })
  await client.call('specs.projectDocs.update', { params: { ...org, documentId: features['saved-basket']!.id }, body: { title: NAMES.feature } })
  await client.call('specs.projectDocs.update', { params: { ...org, documentId: designs['checkout-service']!.id }, body: { title: NAMES.design } })
  await client.call('specs.themes.update', { params: { ...org, themeId: (await client.call('specs.themes.list', { params: inProject, query: {} })).items.find(({ key }) => key === themes[0])!.id }, body: { title: NAMES.theme } })
  const { file } = await client.call('specs.knowledge.get', { params: { ...org, fileId: files[0]! } })
  await client.call('specs.knowledge.update', { params: { ...org, fileId: file.id }, body: { name: NAMES.file } })
  await client.call('specs.knowledge.folders.update', { params: { ...org, folderId: file.folderId! }, body: { name: NAMES.folder } })
  const item = await client.call('specs.workItems.get', { params: { ...org, key: items[9]! } })
  await client.call('specs.workItems.update', { params: { ...org, key: item.key }, body: { version: item.version, title: NAMES.item, assigneeId: team.people[ADA]!.userId } })
  const { folderId } = await client.call('specs.contents.addFolder', { params: inProject, body: { name: NAMES.specFolder } })
  await client.call('specs.contents.move', { params: inProject, body: { entries: [{ kind: 'spec', id: specs[0]!.id }], to: folderId } })
  // What waits for somebody, on the home and in the document
  await clientOf(team, team.people[ADA]!).call('specs.comments.createThread', { params: { ...org, documentId: specs[0]!.documents.find(({ kind }) => kind === 'requirements')!.id }, body: { anchor: { type: 'document' }, body: 'How long does that take?' } })
  await client.call('specs.automations.update', { params: { ...org, automationId }, body: { name: NAMES.automation } })
  return (await client.call('specs.feedback.submit', { params: inProject, body: { title: NAMES.message, body: 'Three weeks, and no word.' } }, { idempotencyKey: `long-${project.id}` })).item.key
}

interface Place {
  path: string
  /** It is there when the page is. */
  shows: string
  /** What the person opens there. */
  opens?: (page: Page) => Promise<void>
}

/** The places of a project, and one page of each kind behind them. */
function placesOf({ team, project, specs, items, files, themes, automationId }: BigProject, message: string): Record<string, Place> {
  const base = specsPaths.project(team.orgSlug, project.key)
  const document = '[data-spec-editor-content]'
  const spec = `${base}/s/${specs[0]!.slug}/requirements`
  return {
    home: { path: base, shows: '[data-waits], [data-page-title]' },
    specs: { path: `${base}/requirements`, shows: '[data-spec-list-section]' },
    spec: { path: spec, shows: document },
    'the comments of a spec': { path: spec, shows: document, opens: (page) => showTab(page, 'comments') },
    'the connections of a spec': { path: spec, shows: document, opens: (page) => showTab(page, 'connections') },
    'the menu of a spec': { path: spec, shows: document, opens: (page) => page.locator('[data-page-bar-menu]').click() },
    features: { path: `${base}/features`, shows: '[data-feature-tree]' },
    feature: { path: `${base}/features/saved-basket`, shows: document },
    design: { path: `${base}/design`, shows: '[data-map-room], [data-design-map-list]' },
    'design document': { path: `${base}/design/checkout-service`, shows: document },
    'work items': { path: `${base}/items`, shows: '[data-work-list]' },
    'table of work items': { path: `${base}/items?look=table`, shows: '[data-table-region]' },
    board: { path: `${base}/items/board`, shows: '[data-board-region]' },
    'work item': { path: `${base}/items/${items[9]}`, shows: '[data-item-section="purpose"]' },
    tests: { path: `${base}/tests`, shows: '[data-tests-table]' },
    knowledge: { path: `${base}/knowledge`, shows: '.document-tree' },
    'knowledge file': { path: `${base}/knowledge/${files[0]}`, shows: document },
    message: { path: `${base}/feedback/${message}`, shows: ':is(h1, h2):has-text("It takes long")' },
    themes: { path: `${base}/feedback/themes`, shows: '[data-themes-list]' },
    theme: { path: `${base}/feedback/themes/${themes[0]}`, shows: ':is(h1, h2):has-text("Waiting for customers")' },
    automations: { path: `${base}/automations`, shows: '[data-automations-home]' },
    automation: { path: `${base}/automations/${automationId}`, shows: '[data-automation-form]' },
    history: { path: `${base}/history`, shows: '[data-history-day]' },
    'settings, members': { path: `${base}/settings/members`, shows: '[data-project-settings]' },
    'all projects': { path: specsPaths.home(team.orgSlug), shows: '[data-project-row], [data-specs-home]' },
    'my work': { path: `${specsPaths.home(team.orgSlug)}/my-work`, shows: 'h1' },
  }
}

/** The names on the page that are cut off and nowhere whole, the controls that reach past what they stand in, and those with something over them. */
const wrongWith = (page: Page, names: readonly string[]): Promise<string[]> =>
  page.evaluate((names) => {
    const wrong: string[] = []
    const seen = (el: Element) => el.checkVisibility({ visibilityProperty: true, opacityProperty: true }) && el.getBoundingClientRect().width > 1 && el.getBoundingClientRect().height > 1
    const called = (el: Element) => `${el.tagName.toLowerCase()} "${(el.getAttribute('aria-label') ?? el.textContent ?? '').trim().replace(/\s+/g, ' ').slice(0, 40)}" (.${(el.getAttribute('class') ?? '').split(' ').slice(0, 3).join('.')})`
    const clips = (style: CSSStyleDeclaration) => style.overflowX === 'hidden' || style.overflowX === 'clip'
    const main = document.body

    for (const el of main.querySelectorAll('*')) {
      const own = [...el.childNodes].filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent).join('').trim()
      const name = own.length < 12 ? undefined : names.find((name) => own.includes(name.slice(0, 24)) || (own.endsWith('…') && name.startsWith(own.slice(0, -1))))
      if (!name || !seen(el)) continue
      let isCut = !own.includes(name)
      const letters = document.createRange()
      letters.selectNodeContents(el)
      const { right, bottom } = letters.getBoundingClientRect()
      for (let up: Element | null = el; !isCut && up && up !== main; up = up.parentElement) {
        const style = getComputedStyle(up)
        if (style.overflowX === 'auto' || style.overflowX === 'scroll' || style.overflowY === 'auto' || style.overflowY === 'scroll') break
        const box = up.getBoundingClientRect()
        // the lowest line reaches a little below a box that is as high as its text
        if (clips(style) && (right > box.right + 1 || bottom > box.bottom + 4)) isCut = true
      }
      if (!isCut) continue
      // The row of a list gives its tip when the pointer comes
      el.dispatchEvent(new MouseEvent('mouseover', { bubbles: true }))
      let isWhole = false
      for (let up: Element | null = el, steps = 0; !isWhole && up && steps < 6; up = up.parentElement, steps++) isWhole = [up.getAttribute('title'), up.getAttribute('aria-label')].some((words) => words?.includes(name))
      if (!isWhole) wrong.push(`cut off and nowhere whole: ${called(el)}`)
    }

    // the messages in the corner go by themselves
    const messages = [...document.querySelectorAll<HTMLElement>('[data-sonner-toaster]')]
    for (const one of messages) one.style.visibility = 'hidden'
    // An open menu lies over the page
    const menu = document.querySelector('[role="menu"]')
    for (const el of (menu ?? main).querySelectorAll<HTMLElement>('button, a[href], select, textarea, input:not([type="file"], [type="hidden"]), [role^="menuitem"]')) {
      if (!seen(el) || el.closest('[inert], [aria-hidden="true"], .sr-only') || getComputedStyle(el).display === 'inline') continue
      const box = el.getBoundingClientRect()
      for (let up = el.parentElement; up; up = up.parentElement) {
        const style = getComputedStyle(up)
        if (style.overflowX === 'auto' || style.overflowX === 'scroll') break
        const edge = up.getBoundingClientRect()
        if (up !== document.documentElement && !clips(style)) continue
        const right = up === document.documentElement ? window.innerWidth : edge.right
        if (box.right > right + 1 || box.left < edge.left - 1) wrong.push(`reaches past its edge by ${Math.round(Math.max(box.right - right, edge.left - box.left))} px: ${called(el)}`)
        break
      }
      el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' })
      const now = el.getBoundingClientRect()
      const [x, y] = [now.left + now.width / 2, now.top + now.height / 2]
      if (x < 0 || y < 0 || x >= innerWidth || y >= innerHeight) continue
      const over = document.elementFromPoint(x, y)
      if (over && !el.contains(over) && !over.contains(el) && !(el instanceof HTMLInputElement && [...(el.labels ?? [])].some((label) => label.contains(over)))) wrong.push(`${called(over)} lies over ${called(el)}`)
    }
    for (const one of messages) one.style.visibility = ''
    return [...new Set(wrong)]
  }, names)

const WIDTHS = [320, 390, 1280, 2560]

test('names as long as they may be: nothing is wider than the window, every name can be read, and nothing lies over a button', async ({ browser, bigProject }) => {
  test.setTimeout(420_000)
  const shop = await bigProject({ isAlone: true, members: [{ email: ADA, orgRole: 'admin', role: 'admin' }] })
  await setNewScreens(shop.team, true)
  const message = await rename(shop)
  const ada = shop.team.people[ADA]!
  const places = placesOf(shop, message)
  const only = process.env.NEXGILE_LONG_NAMES?.split(',')
  const wrong: string[] = []
  const look = async (browser: Browser, width: number) => {
    const context = await browser.newContext({ storageState: await ada.context.storageState(), viewport: { width, height: width < 600 ? 844 : 900 }, ...(width < 600 ? { hasTouch: true, isMobile: true } : {}) })
    try {
      const page = await context.newPage()
      for (const [name, place] of Object.entries(places)) {
        if (only && !only.includes(name)) continue
        try {
          await openShown(page, {}, place.path, page.locator(place.shows).filter({ visible: true }).first())
          await place.opens?.(page)
          await steady(() => page.evaluate(() => `${document.querySelectorAll('*').length} ${document.body.innerText.length}`), 600, { timeout: 20_000 })
          const found = [...(await sideways(page)), ...(await wrongWith(page, Object.values(NAMES)))]
          wrong.push(...found.map((one) => `${name}, ${width}: ${one}`))
        } catch (error) {
          // The other pages are looked at all the same
          wrong.push(`${name}, ${width}: did not open: ${String(error).split('\n')[0]}`)
        }
      }
    } finally {
      await context.close()
    }
  }
  await Promise.all(WIDTHS.map((width) => look(browser, width)))
  expect(wrong.sort().join('\n')).toBe('')
})
