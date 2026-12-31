#!/usr/bin/env bun
/**
 * Writes `pages.json` again: opens every page of a project in a real browser and keeps what each one asks platform-api for.
 *
 *   bun run local:dev --local-db --detach                    # or `bun run oss:harness up`: a stack on this machine
 *   (cd apps/platform-api && bun --env-file=../../infra/.env.local scripts/seed-large-product.ts --org acme-dev --project WALK --features 60)
 *   (cd apps/platform-api && bun --env-file=../../infra/.env.local src/admin/cli.ts flags set specs.full_depth --allow-org acme-dev --operator <email> --reason "the walk")
 *   bun infra/load/specs/record.ts --project WALK
 *
 * It begins at the project's page and goes on where the pages lead, one page of each kind of thing (`nameOf`). Ids become
 * places, so that the recording fits every product. Then it goes to each page from another one, as a link inside the app does, and
 * keeps the fewer things that are asked for then. At last a colleague changes something on each open page, and what the page asks for
 * again is kept too. The colleague writes comments and turns the priority of an item. It refuses a stack that is
 * not on this machine. `--only /design` records the pages whose name begins so, and keeps the others as they are.
 */
import { chromium, type Page } from '@playwright/test'
import { ROUTES } from '@nexgile/platform-client'
import { writeFileSync } from 'node:fs'
import { commit } from '../../../apps/platform-api/scripts/collab-harness.ts'
import { authHeaders, signIn, type SignedIn } from '../../../apps/platform-api/test/helpers/sign-in.ts'
import { READ_BEFORE_MS } from '../../../packages/spec-editor/src/collab/events.ts'
import { inTurn, longestRow, nameOf, PAGES_FILE, readPages, withPlaces, type Place, type RecordedPage, type Seen } from './pages.ts'

/** A page is there when nothing was asked for this long. */
const QUIET_MS = 1_200
const MOST_MS = 15_000
/** A server that builds each page when somebody opens it for the first time (vite) takes this long for the largest ones. */
const FIRST_TIME_MS = 60_000
/** What a page shows when it is there. */
const CONTENT = '#main :is(h1, h2, h3, table, [role=grid], [role=treegrid])'
/** So long after a change a page has asked for what it wants to know again: some keep what they show for four seconds after they have asked. */
const SETTLE_MS = 5_000
const LANES = 3
/** Open for as long as the page is, or asked again and again: no part of the opening. */
const NOT_THE_PAGE = /\/(stream|events|presence|collab)(\?|$)|\/collab-ticket|\/client-errors|\/vitals/

const patterns = Object.entries(ROUTES).map(([id, route]) => ({ id, method: route.method, exact: !route.path.includes(':'), at: new RegExp(`^${route.path.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/:[a-zA-Z]+/g, '[^/]+')}$`) }))
/** The id of the route that answers; one without a parameter goes before one with. */
export const routeOf = (method: string, pathname: string): string | null =>
  patterns.filter((one) => one.method === method && one.at.test(pathname)).sort((a, b) => Number(b.exact) - Number(a.exact) || b.at.source.length - a.at.source.length)[0]?.id ?? null

