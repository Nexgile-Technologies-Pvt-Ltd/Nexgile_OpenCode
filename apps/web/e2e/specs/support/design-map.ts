/** What the browser tests of the map of a system read from it (MAP-2): the picture, the list, and what is wrong with a picture. */
import type { Page } from '@playwright/test'
import { steady } from '../../support/waits.ts'
import { expect } from './specs-fixtures.ts'

export const map = (page: Page) => page.locator('[data-design-map]')
export const list = (page: Page) => page.locator('[data-design-map-list]')
export const box = (page: Page, id: string) => page.locator(`[data-map-box="${id}"]`)
export const row = (page: Page, id: string) => page.locator(`[data-map-row="${id}"]`)
/** A box by its name, which comes first in what it says. */
export const named = (page: Page, name: string) => map(page).locator(`[data-map-box][aria-label^=${JSON.stringify(`${name}. `)}]`)
export const sheet = (page: Page) => page.locator('[data-box-sheet]')
export const show = (page: Page, tab: 'text' | 'code' | 'work' | 'arrows') => sheet(page).locator(`[data-box-show="${tab}"]`)
export const way = (page: Page, tab: 'text' | 'code' | 'work') => page.locator(`[data-map-way="${tab}"]`)
export const view = (page: Page, which: 'map' | 'list' | 'text') => page.locator(`[data-map-view="${which}"]`)
/** Shows the map, the list or the text: on a phone the switch is in the menu of the bar. */
export async function showAs(page: Page, which: 'map' | 'list' | 'text'): Promise<void> {
  const menu = page.locator('[data-map-take-button]')
  if (await page.locator('[data-map-bar] .map-switch').count() === 0) await menu.click()
  await view(page, which).click()
  await expect(page.locator('[role=menu]')).toHaveCount(0)
}
export const query = (page: Page, name: string) => new URL(page.url()).searchParams.get(name)

/** What the picture shows, box after box: what stands in it, and the arrows. `called`: what the code calls it, where that is there (DGN-1). */
export const drawn = (page: Page) =>
  map(page).evaluate((element) => ({
    boxes: [...element.querySelectorAll<SVGGElement>('[data-map-box]')].map((one) => {
      const calledIn = (called: string | null | undefined) => (called ? { called } : {})
      const text = (name: string) => [...one.querySelectorAll(`.${name}`)].map((l) => l.textContent).join(' ')
      return { id: one.dataset.mapBox!, name: text('map-name'), ...calledIn(text('map-called')), line: text('map-line'), state: one.querySelector('.map-state')?.textContent ?? '', mark: one.querySelector('.map-mark text')?.textContent ?? '' }
    }),
    arrows: [...element.querySelectorAll<SVGGElement>('[data-map-arrow]')].map((one) => one.dataset.mapArrow!).sort(),
  }))
/** The same, from the list. */
export const listed = (page: Page) =>
  list(page).evaluate((element) => {
    const rows = [...element.querySelectorAll<HTMLElement>('[data-map-row]')]
    const calledIn = (called: string | null | undefined) => (called ? { called } : {})
    return {
      boxes: rows.map((one) => {
        const [name, line] = [...one.querySelectorAll<HTMLElement>('.map-row-words > span:not(.map-row-called)')]
        return { id: one.dataset.mapRow!, name: name!.textContent!, ...calledIn(one.querySelector('.map-row-called')?.textContent), line: line!.className === 'map-row-facts' ? '' : line!.textContent!, state: one.querySelector('.map-row-state')?.textContent ?? '', mark: one.querySelector('.map-row-mark')?.textContent ?? '' }
      }),
      arrows: rows.flatMap((one) => [...(one.querySelector('.map-row-arrows[data-ties="to"]')?.querySelectorAll<HTMLElement>('[data-map-row-arrow]') ?? [])].map((a) => `${one.dataset.mapRow}>${a.dataset.mapRowArrow}`)).sort(),
    }
  })

