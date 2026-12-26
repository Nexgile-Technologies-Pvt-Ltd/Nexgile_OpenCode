/**
 * Edge cases of the Lane A artifact tools (ART-07, -13, -23, -24, -36, -46), as a model or a
 * person can really send them: wrong argument types, empty or odd edits, odd versions, writes
 * racing on one base, deleted artifacts, unusual names, and paths the export and rows refuse.
 * Each one must answer with a clear error and leave the store as it was, never throw.
 */

import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ARTIFACT_LIMITS } from '@nexgile/core/types'
import { getSessionToolRegistry, type SessionToolContext } from '@nexgile/session-tools-core'
import { ArtifactService, type ArtifactWorkspace } from '../service'
import { DEFAULT_ARTIFACTS_POLICY } from '@nexgile/shared/artifacts/policy'
import { buildArtifactToolCallbacks, defaultArtifactQuickstart, type ArtifactToolDeps } from '../tool-callbacks'
import type { ArtifactSessionFacts } from '../provenance'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'

let workspace: ArtifactWorkspace
let service: ArtifactService

const registry = getSessionToolRegistry()
const DOCS_DIR = join(AGENT_RESOURCES_ROOT, 'resources', 'docs')
const chat: ArtifactSessionFacts = { sessionId: 'chat-1', turnId: 'msg-1' }

function ctxFor(facts: ArtifactSessionFacts = chat, overrides: Partial<ArtifactToolDeps> = {}): SessionToolContext {
  const artifacts = buildArtifactToolCallbacks({
    workspace,
    facts: () => facts,
    workingDirectory: () => workspace.rootPath,
    isAttended: () => true,
    confirm: async () => true,
    service,
    quickstart: (type) => defaultArtifactQuickstart(type, DOCS_DIR),
    exportPolicy: () => DEFAULT_ARTIFACTS_POLICY,
    sessionName: () => 'Research',
    ...overrides,
  })
  return { artifacts } as unknown as SessionToolContext
}

/** Calls a tool as the agent would; a throw is reported as such, so a test can say it must not. */
async function call(ctx: SessionToolContext, tool: string, args: Record<string, unknown>) {
  const def = registry.get(tool)
  if (!def?.handler) throw new Error(`no handler for ${tool}`)
  try {
    const result = await def.handler(ctx, args as never)
    const text = result.content.map((c) => ('text' in c ? c.text : '')).join('')
    return { isError: !!result.isError, text, threw: false }
  } catch (error) {
    return { isError: true, text: String(error), threw: true }
  }
}

async function made(ctx: SessionToolContext, content = '# Plan\n\nShip on Friday.\n', name = 'Launch plan') {
  const result = await call(ctx, 'create_artifact', { type: 'doc', name, description: 'The plan.', icon: 'file', content })
  expect(result.isError, result.text).toBe(false)
  return JSON.parse(result.text) as { id: string; version: number }
}

/** The content part of a read_artifact result. */
function contentOf(text: string): string {
  const match = /--- content of version \d+ ---\n([\s\S]*)$/.exec(text)
  if (!match) throw new Error(`no content in: ${text.slice(0, 200)}`)
  return match[1]!
}

const versionsOf = (id: string) => readdirSync(join(workspace.rootPath, 'artifacts', id, 'versions')).sort()

beforeEach(() => {
  workspace = { id: 'ws-1', rootPath: mkdtempSync(join(tmpdir(), 'artifact-edges-')) }
  service = new ArtifactService()
})

afterEach(() => {
  rmSync(workspace.rootPath, { recursive: true, force: true })
})

