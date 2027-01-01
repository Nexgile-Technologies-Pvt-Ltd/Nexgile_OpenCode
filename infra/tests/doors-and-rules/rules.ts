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
  /** What their role is called, where several people of one company have different ones. */
  roleName?: string
  /** Where a set of rules counts: the doors that are tried, a workspace or a task in it. */
  places: ReadonlyArray<{ kind: 'door' | 'workspace' | 'task' | 'automation'; id: string; workspaceId?: string }>
  /** What work reaches under the set of rules whatever it says else, and what besides as long as it is loose: hosts. */
  needs?: readonly string[]
  reaches?: readonly string[]
  /** A range that has the office in it, and nobody else of the walk. */
  officeRange: string
  /** Somebody used models for so much money. */
  spend(userId: string, usd: number): Promise<void>
  /** The person takes an invitation again, and has their place in the workspace again. */
  comesBack(): Promise<void>
  /** The source of the workspace that asks for the account of each person (its short name there), and the person at its page: signs in, or not. */
  source?: { slug: string; signsIn(): Promise<void> }
  /** The door is open only to whoever may make workspaces: a talk. */
  mayMake?: boolean
}

export interface RuleSetter {
  tighten(on: Ground, way: Way): Promise<void>
  loosen(on: Ground, way: Way): Promise<void>
}

