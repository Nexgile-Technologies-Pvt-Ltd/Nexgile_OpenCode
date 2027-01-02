/**
 * The two examples of the guide (docs/agents/own-memory-service.md, REM-2) as programs of their own: the tests of the kit put mistakes into them, and those of
 * the Runtime keep the memory of an area there.
 */
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { type AddressInfo, createServer } from 'node:net'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'

/** Made up. */
export const MEMORY_KEY = 'a-made-up-key-of-a-memory'
export const MEMORY_EXAMPLES = resolve(import.meta.dir, '../../packages/adk/examples/memory-service')
export const EXAMPLE_IN_TYPESCRIPT = readFileSync(join(MEMORY_EXAMPLES, 'memory-service.ts'), 'utf8')
export const EXAMPLE_IN_PYTHON = readFileSync(join(MEMORY_EXAMPLES, 'memory_service.py'), 'utf8')

/** Another text in the place of one that stands there once. */
export type Change = readonly [before: string, after: string]
export function changed(text: string, ...changes: readonly Change[]): string {
  for (const [before, after] of changes) {
    if (text.split(before).length !== 2) throw new Error(`This stands in the example ${text.split(before).length - 1} times: ${before}`)
    text = text.replace(before, () => after)
  }
  return text
}

const freePort = (): Promise<number> =>
  new Promise((done) => {
    const server = createServer().listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo
      server.close(() => done(port))
    })
  })

export interface OwnMemory {
  address: string
  /** The folder in which it stands and keeps everything. */
  folder: string
  /** Everything that it keeps now. */
  kept(): unknown[]
  close(): void
}

/** Starts it as its page says, in an empty folder. */
export async function startMemory(text: string, language: 'typescript' | 'python' = 'typescript'): Promise<OwnMemory> {
  const folder = mkdtempSync(join(tmpdir(), 'own-memory-'))
  const [command, name] = language === 'python' ? (['python3', 'memory_service.py'] as const) : (['node', 'memory-service.ts'] as const)
  writeFileSync(join(folder, name), text)
  const port = await freePort()
  const child = spawn(command, [name], { cwd: folder, env: { PATH: process.env.PATH, MEMORY_KEY, PORT: String(port), ...(language === 'typescript' && { NODE_NO_WARNINGS: '1' }) }, stdio: ['ignore', 'pipe', 'pipe'] })
  let said = ''
  for (const output of [child.stdout, child.stderr]) output.setEncoding('utf8').on('data', (more: string) => (said += more))
  const address = `http://127.0.0.1:${port}`
  const close = (): void => {
    child.kill()
    // Windows keeps the folder of a program that is just ending
    rmSync(folder, { recursive: true, force: true, maxRetries: 20, retryDelay: 100 })
  }
  for (let tries = 0; tries < 200; tries++) {
    if (child.exitCode !== null) break
    if (await fetch(address).then(() => true, () => false)) return { address, folder, close, kept: () => (existsSync(join(folder, 'memory.json')) ? Object.values(JSON.parse(readFileSync(join(folder, 'memory.json'), 'utf8')) as object) : []) }
    await new Promise((done) => setTimeout(done, 50))
  }
  close()
  throw new Error(`The memory service does not listen:\n${said}`)
}
