/** A real Runtime as a program beside a browser test: one of the programs in apps/agent-runtime/src/__tests__, with a database of its own. */
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { stackSetting } from '../../support/admin.ts'
import { REPO_ROOT } from '../../support/people.ts'

export interface RuntimeProgram {
  /** The rest of the first line that begins with this word. An error when the program ends before it says so. */
  says(word: string, withinMs?: number): Promise<string>
  /** Everything of it goes. */
  close(): Promise<void>
}

export function startProgram(file: 'test-runtime-program.ts' | 'customer-runtime-program.ts', args: readonly string[]): RuntimeProgram {
  const port = process.env.NEXGILE_DEV_PG_PORT || stackSetting('NEXGILE_DEV_PG_PORT') || '5442'
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^https?_proxy$/i.test(key)))
  const program = spawn(process.env.NEXGILE_E2E_BUN ?? 'bun', [join(REPO_ROOT, 'apps/agent-runtime/src/__tests__', file), ...args], {
    cwd: REPO_ROOT, stdio: ['ignore', 'pipe', 'pipe'], env: { ...env, TEST_DATABASE_URL: `postgres://nexgile:nexgile-dev@127.0.0.1:${port}/postgres` },
  })
  let said = ''
  let failed: Error | null = null
  const waiting = new Set<() => void>()
  const news = () => waiting.forEach((look) => look())
  for (const out of [program.stdout, program.stderr]) out.on('data', (text: Buffer) => {
    said += text.toString()
    news()
  })
  const ended = new Promise<void>((done) => {
    const end = (why: string) => {
      failed ??= new Error(`The Runtime ${why}: ${said.slice(-2_000)}`)
      news()
      done()
    }
    program.on('error', (err) => end(`did not start (${err.message})`))
    program.on('close', (code) => end(`ended with ${code}`))
  })
  return {
    says: (word, withinMs = 60_000) => new Promise((done, fail) => {
      const timer = setTimeout(() => over(() => fail(new Error(`The Runtime did not say "${word}": ${said.slice(-2_000)}`))), withinMs)
      const over = (then: () => void) => {
        clearTimeout(timer)
        waiting.delete(look)
        then()
      }
      const look = () => {
        const line = said.split('\n').slice(0, -1).find((one) => one === word || one.startsWith(`${word} `))
        if (line !== undefined) over(() => done(line.slice(word.length + 1)))
        else if (failed) over(() => fail(failed!))
      }
      waiting.add(look)
      look()
    }),
    async close() {
      if (program.exitCode === null) program.kill('SIGTERM')
      await ended
    },
  }
}
