/**
 * WLK-6 (#2231): what somebody is typing stays while a colleague changes everything around it, in every box of every page of a project.
 *
 * It types into each box that stands on a page, and into each one that comes when a button is pressed that leads to something to write. Then
 * every answer of the server is another one, and the page reads itself again: once while the box has the focus, as if a colleague had just saved
 * everything (newer times, a higher version, other titles), and once after it was left, as if they had decided everything too (each state is another
 * one). The words have to be there still: in the box, in a notice that says what was not saved, or on the card that gives back what was typed in a
 * form that closed.
 * Nothing is sent: each request that would change something is lost, as without a network.
 *
 * It fails with the whole list. `NEXGILE_PAGES='items, tests'` looks only at the pages whose address has one of these words, and
 * `NEXGILE_PRESSES=all` presses the other buttons too.
 */
import type { BrowserContext, Page } from '@playwright/test'
import { ROUTES } from '@nexgile/platform-client'
import { steady } from '../support/waits.ts'
import { buildBigProject } from './support/big-project.ts'
import { kindOf, KindsOfPages } from './support/kinds-of-pages.ts'
import { openStill } from './support/measure.ts'
import { expect, test } from './support/specs-fixtures.ts'

const AT_ONCE = 3
const isAll = process.env.NEXGILE_PRESSES === 'all'
/** What a button is called that leads to something to write. */
const WRITES = /…|\b(add|new|edit|renam|comment|repl|reason|note|ask|writ|chang|reject|declin|not|import|creat|invit|share|link|say|correct|name|send|answer|describ|filter|search|find|own|other|suggest|set|move|report|mark|take)/i

const BOXES = 'textarea, input:not([type]), input[type="text"], input[type="search"], input[type="url"], input[type="email"], [contenteditable="true"]'
const PRESSES = 'button, [role="button"], [role="menuitem"], [role="tab"], [role="option"], [role="radio"], summary'

interface Schema {
  safeParse(value: unknown): { success: boolean }
  _zod: { def: { type: string; innerType?: Schema; in?: Schema; getter?(): Schema; element?: Schema; valueType?: Schema; options?: Schema[]; shape?: Record<string, Schema>; entries?: Record<string, string> } }
}
/** Not the streams: each would be read to its end, which never comes, and a person may have only a few of them open. */
const READINGS = Object.values(ROUTES as unknown as Record<string, { method: string; path: string; response?: Schema | { kind: string } }>).flatMap(({ method, path, response }) =>
  method === 'GET' && response && '_zod' in response ? [{ response, path: new RegExp(`^${path.replace(/[.]/g, '\\.').replace(/:\w+/g, '[^/]+')}$`), fixed: path.split('/').filter((part) => !part.startsWith(':')).length }] : [])
const schemaOf = (path: string) => READINGS.filter((one) => one.path.test(path)).sort((a, b) => b.fixed - a.fixed)[0]?.response

/** As if a colleague had just saved it. */
function saved(value: unknown, round: number, key = ''): unknown {
  if (Array.isArray(value)) return value.map((one) => saved(one, round, key))
  // the kind of a workflow has a version too, and it is always the same one
  if (value !== null && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, name === 'workflow' ? one : saved(one, round, name)]))
  if (typeof value === 'string' && /At$/.test(key) && /^\d{4}-\d\d-\d\dT/.test(value)) return new Date(Date.parse(value) + round * 1000).toISOString()
  if (typeof value === 'number' && /version|revision$/i.test(key)) return value + round
  return typeof value === 'string' && key === 'title' ? `${value} ${'§'.repeat(round)}` : value
}

const DECIDES = /^(status|state|decision|decided|answer|phase|outcome|verdict)$/

