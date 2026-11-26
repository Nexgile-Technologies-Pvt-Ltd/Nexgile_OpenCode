/**
 * ART-49 (#282): Ask to change a part. update_artifact in the session asked to change a selected
 * part refuses a version that changes anything outside it, through the real registry handlers and
 * store, and lets one inside it through.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { locateSelection, type ArtifactSelection } from '@nexgile/shared/artifacts/selection'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { buildArtifactToolCallbacks } from '../tool-callbacks'
import type { ArtifactSessionFacts } from '../provenance'
import {
  SELECTION_GUARD_TTL_MS,
  clearSelectionGuards,
  releaseSelectionGuardUnless,
  selectionGuardFor,
  setSelectionGuard,
} from '../selection-guards'

let workspace: ArtifactWorkspace
let service: ArtifactService
const registry = getSessionToolRegistry()
const chat: ArtifactSessionFacts = { sessionId: 'chat-1', turnId: 'msg-1' }

function ctxFor(facts: ArtifactSessionFacts): SessionToolContext {
  const artifacts = buildArtifactToolCallbacks({
    workspace,
    facts: () => facts,
    workingDirectory: () => workspace.rootPath,
    isAttended: () => true,
    confirm: async () => true,
    service,
  })
  return { artifacts } as unknown as SessionToolContext
}

async function call(ctx: SessionToolContext, tool: string, args: Record<string, unknown>) {
  const def = registry.get(tool)
  if (!def?.handler) throw new Error(`no handler for ${tool}`)
  const result = await def.handler(ctx, args as never)
  const text = result.content.map((c) => ('text' in c ? c.text : '')).join('')
  return { isError: !!result.isError, text }
}

/** Made for an earlier message: Ask to change is the person's next one (`chat`'s turn). */
async function create(type: string, content: string): Promise<string> {
  const result = await call(ctxFor({ ...chat, turnId: 'msg-0' }), 'create_artifact', { type, name: `Sample ${type}`, description: 'A sample.', icon: 'doc', content })
  expect(result.isError).toBe(false)
  return (JSON.parse(result.text) as { id: string }).id
}

/** The guard Ask to change sets: located in the current version, held for `sessionId`. */
async function hold(id: string, selection: ArtifactSelection, sessionId = chat.sessionId): Promise<string> {
  const version = await service.getVersion(workspace, id)
  if ('error' in version) throw new Error('unreadable')
  const located = locateSelection(version.config.type, version.content, selection)
  if (!located.ok) throw new Error(located.error)
  return setSelectionGuard({ sessionId, workspaceRootPath: workspace.rootPath, artifactId: id, version: version.version.n, guard: located.located.guard, where: located.located.where })
}

async function content(id: string, n?: number): Promise<string> {
  const version = await service.getVersion(workspace, id, n)
  if ('error' in version) throw new Error('unreadable')
  return version.content
}

const DOC = '# Release notes\n\n## Introduction\n\nThis release brings faster sync.\n\n## Setup\n\nInstall the app, then sign in.\n'

beforeEach(() => {
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-selection-')) }
  service = new ArtifactService()
  clearSelectionGuards()
})

afterEach(() => {
  clearSelectionGuards()
  rmSync(workspace.rootPath, { recursive: true, force: true })
})

