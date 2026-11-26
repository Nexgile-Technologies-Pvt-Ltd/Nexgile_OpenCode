/**
 * ART-33 (#266): slides through the artifact tools: the deck check on create and update, edits
 * that target one slide by its id, and their refusals.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { buildArtifactToolCallbacks, deckCheck } from '../tool-callbacks'

const registry = getSessionToolRegistry()
const chat = { sessionId: 'chat-1', turnId: 'msg-1' }

/** The deck of canvas-outputs.e2e.ts: a title slide, bullets, a chart. */
const DECK = JSON.stringify({
  title: 'Launch plan',
  theme: 'light',
  footer: 'Nexgile',
  slides: [
    { layout: 'title', title: 'Launch plan', subtitle: 'November 2026', notes: 'Open with the customer story.' },
    { title: 'Highlights', bullets: ['Beta signups doubled', 'Two design partners'] },
    { title: 'Signups by week', chart: { chart: 'bar', labels: ['W1', 'W2', 'W3'], series: [{ name: 'Signups', values: [120, 180, 260] }] } },
  ],
}, null, 2)

const FONTS = ['Inter', 'Fraunces', 'Lora', 'Roboto Mono', 'Bebas Neue']
const SIX_FACES = JSON.stringify({
  theme: 'light',
  slides: [
    { layout: 'title', title: 'Fonts', subtitle: 'Too many' },
    { title: 'Faces', elements: FONTS.map((font, i) => ({ type: 'text', x: 100, y: 200 + i * 60, w: 600, h: 50, text: font, fontSize: 24, fontFamily: `${font}, sans-serif` })) },
  ],
})

let workspace: ArtifactWorkspace
let service: ArtifactService
let ctx: SessionToolContext
/** The person's message the chat is answering: a later one makes versions of its own. */
let turnId = 'msg-1'

beforeEach(() => {
  turnId = 'msg-1'
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-slides-')) }
  service = new ArtifactService()
  const artifacts = buildArtifactToolCallbacks({
    workspace,
    facts: () => ({ ...chat, turnId }),
    workingDirectory: () => undefined,
    isAttended: () => true,
    confirm: async () => true,
    service,
    quickstart: async () => 'guide',
  })
  ctx = { artifacts } as unknown as SessionToolContext
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
})

async function call(tool: string, args: Record<string, unknown>) {
  const result = await registry.get(tool)!.handler!(ctx, args as never)
  const text = result.content.map((c) => ('text' in c ? c.text : '')).join('')
  return { isError: !!result.isError, text }
}

const create = async (content: string) =>
  JSON.parse((await call('create_artifact', { type: 'slides', name: 'Launch deck', description: 'The launch plan.', icon: 'slides', content })).text)

async function contentOf(id: string, n: number): Promise<string> {
  const saved = await service.getVersion(workspace, id, n)
  if ('error' in saved) throw new Error('unreadable')
  return saved.content
}

