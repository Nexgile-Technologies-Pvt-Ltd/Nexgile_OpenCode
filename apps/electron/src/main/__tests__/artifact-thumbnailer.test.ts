import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdtempSync, rmSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import type { ArtifactProvenance, ArtifactType } from '@nexgile/core/types'
import { createArtifact, updateArtifact } from '@nexgile/shared/artifacts/store'
import { artifactThumbnailPaths, readArtifactThumbnailRecord } from '@nexgile/shared/artifacts/thumbnails'
import { ArtifactThumbnailer } from '../artifact-thumbnailer'
import { ThumbnailQueue } from '../thumbnail-queue'

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' }
const owner = { kind: 'session', sessionId: 's1' } as const
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'

describe('ThumbnailQueue (ART-28)', () => {
  it('runs one capture at a time, in order, and coalesces a key already waiting', async () => {
    const queue = new ThumbnailQueue()
    const order: string[] = []
    let running = 0
    let most = 0
    const job = (name: string) => async () => {
      running++
      most = Math.max(most, running)
      await new Promise(resolve => setTimeout(resolve, 5))
      order.push(name)
      running--
    }
    queue.enqueue('a', job('a1'))
    queue.enqueue('b', job('b'))
    queue.enqueue('b', job('b-again'))
    queue.enqueue('c', job('c'))
    expect(queue.size).toBe(3)
    await queue.idle()
    expect(order).toEqual(['a1', 'b', 'c'])
    expect(most).toBe(1)
    expect(queue.size).toBe(0)
  })

  it('keeps going after a capture fails, and logs it', async () => {
    const lines: string[] = []
    const queue = new ThumbnailQueue(line => lines.push(line))
    const ran: string[] = []
    queue.enqueue('bad', async () => {
      throw new Error('boom')
    })
    queue.enqueue('good', async () => {
      ran.push('good')
    })
    await queue.idle()
    expect(ran).toEqual(['good'])
    expect(lines[0]).toContain('capture failed for bad: boom')
  })
})

describe('ArtifactThumbnailer (ART-28)', () => {
  let root: string
  let captures: Array<{ dark?: boolean; html: string }>
  let captured: Array<{ id: string; version: number }>
  let thumbnailer: ArtifactThumbnailer
  let blank: boolean

  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'artifact-thumbnailer-'))
    captures = []
    captured = []
    blank = false
    thumbnailer = new ArtifactThumbnailer({
      capture: async (html, options) => {
        captures.push({ html, dark: options.dark })
        return blank ? null : Buffer.from(options.dark ? 'dark' : 'light')
      },
      onCaptured: (req, version) => captured.push({ id: req.id, version }),
    })
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  async function make(type: ArtifactType, content: string) {
    const { config } = await createArtifact(root, { type, name: 'Quarterly signups view', description: 'Signups.', icon: 'chart', content, provenance, owner })
    return config.id
  }
  const run = async (id: string) => {
    thumbnailer.enqueue({ workspaceId: 'w', workspaceRootPath: root, id })
    await thumbnailer.idle()
  }

  it('captures an SVG in light and dark, writes both and says so', async () => {
    const id = await make('svg', SVG)
    await run(id)
    expect(captures.map(c => !!c.dark)).toEqual([false, true])
    expect(captures[0]!.html).toContain('data:image/svg+xml;base64,')
    const record = readArtifactThumbnailRecord(root, id)
    expect(record).toMatchObject({ version: 1, schemes: ['light', 'dark'] })
    expect(captured).toEqual([{ id, version: 1 }])
  })

  it('does not capture again for an update with unchanged content, and does for a change', async () => {
    const id = await make('svg', SVG)
    await run(id)
    const first = statSync(artifactThumbnailPaths(root, id).record).mtimeMs
    await updateArtifact(root, id, { base: 1, content: SVG, author: 'agent' })
    await run(id)
    expect(captures).toHaveLength(2)
    expect(statSync(artifactThumbnailPaths(root, id).record).mtimeMs).toBe(first)

    await updateArtifact(root, id, { base: 2, content: SVG.replace('10"/>', '4"/>'), author: 'agent' })
    await run(id)
    expect(captures).toHaveLength(4)
    expect(readArtifactThumbnailRecord(root, id)?.version).toBe(3)
  })

  it('captures slides once (light serves both), and never a doc or code artifact', async () => {
    const slides = await make('slides', JSON.stringify({ slides: [{ layout: 'title', title: 'Plan' }] }))
    await run(slides)
    expect(captures.map(c => !!c.dark)).toEqual([false])
    const doc = await make('doc', '# Plan\n\nText.')
    const code = await make('code', 'const a = 1')
    await run(doc)
    await run(code)
    expect(captures).toHaveLength(1)
    expect(readArtifactThumbnailRecord(root, doc)).toBeNull()
  })

  it('leaves the placeholder when nothing was painted, and skips content that does not draw', async () => {
    blank = true
    const id = await make('svg', SVG)
    await run(id)
    expect(readArtifactThumbnailRecord(root, id)).toBeNull()
    expect(captured).toEqual([])
  })

  it('draws an html artifact in the page host and a data artifact from its tiles', async () => {
    const html = await make('html', '<!doctype html><html><head><title>Hi</title></head><body><h1>Hello there</h1></body></html>')
    await run(html)
    expect(captures[0]!.html).toContain('srcdoc')
    expect(captures[0]!.html).toContain('Hello there')
    captures = []
    const data = await make('data', JSON.stringify({ title: 'Signups', tiles: [{ kind: 'kpi', label: 'Signups in June', value: 272 }], data: {} }))
    await run(data)
    expect(captures[0]!.html).toContain('Signups in June')
  })
})
