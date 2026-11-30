/**
 * OPS-12 step 5: object storage between two organisations (PLT-17, docs/cloud/object-storage.md). Locally the objects are
 * `dev_demo` objects made by PLT-17's development script (`apps/platform-api/scripts/storage.ts demo`), uploaded by
 * each organisation's owner, and the store is OPS-01's S3-compatible server.
 *
 * - Globex's `complete`, `GET` and `download-url` on Acme's object ids answer exactly as for an id that does not exist.
 * - A signed URL with its key changed to another Acme key or a Globex key is refused by the store (signature check).
 * - The personal download route issues no link for an organisation's object; personal exports wait for OPS-07.
 * - Globex's storage usage does not count Acme's bytes.
 * - From inside Acme's runner the store is not reachable: needs a running runner (OPS-12 M2).
 */
import { expect } from 'bun:test'
import { recordRoutes, skipCase, suiteCases, waitsFor } from './helpers/cases.ts'
import { call, callOk, comparable, unknownId } from './helpers/http.ts'
import { demoObject, leaked, runningWorkspace, secretsOf, world } from './helpers/world.ts'

const it = suiteCases('storage')
/** `DEMO_TEXT` of `apps/platform-api/scripts/storage.ts`: the bytes of every demo object. */
const DEMO_TEXT = 'hello from storage.ts demo'

const OBJECT_ROUTES = [
  ['GET', '/api/v1/orgs/:orgId/objects/:objectId'],
  ['GET', '/api/v1/orgs/:orgId/objects/:objectId/download-url'],
  ['POST', '/api/v1/orgs/:orgId/objects/:objectId/complete'],
] as const
const ME_DOWNLOAD = '/api/v1/me/objects/:objectId/download-url'
const USAGE = '/api/v1/orgs/:orgId/storage/usage'

const fill = (path: string, values: Record<string, string>) => path.replace(/:([A-Za-z]+)/g, (_, n: string) => values[n]!)

interface Usage {
  bytes: number
  limit: number
  byClass: Array<{ class: string; bytes: number; objects: number }>
}
const demoUsage = (u: Usage) => u.byClass.find((c) => c.class === 'dev_demo') ?? { class: 'dev_demo', bytes: 0, objects: 0 }

it("Globex's complete, GET and download-url on Acme's object answer exactly as for an object that does not exist", async () => {
  const w = await world()
  const acme = w.acme.object
  if (!acme) skipCase('no upload route against this target yet (OPS-12 M3)')
  const problems: string[] = []
  for (const [method, route] of OBJECT_ROUTES) {
    for (const orgId of [w.acme.id, w.globex.id]) {
      for (const who of [w.globex.owner, w.globex.member, w.globex.viewer]) {
        const a = await call(w.target, who, method, fill(route, { orgId, objectId: acme.id }))
        const b = await call(w.target, who, method, fill(route, { orgId: orgId === w.acme.id ? unknownId() : orgId, objectId: unknownId() }))
        const label = `${method} ${route} (${orgId === w.acme.id ? 'Acme org' : 'Globex org'}) as ${who.email}`
        if (a.status !== 404) problems.push(`${label}: ${a.status}`)
        else if (comparable(a) !== comparable(b)) problems.push(`${label}: Acme's object answers ${comparable(a).slice(0, 160)}, an unknown one ${comparable(b).slice(0, 160)}`)
        const seen = leaked(a.text, secretsOf(w.acme))
        if (seen.length) problems.push(`${label}: the answer holds ${seen.join(', ')}`)
      }
    }
  }
  // The personal route with Acme's object id, as Globex: the same as an id nobody has
  const a = await call(w.target, w.globex.owner, 'GET', fill(ME_DOWNLOAD, { objectId: acme.id }))
  const b = await call(w.target, w.globex.owner, 'GET', fill(ME_DOWNLOAD, { objectId: unknownId() }))
  if (comparable(a) !== comparable(b)) problems.push(`GET ${ME_DOWNLOAD} as Globex: ${comparable(a).slice(0, 160)} vs ${comparable(b).slice(0, 160)}`)
  expect(problems).toEqual([])
  // Positive control: the uploader reads the same object through the same routes
  const own = await callOk<{ id: string; state: string }>(w.target, w.acme.owner, 'GET', fill(OBJECT_ROUTES[0][1], { orgId: w.acme.id, objectId: acme.id }))
  expect([own.id, own.state]).toEqual([acme.id, 'ready'])
  const link = await callOk<{ url: string }>(w.target, w.acme.owner, 'GET', fill(OBJECT_ROUTES[1][1], { orgId: w.acme.id, objectId: acme.id }))
  expect(link.url).toContain(acme.key)
  recordRoutes('storage', [...OBJECT_ROUTES.map(([m, r]) => `${m} ${r}`), `GET ${ME_DOWNLOAD}`])
})

