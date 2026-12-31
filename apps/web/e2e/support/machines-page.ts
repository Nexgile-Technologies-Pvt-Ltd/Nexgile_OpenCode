/** The page of own machines (docs/cloud/own-machines.md) for the tests in the browser: its address, its words, and the platform's answers put in. */
import type { Page, Route } from '@playwright/test'
import type { Machine, MachineList, WorkspacePlaces } from '@nexgile/platform-client'
import type { TestOrg } from './fixtures.ts'
import { en } from './session-checks.ts'

export const FLAG = 'cloud.own_machines'
export const machinesPage = (org: TestOrg, query = '') => `/o/${org.slug}/settings/machines${query}`
export const m = (key: string, values?: Record<string, string | number>) => en(`web.settings.machines.${key}`, values)
export const row = (page: Page, name: string) => page.locator('[data-settings-table="machines"] tbody tr', { hasText: name })
export const picture = async (page: Page, name: string, fullPage = false) => {
  if (process.env.NEXGILE_E2E_PICTURES) await page.screenshot({ path: `${process.env.NEXGILE_E2E_PICTURES}/${name}.png`, fullPage })
}

export const ago = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString()
export const refuse = (route: Route, status: number, code: string, details: unknown = {}) => route.fulfill({ status, json: { error: { code, message: 'refused', requestId: 'r', details } } })

export interface Answers extends Partial<MachineList> {
  items: Machine[]
  workspaces?: Array<{ id: string; name: string; state: string; owner: { userId: string; displayName: string } }>
  people?: Array<{ userId: string; displayName: string }>
}

/** The platform's answers of this page, put in. It gives back each request that would change something; `change` answers those. */
export async function answerWith(page: Page, org: TestOrg, answers: Answers, change: (route: Route, path: string) => Promise<void> = route => route.abort()): Promise<string[]> {
  const asked: string[] = []
  const root = `/api/v1/orgs/${org.id}`
  const pathOf = (url: URL) => url.pathname.startsWith(`${root}/machines`) ? url.pathname.slice(`${root}/machines`.length) : url.pathname.slice(root.length)
  await page.route(url => url.pathname.startsWith(`${root}/machines`) || url.pathname.startsWith(`${root}/machine-pools`), async (route) => {
    const path = pathOf(new URL(route.request().url()))
    if (route.request().method() !== 'GET') {
      asked.push(`${route.request().method()} ${path} ${route.request().postData() ?? ''}`.trim())
      return change(route, path)
    }
    const { items, pools = [], keys = [], pairings = [], newestVersion = '1.8.0', workspaces = [], people = [] } = answers
    if (path === '') return route.fulfill({ json: { items, pools, keys, pairings, newestVersion } })
    const one = items.find(m => path === `/${m.id}`)
    return one ? route.fulfill({ json: { machine: one, workspaces, people } }) : refuse(route, 404, 'not_found')
  })
  return asked
}

export const place = (key: string, values?: Record<string, string | number>) => en(`cloud.newWorkspace.place.${key}`, values)
export const placeSelect = (page: Page) => page.getByLabel(place('label'), { exact: true })
/** The places of a new workspace, put in; `created` answers the request that makes one. It gives back what such requests asked for. */
export async function placesAre(page: Page, org: TestOrg, places: (query: URLSearchParams) => WorkspacePlaces, created: (route: Route) => Promise<void> = route => route.abort()): Promise<unknown[]> {
  const asked: unknown[] = []
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/workspace-places`, route => route.fulfill({ json: places(new URL(route.request().url()).searchParams) }))
  await page.route(url => url.pathname === `/api/v1/orgs/${org.id}/workspaces`, async (route) => {
    if (route.request().method() !== 'POST') return route.fallback()
    asked.push(route.request().postDataJSON())
    return created(route)
  })
  return asked
}