describe('arguments of the wrong type answer with an error, never a throw', () => {
  it('an id that is a number, null or an object', async () => {
    const ctx = ctxFor()
    for (const tool of ['read_artifact', 'update_artifact', 'delete_artifact', 'write_artifact_data', 'read_rows', 'write_rows', 'export_artifact']) {
      for (const id of [42, null, { id: 'x' }]) {
        const result = await call(ctx, tool, { id, base: 1, content: 'x', changeNote: 'x', ops: [{ op: 'add', collection: 'a', row: {} }], set: { a: 1 }, destination: 'library', format: 'md' })
        expect(result.threw, `${tool} with id ${JSON.stringify(id)}: ${result.text}`).toBe(false)
        expect(result.isError, `${tool} with id ${JSON.stringify(id)}`).toBe(true)
      }
    }
  })

  it('edits that are not a list of { old, new } pairs write nothing', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    for (const edits of ['Ship', { old: 'Ship', new: 'Go' }, [{ old: 7, new: 'x' }], [{ new: 'x' }], [null], [], [{ old: '', new: 'x' }]]) {
      const result = await call(ctx, 'update_artifact', { id, base: 1, edits, changeNote: 'Odd edits' })
      expect(result.threw, `edits ${JSON.stringify(edits)}: ${result.text}`).toBe(false)
      expect(result.isError, `edits ${JSON.stringify(edits)}: ${result.text}`).toBe(true)
    }
    expect(versionsOf(id)).toEqual(['0001'])
  })

  it('content that is not text is refused on create and on update', async () => {
    const ctx = ctxFor()
    for (const content of [42, { text: 'x' }, ['a'], null]) {
      const result = await call(ctx, 'create_artifact', { type: 'doc', name: 'Odd', description: 'Odd.', icon: 'file', content })
      expect(result.threw, `content ${JSON.stringify(content)}: ${result.text}`).toBe(false)
      expect(result.isError, `content ${JSON.stringify(content)}: ${result.text}`).toBe(true)
    }
    expect(await service.list(workspace)).toHaveLength(0)
    const { id } = await made(ctx)
    for (const content of [42, { text: 'x' }, null]) {
      const result = await call(ctx, 'update_artifact', { id, base: 1, content, changeNote: 'Odd' })
      expect(result.threw, `update content ${JSON.stringify(content)}: ${result.text}`).toBe(false)
      expect(result.isError, `update content ${JSON.stringify(content)}: ${result.text}`).toBe(true)
    }
    expect(versionsOf(id)).toEqual(['0001'])
  })

  it('a type that is not one, in any case or spacing, gets the list of types', async () => {
    const ctx = ctxFor()
    for (const type of ['Doc', ' doc', 'document', 'pptx', '', 7]) {
      const result = await call(ctx, 'create_artifact', { type, name: 'Odd', description: 'Odd.', icon: 'file', content: 'x' })
      expect(result.threw, `type ${JSON.stringify(type)}: ${result.text}`).toBe(false)
      expect(result.isError, `type ${JSON.stringify(type)}`).toBe(true)
    }
    expect(await service.list(workspace)).toHaveLength(0)
  })
})

describe('versions asked for that do not exist', () => {
  it('read_artifact with version 0, -1, 1.5, 99 or "1"', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    for (const version of [0, -1, 1.5, 99]) {
      const result = await call(ctx, 'read_artifact', { id, version })
      expect(result.threw, `version ${version}: ${result.text}`).toBe(false)
      expect(result.isError, `version ${version}: ${result.text}`).toBe(true)
    }
    // A number sent as text is read as that number, or refused; never another version
    const asText = await call(ctx, 'read_artifact', { id, version: '1' })
    expect(asText.threw, asText.text).toBe(false)
    if (!asText.isError) expect(asText.text).toContain('--- content of version 1 ---')
  })

  it('update_artifact with a base past the current version is refused', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    const result = await call(ctx, 'update_artifact', { id, base: 5, content: '# Plan\n\nLater.\n', changeNote: 'Future base' })
    expect(result.isError, result.text).toBe(true)
    expect(versionsOf(id)).toEqual(['0001'])
  })
})

