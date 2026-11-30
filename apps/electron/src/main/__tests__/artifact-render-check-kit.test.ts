/**
 * The render check's "Kit file not found": the kit sheets' header comments show example link tags,
 * and once inlined those must not read as kit loads that were never inlined.
 */
import { afterAll, describe, expect, it, mock } from 'bun:test'
import { electronStub } from './support/electron-stub'
import { join } from 'node:path'
import { AGENT_RESOURCES_ROOT } from '@nexgile/agent-resources'
import { createArtifactKitStore, inlineArtifactKit, kitReaderOf } from '@nexgile/shared/artifacts/kit'

mock.module('electron', () => ({ ...electronStub, BrowserWindow: class {}, session: {} }))
// Put the stub back for the files that run after this one in the same `bun test` (DSK-13)
afterAll(() => {
  mock.module('electron', () => electronStub)
})
const { missingKitFiles } = await import('../artifact-render-check')

const kit = kitReaderOf(createArtifactKitStore(join(AGENT_RESOURCES_ROOT, 'resources', 'artifact-kit')))

describe('missingKitFiles', () => {
  it('finds nothing missing on a page whose kit sheets were inlined', async () => {
    const page = '<!doctype html><html><head><link rel="stylesheet" href="kit:styles/studio.css"><link rel="stylesheet" href="kit:ui.css"></head><body><main class="ui-page">Hi</main></body></html>'
    const inlined = await inlineArtifactKit(page, kit)
    expect(inlined).toContain('kit:ui.css') // the header comment's example is still there
    expect(missingKitFiles(inlined)).toEqual([])
  })

  it('still reports a kit file that is not inlined', async () => {
    const inlined = await inlineArtifactKit('<html><head><link rel="stylesheet" href="kit:styles/nope.css"></head><body></body></html>', kit)
    expect(missingKitFiles(inlined)).toEqual(['styles/nope.css'])
  })

  it('ignores a kit link in an html comment', () => {
    expect(missingKitFiles('<!-- <link href="kit:ui.css"> --><p>x</p>')).toEqual([])
  })
})

describe('rows at rest', () => {
  it('stubs the rows only for a page that keeps them, first in its head', async () => {
    const { sealPage, ROWS_AT_REST_SCRIPT } = await import('../artifact-render-check')
    expect(sealPage('<html><head></head><body></body></html>', true)).toContain(ROWS_AT_REST_SCRIPT)
    expect(sealPage('<html><head></head><body></body></html>')).not.toContain(ROWS_AT_REST_SCRIPT)
  })

  it('counts writes a page makes as it loads, and names them', async () => {
    const { ROWS_AT_REST_SCRIPT, rowWritesNote } = await import('../artifact-render-check')
    const window: Record<string, any> = {}
    new Function('window', ROWS_AT_REST_SCRIPT)(window)
    // A model's tracker: an empty list gets its example rows written at load
    const all = await window.nexgile.db.list('candidates')
    if (!all.length) for (const name of ['Priya', 'Jonas', 'Leila']) await window.nexgile.db.add('candidates', { name })
    const writes = window.__nexgileRenderCheckRowWrites as string[]
    expect(writes).toEqual(['add candidates', 'add candidates', 'add candidates'])
    expect(rowWritesNote(writes)).toContain('writes rows as it loads (3 writes: add candidates)')
    expect(rowWritesNote([])).toBeUndefined()
  })
})
