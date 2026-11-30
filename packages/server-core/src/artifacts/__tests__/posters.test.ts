/**
 * RUN-15 step 4: the poster code moved from apps/electron into server-core (`artifacts/capture/`), with
 * the host's capture injected. What the runner needs beyond the desktop's behaviour:
 * - the queue caps the captures waiting (the runner's 100): the oldest is dropped and logged, the newest drawn (C19);
 * - an artifact or page deleted during its capture gets nothing written and no folder back (C20);
 * - a full disk skips the poster, logs it and leaves no half-written file (C21);
 * - each outcome is reported without a name (an artifact's id holds its name, a page's slug too);
 * - the moved files load no Electron code (C23).
 *
 * The capture is a fake here; the real one (browser-host, sealed Chromium) is `thumbnail-capture.test.ts`.
 */

import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readdirSync, readFileSync, rmSync, symlinkSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { ArtifactProvenance } from '@nexgile/core/types'
import { artifactPaths, createArtifact, deleteArtifact } from '@nexgile/shared/artifacts/store'
import { artifactThumbnailPaths, readArtifactThumbnailRecord } from '@nexgile/shared/artifacts/thumbnails'
import { createPage, deletePage, getPageThumbnailPath, loadPageConfig } from '@nexgile/shared/pages'
import { ArtifactThumbnailer } from '../capture/artifact-thumbnailer'
import { PageThumbnailer } from '../capture/page-thumbnailer'
import { writeFailureReason, type ThumbnailCapture, type ThumbnailOutcome } from '../capture/page-thumbnail-host'
import { ThumbnailQueue } from '../capture/thumbnail-queue'

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' }
const owner = { kind: 'session', sessionId: 's1' } as const
const SVG = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><rect width="10" height="10"/></svg>'
const JPEG = new Uint8Array([0xff, 0xd8, 0xff, 0xd9])
/** Writing to it fails with ENOSPC, as a full disk does (Linux). */
const DEV_FULL = '/dev/full'

describe('the capture queue (C19)', () => {
  test('past 100 waiting the oldest is dropped and logged; the newest are drawn, one at a time', async () => {
    const lines: string[] = []
    const dropped: string[] = []
    const lengths: number[] = []
    const queue = new ThumbnailQueue(line => lines.push(line), { maxWaiting: 100, onDropped: key => dropped.push(key), onLength: n => lengths.push(n) })
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const ran: string[] = []
    let running = 0
    let most = 0
    const job = (key: string, wait?: Promise<void>) => async () => {
      running++
      most = Math.max(most, running)
      await (wait ?? Promise.resolve())
      ran.push(key)
      running--
    }
    // The first one runs and holds; 101 more wait behind it
    queue.enqueue('k0', job('k0', held))
    for (let n = 1; n <= 101; n++) queue.enqueue(`k${n}`, job(`k${n}`))
    expect(queue.waiting).toBe(100)
    expect(dropped).toEqual(['k1'])
    expect(lines.filter(l => l.includes('dropped the oldest'))).toEqual(['[thumbnails] more than 100 captures waiting: dropped the oldest (k1); its next version draws it again'])
    expect(Math.max(...lengths)).toBe(100)
    release()
    await queue.idle()
    expect(ran).toEqual(['k0', ...Array.from({ length: 100 }, (_, i) => `k${i + 2}`)])
    expect(most).toBe(1)
    expect(lengths.at(-1)).toBe(0)
  })

  test('a dropped key can be queued again (its next version), and the desktop\'s queue has no cap', async () => {
    const queue = new ThumbnailQueue(undefined, { maxWaiting: 1 })
    let release!: () => void
    const held = new Promise<void>(resolve => { release = resolve })
    const ran: string[] = []
    queue.enqueue('running', async () => { await held; ran.push('running') })
    queue.enqueue('a', async () => { ran.push('a') })
    queue.enqueue('b', async () => { ran.push('b') })
    queue.enqueue('a', async () => { ran.push('a again') })
    release()
    await queue.idle()
    expect(ran).toEqual(['running', 'a again'])

    const desktop = new ThumbnailQueue()
    let free!: () => void
    const wait = new Promise<void>(resolve => { free = resolve })
    desktop.enqueue('first', () => wait)
    for (let n = 0; n < 500; n++) desktop.enqueue(`d${n}`, async () => {})
    expect(desktop.waiting).toBe(500)
    free()
    await desktop.idle()
  })
})

