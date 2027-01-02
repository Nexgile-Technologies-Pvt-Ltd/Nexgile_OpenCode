/**
 * What a program finds that opens the links of an email before their person does (../opened-first.ts), in Chromium.
 *
 * Needs Chromium (`npx playwright install chromium`); without it these tests are skipped with that reason.
 */
import { afterAll, beforeEach, describe, expect, test } from 'bun:test'
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Browser } from '@playwright/test'
import { linksIn, type OpenedFirst, openFirst } from '../opened-first'

async function launch(): Promise<Browser | string> {
  if (process.platform === 'win32') return "Playwright's Chromium launch never connects under Bun on Windows"
  try {
    const { chromium } = await import('@playwright/test')
    return await chromium.launch()
  } catch (error) {
    return error instanceof Error ? error.message.split('\n')[0]! : String(error)
  }
}

const browser = await launch()
if (typeof browser === 'string') console.warn(`[opened-first.browser.test] skipped: Chromium is not installed (${browser})`)
const folder = mkdtempSync(join(tmpdir(), 'opened-first-'))
let asked: string[] = []
const page = (body: string): Response => new Response(`<!doctype html><link rel="icon" href="data:,"><body>${body}</body>`, { headers: { 'content-type': 'text/html' } })
const server = Bun.serve({
  port: 0,
  fetch(request) {
    const { pathname } = new URL(request.url)
    asked.push(`${request.method} ${pathname}`)
    if (pathname === '/asks') return page('<h1>Stop these emails?</h1><button onclick="fetch(\'/stop\', { method: \'POST\' })">Stop</button><a href="/settings?tab=1">Settings</a><a href="https://example.test/">Elsewhere</a>')
    if (pathname === '/does') return page('<h1>Done</h1><script>fetch("/stop" + location.hash.slice(1), { method: "POST" })</script>')
    if (pathname === '/moves') return Response.redirect('/asks', 302)
    return new Response('', { status: pathname.startsWith('/stop') ? 202 : pathname === '/settings' ? 200 : 404 })
  },
})
const origin = `http://127.0.0.1:${server.port}`
beforeEach(() => { asked = [] })
afterAll(async () => {
  if (typeof browser !== 'string') await browser.close()
  await server.stop(true)
  rmSync(folder, { recursive: true, force: true })
})

test('the links of an email to our own pages, each once, without what stands around them', () => {
  const email = `Open it: ${origin}/invite#token=a_b-c\n(or ${origin}/settings?a=1&b=2).\n<a href="${origin}/settings?a=1&amp;b=2">here</a> ${origin}x/ https://example.test/asks "${origin}"`
  expect(linksIn(email, [origin])).toEqual([`${origin}/invite#token=a_b-c`, `${origin}/settings?a=1&b=2`, origin])
  expect(linksIn('nothing', [origin])).toEqual([])
})

describe.skipIf(typeof browser === 'string')('a link that is opened first', () => {
  const open = (...paths: string[]): Promise<OpenedFirst[]> => openFirst(browser as Browser, paths.map((path) => origin + path), join(folder, 'log.jsonl'))

  test('a page that asks is only looked at: no button is pressed, and the links on it are asked for', async () => {
    const [one] = await open('/asks#t=secret')
    expect(one).toEqual({ link: `${origin}/asks#…`, head: 200, get: 200, sent: [], at: `${origin}/asks#…`, shows: 'Stop these emails? StopSettingsElsewhere', further: [`${origin}/settings?… 200`] })
    expect(asked).toEqual(['HEAD /asks', 'GET /asks', 'GET /asks', 'GET /settings'])
  })

  test('a page that does by itself what its person should do is found, and the secret stands in no file', async () => {
    const [moved, does] = await open('/moves', '/does?x=secret#-now')
    expect(moved).toMatchObject({ head: 302, get: 302, at: `${origin}/asks`, sent: [] })
    expect(does).toMatchObject({ link: `${origin}/does?…#…`, sent: ['POST /stop-now 202'], shows: 'Done' })
    const log = join(folder, 'log.jsonl')
    expect(existsSync(log) && readFileSync(log, 'utf8')).not.toContain('secret')
    expect(readFileSync(log, 'utf8').trim().split('\n')).toHaveLength(3)
  })
})