/** What lies on something else on the picture, stands out of its box, or is cut: as the browser drew it. */
export const faults = (page: Page) =>
  map(page).evaluate((element) => {
    interface At {
      name: string
      box: string
      r: DOMRect
    }
    const by = Number((element as HTMLElement).dataset.mapZoom) / 100
    /** A line of text is higher than its letters. */
    const slack = 3 * by + 0.5
    // where the letters stand: Firefox gives `getBoundingClientRect` of small text up to a third more height
    const ofText = (one: SVGGraphicsElement) => {
      const [own, to] = [one.getBBox(), one.getScreenCTM()!]
      return new DOMRect(to.e + own.x * to.a, to.f + own.y * to.d, own.width * to.a, own.height * to.d)
    }
    const [boxes, texts] = [[] as Array<At & { isOpen: boolean }>, [] as At[]]
    for (const one of element.querySelectorAll<SVGGElement>('[data-map-box]')) {
      const id = one.dataset.mapBox!
      boxes.push({ name: id, box: id, r: one.querySelector('[data-map-outline]')!.getBoundingClientRect(), isOpen: one.dataset.shape === 'open' })
      for (const text of one.querySelectorAll('text')) texts.push({ name: `${text.textContent}`, box: id, r: ofText(text) })
    }
    const words = [...element.querySelectorAll<SVGGraphicsElement>('.map-word')].map((one): At => ({ name: `${one.textContent}`, box: '', r: ofText(one) }))
    const isOn = (a: DOMRect, b: DOMRect, room = 0.5) => a.left < b.right - room && b.left < a.right - room && a.top < b.bottom - room && b.top < a.bottom - room
    const pairs = <T>(all: T[], find: (a: T, b: T) => string | false) => all.flatMap((a, i) => all.slice(i + 1).flatMap((b) => find(a, b) || []))
    return [
      // the pieces of an open part are in it
      ...pairs(boxes, (a, b) => !a.isOpen && !b.isOpen && isOn(a.r, b.r) && `${a.name} on ${b.name}`),
      ...pairs([...texts, ...words], (a, b) => isOn(a.r, b.r, slack) && `"${a.name}" on "${b.name}"`),
      ...words.flatMap((w) => boxes.flatMap((b) => (!b.isOpen && isOn(w.r, b.r) ? [`"${w.name}" on ${b.name}`] : []))),
      ...texts.flatMap((t) => {
        const { r } = boxes.find((b) => b.box === t.box)!
        return t.r.left < r.left || t.r.right > r.right || t.r.top < r.top - slack || t.r.bottom > r.bottom + slack ? [`"${t.name}" beyond ${t.box}`] : []
      }),
    ]
  })
/** The boxes that are not wholly in sight, and those under what stands over the picture. */
export const outOfSight = (page: Page) =>
  map(page).evaluate((element) => {
    const all = element.getBoundingClientRect()
    const over = ['.map-hint', '.map-zoom'].flatMap((name) => [...document.querySelectorAll(name)].filter((o) => o.checkVisibility()).map((o) => o.getBoundingClientRect()))
    return [...element.querySelectorAll<SVGGElement>('[data-map-box]')].flatMap((one) => {
      const r = one.querySelector('[data-map-outline]')!.getBoundingClientRect()
      const isOut = r.left < all.left || r.right > all.right || r.top < all.top || r.bottom > all.bottom
      return isOut || over.some((o) => r.left < o.right && o.left < r.right && r.top < o.bottom && o.top < r.bottom) ? [one.dataset.mapBox!] : []
    })
  })

/** What is left empty beside the picture: it has all the room between the tree and the tabs. */
const roomLeft = (page: Page) =>
  page.locator('[data-map-room]').evaluate((room) => {
    const [own, all] = [room.getBoundingClientRect(), room.closest('.frame-scroll')!.getBoundingClientRect()]
    return { start: Math.round(own.left - all.left), end: Math.round(all.right - own.right) }
  })

/** Nothing is wrong with the picture, all of it is in sight when it fits, and the list says the same. */
export async function expectSound(page: Page, { fits = true } = {}): Promise<void> {
  await expect(map(page)).toBeVisible()
  expect(await faults(page)).toEqual([])
  expect(await roomLeft(page)).toEqual({ start: 0, end: 0 })
  if (fits) expect(await outOfSight(page)).toEqual([])
  // the arrows of an open part come after its pieces
  const picture = await steady(() => drawn(page), 300)
  await view(page, 'list').click()
  await expect(list(page)).toBeVisible()
  expect(await listed(page)).toEqual(picture)
  await view(page, 'map').click()
  await expect(map(page)).toBeVisible()
}

// ── what the boxes say (MAP-3) ──────────────────────────────────────────────

/** The switch under the picture and over the list. */
export const shows = (page: Page, what: 'features' | 'state' | 'work' | 'tests' | 'changes') => page.locator(`[data-map-show="${what}"]`)
/** Each word of the legend, with what it means. */
export const legend = (page: Page) => page.locator('[data-map-legend] .map-meanings > div').evaluateAll((all) => Object.fromEntries(all.map((one) => [one.querySelector('dt')!.textContent!, one.querySelector('dd')!.textContent!])))
/** What stands in the boxes, by their names; those without a word are left out. */
export const states = async (page: Page) => Object.fromEntries((await ((await map(page).count()) > 0 ? drawn : listed)(page)).boxes.flatMap((b) => (b.state === '' ? [] : [[b.name, b.state]])))
/** The line at the lower end. */
export const first = (page: Page) => page.locator('[data-map-first]')
export const sign = (page: Page, id: string) => page.locator(`[data-map-sign="${id}"]`)
