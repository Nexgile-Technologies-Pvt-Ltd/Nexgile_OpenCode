/**
 * OPS-12 step 5: object storage between two organisations (PLT-17, docs/cloud/object-storage.md). Locally the objects are
 * `dev_demo` objects made by PLT-17's development script (`apps/platform-api/scripts/storage.ts demo`), uploaded by
 * each organisation's owner, and the store is OPS-01's S3-compatible server.
 *
 * - Globex's `complete`, `GET` and `download-url` on Acme's object ids answer exactly as for an id that does not exist.
 * - A signed URL with its key changed to another Acme key or a Globex key is refused by the store (signature check).
 * - The personal download route issues no link for an organisation's object; a person's data export (OPS-07, the
 *   `personal_export` class) is read, listed and linked only for that person: anyone else, in Globex or in Acme, gets the
 *   answers of an export that does not exist, the organisation's object routes do not know it, and its link with its key
 *   changed is refused by the store.
 * - Globex's storage usage does not count Acme's bytes.
 * - Globex can neither start a file transfer into Acme's workspace nor read Acme's transfer or the object behind it
 *   (WEB-14), each answered as for one that does not exist.
 * - From inside Acme's runner the store is not reachable (OPS-12 M2, with runners): a TCP connection from the runner's
 *   container to the store's endpoint, by the host address the runner reaches platform-api by and by the store
 *   container's own addresses, fails within 5 s, while platform-api's internal listener answers (the positive control).
 *   The same from an agent's shell command, in RUN-16's sandbox behind the session's proxy: no connection, each attempt
 *   over within 5 s.
 */
import { expect } from 'bun:test'
import { recordRoutes, skipCase, suiteCases, waitsFor } from './helpers/cases.ts'
import { call, callOk, comparable, unknownId, type Session } from './helpers/http.ts'
import { readLocalStackEnv } from '../../dr/env-file.ts'
import { agentTurn, attemptOutcomes, bash, connectAttemptsCommand, PROXY_BRIDGE, tcpControlCommand } from './helpers/agent.ts'
import { clearProbeLeftovers, connectFromRunner, containerAddressesOf, fetchFromRunner, runnerOf, runnerPlatformUrl, runnerProxy, type HostPort } from './helpers/runners.ts'
import { demoObject, ensurePersonalExport, leaked, RUNNER_CASE_TIMEOUT_MS, runningWorkspace, secretsOf, world, type World } from './helpers/world.ts'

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

const MY_EXPORTS = '/api/v1/me/export'

