/** What the walks with a real model share: the files of a commit are tried where they can reach nothing, because a model wrote them, and what the model cost. */
import { execFileSync } from 'node:child_process'
import { chmodSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { costOf, pricesOf } from '../specs/support/run-numbers.ts'
import type { RealModel } from '../support/fixtures.ts'

export type Files = Readonly<Record<string, string>>

/** The files in a folder of their own, for as long as `during` needs them. */
export function inFolder<T>(files: Files, during: (folder: string) => T): T {
  const folder = mkdtempSync(join(tmpdir(), 'walk-commit-'))
  try {
    chmodSync(folder, 0o755)
    for (const [path, text] of Object.entries(files)) {
      mkdirSync(dirname(join(folder, path)), { recursive: true })
      writeFileSync(join(folder, path), text)
    }
    return during(folder)
  } finally {
    rmSync(folder, { recursive: true, force: true })
  }
}

/** The image of the workspaces that run now. */
export const runnerImage = (): string =>
  execFileSync('docker', ['ps', '--filter', 'name=^nexgile-runner-', '--format', '{{.Image}}'], { encoding: 'utf8' }).split('\n')[0] || 'nexgile/cloud-runner:dev'

/** Runs a file of node over the files of a commit, in a container without a network. */
export const runs = (files: Files, ...args: string[]): { isFine: boolean; says: string } => inFolder(files, (folder) => {
  try {
    const says = execFileSync('docker', ['run', '--rm', '--network', 'none', '--volume', `${folder}:/commit:ro`, '--workdir', '/commit', '--entrypoint', 'node', runnerImage(), ...args], { encoding: 'utf8', timeout: 60_000, stdio: 'pipe' })
    return { isFine: true, says }
  } catch (error) {
    const { stdout, stderr } = error as { stdout?: string; stderr?: string }
    if (stdout === undefined) throw error
    return { isFine: false, says: stdout || stderr || '' }
  }
})

export const spentWith = ({ provider, proxy }: RealModel): number => {
  const prices = pricesOf(provider)!
  return proxy.responses.reduce((sum, { usage }) => sum + (usage ? costOf(usage, prices) : 0), 0)
}
