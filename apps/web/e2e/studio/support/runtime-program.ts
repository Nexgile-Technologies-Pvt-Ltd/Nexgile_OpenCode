/** A real Runtime as a program beside a browser test: one of the programs in apps/agent-runtime/src/__tests__, with a database of its own. */
import type { APIRequestContext } from '@playwright/test'
import { spawn } from 'node:child_process'
import { join } from 'node:path'
import { stackSetting } from '../../support/admin.ts'
import { REPO_ROOT } from '../../support/people.ts'
import { platformClient } from '../../support/platform.ts'
import { stack } from '../../support/stack.ts'
import type { StudioOrg } from './studio.ts'

export interface RuntimeProgram {
  /** The rest of the first line that begins with this word. An error when the program ends before it says so. */
  says(word: string, withinMs?: number): Promise<string>
  /** Gives it a line on its input, and waits until it says "did". An error with its words when it says something else. */
  tell(line: string): Promise<void>
  /** A deed with what it needs, as JSON. It says what came of it. An error with its words when it failed. */
  does<T>(deed: string, input?: object): Promise<T>
  /** Asks for one word, and gives what stands behind it in the line of the answer. */
  asks(word: string): Promise<string>
  /** Everything of it goes. */
  close(): Promise<void>
}

export function startProgram(file: 'test-runtime-program.ts' | 'data-walk-runtime-program.ts' | 'customer-runtime-program.ts' | 'tables-runtime-program.ts' | 'questions-runtime-program.ts' | 'lamps-runtime-program.ts' | 'sheets-runtime-program.ts' | 'systems-runtime-program.ts' | 'databases-runtime-program.ts' | 'company-runtime-program.ts' | 'offices-runtime-program.ts' | 'library-runtime-program.ts', args: readonly string[]): RuntimeProgram {
  const port = process.env.NEXGILE_DEV_PG_PORT || stackSetting('NEXGILE_DEV_PG_PORT') || '5442'
  const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/^https?_proxy$/i.test(key)))
  // a customer's Runtime is older than Studio nearly every day (README, "An older Runtime")
  const from = process.env.NEXGILE_E2E_RUNTIME_FROM || REPO_ROOT
  const program = spawn(process.env.NEXGILE_E2E_BUN ?? 'bun', [join(from, 'apps/agent-runtime/src/__tests__', file), ...args], {
    cwd: from, stdio: ['pipe', 'pipe', 'pipe'], env: { ...env, TEST_DATABASE_URL: `postgres://nexgile:nexgile-dev@127.0.0.1:${port}/postgres` },
  })
  let said = ''
  let deeds = 0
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
  const says = (word: string, withinMs = 60_000, after = 0) => new Promise<string>((done, fail) => {
    const timer = setTimeout(() => over(() => fail(new Error(`The Runtime did not say "${word}": ${said.slice(-2_000)}`))), withinMs)
    const over = (then: () => void) => {
      clearTimeout(timer)
      waiting.delete(look)
      then()
    }
    const look = () => {
      const line = said.slice(after).split('\n').slice(0, -1).find((one) => one === word || one.startsWith(`${word} `))
      if (line !== undefined) over(() => done(line.slice(word.length + 1)))
      else if (failed) over(() => fail(failed!))
    }
    waiting.add(look)
    look()
  })
  return {
    says: (word, withinMs) => says(word, withinMs),
    async tell(line) {
      const before = said.length
      program.stdin.write(`${line}\n`)
      const wrong = await says('did', 30_000, before)
      if (wrong !== '') throw new Error(`The Runtime did ${wrong}`)
    },
    async does(deed, input = {}) {
      const number = ++deeds
      program.stdin.write(`${deed} ${number} ${JSON.stringify(input)}\n`)
      const { did, failed: why } = JSON.parse(await says(`did ${number}`, 90_000))
      if (why !== undefined) throw new Error(`The Runtime could not do "${deed}": ${why}`)
      return did
    },
    asks(word) {
      const before = said.length
      program.stdin.write(`${word}\n`)
      return says(word, 30_000, before)
    },
    async close() {
      if (program.exitCode === null) program.kill('SIGTERM')
      await ended
    },
  }
}

export type ConnectedRuntime = RuntimeProgram & { id: string }
/** One that takes only the address of Studio and a pairing code. It is connected with the organisation, and Studio knows its areas. */
export async function startConnected(request: APIRequestContext, org: StudioOrg, file: 'tables-runtime-program.ts' | 'questions-runtime-program.ts' | 'lamps-runtime-program.ts' | 'sheets-runtime-program.ts' | 'systems-runtime-program.ts' | 'databases-runtime-program.ts' | 'data-walk-runtime-program.ts', name: string, ...args: string[]): Promise<ConnectedRuntime> {
  const client = platformClient(request)
  const { runtime, pairing } = await client.call('studio.runtimes.create', { params: { orgId: org.id }, body: { name } })
  const program = startProgram(file, [stack.api, pairing.code, ...args])
  try {
    await program.says('ready')
    // it says what its areas have with its first question
    for (let look = 0; ; look++) {
      const { areas } = await client.call('studio.runtimes.get', { params: { orgId: org.id, runtimeId: runtime.id } })
      if (areas.length > 0) break
      if (look > 100) throw new Error('The Runtime says nothing about its areas.')
      await new Promise((done) => setTimeout(done, 200))
    }
  } catch (err) {
    await program.close()
    throw err
  }
  return { ...program, id: runtime.id }
}
