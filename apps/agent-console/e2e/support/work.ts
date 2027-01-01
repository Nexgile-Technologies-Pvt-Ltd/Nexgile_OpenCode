/** The pages for employees (`/work`, #1986), open in a browser, in one of the areas of `apps/agent-runtime/src/__tests__/talk-desk.ts`. */
import type { BrowserContext, Page } from '@playwright/test'
import { type Bench, expect } from './bench.ts'
import { expectRoomForThumbs } from './thumbs.ts'

/** Wide as the picture of the plan, and as a phone. */
export const WIDTHS = [1440, 390] as const
export const heightOf = (width: number): number => (width < 600 ? 844 : 900)

export interface Work {
  page: Page
  id: string
  /** What the Runtime says itself, not the page. */
  get(path: string): Promise<any>
}

interface Options {
  area?: string
  name?: string
  roles?: string[]
  /** After `/work/<area>/`. Null: the address of the Runtime alone, as somebody types it. */
  path?: string | null
  isTwo?: boolean
  withForms?: boolean
  invoices?: Record<string, string>
}

export async function atWork(bench: Bench, context: BrowserContext, { area = 'desk-one', name = 'Mia', roles = ['employee'], path = null, isTwo = false, withForms = false, invoices = {} }: Options = {}): Promise<Work> {
  await bench.tell('helpDesk', { area, isTwo, withForms, invoices })
  const { id } = await bench.signInAs(context, name, { [area]: roles })
  const page = await context.newPage()
  await page.goto(path === null ? `${bench.address}/` : `${bench.address}/work/${area}/${path}`)
  return {
    page, id,
    async get(of) {
      const answer = await context.request.get(`${bench.address}/api/v1/areas/${area}/${of}`)
      if (!answer.ok()) throw new Error(`${of}: ${answer.status()} ${await answer.text()}`)
      return answer.json()
    },
  }
}

export const fits = async (page: Page): Promise<void> => {
  expect(await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth)).toBeLessThanOrEqual(0)
  await expectRoomForThumbs(page)
}

/** Where the page leads, by its links. A page for employees leads to the others, to files of its own, and nowhere into the Console, of which it does not speak either. */
export async function leadsOnlyToWork(page: Page, bench: Bench): Promise<string[]> {
  expect(await page.locator('body').innerText()).not.toMatch(/Runtime|Console/)
  const base = new URL(`${bench.address}/`).pathname
  const paths = await page.evaluate(() => [...document.querySelectorAll<HTMLAnchorElement>('a[href]')].map(({ href }) => new URL(href).pathname))
  const inside = paths.map((path) => path.slice(base.length))
  expect(inside.filter((path) => !/^work(\/|$)|^api\/v1\/areas\/[\w-]+\/(conversations|knowledge-bases|runs)\/|^sign-in$/.test(path))).toEqual([])
  return inside.filter((path) => path.startsWith('work/'))
}

/** One pixel, as a phone sends a photo. */
export const PHOTO = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64')