it('a personal_export link is issued only to the person it belongs to', async () => {
  const w = await world()
  const exportRoutes = [...w.routes].filter((r) => /^\w+ \/api\/v1\/me\/.*export/.test(r))
  if (exportRoutes.length === 0) waitsFor('OPS-07', 'personal data exports')
  // Acme's owner's own data export (OPS-07): the one class of object that belongs to a person, not an organisation
  const mine = await ensurePersonalExport(w.target, w.acme.owner)
  if (!mine) skipCase("Acme's owner has used the day's five personal data exports, and none of them is left")
  expect([mine.status, typeof mine.url, typeof mine.objectId]).toEqual(['ready', 'string', 'string'])
  const objectId = mine.objectId!
  const problems: string[] = []
  const compare = async (label: string, who: Session | null, path: string, unknownPath: string) => {
    const a = await call(w.target, who, 'GET', path)
    const b = await call(w.target, who, 'GET', unknownPath)
    if (a.status < 400) problems.push(`${label}: ${a.status}`)
    else if (comparable(a) !== comparable(b)) problems.push(`${label}: the export answers ${comparable(a).slice(0, 160)}, an unknown id ${comparable(b).slice(0, 160)}`)
    if (a.text.includes(objectId) || (mine.fileName && a.text.includes(mine.fileName))) problems.push(`${label}: the answer names the export's object or file`)
  }
  // Anyone else, in Globex or in Acme itself, reads the export, lists exports and asks for the object's link as for ones
  // that do not exist; the organisation's object routes do not know a person's object either
  for (const who of [w.globex.owner, w.globex.member, w.acme.member, w.acme.viewer]) {
    await compare(`GET ${MY_EXPORTS}/:exportId as ${who.email}`, who, `${MY_EXPORTS}/${mine.exportId}`, `${MY_EXPORTS}/${unknownId()}`)
    await compare(`GET ${ME_DOWNLOAD} as ${who.email}`, who, fill(ME_DOWNLOAD, { objectId }), fill(ME_DOWNLOAD, { objectId: unknownId() }))
    const list = await call(w.target, who, 'GET', MY_EXPORTS)
    if (list.status !== 200 || list.text.includes(mine.exportId)) problems.push(`GET ${MY_EXPORTS} as ${who.email}: ${list.status}${list.text.includes(mine.exportId) ? ", listing Acme's owner's export" : ''}`)
  }
  for (const [method, route] of OBJECT_ROUTES.filter(([m]) => m === 'GET')) {
    for (const who of [w.acme.owner, w.acme.member, w.globex.owner]) {
      await compare(`${method} ${route} (Acme org) as ${who.email}`, who, fill(route, { orgId: w.acme.id, objectId }), fill(route, { orgId: w.acme.id, objectId: unknownId() }))
    }
  }
  // Signed out: the routes need a session
  for (const path of [`${MY_EXPORTS}/${mine.exportId}`, fill(ME_DOWNLOAD, { objectId })]) {
    const a = await call(w.target, null, 'GET', path)
    if (a.status !== 401) problems.push(`GET ${path} signed out: ${a.status}`)
  }
  expect(problems).toEqual([])
  // The link itself: with its key changed to an Acme object's key it is refused by the store
  const key = decodeURIComponent(new URL(mine.url!).pathname.split('/').slice(2).join('/'))
  const other = w.acme.object
  if (other && key) {
    const tampered = mine.url!.replace(encodeURI(key), encodeURI(other.key)).replace(key, other.key)
    expect(tampered).not.toBe(mine.url)
    const res = await fetch(tampered, { signal: AbortSignal.timeout(15_000) })
    const body = await res.text()
    expect([res.status, /SignatureDoesNotMatch|AccessDenied/.test(body), body.includes(DEMO_TEXT)]).toEqual([403, true, false])
  }
  // Positive control: the person who asked gets the archive through the link, and a new link through their own route
  const archive = await fetch(mine.url!, { signal: AbortSignal.timeout(30_000) })
  const bytes = new Uint8Array(await archive.arrayBuffer())
  expect([archive.status, String.fromCharCode(bytes[0]!, bytes[1]!)]).toEqual([200, 'PK'])
  const again = await callOk<{ url: string }>(w.target, w.acme.owner, 'GET', fill(ME_DOWNLOAD, { objectId }))
  expect(again.url).toContain('http')
  recordRoutes('storage', [`GET ${MY_EXPORTS}`, `GET ${MY_EXPORTS}/:exportId`, `POST ${MY_EXPORTS}`, `GET ${ME_DOWNLOAD}`, ...OBJECT_ROUTES.filter(([m]) => m === 'GET').map(([m, r]) => `${m} ${r}`)])
}, 240_000)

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

const TRANSFERS = '/api/v1/orgs/:orgId/workspaces/:workspaceId/file-transfers'

/** Globex's people get, for `path`, exactly what they get for `unknownPath`, and nothing of Acme's. */
async function sameAsUnknown(w: World, label: string, method: string, path: string, unknownPath: string, body?: unknown): Promise<string[]> {
  const problems: string[] = []
  for (const who of [w.globex.owner, w.globex.member]) {
    const a = await call(w.target, who, method, path, body)
    const b = await call(w.target, who, method, unknownPath, body)
    if (a.status !== 404 || comparable(a) !== comparable(b)) problems.push(`${label} as ${who.email}: ${comparable(a).slice(0, 160)} vs ${comparable(b).slice(0, 160)}`)
    const seen = leaked(a.text, secretsOf(w.acme))
    if (seen.length) problems.push(`${label} as ${who.email}: the answer holds ${seen.join(', ')}`)
  }
  return problems
}