it('a signed URL with its key changed to another Acme key or a Globex key is refused by the store', async () => {
  const w = await world()
  const [acme, globex] = [w.acme.object, w.globex.object]
  if (!acme || !globex) skipCase('no upload route against this target yet (OPS-12 M3)')
  const acme2 = demoObject(w.target, w.acme.slug)!
  const swaps: Array<[string, string, string]> = [
    ["Acme's link, another Acme key", acme.url, acme.url.replace(acme.key, acme2.key)],
    ["Acme's link, a Globex key", acme.url, acme.url.replace(acme.key, globex.key)],
    ["Globex's link, an Acme key", globex.url, globex.url.replace(globex.key, acme.key)],
  ]
  for (const [label, original, tampered] of swaps) {
    expect(tampered).not.toBe(original)
    const res = await fetch(tampered, { signal: AbortSignal.timeout(15_000) })
    const body = await res.text()
    expect([label, res.status, /SignatureDoesNotMatch|AccessDenied/.test(body), body.includes(DEMO_TEXT)]).toEqual([label, 403, true, false])
  }
  // Positive control: the untampered links serve the object
  for (const url of [acme.url, acme2.url, globex.url]) {
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) })
    expect([res.status, await res.text()]).toEqual([200, DEMO_TEXT])
  }
})

it('the personal download route issues no link for an organisation\'s object, even to its uploader', async () => {
  const w = await world()
  const acme = w.acme.object
  if (!acme) skipCase('no upload route against this target yet (OPS-12 M3)')
  const a = await call(w.target, w.acme.owner, 'GET', fill(ME_DOWNLOAD, { objectId: acme.id }))
  const b = await call(w.target, w.acme.owner, 'GET', fill(ME_DOWNLOAD, { objectId: unknownId() }))
  expect(a.status).toBe(404)
  expect(comparable(a)).toBe(comparable(b))
  recordRoutes('storage', [`GET ${ME_DOWNLOAD}`])
})

it('a personal_export link is issued only to the person it belongs to', async () => {
  const w = await world()
  // OPS-07 adds the personal data export (the one class that belongs to a person); until a route of it is in the route
  // table there is no way to make one. Once it lands this case must be written, not skipped.
  const exportRoutes = [...w.routes].filter((r) => /^\w+ \/api\/v1\/me\/.*export/.test(r))
  if (exportRoutes.length === 0) waitsFor('OPS-07', 'personal data exports')
  throw new Error(`OPS-07's export routes exist (${exportRoutes.join(', ')}): write this case`)
})

it("Globex's storage usage does not count Acme's bytes", async () => {
  const w = await world()
  if (!w.acme.object) skipCase('no upload route against this target yet (OPS-12 M3)')
  const usage = (org: typeof w.acme) => callOk<Usage>(w.target, org.owner, 'GET', fill(USAGE, { orgId: org.id }))
  const [acmeBefore, globexBefore] = await Promise.all([usage(w.acme), usage(w.globex)])
  const made = demoObject(w.target, w.acme.slug)!
  const [acmeAfter, globexAfter] = await Promise.all([usage(w.acme), usage(w.globex)])
  expect(globexAfter).toEqual(globexBefore)
  // Positive control: Acme's own usage counts the new object
  expect(demoUsage(acmeAfter).objects).toBe(demoUsage(acmeBefore).objects + 1)
  expect(demoUsage(acmeAfter).bytes).toBe(demoUsage(acmeBefore).bytes + DEMO_TEXT.length)
  // Globex cannot read Acme's usage: as for an organisation that does not exist
  for (const who of [w.globex.owner, w.globex.member]) {
    const a = await call(w.target, who, 'GET', fill(USAGE, { orgId: w.acme.id }))
    const b = await call(w.target, who, 'GET', fill(USAGE, { orgId: unknownId() }))
    expect([a.status, comparable(a)]).toEqual([b.status, comparable(b)])
    expect(leaked(a.text, [made.id, ...secretsOf(w.acme)])).toEqual([])
  }
  recordRoutes('storage', [`GET ${USAGE}`])
})

it("from inside Acme's runner, the object storage endpoint is not reachable", async () => {
  const w = await world()
  await runningWorkspace(w, w.acme)
  skipCase('runs with the runner provider (OPS-12 M2)')
})