describe('update_artifact under a selected heading', () => {
  it('changes only that heading in v2, and the diff of v1 and v2 is that heading', async () => {
    const id = await create('doc', DOC)
    await hold(id, { kind: 'text', text: 'Introduction', occurrence: 0 })
    const ctx = ctxFor(chat)
    const ok = await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: '## Introduction', new: '## What is new' }], changeNote: 'Reworded the heading' })
    expect(ok.isError).toBe(false)
    expect(JSON.parse(ok.text).version).toBe(2)
    const v1 = (await content(id, 1)).split('\n')
    const v2 = (await content(id, 2)).split('\n')
    const changed = v1.map((line, i) => (line === v2[i] ? null : [line, v2[i]])).filter(Boolean)
    expect(changed).toEqual([['## Introduction', '## What is new']])
  })

  it('refuses an edit touching a paragraph outside the selection, and writes nothing', async () => {
    const id = await create('doc', DOC)
    await hold(id, { kind: 'text', text: 'Introduction' })
    const ctx = ctxFor(chat)
    const refused = await call(ctx, 'update_artifact', {
      id,
      base: 1,
      edits: [{ old: '## Introduction', new: '## What is new' }, { old: 'Install the app', new: 'Download the app' }],
      changeNote: 'Two changes',
    })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('The person asked to change only part of "Sample doc" (line 3)')
    expect(refused.text).toContain('it changes line 9, after the selected part')
    expect(refused.text).toContain('Nothing was written.')
    expect((await service.get(workspace, id))?.currentVersion).toBe(1)
    // A whole rewrite that changes another paragraph is refused the same way
    const rewrite = await call(ctx, 'update_artifact', { id, base: 1, content: DOC.replace('faster', 'quicker'), changeNote: 'Rewrite' })
    expect(rewrite.isError).toBe(true)
    expect(rewrite.text).toContain('after the selected part')
  })

  it('holds a second edit of the same request to the same part, on the new version', async () => {
    const id = await create('doc', DOC)
    await hold(id, { kind: 'text', text: 'Introduction' })
    const ctx = ctxFor(chat)
    expect((await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: 'Introduction', new: 'What is new' }], changeNote: 'a' })).isError).toBe(false)
    // The request's second write folds into version 2 (one message, one version) and is held all the same
    expect((await call(ctx, 'update_artifact', { id, base: 2, edits: [{ old: 'What is new', new: 'What is new in 2.0' }], changeNote: 'b' })).isError).toBe(false)
    expect((await service.get(workspace, id))?.currentVersion).toBe(2)
    const outside = await call(ctx, 'update_artifact', { id, base: 2, edits: [{ old: 'sign in', new: 'log in' }], changeNote: 'c' })
    expect(outside.isError).toBe(true)
    expect(await content(id)).toContain('## What is new in 2.0\n')
  })

  it('holds only the session that was asked, and only that artifact', async () => {
    const id = await create('doc', DOC)
    const other = await create('doc', DOC)
    await hold(id, { kind: 'text', text: 'Introduction' })
    expect((await call(ctxFor(chat), 'update_artifact', { id: other, base: 1, edits: [{ old: 'Install', new: 'Get' }], changeNote: 'x' })).isError).toBe(false)
  })

  it('lets the session change anything again after the person writes something else', async () => {
    const id = await create('doc', DOC)
    const guardId = await hold(id, { kind: 'text', text: 'Introduction' })
    releaseSelectionGuardUnless(chat.sessionId, guardId)
    expect(selectionGuardFor(chat.sessionId, workspace.rootPath, id)).not.toBeNull()
    releaseSelectionGuardUnless(chat.sessionId, undefined)
    expect(selectionGuardFor(chat.sessionId, workspace.rootPath, id)).toBeNull()
    expect((await call(ctxFor(chat), 'update_artifact', { id, base: 1, edits: [{ old: 'Install', new: 'Get' }], changeNote: 'x' })).isError).toBe(false)
  })

  it('expires, and a coordinator guard holds through other messages until its own time', async () => {
    const id = await create('doc', DOC)
    const now = Date.now()
    setSelectionGuard({ sessionId: 's', workspaceRootPath: workspace.rootPath, artifactId: id, version: 1, guard: { kind: 'range', start: 0, end: 1 }, where: 'line 1' }, now)
    expect(selectionGuardFor('s', workspace.rootPath, id, now + SELECTION_GUARD_TTL_MS - 1)).not.toBeNull()
    expect(selectionGuardFor('s', workspace.rootPath, id, now + SELECTION_GUARD_TTL_MS + 1)).toBeNull()
    setSelectionGuard({ sessionId: 'c', workspaceRootPath: workspace.rootPath, artifactId: id, version: 1, guard: { kind: 'range', start: 0, end: 1 }, where: 'line 1', holdsThroughMessages: true, ttlMs: 1000 }, now)
    releaseSelectionGuardUnless('c', undefined)
    expect(selectionGuardFor('c', workspace.rootPath, id, now + 500)).not.toBeNull()
    expect(selectionGuardFor('c', workspace.rootPath, id, now + 1500)).toBeNull()
  })

  it('refuses a base newer than the selection (the artifact changed since the person selected)', async () => {
    const id = await create('doc', DOC)
    await hold(id, { kind: 'text', text: 'Introduction' })
    // The person edits it meanwhile (v2)
    await service.update(workspace, id, { base: 1, content: DOC.replace('sign in', 'log in') }, { kind: 'user' })
    const refused = await call(ctxFor(chat), 'update_artifact', { id, base: 2, edits: [{ old: 'Introduction', new: 'New' }], changeNote: 'x' })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('it has changed since (version 2)')
  })
})

