/** The feedback button's files as the web app serves them (BTN-2, build/feedback-button.ts). */
import { afterAll, describe, expect, test } from 'bun:test'
import { cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { feedbackButtonFiles, RELEASED_DIR, webFeedbackButton } from '../feedback-button'

const releases = JSON.parse(readFileSync(join(RELEASED_DIR, 'versions.json'), 'utf8')) as { version: string; files: Record<string, string> }[]
const newest = `feedback-${releases.at(-1)!.version}.js`
const copy = mkdtempSync(join(tmpdir(), 'feedback-button-'))
afterAll(() => rmSync(copy, { recursive: true, force: true }))

describe('the files of the feedback button', () => {
  test('every file of every released version', () => {
    expect([...feedbackButtonFiles().keys()]).toEqual(releases.flatMap(({ files }) => Object.keys(files)))
    expect(feedbackButtonFiles().get(newest)!.toString()).toContain('nexgile-feedback')
  })

  test('one that changed after it was released is refused, as every page that names its hash would do', () => {
    cpSync(RELEASED_DIR, copy, { recursive: true })
    expect(feedbackButtonFiles(copy).size).toBe(feedbackButtonFiles().size)
    writeFileSync(join(copy, releases.at(-1)!.version, newest), 'something else')
    expect(() => feedbackButtonFiles(copy)).toThrow(`${newest} is not the file that was released`)
    rmSync(join(copy, releases.at(-1)!.version, newest))
    expect(() => feedbackButtonFiles(copy)).toThrow('ENOENT')
  })

  test('the build has them at /button/', () => {
    const emitted: { type: string; fileName: string; source: Buffer }[] = []
    const { generateBundle } = webFeedbackButton() as unknown as { generateBundle(this: unknown): void }
    generateBundle.call({ emitFile: (file: (typeof emitted)[number]) => emitted.push(file) })
    expect(emitted.map(({ fileName }) => fileName)).toEqual([...feedbackButtonFiles().keys()].map((name) => `button/${name}`))
    expect(emitted[0]!.type).toBe('asset')
  })

  test('the development server gives them to any page, and nothing else', async () => {
    type Handler = (req: IncomingMessage, res: ServerResponse, next: () => void) => void
    let path = ''
    let handler: Handler = () => {}
    const { configureServer } = webFeedbackButton() as unknown as { configureServer(server: unknown): void }
    configureServer({ middlewares: { use: (at: string, given: Handler) => ((path = at), (handler = given)) } })
    // as Vite's own server does it: the handler sees the address without the path that it stands under
    const server: Server = createServer((req, res) => {
      req.url = req.url!.slice(path.length - 1)
      handler(req, res, () => res.writeHead(404).end())
    })
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve))
    const ask = (name: string, method = 'GET') => fetch(`http://127.0.0.1:${(server.address() as AddressInfo).port}/button/${name}`, { method })
    try {
      const file = await ask(`${newest}?x=1`)
      expect([file.status, file.headers.get('access-control-allow-origin'), file.headers.get('cross-origin-resource-policy'), file.headers.get('content-type')]).toEqual([200, '*', 'cross-origin', 'text/javascript; charset=utf-8'])
      expect(await file.text()).toBe(feedbackButtonFiles().get(newest)!.toString())
      const head = await ask(newest, 'HEAD')
      expect([head.status, await head.text()]).toEqual([200, ''])
      for (const [name, method] of [['feedback-0.0.0.js'], ['versions.json'], ['../package.json'], [newest, 'POST']]) expect((await ask(name!, method)).status, name).toBe(404)
    } finally {
      server.close()
    }
  })
})