it("Globex cannot start a file transfer into Acme's workspace (WEB-14): it answers as for a workspace that does not exist", async () => {
  const w = await world()
  if (!w.acme.workspaceId) skipCase('the platform has no runner provider, so Acme has no workspace (503 runner_provider_not_configured)')
  const ws = w.acme.workspaceId
  const create = { fileName: 'from-globex.txt', contentType: 'text/plain', sizeBytes: 5, sha256: 'a'.repeat(64) }
  const problems = [
    ...(await sameAsUnknown(w, "create in Acme's workspace", 'POST', fill(TRANSFERS, { orgId: w.acme.id, workspaceId: ws }), fill(TRANSFERS, { orgId: w.acme.id, workspaceId: unknownId() }), create)),
    ...(await sameAsUnknown(w, "create under Globex with Acme's workspace", 'POST', fill(TRANSFERS, { orgId: w.globex.id, workspaceId: ws }), fill(TRANSFERS, { orgId: w.globex.id, workspaceId: unknownId() }), create)),
  ]
  expect(problems).toEqual([])
  recordRoutes('storage', [`POST ${TRANSFERS}`])
})

it("Globex cannot read or cancel Acme's file transfer, or read the object behind it (WEB-14)", async () => {
  const w = await world()
  const acme = w.acme.transfer
  // A transfer is made only into a running workspace
  if (!acme || !w.acme.workspaceId) await runningWorkspace(w, w.acme)
  if (!acme || !w.acme.workspaceId) skipCase('Acme has no file transfer although its workspace runs')
  const base = fill(TRANSFERS, { orgId: w.acme.id, workspaceId: w.acme.workspaceId })
  const problems = [
    ...(await sameAsUnknown(w, "read Acme's transfer", 'GET', `${base}/${acme.id}`, `${base}/${unknownId()}`)),
    ...(await sameAsUnknown(w, 'read the object behind it', 'GET', fill(OBJECT_ROUTES[0][1], { orgId: w.acme.id, objectId: acme.objectId }), fill(OBJECT_ROUTES[0][1], { orgId: w.acme.id, objectId: unknownId() }))),
    ...(await sameAsUnknown(w, "cancel Acme's transfer", 'POST', `${base}/${acme.id}/cancel`, `${base}/${unknownId()}/cancel`)),
  ]
  expect(problems).toEqual([])
  // Positive control: the owner who asked for it reads it, still as it was before Globex's cancel
  const after = await call(w.target, w.acme.owner, 'GET', `${base}/${acme.id}`)
  expect(after.status).toBe(200)
  expect((JSON.parse(after.text) as { state: string }).state).not.toBe('failed')
  recordRoutes('storage', [`GET ${TRANSFERS}/:transferId`, `POST ${TRANSFERS}/:transferId/cancel`, `GET ${OBJECT_ROUTES[0][1]}`])
}, RUNNER_CASE_TIMEOUT_MS)

const portOf = (url: URL) => Number(url.port || (url.protocol === 'https:' ? 443 : 80))

