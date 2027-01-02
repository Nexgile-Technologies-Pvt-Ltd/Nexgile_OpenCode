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
import type { Page, Request } from '@playwright/test'
import { steady } from '../support/waits.ts'
import { buildBigProject } from './support/big-project.ts'
import { KindsOfPages } from './support/kinds-of-pages.ts'
import { openStill } from './support/measure.ts'
import { clientOf, expect, test } from './support/specs-fixtures.ts'

/** So many pages are open when the role changes, two in each browser: the streams of four would take all connections of one, and a person has five streams of notifications. */
const AT_ONCE = 4
const note = (page: Page) => page.locator('[data-rights-note]')

/** What can be pressed or typed in, by what it is called; a number in a name may change meanwhile, and how long ago something was. */
const offered = (page: Page): Promise<string[]> =>
  page.evaluate(() => {
    const all = [...document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [contenteditable="true"], [role="button"], [role="switch"], [role="checkbox"]')]
    const isOut = (one: HTMLElement) => one.closest('[data-rights-note], [data-sonner-toaster], [inert], header') !== null || (one as HTMLButtonElement).disabled || one.getAttribute('aria-disabled') === 'true' || !one.checkVisibility({ visibilityProperty: true })
    return [...new Set(all.filter((one) => !isOut(one)).map((one) => {
      const name = one.getAttribute('aria-label') ?? (one.innerText || one.getAttribute('title') || one.getAttribute('placeholder') || (one.getAttribute('name') ?? '').replace(/^:r.*/, ''))
      return `${one.tagName.toLowerCase()}: ${name.trim().replace(/\s+/g, ' ').replace(/\d+/g, '0').replace(/\bnow$|0 (second|minute)s? ago/gi, 'a while ago').slice(0, 90)}`
    }))].sort()
  })
/** What a page has asked for and has no answer to yet. A stream of events is answered when it is open, and what an earlier page asked for ends with it. */
function asksOf(page: Page): ReadonlySet<Request> {
  const asks = new Set<Request>()
  const ends = (request: Request) => void asks.delete(request)
  page.on('request', (request) => void asks.add(request)).on('requestfinished', ends).on('requestfailed', ends)
  page.on('response', (response) => void (response.headers()['content-type']?.startsWith('text/event-stream') && ends(response.request())))
  page.on('framenavigated', (frame) => void (frame === page.mainFrame() && asks.clear()))
  return asks
}
/** What the page still reads is there. What came into a list of what happened stands behind a button until it is pressed. */
async function settled(page: Page, asks: ReadonlySet<Request>): Promise<string[]> {
  const isNew = page.locator('[data-history-new]').first()
  const read = async () => {
    if (await isNew.isVisible()) await isNew.click()
    return { names: await offered(page), asks: asks.size > 0 && Date.now() }
  }
  return (await steady(read, 1_000, { timeout: 30_000, what: `what ${page.url()} offers` })).names
}
/** So long a page may take until all is back. A live text lets somebody write before the rest of its page has heard of it. */
const BACK_MS = 10_000
/** Each change of a role is the newest line of the history, and the last one goes from a page that is loaded anew for it. */
const isPushedOut = (path: string, name: string) => path === '/history' && name.startsWith('a: ')

/** The page says that the role changed. A text that is written live says it by itself: who may only read has no caret in it. */
const isTold = (page: Page, canWrite: 'true' | 'false'): Promise<boolean> =>
  note(page).or(page.locator(`[data-editor-ready] .ProseMirror[contenteditable="${canWrite}"]`)).first().waitFor({ timeout: 20_000 }).then(() => true, () => false)

test('on every page: an Editor becomes a Viewer while it is open, and an Editor again, and what can be pressed is what the page offers that role', async ({ browser, specsTeam }) => {
  test.setTimeout(900_000)
  const shop = await buildBigProject(browser, specsTeam)
  const { team, project, editor } = shop
  const become = (role: 'viewer' | 'editor') => clientOf(team).call('specs.members.put', { params: { orgId: team.orgId, projectId: project.id, userId: editor.userId }, body: { role } })

  const kinds = new KindsOfPages(shop)
  const { base, left } = kinds
  const problems: string[] = []
  const storageState = { cookies: (await editor.page.context().storageState()).cookies, origins: [] }
  const contexts = await Promise.all(Array.from({ length: AT_ONCE / 2 }, () => browser.newContext({ storageState, viewport: { width: 1440, height: 900 } })))
  const pages = await Promise.all([...contexts, ...contexts].map(async (context) => {
    const page = await context.newPage()
    return { page, asks: asksOf(page) }
  }))
  let count = 0
  while (left.length > 0) {
    const open = left.splice(0, AT_ONCE).map((path, at) => ({ path, ...pages[at]!, before: [] as string[], anew: [] as string[], says: [] as string[] }))
    count += open.length
    await Promise.all(open.map(async (one) => {
      await openStill(one.page, base + one.path)
      one.before = await settled(one.page, one.asks)
      await kinds.follow(one.page)
    }))
    await become('viewer')
    await Promise.all(open.map(async (one) => {
      const isSaid = await isTold(one.page, 'false')
      const stayed = await settled(one.page, one.asks)
      // some addresses lead on to another one
      const { pathname, search } = new URL(one.page.url())
      await openStill(one.page, pathname + search)
      const anew = await settled(one.page, one.asks)
      if (!isSaid) one.says.push('does not say that the role changed')
      for (const name of stayed.filter((name) => !anew.includes(name) && !(one.before.includes(name) && isPushedOut(one.path, name)))) one.says.push(`${one.before.includes(name) ? 'stays' : 'comes'}: ${name}`)
      for (const name of anew.filter((name) => !stayed.includes(name))) one.says.push(`is missing: ${name}`)
      one.anew = anew
    }))
    await become('editor')
    await Promise.all(open.map(async (one) => {
      if (!(await isTold(one.page, 'true'))) one.says.push('does not say that the role is back')
      const until = Date.now() + BACK_MS
      let gone: string[]
      do {
        const now = await settled(one.page, one.asks)
        gone = one.before.filter((name) => !now.includes(name) && !one.anew.includes(name) && !isPushedOut(one.path, name))
      } while (gone.length > 0 && Date.now() < until)
      for (const name of gone) one.says.push(`does not come back: ${name}`)
      const said = one.says.map((what) => `${one.path || '/'}: ${what}`)
      problems.push(...said)
      if (said.length > 0) console.log(said.join('\n'))
    }))
    console.log(`[rights] ${count} pages, ${left.length} left, ${problems.length} problems`)
  }
  await Promise.all(contexts.map((context) => context.close()))
  expect(problems).toEqual([])
})