describe('writes that race or come late', () => {
  it('two updates on the same base: one makes v2, the other is stale; nothing is lost silently', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    // A later request, so neither write folds into the version this turn made
    const later = ctxFor({ ...chat, turnId: 'msg-2' })
    const [a, b] = await Promise.all([
      call(later, 'update_artifact', { id, base: 1, content: '# Plan\n\nA.\n', changeNote: 'A' }),
      call(later, 'update_artifact', { id, base: 1, content: '# Plan\n\nB.\n', changeNote: 'B' }),
    ])
    expect([a.isError, b.isError].sort()).toEqual([false, true])
    expect((a.isError ? a : b).text).toMatch(/stale|version 2/i)
    expect(versionsOf(id)).toEqual(['0001', '0002'])
  })

  it('two updates of one turn on the same base: one folds into the version, the other is stale; nothing is lost silently', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    const [a, b] = await Promise.all([
      call(ctx, 'update_artifact', { id, base: 1, content: '# Plan\n\nA.\n', changeNote: 'A' }),
      call(ctx, 'update_artifact', { id, base: 1, content: '# Plan\n\nB.\n', changeNote: 'B' }),
    ])
    expect([a.isError, b.isError].sort()).toEqual([false, true])
    expect((a.isError ? a : b).text).toMatch(/stale/i)
    expect(versionsOf(id)).toEqual(['0001'])
  })

  it('ten creates at once each get their own id', async () => {
    const ctx = ctxFor()
    const results = await Promise.all(Array.from({ length: 10 }, (_, i) => call(ctx, 'create_artifact', { type: 'doc', name: `Plan ${i}`, description: 'A plan.', icon: 'file', content: `# Plan ${i}\n` })))
    expect(results.every((r) => !r.isError)).toBe(true)
    const ids = new Set(results.map((r) => JSON.parse(r.text).id))
    expect(ids.size).toBe(10)
    expect(await service.list(workspace)).toHaveLength(10)
  })

  it('an update, read or data write after a delete says it is gone', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    expect((await call(ctx, 'delete_artifact', { id })).isError).toBe(false)
    for (const [tool, args] of [
      ['update_artifact', { id, base: 1, content: '# Plan\n\nAgain.\n', changeNote: 'Again' }],
      ['read_artifact', { id }],
      ['delete_artifact', { id }],
    ] as const) {
      const result = await call(ctx, tool, args)
      expect(result.threw, `${tool}: ${result.text}`).toBe(false)
      expect(result.isError, `${tool}: ${result.text}`).toBe(true)
      expect(result.text, tool).toMatch(/not found|no artifact|not an artifact|deleted|does not exist|no such/i)
    }
  })
})

describe('content at the edges', () => {
  it('names with emoji, accents, right-to-left text and surrounding spaces are kept as written, trimmed', async () => {
    const ctx = ctxFor()
    for (const name of ['Café plan 🚀', 'خطة الإطلاق', '  Launch plan  ', '計画']) {
      const result = await call(ctx, 'create_artifact', { type: 'doc', name, description: 'A plan.', icon: 'file', content: '# Plan\n' })
      expect(result.isError, `${name}: ${result.text}`).toBe(false)
      expect(JSON.parse(result.text).name).toBe(name.trim())
    }
  })

  it('a name in a script without spaces may be one run of 2 to 16 characters', async () => {
    const ctx = ctxFor()
    for (const name of ['週次レポート', 'Q3 計画', 'แผนการเปิดตัว']) {
      const result = await call(ctx, 'create_artifact', { type: 'doc', name, description: 'A plan.', icon: 'file', content: '# Plan\n' })
      expect(result.isError, `${name}: ${result.text}`).toBe(false)
    }
    for (const name of ['計', '新製品の発売に向けた四半期ごとの詳細な計画書です']) {
      const result = await call(ctx, 'create_artifact', { type: 'doc', name, description: 'A plan.', icon: 'file', content: '# Plan\n' })
      expect(result.isError, `${name}: ${result.text}`).toBe(true)
      expect(result.text).toContain('name')
    }
  })

  it('a name with a newline, a tab or only spaces is refused', async () => {
    const ctx = ctxFor()
    for (const name of ['Launch\nplan', 'Launch\tplan', '   ', '']) {
      const result = await call(ctx, 'create_artifact', { type: 'doc', name, description: 'A plan.', icon: 'file', content: '# Plan\n' })
      expect(result.threw, `${JSON.stringify(name)}: ${result.text}`).toBe(false)
      expect(result.isError, JSON.stringify(name)).toBe(true)
    }
  })

  it('a doc with a NUL byte, a BOM and CRLF line ends round-trips byte for byte', async () => {
    const ctx = ctxFor()
    const content = '﻿# Plan\r\n\r\nA\u0000B\r\n'
    const { id } = await made(ctx, content)
    const read = await call(ctx, 'read_artifact', { id })
    expect(read.isError, read.text).toBe(false)
    expect(contentOf(read.text)).toBe(content)
  })

  it('an edit whose new text holds $& or $1 is put in literally', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    const result = await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: 'Friday', new: '$& and $1 $$' }], changeNote: 'Dollars' })
    expect(result.isError, result.text).toBe(false)
    expect(contentOf((await call(ctx, 'read_artifact', { id })).text)).toBe('# Plan\n\nShip on $& and $1 $$.\n')
  })

  it('content just over the 5 MB limit is refused naming the limit, and nothing is written', async () => {
    const ctx = ctxFor()
    const max = ARTIFACT_LIMITS.maxVersionBytes
    const over = await call(ctx, 'create_artifact', { type: 'code', name: 'Big text file', description: 'Big.', icon: 'code', content: 'a'.repeat(max + 1), language: 'text' })
    expect(over.threw, over.text).toBe(false)
    expect(over.isError).toBe(true)
    expect(over.text).toMatch(/5 MB|5242880|limit/i)
    expect(await service.list(workspace)).toHaveLength(0)
    // A multi-byte character counts by its bytes, not as one
    const wide = await call(ctx, 'create_artifact', { type: 'code', name: 'Wide text file', description: 'Wide.', icon: 'code', content: 'é'.repeat(Math.floor(max / 2) + 1), language: 'text' })
    expect(wide.isError, wide.text.slice(0, 200)).toBe(true)
  })
})

