/**
 * ART-05 (#238): a previewed page's files load from its own folder through `nexgile-preview:`, and
 * from nowhere else.
 */
import { afterEach, beforeEach, describe, expect, it } from 'bun:test'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HTML_PREVIEW_MAX_GRANTS, HtmlPreviewGrants, answerHtmlPreviewRequest, resolveHtmlPreviewRequest } from '../html-preview-request'

let dir: string
let site: string
let grants: HtmlPreviewGrants
let token: string

beforeEach(() => {
  dir = realpathSync(mkdtempSync(join(tmpdir(), 'html-preview-')))
  site = join(dir, 'site')
  mkdirSync(join(site, 'img'), { recursive: true })
  writeFileSync(join(site, 'index.html'), '<link rel="stylesheet" href="style.css">')
  writeFileSync(join(site, 'style.css'), 'h1 { color: rgb(255, 0, 0) }')
  writeFileSync(join(site, 'img', 'logo.png'), 'png')
  writeFileSync(join(site, 'my file.css'), 'p{}')
  writeFileSync(join(site, '.env'), 'SECRET=1')
  writeFileSync(join(dir, 'secret.png'), 'secret')
  grants = new HtmlPreviewGrants()
  token = grants.grant(site)
})

afterEach(() => rmSync(dir, { recursive: true, force: true }))

const url = (path: string) => `nexgile-preview://${token}/${path}`

describe('resolveHtmlPreviewRequest', () => {
  it('serves files in the folder and below it', () => {
    expect(resolveHtmlPreviewRequest(url('style.css'), grants)).toEqual({ file: join(site, 'style.css') })
    expect(resolveHtmlPreviewRequest(url('img/logo.png?v=2#x'), grants)).toEqual({ file: join(site, 'img', 'logo.png') })
    expect(resolveHtmlPreviewRequest(url('my%20file.css'), grants)).toEqual({ file: join(site, 'my file.css') })
  })

  it('never reaches above the folder', () => {
    // The URL parser folds ../ at the root, so ../secret.png asks for site/secret.png, which is not there.
    expect(resolveHtmlPreviewRequest(url('../secret.png'), grants)).toEqual({ refused: 'no such file' })
    expect(resolveHtmlPreviewRequest(url('img/../../secret.png'), grants)).toEqual({ refused: 'no such file' })
    expect(resolveHtmlPreviewRequest(url('%2e%2e/secret.png'), grants)).toEqual({ refused: 'no such file' })
    expect(resolveHtmlPreviewRequest(url('..%2fsecret.png'), grants)).toEqual({ refused: 'a path that leaves the folder' })
    expect(resolveHtmlPreviewRequest(url('img%5c..%5c..%5csecret.png'), grants)).toEqual({ refused: 'a path that leaves the folder' })
    expect(resolveHtmlPreviewRequest(url(encodeURIComponent(join(dir, 'secret.png'))), grants)).toEqual({ refused: 'a path that leaves the folder' })
  })

  it('refuses a link that leads out of the folder, hidden files, unknown grants and other schemes', () => {
    symlinkSync(join(dir, 'secret.png'), join(site, 'link.png'))
    expect(resolveHtmlPreviewRequest(url('link.png'), grants)).toEqual({ refused: 'a path that leaves the folder' })
    expect(resolveHtmlPreviewRequest(url('.env'), grants)).toEqual({ refused: 'a hidden file' })
    expect(resolveHtmlPreviewRequest(`nexgile-preview://${'0'.repeat(32)}/style.css`, grants)).toEqual({ refused: 'no such preview folder' })
    expect(resolveHtmlPreviewRequest(`kit://${token}/style.css`, grants)).toEqual({ refused: 'not a preview address' })
    expect(resolveHtmlPreviewRequest(url(''), grants)).toEqual({ refused: 'no file named' })
  })
})

describe('HtmlPreviewGrants', () => {
  it('gives one grant per folder, refuses what is not a folder, and keeps the newest', () => {
    expect(grants.grant(site)).toBe(token)
    expect(token).toMatch(/^[a-f0-9]{32}$/)
    expect(() => grants.grant(join(site, 'style.css'))).toThrow('is not a folder')
    expect(() => grants.grant('relative/folder')).toThrow('absolute path')
    for (let i = 0; i < HTML_PREVIEW_MAX_GRANTS; i++) {
      const folder = join(dir, `f${i}`)
      mkdirSync(folder)
      grants.grant(folder)
    }
    expect(grants.rootOf(token)).toBeUndefined()
  })
})

describe('answerHtmlPreviewRequest', () => {
  it('answers a file with its type, CORS for the frame and no sniffing; read-only', async () => {
    const css = await answerHtmlPreviewRequest({ url: url('style.css'), method: 'GET' }, grants)
    expect(css.status).toBe(200)
    expect(css.headers.get('Content-Type')).toBe('text/css; charset=utf-8')
    expect(css.headers.get('Access-Control-Allow-Origin')).toBe('*')
    expect(css.headers.get('X-Content-Type-Options')).toBe('nosniff')
    expect(await css.text()).toContain('rgb(255, 0, 0)')
    expect((await answerHtmlPreviewRequest({ url: url('style.css'), method: 'POST' }, grants)).status).toBe(405)
    expect((await answerHtmlPreviewRequest({ url: url('../secret.png'), method: 'GET' }, grants)).status).toBe(404)
    expect((await answerHtmlPreviewRequest({ url: url('img'), method: 'GET' }, grants)).status).toBe(404)
  })
})
