/** The sources of the company map (CMP-3, docs/cloud/company-map-sources.md), for the browser tests: the switch, a Runtime that tells of its databases, and what stands on the page. */
import { expect, type APIRequestContext, type Page } from '@playwright/test'
import { createHash } from 'node:crypto'
import type { StudioLinkSource, StudioLinkSourceTable } from '@nexgile/agent-spec/studio-link'
import type { CompanySource, CompanySourceFound } from '@nexgile/platform-client'
import { MadeUpRuntime } from '../../../platform-api/src/studio/runtimes/__tests__/made-up-runtime.ts'
import { startConnected, type ConnectedRuntime } from '../studio/support/runtime-program.ts'
import { setFlag } from './admin.ts'
import type { Shop } from './databases.ts'
import type { TestOrg } from './fixtures.ts'
import { platformClient } from './platform.ts'
import { en } from './session-checks.ts'
import { stack } from './stack.ts'

const FLAGS = ['cloud.company_map', 'cloud.data_agent', 'studio.enabled'] as const
type Flag = (typeof FLAGS)[number]
export async function switchOn(request: APIRequestContext, org: Pick<TestOrg, 'id' | 'slug'>, on: boolean, flags: readonly Flag[] = FLAGS): Promise<void> {
  for (const flag of flags) await setFlag(flag, on ? '--allow-org' : '--remove-allow-org', org.slug)
  await expect.poll(async () => {
    const now = (await platformClient(request).call('flags.org', { params: { orgId: org.id } })).flags
    return flags.every((flag) => now[flag] === on)
  }, { timeout: 30_000 }).toBe(true)
}

/** A real Runtime with these databases in its area "sales". `host` and `port`: where Cowork finds them too, under the same name. */
export async function runtimeWith(request: APIRequestContext, org: TestOrg, name: string, databases: ReadonlyArray<{ name: string; shop: Shop }>): Promise<ConnectedRuntime & { host: string; port: number }> {
  const given = databases.map(({ name: called, shop: { database, user, password } }) => ({ name: called, database, user, password }))
  const runtime = await startConnected(request, org as never, 'databases-runtime-program.ts', name, JSON.stringify(given))
  const [host, port] = (await runtime.says('way')).split(' ')
  return { ...runtime, host: host!, port: Number(port) }
}
/** One that is made up, and says what a test lets it say of the databases of its area "finance": as many as there may be, with any name. */
export class MadeUpHouse extends MadeUpRuntime {
  private secret: string | null = null
  static async open(request: APIRequestContext, org: TestOrg, name: string): Promise<MadeUpHouse> {
    const house = new MadeUpHouse({ fetch: (url, init) => fetch(url.replace('http://api.test', stack.api), init) }, { get now() { return Date.now() } })
    const { pairing } = await platformClient(request).call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
    expect((await house.pair(pairing.code)).status).toBe(200)
    house.areas = [{ id: 'finance', isTest: false, open: 0, active: [] }]
    await house.isThere()
    return house
  }
  /** It is heard of, as every half a minute. */
  async isThere(): Promise<void> {
    await this.news()
    expect((await this.send('POST', '/now', JSON.stringify({ keepsBack: [], areas: [{ id: 'finance', waiting: null, budget: null, sources: true }] }))).status).toBe(200)
  }
  /** `place`: two with the same one are the same database. */
  async tells(sources: ReadonlyArray<{ name: string; place?: string; state?: StudioLinkSource['state']; system?: string; atOnce?: number }>): Promise<void> {
    const mark = (text: string) => createHash('sha256').update(text).digest('base64url')
    const said = sources.map(({ name, place = name, state = 'ready', system = 'postgresql', atOnce }) => ({ name, system, state, ...(atOnce !== undefined && { atOnce }), marks: { exact: [mark(place)], short: [mark(`short ${place}`)], isOnlyHere: false } }))
    for (;;) {
      const { status, body } = await this.send('POST', '/sources', JSON.stringify({ secret: this.secret, areas: [{ id: 'finance', sources: said }] }))
      expect(status, JSON.stringify(body).slice(0, 300)).toBe(200)
      if (!body.secret) return
      this.secret = body.secret.id
    }
  }
  async tables(connection: string, tables: readonly StudioLinkSourceTable[], digest = 'first'): Promise<void> {
    for (let from = 0; from < tables.length; from += 200) {
      const { status, body } = await this.send('POST', '/source-tables', JSON.stringify({ area: 'finance', connection, digest, from, of: tables.length, isCut: false, tables: tables.slice(from, from + 200) }))
      expect(status, JSON.stringify(body).slice(0, 300)).toBe(200)
    }
  }
}
export const madeUpTable = (schema: string, name: string, more: Partial<StudioLinkSourceTable> = {}): StudioLinkSourceTable => ({ schema, name, kind: 'table', about: null, rows: 12, columns: [{ name: 'id', type: 'integer', about: null }], primaryKey: ['id'], references: [], ...more })

export const sourcesOf = async (request: APIRequestContext, org: TestOrg): Promise<CompanySource[]> => (await platformClient(request).call('companySources.list', { params: { orgId: org.id }, query: { limit: 100 } })).items
export const foundOf = async (request: APIRequestContext, org: TestOrg): Promise<CompanySourceFound[]> => (await platformClient(request).call('companySources.found', { params: { orgId: org.id } })).items
/** Until the platform has heard of them. */
export async function toldOf(request: APIRequestContext, org: TestOrg, names: readonly string[]): Promise<void> {
  await expect.poll(async () => (await foundOf(request, org)).filter(({ state }) => state === 'ready').map(({ name }) => name).sort(), { timeout: 60_000, intervals: [500] }).toEqual([...names].sort())
}

export const say = (key: string, values?: Record<string, string | number>): string => en(`companyMap.sources.${key}`, values)
export const pathOf = (org: TestOrg, source?: string): string => `/o/${org.slug}/map/sources${source === undefined ? '' : `/${source}`}`
export const row = (page: Page, key: string) => page.locator(`[data-source="${key}"]`)
export const found = (page: Page, name: string) => page.locator(`[data-found="${name}"]`)
export const done = (page: Page) => page.locator('[data-sources-done]')
export const way = (page: Page, kind: 'cowork' | 'runtime' | 'no-cowork' | 'no-runtime') => page.locator(`[data-way="${kind}"]`)
/** Takes in all that waits, as somebody would with "Take in all". */
export async function takeInAll(request: APIRequestContext, org: TestOrg): Promise<void> {
  for (;;) {
    const ways = (await foundOf(request, org)).filter(({ fits }) => fits === null).flatMap(({ side }) => (side.kind === 'source' ? [] : [side]))
    if (ways.length === 0) return
    await platformClient(request).call('companySources.takeIn', { params: { orgId: org.id }, body: { ways } })
  }
}
export const oneSource = (page: Page) => page.locator('[data-one-source]')
export const dialog = (page: Page, name: string) => page.locator(`[data-settings-dialog="${name}"]`)
