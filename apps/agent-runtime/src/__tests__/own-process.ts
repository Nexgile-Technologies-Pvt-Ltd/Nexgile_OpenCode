/** `nexgile-agents run` as a process of its own, as an administrator starts it: a test can kill it. */
import { expect } from 'bun:test'
import { rename, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { type Off, textWithPartsHere } from './all-parts.ts'
import type { LogLine, TestInstallation } from './test-program.ts'
import { until } from './test-runs.ts'

export interface OwnProcess {
  child: Bun.Subprocess
  url: string
  lines: LogLine[]
}
/** Every program that was started, so that none outlives the tests. */
const children: Bun.Subprocess[] = []

/** `file`: where its settings stand, for programs whose settings are not the same. */
export async function startProcess(t: Pick<TestInstallation, 'env' | 'folder'>, settings: string, { off, file = 'runtime.yaml' }: { off?: Off; file?: string } = {}): Promise<OwnProcess> {
  const path = join(t.folder, file)
  // another one of the same test may read it at this moment
  const own = `${path}.${crypto.randomUUID()}`
  await writeFile(own, `${textWithPartsHere(settings, off)}releases:\n  keys:\n    - { name: Test, publicKey: { file: ./release-key.pem } }\n`)
  await rename(own, path)
  const child = Bun.spawn([process.execPath, resolve(import.meta.dir, '../main.ts'), 'run', '--settings', path], { env: { ...process.env, ...t.env }, stdout: 'pipe', stderr: 'inherit' })
  children.push(child)
  const lines: LogLine[] = []
  void (async () => {
    let rest = ''
    for await (const chunk of child.stdout) {
      const parts = (rest + new TextDecoder().decode(chunk)).split('\n')
      rest = parts.pop()!
      lines.push(...parts.map((line) => JSON.parse(line) as LogLine))
    }
  })()
  const listening = () => lines.find(({ event }) => event === 'listening')
  await until('the program listens', () => child.exitCode !== null || listening() !== undefined, 30_000)
  if (!listening()) throw new Error(`It ended: ${JSON.stringify(lines.slice(-3))}`)
  return { child, url: `http://127.0.0.1:${listening()!.port}`, lines }
}

export async function killProcess({ child }: Pick<OwnProcess, 'child'>, signal: 'SIGKILL' | 'SIGTERM' = 'SIGKILL'): Promise<void> {
  child.kill(signal)
  await child.exited
  if (signal === 'SIGKILL') expect(child.signalCode).toBe('SIGKILL')
}

/** For `afterAll`. */
export const killAll = (): void => {
  for (const child of children) child.kill('SIGKILL')
}