/** As if a colleague had decided it too: each state is another one that the schema allows, where the thing as a whole is still right with it. */
function decided(schema: Schema, value: unknown, round: number): unknown {
  const { def } = schema._zod
  const inner = def.innerType ?? (def.type === 'pipe' ? def.in : def.type === 'lazy' ? def.getter?.() : undefined)
  if (value === null || typeof value !== 'object') return value
  if (inner) return decided(inner, value, round)
  if (def.type === 'array') return (value as unknown[]).map((one) => decided(def.element!, one, round))
  if (def.type === 'record') return Object.fromEntries(Object.entries(value).map(([name, one]) => [name, decided(def.valueType!, one, round)]))
  if (def.type === 'union') {
    const option = def.options!.find((one) => one.safeParse(value).success)
    return option ? decided(option, value, round) : value
  }
  if (def.type !== 'object') return value
  let now = value as Record<string, unknown>
  for (const [name, part] of Object.entries(def.shape!)) {
    const was = now[name]
    let choice = part
    while (choice._zod.def.innerType) choice = choice._zod.def.innerType
    const all = Object.values(choice._zod.def.entries ?? {})
    const from = typeof was === 'string' && DECIDES.test(name) ? all.indexOf(was) : -1
    // from the next one on, each round another one
    const others = from === -1 ? [decided(part, was, round)] : all.map((_, n) => all[(from + round + n) % all.length])
    const other = others.find((one) => one !== was && schema.safeParse({ ...now, [name]: one }).success)
    if (other !== undefined) now = { ...now, [name]: other }
  }
  return now
}

/** `round`: how often a colleague has changed everything; 0: the server answers as it is. */
async function played(context: BrowserContext): Promise<{ round: number; isDecided: boolean }> {
  const now = { round: 0, isDecided: false }
  await context.route('**/api/**', async (route) => {
    const request = route.request()
    if (request.method() !== 'GET') return route.abort('internetdisconnected')
    const { pathname } = new URL(request.url())
    const schema = now.round === 0 ? undefined : schemaOf(pathname)
    if (!schema) return route.continue()
    try {
      const response = await route.fetch()
      if (!(response.headers()['content-type'] ?? '').includes('json')) return await route.fulfill({ response })
      const json: unknown = await response.json()
      const other = now.isDecided ? decided(schema, saved(json, now.round), now.round) : saved(json, now.round)
      await route.fulfill({ response, json: schema.safeParse(other).success ? other : json })
    } catch {
      await route.abort().catch(() => {})
    }
  })
  return now
}

/** The boxes of a page by what they are called (a second one of the same name has its number), and its buttons. Of a button that each row of a list has, two are enough. */
const marked = (page: Page): Promise<{ boxes: string[]; buttons: string[] }> =>
  page.evaluate(([boxes, presses]) => {
    // what an earlier look marked and a window covers by now would be a second one of the same name
    for (const mark of ['data-box-is', 'data-button-is']) document.querySelectorAll(`[${mark}]`).forEach((one) => one.removeAttribute(mark))
    const isShown = (one: HTMLElement) => one.checkVisibility({ visibilityProperty: true }) && !one.closest('[inert], header, [data-project-menu], [data-rights-note], [data-sonner-toaster]') && !(one as HTMLButtonElement).disabled
    const short = (name: string) => name.replace(/ ?§/g, '').trim().replace(/\s+/g, ' ').replace(/\d+/g, '0').slice(0, 80)
    const inputs = [...document.querySelectorAll<HTMLElement>(boxes!)].filter((one) => isShown(one) && !one.closest('[data-editor-ready], .monaco-editor') && !(one as HTMLInputElement).readOnly)
    const named = new Map<string, number>()
    const names = inputs.map((one) => {
      const name = `${one.tagName.toLowerCase()} ${short(one.getAttribute('aria-label') ?? (one as HTMLInputElement).labels?.[0]?.innerText ?? one.getAttribute('placeholder') ?? one.getAttribute('name') ?? '')}`
      const count = (named.get(name) ?? 0) + 1
      named.set(name, count)
      const own = count === 1 ? name : `${name} (${count})`
      one.setAttribute('data-box-is', own)
      return own
    })
    const seen = new Set<string>()
    const rows = new Map<string, number>()
    const buttons = [...document.querySelectorAll<HTMLElement>(presses!)].filter((one) => isShown(one) && one.getAttribute('aria-disabled') !== 'true').flatMap((one) => {
      const name = short(one.getAttribute('aria-label') ?? (one.innerText || one.getAttribute('title') || ''))
      const place = [one, one.parentElement, one.parentElement?.parentElement].map((part) => `${part?.tagName}.${part?.getAttribute('class') ?? ''}`).join('/') + [...(one.parentElement?.children ?? [])].indexOf(one)
      const row = rows.get(place) ?? 0
      rows.set(place, row + 1)
      if (name === '' || seen.has(name) || row > 1) return []
      seen.add(name)
      one.setAttribute('data-button-is', name)
      return [name]
    })
    return { boxes: names, buttons }
  }, [BOXES, PRESSES])

