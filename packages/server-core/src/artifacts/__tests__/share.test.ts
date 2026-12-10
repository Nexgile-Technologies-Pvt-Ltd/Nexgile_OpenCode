/**
 * ART-41 (#274): Send a copy and opening it, over real stores in two temp workspaces (two
 * profiles): Shared with you, no grants or session ids, a newer copy adds a version, the secret
 * check, the policy, a project's import; and the page Publish to Claude draws for each type.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, readFileSync, rmSync, writeFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { unzipSync, strFromU8 } from 'fflate'
import type { ArtifactConfig, ArtifactType } from '@nexgile/core/types'
import { DEFAULT_ARTIFACTS_POLICY, resolveArtifactsPolicy, type ArtifactsPolicyState } from '@nexgile/shared/artifacts/policy'
import { artifactPaths, createArtifact, listArtifactVersions, readArtifactConfig } from '@nexgile/shared/artifacts/store'
import { untrustedReadReason } from '@nexgile/shared/artifacts/trust'
import { artifactCommentsOf, artifactCommentStatus } from '@nexgile/shared/artifacts/comments'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { ArtifactShareError, importArtifactBundle, shareArtifact } from '../share'
import { artifactStandaloneHtml } from '../publish-claude'
import type { ArtifactExportBuilders } from '../export'

const j = (...parts: string[]) => parts.join('')
// Built from parts so the repository holds no key
const AWS_KEY = j('AKIA', 'Z7QW3RTY', 'UIOP4ASD')

let sender: ArtifactWorkspace
let receiver: ArtifactWorkspace
let service: ArtifactService

const policy: ArtifactsPolicyState = DEFAULT_ARTIFACTS_POLICY

beforeEach(() => {
  sender = { id: 'ws-a', rootPath: mkdtempSync(join(tmpdir(), 'art41-a-')) }
  receiver = { id: 'ws-b', rootPath: mkdtempSync(join(tmpdir(), 'art41-b-')) }
  service = new ArtifactService()
})

afterEach(() => {
  rmSync(sender.rootPath, { recursive: true, force: true })
  rmSync(receiver.rootPath, { recursive: true, force: true })
})

async function make(type: ArtifactType, name: string, content: string): Promise<ArtifactConfig> {
  const written = await service.create(sender, { type, name, description: `${name}.`, icon: 'note', content }, { kind: 'agent', facts: { sessionId: 'chat-secret-id', turnId: 'turn-1', projectId: 'proj-1' } })
  return written.config
}

const send = (id: string, extra: { version?: number; includeName?: boolean; includeComments?: boolean } = {}, p = policy) =>
  shareArtifact({ id, ...extra }, { workspace: sender, service, policy: p, senderName: () => 'Asha Rao' })

const open = (base64: string, file = 'Launch plan.nexgile-artifact', extra: { projectId?: string; policy?: ArtifactsPolicyState } = {}) =>
  importArtifactBundle(new Uint8Array(Buffer.from(base64, 'base64')), file, {
    workspace: receiver,
    service,
    policy: extra.policy ?? policy,
    writer: extra.projectId ? { kind: 'user', facts: { sessionId: '', projectId: extra.projectId } } : { kind: 'user' },
  })

describe('Send a copy', () => {
  it('writes the chosen version without session ids, grants or owner; the sender\'s name only when chosen', async () => {
    const config = await make('html', 'Launch status page', '<h1>v1</h1>')
    await service.update(sender, config.id, { base: 1, content: '<h1>v2</h1>' }, { kind: 'user' })
    await service.setCapabilityGrant(sender, config.id, 'db', 'allow')
    expect((await service.get(sender, config.id))?.capabilityGrants?.db).toBeTruthy()

    const current = await send(config.id)
    expect(current.fileName).toBe('Launch status page.nexgile-artifact')
    expect(current.version).toBe(2)
    const files = unzipSync(new Uint8Array(Buffer.from(current.base64, 'base64')))
    const everything = Object.values(files).map(f => strFromU8(f)).join('\n')
    expect(everything).not.toContain('chat-secret-id')
    expect(everything).not.toContain('turn-1')
    expect(everything).not.toContain('capabilityGrants')
    expect(everything).not.toContain('"owner"')
    expect(everything).not.toContain('Asha')
    expect(strFromU8(files.content!)).toBe('<h1>v2</h1>')

    const older = await send(config.id, { version: 1, includeName: true })
    const olderFiles = unzipSync(new Uint8Array(Buffer.from(older.base64, 'base64')))
    expect(strFromU8(olderFiles.content!)).toBe('<h1>v1</h1>')
    expect(JSON.parse(strFromU8(olderFiles['manifest.json']!)).from).toBe('Asha Rao')
    // Every copy carries the same share id
    const record = (bytes: string) => JSON.parse(strFromU8(unzipSync(new Uint8Array(Buffer.from(bytes, 'base64')))['artifact.json']!))
    expect(record(current.base64).shareId).toBe(record(older.base64).shareId)
    expect((await readArtifactConfig(sender.rootPath, config.id)).shareId).toBe(record(current.base64).shareId)
  })

  it('refuses a version holding a key, naming the line and never the key', async () => {
    const written = await createArtifact(sender.rootPath, {
      type: 'doc', name: 'Server notes', description: 'Setup.', icon: 'note',
      content: `# Server\n\nKey: ${AWS_KEY}\n`,
      provenance: { sessionId: 's', turnId: 't', place: 'chat', createdBy: 'agent' },
      owner: { kind: 'session', sessionId: 's' }, origin: 'local', author: 'agent',
    })
    const error = await send(written.config.id).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ArtifactShareError)
    expect((error as ArtifactShareError).code).toBe('secret')
    expect((error as Error).message).toContain('line 3')
    expect((error as Error).message).toContain('cannot be sent')
    expect((error as Error).message).not.toContain(AWS_KEY)
  })

  it('is refused when the organisation turned exports off, or lists formats without this one', async () => {
    const config = await make('doc', 'Launch plan', '# Plan')
    await expect(send(config.id, {}, { ...policy, exportEnabled: false })).rejects.toThrow('exports off')
    await expect(send(config.id, {}, { ...policy, exportFormats: ['pdf'] })).rejects.toThrow('does not allow sending copies')
    expect((await send(config.id, {}, { ...policy, exportFormats: ['pdf', 'nexgile-artifact'] })).version).toBe(1)
  })

  it('carries comments only when chosen, and never who they were sent to', async () => {
    const config = await make('doc', 'Launch plan', '# Plan\n\nShip it.')
    await service.addComment(sender, config.id, { version: 1, text: 'Add a date', target: { kind: 'whole' } } as never)
    const without = unzipSync(new Uint8Array(Buffer.from((await send(config.id)).base64, 'base64')))
    expect(JSON.parse(strFromU8(without['artifact.json']!)).comments).toBeUndefined()
    const withComments = unzipSync(new Uint8Array(Buffer.from((await send(config.id, { includeComments: true })).base64, 'base64')))
    const comments = JSON.parse(strFromU8(withComments['artifact.json']!)).comments
    expect(comments).toHaveLength(1)
    expect(comments[0].text).toBe('Add a date')
    expect(comments[0].sentTo).toBeUndefined()
  })
})

describe('opening a copy', () => {
  it('lands under Shared with you, read as data by agents, with no grants; a newer copy adds a version; the same copy changes nothing', async () => {
    const config = await make('html', 'Launch status page', '<h1>v1</h1>')
    await service.setCapabilityGrant(sender, config.id, 'db', 'allow')
    const first = await send(config.id, { includeName: true })

    const opened = await open(first.base64)
    expect(opened.status).toBe('created')
    expect(opened.config.origin).toBe('imported')
    expect(opened.config.importedFrom).toBe('Asha Rao')
    expect(opened.config.shared).toMatchObject({ version: 1, from: 'Asha Rao', file: 'Launch plan.nexgile-artifact' })
    expect(opened.config.capabilityGrants).toBeUndefined()
    expect(opened.config.owner).toEqual({ kind: 'user' })
    expect(opened.config.provenance.sessionId).toBe('')
    expect(untrustedReadReason(opened.config, { author: 'user' }, { sessionId: 'any' })).toBe('imported')
    expect((await service.getVersion(receiver, opened.config.id) as { content: string }).content).toBe('<h1>v1</h1>')

    // The same copy again: nothing new
    const again = await open(first.base64)
    expect(again.status).toBe('unchanged')
    expect(again.config.id).toBe(opened.config.id)

    // A newer copy: the next version of the same artifact
    await service.update(sender, config.id, { base: 1, content: '<h1>v2</h1>' }, { kind: 'user' })
    const newer = await open((await send(config.id)).base64)
    expect(newer.status).toBe('updated')
    expect(newer.config.id).toBe(opened.config.id)
    expect(newer.version).toBe(2)
    expect((await listArtifactVersions(receiver.rootPath, opened.config.id)).map(v => v.n)).toEqual([1, 2])
    expect((await service.list(receiver)).filter(a => a.origin === 'imported')).toHaveLength(1)

    // An older copy after the newer one changes nothing
    expect((await open((await send(config.id, { version: 1 })).base64)).status).toBe('unchanged')
  })

  it('keeps comments that came with the file as notes, never held or sent', async () => {
    const config = await make('doc', 'Launch plan', '# Plan\n\nShip it.')
    await service.addComment(sender, config.id, { version: 1, text: 'Add a date', target: { kind: 'whole' } } as never)
    const opened = await open((await send(config.id, { includeComments: true })).base64)
    const comments = artifactCommentsOf(opened.config)
    expect(comments).toHaveLength(1)
    expect(artifactCommentStatus(comments[0]!)).toBe('left-open')
    expect(comments[0]!.sentTo).toBeUndefined()
  })

  it('opens into a project when dropped on its Artifacts tab', async () => {
    const config = await make('doc', 'Launch plan', '# Plan')
    const opened = await open((await send(config.id)).base64, 'Launch plan.nexgile-artifact', { projectId: 'proj-9' })
    expect(opened.config.provenance.projectId).toBe('proj-9')
  })

  it('carries a data artifact\'s series', async () => {
    const config = await make('data', 'Signup trend board', JSON.stringify({ title: 'Signups', tiles: [{ kind: 'kpi', label: 'Signups', series: 'signups' }] }))
    const dir = artifactPaths(sender.rootPath, config.id).data
    mkdirSync(dir, { recursive: true })
    writeFileSync(join(dir, 'snapshot.json'), JSON.stringify({ series: { signups: [{ t: 1, v: 5 }] }, other: 'not sent' }))
    const opened = await open((await send(config.id)).base64)
    const snapshot = JSON.parse(readFileSync(join(artifactPaths(receiver.rootPath, opened.config.id).data, 'snapshot.json'), 'utf8'))
    expect(snapshot).toEqual({ series: { signups: [{ t: 1, v: 5 }] } })
  })

  it("#550: never carries the rows a page keeps, and the copy says how many stayed with the sender", async () => {
    const tracker = await make('html', 'Chore tracker', '<!doctype html><html><head><meta name="nexgile-capabilities" content="db"></head><body><ul id="list"></ul></body></html>')
    await service.writeRows(sender, tracker.id, [
      { op: 'set', collection: 'chores', id: 'c1', data: { title: 'Water plants' } },
      { op: 'set', collection: 'chores', id: 'c2', data: { title: 'Call mum' } },
      { op: 'set', collection: 'notes', id: 'n1', data: { text: 'Private note' } },
    ], 'user')
    const file = await send(tracker.id)
    const files = unzipSync(new Uint8Array(Buffer.from(file.base64, 'base64')))
    const everything = Object.values(files).map(f => strFromU8(f)).join('\n')
    expect(everything).not.toContain('Water plants')
    expect(everything).not.toContain('Private note')
    expect(JSON.parse(strFromU8(files['artifact.json']!)).rowsLeftOut).toBe(3)

    const opened = await open(file.base64)
    expect(opened.config.shared?.rowsLeftOut).toBe(3)
    expect((await service.readRows(receiver, opened.config.id)).collections).toEqual([])

    // A newer copy after the sender deleted their rows: the copy no longer says any stayed behind
    await service.writeRows(sender, tracker.id, [
      { op: 'delete', collection: 'chores', id: 'c1' },
      { op: 'delete', collection: 'chores', id: 'c2' },
      { op: 'delete', collection: 'notes', id: 'n1' },
    ], 'user')
    await service.update(sender, tracker.id, { base: 1, content: '<!doctype html><html><head><meta name="nexgile-capabilities" content="db"></head><body><ol id="list"></ol></body></html>' }, { kind: 'user' })
    const newer = await open((await send(tracker.id)).base64)
    expect(newer.status).toBe('updated')
    expect(newer.config.shared?.rowsLeftOut).toBeUndefined()

    // Rows beside a page that declares no db are never read by it, so none are counted
    const plain = await make('html', 'Launch status page', '<h1>v1</h1>')
    await service.writeRows(sender, plain.id, [{ op: 'set', collection: 'x', id: 'a', data: { v: 1 } }], 'agent')
    const plainCopy = await send(plain.id)
    expect(JSON.parse(strFromU8(unzipSync(new Uint8Array(Buffer.from(plainCopy.base64, 'base64')))['artifact.json']!)).rowsLeftOut).toBeUndefined()
    expect((await open(plainCopy.base64, 'Status.nexgile-artifact')).config.shared?.rowsLeftOut).toBeUndefined()
  })

  it('is refused when the type is turned off, and a damaged file says so', async () => {
    const config = await make('html', 'Launch status page', '<h1>v1</h1>')
    const file = await send(config.id)
    await expect(open(file.base64, 'x.nexgile-artifact', { policy: resolveArtifactsPolicy({ enabled: true, autoCreate: true, capabilities: true, typesOff: ['html'] }) })).rejects.toThrow('Types allowed')
    await expect(open(Buffer.from('not a zip').toString('base64'))).rejects.toThrow('not a shared artifact file')
  })
})

describe('Publish to Claude: one standalone page per type', () => {
  const PNG = Uint8Array.from(Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==', 'base64'))
  const builders: ArtifactExportBuilders = {
    offlineHtml: async () => '<!doctype html><html><body>offline page</body></html>',
    visual: async (request) => request.format === 'png'
      ? [1, 2].map((n) => ({ name: `${request.name} ${n}.png`, bytes: PNG, mime: 'image/png' }))
      : [{ name: `${request.name}.svg`, bytes: new TextEncoder().encode('<svg viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'), mime: 'image/svg+xml' }],
  }
  const page = async (type: ArtifactType, content: string) => {
    const config = await make(type, `Sample ${type} page`, content)
    return artifactStandaloneHtml({ workspace: sender, service, builders }, config, 1, content)
  }

  it('html: the offline page; doc: the document', async () => {
    expect(await page('html', '<h1>x</h1>')).toContain('offline page')
    const doc = await page('doc', '# Launch plan\n\nShip it.')
    expect(doc).toContain('<h1')
    expect(doc).toContain('Ship it.')
  })

  it('svg and mermaid: the drawing; slides: each slide as a picture', async () => {
    expect(await page('svg', '<svg viewBox="0 0 4 4"><circle r="2"/></svg>')).toContain('<circle')
    expect(await page('mermaid', 'graph TD; A-->B')).toContain('<rect width="10"')
    const slides = await page('slides', JSON.stringify({ slides: [{ title: 'One' }, { title: 'Two' }] }))
    expect(slides.match(/<img src="data:image\/png;base64,/g)).toHaveLength(2)
    expect(slides).toContain('Slide 2 of 2')
  })

  it('data: KPIs as text, charts drawn, tables as tables; nothing loaded from outside', async () => {
    const html = await page('data', readFileSync(join(import.meta.dir, '..', '..', '..', '..', '..', 'apps', 'electron', 'e2e', 'fixtures', 'artifacts', 'data.json'), 'utf8'))
    expect(html).toContain('class="kpi"')
    expect(html).toContain('<svg')
    expect(html).toContain('<td>#102</td>')
    expect(html).toContain('Median build')
    expect(html).not.toMatch(/<script[^>]+src=|<link[^>]+href="https?:/)
  })

  it('refuses the types it does not draw', async () => {
    const config = await make('code', 'Paginate helper code', 'export {}')
    await expect(artifactStandaloneHtml({ workspace: sender, service, builders }, config, 1, 'export {}')).rejects.toThrow('cannot be published')
  })
})