/** The page as a person opens it in a new tab, and what it asked for until it was quiet. With `then`: what it asked for after that. */
async function opened(page: Page, address: string, then?: { do: () => Promise<unknown>; settleMs: number }): Promise<{ seen: Array<Omit<Seen, 'path'> & { path: string }>; links: string[]; isThere: boolean; document: string | null }> {
  const open = new Map<unknown, { route: string; path: string; sentAt: number }>()
  const seen: Seen[] = []
  let last = Date.now()
  let document: string | null = null
  const onRequest = (request: { url(): string; method(): string }) => {
    const url = new URL(request.url())
    document = /\/documents\/([^/]+)\/collab-ticket$/.exec(url.pathname)?.[1] ?? document
    // the program of a page comes late too, and only then does it ask for something
    last = Date.now()
    if (!url.pathname.startsWith('/api/v1/') || request.method() !== 'GET' || NOT_THE_PAGE.test(url.pathname)) return
    const route = routeOf(request.method(), url.pathname)
    if (!route) return
    open.set(request, { route, path: url.pathname + url.search, sentAt: performance.now() })
  }
  const onEnd = (request: unknown) => {
    last = Date.now()
    const one = open.get(request)
    if (!one) return
    open.delete(request)
    seen.push({ ...one, endedAt: performance.now() })
  }
  page.on('request', onRequest)
  page.on('requestfinished', onEnd)
  page.on('requestfailed', onEnd)
  try {
    await page.goto(address, { timeout: 90_000 })
    await page.locator(CONTENT).first().waitFor({ state: 'attached', timeout: FIRST_TIME_MS }).catch(() => undefined)
    const quiet = async (quietMs: number) => {
      const until = Date.now() + MOST_MS
      while (Date.now() < until && (open.size > 0 || Date.now() - last < quietMs)) await page.waitForTimeout(100)
    }
    await quiet(QUIET_MS)
    if (then) {
      seen.length = 0
      await then.do()
      last = Date.now()
      await quiet(then.settleMs)
    }
    const links = (await page.locator('a[href]').evaluateAll((all) => all.map((one) => (one as unknown as { href: string }).href)))
      .map((href) => new URL(href)).filter(({ origin }) => origin === new URL(page.url()).origin).map(({ pathname, search }) => pathname + search)
    return { seen, links, isThere: (await page.locator(CONTENT).count()) > 0, document }
  } finally {
    page.off('request', onRequest)
    page.off('requestfinished', onEnd)
    page.off('requestfailed', onEnd)
  }
}

