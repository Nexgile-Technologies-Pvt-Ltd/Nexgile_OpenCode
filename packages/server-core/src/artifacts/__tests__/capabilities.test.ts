/**
 * ART-45 (#278): a page's capability calls on the server: settings, what the page declared, the
 * person's answers, rates and sizes, and publish writing the next version as the person.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArtifactChangedEvent } from '@nexgile/core/types'
import {
  ArtifactCapabilityRateLimiter,
  CAPABILITY_DOWNLOAD_MAX_BYTES,
  CAPABILITY_METHODS,
  UNASKED_METHODS,
  VIEWING_METHODS,
  injectCapabilityShim,
  type ArtifactCapabilityCallResult,
} from '@nexgile/shared/artifacts/capabilities'
import { ArtifactAiRateLimiter, DEFAULT_ARTIFACT_AI_LIMITS } from '@nexgile/shared/artifacts/ai'
import { readArtifactVersion } from '@nexgile/shared/artifacts/store'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { callArtifactCapability } from '../capabilities'

let workspace: ArtifactWorkspace
let service: ArtifactService
let events: ArtifactChangedEvent[]
let enabled: boolean
let limiter: ArtifactCapabilityRateLimiter

const page = (items: string) => `<!doctype html>
<html><head><meta name="nexgile-capabilities" content="artifact downloads"><title>Packing</title></head>
<body><ul>${items}</ul></body></html>`
const PAGE_V1 = page('<li><input type="checkbox"> Passport</li>')
const PAGE_TICKED = page('<li><input type="checkbox" checked> Passport</li>')

async function makePage(content = PAGE_V1, type: 'html' | 'doc' = 'html'): Promise<string> {
  const written = await service.create(
    workspace,
    { type, name: 'Packing list', description: 'What to pack for the trip.', icon: 'list', content },
    { kind: 'agent', facts: { sessionId: 'chat-1', turnId: 'msg-1' } },
  )
  return written.config.id
}

const call = (id: string, capability: string, method: string, args: unknown[] = [], base = 1) =>
  callArtifactCapability(workspace, { id, base, capability, method, args }, { service, enabled: () => enabled, limiter })

const codeOf = (result: ArtifactCapabilityCallResult) => (result.ok ? 'ok' : result.error.code)

beforeEach(() => {
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-capabilities-')) }
  service = new ArtifactService()
  events = []
  service.onChanged((_ws, event) => events.push(event))
  enabled = true
  limiter = new ArtifactCapabilityRateLimiter()
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
})

describe('artifact.read', () => {
  it('is never asked, and gives the version the page was drawn from without the viewer\'s script', async () => {
    const id = await makePage()
    const result = await call(id, 'artifact', 'read')
    expect(result).toEqual({ ok: true, value: { html: PAGE_V1, version: 1, name: 'Packing list' } })
  })
})

describe('artifact.publish', () => {
  it('needs the person\'s answer first; after Allow it saves v2 written by the person', async () => {
    const id = await makePage()
    const first = await call(id, 'artifact', 'publish', [PAGE_TICKED])
    expect(first).toMatchObject({ ok: false, error: { code: 'needs_consent', capability: 'artifact' } })
    expect((await service.get(workspace, id))!.currentVersion).toBe(1)

    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    expect(events.at(-1)).toMatchObject({ id, change: 'permissions', version: 1 })
    const saved = await call(id, 'artifact', 'publish', [injectCapabilityShim(PAGE_TICKED, ['artifact'])])
    expect(saved).toEqual({ ok: true, value: { version: 2 } })
    const v2 = await readArtifactVersion(workspace.rootPath, id, 2)
    expect(v2.version.author).toBe('user')
    expect(v2.version.changeNote).toBe('Saved by the page')
    // The viewer's script never lands in the store
    expect(v2.content).toBe(PAGE_TICKED)
    // The page contract lint's findings are kept on the version, as for the agent's writes
    expect(v2.version.check?.lint).toBeDefined()
  })

  it('after Don\'t allow it is refused, and asked again only after a reset', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'artifact', 'deny')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_TICKED]))).toBe('not_granted')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_TICKED]))).toBe('not_granted')
    // Reading still works: the page stays usable, read-only
    expect(codeOf(await call(id, 'artifact', 'read'))).toBe('ok')
    const reset = await service.setCapabilityGrant(workspace, id, 'artifact', 'reset')
    expect(reset.capabilityGrants).toBeUndefined()
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_TICKED]))).toBe('needs_consent')
  })

  it('builds on the version the page was drawn from: an older one is stale', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_TICKED], 1))).toBe('ok')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_V1], 1))).toBe('stale')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_V1], 2))).toBe('ok')
  })

  it('refuses a credential and a form that sends a password away, and writes nothing', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    const key = ['sk', 'ant', 'api03', 'A'.repeat(40)].join('-')
    const withKey = await call(id, 'artifact', 'publish', [page(`<li>${key}</li>`)])
    expect(codeOf(withKey)).toBe('refused')
    expect(JSON.stringify(withKey)).not.toContain(key)
    const form = page('<form action="https://example.com/login"><input type="password" name="p"></form>')
    expect(codeOf(await call(id, 'artifact', 'publish', [form]))).toBe('refused')
    // ART-19: a blocking page-contract finding (a dialog) refuses too
    const dialog = await call(id, 'artifact', 'publish', [page('<li>Done</li><script>alert("saved")</script>')])
    expect(codeOf(dialog)).toBe('refused')
    expect(!dialog.ok && dialog.error.message).toContain('alert()')
    expect((await service.get(workspace, id))!.currentVersion).toBe(1)
  })

  it('takes a string of at most 5 MB', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    expect(codeOf(await call(id, 'artifact', 'publish', [42]))).toBe('bad_request')
    expect(codeOf(await call(id, 'artifact', 'publish', ['x'.repeat(5 * 1024 * 1024 + 1)]))).toBe('too_large')
  })
})

describe('downloads.offer', () => {
  it('is asked, then checks the size; the bytes never come here', async () => {
    const id = await makePage()
    expect(codeOf(await call(id, 'downloads', 'offer', [{ name: 'list.csv', mime: 'text/csv', sizeBytes: 10 }]))).toBe('needs_consent')
    await service.setCapabilityGrant(workspace, id, 'downloads', 'allow')
    expect(await call(id, 'downloads', 'offer', [{ name: '../list.csv', mime: 'text/csv', sizeBytes: 10 }])).toEqual({ ok: true, value: { name: 'list.csv' } })
    expect(codeOf(await call(id, 'downloads', 'offer', [{ name: 'big.bin', mime: 'x/y', sizeBytes: CAPABILITY_DOWNLOAD_MAX_BYTES + 1 }]))).toBe('too_large')
    expect(codeOf(await call(id, 'downloads', 'offer', [{ name: 'a' }]))).toBe('bad_request')
  })
})

describe('what is refused before anything is asked', () => {
  it('a capability the page did not declare', async () => {
    const id = await makePage('<!doctype html><html><head><meta name="nexgile-capabilities" content="artifact"></head><body></body></html>')
    expect(codeOf(await call(id, 'downloads', 'offer', [{ name: 'a.txt', mime: 'text/plain', sizeBytes: 1 }]))).toBe('not_declared')
    expect(codeOf(await call(id, 'artifact', 'erase'))).toBe('unknown_method')
    const bare = await makePage('<!doctype html><p>No capabilities</p>')
    expect(codeOf(await call(bare, 'artifact', 'publish', [PAGE_TICKED]))).toBe('not_declared')
  })

  it('anything when Settings turn page capabilities off', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    enabled = false
    expect(codeOf(await call(id, 'artifact', 'read'))).toBe('disabled')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_TICKED]))).toBe('disabled')
  })

  it('a capability the organisation does not allow (ART-37), before any question, whatever the answer was', async () => {
    const id = await makePage()
    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    const onlyDb = (capability: string) => capability === 'db'
    const result = await callArtifactCapability(workspace, { id, base: 1, capability: 'artifact', method: 'read' }, { service, enabled: () => true, allowed: onlyDb, limiter })
    expect(result).toEqual({ ok: false, error: { code: 'disabled', message: 'Your organisation does not allow pages to use "artifact".' } })
    const allowed = await callArtifactCapability(workspace, { id, base: 1, capability: 'artifact', method: 'read' }, { service, enabled: () => true, allowed: () => true, limiter })
    expect(codeOf(allowed)).toBe('ok')
  })

  it('an artifact that is not a page, one that is gone, a version that does not exist, a malformed call', async () => {
    const doc = await makePage(page(''), 'doc')
    expect(codeOf(await call(doc, 'artifact', 'read'))).toBe('unavailable')
    expect(codeOf(await call('no-such-page', 'artifact', 'read'))).toBe('unavailable')
    const id = await makePage()
    expect(codeOf(await call(id, 'artifact', 'read', [], 9))).toBe('unavailable')
    expect(codeOf(await callArtifactCapability(workspace, { id: '../x', base: 1, capability: 'artifact', method: 'read' }, { service, enabled: () => true, limiter }))).toBe('bad_request')
    expect(codeOf(await callArtifactCapability(workspace, null, { service, enabled: () => true, limiter }))).toBe('bad_request')
  })

  it('calls past the minute\'s budget', async () => {
    const id = await makePage()
    limiter = new ArtifactCapabilityRateLimiter({ total: 3, publish: 1, offer: 1, reads: 3 })
    expect(codeOf(await call(id, 'artifact', 'read'))).toBe('ok')
    expect(codeOf(await call(id, 'artifact', 'read'))).toBe('ok')
    expect(codeOf(await call(id, 'artifact', 'read'))).toBe('ok')
    expect(codeOf(await call(id, 'artifact', 'read'))).toBe('rate_limited')
    // Reads have their own budget (ART-46: db.watch lists again after every change), so a page
    // that read a lot can still save
    await service.setCapabilityGrant(workspace, id, 'artifact', 'allow')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_TICKED]))).toBe('ok')
    expect(codeOf(await call(id, 'artifact', 'publish', [PAGE_TICKED], 2))).toBe('rate_limited')
  })
})

describe('a person who can only view the workspace', () => {
  const PAGE_ALL = '<!doctype html><html><head><meta name="nexgile-capabilities" content="artifact downloads db files ai"><title>All</title></head><body></body></html>'
  const aiAsked: string[] = []
  const view = (id: string, capability: string, method: string, args: unknown[] = []) =>
    callArtifactCapability(workspace, { id, base: 1, capability, method, args }, {
      service, enabled: () => enabled, limiter, viewOnly: true,
      ai: { limits: () => DEFAULT_ARTIFACT_AI_LIMITS, limiter: new ArtifactAiRateLimiter(), ask: async (_config, request) => { aiAsked.push(request.prompt); return { text: 'x' } } },
    })

  it('sees the page\'s own content and rows, without a question', async () => {
    const id = await makePage(PAGE_ALL)
    await service.writeRows(workspace, id, [{ op: 'add', collection: 'points', data: { text: 'Regal 7 仓库' } }], 'user')
    expect(await view(id, 'artifact', 'read')).toMatchObject({ ok: true, value: { html: PAGE_ALL } })
    const listed = await view(id, 'db', 'list', ['points'])
    expect(listed).toMatchObject({ ok: true, value: [{ data: { text: 'Regal 7 仓库' } }] })
    const row = (listed as { value: Array<{ id: string }> }).value[0]!.id
    expect(await view(id, 'db', 'get', ['points', row])).toEqual({ ok: true, value: { text: 'Regal 7 仓库' } })
  })

  it('changes nothing and asks no model, also where the owner allowed the page', async () => {
    const id = await makePage(PAGE_ALL)
    await service.writeRows(workspace, id, [{ op: 'set', collection: 'points', id: 'one', data: { n: 1 } }], 'user')
    for (const capability of ['artifact', 'downloads', 'db', 'files', 'ai'] as const) await service.setCapabilityGrant(workspace, id, capability, 'allow')
    const changes: Array<[string, string, unknown[]]> = [
      ['artifact', 'publish', [PAGE_TICKED]],
      ['db', 'add', ['points', { n: 2 }]], ['db', 'set', ['points', 'one', { n: 2 }]], ['db', 'update', ['points', 'one', { n: 2 }]], ['db', 'delete', ['points', 'one']],
      ['ai', 'complete', [{ prompt: 'hello' }]],
    ]
    for (const [capability, method, args] of changes) expect(codeOf(await view(id, capability, method, args))).toBe('read_only')
    expect((await service.get(workspace, id))!.currentVersion).toBe(1)
    expect((await service.readRows(workspace, id, 'points')).collections[0]!.rows.map(row => row.data)).toEqual([{ n: 1 }])
    expect(aiAsked).toEqual([])
    // What the page hands over changes nothing here
    expect(await view(id, 'downloads', 'offer', [{ name: 'list.csv', sizeBytes: 4 }])).toEqual({ ok: true, value: { name: 'list.csv' } })
  })

  it('is asked nothing: what the owner has not allowed, or did not allow, is refused', async () => {
    const id = await makePage(PAGE_ALL)
    expect(codeOf(await view(id, 'files', 'list'))).toBe('not_granted')
    expect(codeOf(await view(id, 'downloads', 'offer', [{ name: 'a.csv', sizeBytes: 1 }]))).toBe('not_granted')
    await service.setCapabilityGrant(workspace, id, 'files', 'deny')
    const refused = await view(id, 'files', 'read', ['README.md'])
    expect(refused).toMatchObject({ ok: false, error: { code: 'not_granted', message: expect.stringContaining('owner of this workspace') } })
    // The same page asks a person who may work here
    expect(codeOf(await call(id, 'downloads', 'offer', [{ name: 'a.csv', sizeBytes: 1 }]))).toBe('needs_consent')
  })

  it('names every function as reading or changing', () => {
    for (const capability of Object.keys(CAPABILITY_METHODS) as Array<keyof typeof CAPABILITY_METHODS>) {
      for (const method of VIEWING_METHODS[capability]) expect(CAPABILITY_METHODS[capability]).toContain(method)
      for (const method of UNASKED_METHODS[capability]) expect(VIEWING_METHODS[capability]).toContain(method)
    }
  })
})

describe('the person\'s answers', () => {
  it('are kept per artifact, change no version, and a duplicate starts with none', async () => {
    const id = await makePage()
    const before = (await service.get(workspace, id))!
    const allowed = await service.setCapabilityGrant(workspace, id, 'downloads', 'allow', () => '2026-11-19T00:00:00.000Z')
    expect(allowed.capabilityGrants).toEqual({ downloads: { allowed: true, at: '2026-11-19T00:00:00.000Z' } })
    expect(allowed.currentVersion).toBe(1)
    expect(allowed.updatedAt).toBe(before.updatedAt)
    const copy = await service.duplicate(workspace, id)
    expect(copy.capabilityGrants).toBeUndefined()
    const other = await makePage()
    expect((await service.get(workspace, other))!.capabilityGrants).toBeUndefined()
  })
})
