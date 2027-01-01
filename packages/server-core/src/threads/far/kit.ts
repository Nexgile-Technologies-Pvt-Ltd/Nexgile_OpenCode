/**
 * What a thread needs to work on a machine of its own (MCH-2), as one pack: the workspace's settings, its workstream with memory, instructions,
 * skills and sources, and the thread itself with its chats when it had some. The checkouts are there already: the machine's disk is a copy of
 * the workspace's (MCH-1).
 *
 * What is brought along is named here, file by file and folder by folder. Everything else stays: other chats, other workstreams, schedules, the
 * file with the sign-ins (the machine asks for those that the thread may use, `signInsFor`), logs, and the state of the workspace's own runner.
 * The settings are compared at each start of the machine, so a thread that is written to a week later works with those of that day.
 */
import { createHash } from 'crypto'
import { mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'fs'
import { homedir } from 'os'
import { basename, dirname, join, relative, sep } from 'path'
import { getWorkspaceArtifactsPath } from '@nexgile/shared/artifacts/store'
import { CONFIG_DIR } from '@nexgile/shared/config/paths'
import type { CredentialManager, StoredCredential } from '@nexgile/shared/credentials'
import { getProjectPath, type LoadedProject } from '@nexgile/shared/projects'
import { getSessionPath } from '@nexgile/shared/sessions'
import { getProjectThreadsPath, projectThreadsPaths, readProjectChat, readThreadsIndex, THREADS_STATE_VERSION, type ThreadRecord, type ThreadsIndex } from '@nexgile/shared/threads'
import { KEY_FILE, keyIn } from '../../sessions/own-answers'
import { PASTED_FILES_DIR } from '../attached-files'
import { filesIn, inside } from './files'
import { readPack, writePack, type PackEntry } from './pack'
import type { KitHead, SignIn } from './protocol'
import { farChangesRef, otherChangesRef } from './work'
import { git } from '../worktrees'

/** Of the app's own folder. */
const SETTINGS_FILES = [
  'config.json', 'config-defaults.json', 'preferences.json', 'mcp.json', 'mcp-marketplace-installs.json', 'hooks.json', 'trusted-folders.json', 'cloud-trust.json',
  'cowork-specs.json', 'containers.json', 'editor-settings.json', 'skill-mcp-approvals.json', 'managed-catalog.json',
  // the card of an answer is one of the app on either machine
  KEY_FILE,
]
const SETTINGS_FOLDERS = ['permissions', 'skills', 'agents', 'extensions', 'mcp-servers', 'design-system', 'catalog']
/** Of the workspace's folder: what is not settings, or is somebody else's work. */
const NOT_OF_WORKSPACE = /^(sessions|projects|artifacts|pages|tasks|uploads|automations[^/]*|[^/]*-history\.jsonl|events\.jsonl|drafts[^/]*|logs)(\/|$)/
/** Of the workstream's folder. */
const NOT_OF_PROJECT = /^(threads|library-versions|usage\.jsonl)(\/|$)/
/** Copies that programs make again, in any of them. */
const MADE_AGAIN = /(^|\/)(cache|\.cache|node_modules|\.git)(\/|$)|\.credential-cache\.json$/

const MAX_SETTINGS_FILE = 25 * 1024 * 1024
/** The files of the workstream's Library, and its artifacts: the largest stay behind when they weigh more. */
const MAX_LIBRARY_BYTES = 200 * 1024 * 1024
const MAX_ARTIFACT_BYTES = 50 * 1024 * 1024

type KitFile =
  /** `config`: the app's own folder; `root`: the workspace's; `home`: the user's. */
  | { at: 'config' | 'root' | 'home'; path: string }
  | { at: 'threads' }

type Entry = PackEntry<KitFile>

export interface KitSource {
  workspaceRoot: string
  project: LoadedProject
  thread: ThreadRecord
  configDir?: string
  home?: string
  log?: (line: string) => void
}

function settingsOf({ workspaceRoot: root, project, configDir = CONFIG_DIR, home = homedir(), log }: KitSource): Entry[] {
  const out: Entry[] = []
  const add = (at: 'config' | 'root' | 'home', base: string, paths: readonly string[], maxFile = MAX_SETTINGS_FILE) => {
    for (const path of paths) {
      const size = sizeOf(join(base, path))
      if (size === null || MADE_AGAIN.test(path)) continue
      if (size > maxFile) log?.(`${path} is too big for a machine of a thread: it stays in the workspace`)
      else out.push({ head: { at, path }, file: join(base, path) })
    }
  }
  /** The smallest first, as far as they fit. */
  const addUpTo = (base: string, paths: readonly string[], max: number) => {
    let left = max
    for (const { path, size } of paths.map(p => ({ path: p, size: sizeOf(join(base, p)) ?? 0 })).sort((a, b) => a.size - b.size)) {
      left -= size
      if (left < 0) {
        log?.(`${path} does not fit on the machine of a thread: it stays in the workspace`)
        break
      }
      out.push({ head: { at: 'root', path }, file: join(base, path) })
    }
  }
  keyIn(configDir)
  add('config', configDir, [...SETTINGS_FILES, ...SETTINGS_FOLDERS.flatMap(folder => filesIn(join(configDir, folder), p => MADE_AGAIN.test(p)).map(path => `${folder}/${path}`))])
  add('home', home, filesIn(join(home, '.agents', 'skills'), p => MADE_AGAIN.test(p)).map(path => `.agents/skills/${path}`))
  add('root', root, filesIn(root, path => NOT_OF_WORKSPACE.test(path) || MADE_AGAIN.test(path)))
  const own = `projects/${project.config.slug}`
  const ofProject = filesIn(getProjectPath(root, project.config.slug), path => NOT_OF_PROJECT.test(path))
  add('root', root, ofProject.filter(path => !path.startsWith('assets/')).map(path => `${own}/${path}`))
  addUpTo(root, ofProject.filter(path => path.startsWith('assets/')).map(path => `${own}/${path}`), MAX_LIBRARY_BYTES)
  addUpTo(root, artifactsOf(root, project.config.id), MAX_ARTIFACT_BYTES)
  return out
}

function artifactsOf(root: string, projectId: string): string[] {
  const folder = getWorkspaceArtifactsPath(root)
  const all = filesIn(folder)
  const ours = new Set(all.filter(path => path.endsWith('/artifact.json') && path.split('/').length === 2).filter((path) => {
    try {
      return (JSON.parse(readFileSync(join(folder, path), 'utf-8')) as { projectId?: string }).projectId === projectId
    } catch {
      return false
    }
  }).map(path => dirname(path)))
  return all.filter(path => ours.has(path.split('/')[0]!)).map(path => `artifacts/${path}`)
}

function sizeOf(file: string): number | null {
  try {
    const is = statSync(file)
    return is.isFile() ? is.size : null
  } catch {
    return null
  }
}

/** The settings as they are now, in one word: another one means that the machine has older ones. */
function digestOf(entries: readonly Entry[]): string {
  const hash = createHash('sha256')
  for (const entry of entries) {
    if (!('file' in entry)) continue
    const is = statSync(entry.file, { throwIfNoEntry: false })
    if (is) hash.update(`${JSON.stringify(entry.head)} ${is.size} ${Math.round(is.mtimeMs)}\n`)
  }
  return hash.digest('hex').slice(0, 24)
}

/** The thread as its machine gets it: its own record, the others to be read, and its chats. */
async function threadOf({ workspaceRoot: root, project, thread }: KitSource, chats: readonly string[]): Promise<Entry[]> {
  const { slug } = project.config
  const own: ThreadRecord = { ...thread, machine: undefined, worksOn: undefined }
  const folder = thread.folder || project.config.workingDirectory || ''
  if (own.worktree && !own.worktreeRemovedAt) {
    // Its checkout went with the machine that it had: it comes back from what was handed over, as after Resolve
    const handed = thread.machine?.handedOver
    const at = new Date().toISOString()
    own.worktreeRemovedAt = at
    own.snapshotRef = handed?.changes ? farChangesRef(thread.id) : undefined
    own.repos = await Promise.all((own.repos ?? []).map(async (repo) => {
      const ref = otherChangesRef(thread.id, repo.folder)
      const has = await git(repo.folder, ['rev-parse', '--verify', '--quiet', `${ref}^{commit}`])
      return { ...repo, removedAt: at, snapshotRef: has.ok ? ref : undefined }
    }))
    if (!own.repos.length) own.repos = undefined
  }
  own.folder = folder || own.folder
  const index = readThreadsIndex(root, slug)
  const at = new Date().toISOString()
  const threads: ThreadsIndex = {
    version: THREADS_STATE_VERSION,
    // The others are elsewhere, wherever that is: they are there to be read
    threads: index.threads.map(th => (th.id === thread.id ? own : { ...th, machine: th.machine ?? { at }, inbox: undefined, pendingNotes: undefined })),
  }
  const chat = readProjectChat(root, slug).filter(entry => entry.id === thread.fromEntryId || ('threadId' in entry && entry.threadId === thread.id))
  const text = JSON.stringify({ threads, chat })
  // The files of its run (its item, the contracts), and those that a person pasted and its words name
  const base = getProjectThreadsPath(root, slug)
  const runs = [thread.workItem?.runId, thread.cloudTask?.runId].filter(Boolean)
  const named = filesIn(base, path => !path.startsWith(PASTED_FILES_DIR) && !['run-files', 'contracts'].includes(path.split('/')[0]!))
    .filter(path => (path.startsWith(`${PASTED_FILES_DIR}/`) ? text.includes(basename(path)) : runs.includes(path.split('/')[1])))
  return [
    { head: { at: 'threads' }, text },
    ...named.map((path): Entry => ({ head: { at: 'root', path: `${relative(root, base).split(sep).join('/')}/${path}` }, file: join(base, path) })),
    ...chats.flatMap(id => filesIn(getSessionPath(root, id)).map((path): Entry => ({ head: { at: 'root', path: `sessions/${id}/${path}` }, file: join(getSessionPath(root, id), path) }))),
  ]
}

/** Writes the kit into `file`. Null: the machine has the thread, and these settings (`has`). */
export async function packKit(source: KitSource & { file: string; has?: string; withThread: boolean; done: number; workspaceId: string; dataFolder: string; chats: readonly string[] }): Promise<KitHead | null> {
  const settings = settingsOf(source)
  const id = digestOf(settings)
  if (!source.withThread && source.has === id) return null
  const pack = await writePack<KitFile>(source.file, [...settings, ...(source.withThread ? await threadOf(source, source.chats) : [])])
  const { config } = source.project
  return {
    id, parts: pack.parts, bytes: pack.bytes, digest: pack.digest, dataFolder: source.dataFolder,
    thread: { workspaceId: source.workspaceId, projectId: config.id, slug: config.slug, threadId: source.thread.id, done: source.done },
  }
}

export interface KitPlaces {
  configDir: string
  home: string
  /** The folder of the workspace's data here: what a text says of the other one's is about this one (they differ in tests only). */
  dataFolder: string
}

/** Puts a kit where the engine looks, before it starts. Returns the workspace's folder. */
export async function placeKit(file: string, kit: KitHead, places: KitPlaces): Promise<string> {
  const { configDir, home } = places
  const isMoved = kit.dataFolder !== places.dataFolder
  const here = (text: string) => (isMoved ? text.replaceAll(kit.dataFolder, places.dataFolder) : text)
  let root: string | null = null
  const rootOf = (): string => {
    if (root) return root
    const config = JSON.parse(readFileSync(join(configDir, 'config.json'), 'utf-8')) as { workspaces?: Array<{ id: string; rootPath: string }> }
    const found = config.workspaces?.find(ws => ws.id === kit.thread.workspaceId)?.rootPath
    if (!found) throw new Error('The workspace is not in the settings that came with the thread')
    root = found
    return found
  }
  const at = new Map<object, string>()
  await readPack<KitFile>(file, (head) => {
    if (head.at === 'threads') return 'text'
    const to = inside(head.at === 'config' ? configDir : head.at === 'home' ? home : rootOf(), head.path)
    at.set(head, to)
    return to
  }, (head, text) => {
    if (head.at === 'threads') {
      const { threads, chat } = JSON.parse(here(text!)) as { threads: ThreadsIndex; chat: unknown[] }
      const paths = projectThreadsPaths(rootOf(), kit.thread.slug)
      placeText(paths.threads, `${JSON.stringify(threads, null, 2)}\n`)
      placeText(paths.chat, chat.map(entry => `${JSON.stringify(entry)}\n`).join(''))
      return
    }
    const to = at.get(head)!
    at.delete(head)
    if (isMoved && /\.(json|jsonl)$/.test(to)) placeText(to, here(readFileSync(to, 'utf-8')))
  })
  return rootOf()
}

function placeText(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(file, text)
}

/** Sign-ins that no thread needs: the account of the app itself, and what publishes pages. */
const NOT_FOR_THREADS: ReadonlySet<string> = new Set(['nexgile_account', 'nexgile_cloud', 'computer_line', 'page_publish_token', 'messaging_bearer'])
/** A sign-in whose end is not known is asked for again after this long. */
const RENEW_AFTER_MS = 30 * 60_000

/** What the workspace's chats sign in with, for the machine of a thread of `projectId`. What renews a sign-in stays here. */
export async function signInsFor(manager: Pick<CredentialManager, 'list' | 'get'>, projectId: string, now = Date.now()): Promise<SignIn[]> {
  const out: SignIn[] = []
  for (const id of await manager.list()) {
    if (NOT_FOR_THREADS.has(id.type) || (id.type === 'project_secrets' && id.name !== projectId)) continue
    const credential = await manager.get(id)
    if (credential) out.push({ id, credential: withoutRenewal(credential, now) })
  }
  return out
}

export function withoutRenewal({ refreshToken, clientSecret: _secret, ...credential }: StoredCredential, now = Date.now()): StoredCredential {
  return { ...credential, ...(refreshToken && !credential.expiresAt ? { expiresAt: now + RENEW_AFTER_MS } : {}) }
}

/** On the thread's machine: the sign-ins are those that the workspace gave, and no others. */
export async function takeSignIns(manager: Pick<CredentialManager, 'list' | 'set' | 'delete'>, given: readonly SignIn[]): Promise<void> {
  const names = new Set(given.map(({ id }) => JSON.stringify(sorted(id))))
  for (const id of await manager.list()) if (!names.has(JSON.stringify(sorted(id)))) await manager.delete(id)
  for (const { id, credential } of given) await manager.set(id, credential)
}

const sorted = (id: SignIn['id']): Array<[string, unknown]> => Object.entries(id).filter(([, value]) => value !== undefined).sort(([a], [b]) => a.localeCompare(b))

export const dropKit = (file: string): void => { rmSync(file, { force: true }) }
