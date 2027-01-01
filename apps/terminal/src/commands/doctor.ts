/** `nexgile doctor`: looks whether everything works on this computer, and says for each part what to do when it does not. */
import { execFile } from 'node:child_process'
import { programOnPath } from '@nexgile/session-tools-core/program-on-path'
import { accessSync, constants, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { release } from 'node:os'
import { EngineError, engineLog } from '../engine/start'
import { keysInEnv, usable } from '../engine/models'
import { EXIT, type ExitCode } from '../exit-codes'
import { readBranch, type Here } from '../here'
import { nameOf } from './cloud'
import type { Output } from '../output'
import { colorDepth } from '../screen/colors'
import { clean, wrap, type Line } from '../screen/text'
import { folderState, waitingWords } from '../talk/folder-parts'
import { VERSION } from '../version'

export type State = 'good' | 'warn' | 'bad'
export interface Finding {
  /** A name for programs that read it, which stays */
  id: 'program' | 'files' | 'engine' | 'keys' | 'model' | 'cloud' | 'folder' | 'git' | 'trust' | 'sandbox' | 'terminal'
  state: State
  what: string
  /** What the person can do about it */
  todo?: string
}

export interface Report {
  findings: Finding[]
  lines(cells: number): Line[]
}

const WORDS: Record<State, string> = { good: 'ok', warn: 'look', bad: 'broken' }
const TONES = { good: 'good', warn: 'warn', bad: 'bad' } as const

export function reportOf(findings: Finding[]): Report {
  return {
    findings,
    lines: (cells) => findings.flatMap(({ state, what, todo }) => [
      ...wrap([{ text: clean(what) }], cells, [{ text: WORDS[state].padEnd(8), style: { tone: TONES[state], bold: true } }], [{ text: ' '.repeat(8) }]),
      ...(todo ? wrap([{ text: clean(todo), style: { tone: 'quiet' } }], cells, [{ text: ' '.repeat(8) }]) : []),
    ]),
  }
}

const words = (error: unknown): string => (error instanceof Error ? error.message : String(error))

function run(program: string, args: string[], cwd: string): Promise<string | null> {
  return new Promise((done) => { execFile(programOnPath(program), args, { cwd, timeout: 10_000, windowsHide: true }, (error, out) => done(error ? null : out.trim())) })
}

function canWrite(folder: string): boolean {
  try {
    accessSync(folder, constants.W_OK)
    return true
  } catch {
    return false
  }
}

function within<T>(ms: number, what: Promise<T>, late: T): Promise<T> {
  let timer: ReturnType<typeof setTimeout>
  return Promise.race([what, new Promise<T>((done) => { timer = setTimeout(() => done(late), ms) })]).finally(() => clearTimeout(timer))
}

/** Each part on its own: one that is broken hides no other. */
export async function examine(here: Here): Promise<Report> {
  const out: Finding[] = [{ id: 'program', state: 'good', what: `nexgile ${VERSION} on ${process.platform} ${release()}, ${process.arch}` }]
  out.push(here.isTemporary
    ? { id: 'files', state: 'warn', what: `No home folder can be written, so chats and keys lie in ${here.configDir} and go away with this run.`, todo: 'Name a folder that stays with NEXGILE_CONFIG_DIR.' }
    : { id: 'files', state: 'good', what: `Chats and settings: ${here.configDir}` })

  const { engine, folder } = here
  const { api } = engine
  let answers = true
  const began = Date.now()
  try {
    await engine.open()
    await engine.useWorkspace(await here.workspaceId())
    const at = engine.engine
    out.push({ id: 'engine', state: 'good', what: `The engine answers: ${at?.kind === 'desktop' ? 'the desktop app' : 'the one of this program'}, version ${at?.version}, after ${Date.now() - began} ms` })
  } catch (error) {
    answers = false
    out.push({ id: 'engine', state: 'bad', what: words(error), todo: error instanceof EngineError && error.details ? error.details : `Its record: ${engineLog(here.configDir)}` })
  }

  if (answers) out.push(...await Promise.all([keys(here), model(here), cloud(here)]).then((both) => both.flat()))

  const git = await run('git', ['--version'], folder)
  out.push(git ? { id: 'git', state: 'good', what: git } : { id: 'git', state: 'warn', what: 'Git is not here.', todo: 'The agent works without it, but nothing can be committed, and /rewind knows only the files that the agent changed itself.' })
  const branch = readBranch(folder)
  const isWritable = canWrite(folder)
  out.push({
    id: 'folder', state: isWritable ? 'good' : 'warn',
    what: `${folder}${branch ? `, branch ${branch}` : ', no repository'}${isWritable ? '' : ', cannot be written'}`,
    ...(isWritable ? {} : { todo: 'The agent can read and answer here, and change nothing.' }),
  })

  if (answers) {
    const [isTrusted, sandbox] = await Promise.all([api.isFolderTrusted(folder).catch(() => false), api.getSandboxStatus({ recheck: true }).catch(() => null)])
    const waiting = isTrusted ? await here.workspaceId().then((id) => folderState(here.engine, id, folder)).then((state) => state.waiting, () => null) : null
    const unasked = waiting && waitingWords(waiting)
    out.push(unasked ? { id: 'trust', state: 'warn', what: `This folder is trusted. ${unasked}.`, todo: 'Start nexgile here to look at what they run and to allow it, or say so with nexgile config trust yes.' }
      : isTrusted ? { id: 'trust', state: 'good', what: 'This folder is trusted.' }
      : { id: 'trust', state: 'warn', what: 'This folder is not trusted: its hooks, sources, skills and instructions are off.', todo: 'nexgile config trust yes trusts it. Do that only for what you or your team wrote.' })
    if (!sandbox) out.push({ id: 'sandbox', state: 'warn', what: 'There is no sandbox for commands on this system.' })
    else if (sandbox.active) out.push({ id: 'sandbox', state: 'good', what: `Commands run in a sandbox (${sandbox.backend}, network ${sandbox.network}).${sandbox.reason ? ` ${sandbox.reason}` : ''}` })
    else out.push({ id: 'sandbox', state: sandbox.refusing ? 'bad' : 'warn', what: sandbox.enabled ? `The sandbox for commands does not work: ${sandbox.reason ?? 'no reason is known'}` : 'The sandbox for commands is switched off.', todo: sandbox.enabled ? 'Commands ask first where they would have run in the sandbox.' : 'nexgile config sandbox on switches it on.' })
  }

  if (process.stdout.isTTY) {
    const depth = colorDepth(here.env)
    const { columns, rows } = process.stdout
    out.push({ id: 'terminal', state: columns >= 40 && rows >= 10 ? 'good' : 'warn', what: `Terminal: ${columns} columns, ${rows} rows, ${{ none: 'no colours', basic: '16 colours', 256: '256 colours', true: 'all colours' }[depth]}`, ...(columns >= 40 && rows >= 10 ? {} : { todo: 'Make the window larger, or use --plain.' }) })
  }
  return reportOf(out)
}

/** As the app calls them in its settings */
const STORES: Record<string, string> = { keychain: 'the Keychain of macOS', dpapi: 'Windows', gnome_libsecret: 'the keyring of the desktop', kwallet: 'the KDE wallet', kwallet5: 'the KDE wallet', kwallet6: 'the KDE wallet' }

async function keys({ engine, configDir }: Here): Promise<Finding[]> {
  const file = join(configDir, 'credentials.enc')
  const [health, storage] = await Promise.all([engine.api.getCredentialHealth().catch(() => null), engine.api.getCredentialStorageStatus().catch(() => null)])
  if (storage?.mode === 'locked') {
    return [{
      id: 'keys', state: 'bad', what: 'The saved keys are locked: the key store of the system, which protects them, does not open here.',
      todo: `Open the keyring, or sign in on the screen of this computer, and try again. If its key is gone, move ${file} away and set the keys again with nexgile login.`,
    }]
  }
  if (health && !health.healthy) return [{ id: 'keys', state: 'bad', what: `The saved keys cannot be read: ${health.issues.map((issue) => issue.message).join(' ')}`, todo: 'nexgile login saves a key again.' }]
  if (process.platform !== 'win32' && existsSync(file) && (statSync(file).mode & 0o077) !== 0) return [{ id: 'keys', state: 'warn', what: `Others on this computer can read ${file}.`, todo: `Take that right away: chmod 600 ${file}` }]
  if (storage?.mode === 'os-keychain') return [{ id: 'keys', state: 'good', what: `The saved keys can be read. They are protected by ${STORES[storage.store ?? ''] ?? 'the key store of the system'}.` }]
  return [{ id: 'keys', state: 'good', what: 'The saved keys can be read. They are in a file that only you can read.' }]
}

async function model({ engine, env }: Here): Promise<Finding[]> {
  const { api } = engine
  const connections = await api.listLlmConnectionsWithStatus()
  const ready = usable(connections)
  if (!ready.length) {
    const [found] = keysInEnv(env)
    return [{ id: 'model', state: found ? 'warn' : 'bad', what: 'No model is set up.', todo: found ? `The key in ${found.variable} is used with the first chat.` : 'nexgile login sets up the key of a provider.' }]
  }
  const first = ready.find((one) => one.isDefault) ?? ready[0]!
  const others = ready.length > 1 ? ` (and ${ready.length - 1} more)` : ''
  const answer = await within(20_000, api.testLlmConnection(first.slug).catch((error: unknown) => ({ success: false, error: words(error) })), { success: false, error: 'No answer after 20 seconds.' })
  if (answer.success) return [{ id: 'model', state: 'good', what: `Models: ${first.name}${others}. ${first.name} answers.` }]
  return [{ id: 'model', state: 'bad', what: `Models: ${first.name}${others}. ${first.name} does not answer: ${answer.error ?? 'no reason was given'}`, todo: 'Look at the network and at the key. nexgile login sets a new one.' }]
}

/** The account at Nexgile Cloud, which nobody needs for the work on this computer. */
async function cloud({ engine, workspaceId, configDir }: Here): Promise<Finding[]> {
  const status = await within(20_000, workspaceId().then((id) => engine.api.getCloudSpecsStatus(id)).catch(() => null), null)
  if (!status) return [{ id: 'cloud', state: 'warn', what: 'The sign-in to Nexgile Cloud could not be read.', todo: `Its record: ${engineLog(configDir)}` }]
  const { account, unreachable } = status
  if (!account.address) return [{ id: 'cloud', state: 'good', what: 'Nexgile Cloud: nobody is signed in. The work on this computer does not need it; nexgile login cloud signs in.' }]
  const { host } = new URL(account.address)
  if (account.needsSignIn) return [{ id: 'cloud', state: 'warn', what: `Nexgile Cloud: the sign-in at ${host} is over.`, todo: 'nexgile login cloud signs in again.' }]
  if (unreachable) return [{ id: 'cloud', state: 'warn', what: `Nexgile Cloud: signed in at ${host}, which does not answer now.`, todo: 'Look at the network. The work on this computer goes on without it.' }]
  const name = nameOf(status)
  return [{ id: 'cloud', state: 'good', what: `Nexgile Cloud: signed in at ${host}${name ? ` as ${name}` : ''}.` }]
}

export async function doctor(here: Here, isJson: boolean, output: Output): Promise<ExitCode> {
  const report = await examine(here)
  if (isJson) output.out(JSON.stringify(report.findings))
  else output.lines(report.lines(output.cells))
  return report.findings.some((one) => one.state === 'bad') ? EXIT.failed : EXIT.done
}
