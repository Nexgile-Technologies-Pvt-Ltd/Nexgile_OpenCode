/**
 * OPS-12 steps 2 and 3: what PLT-04's route suite (`apps/platform-api/test/tenant-isolation.integration.ts`) does not
 * check, against the running platform.
 *
 * - Ids of created resources are not sequential or guessable (100 spec projects, 50 in each organisation, deleted again).
 * - No existence leak: for every live GET route that takes an id, Globex's answer for Acme's id is byte for byte the
 *   answer for an id nobody has (the request id aside), under Acme's organisation and under Globex's own.
 *   And Globex's record keeps the same about both attempts.
 * - Cross-organisation lists and search: every list route of Globex's organisation, with Acme's names, slugs and emails
 *   in each query parameter it takes, answers nothing of Acme's.
 */
import { expect } from 'bun:test'
import { ROUTES, pathParamNames, responseKind, type AnyRouteDef } from '@nexgile/platform-client'
import { recordRoutes, suiteCases } from './helpers/cases.ts'
import { call, callOk, comparable, unknownId } from './helpers/http.ts'
import { leaked, secretsOf, world, type OrgSide } from './helpers/world.ts'

const it = suiteCases('api-extra')
const routes = Object.values(ROUTES as Record<string, AnyRouteDef & { id: string; query?: { shape?: Record<string, unknown> } }>)

type Recorded = { action: string; outcome: string; target: { type: string; id: string } | null; details: Record<string, unknown> }

/** A refused attempt of somebody of the organisation itself: its target is the id that they typed, whoever has it. */
const isRefused = (row: Recorded) => row.action === 'authz.denied' && row.outcome === 'denied'

/** An answer without the ids that Globex's own people typed and were refused. All else of these rows stays. */
function withoutTyped(text: string, json: unknown): string {
  const { items } = json as { items: Recorded[] }
  return items.some(isRefused) ? JSON.stringify(items.map((row) => (isRefused(row) && row.target ? { ...row, target: { type: row.target.type } } : row))) : text
}

/** Customer-facing JSON GET routes the running platform serves. */
async function liveGetRoutes() {
  const w = await world()
  return routes.filter((r) => r.method === 'GET' && r.path.startsWith('/api/v1/') && responseKind(r) === 'json' && w.routes.has(`GET ${r.path}`))
}

/** The value of each path parameter for `org`'s resources; undefined when the fixtures have none. */
function paramValue(org: OrgSide, name: string): string | undefined {
  switch (name) {
    case 'orgId': return org.id
    case 'workspaceId': return org.workspaceId ?? undefined
    case 'repositoryId': return org.repositories[0]?.id
    case 'projectId': return org.project.id
    case 'specId': return org.spec.id
    case 'documentId': return org.spec.documentIds[0]
    case 'objectId': return org.object?.id
    case 'transferId': return org.transfer?.id
    case 'userId': return org.member.userId
    case 'key': return org.project.key
    case 'slug': return org.spec.slug
    default: return undefined
  }
}

const fill = (path: string, values: Record<string, string>) => path.replace(/:([A-Za-z]+)/g, (_, n: string) => encodeURIComponent(values[n]!))

