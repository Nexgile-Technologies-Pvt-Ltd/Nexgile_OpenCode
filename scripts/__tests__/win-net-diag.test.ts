/**
 * TEMPORARY diagnostic for DSK-06 / DSK-12 (only on the claude/project-thread-j4wyxn CI branch, never main).
 * Bun 1.3.10 crashes on Windows and macOS right after scripts/cloud-dev services.test.ts "a health probe
 * reads the status line…". Each variant runs in its own `bun` child, so a crash shows as its exit code
 * instead of ending this run. Every variant repeats its scenario, then calls Bun.serve a few times (the
 * crash was in malloc under Bun.serve's listen, so the heap was damaged earlier).
 */
import { describe, expect, it } from 'bun:test'
import { join } from 'node:path'

const processes = JSON.stringify(join(import.meta.dir, '..', 'cloud-dev', 'processes.ts'))

const nodeServers = `
const { createServer } = await import('node:net')
const listen = (onConnection) => new Promise((r) => {
  const server = createServer(onConnection)
  server.listen(0, '127.0.0.1', () => r({ port: server.address().port, close: () => server.close() }))
})`

const bunServers = `
const listen = (onOpen) => {
  const server = Bun.listen({ hostname: '127.0.0.1', port: 0, socket: { open: onOpen, data() {}, close() {}, error() {} } })
  return { port: server.port, close: () => server.stop(true) }
}`

/** probeStatus as in processes.ts, but no destroy() on a socket that is already closed. */
const guardedProbe = `
const { connect } = await import('node:net')
function probe(url, timeoutMs) {
  const u = new URL(url)
  return new Promise((res, rej) => {
    let settled = false
    const finish = (error, status) => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      if (!socket.destroyed) socket.destroy()
      if (error) rej(error); else res(status)
    }
    const socket = connect(Number(u.port || 80), u.hostname)
    const timer = setTimeout(() => finish(new Error('no answer within ' + timeoutMs + ' ms')), timeoutMs)
    let head = ''
    socket.setEncoding('latin1')
    socket.on('connect', () => socket.write('GET ' + u.pathname + ' HTTP/1.1\\r\\nHost: ' + u.host + '\\r\\nConnection: close\\r\\n\\r\\n'))
    socket.on('data', (chunk) => { head += chunk; const s = /^HTTP\\/1\\.[01] (\\d{3})/.exec(head); if (s) finish(null, Number(s[1])); else if (head.includes('\\r\\n') || head.length > 64) finish(new Error('the answer is not HTTP')) })
    socket.on('error', (e) => finish(new Error(e.code ?? e.message)))
    socket.on('close', () => finish(new Error(head ? 'the answer is not HTTP' : 'closed without an answer')))
  })
}`

/** The same probe over Bun.connect. */
const bunProbe = `
function probe(url, timeoutMs) {
  const u = new URL(url)
  return new Promise((res, rej) => {
    let settled = false, head = '', sock
    const finish = (error, status) => { if (settled) return; settled = true; clearTimeout(timer); try { sock?.end() } catch {} ; if (error) rej(error); else res(status) }
    const timer = setTimeout(() => finish(new Error('no answer within ' + timeoutMs + ' ms')), timeoutMs)
    Bun.connect({ hostname: u.hostname, port: Number(u.port || 80), socket: {
      open(s) { sock = s; s.write('GET ' + u.pathname + ' HTTP/1.1\\r\\nHost: ' + u.host + '\\r\\nConnection: close\\r\\n\\r\\n') },
      data(s, d) { head += Buffer.from(d).toString('latin1'); const m = /^HTTP\\/1\\.[01] (\\d{3})/.exec(head); if (m) finish(null, Number(m[1])); else if (head.includes('\\r\\n') || head.length > 64) finish(new Error('the answer is not HTTP')) },
      close() { finish(new Error(head ? 'the answer is not HTTP' : 'closed without an answer')) },
      error(s, e) { finish(new Error(e.code ?? e.message)) },
      connectError(s, e) { finish(new Error(e.code ?? e.message)) },
    } }).catch(e => finish(new Error(e.code ?? e.message)))
  })
}`

const currentProbe = `const { probeStatus: probe } = await import(${processes})`