/** What a person needs to work: every right that a door of Cowork asks for. */
export const WORKS = [
  'cowork.threads.start', 'cowork.comment', 'cowork.approve', 'cowork.merge', 'cowork.files.change', 'cowork.terminal', 'cowork.browser.use', 'cowork.sources.use', 'cowork.settings', 'workspaces.create', 'specs.work', 'findings.work',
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
async function rightsOf({ office, who, roleName = ROLE.works }: Ground, way: Way, works: readonly string[]): Promise<void> {
  const roles = [[roleName, works], [ROLE.looks, LOOKS_ON]] as const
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

const SET = 'Strict'
/** Tight: work reaches only what it cannot do without, and nobody shares an app. */
async function strict({ office, places, needs = [], reaches = [] }: Ground, way: Way, isTight: boolean): Promise<void> {
  const rules = { network: { packages: true, hosts: [...needs, ...(isTight ? [] : reaches)] }, sharing: isTight ? 'nobody' : 'org' }
  if (way === 'settings') {
    const api = config(office)
    const setId = await api.set('rule-sets', ({ value }) => value.name === SET, { name: SET, rules })
    const there = (await api.all('rule-places')).filter(({ value }) => value.setId === setId).map(({ value }) => value.placeId)
    for (const { kind, id, workspaceId } of places) if (!there.includes(id)) await office.call('POST', '/config/rule-places', { value: { setId, place: kind, placeId: id, ...(workspaceId ? { workspaceId } : {}) }, managedByCode: true })
    return
  }
  const there = (await office.call('GET', '/rule-sets')).items.find((one: any) => one.name === SET)
  const set = there ? await office.call('PATCH', `/rule-sets/${there.id}`, { expectedVersion: there.version, rules }) : await office.call('POST', '/rule-sets', { name: SET, description: '', rules })
  await office.call('POST', `/rule-sets/${set.id}/places`, { to: places })
}

// ── what goes to a model, and to a system with the account of a person ─────

/** Made up: the name of something that nobody writes to a model. */
export const FORBIDDEN_WORDS = 'Project Kestrel'
const MESSAGE = 'Kestrel'
async function forbiddenWords({ office }: Ground, way: Way, on: boolean): Promise<void> {
  const value = { name: MESSAGE, what: { kind: 'words', words: [FORBIDDEN_WORDS] }, then: 'refuse', on, setId: null }
  if (way === 'settings') return void (await config(office).set('message-rules', (one) => one.value.name === MESSAGE, value))
  const there = (await office.call('GET', '/message-rules')).items.find((one: any) => one.name === MESSAGE)
  if (there) await office.call('PATCH', `/message-rules/${there.id}`, { expectedVersion: there.version, on })
  else await office.call('POST', '/message-rules', value)
}

/** The source asks for the account of each person, also where nobody waits; tight: theirs was taken away, and they did not sign in again. */
async function ownAccount({ office, who, source }: Ground, way: Way, signedIn: boolean): Promise<void> {
  if (!source) throw new Error('The rule about sources needs a source.')
  const at = `/workspaces/${who.workspaceId}/person-sources/${source.slug}`
  const known = (await office.call('GET', at)).source?.source
  const value = { mode: 'own', unattended: true }
  // the first choice is made on the page of the source: until then the API for settings knows of none
  if (way === 'settings' && known) await config(office).set('person-sources', ({ id }) => id === known.id, value)
  else await office.call('PUT', at, { ...value, version: known?.version ?? null })
  if (signedIn) return source.signsIn()
  await office.call('DELETE', `/person-sources/${(await office.call('GET', at)).source.source.id}/people/${who.userId}`).catch((error: Error) => {
    if (!/ 404 /.test(error.message)) throw error
  })
}

/** The plugin that lies in the workspace of the walk. */
export const PLUGIN = 'kestrel'
/** Once it is forbidden by its name, and once only the list counts, on which it is not. */
async function plugins({ office }: Ground, way: Way, isTight: boolean): Promise<void> {
  const allowed = isTight && way === 'settings' ? 'list' : 'all'
  const byName = isTight && way === 'pages'
  if (way === 'settings') {
    const api = config(office)
    await api.set('plugin-rules', () => true, { allowed })
    return api.gone('plugins', ({ value }) => value.name === PLUGIN)
  }
  const { revision } = await office.call('GET', '/plugin-rules')
  await office.call('PATCH', '/plugin-rules', { allowed, expectedVersion: revision })
  const there = (await office.call('GET', `/plugins?q=${PLUGIN}`)).plugins.find((one: any) => one.name === PLUGIN)
  if (byName && there?.standing !== 'forbidden') await office.call('POST', '/plugins/forbidden', { name: PLUGIN })
  else if (!byName && there) await office.call('DELETE', `/plugins/${there.id}?expectedVersion=${there.revision}`)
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

/** Each person sees what their own account may read at the Git host, and nothing says so of this one: the place stays theirs, and is closed. They may make no other workspace either, where the door does not ask for that right itself. */
async function readable(on: Ground, way: Way, by: 'list' | 'person'): Promise<void> {
  const { office } = on
  await rightsOf(on, way, WORKS.filter((right) => on.mayMake || right !== 'workspaces.create'))
  if (way === 'settings') return void (await config(office).set('git', () => true, { repositories: { by } }))
  await office.call('PUT', '/git/settings', { repositories: { by } })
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
  repository: { tighten: (on, way) => readable(on, way, 'person'), loosen: (on, way) => readable(on, way, 'list') },
  'sign-in': { tighten: (on) => signIn(on, true), loosen: (on) => signIn(on, false) },
  merge: { tighten: (on, way) => rightsOf(on, way, WORKS.filter((right) => right !== 'cowork.merge')), loosen: (on, way) => rightsOf(on, way, WORKS) },
  set: { tighten: (on, way) => strict(on, way, true), loosen: (on, way) => strict(on, way, false) },
  message: { tighten: (on, way) => forbiddenWords(on, way, true), loosen: (on, way) => forbiddenWords(on, way, false) },
  source: { tighten: (on, way) => ownAccount(on, way, false), loosen: (on, way) => ownAccount(on, way, true) },
  plugin: { tighten: (on, way) => plugins(on, way, true), loosen: (on, way) => plugins(on, way, false) },
  // the last one: with the person go their roles, their budget and their place
  left: { tighten: leaves, loosen: (on) => on.comesBack() },
}
