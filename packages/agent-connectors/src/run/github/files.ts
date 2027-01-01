import { BadInput, ChangedThere } from '../../calls/fill.ts'
import { isObject, type Json, type JsonObject } from '../../json.ts'
import { inAnswer, isText } from '../common.ts'
import type { AppFunction, AskedAnswer, FunctionParts } from '../index.ts'
import { type Asks, list, MOST_BYTES, nameOf, REPO_PATH, repoOf } from './common.ts'
import { noSecretIn, notMain, ownBranch, ownFile } from './guard.ts'
import { MOST_FOUND } from './issues.ts'
import { canBeChanged, placeOf } from './place.ts'

// ── The files of a repository ────────────────────────────────────────────────

/** The way to a file with each of its folders by itself, so that a slash stays one. */
export function wayTo(value: Json | undefined, isNeeded = true): { path: string; values: JsonObject; way: string } {
  const way = String(value ?? '').replaceAll(/^\/+|(?<!\/)\/+$/g, '')
  const parts = way === '' ? [] : way.split('/')
  if ((isNeeded && parts.length === 0) || parts.some((one) => one === '' || one === '.' || one === '..')) throw new BadInput('"path" has to be the way to a file in the repository, such as "docs/start.md".')
  return { way, path: parts.map((_, at) => `/{part${at}}`).join(''), values: Object.fromEntries(parts.map((one, at) => [`part${at}`, one])) }
}
const branchIn = (input: JsonObject): Record<string, string> => (isText(input.branch) ? { ref: '${input.branch}' } : {})
const contents = ({ ask }: Asks, input: JsonObject, to: ReturnType<typeof wayTo>, how: Parameters<FunctionParts['ask']>[2] = {}, headers?: Record<string, string>): Promise<AskedAnswer> =>
  ask({ method: 'GET', path: `${REPO_PATH}/contents${to.path}`, query: branchIn(input), ...(headers && { headers }) }, { ...repoOf(input.repo), ...to.values, branch: input.branch ?? null }, how)

const KINDS: Readonly<Record<string, string>> = { file: 'file', dir: 'folder', symlink: 'link', submodule: 'repository', blob: 'file', tree: 'folder', commit: 'repository' }
/** Another repository inside of this one. An older version of the API calls it a file in the list of a folder "for backwards compatibility", and it has nothing to load. */
const isRepository = (one: JsonObject): boolean => one.type === 'file' && one.download_url === null && /\/git\/trees\/[^/]+$/.test(String(one.git_url))
const findFiles: AppFunction = async ({ input, ask, note, limit }) => {
  const to = wayTo(input.folder, false)
  const from = (one: JsonObject): JsonObject => ({ path: one.path!, kind: isRepository(one) ? 'repository' : (KINDS[String(one.type)] ?? 'file'), bytes: one.size ?? null })
  if (!isText(input.words)) {
    const { value } = await contents({ ask }, input, to)
    if (!Array.isArray(value)) throw new BadInput(`"${to.way}" is a file, and not a folder.`)
    if (value.length >= MOST_FOUND) note('GitHub gives the first 1,000 entries of a folder. Look for a part of the name to find others.')
    return { files: (value as JsonObject[]).slice(0, limit + 1).map(from) }
  }
  const branch = isText(input.branch) ? input.branch : inAnswer(((await ask({ method: 'GET', path: REPO_PATH }, { ...repoOf(input.repo) })).value as JsonObject).default_branch, 'the main branch of the repository')
  const { value } = await ask({ method: 'GET', path: `${REPO_PATH}/git/trees/{branch}`, query: { recursive: 1 } }, { ...repoOf(input.repo), branch })
  const { tree, truncated } = value as unknown as { tree: JsonObject[]; truncated: boolean }
  if (truncated) note('The repository has too many files for one answer of GitHub, so some were not looked at. Name a folder.')
  const words = input.words.toLowerCase().split(/\s+/).filter((one) => one !== '')
  return { files: tree.filter((one) => one.type !== 'tree' && (to.way === '' || String(one.path).startsWith(`${to.way}/`)) && words.every((word) => String(one.path).toLowerCase().includes(word))).slice(0, limit + 1).map(from) }
}

