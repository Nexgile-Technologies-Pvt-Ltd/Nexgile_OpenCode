/**
 * WEB-09 step 3: a file's thumbnail is `thumbnail://` on the desktop and the runner's PNG on the web,
 * cached per path, size and change time, at most `MAX_THUMBNAILS` of them.
 */
import { afterEach, beforeEach, describe, expect, test } from 'bun:test'
import * as React from 'react'
import { createRequire } from 'node:module'
import { dirname, join } from 'node:path'
import type { FileStat } from '@nexgile/shared/protocol'
import { createThumbnailCache, MAX_THUMBNAILS, thumbnailProtocolUrl, thumbnailsFromRunner, useFileThumbnail, type ThumbnailReader } from '../file-thumbnail'
import { installAppHost, resetAppHostForTests } from '../../host'
import { createConsoleLogger } from '../../host/console'
import { createTestHost } from '../../host/test'

// `bun test` runs every file in one process; see host-consumers.test.tsx for why the renderer is picked this way
const reactInternals = (React as unknown as { __SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED?: { ReactDebugCurrentFrame?: unknown } })
  .__SECRET_INTERNALS_DO_NOT_USE_OR_YOU_WILL_BE_FIRED
const requireHere = createRequire(import.meta.url)
const { renderToStaticMarkup } = requireHere(
  reactInternals?.ReactDebugCurrentFrame
    ? 'react-dom/server'
    : join(dirname(requireHere.resolve('react-dom/server')), 'cjs/react-dom-server-legacy.node.production.min.js'),
) as typeof import('react-dom/server')

const PNG = 'data:image/png;base64,iVBORw0KGgo='

interface FakeFile { mtimeMs?: number; kind?: FileStat['kind']; preview?: string | Error }

function fakeRunner(files: Record<string, FakeFile>, options: { noStat?: boolean } = {}) {
  const asked: string[] = []
  const reader: ThumbnailReader = {
    async statFile(path) {
      asked.push(`stat ${path}`)
      if (options.noStat) throw new Error('This feature is not available in the cloud yet.')
      const file = files[path]
      if (!file) throw new Error(`Failed to stat: ENOENT ${path}`)
      return { size: 10, mtimeMs: file.mtimeMs ?? 1, kind: file.kind ?? 'file' }
    },
    async readFilePreviewDataUrl(path, maxSize) {
      asked.push(`preview ${path} ${maxSize}`)
      const preview = files[path]?.preview ?? new Error(`Failed to read file preview: ENOENT ${path}`)
      if (preview instanceof Error) throw preview
      return preview
    },
  }
  return { reader, asked }
}

