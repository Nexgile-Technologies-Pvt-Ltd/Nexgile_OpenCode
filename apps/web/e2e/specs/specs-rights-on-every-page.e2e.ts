/**
 * WLK-6 (#2288): somebody's role goes down to Viewer while a page of the project is open, and up to Editor again, on every page that they come to
 * (`buildBigProject`).
 *
 * The page says "Buttons that you cannot use any more are gone from this page". So whatever can be pressed or typed in there is the same as
 * on the page that is loaded anew with the new role: nothing that would be refused stays, and nothing that they still may is gone. Made an Editor
 * again, they have everything back that the page had.
 * `specs-own-rights.e2e.ts` looks at how it is said, on a few pages.
 *
 * It fails with the whole list. `NEXGILE_PAGES='requirements, tools'` looks only at the pages whose address has one of these words.
 */
import type { Page } from '@playwright/test'
import { steady } from '../support/waits.ts'
import { buildBigProject, type BigProject } from './support/big-project.ts'
import { openStill } from './support/measure.ts'
import { clientOf, expect, specsPaths, test } from './support/specs-fixtures.ts'

/** So many pages are open when the role changes, two in each browser: the streams of four would take all connections of one, and a person has five streams of notifications. */
const AT_ONCE = 4
const NAMED = /^(s|features|design|product|skills|knowledge)$/
const note = (page: Page) => page.locator('[data-rights-note]')

const firstOf = (shop: BigProject): string[] => [
  '', '/tools', '/settings/general', '/new', '/items/board', '/items/roadmap', '/design?view=list', '/design?view=text', '/features/saved-basket', '/design/checkout-service', '/product/who-buys-here',
  ...['requirements', 'design', 'tasks', 'impact', 'plan'].map((tab) => `/s/${shop.specs[0]!.slug}/${tab}`),
  `/knowledge/${shop.files[0]}`, `/items/${shop.items[9]}`, '/tests/cases/1', `/tests/runs/${shop.testRunId}`, `/feedback/themes/${shop.themes[0]}`, `/feedback/${shop.feedback[0]}`,
  `/automations/${shop.automationId}`, `/automations/runs/${shop.automationRunId}`,
]

/** What can be pressed or typed in, by what it is called; a number in a name may change meanwhile. */
const offered = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [contenteditable="true"], [role="button"], [role="switch"], [role="checkbox"]')]
    const isOut = (one: HTMLElement) => one.closest('[data-rights-note], [data-sonner-toaster], [inert], header') !== null || (one as HTMLButtonElement).disabled || one.getAttribute('aria-disabled') === 'true' || !one.checkVisibility({ visibilityProperty: true })
    return [...new Set(all.filter((one) => !isOut(one)).map((one) => {
      const name = one.getAttribute('aria-label') ?? (one.innerText || one.getAttribute('title') || one.getAttribute('placeholder') || (one.getAttribute('name') ?? '').replace(/^:r.*/, ''))
      return `${one.tagName.toLowerCase()}: ${name.trim().replace(/\s+/g, ' ').replace(/\d+/g, '0').slice(0, 90)}`
    }))].sort()
  })
/** What the page still reads is there. */
const settled = (page: Page): Promise<string[]> => steady(() => offered(page), 1_000, { timeout: 30_000, what: `what ${page.url()} offers` })

/** The page says that the role changed. A text that is written live says it by itself: who may only read has no caret in it. */
const isTold = (page: Page, canWrite: 'true' | 'false'): Promise<boolean> =>
  note(page).or(page.locator(`[data-editor-ready] .ProseMirror[contenteditable="${canWrite}"]`)).first().waitFor({ timeout: 20_000 }).then(() => true, () => false)

test('on every page: an Editor becomes a Viewer while it is open, and an Editor again, and what can be pressed is what the page offers that role', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { team, project, editor } = shop
  const base = specsPaths.project(team.orgSlug, project.key)
  const become = (role: 'viewer' | 'editor') => clientOf(team).call('specs.members.put', { params: { orgId: team.orgId, projectId: project.id, userId: editor.userId }, body: { role } })
  const asked = (process.env.NEXGILE_PAGES ?? '').split(',').map((one) => one.trim()).filter(Boolean)
  const isAsked = (path: string) => asked.length === 0 || asked.some((one) => path.includes(one))
  const kindOf = (path: string) => path.split('/').map((part, at, [, place]) => ((at === 2 && NAMED.test(place!)) || (at > 1 && /\d/.test(part)) ? '*' : part)).join('/')

  const left = firstOf(shop).filter(isAsked)
  const kinds = new Set(left.map(kindOf))
  const problems: string[] = []
  const storageState = { cookies: (await editor.page.context().storageState()).cookies, origins: [] }
  const contexts = await Promise.all(Array.from({ length: AT_ONCE / 2 }, () => browser.newContext({ storageState, viewport: { width: 1440, height: 900 } })))
  const pages = await Promise.all([...contexts, ...contexts].map((context) => context.newPage()))
  let count = 0
  while (left.length > 0) {
    const open = left.splice(0, AT_ONCE).map((path, at) => ({ path, page: pages[at]!, before: [] as string[], anew: [] as string[], says: [] as string[] }))
    count += open.length
    await Promise.all(open.map(async (one) => {
      await openStill(one.page, base + one.path)
      one.before = await settled(one.page)
      for (const to of await one.page.locator('a[href]').evaluateAll((all) => all.flatMap((a) => ((a as HTMLAnchorElement).origin === location.origin ? [(a as HTMLAnchorElement).pathname] : [])))) {
        const path = to.startsWith(`${base}/`) ? to.slice(base.length) : null
        if (path === null || kinds.has(kindOf(path)) || !isAsked(path)) continue
        kinds.add(kindOf(path))
        left.push(path)
      }
    }))
    await become('viewer')
    await Promise.all(open.map(async (one) => {
      const isSaid = await isTold(one.page, 'false')
      const stayed = await settled(one.page)
      // some addresses lead on to another one
      const { pathname, search } = new URL(one.page.url())
      await openStill(one.page, pathname + search)
      const anew = await settled(one.page)
      if (!isSaid) one.says.push('does not say that the role changed')
      for (const name of stayed.filter((name) => !anew.includes(name))) one.says.push(`${one.before.includes(name) ? 'stays' : 'comes'}: ${name}`)
      for (const name of anew.filter((name) => !stayed.includes(name))) one.says.push(`is missing: ${name}`)
      one.anew = anew
    }))
    await become('editor')
    await Promise.all(open.map(async (one) => {
      if (!(await isTold(one.page, 'true'))) one.says.push('does not say that the role is back')
      const now = await settled(one.page)
      // each change of a role is the newest line of the history, and the last one goes from the page for it
      const isPushedOut = (name: string) => one.path === '/history' && name.startsWith('a: ')
      for (const name of one.before.filter((name) => !now.includes(name) && !one.anew.includes(name) && !isPushedOut(name))) one.says.push(`does not come back: ${name}`)
      const said = one.says.map((what) => `${one.path || '/'}: ${what}`)
      problems.push(...said)
      if (said.length > 0) console.log(said.join('\n'))
    }))
    console.log(`[rights] ${count} pages, ${left.length} left, ${problems.length} problems`)
  }
  await Promise.all(contexts.map((context) => context.close()))
  expect(problems).toEqual([])
})