const bytesOf = (base64: string): Uint8Array => Uint8Array.from(atob(base64.replaceAll(/\s/g, '')), (sign) => sign.charCodeAt(0))
export function base64Of(bytes: Uint8Array): string {
  let text = ''
  for (let at = 0; at < bytes.length; at += 0x8000) text += String.fromCharCode(...bytes.subarray(at, at + 0x8000))
  return btoa(text)
}
/** Null: it is no text, or too long to stand in an answer. */
export function plainText(bytes: Uint8Array): string | null {
  if (bytes.length > 200_000 || bytes.includes(0)) return null
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return null
  }
}
/** What stands at the path. Null: nothing. A folder and a link into another repository are no files. */
async function fileAt(parts: Asks, input: JsonObject): Promise<JsonObject | null> {
  const to = wayTo(input.path)
  const { value, status } = await contents(parts, input, to, { takes: [404] })
  if (status === 404) return null
  if (Array.isArray(value)) throw new BadInput(`"${to.way}" is a folder, and not a file.`)
  if ((value as JsonObject).type === 'submodule') throw new BadInput(`"${to.way}" is another repository, and not a file.`)
  return value as JsonObject
}
const readFile: AppFunction = async ({ input, ask, keep }) => {
  // "not found" is for whoever reads it, with the words of GitHub
  const to = wayTo(input.path)
  const one = (await contents({ ask }, input, to)).value as JsonObject | JsonObject[]
  if (Array.isArray(one)) throw new BadInput(`"${to.way}" is a folder, and not a file.`)
  if (one.type === 'submodule') throw new BadInput(`"${to.way}" is another repository, and not a file.`)
  // over 1 MB, the answer holds no content
  const bytes = one.encoding === 'base64' && (isText(one.content) || one.size === 0) ? bytesOf(String(one.content)) : (await contents({ ask }, input, to, { asFile: MOST_BYTES }, { Accept: 'application/vnd.github.raw+json' })).file!.bytes
  const text = plainText(bytes)
  // GitHub does not say what a file is
  return { path: one.path!, name: one.name!, bytes: bytes.length, text, content: keep({ name: inAnswer(one.name, 'the name of the file') as string, type: text === null ? null : 'text/plain', bytes }), link: one.html_url ?? null, version: one.sha! }
}

export async function newBytes({ input, file }: Pick<FunctionParts, 'input' | 'file'>, most = MOST_BYTES): Promise<Uint8Array> {
  if ((input.text === undefined) === (input.file === undefined)) throw new BadInput('Give the content as "text", or as a "file": one of the two.')
  if (typeof input.text === 'string') return new TextEncoder().encode(input.text)
  const from = file(input.file)
  if (from.size > most) throw new BadInput(`The file has more than ${Math.floor(most / 1_000_000)} MB.`)
  const all = new Uint8Array(from.size)
  let at = 0
  for await (const part of from.read()) {
    all.set(part, at)
    at += part.length
  }
  return all
}
/** The name that Git gives to this content. */
export async function gitName(bytes: Uint8Array): Promise<string> {
  const head = new TextEncoder().encode(`blob ${bytes.length}\0`)
  const all = new Uint8Array(head.length + bytes.length)
  all.set(head)
  all.set(bytes, head.length)
  return [...new Uint8Array(await globalThis.crypto.subtle.digest('SHA-1', all))].map((one) => one.toString(16).padStart(2, '0')).join('')
}
/** The version that is there now, held against the one that the agent has read. */
async function nowThere(parts: Asks, input: JsonObject, version: string | null | undefined): Promise<JsonObject | null> {
  const there = await fileAt(parts, input)
  if (isText(version) && there?.sha !== version) throw new ChangedThere('This file is not the one that was read: somebody has changed it, or it is another one in this branch. Read it again.')
  return there
}
const commitIn = (value: Json | undefined): JsonObject => { const { commit } = value as { commit: JsonObject }; return { commit: commit.sha!, link: commit.html_url! } }