describe('export destinations at the edges (ART-36)', () => {
  it('a relative path, a file, a missing folder and ~ are refused; nothing is written', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    const file = join(workspace.rootPath, 'a-file.txt')
    writeFileSync(file, 'x')
    for (const path of ['exports', file, join(workspace.rootPath, 'missing', 'folder'), '~/Desktop', '']) {
      const result = await call(ctx, 'export_artifact', { id, format: 'md', destination: 'folder', path })
      expect(result.threw, `${path}: ${result.text}`).toBe(false)
      expect(result.isError, `${path}: ${result.text}`).toBe(true)
    }
  })

  it('exporting twice to the same folder never overwrites: the second gets " (2)"', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    const folder = join(workspace.rootPath, 'out')
    mkdirSync(folder)
    const first = await call(ctx, 'export_artifact', { id, format: 'md', destination: 'folder', path: folder })
    const second = await call(ctx, 'export_artifact', { id, format: 'md', destination: 'folder', path: folder })
    expect(first.isError, first.text).toBe(false)
    expect(second.isError, second.text).toBe(false)
    expect(readdirSync(folder).sort()).toHaveLength(2)
  })

  it('a format the type does not have is refused naming the ones it has', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    const result = await call(ctx, 'export_artifact', { id, format: 'xlsx', destination: 'library' })
    expect(result.threw, result.text).toBe(false)
    expect(result.isError).toBe(true)
    expect(result.text).toMatch(/md|pdf|docx|html/)
  })
})

