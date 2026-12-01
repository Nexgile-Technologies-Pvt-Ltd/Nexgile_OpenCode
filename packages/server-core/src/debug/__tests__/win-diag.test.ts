/**
 * CI-branch diagnostic for DSK-06, never for main: what Bun's WebSocket clients receive on Windows,
 * from Bun.serve (apps/cli client.test.ts "invoke rejects on server error") and from Node's inspector
 * (debug-session.integration.test.ts: an evaluate that throws, a breakpoint set while running).
 */
import { describe, it } from 'bun:test'
import { spawn } from 'node:child_process'
import { mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import WsClient from 'ws'
import { urlRegexForPath } from '../node-adapter'

const log = (...a: unknown[]) => console.log('[win-diag]', ...a)

describe('win-diag', () => {
  it('Bun.serve replies of each size, sent in the message handler and after it', async () => {
    const server = Bun.serve({
      port: 0,
      fetch(req, s) { return s.upgrade(req) ? undefined : new Response('no', { status: 404 }) },
      websocket: {
        message(ws, message) {
          const [mode, n] = String(message).split(':')
          const payload = `${mode}:${n}:`.padEnd(Number(n), 'x')
          if (mode === 'in') log('server send in handler', n, ws.send(payload))
          else setTimeout(() => log('server send later', n, ws.send(payload)), 0)
        },
      },
    })
    const client = new globalThis.WebSocket(`ws://127.0.0.1:${server.port}`)
    await new Promise<void>((resolve, reject) => { client.onopen = () => resolve(); client.onerror = () => reject(new Error('open failed')) })
    const got = new Set<string>()
    client.onmessage = e => { got.add(String(e.data).split(':').slice(0, 2).join(':')) }
    const missing: string[] = []
    for (const mode of ['in', 'later']) {
      for (const n of [100, 125, 126, 127, 147, 300, 70_000]) {
        const key = `${mode}:${n}`
        client.send(key)
        const until = Date.now() + 1000
        while (!got.has(key) && Date.now() < until) await Bun.sleep(10)
        if (!got.has(key)) missing.push(key)
      }
    }
    log('Bun.serve -> WebSocket: missing', missing.join(' ') || 'none')
    client.close()
    server.stop(true)
  }, 30_000)

  it('Node inspector over ws: an evaluate that throws, and a breakpoint set while running', async () => {
    const node = Bun.which('node')
    if (!node) { log('no node'); return }
    const dir = realpathSync.native(mkdtempSync(join(tmpdir(), 'win-diag-')))
    const program = join(dir, 'loop.mjs')
    writeFileSync(program, 'let n = 0\nsetInterval(() => {\n  n++\n}, 10)\n')
    const child = spawn(node, ['--inspect-brk=127.0.0.1:0', program], { stdio: ['ignore', 'ignore', 'pipe'] })
    try {
      const url = await new Promise<string>((resolve, reject) => {
        let err = ''
        child.stderr!.on('data', d => { err += d; const m = /ws:\/\/\S+/.exec(err); if (m) resolve(m[0]) })
        setTimeout(() => reject(new Error(`no inspector URL: ${err}`)), 5000)
      })
      const ws = new WsClient(url, { perMessageDeflate: false })
      await new Promise<void>((resolve, reject) => { ws.once('open', () => resolve()); ws.once('error', reject) })
      let id = 0
      const pending = new Map<number, (m: any) => void>()
      const events: any[] = []
      ws.on('message', (data: unknown) => {
        const text = String(data)
        const m = JSON.parse(text)
        if (m.id !== undefined) {
          pending.get(m.id)?.(m)
          pending.delete(m.id)
          return
        }
        events.push(m)
        if (m.method === 'Debugger.scriptParsed' && String(m.params.url).includes('loop')) log('scriptParsed', m.params.url)
        if (m.method === 'Debugger.paused') log('paused', m.params.reason, m.params.callFrames[0]?.location?.lineNumber)
      })
      const send = (method: string, params: Record<string, unknown> = {}, timeout = 3000) => new Promise<any>(resolve => {
        const n = ++id
        pending.set(n, resolve)
        ws.send(JSON.stringify({ id: n, method, params }))
        setTimeout(() => { if (pending.delete(n)) resolve(null) }, timeout)
      })
      const waitPaused = async (after: number, ms: number) => {
        const until = Date.now() + ms
        while (Date.now() < until) {
          const p = events.slice(after).find(e => e.method === 'Debugger.paused')
          if (p) return p
          await Bun.sleep(20)
        }
        return null
      }
      await send('Runtime.enable')
      await send('Debugger.enable')
      await send('Runtime.runIfWaitingForDebugger')
      const start = await waitPaused(0, 5000)
      log('start pause', !!start)
      if (start) {
        const callFrameId = start.params.callFrames[0].callFrameId
        for (const expression of ['1 + 1', 'missingName']) {
          for (const generatePreview of [false, true]) {
            const r = await send('Debugger.evaluateOnCallFrame', { callFrameId, expression, generatePreview, silent: false })
            log('evaluate', JSON.stringify(expression), 'preview', generatePreview, r ? `answer ${JSON.stringify(r).length} bytes: ${JSON.stringify(r).slice(0, 200)}` : 'NO ANSWER in 3 s')
          }
        }
        const r = await send('Runtime.evaluate', { expression: 'missingName', generatePreview: true })
        log('Runtime.evaluate missingName', r ? `answer ${JSON.stringify(r).length} bytes` : 'NO ANSWER in 3 s')
        await send('Debugger.resume')
      }
      await Bun.sleep(300)
      const urlRegex = urlRegexForPath(program)
      log('program', program, 'urlRegex', urlRegex)
      const before = events.length
      const set = await send('Debugger.setBreakpointByUrl', { urlRegex, lineNumber: 2, condition: '' })
      log('setBreakpointByUrl', JSON.stringify(set))
      const hit = await waitPaused(before, 3000)
      log('breakpoint while running', hit ? `hit, line ${hit.params.callFrames[0].location.lineNumber}` : 'never hit in 3 s')
      ws.close()
    } finally {
      child.kill('SIGKILL')
      await new Promise(resolve => child.once('exit', resolve))
      try { rmSync(dir, { recursive: true, force: true }) } catch (error) { log('rm', String(error)) }
    }
  }, 60_000)
})
