/** The service worker as the web app serves it (EVR-1, build/service-worker.ts). */
import { describe, expect, test } from 'bun:test'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { buildServiceWorker, SERVICE_WORKER_FILE, webServiceWorker, workerWords } from '../service-worker'

describe('the service worker', () => {
  test('is one small script that loads nothing else and names no other site', async () => {
    const script = await buildServiceWorker({ minify: true })
    expect(script).not.toMatch(/\bimport\s*[({'"]|\bimportScripts\b|\brequire\(/)
    expect(script.match(/https?:\/\/[^'"`\s]+/g) ?? []).toEqual([])
    // a worker is read anew at each visit
    expect(script.length).toBeLessThan(16_000)
    // it keeps no pages
    expect(script).not.toMatch(/\bcaches\b/)
    // every address is asked for once: with the browser's preload the way back from a sign-in would be asked for twice (`push.e2e.ts` signs in with it)
    expect(script).not.toContain('navigationPreload')
    expect(() => new Function(script)).not.toThrow()
  }, 30_000)

  test('says its few words in every language of the app, English first, and a missing one fails the build', () => {
    const words = workerWords()
    expect(words[0]).toMatchObject({ lang: 'en', news: expect.any(String), open: expect.any(String), offlineAgain: expect.any(String) })
    const folder = mkdtempSync(join(tmpdir(), 'worker-words-'))
    try {
      writeFileSync(join(folder, 'en.json'), JSON.stringify({ 'web.push.news': 'News' }))
      expect(() => workerWords(folder)).toThrow('en.json has no web.push.open')
      const all = { 'web.push.news': 'News', 'web.push.open': 'Open', 'web.push.offline.title': 'Title', 'web.push.offline.text': 'Text', 'web.push.offline.again': 'Again' }
      writeFileSync(join(folder, 'en.json'), JSON.stringify(all))
      // EVR-5: a language that lacks one of them, or has one that does not fit, says none of them
      writeFileSync(join(folder, 'de.json'), JSON.stringify({ ...all, 'web.push.news': 'Neues' }))
      writeFileSync(join(folder, 'fr.json'), JSON.stringify({ ...all, 'web.push.open': '<b>Ouvrir</b>' }))
      writeFileSync(join(folder, 'it.json'), JSON.stringify({ 'web.push.news': 'Novità' }))
      expect(workerWords(folder).map(({ lang, news }) => [lang, news])).toEqual([['en', 'News'], ['de', 'Neues']])
    } finally {
      rmSync(folder, { recursive: true, force: true })
    }
  })

  test('the build has it at its fixed address', async () => {
    const emitted: { type: string; fileName: string; source: string }[] = []
    const { generateBundle } = webServiceWorker() as unknown as { generateBundle(this: unknown): Promise<void> }
    await generateBundle.call({ emitFile: (file: (typeof emitted)[number]) => emitted.push(file) })
    expect(emitted.map(({ type, fileName }) => ({ type, fileName }))).toEqual([{ type: 'asset', fileName: SERVICE_WORKER_FILE }])
  }, 30_000)

  test('the development server gives it to a page, to be asked for anew each time', async () => {
    type Handler = (req: IncomingMessage, res: ServerResponse, next: (error?: unknown) => void) => void
    let handler: Handler | undefined
    const { configureServer } = webServiceWorker() as unknown as { configureServer(server: { middlewares: { use(path: string, h: Handler): void } }): void }
    configureServer({ middlewares: { use: (path, h) => { if (path === `/${SERVICE_WORKER_FILE}`) handler = h } } })
    const server = createServer((req, res) => {
      req.url = '/'
      handler!(req, res, (error) => { res.statusCode = error ? 500 : 404; res.end() })
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    try {
      const at = `http://127.0.0.1:${(server.address() as AddressInfo).port}`
      const answer = await fetch(at)
      expect(answer.headers.get('content-type')).toContain('text/javascript')
      expect(answer.headers.get('cache-control')).toBe('no-cache')
      expect(await answer.text()).toContain('notificationclick')
      expect((await fetch(at, { method: 'POST' })).status).toBe(404)
    } finally {
      server.close()
    }
  }, 30_000)
})
