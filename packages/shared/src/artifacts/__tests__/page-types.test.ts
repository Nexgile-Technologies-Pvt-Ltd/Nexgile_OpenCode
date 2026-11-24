/**
 * ART-65 (#307): which types are pages, the page a version shows, and where an app's built page
 * is kept (`built/v<n>.html`), pruned and deleted with its version.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { existsSync, mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { ARTIFACT_TYPES, type ArtifactProvenance } from '@nexgile/core/types'
import {
  APP_PAGE_ERROR_MESSAGE_TYPE,
  ArtifactPageNotBuiltError,
  appPageErrorOf,
  PAGE_ARTIFACT_TYPES,
  builtPageFileName,
  isPageType,
  pageContentOf,
} from '../page-types'
import {
  __testing,
  artifactPaths,
  createArtifact,
  deleteArtifact,
  readArtifactBuiltPage,
  readArtifactConfig,
  readArtifactPageContent,
  updateArtifact,
  writeArtifactBuiltPage,
} from '../store'
import { validateArtifactContent } from '../content-checks'

const provenance: ArtifactProvenance = { sessionId: 's1', turnId: 't1', place: 'chat', createdBy: 'agent' }
const owner = { kind: 'session', sessionId: 's1' } as const
const TSX = 'export default function App() { return <h1>Hi</h1> }\n'
const PAGE = '<!doctype html><html><head><title>Hi</title></head><body><div id="root"></div></body></html>'

describe('isPageType', () => {
  it('is true for html and app only', () => {
    expect([...PAGE_ARTIFACT_TYPES]).toEqual(['html', 'app'])
    expect(ARTIFACT_TYPES.filter(isPageType)).toEqual(['html', 'app'])
    for (const other of ['doc', 'code', 'svg', 'data', 'design', 'whiteboard', '', undefined, null, 'HTML']) {
      expect(isPageType(other)).toBe(false)
    }
  })
})

describe('pageContentOf', () => {
  it('gives an html version its content, and ignores a built page', () => {
    expect(pageContentOf({ type: 'html' }, { n: 2, content: PAGE })).toBe(PAGE)
    expect(pageContentOf({ type: 'html' }, { n: 2, content: PAGE, builtPage: 'other' })).toBe(PAGE)
  })

  it('gives an app version its built page, never its TSX', () => {
    expect(pageContentOf({ type: 'app' }, { n: 3, content: TSX, builtPage: PAGE })).toBe(PAGE)
  })

  it('says an app version with no built page is not built', () => {
    for (const builtPage of [undefined, null, '']) {
      let thrown: unknown
      try {
        pageContentOf({ type: 'app' }, { n: 4, content: TSX, builtPage })
      } catch (error) {
        thrown = error
      }
      expect(thrown).toBeInstanceOf(ArtifactPageNotBuiltError)
      expect((thrown as ArtifactPageNotBuiltError).problem).toBe('not_built')
      expect((thrown as Error).message).toContain('Version 4 of this app has not been built')
    }
  })

  it('refuses a type that is not a page', () => {
    expect(() => pageContentOf({ type: 'doc' }, { n: 1, content: '# x' })).toThrow('A doc artifact is not a page.')
  })

  it('names built pages v<n>.html', () => {
    expect(builtPageFileName(1)).toBe('v1.html')
    expect(builtPageFileName(12)).toBe('v12.html')
    expect(() => builtPageFileName(0)).toThrow()
    expect(() => builtPageFileName(1.5)).toThrow()
  })
})

describe('the app content check (ART-67)', () => {
  it('passes a TSX module with a default export; the compiler checks its syntax and imports', async () => {
    expect(await validateArtifactContent('app', TSX)).toEqual({ ok: true })
  })

  it('refuses an app with no default export, an html page and an unknown style', async () => {
    expect(await validateArtifactContent('app', 'export function App() { return null }')).toMatchObject({ ok: false, message: expect.stringContaining('no default export') })
    expect(await validateArtifactContent('app', '<!doctype html><html></html>')).toMatchObject({ ok: false, message: expect.stringContaining('not an app') })
    expect(await validateArtifactContent('app', `// @style neon\n${TSX}`)).toMatchObject({ ok: false, message: expect.stringContaining('"neon"') })
  })
})

describe('built pages in the store', () => {
  let root: string
  beforeEach(() => {
    root = mkdtempSync(path.join(tmpdir(), 'artifact-built-'))
  })
  afterEach(() => {
    rmSync(root, { recursive: true, force: true })
  })

  const makeApp = () =>
    createArtifact(root, { type: 'app', name: 'Counter app', description: 'A counter.', icon: 'app', content: TSX, provenance, owner })

  it('keeps an app version\'s built page at built/v<n>.html beside its versions', async () => {
    const { config } = await makeApp()
    const paths = artifactPaths(root, config.id)
    expect(paths.built).toBe(path.join(paths.folder, 'built'))
    expect(paths.builtPage(1)).toBe(path.join(paths.folder, 'built', 'v1.html'))
    expect(await readArtifactBuiltPage(root, config.id, 1)).toBeNull()
    await writeArtifactBuiltPage(root, config.id, 1, PAGE)
    expect(await readArtifactBuiltPage(root, config.id, 1)).toBe(PAGE)
    expect(await readArtifactBuiltPage(root, config.id, 0)).toBeNull()
  })

  it('reads the page a version shows: built page for an app, content for html', async () => {
    const { config } = await makeApp()
    await expect(readArtifactPageContent(root, config, { n: 1, content: TSX })).rejects.toBeInstanceOf(ArtifactPageNotBuiltError)
    await writeArtifactBuiltPage(root, config.id, 1, PAGE)
    expect(await readArtifactPageContent(root, config, { n: 1, content: TSX })).toBe(PAGE)
    const html = await createArtifact(root, { type: 'html', name: 'A page', description: 'A page.', icon: 'page', content: PAGE, provenance, owner })
    expect(await readArtifactPageContent(root, html.config, { n: 1, content: PAGE })).toBe(PAGE)
  })

  it('prunes a built page with its version, and deletes it with the artifact', async () => {
    const { config } = await makeApp()
    await writeArtifactBuiltPage(root, config.id, 1, PAGE)
    let current = config
    for (let n = 2; n <= 4; n++) {
      const written = await updateArtifact(root, config.id, { base: current.currentVersion, content: `${TSX}// v${n}\n`, author: 'agent' }, { maxVersions: 3 })
      current = written.config
      await writeArtifactBuiltPage(root, config.id, n, `${PAGE}<!-- v${n} -->`)
    }
    // Writing v4 with 3 kept pruned v2 (and its built page); keeping 2 now prunes v3. v1 and the current one stay
    const removed = await __testing.pruneVersions(root, await readArtifactConfig(root, config.id), 2)
    expect(removed).toEqual([3])
    const paths = artifactPaths(root, config.id)
    expect(existsSync(paths.builtPage(1))).toBe(true)
    expect(existsSync(paths.builtPage(2))).toBe(false)
    expect(existsSync(paths.builtPage(3))).toBe(false)
    expect(existsSync(paths.builtPage(4))).toBe(true)

    await deleteArtifact(root, config.id)
    expect(existsSync(paths.built)).toBe(false)
  })
})

describe('the error an app page posts (ART-68)', () => {
  it('reads only nexgile-app-error/v1 messages with a text', () => {
    expect(APP_PAGE_ERROR_MESSAGE_TYPE).toBe('nexgile-app-error/v1')
    expect(appPageErrorOf({ type: 'nexgile-app-error/v1', message: ' boom ' })).toBe('boom')
    expect(appPageErrorOf({ type: 'nexgile-app-error/v1', message: 'x'.repeat(5000) })).toBe('x'.repeat(4000))
    expect(appPageErrorOf({ type: 'nexgile-app-error/v1', message: '  ' })).toBeNull()
    expect(appPageErrorOf({ type: 'nexgile-app-error/v1', message: { text: 'boom' } })).toBeNull()
    expect(appPageErrorOf({ type: 'nexgile-capabilities/v1', message: 'boom' })).toBeNull()
    expect(appPageErrorOf('nexgile-app-error/v1')).toBeNull()
    expect(appPageErrorOf(null)).toBeNull()
  })
})