const writeFile: AppFunction = async (parts) => {
  const { input, run, ask } = parts
  const bytes = await newBytes(parts)
  if (!isText(input.message)) throw new BadInput('"message" is empty: say in a few words what was changed.')
  const to = wayTo(input.path)
  const there = await nowThere({ ask }, input, run.version)
  if (there && there.type !== 'file') throw new BadInput(`"${to.way}" is a link to another file, and not a file.`)
  const { value } = await ask({ method: 'PUT', path: `${REPO_PATH}/contents${to.path}`, body: '${input.body}' }, {
    ...repoOf(input.repo), ...to.values, body: { message: input.message, content: base64Of(bytes), ...(there && { sha: there.sha! }), ...(isText(input.branch) && { branch: input.branch }) },
  })
  return { path: to.way, isNew: there === null, ...commitIn(value) }
}
const writtenFile: AppFunction = async (parts) => {
  const { input, ask } = parts
  const there = await fileAt({ ask }, input)
  if (there?.sha !== (await gitName(await newBytes(parts)))) return { found: [] }
  const last = await lastCommit({ ask }, input)
  return { found: [{ path: wayTo(input.path).way, ...last }] }
}
/** The last commit that touched the file. */
async function lastCommit({ ask }: Asks, input: JsonObject): Promise<JsonObject> {
  const { value } = await ask({ method: 'GET', path: `${REPO_PATH}/commits`, query: { path: '${input.path}', ...(isText(input.branch) && { sha: '${input.branch}' }), per_page: 2 } }, { ...repoOf(input.repo), path: wayTo(input.path).way, branch: input.branch ?? null })
  const [one, ...more] = list<JsonObject>(value)
  return { isNew: more.length === 0, commit: one!.sha!, link: one!.html_url! }
}
const deleteFile: AppFunction = async ({ input, run, ask }) => {
  if (!isText(input.message)) throw new BadInput('"message" is empty: say in a few words why.')
  const to = wayTo(input.path)
  const there = await nowThere({ ask }, input, run.version)
  if (!there) throw new BadInput(`There is no file "${to.way}" here.`)
  const { value } = await ask({ method: 'DELETE', path: `${REPO_PATH}/contents${to.path}`, body: '${input.body}' }, { ...repoOf(input.repo), ...to.values, body: { message: input.message, sha: there.sha!, ...(isText(input.branch) && { branch: input.branch }) } })
  return commitIn(value)
}
const goneFile: AppFunction = async ({ input, ask }) => {
  // a branch that is not there would look like a file that is gone
  if (await fileAt({ ask }, input)) return { found: [] }
  return { found: [await lastCommit({ ask }, input)] }
}

/** Only in a branch and at a file that the area leaves to agents. What stands in it was looked at before, so that nobody hears from GitHub of a key that we have sent. */
const onOwnBranch = (change: AppFunction): AppFunction => async (parts) => {
  const { input, settings, ask, note } = parts
  const branch = ownBranch(settings, input.branch)
  const { way } = wayTo(input.path)
  ownFile(settings, way)
  if (change === writeFile) await newBytes(parts).then((bytes) => noSecretIn(way, bytes, plainText(bytes)))
  const { place, found } = await placeOf({ ask, note }, repoOf(input.repo), { fields: 'ref(qualifiedName: $ref) { target { oid } }', takes: '$ref: String!', values: { ref: `refs/heads/${branch}` } })
  notMain(settings, branch, place.main)
  canBeChanged(place)
  if (!isObject(found.ref)) throw new BadInput(`"${nameOf(place.repo)}" has no branch "${branch}". Make it first.`)
  return change({ ...parts, input: { ...input, repo: nameOf(place.repo) } })
}
/**
 * The first version of these actions knew no branches of an agent, and packages of that time write to the main one. They may go on, until an administrator
 * says in the settings of the connection where agents write. A workflow was never meant with it.
 */
const asBefore = (change: AppFunction): AppFunction => async (parts) => {
  const { input, settings, ask } = parts
  ownFile(settings, wayTo(input.path).way)
  if (settings.branches === undefined) return change(parts)
  const branch = isText(input.branch) ? input.branch : (await placeOf({ ask }, repoOf(input.repo))).place.main ?? 'main'
  return onOwnBranch(change)({ ...parts, input: { ...input, branch } })
}

export const FILES: Readonly<Record<string, AppFunction>> = {
  'find-files': findFiles, 'read-file': readFile, 'written-file': writtenFile, 'gone-file': goneFile,
  'write-own-file': onOwnBranch(writeFile), 'delete-own-file': onOwnBranch(deleteFile), 'write-file': asBefore(writeFile), 'delete-file': asBefore(deleteFile),
}