it('ids of created resources are not sequential or guessable (100 spec projects in two organisations)', async () => {
  const w = await world()
  const made: Array<{ org: OrgSide; id: string }> = []
  try {
    for (let i = 0; i < 100; i++) {
      const org = i % 2 === 0 ? w.acme : w.globex
      for (let attempt = 0; ; attempt++) {
        const key = `Q${Math.random().toString(36).slice(2, 6).toUpperCase().replace(/[^A-Z0-9]/g, 'X')}`
        const a = await call(w.target, org.owner, 'POST', `/api/v1/orgs/${org.id}/spec-projects`, { name: `Id sample ${i}`, key, visibility: 'private' })
        if (a.status === 201) {
          made.push({ org, id: (a.json as { id: string }).id })
          break
        }
        if (a.status !== 409 || attempt > 5) throw new Error(`creating sample project ${i} answered ${a.status}: ${a.text.slice(0, 200)}`)
      }
    }
    const ids = made.map((m) => m.id)
    expect(new Set(ids).size).toBe(100)
    for (const id of ids) expect(id).toMatch(/^[0-9a-f]{8}-[0-9a-f]{4}-[47][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/)
    // The random tail (the last 62 bits of a UUID v4 or v7) of each id against the one made just before it: a counter
    // or a clock-only id would differ by a small step; random tails differ by less than 2^40 about once in 4 million
    const tail = (id: string) => BigInt(`0x${id.replace(/-/g, '').slice(16)}`) & ((1n << 62n) - 1n)
    const close = ids.slice(1).filter((id, i) => {
      const d = tail(id) - tail(ids[i]!)
      return (d < 0n ? -d : d) < 1n << 40n
    })
    expect(close).toEqual([])
    // Every hexadecimal digit turns up in the last character across the sample (a fixed or stepped tail would not)
    expect(new Set(ids.map((id) => id.at(-1))).size).toBeGreaterThanOrEqual(12)
  } finally {
    for (const m of made) await call(w.target, m.org.owner, 'DELETE', `/api/v1/orgs/${m.org.id}/spec-projects/${m.id}`)
  }
  recordRoutes('api-extra', ['POST /api/v1/orgs/:orgId/spec-projects', 'DELETE /api/v1/orgs/:orgId/spec-projects/:projectId'])
}, 180_000)

it("Globex's answer for an Acme id is byte for byte the answer for an id nobody has, on every GET route with an id", async () => {
  const w = await world()
  const tested: string[] = []
  const problems: string[] = []
  const since = new Date().toISOString()
  const nobodys = new Set<string>()
  const typed = () => {
    const id = unknownId()
    nobodys.add(id)
    return id
  }
  for (const route of await liveGetRoutes()) {
    const names = pathParamNames(route.path)
    if (names.length === 0) continue
    const acme = Object.fromEntries(names.map((n) => [n, paramValue(w.acme, n)]))
    if (Object.values(acme).some((v) => v === undefined)) continue
    const unknown = Object.fromEntries(names.map((n) => [n, n === 'key' ? 'ZZZZ' : n === 'slug' ? `no-such-${Date.now()}` : typed()]))
    // Under Acme's organisation (Globex's owner is not a member), and with Globex's organisation and Acme's resource ids
    const variants: Array<[string, Record<string, string>, Record<string, string>]> = [['Acme org', acme as Record<string, string>, { ...unknown, ...(names.includes('orgId') ? {} : {}) }]]
    if (names.includes('orgId') && names.length > 1) variants.push(['Globex org', { ...(acme as Record<string, string>), orgId: w.globex.id }, { ...unknown, orgId: w.globex.id }])
    if (names.includes('orgId')) variants[0]![2].orgId = typed()
    for (const [label, real, none] of variants) {
      const a = await call(w.target, w.globex.owner, 'GET', fill(route.path, real))
      const b = await call(w.target, w.globex.owner, 'GET', fill(route.path, none))
      if (a.status < 400) problems.push(`${route.id} (${label}): Globex got ${a.status} for Acme's ids`)
      else if (comparable(a) !== comparable(b)) problems.push(`${route.id} (${label}): Acme's id answers ${comparable(a).slice(0, 160)}, an unknown id ${comparable(b).slice(0, 160)}`)
      const seen = leaked(a.text, secretsOf(w.acme))
      if (seen.length) problems.push(`${route.id} (${label}): the answer holds ${seen.join(', ')}`)
    }
    tested.push(`GET ${route.path}`)
  }
  recordRoutes('api-extra', tested)
  expect(tested.length).toBeGreaterThan(15)
  expect(problems).toEqual([])

  // whoever reads the record of Globex cannot tell from it which of the ids somebody has
  const acmes = new Set(secretsOf(w.acme))
  const kept = { acme: [] as string[], nobody: [] as string[] }
  for (let cursor: string | null = ''; cursor !== null;) {
    const page: { items: Recorded[]; nextCursor: string | null } = await callOk(w.target, w.globex.owner, 'GET', `/api/v1/orgs/${w.globex.id}/audit-events?${new URLSearchParams({ from: since, action: 'authz.denied', limit: '100', ...(cursor && { cursor }) })}`)
    for (const { target, details } of page.items) {
      const whose = target && (acmes.has(target.id) ? 'acme' : nobodys.has(target.id) ? 'nobody' : null)
      if (whose) kept[whose].push(`${target.type} ${JSON.stringify(details)}`)
    }
    cursor = page.nextCursor
  }
  expect(kept.acme.length).toBeGreaterThan(15)
  expect(kept.acme.sort()).toEqual(kept.nobody.sort())
}, 300_000)

it("Globex's lists and search, with Acme's names in every query parameter, hold nothing of Acme's", async () => {
  const w = await world()
  const acmeSecrets = secretsOf(w.acme)
  const probes = [w.acme.name, w.acme.slug, w.acme.owner.email, w.acme.repositories[0]!.fullName, w.acme.project.name, w.acme.project.key]
  const tested: string[] = []
  const problems: string[] = []
  for (const route of await liveGetRoutes()) {
    const names = pathParamNames(route.path)
    if (names.some((n) => n !== 'orgId')) continue
    const path = fill(route.path, { orgId: w.globex.id })
    const queryKeys = Object.keys(route.query?.shape ?? {}).filter((k) => !/^(limit|cursor|before|after|from|to|since|until|lastEventId)$/.test(k))
    const queries = queryKeys.length ? probes.map((p) => new URLSearchParams(Object.fromEntries(queryKeys.map((k) => [k, p]))).toString()) : ['']
    for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
      for (const q of queries) {
        const a = await call(w.target, who, 'GET', q ? `${path}?${q}` : path)
        // who reads the record of Globex reads what its own people tried, with the id that they typed
        const seen = leaked(a.status === 200 && (route.id === 'audit.follow' || route.id === 'audit.list') ? withoutTyped(a.text, a.json) : a.text, acmeSecrets)
        if (seen.length) problems.push(`${route.id} as ${who.email}${q ? ` ?${q}` : ''}: ${a.status} holds ${seen.join(', ')}`)
      }
    }
    tested.push(`GET ${route.path}`)
  }
  recordRoutes('api-extra', tested)
  expect(tested.length).toBeGreaterThan(10)
  expect(problems).toEqual([])
}, 300_000)

it('the checks see Acme from Acme: its owner gets its own project and spec (the suite reaches real data)', async () => {
  const w = await world()
  const project = await callOk<{ id: string }>(w.target, w.acme.owner, 'GET', `/api/v1/orgs/${w.acme.id}/spec-projects/${w.acme.project.id}`)
  expect(project.id).toBe(w.acme.project.id)
  const spec = await callOk<{ id: string }>(w.target, w.acme.owner, 'GET', `/api/v1/orgs/${w.acme.id}/specs/${w.acme.spec.id}`)
  expect(spec.id).toBe(w.acme.spec.id)
})