describe('rows at the edges (ART-46)', () => {
  const PAGE = '<!doctype html><html><head><meta name="viewport" content="width=device-width"><meta name="nexgile-capabilities" content="db"><title>Tracker</title></head><body><h1>Tracker</h1></body></html>'

  async function tracker(ctx: SessionToolContext) {
    const result = await call(ctx, 'create_artifact', { type: 'html', name: 'Packing tracker', description: 'A tracker.', icon: 'table', content: PAGE })
    expect(result.isError, result.text).toBe(false)
    return JSON.parse(result.text).id as string
  }

  it('collection names with .., slashes or spaces are refused and nothing is written', async () => {
    const ctx = ctxFor()
    const id = await tracker(ctx)
    for (const collection of ['..', '../x', 'a/b', 'a b', '', '.hidden']) {
      const result = await call(ctx, 'write_rows', { id, ops: [{ op: 'add', collection, row: { name: 'x' } }] })
      expect(result.threw, `${collection}: ${result.text}`).toBe(false)
      expect(result.isError, `collection ${JSON.stringify(collection)}: ${result.text}`).toBe(true)
    }
    const rows = await call(ctx, 'read_rows', { id })
    expect(rows.isError, rows.text).toBe(false)
    expect(rows.text).not.toContain('"x"')
  })

  it('an unknown op or a row that is not an object writes nothing', async () => {
    const ctx = ctxFor()
    const id = await tracker(ctx)
    for (const ops of [[{ op: 'upsert', collection: 'items', row: {} }], [{ op: 'add', collection: 'items', row: 'text' }], [{ op: 'add', collection: 'items', row: [1, 2] }], [{ op: 'delete', collection: 'items' }]]) {
      const result = await call(ctx, 'write_rows', { id, ops })
      expect(result.threw, `${JSON.stringify(ops)}: ${result.text}`).toBe(false)
      expect(result.isError, `${JSON.stringify(ops)}: ${result.text}`).toBe(true)
    }
  })

  it('rows are refused on a doc', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    const result = await call(ctx, 'write_rows', { id, ops: [{ op: 'add', collection: 'items', row: { a: 1 } }] })
    expect(result.threw, result.text).toBe(false)
    expect(result.isError).toBe(true)
  })
})

describe('src at the edges (ART-13)', () => {
  it('a folder, a missing file, a file through a link out of the workspace, and a binary file are refused', async () => {
    const ctx = ctxFor()
    mkdirSync(join(workspace.rootPath, 'dir'))
    const outside = mkdtempSync(join(tmpdir(), 'artifact-outside-'))
    writeFileSync(join(outside, 'secret.md'), '# Not yours\n')
    symlinkSync(join(outside, 'secret.md'), join(workspace.rootPath, 'link.md'))
    writeFileSync(join(workspace.rootPath, 'bin.dat'), Buffer.from([0, 159, 146, 150, 255, 0, 1]))
    try {
      for (const src of ['dir', 'nope.md', 'link.md', '../../etc/passwd']) {
        const result = await call(ctx, 'create_artifact', { type: 'doc', name: 'From src', description: 'From a file.', icon: 'file', src })
        expect(result.threw, `${src}: ${result.text}`).toBe(false)
        expect(result.isError, `${src}: ${result.text}`).toBe(true)
      }
      const binary = await call(ctx, 'create_artifact', { type: 'doc', name: 'Binary file', description: 'A binary.', icon: 'file', src: 'bin.dat' })
      expect(binary.threw, binary.text).toBe(false)
      expect(binary.isError, binary.text).toBe(true)
      expect(binary.text).toContain('not a text file')
      expect(await service.list(workspace)).toHaveLength(0)
    } finally {
      rmSync(outside, { recursive: true, force: true })
    }
  })
})