/** Nothing was asked for and nothing came for so long; a page that never rests is looked at as it is. */
async function quiet(page: Page, ms: number): Promise<void> {
  let count = 0
  const note = () => { count++ }
  page.on('request', note).on('requestfinished', note).on('requestfailed', note)
  await steady(() => count, ms, { timeout: 6_000 }).catch(() => {})
  page.off('request', note).off('requestfinished', note).off('requestfailed', note)
}

/** The page reads itself again, as after each change of a colleague: its stream of events opens anew. */
async function readAgain(page: Page): Promise<void> {
  const opened = page.waitForResponse((response) => /\/spec-projects\/[^/]+\/events/.test(response.url()), { timeout: 4_000 }).catch(() => null)
  await page.evaluate(() => {
    window.dispatchEvent(new Event('online'))
    window.dispatchEvent(new Event('focus'))
  })
  await opened
  // a page waits a moment before it reads, so that several changes are one reading
  await quiet(page, 700)
}

/** In a box, or said somewhere on the page. */
const isThere = (page: Page, words: string): Promise<boolean> =>
  page.evaluate(([boxes, words]) => document.body.innerText.includes(words!) || [...document.querySelectorAll<HTMLInputElement>(boxes!)].some((one) => one.checkVisibility() && (one.value ?? '').includes(words!)), [BOXES, words] as const)