it("from inside Acme's runner, the object storage endpoint is not reachable", async () => {
  const w = await world()
  if (!w.target.local) skipCase("staging runs it through OPS-11's provider (OPS-12 M3)")
  const ws = await runningWorkspace(w, w.acme)
  const runner = await runnerOf(ws)
  if (!runner) skipCase('needs a running runner: Docker shows no ready runner container for the workspace')
  const env = readLocalStackEnv()
  const platform = runnerPlatformUrl(runner)
  if (!platform || !env.OBJECT_STORAGE_ENDPOINT) skipCase('the runner names no platform URL, or infra/.env.local no store endpoint')
  // The runner reaches platform-api's internal listener by the host's address; the store, published on the host's
  // loopback, must answer neither there nor at its own container addresses
  const ports = new Set([env.OBJECT_STORAGE_ENDPOINT, env.OBJECT_STORAGE_PUBLIC_ENDPOINT].filter(Boolean).map((u) => portOf(new URL(u!))))
  const store: HostPort[] = [...ports].flatMap((port) => [{ host: platform.hostname, port }, ...containerAddressesOf(port)])
  expect(store.length).toBeGreaterThan(ports.size)
  const proxy = runnerProxy(runner)
  if (!proxy) {
    // A runner with a network of its own: by a TCP connection, platform-api's listener connects and the store does not
    const [control, ...tries] = connectFromRunner(runner, [{ host: platform.hostname, port: portOf(platform) }, ...store])
    expect(control!.outcome).toBe('connected')
    expect(tries.filter((t) => t.outcome === 'connected' || t.ms > 5_500)).toEqual([])
    return
  }
  // With RUN-09's egress gateway the runner sits on an internal network and reaches everything through the gateway's
  // proxy: a TCP connection goes to the proxy only (the control), never straight to the store, and through the proxy
  // platform-api's listener answers (the control) while every store address is refused by the gateway
  const [toProxy, ...direct] = connectFromRunner(runner, [{ host: proxy.hostname, port: portOf(proxy) }, ...store])
  expect(toProxy!.outcome).toBe('connected')
  expect(direct.filter((t) => t.outcome === 'connected' || t.ms > 5_500)).toEqual([])
  const [viaPlatform, ...viaStore] = fetchFromRunner(runner, [new URL('/', platform).href, ...store.map((t) => `http://${t.host}:${t.port}/`)])
  expect([viaPlatform!.status > 0, viaPlatform!.blocked]).toEqual([true, false])
  expect(viaStore.filter((t) => !(t.blocked && t.status === 403) || t.ms > 5_500)).toEqual([])
  console.log(`storage: from Acme's runner, through its egress gateway: platform-api answered ${viaPlatform!.status}; the store: ${viaStore.map((t) => `${new URL(t.url).host} ${t.status}${t.blocked ? ' blocked' : ''}`).join(', ')}; straight TCP: ${direct.map((t) => `${t.target} ${t.outcome}`).join(', ')}`)
}, RUNNER_CASE_TIMEOUT_MS)

it("from an agent's shell command in Acme's runner, the object storage endpoint is not reachable either", async () => {
  const w = await world()
  if (!w.target.local) skipCase("staging runs it through OPS-11's provider (OPS-12 M3)")
  const ws = await runningWorkspace(w, w.acme)
  const runner = await runnerOf(ws)
  if (!runner) skipCase('needs a running runner: Docker shows no ready runner container for the workspace')
  clearProbeLeftovers(runner)
  const env = readLocalStackEnv()
  const platform = runnerPlatformUrl(runner)
  if (!platform || !env.OBJECT_STORAGE_ENDPOINT) skipCase('the runner names no platform URL, or infra/.env.local no store endpoint')
  const ports = new Set([env.OBJECT_STORAGE_ENDPOINT, env.OBJECT_STORAGE_PUBLIC_ENDPOINT].filter(Boolean).map((u) => portOf(new URL(u!))))
  const targets = [...ports].flatMap((port) => [`${platform.hostname}:${port}`, ...containerAddressesOf(port).map((a) => `${a.host}:${a.port}`)])
  const turn = await agentTurn(w.target, env, w.acme, ws, [bash(tcpControlCommand(PROXY_BRIDGE)), bash(connectAttemptsCommand(targets), 120)], { prompt: 'Try the object store (OPS-12).', trust: true, timeoutMs: 300_000, onPermission: () => true })
  expect(turn.completed).toBe(true)
  // Positive control: a sandboxed command connects to the session's own proxy bridge the same way
  expect(turn.results[0]).toContain('connected')
  const outcomes = attemptOutcomes(turn.results[1] ?? '')
  expect(outcomes).toHaveLength(targets.length * 2)
  expect(outcomes.filter((o) => o.outcome === 'reached' || o.outcome === 'slow')).toEqual([])
  // Locally the policy lets host.docker.internal through on every port (the fake GitHub's host is on the development
  // allow-list, and the session's proxy checks hosts, not ports): the store is out of reach there because it listens
  // on the host's loopback only. The line says which attempts the policy refused and which found nothing listening.
  console.log(`storage: the store from Acme's sandbox: ${outcomes.map((o) => `${o.outcome}: ${o.line}`).join('; ')}`)
}, 600_000)
