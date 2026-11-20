/**
 * The render check's "Kit file not found": the kit sheets' header comments show example link tags,
 * and once inlined those must not read as kit loads that were never inlined.
 */
import { describe, expect, it, mock } from 'bun:test'
import { join } from 'node:path'
import { createArtifactKitStore, inlineArtifactKit, kitReaderOf } from '@nexgile/shared/artifacts/kit'

mock.module('electron', () => ({ BrowserWindow: class {}, session: {} }))
const { missingKitFiles } = await import('../artifact-render-check')

const kit = kitReaderOf(createArtifactKitStore(join(import.meta.dir, '..', '..', '..', 'resources', 'artifact-kit')))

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
