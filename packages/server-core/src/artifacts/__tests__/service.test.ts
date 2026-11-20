/**
 * ART-08 (#241): the artifact service: the per-artifact queue, provenance
 * resolution for each place, list filters, id validation and the push.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArtifactChangedEvent } from '@nexgile/core/types'
import { ArtifactStaleError } from '@nexgile/shared/artifacts/store'
import { setThreadReportCallbacks } from '@nexgile/shared/agent'
import { ArtifactService, duplicateName, filterArtifacts, type ArtifactWorkspace } from '../service'
import { artifactPromptPlace, resolveArtifactProvenance, type ArtifactSessionFacts } from '../provenance'
import { artifactSessionFacts, currentTurnId } from '../session-facts'

let workspace: ArtifactWorkspace
let service: ArtifactService
let events: Array<{ workspaceId: string; event: ArtifactChangedEvent }>

const chat: ArtifactSessionFacts = { sessionId: 'chat-1', turnId: 'msg-1' }
const doc = { type: 'doc' as const, name: 'Launch plan', description: 'A plan for the launch.', icon: 'rocket', content: '# Plan' }

beforeEach(() => {
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-service-')) }
  service = new ArtifactService()
  events = []
  service.onChanged((workspaceId, event) => events.push({ workspaceId, event }))
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
})

describe('provenance', () => {
  it('a plain chat records place chat, the session and the turn', () => {
    expect(resolveArtifactProvenance({ sessionId: 's', turnId: 't', modeSlug: 'ask' })).toEqual({
      provenance: { sessionId: 's', turnId: 't', mode: 'ask', createdBy: 'agent', place: 'chat' },
      owner: { kind: 'session', sessionId: 's' },
    })
  })

  it('a chat bound to a project records the project', () => {
    expect(resolveArtifactProvenance({ sessionId: 's', projectId: 'p1' }).provenance).toMatchObject({ place: 'chat', projectId: 'p1' })
  })

  it('a project chat (coordinator) records the project and the coordinator owns it', () => {
    const { provenance, owner } = resolveArtifactProvenance({ sessionId: 'c', projectId: 'p1', coordinatorOf: 'p1' })
    expect(provenance).toMatchObject({ place: 'project-chat', projectId: 'p1' })
    expect(owner).toEqual({ kind: 'coordinator', projectId: 'p1', sessionId: 'c' })
  })

  it('a thread records its project and thread, and owns it', () => {
    const { provenance, owner } = resolveArtifactProvenance({ sessionId: 'th', projectId: 'other', thread: { projectId: 'p1', threadId: 't9' } })
    expect(provenance).toMatchObject({ place: 'thread', projectId: 'p1', threadId: 't9' })
    expect(owner).toEqual({ kind: 'thread', projectId: 'p1', threadId: 't9', sessionId: 'th' })
  })

  it("a thread a project's scheduled task started is a scheduled run, still owned by its thread", () => {
    const facts: ArtifactSessionFacts = { sessionId: 'th', thread: { projectId: 'p1', threadId: 't9', scheduledTaskId: 'weekly' } }
    const { provenance, owner } = resolveArtifactProvenance(facts)
    expect(provenance).toMatchObject({ place: 'scheduled', runId: 'weekly', projectId: 'p1', threadId: 't9' })
    expect(owner).toEqual({ kind: 'thread', projectId: 'p1', threadId: 't9', sessionId: 'th' })
    // Its prompt is still a thread's: it names its artifacts in its report
    expect(artifactPromptPlace(facts)).toBe('thread')
    expect(artifactPromptPlace({ sessionId: 'r', triggeredBy: { automationId: 'daily', event: 'SchedulerTick' } })).toBe('scheduled')
  })

  it('a scheduled run and an automation record their place and run', () => {
    expect(resolveArtifactProvenance({ sessionId: 'r', triggeredBy: { automationId: 'daily', event: 'SchedulerTick' } }).provenance)
      .toMatchObject({ place: 'scheduled', runId: 'daily', sessionId: 'r' })
    expect(resolveArtifactProvenance({ sessionId: 'r', triggeredBy: { automationId: 'on-label', event: 'LabelAdd' } }).provenance)
      .toMatchObject({ place: 'automation', runId: 'on-label' })
  })

  it('reads the facts from the session: thread placement, coordinator mode, the turn', () => {
    setThreadReportCallbacks('thread-session', { report: async () => ({ message: '' }), place: { projectId: 'p1', threadId: 't1' } })
    try {
      const facts = artifactSessionFacts({
        id: 'thread-session',
        projectId: 'p1',
        modeSlug: 'code',
        messages: [{ id: 'u1', role: 'user' }, { id: 'a1', role: 'assistant' }, { id: 'u2', role: 'user' }, { id: 'a2', role: 'assistant' }],
      })
      expect(facts).toMatchObject({ sessionId: 'thread-session', turnId: 'u2', thread: { projectId: 'p1', threadId: 't1' } })
    } finally {
      setThreadReportCallbacks('thread-session', undefined)
    }
    expect(artifactSessionFacts({ id: 'coord', projectId: 'p2', modeSlug: 'coordinator' }).coordinatorOf).toBe('p2')
    expect(currentTurnId({ messages: [] })).toBeUndefined()
  })
})

describe('ArtifactService', () => {
  it('creates with provenance from the session; tool input cannot set it', async () => {
    const facts: ArtifactSessionFacts = { sessionId: 'th', turnId: 'm', projectId: 'p-from-session', thread: { projectId: 'p1', threadId: 't1' } }
    // A stray projectId in the input is not a field the service reads.
    const written = await service.create(workspace, { ...doc, projectId: 'p-from-input' } as typeof doc, { kind: 'agent', facts })
    expect(written.config.provenance).toMatchObject({ place: 'thread', projectId: 'p1', threadId: 't1', sessionId: 'th', turnId: 'm', createdBy: 'agent' })
    expect(events).toEqual([{ workspaceId: 'ws-1', event: { id: written.config.id, version: 1, change: 'created', artifact: written.config } }])
  })

  it('the person creates with no chat: owner user', async () => {
    const written = await service.create(workspace, doc, { kind: 'user' })
    expect(written.config.owner).toEqual({ kind: 'user' })
    expect(written.config.provenance.createdBy).toBe('user')
    expect(written.version.author).toBe('user')
  })

  it('two concurrent updates with the same base: one succeeds, the other gets stale_base', async () => {
    const { config } = await service.create(workspace, doc, { kind: 'agent', facts: chat })
    const other = new ArtifactService()
    const results = await Promise.allSettled([
      service.update(workspace, config.id, { base: 1, content: 'from session A' }, { kind: 'agent', facts: { sessionId: 'a' } }),
      other.update(workspace, config.id, { base: 1, content: 'from session B' }, { kind: 'agent', facts: { sessionId: 'b' } }),
    ])
    expect(results.map((r) => r.status).sort()).toEqual(['fulfilled', 'rejected'])
    const rejected = results.find((r) => r.status === 'rejected') as PromiseRejectedResult
    expect(rejected.reason).toBeInstanceOf(ArtifactStaleError)
    expect(rejected.reason.problem).toBe('stale_base')
  })

  it('pushes updated, renamed, pinned and deleted', async () => {
    const { config } = await service.create(workspace, doc, { kind: 'agent', facts: chat })
    await service.update(workspace, config.id, { base: 1, edits: [{ old: '# Plan', new: '# Short plan' }] }, { kind: 'agent', facts: chat })
    await service.rename(workspace, config.id, 'Short launch plan')
    await service.pin(workspace, config.id, true)
    await service.restoreVersion(workspace, config.id, 1)
    await service.delete(workspace, config.id)
    expect(events.map((e) => [e.event.change, e.event.version])).toEqual([
      ['created', 1],
      ['updated', 2],
      ['renamed', 2],
      ['pinned', 2],
      ['updated', 3],
      ['deleted', 3],
    ])
  })

  it('list filters by project, thread, session, type, origin, pinned and query (name and description)', async () => {
    const a = await service.create(workspace, doc, { kind: 'agent', facts: { sessionId: 's1', projectId: 'p1' } })
    const b = await service.create(workspace, { ...doc, type: 'slides', name: 'Quarterly review deck', description: 'Slides for the board.' }, { kind: 'agent', facts: { sessionId: 's2', thread: { projectId: 'p2', threadId: 't2' } } })
    await service.create(workspace, { ...doc, name: 'Budget sheet', type: 'sheet', description: 'Numbers for the budget.' }, { kind: 'user' })
    await service.pin(workspace, b.config.id, true)

    const ids = async (filters: Parameters<ArtifactService['list']>[1]) => (await service.list(workspace, filters)).map((c) => c.id)
    expect(await ids({ projectId: 'p1' })).toEqual([a.config.id])
    expect(await ids({ projectId: 'p2' })).toEqual([b.config.id])
    expect(await ids({ threadId: 't2' })).toEqual([b.config.id])
    expect(await ids({ sessionId: 's1' })).toEqual([a.config.id])
    expect(await ids({ type: 'slides' })).toEqual([b.config.id])
    expect(await ids({ pinned: true })).toEqual([b.config.id])
    expect(await ids({ query: 'launch' })).toEqual([a.config.id])
    expect(await ids({ query: 'BOARD' })).toEqual([b.config.id])
    expect((await ids({ origin: 'local' })).length).toBe(3)
    expect((await service.list(workspace, { sort: 'name' })).map((c) => c.name)).toEqual(['Budget sheet', 'Launch plan', 'Quarterly review deck'])
  })

  it('rejects a path-like id and an unknown id with a clear error', async () => {
    await expect(service.get(workspace, '../x')).rejects.toThrow('is not an artifact id')
    await expect(service.getVersion(workspace, '../x')).rejects.toMatchObject({ problem: 'bad_id' })
    await expect(service.update(workspace, 'a/b', { base: 1, content: 'x' }, { kind: 'user' })).rejects.toMatchObject({ problem: 'bad_id' })
    expect(await service.get(workspace, 'nothing-here')).toBeNull()
    await expect(service.getVersion(workspace, 'nothing-here')).rejects.toThrow('There is no artifact "nothing-here"')
    await expect(service.delete(workspace, 'nothing-here')).rejects.toMatchObject({ problem: 'not_found' })
  })

  it('getVersion returns unreadable for a version whose files are gone', async () => {
    const { config } = await service.create(workspace, doc, { kind: 'agent', facts: chat })
    await service.update(workspace, config.id, { base: 1, content: 'v2' }, { kind: 'agent', facts: chat })
    rmSync(join(workspace.rootPath, 'artifacts', config.id, 'versions', '0001'), { recursive: true })
    const result = await service.getVersion(workspace, config.id, 1)
    expect(result).toMatchObject({ error: 'unreadable', version: 1 })
    expect(await service.getVersion(workspace, config.id)).toMatchObject({ content: 'v2' })
  })

  it('duplicate copies the current version into a new artifact the person owns', async () => {
    const { config } = await service.create(workspace, doc, { kind: 'agent', facts: chat })
    const copy = await service.duplicate(workspace, config.id)
    expect(copy.id).not.toBe(config.id)
    expect(copy.name).toBe('Launch plan copy')
    expect(copy.owner).toEqual({ kind: 'user' })
    expect(await service.getVersion(workspace, copy.id)).toMatchObject({ content: '# Plan' })
    expect(duplicateName('One two three four')).toBe('One two three four')
  })

  it('filterArtifacts sorts by created', () => {
    const base = { type: 'doc', name: 'A b', description: 'd', icon: 'i', currentVersion: 1, provenance: { sessionId: '', turnId: '', place: 'chat', createdBy: 'user' }, owner: { kind: 'user' }, origin: 'local' } as const
    const list = filterArtifacts([
      { ...base, id: 'a-1', createdAt: '2026-01-01', updatedAt: '2026-03-01' },
      { ...base, id: 'b-1', createdAt: '2026-02-01', updatedAt: '2026-02-01' },
    ], { sort: 'created' })
    expect(list.map((c) => c.id)).toEqual(['b-1', 'a-1'])
  })
})

describe('save from chat (ART-31)', () => {
  const answer = { sessionId: 'chat-1', messageId: 'reply-7' }
  const user = { kind: 'user' as const, facts: { sessionId: 'chat-1', turnId: 'msg-6', thread: { projectId: 'p-1', threadId: 't-1' } } }

  it('the first save makes the artifact with where it came from; a save again is its next version', async () => {
    const first = await service.saveFromChat(workspace, { savedFrom: answer, type: 'doc', name: 'Market summary', content: '# Market summary\n\nText.' }, user)
    expect(first.created).toBe(true)
    expect(first.version).toBe(1)
    expect(first.config.savedFrom).toEqual(answer)
    expect(first.config.provenance).toMatchObject({ sessionId: 'chat-1', turnId: 'msg-6', place: 'thread', threadId: 't-1', createdBy: 'user' })
    expect(first.config.owner).toEqual({ kind: 'thread', projectId: 'p-1', threadId: 't-1', sessionId: 'chat-1' })

    const again = await service.saveFromChat(workspace, { savedFrom: answer, type: 'doc', name: 'Market summary', content: '# Market summary\n\nText.' }, user)
    expect(again.created).toBe(false)
    expect(again.config.id).toBe(first.config.id)
    expect(again.version).toBe(2)
    expect((await service.list(workspace)).length).toBe(1)
    const versions = await service.listVersions(workspace, first.config.id)
    expect(versions.map(v => [v.n, v.author, v.changeNote])).toEqual([
      [1, 'user', 'Saved from an answer in the chat'],
      [2, 'user', 'Saved again from the chat'],
    ])
  })

  it('a block of the same answer is its own artifact; a new name on a save again renames it', async () => {
    const deck = JSON.stringify({ title: 'Q3 review', slides: [{ layout: 'title', title: 'Q3' }] })
    await service.saveFromChat(workspace, { savedFrom: answer, type: 'doc', name: 'Market summary', content: 'Text' }, user)
    const block = await service.saveFromChat(workspace, { savedFrom: { ...answer, block: 'line:3-9' }, type: 'slides', name: 'Q3 review deck', content: deck }, user)
    expect(block.created).toBe(true)
    expect(block.config).toMatchObject({ type: 'slides', icon: 'presentation', savedFrom: { block: 'line:3-9' } })
    const renamed = await service.saveFromChat(workspace, { savedFrom: { ...answer, block: 'line:3-9' }, type: 'slides', name: 'Third quarter deck', content: deck }, user)
    expect(renamed.config.id).toBe(block.config.id)
    expect(renamed.config.name).toBe('Third quarter deck')
    expect(renamed.version).toBe(2)
    expect((await service.list(workspace)).length).toBe(2)
  })
})

describe('listForProject (ART-25)', () => {
  it('lists what the project made and what its threads changed, with the threads; a coordinator artifact under no thread', async () => {
    const { createProject } = await import('@nexgile/shared/projects')
    const { writeThreadsIndex } = await import('@nexgile/shared/threads')
    const project = createProject(workspace.rootPath, { name: 'Market study' })
    const now = '2026-11-19T10:00:00.000Z'
    const thread = (id: string, sessionId: string) => ({ id, title: `Thread ${id}`, task: 't', createdAt: now, sessionId, folder: '/tmp', isolation: 'folder' as const, waitsFor: [], doneWhen: [], labels: [] })
    writeThreadsIndex(workspace.rootPath, project.slug, { version: 1, threads: [thread('thr_a', 'sess-a'), thread('thr_b', 'sess-b')] } as never)

    const made = await service.create(workspace, { ...doc, name: 'Competitor table' }, { kind: 'agent', facts: { sessionId: 'sess-a', thread: { projectId: project.id, threadId: 'thr_a' } } })
    const coordinator = await service.create(workspace, { ...doc, name: 'Project summary' }, { kind: 'agent', facts: { sessionId: 'coord', projectId: project.id, coordinatorOf: project.id } })
    const elsewhere = await service.create(workspace, { ...doc, name: 'Old notes' }, { kind: 'agent', facts: chat })
    await service.create(workspace, { ...doc, name: 'Unrelated note' }, { kind: 'agent', facts: { sessionId: 'other' } })
    // Thread B changes a chat's artifact: it becomes the project's, under thread B
    await service.update(workspace, elsewhere.config.id, { base: 1, content: '# Better' }, { kind: 'agent', facts: { sessionId: 'sess-b', thread: { projectId: project.id, threadId: 'thr_b' } } })

    const entries = await service.listForProject(workspace, project.slug)
    const byName = Object.fromEntries(entries.map(e => [e.artifact.name, e]))
    expect(Object.keys(byName).sort()).toEqual(['Competitor table', 'Old notes', 'Project summary'])
    expect(byName['Competitor table']).toMatchObject({ ownerThreadId: 'thr_a', threadIds: ['thr_a'] })
    expect(byName['Project summary']!.threadIds).toEqual([])
    expect(byName['Old notes']!.threadIds).toEqual(['thr_b'])
    expect(entries[0]!.artifact.id).toBe(elsewhere.config.id)
    // By id too; an unknown project lists nothing
    expect((await service.listForProject(workspace, project.id)).map(e => e.artifact.id).sort()).toEqual([made.config.id, coordinator.config.id, elsewhere.config.id].sort())
    expect(await service.listForProject(workspace, 'no-such-project')).toEqual([])
    // The gallery's list view names the owner thread (ART-27)
    expect(await service.threadTitles(workspace, [project.slug, 'no-such-project'])).toEqual({ [project.id]: { thr_a: 'Thread thr_a', thr_b: 'Thread thr_b' } })
  })
})
