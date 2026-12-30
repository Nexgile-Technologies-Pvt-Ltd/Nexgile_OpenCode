/** Websites that a knowledge base reads, for the browser tests (KBS-6, #1999): each test has a made-up site and a base of its own. */
import type { BrowserContext } from '@playwright/test'
import { type GivenBase, madeBase } from './bases.ts'
import type { Bench } from './bench.ts'

/** Its bases may read websites of this machine, and `members` is its connection for the pages behind a sign-in. */
export const SITE_AREA = 'wellhouse'

export interface Site {
  origin: string
  /** Of the site at which the connection `members` signs in. */
  members: string
  /** Something else on it. The paths that were asked for until now. */
  change(more: { path?: string; text?: string; isGone?: boolean; slowMs?: number; isDown?: boolean; robots?: string }): Promise<string[]>
}
export async function madeSite(bench: Bench, given: { guides?: number; isOdd?: boolean; isDrawn?: boolean } = {}): Promise<Site> {
  const site = await bench.tell('website', given)
  return { ...site, change: async (more) => (await bench.tell('changeWebsite', { origin: site.origin, ...more })).asked }
}

export interface SiteOfBase extends Site {
  base: string
  id: string
  get(path?: string): Promise<any>
  send(method: string, path: string, data?: unknown): Promise<any>
  /** Nobody reads it any more, and its pages answer. */
  isRead(): Promise<any>
}
/** A base with a website that is read already. Whoever is signed in in `context` adds it, so they have to be its owner. */
export async function readSite(bench: Bench, context: BrowserContext, { site, website = {}, source = {}, ...base }: { site?: Site; website?: object; source?: object } & GivenBase = {}): Promise<SiteOfBase> {
  const its = site ?? (await madeSite(bench))
  const id = await madeBase(bench, { area: SITE_AREA, title: 'Customer help', ...base })
  const api = `${bench.address}/api/v1/areas/${SITE_AREA}/knowledge-bases/${id}`
  const send = async (method: string, path: string, data?: unknown): Promise<any> => {
    const answer = await context.request.fetch(`${api}${path}`, { method, headers: { origin: new URL(bench.address).origin }, ...(data !== undefined && { data }) })
    if (!answer.ok()) throw new Error(`${method} ${path}: ${answer.status()} ${await answer.text()}`)
    return answer.status() === 204 ? null : answer.json()
  }
  const get = (path = ''): Promise<any> => send('GET', path)
  const { id: one } = await send('POST', '/sources', { title: 'Help pages', website: { start: [`${its.origin}/`], ...website }, ...source })
  const isRead = async (): Promise<any> => {
    for (let i = 0; i < 300; i++) {
      const now = await get(`/sources/${one}`)
      if (now.open === null && (await get()).waiting === 0) return now
      await new Promise((resolve) => setTimeout(resolve, 100))
    }
    throw new Error('The site is not read after 30 seconds.')
  }
  await isRead()
  return { ...its, base: id, id: one, get, send, isRead }
}
