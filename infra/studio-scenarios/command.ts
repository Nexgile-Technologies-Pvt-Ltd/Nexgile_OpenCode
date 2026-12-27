/** The command line as a customer has it: the one file `nexgile-agents.mjs`, run by Node.js in an empty folder, without anything of the repository. */
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { must, short } from './scenario.ts'
import { atTheEnd, ROOT, type TextFile } from './studio.ts'

let built: Promise<string> | undefined
/** The file, made as docs/agents/command-line.md says. */
export const commandFile = (): Promise<string> => (built ??= (async () => {
  const folder = await mkdtemp(join(tmpdir(), 'studio-command-'))
  atTheEnd(() => rm(folder, { recursive: true, force: true }))
  const made = Bun.spawn([process.execPath, 'packages/adk/scripts/build.ts', folder], { cwd: ROOT, stdout: 'ignore', stderr: 'pipe' })
  const said = await new Response(made.stderr).text()
  must((await made.exited) === 0, `the command could not be built: ${short(said)}`)
  return join(folder, 'nexgile-agents.mjs')
})())

export interface Ended { code: number; out: string; err: string; ms: number }
export interface How { cwd?: string; env?: Record<string, string>; input?: string; /** Sends Ctrl+C after so many milliseconds. */ stopAfter?: number; limitMs?: number; node?: string[] }
/** Only what a shell of a customer has, and no secret of this machine. */
const CLEAN = { PATH: process.env.PATH!, HOME: '/nonexistent', LANG: 'C.UTF-8', NO_PROXY: '*' }
export async function agents(args: readonly string[], { cwd = tmpdir(), env = {}, input, stopAfter, limitMs = 90_000, node = [] }: How = {}): Promise<Ended> {
  const began = performance.now()
  const run = Bun.spawn(['node', ...node, await commandFile(), ...args], { cwd, env: { ...CLEAN, ...env }, stdin: input === undefined ? 'ignore' : new TextEncoder().encode(input), stdout: 'pipe', stderr: 'pipe' })
  const stop = stopAfter === undefined ? undefined : setTimeout(() => run.kill('SIGINT'), stopAfter)
  const late = setTimeout(() => run.kill('SIGKILL'), limitMs)
  const [out, err, code] = await Promise.all([new Response(run.stdout).text(), new Response(run.stderr).text(), run.exited])
  clearTimeout(stop)
  clearTimeout(late)
  return { code, out, err, ms: performance.now() - began }
}
/** What no answer may have: the insides of a program. */
export const isClean = ({ out, err }: Ended, what: string): void => {
  const found = /\n\s+at .+:\d+:\d+|node:internal|TypeError|ReferenceError|UnhandledPromise|\[object Object\]|\bundefined\b/.exec(`${out}\n${err}`)
  must(!found, `${what} shows the insides of the program: ${short(`${out}\n${err}`.slice(Math.max(0, (found?.index ?? 0) - 150)), 400)}`)
}
export async function good(args: readonly string[], how: How = {}): Promise<Ended> {
  const ended = await agents(args, how)
  must(ended.code === 0, `"${args.slice(0, 2).join(' ')}" ended with ${ended.code}: ${short(`${ended.err}\n${ended.out}`.trim(), 500)}`)
  isClean(ended, args[0]!)
  return ended
}
export async function refused(args: readonly string[], code: number, words: RegExp, how: How = {}): Promise<Ended> {
  const ended = await agents(args, how), said = `${ended.err}\n${ended.out}`.trim()
  must(ended.code === code, `"${args.slice(0, 3).join(' ')}" ended with ${ended.code}, not with ${code}: ${short(said, 400)}`)
  must(words.test(said), `"${args.slice(0, 3).join(' ')}" does not say ${words}: ${short(said, 400)}`)
  isClean(ended, args[0] ?? 'the command')
  return ended
}

/** A folder for one scenario, which is gone after it. */
export async function inFolder<T>(work: (folder: string) => Promise<T>, files: readonly TextFile[] = [], name = 'package'): Promise<T> {
  const outer = await mkdtemp(join(tmpdir(), 'studio-kit-')), folder = join(outer, name)
  await mkdir(folder)
  try {
    await put(folder, files)
    return await work(folder)
  } finally {
    await rm(outer, { recursive: true, force: true })
  }
}
export async function put(folder: string, files: readonly { path: string; content: string | Uint8Array }[]): Promise<void> {
  for (const { path, content } of files) {
    await mkdir(dirname(join(folder, path)), { recursive: true })
    await writeFile(join(folder, path), content)
  }
}
export const listOf = async (folder: string): Promise<string[]> => (await readdir(folder, { recursive: true, withFileTypes: true })).filter((entry) => !entry.isDirectory()).map((entry) => join(entry.parentPath, entry.name).slice(folder.length + 1)).sort()
export const digestOf = async (file: string): Promise<string> => new Bun.CryptoHasher('sha256').update(await readFile(file)).digest('hex')
