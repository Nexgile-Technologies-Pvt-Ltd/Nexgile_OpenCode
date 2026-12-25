/** Starts a program that another person wrote, gives it nothing but what it needs, and ends it with all that it has started. */
import { spawn, spawnSync } from 'node:child_process'

export interface Ended { exit: number | null; out: string; error: string; seconds: number; /** It was ended because its time was over. */ late: boolean }

/** What a program needs to start and to reach the network, and none of it is a secret of the developer. */
const PASSED_ON = ['PATH', 'SystemRoot', 'ComSpec', 'PATHEXT', 'TEMP', 'TMP', 'LANG', 'HTTPS_PROXY', 'HTTP_PROXY', 'NO_PROXY', 'https_proxy', 'http_proxy', 'no_proxy', 'NODE_EXTRA_CA_CERTS', 'SSL_CERT_FILE']

/** With a home of its own, so that no program finds a login of the developer there. */
export function cleanEnvironment(home: string, more: Record<string, string>, from: NodeJS.ProcessEnv = process.env): Record<string, string> {
  return { ...Object.fromEntries(PASSED_ON.flatMap((name) => (from[name] === undefined ? [] : [[name, from[name]]]))), HOME: home, USERPROFILE: home, ...more }
}

/** Only the end is of interest: the reason of an error stands there. */
const KEPT = 2_000_000
const keep = (before: string, more: Buffer): string => (before + more.toString('utf8')).slice(-KEPT)

export function runProgram([program, ...args]: readonly string[], { cwd, env, input = '', seconds, signal }: { cwd: string; env: Record<string, string>; input?: string; seconds: number; /** Ctrl+C. */ signal?: AbortSignal }): Promise<Ended> {
  signal?.throwIfAborted()
  const began = performance.now()
  return new Promise((done, failed) => {
    // a group of its own, so that what it starts ends with it
    const child = spawn(program!, args, { cwd, env, detached: process.platform !== 'win32', stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let [out, error, late] = ['', '', false]
    const endAll = () => {
      if (child.pid === undefined) return
      if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(child.pid), '/t', '/f'])
      else try { process.kill(-child.pid, 'SIGKILL') } catch { /* it has just ended */ }
    }
    const limit = setTimeout(() => { late = true; endAll() }, seconds * 1000)
    signal?.addEventListener('abort', endAll, { once: true })
    child.stdout.on('data', (more: Buffer) => { out = keep(out, more) })
    child.stderr.on('data', (more: Buffer) => { error = keep(error, more) })
    // a program that does not read what it is given
    child.stdin.on('error', () => {})
    child.on('error', (cause) => { clearTimeout(limit); failed(cause) })
    child.on('exit', endAll)
    child.on('close', (exit) => {
      clearTimeout(limit)
      signal?.removeEventListener('abort', endAll)
      if (signal?.aborted) failed(signal.reason as Error)
      else done({ exit, out, error, late, seconds: (performance.now() - began) / 1000 })
    })
    child.stdin.end(input)
  })
}
