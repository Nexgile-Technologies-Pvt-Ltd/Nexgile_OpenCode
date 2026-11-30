/**
 * The test runner (test-runner.ts) in a process of its own, so a test can measure the gateway's memory without the
 * runner's (its replay buffer keeps what it pushes). It accepts every token and up to 5,000 clients, answers
 * `sessions:get` with its arguments, prints `READY <rpcUrl> <healthUrl>` on stdout, and reads commands, one per stdin line:
 * - `stream <count> <bytes>`: pushes `sessions:unreadSummaryChanged` `count` times with a `bytes`-long string;
 * - `rate <perSecond> <seconds>`: pushes a small event to every client at `perSecond` for `seconds`, each with its
 *   send time (`at`, from `performance.timeOrigin + performance.now()`), then prints `DONE`;
 * - `exit`.
 * `startRunnerProcess()` starts it and gives the endpoint, `send(line)` and `stop()`.
 */
import type { Subprocess } from 'bun'
import type { RunnerEndpoint } from '../../src/modules/runners/provider.ts'
import { startTestRunner } from './test-runner.ts'

export interface RunnerProcess {
  endpoint: RunnerEndpoint
  send(line: string): void
  /** Resolves on the next `DONE` line. */
  done(): Promise<void>
  stop(): Promise<void>
}

export async function startRunnerProcess(): Promise<RunnerProcess> {
  const proc: Subprocess<'pipe', 'pipe', 'inherit'> = Bun.spawn(['bun', import.meta.path], { stdin: 'pipe', stdout: 'pipe', stderr: 'inherit' })
  const reader = proc.stdout.getReader()
  const lines: string[] = []
  const waiters: Array<() => void> = []
  let carry = ''
  void (async () => {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      carry += new TextDecoder().decode(value)
      let nl: number
      while ((nl = carry.indexOf('\n')) >= 0) {
        lines.push(carry.slice(0, nl))
        carry = carry.slice(nl + 1)
        for (const w of waiters.splice(0)) w()
      }
    }
  })()
  const nextLine = async (prefix: string, timeoutMs: number): Promise<string> => {
    const deadline = Date.now() + timeoutMs
    for (;;) {
      const i = lines.findIndex((l) => l.startsWith(prefix))
      if (i >= 0) return lines.splice(i, 1)[0]!
      const left = deadline - Date.now()
      if (left <= 0) throw new Error(`runner process: no ${prefix} line in time`)
      await new Promise<void>((resolve) => {
        const t = setTimeout(resolve, left)
        waiters.push(() => {
          clearTimeout(t)
          resolve()
        })
      })
    }
  }
  const ready = await nextLine('READY ', 15_000)
  const [, rpcUrl, healthUrl] = ready.split(' ')
  return {
    endpoint: { rpcUrl: rpcUrl!, healthUrl: healthUrl! },
    send(line) {
      proc.stdin.write(`${line}\n`)
      proc.stdin.flush()
    },
    async done() {
      await nextLine('DONE', 120_000)
    },
    async stop() {
      try {
        proc.stdin.write('exit\n')
        proc.stdin.flush()
        proc.stdin.end()
      } catch {
        // already gone
      }
      const timer = setTimeout(() => proc.kill(), 3_000)
      await proc.exited
      clearTimeout(timer)
    },
  }
}

async function main(): Promise<void> {
  const r = await startTestRunner({ maxClients: 5_000 })
  r.handle('sessions:get', (...args) => ({ session: 'from-the-runner', args }))
  const e = r.endpoint()
  process.stdout.write(`READY ${e.rpcUrl} ${e.healthUrl}\n`)
  let carry = ''
  for await (const chunk of Bun.stdin.stream()) {
    carry += new TextDecoder().decode(chunk)
    let nl: number
    while ((nl = carry.indexOf('\n')) >= 0) {
      const [cmd, ...args] = carry.slice(0, nl).trim().split(' ')
      carry = carry.slice(nl + 1)
      if (cmd === 'exit') {
        r.close()
        process.exit(0)
      }
      if (cmd === 'stream') {
        const [count, bytes] = args.map(Number)
        const chunkText = 'e'.repeat(bytes!)
        for (let i = 0; i < count!; i++) {
          r.push('sessions:unreadSummaryChanged', { i, chunk: chunkText })
          if (i % 10 === 9) await Bun.sleep(1)
        }
        process.stdout.write('DONE\n')
      }
      if (cmd === 'rate') {
        const [perSecond, seconds] = args.map(Number)
        const total = perSecond! * seconds!
        const start = performance.now()
        for (let i = 0; i < total; i++) {
          const due = start + (i * 1000) / perSecond!
          const wait = due - performance.now()
          if (wait > 1) await Bun.sleep(wait)
          r.push('sessions:unreadSummaryChanged', { i, at: performance.timeOrigin + performance.now() })
        }
        process.stdout.write('DONE\n')
      }
    }
  }
}

if (import.meta.main) await main()