describe('a deck, a sheet and a design', () => {
  const DECK = JSON.stringify({
    title: 'Q3',
    slides: [
      { id: 's1', layout: 'title', title: 'Q3 review' },
      { id: 's2', layout: 'bullets', title: 'Roadmap', bullets: ['Ship sync'] },
      { id: 's3', layout: 'bullets', title: 'Roadmap', bullets: ['Hire'] },
    ],
  }, null, 2)

  it("applies a change to slide 2's title to slide 2 only", async () => {
    const id = await create('slides', DECK)
    await hold(id, { kind: 'slide', slideId: 's2', field: 'title' })
    const ctx = ctxFor(chat)
    // "Roadmap" is on two slides: the whole-deck rewrite that changes both is refused
    const both = await call(ctx, 'update_artifact', { id, base: 1, content: DECK.replaceAll('"Roadmap"', '"Q1 roadmap"'), changeNote: 'x' })
    expect(both.isError).toBe(true)
    expect(both.text).toContain('it changes slide 3 ("s3")')
    const spec = JSON.parse(DECK)
    spec.slides[1].title = 'Q1 roadmap'
    const ok = await call(ctx, 'update_artifact', { id, base: 1, content: JSON.stringify(spec, null, 2), changeNote: 'Slide 2 title' })
    expect(ok.isError).toBe(false)
    const saved = JSON.parse(await content(id))
    expect(saved.slides.map((s: { title: string }) => s.title)).toEqual(['Q3 review', 'Q1 roadmap', 'Roadmap'])
  })

  it('holds cell edits of a sheet to the selected range', async () => {
    const id = await create('sheet', JSON.stringify({ sheets: [{ name: 'Budget', cells: { A1: { v: 'Rent' }, B1: { v: 1000 }, B2: { v: 5 } } }] }))
    await hold(id, { kind: 'cells', range: 'B1' })
    const ctx = ctxFor(chat)
    expect((await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: 'cells.B2', new: '6' }], changeNote: 'x' })).isError).toBe(true)
    expect((await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: 'cells.B1', new: '1200' }], changeNote: 'y' })).isError).toBe(false)
  })

  it('holds frame edits of a design to the selected frame', async () => {
    const id = await create('design', JSON.stringify({ title: 'Posts', frames: [
      { id: 'post-1', preset: 'social-square', elements: [{ type: 'text', name: 'headline', text: 'One', x: 10, y: 10, w: 300, h: 80 }] },
      { id: 'post-2', preset: 'social-square', elements: [{ type: 'text', name: 'headline', text: 'Two', x: 10, y: 10, w: 300, h: 80 }] },
    ] }))
    await hold(id, { kind: 'frame', frameId: 'post-2' })
    const ctx = ctxFor(chat)
    const refused = await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: 'frames.post-1.elements[name=headline].text', new: 'Uno' }], changeNote: 'x' })
    expect(refused.isError).toBe(true)
    expect(refused.text).toContain('it changes frame 1 ("post-1")')
    const ok = await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: 'frames.post-2.elements[name=headline].text', new: 'Dos' }], changeNote: 'y' })
    expect(ok.isError).toBe(false)
  })
})
