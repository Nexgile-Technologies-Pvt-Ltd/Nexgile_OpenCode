/** MCH-11: `xcrun simctl`, the command of Xcode for its simulator. Every call names the folder in which this workspace keeps its phones, so none sees another workspace's. */
import { spawn } from 'node:child_process'

export class SimctlError extends Error {}
/** It said nothing within the time that it had. */
export class SimctlLate extends SimctlError {}

export interface SimctlOptions {
  input?: string | Buffer
  limitMs?: number
}
export type Simctl = (args: readonly string[], options?: SimctlOptions) => Promise<string>

const LIMIT_MS = 30_000
const MOST_BYTES = 32 << 20

/** What a program of Xcode may know of the runner's surroundings: where things are, and nothing that is secret. */
export const surroundings = (env: NodeJS.ProcessEnv = process.env): Record<string, string> =>
  Object.fromEntries(['HOME', 'USER', 'LOGNAME', 'PATH', 'TMPDIR', 'LANG', 'DEVELOPER_DIR'].flatMap((name) => (env[name] ? [[name, env[name]!]] : [])))

export async function command(file: string, args: readonly string[], { input, limitMs = LIMIT_MS }: SimctlOptions = {}): Promise<string> {
  const child = spawn(file, args, { stdio: ['pipe', 'pipe', 'pipe'], env: surroundings() })
  const [out, err]: [Buffer[], Buffer[]] = [[], []]
  let bytes = 0
  child.stdout.on('data', (part: Buffer) => { if ((bytes += part.length) <= MOST_BYTES) out.push(part) })
  child.stderr.on('data', (part: Buffer) => { if (err.length < 64) err.push(part) })
  child.stdin.on('error', () => {})
  child.stdin.end(input)
  let isLate = false
  const timer = setTimeout(() => { isLate = true; child.kill('SIGKILL') }, limitMs)
  const code = await new Promise<number | string>((resolve) => {
    child.once('error', (error) => resolve(error.message))
    child.once('close', (exit, signal) => resolve(exit ?? signal ?? 'ended'))
  })
  clearTimeout(timer)
  if (isLate) throw new SimctlLate('Xcode\'s simulator did not answer in time.')
  if (code !== 0) throw new SimctlError(whyNot(Buffer.concat(err).toString('utf8')) || `Xcode's simulator refused it (${code}).`)
  return Buffer.concat(out).toString('utf8')
}

/** `folder`: where the phones of this workspace are kept. */
export const simctlIn = (folder: string, xcrun = '/usr/bin/xcrun'): Simctl => (args, options) => command(xcrun, ['simctl', '--set', folder, ...args], options)

/** What simctl says of a mistake: without its first line, which is the same for all, and without its numbers. */
export function whyNot(said: string): string {
  const lines = said.split('\n').map((line) => line.trim()).filter((line) => line !== '' && !/^(An error was encountered processing the command|Underlying error|Simulator device failed to )/.test(line))
  const useful = lines.map((line) => line.replace(/\s*\((?:domain|code)=[^)]*\)\s*:?/g, '').replace(/^The operation couldn.t be completed\.\s*/, '').trim()).filter(Boolean)
  return [...new Set(useful)].join(' ').slice(0, 600)
}
