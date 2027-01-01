/**
 * A part of a program whose files get lost on the way (../late-files.ts), built by Vite as our apps are, with a server that loses them.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason. `NEXGILE_BROWSER=firefox` or `webkit` takes another
 * one, and `NEXGILE_BROWSER_AT=ws://…` one that runs elsewhere (`playwright run-server`): Chrome 153 keeps a loss that Chrome 159 does not.
 */
import { afterAll, beforeAll, describe, expect, test } from 'bun:test'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser, Page } from '@playwright/test'
import { build } from 'vite'
import { isLoadFailure } from '../../components/ui/lazy-part'
import { importsOf } from '../fetched-first'
import { checkBeginnings, lateFiles } from '../late-files'

const PROGRAM: Record<string, string> = {
  'index.html': '<!DOCTYPE html><html><head><meta charset="UTF-8"></head><body><p>Here</p><script type="module" src="./main.js"></script></body></html>',
  'main.js': `import { start } from './start.js'
    const parts = { one: () => import('./one.js'), two: () => import('./two.js').then((all) => all.two), alone: () => import('./alone.js'), start: () => import('./start-again.js') }
    window.see = (name) => parts[name]().then((part) => part.default, (error) => 'lost: ' + error.message)
    window.start = start`,
  'start.js': `export const start = { times: 0 }; start.times++`,
  'start-again.js': `import { start } from './start.js'; export default 'start ' + start.times`,
  'shared.js': `window.times = (window.times ?? 0) + 1; export const shared = () => 'shared ' + window.times`,
  'deep.js': `import { shared } from './shared.js'; export const deep = () => 'deep ' + shared()`,
  'deeper.js': `import { deep } from './deep.js'; export const deeper = () => 'deeper ' + deep()`,
  'one.js': `import { shared } from './shared.js'; import { deep } from './deep.js'; import './one.css'; export default 'one ' + shared() + ' ' + deep()`,
  'two.js': `import { deeper } from './deeper.js'; import { shared } from './shared.js'; export const two = { default: 'two ' + deeper() + shared().length }`,
  'one.css': 'p { color: rgb(1, 2, 3) }',
  'alone.js': `export default 'alone'`,
}

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const engine = (await import('@playwright/test'))[(process.env.NEXGILE_BROWSER ?? 'chromium') as 'chromium']
    return await (process.env.NEXGILE_BROWSER_AT ? engine.connect(process.env.NEXGILE_BROWSER_AT) : engine.launch())
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}
const browser = await launch()
if (typeof browser === 'string') console.warn(`[late-files.browser.test] skipped: the browser is not installed (${browser})`)
afterAll(async () => { if (typeof browser !== 'string') await browser.close() })

test('the files that one begins with: in every form that a bundler writes, with the list of Vite in front, and nothing that only looks like it', () => {
  const list = 'const __vite__mapDeps=(i,m=__vite__mapDeps,d=(m.f||(m.f=["assets/one.css"])))=>i.map(i=>d[i]);\n'
  expect(importsOf(`${list}import{a as b,c}from"./a.js";import * as d from './b.js'\nimport e,{f}from\`../c.js\`;import"./d.js";export{g}from"./e.js";const h="import './no.js'";import("./no.js")`))
    .toEqual(['./a.js', './b.js', '../c.js', './d.js', './e.js'])
  expect(importsOf('const a=`import "./tools.js"`;')).toEqual([])
  expect(importsOf('import{a}from"react";import"./b.js"')).toEqual([])
})

test('the build is refused when a file does not begin with what it needs', () => {
  const one = (code: string) => ({ 'assets/one.js': { type: 'chunk' as const, fileName: 'assets/one.js', code, imports: ['assets/two.js'] } })
  expect(() => checkBeginnings(one('import{a}from"./two.js";a()'))).not.toThrow()
  expect(() => checkBeginnings(one('const b=1;import{a}from"./two.js";a()'))).toThrow('assets/one.js does not begin with the files that it needs, such as assets/two.js')
})