describe('the thumbnail cache', () => {
  test('a picture is read once per path, size and change time; two rows at once make one read', async () => {
    const files: Record<string, FakeFile> = { '/work/a.png': { preview: PNG, mtimeMs: 5 } }
    const { reader, asked } = fakeRunner(files)
    const cache = createThumbnailCache(() => reader)
    const [one, two] = await Promise.all([cache.load('/work/a.png', 64), cache.load('/work/a.png', 64)])
    expect([one, two]).toEqual([PNG, PNG])
    expect(await cache.load('/work/a.png', 64)).toBe(PNG)
    expect(asked.filter(a => a.startsWith('preview'))).toEqual(['preview /work/a.png 64'])
    // Another size is another picture
    expect(await cache.load('/work/a.png', 128)).toBe(PNG)
    expect(asked.filter(a => a.startsWith('preview'))).toEqual(['preview /work/a.png 64', 'preview /work/a.png 128'])
    expect(cache.size).toBe(2)
  })

  test('a file that changed (a new mtimeMs) is read again and its old picture dropped', async () => {
    const files: Record<string, FakeFile> = { '/work/a.png': { preview: PNG, mtimeMs: 5 } }
    const { reader, asked } = fakeRunner(files)
    const cache = createThumbnailCache(() => reader)
    await cache.load('/work/a.png', 64)
    files['/work/a.png'] = { preview: 'data:image/png;base64,TkVX', mtimeMs: 6 }
    expect(await cache.load('/work/a.png', 64)).toBe('data:image/png;base64,TkVX')
    expect(asked.filter(a => a.startsWith('preview'))).toHaveLength(2)
    expect(cache.size).toBe(1)
  })

  test(`at most the cap (${MAX_THUMBNAILS} by default): the least recently used picture goes first`, async () => {
    const files: Record<string, FakeFile> = Object.fromEntries(['a', 'b', 'c', 'd'].map(name => [`/work/${name}.png`, { preview: PNG }]))
    const { reader, asked } = fakeRunner(files)
    const cache = createThumbnailCache(() => reader, 3)
    for (const name of ['a', 'b', 'c']) await cache.load(`/work/${name}.png`, 64)
    await cache.load('/work/a.png', 64) // a is used again: b is now the oldest
    await cache.load('/work/d.png', 64)
    expect(cache.size).toBe(3)
    asked.length = 0
    await cache.load('/work/a.png', 64)
    await cache.load('/work/b.png', 64)
    expect(asked.filter(a => a.startsWith('preview'))).toEqual(['preview /work/b.png 64'])
    expect(cache.size).toBe(3)
  })

  test('the page-wide cap is 500', () => {
    expect(MAX_THUMBNAILS).toBe(500)
  })

  test('no picture (a missing file, no image processor, a refused path): null, and the next ask tries again', async () => {
    const files: Record<string, FakeFile> = { '/work/a.png': { preview: new Error('Failed to read file preview: no image processor') } }
    const { reader, asked } = fakeRunner(files)
    const cache = createThumbnailCache(() => reader)
    expect(await cache.load('/work/a.png', 64)).toBeNull()
    expect(await cache.load('/work/gone.png', 64)).toBeNull()
    expect(cache.size).toBe(0)
    files['/work/a.png'] = { preview: PNG }
    expect(await cache.load('/work/a.png', 64)).toBe(PNG)
    expect(asked.filter(a => a.startsWith('preview'))).toEqual(['preview /work/a.png 64', 'preview /work/gone.png 64', 'preview /work/a.png 64'])
  })

  test('a folder or other kind: null, and no picture is asked for', async () => {
    const { reader, asked } = fakeRunner({ '/work/site': { kind: 'directory' }, '/work/fifo': { kind: 'other' } })
    const cache = createThumbnailCache(() => reader)
    expect(await cache.load('/work/site', 64)).toBeNull()
    expect(await cache.load('/work/fifo', 64)).toBeNull()
    expect(asked).toEqual(['stat /work/site', 'stat /work/fifo'])
  })

  test('only a base64 image data URL is used: anything else the runner answers is no picture', async () => {
    const answers = ['javascript:alert(1)', 'data:text/html;base64,PHNjcmlwdD4=', 'data:image/svg+xml,<svg onload="alert(2)"/>', 'https://example.com/x.png', '']
    for (const preview of answers) {
      const { reader } = fakeRunner({ '/work/a.png': { preview } })
      expect(await createThumbnailCache(() => reader).load('/work/a.png', 64)).toBeNull()
    }
    const { reader } = fakeRunner({ '/work/a.png': { preview: 'data:image/jpeg;base64,/9j/4AAQ' } })
    expect(await createThumbnailCache(() => reader).load('/work/a.png', 64)).toBe('data:image/jpeg;base64,/9j/4AAQ')
  })

  test('a runner without file:stat (older): the picture is still read, and kept for the page', async () => {
    const { reader, asked } = fakeRunner({ '/work/a.png': { preview: PNG } }, { noStat: true })
    const cache = createThumbnailCache(() => reader)
    expect(await cache.load('/work/a.png', 64)).toBe(PNG)
    expect(await cache.load('/work/a.png', 64)).toBe(PNG)
    expect(asked.filter(a => a.startsWith('preview'))).toHaveLength(1)
  })

  test('odd names are kept apart: separators and markup in a path do not collide', async () => {
    const odd = '/work/<img src=x onerror=alert(3)>.png'
    const { reader } = fakeRunner({ [odd]: { preview: PNG }, '/work/a.png': { preview: 'data:image/png;base64,QQ==' } })
    const cache = createThumbnailCache(() => reader)
    expect(await cache.load(odd, 64)).toBe(PNG)
    expect(await cache.load('/work/a.png', 64)).toBe('data:image/png;base64,QQ==')
    expect(thumbnailProtocolUrl(odd)).toBe(`thumbnail://thumb/${encodeURIComponent(odd)}`)
  })
})

describe('useFileThumbnail', () => {
  const quiet = createConsoleLogger({ debug() {}, info() {}, warn() {}, error() {} })
  const g = globalThis as unknown as { window?: unknown }
  const originalWindow = g.window
  const install = (localFolders: boolean) => {
    const host = createTestHost({ logger: quiet, capabilities: { localFolders } })
    g.window = { electronAPI: host.api }
    installAppHost(host)
  }
  function Probe({ path }: { path: string | null }) {
    return React.createElement('i', null, String(useFileThumbnail(path, 64)))
  }
  const render = (path: string | null) => renderToStaticMarkup(React.createElement(Probe, { path }))

  beforeEach(() => resetAppHostForTests())
  afterEach(() => {
    resetAppHostForTests()
    if (originalWindow === undefined) delete g.window
    else g.window = originalWindow
  })

  test('the desktop: thumbnail:// at once, as before', () => {
    install(true)
    expect(thumbnailsFromRunner()).toBe(false)
    expect(render('C:\\Users\\a\\shot.png')).toBe(`<i>${thumbnailProtocolUrl('C:\\Users\\a\\shot.png')}</i>`)
  })

  test('the web: nothing until the runner answers, and never thumbnail://', () => {
    install(false)
    expect(thumbnailsFromRunner()).toBe(true)
    expect(render('/work/shot.png')).toBe('<i>null</i>')
  })

  test('no path: null on both; before a host is installed it acts as the desktop', () => {
    expect(thumbnailsFromRunner()).toBe(false)
    expect(render(null)).toBe('<i>null</i>')
    expect(render('/work/shot.png')).toBe(`<i>${thumbnailProtocolUrl('/work/shot.png')}</i>`)
  })
})
