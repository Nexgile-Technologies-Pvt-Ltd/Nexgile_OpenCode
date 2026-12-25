/** The real Runtime for a worker: `apps/agent-runtime/src/__tests__/bench.ts` in a program of its own, and what a test tells it. */
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { resolve } from 'node:path'
import { test as base, type BrowserContext } from '@playwright/test'

type Roles = Record<string, string[]>

export class Bench {
  constructor(
    /** Where people open the Runtime, `http://127.0.0.1:…/agents`. */
    readonly address: string,
    readonly signIn: string,
    private readonly control: string,
  ) {}

  async tell(deed: string, input: object = {}): Promise<any> {
    const response = await fetch(`${this.control}/${deed}`, { method: 'POST', body: JSON.stringify(input) })
    if (!response.ok) throw new Error(`${deed}: ${await response.text()}`)
    return response.json()
  }

  /** Signs a new person in, without the way over the sign-in service. */
  async signInAs(context: BrowserContext, name: string, roles: Roles): Promise<{ id: string }> {
    const { id, cookie } = await this.tell('person', { name, roles })
    await context.addCookies([cookie])
    return { id }
  }
}

export const test = base.extend<{ quiet: void; isRefusal: RegExp | null }, { bench: Bench }>({
  bench: [
    async ({}, use) => {
      const child = spawn('bun', [resolve(import.meta.dirname, '../../../agent-runtime/src/__tests__/bench.ts')], { stdio: ['pipe', 'pipe', 'inherit'] })
      const over = new Promise<void>((done) => child.once('exit', () => done()))
      const first = await Promise.race([createInterface({ input: child.stdout })[Symbol.asyncIterator]().next(), over.then(() => null)])
      if (!first?.value) throw new Error('The Runtime for the tests did not start; its words are above')
      const { address, control, signIn } = JSON.parse(first.value) as { address: string; control: string; signIn: string }
      await use(new Bench(address, signIn, control))
      child.stdin.end()
      await over
    },
    { scope: 'worker', timeout: 60_000 },
  ],
  /** What a browser says when it refuses the page of an attack something. For all other tests there is none. */
  isRefusal: [null, { option: true }],
  /** No page may write a mistake to the console: a refused style or script would show only there. */
  quiet: [
    async ({ context, isRefusal }, use) => {
      const mistakes: string[] = []
      context.on('weberror', (error) => mistakes.push(String(error.error())))
      context.on('console', (message) => {
        // An answer such as 401, and a Runtime that is away, are no mistakes of the page; the browser writes them down itself
        if (message.type() === 'error' && !/Failed to load resource|NetworkError|due to access control checks|Loading failed for the module|disallowed MIME type/.test(message.text()) && !isRefusal?.test(message.text())) mistakes.push(message.text())
      })
      await use()
      base.expect(mistakes).toEqual([])
    },
    { auto: true },
  ],
})
export const { expect } = test
