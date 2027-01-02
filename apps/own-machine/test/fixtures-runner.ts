/**
 * MCH-11: a runner that answers its health check, holds its port with the certificate that it was given, says what it got, and stops when its input ends: what the keeper
 * sees of a real one. `GET /env` and `GET /fetch?url=` (through its proxy) on the health port are for the tests.
 */
import { mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

const env = process.env
const token = readFileSync(env.NEXGILE_RUNNER_CREDENTIAL_FILE!, 'utf8')
mkdirSync(join(env.NEXGILE_RUNNER_DATA_DIR!, 'workspace'), { recursive: true })
Bun.serve({
  hostname: env.NEXGILE_RPC_HOST!,
  port: Number(env.NEXGILE_RPC_PORT),
  tls: { cert: readFileSync(env.NEXGILE_RPC_TLS_CERT!, 'utf8'), key: readFileSync(env.NEXGILE_RPC_TLS_KEY!, 'utf8') },
  fetch: () => new Response('rpc'),
})
Bun.serve({
  hostname: env.NEXGILE_HEALTH_HOST!,
  port: Number(env.NEXGILE_HEALTH_PORT),
  async fetch(request) {
    const url = new URL(request.url)
    if (url.pathname === '/health') return Response.json({ status: 'ok' })
    if (url.pathname === '/env') return Response.json({ env, tokenLength: token.length, cwd: process.cwd(), pid: process.pid })
    if (url.pathname === '/fetch') {
      try {
        const r = await fetch(url.searchParams.get('url')!, { signal: AbortSignal.timeout(5_000) })
        return Response.json({ status: r.status, text: (await r.text()).slice(0, 200) })
      } catch (err) {
        return Response.json({ error: (err as Error).message })
      }
    }
    if (url.pathname === '/child') return Response.json({ pid: Bun.spawn([process.execPath, '-e', 'setInterval(() => {}, 1000)'], { stdio: ['ignore', 'ignore', 'ignore'] }).pid })
    // a program of the system outside of its disk, with nothing of this one in its environment and in no family of it
    if (url.pathname === '/stray') {
      const stray = Bun.spawn(['/bin/sleep', '3000'], { cwd: '/', env: {}, detached: true, stdio: ['ignore', 'ignore', 'ignore'] })
      stray.unref()
      return Response.json({ pid: stray.pid })
    }
    if (url.pathname === '/die') setTimeout(() => process.exit(Number(url.searchParams.get('code') ?? 1)), 20)
    if (url.pathname === '/deaf') isDeaf = true
    return new Response('ok')
  },
})
let isDeaf = false
const leave = () => isDeaf || process.exit(0)
process.stdin.on('end', leave).resume()
;(process as NodeJS.EventEmitter).on('SIGTERM', leave)
console.log('the runner began')
