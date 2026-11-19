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
  injectCapabilityShim,
  type ArtifactCapabilityCallResult,
} from '@nexgile/shared/artifacts/capabilities'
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