describe('artifact posters (C20, C21)', () => {
  let root: string
  let outcomes: ThumbnailOutcome[]
  let lines: string[]
  let captured: number
  let during: (() => Promise<void> | void) | null

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'posters-'))
    outcomes = []
    lines = []
    captured = 0
    during = null
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const capture: ThumbnailCapture = async () => {
    await during?.()
    return JPEG
  }
  const thumbnailer = () => new ArtifactThumbnailer({ capture, onOutcome: o => outcomes.push(o), onCaptured: () => { captured++ }, log: l => lines.push(l) })
  const make = async (name = 'Quarterly signups view') => (await createArtifact(root, { type: 'svg', name, description: 'Signups.', icon: 'chart', content: SVG, provenance, owner })).config.id

  test('writes both schemes and reports `written` with the type, never the name or id', async () => {
    const id = await make('Secret launch codename')
    const t = thumbnailer()
    t.enqueue({ workspaceId: 'w', workspaceRootPath: root, id })
    await t.idle()
    expect(readArtifactThumbnailRecord(root, id)).toMatchObject({ version: 1, schemes: ['light', 'dark'] })
    expect(outcomes).toEqual([{ kind: 'artifact', type: 'svg', result: 'written' }])
    expect(JSON.stringify(outcomes)).not.toContain('codename')
    expect(captured).toBe(1)
  })

  test('deleted while drawn: nothing written, no folder back, no error (C20)', async () => {
    const id = await make()
    const folder = artifactPaths(root, id).folder
    // Deleted during the light capture; the dark one still runs, then nothing is written
    let deleted = false
    during = async () => {
      if (deleted) return
      deleted = true
      await deleteArtifact(root, id)
    }
    const t = thumbnailer()
    t.enqueue({ workspaceId: 'w', workspaceRootPath: root, id })
    await t.idle()
    expect(existsSync(folder)).toBe(false)
    expect(outcomes).toEqual([{ kind: 'artifact', type: 'svg', result: 'skipped', reason: 'deleted' }])
    expect(lines.some(l => l.includes('capture failed'))).toBe(false)
    expect(captured).toBe(0)
  })

  test('deleted while queued: never drawn, nothing written', async () => {
    const id = await make()
    const queue = new ThumbnailQueue(l => lines.push(l))
    let release!: () => void
    queue.enqueue('holder', () => new Promise<void>(resolve => { release = resolve }))
    let drawn = 0
    const t = new ArtifactThumbnailer({ queue, capture: async () => { drawn++; return JPEG }, onOutcome: o => outcomes.push(o) })
    t.enqueue({ workspaceId: 'w', workspaceRootPath: root, id })
    await deleteArtifact(root, id)
    release()
    await t.idle()
    expect(drawn).toBe(0)
    expect(existsSync(artifactPaths(root, id).folder)).toBe(false)
    expect(lines.some(l => l.includes('capture failed'))).toBe(false)
  })

  const fullDisk = existsSync(DEV_FULL) ? test : test.skip
  if (!existsSync(DEV_FULL)) console.log(`[posters.test.ts] the full-disk cases are skipped: no ${DEV_FULL} on this system (Linux has one)`)

  fullDisk('a full disk skips the poster, logs it and leaves no half-written file (C21)', async () => {
    const id = await make()
    const paths = artifactThumbnailPaths(root, id)
    // The light image's temporary file is the full device: its write fails with ENOSPC
    symlinkSync(DEV_FULL, `${paths.light}.tmp`)
    const t = thumbnailer()
    t.enqueue({ workspaceId: 'w', workspaceRootPath: root, id })
    await t.idle()
    expect(outcomes).toEqual([{ kind: 'artifact', type: 'svg', result: 'skipped', reason: 'disk_full' }])
    expect(lines.some(l => /poster of .* skipped: ENOSPC/.test(l))).toBe(true)
    expect(readArtifactThumbnailRecord(root, id)).toBeNull()
    expect(readdirSync(artifactPaths(root, id).folder).filter(f => f.includes('thumbnail'))).toEqual([])
    expect(captured).toBe(0)
  })

  test('only a full disk or quota is `disk_full`', () => {
    expect(writeFailureReason(Object.assign(new Error('x'), { code: 'ENOSPC' }))).toBe('disk_full')
    expect(writeFailureReason(Object.assign(new Error('x'), { code: 'EDQUOT' }))).toBe('disk_full')
    expect(writeFailureReason(Object.assign(new Error('x'), { code: 'EACCES' }))).toBe('write_failed')
    expect(writeFailureReason(new Error('x'))).toBe('write_failed')
  })
})

