/**
 * How a company sets each rule of the table of doors and rules (LST-3, #2403), and takes it back: once with the calls of the pages, once with the API for settings.
 * Every call is one that an administrator can make; nothing is written past the platform. The same code runs against the platform of the integration
 * tests (`apps/platform-api/test/doors-and-rules.integration.ts`) and against the running stack (`apps/web/e2e/walks/strict-company.e2e.ts`).
 */
import type { RuleId } from './table.ts'

/** With what somebody sets the rules. */
export const WAYS = ['pages', 'settings'] as const
export type Way = (typeof WAYS)[number]

/** An administrator, who calls from the address of the office. `call` throws what is refused. */
export interface Office {
  orgId: string
  userId: string
  call(method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE', path: string, body?: unknown): Promise<any>
}
/** The one who tries. */
export interface Walker {
  userId: string
  /** The workspace in which they work, and the one of somebody else that they have a place in. */
  workspaceId: string
}
/** What a rule needs that no page has: money that was spent, and the address of the office. */
export interface Ground {
  office: Office
  who: Walker
  /** The door that is tried, for the sets of rules that count for one door. */
  place: { kind: 'door' | 'workspace' | 'task' | 'automation'; id: string; workspaceId?: string }
  /** A range that has the office in it, and nobody else of the walk. */
  officeRange: string
  /** Somebody used models for so much money. */
  spend(userId: string, usd: number): Promise<void>
  /** The person takes an invitation again, and has their place in the workspace again. */
  comesBack(): Promise<void>
}

export interface RuleSetter {
  tighten(on: Ground, way: Way): Promise<void>
  loosen(on: Ground, way: Way): Promise<void>
}

/** What a person needs to work: every right that a door of Cowork asks for. */
export const WORKS = [
  'cowork.threads.start', 'cowork.comment', 'cowork.approve', 'cowork.merge', 'cowork.files.change', 'cowork.terminal', 'cowork.browser.use', 'cowork.sources.use', 'workspaces.create', 'specs.work', 'findings.work',
] as const
/** What is left to somebody who only looks on. */
export const LOOKS_ON = ['cowork.comment'] as const

/** The API for settings, as a program with files uses it: it finds a setting by its fields, changes it with its `etag`, or makes it. */
const config = (office: Office) => ({
  async all(kind: string): Promise<any[]> {
    const found: any[] = []
    for (let cursor: string | null = ''; cursor !== null; ) {
      const page: any = await office.call('GET', `/config/${kind}?limit=100${cursor ? `&cursor=${encodeURIComponent(cursor)}` : ''}`)
      found.push(...page.items)
      cursor = page.nextCursor
    }
    return found
  },
  async set(kind: string, is: (one: any) => boolean, value: Record<string, unknown>): Promise<string> {
    const there = (await this.all(kind)).find(is)
    if (!there) return (await office.call('POST', `/config/${kind}`, { value, managedByCode: true })).id
    await office.call('PATCH', `/config/${kind}/${encodeURIComponent(there.id)}`, { value, managedByCode: true })
    return there.id
  },
  async gone(kind: string, is: (one: any) => boolean): Promise<void> {
    for (const { id } of (await this.all(kind)).filter(is)) await office.call('DELETE', `/config/${kind}/${encodeURIComponent(id)}`)
  },
})

// ── what a person may do ───────────────────────────────────────────────────

const ROLE = { works: 'Works with the agent', looks: 'Looks on' }
/** The person is a viewer, and what they may do besides comes from two roles of the company's own. */
async function rightsOf({ office, who }: Ground, way: Way, works: readonly string[]): Promise<void> {
  const roles = [[ROLE.works, works], [ROLE.looks, LOOKS_ON]] as const
  if (way === 'settings') {
    const api = config(office)
    for (const [name, rights] of roles) {
      const roleId = await api.set('roles', ({ value }) => value.name === name, { name, rights })
      if (!(await api.all('role-holders')).some(({ value }) => value.roleId === roleId && value.holderId === who.userId)) await office.call('POST', '/config/role-holders', { value: { roleId, holder: 'person', holderId: who.userId }, managedByCode: true })
    }
    await api.set('members', ({ id }) => id === who.userId, { role: 'viewer' })
    return
  }
  const { own: known } = await office.call('GET', '/roles')
  for (const [name, rights] of roles) {
    const there = known.find((role: any) => role.name === name)
    const role = there
      ? await office.call('PATCH', `/roles/${there.id}`, { expectedVersion: there.version, rights })
      : await office.call('POST', '/roles', { name, description: '', rights })
    await office.call('POST', `/roles/${role.id}/holders`, { to: [{ kind: 'person', id: who.userId }] })
  }
  await office.call('PATCH', `/members/${who.userId}`, { role: 'viewer' })
}

// ── from where ─────────────────────────────────────────────────────────────

async function addresses({ office, officeRange }: Ground, way: Way, mode: 'on' | 'watch'): Promise<void> {
  const value = { mode, entries: [{ range: officeRange, name: 'Office', for: ['people', 'tokens', 'service_tokens'] }], anywhere: [], ask: 'the IT desk' }
  if (way === 'settings') return void (await config(office).set('addresses', () => true, value))
  const { version } = await office.call('GET', '/address-list')
  await office.call('PUT', '/address-list', { version, ...value })
}

// ── money ──────────────────────────────────────────────────────────────────

/** Fifty dollars are spent: a budget of ten ended, and one of ten thousand did not. */
async function budget(on: Ground, way: Way, amountUsd: number): Promise<void> {
  const { office, who } = on
  // each time, because a new month may have begun since the last
  await on.spend(who.userId, 50)
  if (way === 'settings') return void (await config(office).set('budgets', ({ value }) => value.scope === 'person' && value.userId === who.userId, { scope: 'person', userId: who.userId, work: 'all', period: 'month', amountUsd }))
  const there = (await office.call('GET', '/budgets/people')).items.find((one: any) => one.user?.id === who.userId)
  if (there) await office.call('PATCH', `/budgets/${there.id}`, { expectedVersion: there.version, amountUsd })
  else await office.call('POST', '/budgets', { scope: 'person', userId: who.userId, work: 'all', period: 'month', amountUsd })
}

// ── sets of rules ──────────────────────────────────────────────────────────

const SET = 'One thread a day'
async function oneADay({ office, place }: Ground, way: Way, most: number): Promise<void> {
  const rules = { threadsADay: most }
  if (way === 'settings') {
    const api = config(office)
    const setId = await api.set('rule-sets', ({ value }) => value.name === SET, { name: SET, rules })
    if (!(await api.all('rule-places')).some(({ value }) => value.setId === setId && value.placeId === place.id)) await office.call('POST', '/config/rule-places', { value: { setId, place: place.kind, placeId: place.id, ...(place.workspaceId ? { workspaceId: place.workspaceId } : {}) }, managedByCode: true })
    return
  }
  const there = (await office.call('GET', '/rule-sets')).items.find((one: any) => one.name === SET)
  const set = there ? await office.call('PATCH', `/rule-sets/${there.id}`, { expectedVersion: there.version, rules }) : await office.call('POST', '/rule-sets', { name: SET, description: '', rules })
  await office.call('POST', `/rule-sets/${set.id}/places`, { to: [place] })
}

// ── a place, the membership, the sign-in ───────────────────────────────────

/** The person works in this one workspace, which is somebody else's, and may make none of their own. */
async function placeIn(on: Ground, way: Way, isIn: boolean): Promise<void> {
  const { office, who } = on
  await rightsOf(on, way, WORKS.filter((right) => right !== 'workspaces.create'))
  // only on the page: who works in a workspace is no setting of the organisation
  if (isIn) await office.call('PUT', `/workspaces/${who.workspaceId}/access/${who.userId}`, { role: 'editor' })
  else await office.call('DELETE', `/workspaces/${who.workspaceId}/access/${who.userId}`)
}

async function leaves({ office, who }: Ground, way: Way): Promise<void> {
  if (way === 'settings') await config(office).gone('members', ({ id }) => id === who.userId)
  else await office.call('DELETE', `/members/${who.userId}`)
}

/** Only on the page: the API for settings shows the company's sign-in and does not change it, because a mistake there locks everybody out. */
const signIn = async ({ office }: Ground, enforced: boolean): Promise<void> => void (await office.call('PATCH', '/sso/settings', { enforced }))

export const RULES_SET: Partial<Record<RuleId, RuleSetter>> = {
  right: { tighten: (on, way) => rightsOf(on, way, ['specs.work']), loosen: (on, way) => rightsOf(on, way, WORKS) },
  address: { tighten: (on, way) => addresses(on, way, 'on'), loosen: (on, way) => addresses(on, way, 'watch') },
  budget: { tighten: (on, way) => budget(on, way, 10), loosen: (on, way) => budget(on, way, 10_000) },
  place: { tighten: (on, way) => placeIn(on, way, false), loosen: (on, way) => placeIn(on, way, true) },
  'sign-in': { tighten: (on) => signIn(on, true), loosen: (on) => signIn(on, false) },
  set: { tighten: (on, way) => oneADay(on, way, 1), loosen: (on, way) => oneADay(on, way, 1_000) },
  // the last one: with the person go their roles, their budget and their place
  left: { tighten: leaves, loosen: (on) => on.comesBack() },
}