describe('slides through create_artifact and update_artifact (ART-33)', () => {
  it('create returns the deck check of v1', async () => {
    const v1 = await create(DECK)
    expect(v1.version).toBe(1)
    expect(v1.check).toStartWith('Deck check of version 1: 3 slides, no findings (1 font faces')
  })

  it("\"Change slide 2's title\" as a slide edit writes v2 that changes only that slide, with its deck check", async () => {
    const v1 = await create(DECK)
    turnId = 'msg-2'
    const result = await call('update_artifact', { id: v1.id, base: 1, edits: [{ slide: 'slide-2', old: 'Highlights', new: 'What we shipped' }], changeNote: "Slide 2's title" })
    expect(result.isError).toBe(false)
    const v2 = JSON.parse(result.text)
    expect(v2.version).toBe(2)
    expect(v2.check).toStartWith('Deck check of version 2: 3 slides')
    const deck = JSON.parse(await contentOf(v1.id, 2))
    expect(deck.slides[1].title).toBe('What we shipped')
    expect(deck.slides[0]).toEqual(JSON.parse(DECK).slides[0])
    expect(deck.slides[2]).toEqual(JSON.parse(DECK).slides[2])
  })

  it('a slide edit only matches inside its slide: the title slide\'s words are not found in slide 3', async () => {
    const v1 = await create(DECK)
    const miss = await call('update_artifact', { id: v1.id, base: 1, edits: [{ slide: 'slide-3', old: 'Launch plan', new: 'Plan' }], changeNote: 'Retitle' })
    expect(miss.isError).toBe(true)
    expect(miss.text).toContain('The slide edits do not apply')
    const unknown = await call('update_artifact', { id: v1.id, base: 1, edits: [{ slide: 'slide-9', old: 'x', new: 'y' }], changeNote: 'Retitle' })
    expect(unknown.isError).toBe(true)
    expect(unknown.text).toContain('no slide has the id "slide-9"')
    // Nothing was written
    expect((await service.listVersions(workspace, v1.id)).length).toBe(1)
  })

  it('a slide edit on a stale base comes back as stale_base', async () => {
    const v1 = await create(DECK)
    turnId = 'msg-2'
    await call('update_artifact', { id: v1.id, base: 1, edits: [{ old: 'Nexgile', new: 'Nexgile Code' }], changeNote: 'Footer' })
    const stale = await call('update_artifact', { id: v1.id, base: 1, edits: [{ slide: 'slide-2', old: 'Highlights', new: 'Shipped' }], changeNote: 'Title' })
    expect(stale.text).toContain('stale_base')
  })

  it('a deck with 6 font faces gets the faces finding; a plain text edit and a whole rewrite are checked too', async () => {
    const v1 = await create(SIX_FACES)
    expect(v1.check).toContain('[faces')
    expect(v1.check).toContain('The deck uses 6 font faces')
    // The same message's next update is its fix pass, folded into version 1: the finding stays
    const fix = JSON.parse((await call('update_artifact', { id: v1.id, base: 1, edits: [{ old: '"Too many"', new: '"Still too many"' }], changeNote: 'Subtitle' })).text)
    expect(fix.version).toBe(1)
    expect(fix.check).toContain('Deck check of version 1: 1 finding. The version is saved.')
    expect(fix.check).toContain('These findings stay on this fix pass')
    expect(fix.check).not.toContain('fix these in one update')
    // A later message's edit is a version of its own, asked to fix again
    turnId = 'msg-2'
    const v2 = JSON.parse((await call('update_artifact', { id: v1.id, base: 1, edits: [{ old: '"Still too many"', new: '"Far too many"' }], changeNote: 'Subtitle' })).text)
    expect(v2.check).toContain('Deck check of version 2: 1 finding. The version is saved; fix these in one update')
    const v3 = JSON.parse((await call('update_artifact', { id: v1.id, base: 2, content: DECK, changeNote: 'Rewrite' })).text)
    expect(v3.version).toBe(2)
    expect(v3.check).toStartWith('Deck check of version 2: 3 slides, no findings')
  })

  it('a deck written over several updates for one message is one version: the person never sees version 8', async () => {
    const v1 = await create(DECK)
    for (const [index, title] of ['Wins', 'What shipped', 'Shipped this month', 'Highlights of the month'].entries()) {
      const before = index === 0 ? 'Highlights' : ['Wins', 'What shipped', 'Shipped this month'][index - 1]!
      const result = JSON.parse((await call('update_artifact', { id: v1.id, base: 1, edits: [{ slide: 'slide-2', old: before, new: title }], changeNote: `Title ${index}` })).text)
      expect(result.version).toBe(1)
      expect(result.versionNote).toContain('Use base 1 for any further update.')
    }
    const versions = await service.listVersions(workspace, v1.id)
    expect(versions).toHaveLength(1)
    expect(versions[0]!.passes).toBe(4)
    expect(JSON.parse(await contentOf(v1.id, 1)).slides[1].title).toBe('Highlights of the month')
  })

  it('a deck the viewer cannot draw is refused, and nothing is stored', async () => {
    expect(deckCheck('slides', 1, '# Title slide\n\n---\n\n# Second')).toBeNull()
    expect(deckCheck('data', 1, DECK)).toBeNull()
    for (const [content, reason] of [
      ['# Title slide\n\n---\n\n# Second slide', 'The deck is not deck JSON'],
      [JSON.stringify({ title: 'Empty', slides: [] }), 'The deck does not compile'],
      ['   ', 'The slides artifact is empty'],
    ] as const) {
      const result = await call('create_artifact', { type: 'slides', name: 'Bad deck', description: 'A deck.', icon: 'slides', content })
      expect(result.isError).toBe(true)
      expect(result.text).toContain(reason)
      expect(result.text).toContain('Nothing was written.')
    }
  })
})
