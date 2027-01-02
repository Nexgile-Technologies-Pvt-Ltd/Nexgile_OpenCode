/**
 * A package in code: a folder whose `package.json` names the file that exports it, as `"nexgile": { "entry": "src/index.ts" }`.
 *
 * The code runs in a process of its own, with the copy of the kit that the project has. So nothing that it prints, changes or leaves open
 * reaches the command, `dev` always sees the newest state of every file, and the key of the command is not in its environment.
 */
import { endOf, startOf, startOfMaybe } from '@nexgile/agent-spec/cut'
import { spawn } from 'node:child_process'
import { existsSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, relative, resolve, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { pathText } from '@nexgile/agent-spec/schema'
import type { WrittenProject } from '../kit/agent.ts'
import { framesOf, nearestPlace, type CodePlace } from '../kit/place.ts'
import type { Surroundings } from './command.ts'
import { CommandError, EXIT, fileError, wrongUse } from './exit.ts'
import type { Finding } from './findings.ts'

/** A line of the code, as people see it. Without a line when nothing says which one it is. */
export type Line = Pick<Finding, 'file' | 'line' | 'column'>

export interface Project {
  /** Null: the code has mistakes, and `findings` names them. */
  files: Map<string, Uint8Array> | null
  findings: Finding[]
  /** The line that wrote this place of the package. */
  lineOf(file: string, path: readonly (string | number)[]): Line
}

const PROJECT_FILE = 'package.json'
const HOW = `"nexgile": { "entry": "src/index.ts" }`

/** The whole path of the file that exports the package. Null: this folder holds no package in code. */
export function entryOf(folder: string, show: (file: string) => string): string | null {
  const path = join(folder, PROJECT_FILE)
  if (existsSync(join(folder, 'agent-package.yaml')) || !existsSync(path)) return null
  let read: unknown
  try {
    read = JSON.parse(readFileSync(path, 'utf8'))
  } catch (err) {
    if (err instanceof SyntaxError) throw new CommandError(EXIT.problem, 'wrong_file', `${show(PROJECT_FILE)} is no JSON: ${err.message}`)
    throw fileError(err, show(PROJECT_FILE), 'read')
  }
  const entry = (read as { nexgile?: { entry?: unknown } } | null)?.nexgile?.entry
  if (typeof entry !== 'string' || entry === '') throw wrongUse(`There is no package in ${show('')}: it has no agent-package.yaml, and ${show(PROJECT_FILE)} does not name the file that exports one in code: ${HOW}.`)
  const file = resolve(folder, entry)
  if (!statSync(file, { throwIfNoEntry: false })?.isFile()) throw new CommandError(EXIT.problem, 'no_entry', `${show(PROJECT_FILE)} names "${entry}" as the entry of the package, and there is no such file.`)
  return file
}

/** Loads the project and sends what it exports. `disconnect`: the command is gone, so nobody waits for an answer. */
const CHILD = `
process.on('disconnect', () => process.exit(1))
const send = (message) => process.send(message, () => process.exit(0))
try {
  const { pathToFileURL } = await import('node:url')
  const { default: found } = await import(pathToFileURL(process.argv.at(-1)).href)
  const write = found?.[Symbol.for('nexgile.adk.writes')]
  if (typeof write !== 'function') send({ is: found === undefined ? 'nothing' : 'other' })
  else {
    const { files, ...written } = write()
    send({ is: 'package', written: { ...written, files: files.map(([path, bytes]) => [path, Buffer.from(bytes).toString('base64')]) } })
  }
} catch (thrown) {
  // Bun gives several mistakes in the form of a file as one error that names none of them. The first one is where to begin
  const all = Array.isArray(thrown?.errors) ? thrown.errors.filter((one) => one?.position) : []
  const error = all[0] ?? thrown
  const isError = typeof error === 'object' && error !== null && 'message' in error
  send({ is: 'error', text: isError ? (error.name && !['Error', 'BuildMessage', 'ResolveMessage'].includes(error.name) ? error.name + ': ' : '') + error.message : String(error), code: error?.code, stack: error?.stack, position: error?.position, more: all.length - 1 })
}`

interface Failed {
  is: 'error'
  text: string
  code?: string
  stack?: string
  /** What Bun says about a file that it cannot read as code. */
  position?: CodePlace | null
  /** How many more mistakes of this kind there are. */
  more?: number
}
type Sent = { is: 'nothing' } | { is: 'other' } | { is: 'package'; written: Omit<WrittenProject, 'form' | 'files'> & { form: number; files: [string, string][] } } | Failed | { is: 'ended'; how: string; said: string }

/** Node.js reads TypeScript by itself since 22.18, and when it is told so since 22.6. */
function flagsFor(entry: string): string[] {
  if (process.versions.bun !== undefined || (process.features as { typescript?: unknown }).typescript) return []
  const [major, minor] = process.versions.node.split('.').map(Number) as [number, number]
  if (major > 22 || (major === 22 && minor >= 6)) return ['--experimental-strip-types', '--disable-warning=ExperimentalWarning']
  if (/\.[cm]?ts$/.test(entry)) throw new CommandError(EXIT.problem, 'old_node', `Node.js ${process.versions.node} cannot read TypeScript. Take 22.18 or later, or start this command with Bun.`)
  return []
}

const SECRETS = ['NEXGILE_SIGNING_KEY', 'NEXGILE_ACCESS_KEY']

function run(entry: string, folder: string, { env, tell }: Surroundings, seconds: number): Promise<Sent> {
  const flags = process.versions.bun === undefined ? [...flagsFor(entry), '--input-type=module'] : []
  return new Promise((done, failed) => {
    const child = spawn(process.execPath, [...flags, '-e', CHILD, '--', entry], {
      cwd: folder,
      env: Object.fromEntries(Object.entries(env).filter(([name]) => !SECRETS.includes(name.toUpperCase()))),
      stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
      windowsHide: true,
    })
    let sent: Sent | null = null
    let isLate = false
    const said: string[] = []
    const timer = setTimeout(() => {
      isLate = true
      child.kill('SIGKILL')
    }, seconds * 1_000)
    for (const stream of [child.stdout!, child.stderr!]) {
      createInterface({ input: stream }).on('line', (line) => {
        tell?.(line)
        if (stream === child.stderr && said.push(line) > 20) said.shift()
      })
    }
    child.on('message', (message) => (sent = message as Sent))
    child.on('error', (err) => {
      clearTimeout(timer)
      failed(new CommandError(EXIT.problem, 'cannot_start', `The project could not be started: ${err.message}`))
    })
    child.on('close', (code, signal) => {
      clearTimeout(timer)
      done(sent ?? { is: 'ended', how: isLate ? `did not come to an end within ${seconds} seconds` : `ended the program itself (${signal ?? `exit code ${code}`})`, said: said.join(' ') })
    })
  })
}

/**
 * The words of an error in one line. An early Node.js 22 draws the place below them, `x Expression expected`, `,-[3:1]` and then the lines
 * of the code, and says nowhere which file it is.
 */
function wordsOf(text: string): string {
  const drawn = /^(SyntaxError: )?\s*x ([^\n]+)\n\s*,-\[(\d+):\d+\]/.exec(text)
  if (!drawn) return startOf(text.replaceAll(/\s+/g, ' '), 2_000)
  const [, kind = '', what, line] = drawn
  const code = startOfMaybe(new RegExp(`^\\s*${line} \\| (.*)$`, 'm').exec(text)?.[1]?.trim(), 200)
  return `${kind}${what}, in line ${line} of a file that Node.js ${process.versions.node} does not name${code ? `: ${code}` : ''}`
}

/** Where an error of the code was made: the first line of the project in what the engine says. */
function placeOfError({ position, stack = '', text }: Failed, folder: string): Partial<CodePlace> {
  if (position) return position
  // Node.js begins with the file, the line and a sign below the place when it cannot read a file as code
  const [first = ''] = stack.split('\n')
  const unread = /^(.+):(\d+)$/.exec(first)
  if (unread) {
    const sign = stack.split('\n').find((line) => /^\s*\^+\s*$/.test(line))
    return { file: framesOf(`at ${first}:1`)[0]?.file ?? unread[1]!, line: Number(unread[2]), column: sign === undefined ? 1 : sign.indexOf('^') + 1 }
  }
  const own = framesOf(stack).find(({ file }) => {
    const inside = relative(folder, file)
    return isAbsolute(file) && !isAbsolute(inside) && inside.split(sep)[0] !== '..' && !inside.split(sep).includes('node_modules') && !inside.includes('[eval')
  })
  return own ?? { file: / imported from (.+?)$/m.exec(text)?.[1] }
}

/** What to do about it, where the engine only says what it does not like. */
function repairOf({ code, text }: Failed): string | undefined {
  if (code === 'ERR_UNSUPPORTED_TYPESCRIPT_SYNTAX' || text.includes('not supported in strip-only mode')) return 'Node.js takes the types out of TypeScript, and cannot turn anything else of it into JavaScript. Write this without it, or start the command with Bun.'
  if (code !== 'ERR_MODULE_NOT_FOUND') return undefined
  if (/Cannot find package/.test(text)) return 'Install what the project needs, for example with "bun install".'
  const wanted = /Cannot find module '(.+?)' imported from/.exec(text)?.[1]
  const isThere = wanted !== undefined && [`${wanted}.ts`, wanted.replace(/\.([cm]?)js$/, '.$1ts'), join(wanted, 'index.ts')].some((path) => existsSync(path))
  return isThere ? 'Node.js wants the whole name of the file, such as "./map.ts". Or start the command with Bun.' : undefined
}

export async function openProject(entry: string, folder: string, show: (path: string) => string, around: Surroundings, seconds = 60): Promise<Project> {
  // the engine names the real path of a file, also when somebody came here over a link
  const real = realpathSync(folder)
  const lineAt = ({ file, line, column }: Partial<CodePlace>): Line => {
    if (file === undefined) return { file: show(entry) }
    const inside = relative(real, file)
    return { file: show(isAbsolute(inside) || inside.startsWith('..') ? file : join(folder, inside)), ...(line === undefined ? {} : { line, column: column ?? 1 }) }
  }
  const wrong = (code: string, message: string, at: Line = { file: show(entry) }, fix?: string): Project => ({ files: null, findings: [{ ...at, code, severity: 'error', place: '', message, ...(fix === undefined ? {} : { fix }) }], lineOf: () => at })

  const sent = await run(entry, folder, around, seconds)
  switch (sent.is) {
    case 'nothing':
    case 'other':
      return wrong('no_package', `This file ${sent.is === 'nothing' ? 'has no default export' : 'exports something else as its default'}. It has to be the package: export default agentPackage({ ... }).`)
    case 'ended':
      return wrong('project_failed', `The code of the project ${sent.how} before it gave a package.${sent.said === '' ? '' : ` It said: ${endOf(sent.said, 1_000)}`}`)
    case 'error':
      return wrong('project_failed', `${wordsOf(sent.text)}${sent.more! > 0 ? `. Bun names ${sent.more} more after this one, and many of them are gone when it is repaired.` : ''}`, lineAt(placeOfError(sent, real)), repairOf(sent))
    case 'package':
  }
  const { form, problems, files, places } = sent.written
  if (form !== 1) throw new CommandError(EXIT.problem, 'newer_kit', 'This project has a newer version of the kit than this command knows. Take the command of the same version.')
  const noted = new Map(places)
  const lineOf: Project['lineOf'] = (file, path) => lineAt(nearestPlace(noted.get(file) ?? [], path) ?? {})
  return {
    files: problems.length > 0 ? null : new Map(files.map(([path, bytes]) => [path, new Uint8Array(Buffer.from(bytes, 'base64'))])),
    findings: problems.map(({ file, path, code, message, source }) => ({ ...(source ? lineAt(source) : lineOf(file, path)), code, severity: 'error', ...(file === '' ? {} : { written: file }), place: pathText(path), message })),
    lineOf,
  }
}