describe.skipIf(typeof browser === 'string').each([
  { name: 'with the lists of Vite, as the web app', base: '/', modulePreload: undefined },
  { name: 'without them, as the Console', base: './', modulePreload: false as const },
])('parts whose files get lost, $name', ({ base, modulePreload }) => {
  let root = ''
  const files = new Map<string, string>()
  const named = (name: string) => [...files.keys()].find((file) => file.startsWith(`/assets/${name}-`))!
  beforeAll(async () => {
    root = mkdtempSync(join(tmpdir(), 'late-files-'))
    mkdirSync(join(root, 'src'))
    for (const [name, text] of Object.entries(PROGRAM)) writeFileSync(join(root, 'src', name), text)
    await build({
      root: join(root, 'src'), base, configFile: false, logLevel: 'silent', plugins: [lateFiles()],
      build: { outDir: join(root, 'dist'), target: 'es2022', ...(modulePreload === false && { modulePreload }), rolldownOptions: { output: { codeSplitting: { groups: ['start', 'shared', 'deep', 'deeper'].map((name) => ({ name, test: new RegExp(`/${name}\\.js$`) })) } } } },
    })
    files.set('/', readFileSync(join(root, 'dist', 'index.html'), 'utf8'))
    for (const file of readdirSync(join(root, 'dist', 'assets'))) files.set(`/assets/${file}`, readFileSync(join(root, 'dist', 'assets', file), 'utf8'))
  }, 30_000)
  afterAll(() => rmSync(root, { recursive: true, force: true }))

  /** `lost.file` is lost while it stands there: with a status, or 0 for a connection that is cut. */
  async function opened(look: (at: { page: Page; lost: { file?: string; status: number }; asked: string[]; see(name: string): Promise<string> }) => Promise<void>) {
    const lost: { file?: string; status: number } = { status: 0 }
    const asked: string[] = []
    const server = createServer((request, response) => {
      const path = request.url!
      asked.push(path)
      const isLost = path === lost.file
      if (isLost && lost.status === 0) return void request.socket.destroy()
      response.writeHead(isLost ? lost.status : files.has(path) ? 200 : 404, {
        'content-type': path === '/' || isLost ? 'text/html' : path.endsWith('.css') ? 'text/css' : 'text/javascript',
        'content-security-policy': "default-src 'none'; script-src 'self'; style-src 'self'; connect-src 'self'",
        'cache-control': isLost || path === '/' ? 'no-store' : 'public, max-age=31536000, immutable',
      })
      response.end(isLost ? 'Away' : files.get(path))
    })
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    const context = await (browser as Browser).newContext()
    const page = await context.newPage()
    try {
      await page.goto(`http://127.0.0.1:${(server.address() as AddressInfo).port}/`)
      await page.waitForFunction(() => 'see' in window)
      await look({ page, lost, asked, see: (name) => page.evaluate((name) => (window as never as { see(name: string): Promise<string> }).see(name), name) })
    } finally {
      await context.close()
      server.closeAllConnections()
      server.close()
    }
  }

  test('nothing gets lost: each part runs, each file is fetched once and runs once, and the start is not fetched again', async () => {
    await opened(async ({ page, asked, see }) => {
      expect(await see('one')).toBe('one shared 1 deep shared 1')
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('p')!).color)).toBe('rgb(1, 2, 3)')
      expect(await see('two')).toBe('two deeper deep shared 18')
      expect(await see('alone')).toBe('alone')
      expect(await see('one')).toBe('one shared 1 deep shared 1')
      expect(await see('start')).toBe('start 1')
      // the WebKit of Playwright has no store on a disk, and asks again for a script that it has read
      const most = process.env.NEXGILE_BROWSER === 'webkit' && modulePreload === false ? 2 : 1
      for (const file of files.keys()) expect([file, Math.max(1, Math.ceil(asked.filter((one) => one === file).length / most))]).toEqual([file, 1])
    })
  }, 30_000)

  test.each([0, 404, 502])('a file that another one needs is lost (%i): the part says so in the words of a browser, and comes the next time, as does every other one that needs the file', async (status) => {
    await opened(async ({ lost, asked, see }) => {
      Object.assign(lost, { file: named('shared'), status })
      const said = await see('one')
      expect(said).toStartWith('lost: ')
      expect(isLoadFailure(new Error(said))).toBe(true)
      expect(await see('two')).toStartWith('lost: ')
      delete lost.file
      expect(await see('one')).toBe('one shared 1 deep shared 1')
      expect(await see('two')).toBe('two deeper deep shared 18')
      expect(asked.filter((one) => one === '/')).toHaveLength(1)
    })
  }, 30_000)

  test('the file of a part that needs no other is lost, and a deep one: they come the next time too', async () => {
    await opened(async ({ lost, see }) => {
      for (const [file, part, text] of [['alone', 'alone', 'alone'], ['deeper', 'two', 'two deeper deep shared 18']] as const) {
        Object.assign(lost, { file: named(file), status: 0 })
        expect(await see(part)).toStartWith('lost: ')
        delete lost.file
        expect(await see(part)).toBe(text)
      }
    })
  }, 30_000)

  test('a file that is lost for a moment is asked for again before anybody hears of it', async () => {
    await opened(async ({ lost, see }) => {
      Object.assign(lost, { file: named('shared'), status: 502 })
      const seen = see('one')
      await new Promise((resolve) => { setTimeout(resolve, 200) })
      delete lost.file
      expect(await seen).toBe('one shared 1 deep shared 1')
    })
  }, 30_000)

  test.skipIf(modulePreload === undefined)('a gateway answers with its own page for signing in: that is no file of the program, and the part comes the next time', async () => {
    await opened(async ({ lost, see }) => {
      Object.assign(lost, { file: named('shared'), status: 200 })
      expect(await see('one')).toStartWith('lost: ')
      delete lost.file
      expect(await see('one')).toBe('one shared 1 deep shared 1')
    })
  }, 30_000)

  test('a style sheet that is lost comes the next time, in its own place', async () => {
    await opened(async ({ page, lost, see }) => {
      Object.assign(lost, { file: [...files.keys()].find((file) => file.endsWith('.css')), status: 502 })
      const said = await see('one')
      expect(isLoadFailure(new Error(said))).toBe(true)
      delete lost.file
      expect(await see('one')).toBe('one shared 1 deep shared 1')
      expect(await page.evaluate(() => getComputedStyle(document.querySelector('p')!).color)).toBe('rgb(1, 2, 3)')
      expect(await page.locator('link[rel="stylesheet"]').count()).toBe(1)
    })
  }, 30_000)

  test('without any network the part says so at once, and comes when it is back', async () => {
    await opened(async ({ page, see }) => {
      await page.context().setOffline(true)
      const began = Date.now()
      expect(await see('two')).toStartWith('lost: ')
      expect(Date.now() - began).toBeLessThan(400)
      await page.context().setOffline(false)
      expect(await see('two')).toBe('two deeper deep shared 18')
    })
  }, 30_000)
})