function scenario(servers: string, probe: string, which: Array<'closes' | 'notHttp' | 'silent'>, closeSocket: 'destroy' | 'end' = 'destroy'): string {
  const isBun = servers === bunServers
  const closer = isBun ? (closeSocket === 'destroy' ? 's => s.terminate()' : 's => s.end()') : (closeSocket === 'destroy' ? 's => s.destroy()' : 's => s.end()')
  const notHttp = isBun ? `s => { s.write('SSH-2.0-OpenSSH_9.6\\r\\n'); s.end() }` : `s => s.end('SSH-2.0-OpenSSH_9.6\\r\\n')`
  return `${servers}
${probe}
const results = {}
for (let round = 0; round < 5; round++) {
  const http = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response(null, { status: 204 }) })
  const servers = { closes: ${which.includes('closes') ? `await listen(${closer})` : 'null'}, notHttp: ${which.includes('notHttp') ? `await listen(${notHttp})` : 'null'}, silent: ${which.includes('silent') ? 'await listen(() => {})' : 'null'} }
  const out = []
  out.push(await probe('http://127.0.0.1:' + http.port + '/healthz', 2000).catch(e => e.message))
  if (servers.silent) out.push(await probe('http://127.0.0.1:' + servers.silent.port + '/', 300).catch(e => e.message))
  if (servers.closes) out.push(await probe('http://127.0.0.1:' + servers.closes.port + '/', 2000).catch(e => e.message))
  if (servers.notHttp) out.push(await probe('http://127.0.0.1:' + servers.notHttp.port + '/', 2000).catch(e => e.message))
  http.stop(true)
  for (const s of Object.values(servers)) s?.close()
  results['round' + round] = out.join(' | ')
}
for (let i = 0; i < 20; i++) { const s = Bun.serve({ port: 0, hostname: '127.0.0.1', fetch: () => new Response('ok') }); await fetch('http://127.0.0.1:' + s.port + '/').then(r => r.text()); s.stop(true) }
console.log('RESULT ' + JSON.stringify(results))
`
}

const variants: Record<string, string> = {
  'A current probe, node:net servers, all three': scenario(nodeServers, currentProbe, ['silent', 'closes', 'notHttp']),
  'B current probe, node:net, closes only': scenario(nodeServers, currentProbe, ['closes']),
  'C current probe, node:net, notHttp only': scenario(nodeServers, currentProbe, ['notHttp']),
  'D current probe, node:net, silent only': scenario(nodeServers, currentProbe, ['silent']),
  'E guarded probe, node:net servers, all three': scenario(nodeServers, guardedProbe, ['silent', 'closes', 'notHttp']),
  'F current probe, Bun.listen servers, all three': scenario(bunServers, currentProbe, ['silent', 'closes', 'notHttp']),
  'G Bun.connect probe, node:net servers, all three': scenario(nodeServers, bunProbe, ['silent', 'closes', 'notHttp']),
  'H Bun.connect probe, Bun.listen servers, all three': scenario(bunServers, bunProbe, ['silent', 'closes', 'notHttp']),
  'I current probe, node:net, closes by end()': scenario(nodeServers, currentProbe, ['closes'], 'end'),
}

describe('DIAG: Bun net crash after the health probe (temporary, CI branch only)', () => {
  for (const [name, script] of Object.entries(variants)) {
    it(name, async () => {
      const child = Bun.spawn([process.execPath, '-e', script], { stdout: 'pipe', stderr: 'pipe', env: process.env })
      const timer = setTimeout(() => child.kill(), 60_000)
      const [out, err, code] = await Promise.all([new Response(child.stdout).text(), new Response(child.stderr).text(), child.exited])
      clearTimeout(timer)
      const crashed = /panic|Segmentation fault|oh no: Bun has crashed/.test(err)
      console.log(`DIAG ${process.platform} | ${name} | exit=${code} signal=${child.signalCode ?? ''} crashed=${crashed} | ${out.trim().split('\n').find(l => l.startsWith('RESULT')) ?? '(no result)'} | ${crashed ? err.split('\n').filter(l => /panic|bun\.report/.test(l)).join(' ') : err.trim().slice(0, 300)}`)
      expect(true).toBe(true)
    }, 90_000)
  }
})