describe('page posters (C20, C21)', () => {
  let root: string
  let outcomes: ThumbnailOutcome[]
  let lines: string[]
  let during: (() => void) | null
  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'page-posters-'))
    outcomes = []
    lines = []
    during = null
  })
  afterEach(() => rmSync(root, { recursive: true, force: true }))

  const thumbnailer = () => new PageThumbnailer({
    capture: async (_html, options) => {
      expect(options.type).toBe('page')
      during?.()
      return JPEG
    },
    onOutcome: o => outcomes.push(o),
    log: l => lines.push(l),
  })
  const make = () => createPage(root, { name: 'Board of hidden plans', content: '<!doctype html><p>Plans</p>' }).slug

  test('writes the poster and stamps the page', async () => {
    const slug = make()
    const t = thumbnailer()
    t.enqueue({ workspaceId: 'w', workspaceRootPath: root, slug })
    await t.idle()
    expect(readFileSync(getPageThumbnailPath(root, slug))).toEqual(Buffer.from(JPEG))
    expect(loadPageConfig(root, slug)?.thumbnail?.width).toBe(800)
    expect(outcomes).toEqual([{ kind: 'page', type: 'page', result: 'written' }])
  })

  test('deleted while drawn: nothing written, reported without its slug', async () => {
    const slug = make()
    during = () => deletePage(root, slug)
    const t = thumbnailer()
    t.enqueue({ workspaceId: 'w', workspaceRootPath: root, slug })
    await t.idle()
    expect(loadPageConfig(root, slug)).toBeNull()
    expect(existsSync(getPageThumbnailPath(root, slug))).toBe(false)
    expect(outcomes).toEqual([{ kind: 'page', type: 'page', result: 'skipped', reason: 'deleted' }])
  })

  const fullDisk = existsSync(DEV_FULL) ? test : test.skip
  fullDisk('a full disk skips the poster and logs it; the page keeps no stamp (C21)', async () => {
    const slug = make()
    symlinkSync(DEV_FULL, `${getPageThumbnailPath(root, slug)}.tmp`)
    const t = thumbnailer()
    t.enqueue({ workspaceId: 'w', workspaceRootPath: root, slug })
    await t.idle()
    expect(outcomes).toEqual([{ kind: 'page', type: 'page', result: 'skipped', reason: 'disk_full' }])
    expect(lines.some(l => /poster for .* skipped: ENOSPC/.test(l))).toBe(true)
    expect(existsSync(getPageThumbnailPath(root, slug))).toBe(false)
    expect(existsSync(`${getPageThumbnailPath(root, slug)}.tmp`)).toBe(false)
    expect(loadPageConfig(root, slug)?.thumbnail).toBeUndefined()
  })
})

describe('the moved files stay on the server side (C23)', () => {
  test('none imports Electron, an app, the database or the DOM measures', () => {
    const dir = join(import.meta.dir, '..', 'capture')
    const files = readdirSync(dir).filter(f => f.endsWith('.ts'))
    expect(files.sort()).toEqual(['artifact-thumbnailer.ts', 'page-thumbnail-host.ts', 'page-thumbnailer.ts', 'thumbnail-queue.ts'])
    for (const file of files) {
      const source = readFileSync(join(dir, file), 'utf8')
      const specifiers = [...source.matchAll(/(?:from|import\(|require\()\s*['"]([^'"]+)['"]/g)].map(match => match[1]!)
      const offenders = specifiers.filter(specifier => /^electron($|\/)|^@nexgile\/(electron|web|cloud-runner|platform-api|db)($|\/)|(^|\/)apps\/|render-check-measure|thumbnail-capture/.test(specifier))
      expect(offenders, file).toEqual([])
    }
  })
})