test('in every box of every page: what somebody types stays while a colleague changes everything around it', async ({ browser, specsTeam }) => {
  test.setTimeout(isAll ? 3_600_000 : 1_500_000)
  const shop = await buildBigProject(browser, specsTeam)
  const kinds = new KindsOfPages(shop)
  const { base, left } = kinds
  const storageState = { cookies: (await shop.editor.page.context().storageState()).cookies, origins: [] }
  const pressed = new Set<string>()
  const problems: string[] = []
  /** The pages that are looked at now. */
  const open = new Set<string>()
  let looked = 0
  let tried = 0

  await Promise.all(Array.from({ length: AT_ONCE }, async () => {
    const context = await browser.newContext({ storageState, viewport: { width: 1440, height: 900 } })
    const now = await played(context)
    const page = await context.newPage()
    page.on('dialog', (dialog) => void dialog.accept().catch(() => {}))

    const shown = async () => (await marked(page)).buttons.join()
    /** The card that gave back the words of the box before would cover the next one. */
    const putAway = async () => {
      const close = page.locator('[data-kept-close]')
      if (await close.isVisible()) await close.click({ timeout: 1_200 }).catch(() => {})
    }

    /** Types into the boxes that are not in `known`. `again` opens the form anew, which goes once a colleague has decided the thing. */
    const typeInto = async (at: string, known: ReadonlySet<string>, again: () => Promise<unknown>) => {
      const { boxes } = await marked(page)
      for (const name of boxes) {
        if (known.has(name)) continue
        await putAway()
        if (!(await marked(page)).boxes.includes(name)) {
          await again()
          if (!(await marked(page)).boxes.includes(name)) continue
        }
        const box = page.locator(`[data-box-is=${JSON.stringify(name)}]`)
        // long enough for the card that gives back what was typed; the key of a work item is not
        const isShort = await box.evaluate((one) => (one as HTMLInputElement).maxLength > 0 && (one as HTMLInputElement).maxLength < 40, undefined, { timeout: 1_200 }).catch(() => false)
        const words = `zqw${++tried}x${isShort ? '' : ' and more words of mine'}`
        // one that stands behind a window is no box to type in
        if (!(await box.click({ timeout: 1_200 }).then(() => true, () => false))) continue
        await page.keyboard.press('End')
        await page.keyboard.type(` ${words}`)
        // some boxes take no such words (a number, a date)
        if (!(await isThere(page, words))) continue
        const isSearch = await box.evaluate((one) => one.matches('[type="search"], [role="combobox"], [role="searchbox"], [list]') || one.closest('[role="search"]') !== null).catch(() => false)
        for (const when of isShort ? ['while they are typed'] : ['while they are typed', 'after the box was left']) {
          if (when !== 'while they are typed') await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur())
          now.round += 1
          now.isDecided = when !== 'while they are typed'
          await readAgain(page)
          if (await isThere(page, words)) continue
          // a search goes with the form that it stood in: there is nothing to find for it any more (`isForKeeping` in `kept-typing.ts`)
          if (isSearch && !(await marked(page)).boxes.includes(name)) break
          const said = `${at} | ${name}: the words are gone ${when}`
          problems.push(said)
          console.log(said)
          break
        }
      }
    }

    for (;;) {
      // the pages that are still open may lead to more
      await expect.poll(() => left.length > 0 || open.size === 0, { timeout: 300_000 }).toBe(true)
      const path = left.shift()
      if (path === undefined) {
        if (open.size === 0) break
        continue
      }
      open.add(path)
      looked++
      const place = kindOf(path) || '/'
      const area = place.split('/')[1] ?? ''
      let isNew = true
      const enter = async () => {
        now.round = 0
        if (isNew) await openStill(page, base + path)
        else {
          // another page and back: what was open or typed is over, without loading the application again
          await page.evaluate((to) => {
            window.history.pushState(null, '', to)
            window.dispatchEvent(new PopStateEvent('popstate', { state: null }))
          }, `${base}/${path.startsWith('/tools') ? 'new' : 'tools'}`)
          await openStill(page, base + path, { inApp: true })
        }
        isNew = false
        await putAway()
      }
      await enter()
      await kinds.follow(page)
      const { pathname } = new URL(page.url())
      const before = await marked(page)
      const known = new Set(before.boxes)
      await typeInto(place, new Set(), enter)

      const isToPress = (name: string, key: string) => (isAll || WRITES.test(name)) && !pressed.has(key) && pressed.add(key) !== undefined
      const todo = before.buttons.filter((name) => isToPress(name, `${area} ${name}`)).map((name) => [name])
      let isAsBefore = known.size === 0
      const pressAll = async (steps: readonly string[]) => {
        let isPressed = true
        for (const step of steps) {
          await marked(page)
          isPressed &&= await page.locator(`[data-button-is=${JSON.stringify(step)}]`).first().click({ timeout: 1_500 }).then(() => true, () => false)
          await steady(shown, 250, { timeout: 5_000 }).catch(() => {})
        }
        return isPressed
      }
      for (let steps = todo.shift(); steps; steps = todo.shift()) {
        const way = steps
        if (!isAsBefore) await enter()
        isAsBefore = false
        const isPressed = await pressAll(way)
        if (!isPressed || new URL(page.url()).pathname !== pathname) continue
        await quiet(page, 200)
        const after = await marked(page)
        if (after.boxes.some((name) => !known.has(name))) {
          await typeInto(`${place} | ${steps.join(' > ')}`, known, async () => {
            await enter()
            await pressAll(way)
          })
          continue
        }
        for (let n = 0; n < 2 && !isAsBefore; n++) {
          await page.keyboard.press('Escape')
          await steady(shown, 200, { timeout: 5_000 }).catch(() => {})
          isAsBefore = new URL(page.url()).pathname === pathname && (await shown()) === before.buttons.join()
        }
        // the lines of a menu, and what came with it
        if (steps.length > 1) continue
        todo.push(...after.buttons.filter((name) => !before.buttons.includes(name) && WRITES.test(name) && isToPress(name, name)).map((name) => [...steps, name]))
      }
      open.delete(path)
      console.log(`[typed words] ${looked} pages, ${left.length} left, ${tried} boxes, ${problems.length} problems: ${place}`)
    }
    await context.close()
  }))
  expect(tried).toBeGreaterThan(0)
  expect(problems).toEqual([])
})