async function main(argv: readonly string[]): Promise<number> {
  const value = (name: string, fallback: string) => argv[argv.indexOf(`--${name}`) + 1 || argv.length] ?? fallback
  const [base, slug, key, email, colleagueEmail] = [value('base', 'http://localhost:5180'), value('org', 'acme-dev'), value('project', 'WALK'), value('as', 'owner@acme.test'), value('colleague', 'admin@acme.test')]
  if (!['localhost', '127.0.0.1'].includes(new URL(base).hostname)) throw new Error('Only a stack on this machine is recorded.')
  const person = await signIn(base, email)
  const colleague = await signIn(base, colleagueEmail)
  const ask = async <T>(who: SignedIn, method: string, path: string, body?: unknown): Promise<T> => {
    const answer = await fetch(`${base}/api/v1${path}`, { method, headers: { ...authHeaders(who, base), 'content-type': 'application/json' }, ...(body === undefined ? {} : { body: JSON.stringify(body) }) })
    if (!answer.ok) throw new Error(`${method} ${path} answered ${answer.status}`)
    return (await answer.json()) as T
  }
  const get = <T>(path: string): Promise<T> => ask<T>(person, 'GET', path)
  const { items: orgs } = await get<{ items: Array<{ id: string; slug: string }> }>('/orgs')
  const org = orgs.find((one) => one.slug === slug)
  if (!org) throw new Error(`${email} is not in ${slug}`)
  const project = await get<{ id: string }>(`/orgs/${org.id}/spec-projects/by-key/${key}`)
  const under = `/orgs/${org.id}/spec-projects/${project.id}`
  // `seed-large-product.ts` makes neither, and each has a page of its own
  if ((await get<{ items: unknown[] }>(`${under}/work-items?limit=1`)).items.length === 0) {
    for (const what of ['an empty basket', 'a lost parcel', 'a second address']) await ask(person, 'POST', `${under}/work-items`, { title: `Look at ${what}` })
  }
  if ((await get<{ items: unknown[] }>(`${under}/knowledge?limit=1`)).items.length === 0) await ask(person, 'POST', `${under}/knowledge/notes`, { name: 'How a parcel is sent', markdown: 'It leaves the house before noon.' })
  const contents = await get<{ specs: Array<{ id: string; slug: string; documents: Array<{ id: string }> }> }>(`${under}/contents`)
  const [features, designs, items, files, chats] = await Promise.all([
    get<{ items: Array<{ id: string; name: string }> }>(`${under}/features/tree`),
    get<{ items: Array<{ id: string; name: string }> }>(`${under}/design-documents`),
    get<{ items: Array<{ id: string; key: string }> }>(`${under}/work-items?limit=100`),
    get<{ items: Array<{ id: string }> }>(`${under}/knowledge?limit=100`),
    get<{ items: Array<{ id: string }> }>(`${under}/agent-chats`),
  ])
  const all = (place: Place, values: readonly string[]): Array<[string, Place]> => values.map((one) => [one, place])
  const known = [
    ...all('org', [org.id]), ...all('project', [project.id]), ...all('me', [person.userId]),
    ...features.items.flatMap((one) => [...all('feature', [one.id]), ...all('featureName', [one.name])]), ...designs.items.flatMap((one) => [...all('design', [one.id]), ...all('designName', [one.name])]),
    ...contents.specs.flatMap((one) => [...all('spec', [one.id]), ...all('specSlug', [one.slug]), ...all('specDocument', one.documents.map((d) => d.id))]),
    ...items.items.flatMap((one) => [...all('itemId', [one.id]), ...all('item', [one.key])]), ...all('file', files.items.map((one) => one.id)), ...all('chat', chats.items.map((one) => one.id)), ...all('key', [key]),
  ].sort(([a], [b]) => b.length - a.length)

  const PLACES_OF_DOCUMENTS = ['feature', 'design', 'specDocument'] as const
  const placeOf = (id: string | null) => PLACES_OF_DOCUMENTS.find((place) => known.some(([value, of]) => value === id && of === place)) ?? null
  const root = `/o/${slug}/specs/${key}`
  const wanted = new Map<string, string>([['/', ''], ...['/requirements', '/design', '/items', '/items/board', '/knowledge', '/ask', '/tools', '/settings/general'].map((at) => [nameOf(at), at] as [string, string])])
  for (const at of [`/features/${features.items[5]?.name}`, `/design/${designs.items[5]?.name}`, ...['requirements', 'design', 'tasks', 'impact', 'plan'].map((tab) => `/s/${contents.specs[0]?.slug}/${tab}`)]) wanted.set(nameOf(at), at)
  const only = value('only', '')
  for (const name of wanted.keys()) if (!name.startsWith(only)) wanted.delete(name)
  const left = [...wanted.keys()]
  const empty: string[] = []
  const pages: RecordedPage[] = []
  const strange = new Set<string>()
  const browser = await chromium.launch()
  const [cookieName, ...cookieValue] = person.cookie.split('=')
  // the first stream of a server that nobody listened to yet tells a page of everything that may have changed, and it reads all twice
  const early = await browser.newContext({ baseURL: base })
  await early.addCookies([{ name: cookieName!, value: cookieValue.join('='), url: base }])
  await opened(await early.newPage(), root)
  await early.close()
  await Bun.sleep(READ_BEFORE_MS + 1_000)
  let busy = 0
  await Promise.all(Array.from({ length: LANES }, async () => {
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } })
    await context.addCookies([{ name: cookieName!, value: cookieValue.join('='), url: base }])
    while (left.length > 0 || busy > 0) {
      const name = left.shift()
      if (name === undefined) {
        await Bun.sleep(100)
        continue
      }
      busy++
      const at = wanted.get(name)!
      // a tab of its own: what the page before had read is not there
      const page = await context.newPage()
      try {
        const { seen, links, isThere, document } = await opened(page, `${root}${at}`)
        for (const link of links) {
          if (!link.startsWith(`${root}/`)) continue
          const to = link.slice(root.length)
          if (wanted.has(nameOf(to)) || !nameOf(to).startsWith(only)) continue
          wanted.set(nameOf(to), to)
          left.push(nameOf(to))
        }
        const requests = seen.map((one) => ({ ...one, path: withPlaces(one.path, known) }))
        for (const { path } of requests) for (const [id] of path.matchAll(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g)) strange.add(`${name}: ${path.replace(id, '…')}`)
        // what belongs to no project (who I am, which organisations) and an id that no place stands for
        const usable = requests.filter(({ path }) => !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(path))
        if (isThere && usable.length > 0) pages.push({ name, at: withPlaces(at, known), requests: inTurn(usable), inside: [], again: [], document: placeOf(document) })
        if (!isThere) empty.push(name)
        console.log(`${name}: ${usable.length} requests, up to ${longestRow(inTurn(usable))} in a row${isThere ? '' : ', no heading: left out'}`)
      } finally {
        await page.close()
        busy--
      }
    }
    await context.close()
  }))

  /** Something that a colleague does all day: a comment on a feature, and another priority of an item. */
  let n = 0
  const change = async () => {
    const at = n++
    await ask(colleague, 'POST', `/orgs/${org.id}/documents/${features.items[at % features.items.length]!.id}/comment-threads`, { anchor: { type: 'document' }, body: 'Does this hold abroad too?' })
    const { key: item } = items.items[at % items.items.length]!
    const { version, priority } = await ask<{ version: number; priority: string }>(colleague, 'GET', `/orgs/${org.id}/work-items/${item}`)
    await ask(colleague, 'PATCH', `/orgs/${org.id}/work-items/${item}`, { version, priority: priority === 'high' ? 'low' : 'high' })
  }
  /** What stands in the recording: ids as places, and nothing with an id that no place stands for. */
  const kept = (seen: readonly Seen[]) => seen.map((one) => ({ ...one, path: withPlaces(one.path, known) })).filter(({ path }) => !/[0-9a-f]{8}-[0-9a-f]{4}-/.test(path))
  const next = [...pages]
  await Promise.all(Array.from({ length: LANES }, async () => {
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } })
    await context.addCookies([{ name: cookieName!, value: cookieValue.join('='), url: base }])
    for (let one = next.shift(); one; one = next.shift()) {
      const page = await context.newPage()
      const to = `${root}${wanted.get(one.name)!}`
      // the router hears of the way back and forward, and draws the page of the address
      const go = () => page.evaluate(`history.pushState({}, '', ${JSON.stringify(to)}); dispatchEvent(new PopStateEvent('popstate', { state: {} }))`)
      const from = `${root}${one.name === '/' ? '/requirements' : ''}`
      const { seen, isThere } = await opened(page, from, { do: go, settleMs: QUIET_MS })
      // an old address leads to another page, and that is right
      if (!isThere || page.url() === `${base}${from}`) throw new Error(`${one.name}: the app did not go there`)
      one.inside = inTurn(kept(seen))
      console.log(`${one.name}: ${one.inside.length} requests from inside, ${one.requests.length} in a new tab`)
      await page.close()
    }
    await context.close()
  }))
  const rest = [...pages]
  await Promise.all(Array.from({ length: LANES }, async () => {
    const context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } })
    await context.addCookies([{ name: cookieName!, value: cookieValue.join('='), url: base }])
    for (let one = rest.shift(); one; one = rest.shift()) {
      const page = await context.newPage()
      const { seen } = await opened(page, `${root}${wanted.get(one.name)!}`, { do: change, settleMs: SETTLE_MS })
      // the changes of the other lanes are heard too: each question stands there once, as for one change
      one.again = [...new Map(kept(seen).map(({ route, path }) => [path, { route, path }])).values()]
      console.log(`${one.name}: ${one.again.length} requests again after a change`)
      await page.close()
    }
    await context.close()
  }))
  await browser.close()
  if (only !== '') pages.push(...readPages().pages.filter(({ name }) => !name.startsWith(only)))
  pages.sort((a, b) => a.name.localeCompare(b.name))
  writeFileSync(PAGES_FILE, `${JSON.stringify({ commit: commit(), pages }, null, 1)}\n`)
  console.log(`${pages.length} pages, ${pages.flatMap((one) => one.requests).length} requests of ${new Set(pages.flatMap((one) => one.requests.map((r) => r.route))).size} routes`)
  if (strange.size > 0) console.log(`Left out, their id is no thing of the product:\n${[...strange].join('\n')}`)
  if (empty.length > 0) console.error(`These pages showed nothing and are missing in the recording. Open them by hand, or record them again with --only: ${empty.join(', ')}`)
  return empty.length > 0 ? 1 : 0
}

if (import.meta.main) process.exit(await main(process.argv.slice(2)))
