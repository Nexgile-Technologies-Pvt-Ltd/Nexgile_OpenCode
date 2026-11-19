/**
 * ART-08 (#241): a session's artifact callbacks, the way both backends' tools reach the one
 * artifact service. Provenance is the session's, whatever the tool input says.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArtifactChangedEvent } from '@nexgile/core/types'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import type { ArtifactSessionFacts } from '../provenance'
import { artifactSessionFacts } from '../session-facts'
import { buildArtifactsToolCallbacks } from '../tool-callbacks'

let root: string
let workspace: ArtifactWorkspace
let service: ArtifactService
let pushed: Array<{ workspaceId: string; event: ArtifactChangedEvent }>

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), 'artifact-callbacks-'))
  workspace = { id: 'ws-1', rootPath: root }
  service = new ArtifactService()
  pushed = []
  service.onChanged((workspaceId, event) => pushed.push({ workspaceId, event }))
})

afterEach(() => {
  rmSync(root, { recursive: true, force: true })
})

const doc = (name: string) => ({ type: 'doc' as const, name, description: 'One sentence about it.', icon: 'note', content: `# ${name}\n` })

describe("a session's artifact callbacks", () => {
  it("a thread's artifact records its thread and project, whatever the input says", async () => {
    const facts: ArtifactSessionFacts = { sessionId: 'thread-sess', turnId: 'u1', projectId: 'p1', thread: { projectId: 'p1', threadId: 'thr_7' } }
    const callbacks = buildArtifactsToolCallbacks({ service, workspace, facts: () => facts })
    // Fields a model might add to name another place are not part of the input and change nothing
    const input = { ...doc('Health endpoint notes'), projectId: 'p-other', threadId: 'thr_other', sessionId: 'someone-else', provenance: { place: 'chat' } }
    const created = await callbacks.createArtifact(input)
    expect(created.ok).toBe(true)
    if (!created.ok) return
    expect(created.artifact).toMatchObject({ projectId: 'p1', threadId: 'thr_7', sessionId: 'thread-sess' })
    const config = await service.get(workspace, created.artifact.id)
    expect(config?.provenance).toMatchObject({ place: 'thread', projectId: 'p1', threadId: 'thr_7', sessionId: 'thread-sess', turnId: 'u1', createdBy: 'agent' })
    expect(config?.owner).toEqual({ kind: 'thread', projectId: 'p1', threadId: 'thr_7', sessionId: 'thread-sess' })
    // The tools' writes reach the windows through the same push as the app's
    expect(pushed).toEqual([{ workspaceId: 'ws-1', event: expect.objectContaining({ id: created.artifact.id, version: 1, change: 'created' }) }])
  })

  it('an update records the turn at that moment; a stale base hands back the current version', async () => {
    const facts: ArtifactSessionFacts = { sessionId: 'chat-1', turnId: 'u1' }
    const callbacks = buildArtifactsToolCallbacks({ service, workspace, facts: () => facts })
    const created = await callbacks.createArtifact({ ...doc('Status page'), content: 'GET /health returns 200.\n' })
    if (!created.ok) throw new Error(created.message)

    facts.turnId = 'u2'
    const updated = await callbacks.updateArtifact({ id: created.artifact.id, base: 1, edits: [{ old: '200', new: '200 OK' }], changeNote: 'Exact status' })
    expect(updated).toMatchObject({ ok: true, version: 2 })
    expect(await callbacks.readArtifact(created.artifact.id)).toMatchObject({ version: 2, content: 'GET /health returns 200 OK.\n', changeNote: 'Exact status' })
    expect((await callbacks.readArtifact(created.artifact.id, 1))?.content).toBe('GET /health returns 200.\n')
    const versions = await service.listVersions(workspace, created.artifact.id)
    expect(versions[1]).toMatchObject({ author: 'agent', sessionId: 'chat-1', turnId: 'u2' })

    const stale = await callbacks.updateArtifact({ id: created.artifact.id, base: 1, content: 'older idea\n' })
    expect(stale).toMatchObject({ ok: false, problem: 'stale_base', currentVersion: 2, currentContent: 'GET /health returns 200 OK.\n' })
    expect((await service.get(workspace, created.artifact.id))?.currentVersion).toBe(2)
  })

  it('of two writes on the same base at once, one is written and the other refused', async () => {
    const a = buildArtifactsToolCallbacks({ service, workspace, facts: () => ({ sessionId: 'a', turnId: 't' }) })
    const b = buildArtifactsToolCallbacks({ service, workspace, facts: () => ({ sessionId: 'b', turnId: 't' }) })
    const created = await a.createArtifact(doc('Shared plan'))
    if (!created.ok) throw new Error(created.message)
    const results = await Promise.all([
      a.updateArtifact({ id: created.artifact.id, base: 1, content: 'from a\n' }),
      b.updateArtifact({ id: created.artifact.id, base: 1, content: 'from b\n' }),
    ])
    expect(results.filter(r => r.ok)).toHaveLength(1)
    expect(results.filter(r => !r.ok)).toMatchObject([{ problem: 'stale_base', currentVersion: 2 }])
  })

  it('refusals come back as results, not throws; an unknown id reads as null', async () => {
    const callbacks = buildArtifactsToolCallbacks({ service, workspace, facts: () => ({ sessionId: 's' }) })
    expect(await callbacks.createArtifact({ ...doc('x'), name: 'x' })).toMatchObject({ ok: false, problem: 'invalid' })
    expect(await callbacks.updateArtifact({ id: 'no-such-thing-1234', base: 1, content: 'x' })).toMatchObject({ ok: false, problem: 'not_found' })
    expect(await callbacks.updateArtifact({ id: '../x', base: 1, content: 'x' })).toMatchObject({ ok: false, problem: 'bad_id' })
    expect(await callbacks.readArtifact('no-such-thing-1234')).toBeNull()
    await expect(callbacks.readArtifact('../x')).rejects.toThrow('is not an artifact id')
  })

  it('list: a project session sees its project by default; session and workspace scopes on request', async () => {
    const make = (sessionId: string, projectId: string | undefined, name: string) =>
      buildArtifactsToolCallbacks({ service, workspace, facts: () => ({ sessionId, ...(projectId ? { projectId } : {}) }) }).createArtifact(doc(name))
    await make('mine', 'p1', 'Launch plan')
    await make('other', 'p1', 'Pricing table')
    await make('other', 'p2', 'Team roster')

    const inProject = buildArtifactsToolCallbacks({ service, workspace, facts: () => ({ sessionId: 'mine', projectId: 'p1' }) })
    expect((await inProject.listArtifacts()).map(a => a.name).sort()).toEqual(['Launch plan', 'Pricing table'])
    expect((await inProject.listArtifacts({ scope: 'session' })).map(a => a.name)).toEqual(['Launch plan'])
    expect(await inProject.listArtifacts({ scope: 'workspace' })).toHaveLength(3)
    expect((await inProject.listArtifacts({ query: 'pricing' })).map(a => a.name)).toEqual(['Pricing table'])

    const plain = buildArtifactsToolCallbacks({ service, workspace, facts: () => ({ sessionId: 'mine' }) })
    expect(await plain.listArtifacts()).toHaveLength(3)
    expect((await plain.listArtifacts({ scope: 'project' })).map(a => a.name)).toEqual(['Launch plan'])

    // A thread lists its project's artifacts by default
    const thread = buildArtifactsToolCallbacks({ service, workspace, facts: () => ({ sessionId: 'thr-s', thread: { projectId: 'p2', threadId: 'thr_1' } }) })
    expect((await thread.listArtifacts()).map(a => a.name)).toEqual(['Team roster'])
  })

  it("the session's facts are read at each call", async () => {
    const managed: { id: string; projectId?: string; messages: Array<{ id: string; role: string }> } = { id: 'chat-9', messages: [{ id: 'u1', role: 'user' }] }
    const callbacks = buildArtifactsToolCallbacks({ service, workspace, facts: () => artifactSessionFacts(managed) })
    const first = await callbacks.createArtifact(doc('Before the move'))
    managed.projectId = 'p5'
    managed.messages.push({ id: 'a1', role: 'assistant' }, { id: 'u2', role: 'user' })
    const second = await callbacks.createArtifact(doc('After the move'))
    if (!first.ok || !second.ok) throw new Error('not written')
    expect((await service.get(workspace, first.artifact.id))?.provenance).toMatchObject({ place: 'chat', turnId: 'u1' })
    expect((await service.get(workspace, first.artifact.id))?.provenance.projectId).toBeUndefined()
    expect((await service.get(workspace, second.artifact.id))?.provenance).toMatchObject({ place: 'chat', projectId: 'p5', turnId: 'u2' })
  })
})