describe('the secret check at the edges (ART-23)', () => {
  // Built from parts, so the repository holds no key
  const AWS = ['AKIA', 'Z7QW3RTY', 'UIOP4ASD'].join('')

  it('a key put together by two edits, neither holding it whole, is refused and v1 stays', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx, '# Notes\n\nid: PLACEHOLDER\n')
    const result = await call(ctx, 'update_artifact', {
      id,
      base: 1,
      edits: [{ old: 'PLACEHOLDER', new: `${AWS.slice(0, 10)}MARK` }, { old: 'MARK', new: AWS.slice(10) }],
      changeNote: 'Split key',
    })
    expect(result.isError, result.text).toBe(true)
    expect(result.text).toContain('AWS access key')
    expect(result.text).not.toContain(AWS)
    expect(versionsOf(id)).toEqual(['0001'])
  })

  it('an edit that finishes a key started in the base is refused', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx, `# Notes\n\nid: ${AWS.slice(0, 12)}.\n`)
    const result = await call(ctx, 'update_artifact', { id, base: 1, edits: [{ old: `${AWS.slice(9, 12)}.`, new: `${AWS.slice(9)}.` }], changeNote: 'Finish key' })
    expect(AWS.slice(9)).not.toMatch(/^AKIA/)
    expect(result.isError, result.text).toBe(true)
    expect(versionsOf(id)).toEqual(['0001'])
  })

  it('edits to an older artifact that already holds a key are not refused for that key', async () => {
    // Written before the check, or imported: changing other text must still work
    const { createArtifact } = await import('@nexgile/shared/artifacts/store')
    const written = await createArtifact(workspace.rootPath, {
      type: 'doc', name: 'Old notes', description: 'Notes from before.', icon: 'file', content: `# Notes\n\nkey ${AWS}\n\nDraft.\n`,
      provenance: { kind: 'chat', sessionId: 'chat-1' } as never, owner: { kind: 'user' } as never, origin: 'local', author: 'user',
    })
    const ctx = ctxFor()
    const result = await call(ctx, 'update_artifact', { id: written.config.id, base: 1, edits: [{ old: 'Draft.', new: 'Final.' }], changeNote: 'Final' })
    expect(result.isError, result.text).toBe(false)
  })

  it('a key in the name of a rename is refused', async () => {
    const ctx = ctxFor()
    const { id } = await made(ctx)
    await expect(service.rename(workspace, id, `Key ${AWS}`)).rejects.toThrow(/AWS access key/)
    expect((await service.list(workspace))[0]!.name).toBe('Launch plan')
  })

  it('a key in the description is refused, and never stored in the record', async () => {
    const ctx = ctxFor()
    const result = await call(ctx, 'create_artifact', { type: 'doc', name: 'Launch plan', description: `The plan, with key ${AWS}.`, icon: 'file', content: '# Plan\n' })
    expect(result.isError, result.text).toBe(true)
    expect(result.text).not.toContain(AWS)
    expect(await service.list(workspace)).toHaveLength(0)
  })
})

describe('names and descriptions are plain text (live-model run, 20 Nov)', () => {
  it('"Ember &amp; Oak" written out of HTML habit is saved as "Ember & Oak", in the id too', async () => {
    const { plainTextField } = await import('@nexgile/shared/artifacts/validation')
    expect(plainTextField('Ember &amp; Oak Roastery')).toBe('Ember & Oak Roastery')
    expect(plainTextField('Q&amp;A &#8212; &#x2192; &quot;now&quot; &lt;b&gt;')).toBe('Q&A — → "now" <b>')
    expect(plainTextField('R&D & Ops &unknown; &#0; &#xD800;')).toBe('R&D & Ops &unknown; &#0; &#xD800;')
    const ctx = ctxFor()
    const result = await call(ctx, 'create_artifact', { type: 'doc', name: 'Ember &amp; Oak Roastery', description: 'A page for Ember &amp; Oak.', icon: 'file', content: '# Ember & Oak\n' })
    expect(result.isError, result.text).toBe(false)
    const { id } = JSON.parse(result.text) as { id: string }
    expect(id).not.toContain('amp')
    const config = (await service.list(workspace)).find(a => a.id === id)!
    expect(config.name).toBe('Ember & Oak Roastery')
    expect(config.description).toBe('A page for Ember & Oak.')
    // The content is the content: an entity in a doc stays as written
    expect(contentOf((await call(ctx, 'read_artifact', { id })).text)).toBe('# Ember & Oak\n')
    // So is what a version changed, with the quotes a model escaped twice (found by hand, #1122)
    const changed = await call(ctx, 'update_artifact', { id, base: 1, content: '# Ember\n', changeNote: 'Title says \\"Ember\\", not \\"Ember &amp; Oak\\"' })
    expect(changed.isError, changed.text).toBe(false)
    expect(await service.getVersion(workspace, id)).toMatchObject({ version: { changeNote: 'Title says "Ember", not "Ember & Oak"' } })
    // A rename is plain text too
    expect((await service.rename(workspace, id, 'Ember &amp; Oak Cafe')).name).toBe('Ember & Oak Cafe')
  })
})
