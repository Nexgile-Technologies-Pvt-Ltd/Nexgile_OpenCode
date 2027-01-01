/**
 * The files of a model out of a folder of a connected repository (DRF-4), as this person may read it at its Git host. Only files that can hold a model are read, as texts. Nothing of them is run, no
 * name in them leads to another file, and nothing is kept here: the page reads them as it reads files of a computer.
 */
import { isModelFile } from '@nexgile/agent-ontology/from-models'
import type { Db } from '@nexgile/db'
import { COMPANY_MODEL_LIMITS as L, type CompanyModelFolder } from '@nexgile/platform-client'
import { ApiError } from '../../http/errors.ts'
import type { RepositoryRights } from '../../modules/repository-rights/service.ts'
import type { GitTreeEntry } from '../../specs/repo-sync/git-host.ts'
import { ConnectedPlace, repositoryOf, type RepositoryEnv } from '../../studio/skills/connected-place.ts'
import { FilesTooLarge } from '../../studio/skills/place.ts'

export interface FolderEnv extends RepositoryEnv {
  db: Db
  rights: Pick<RepositoryRights, 'access' | 'asPerson' | 'byPerson'>
}
export interface FolderAsked {
  orgId: string
  userId: string
  repositoryId: string
  /** Without it, the default branch. */
  branch?: string
  path: string
}

const LINK = '120000'
const tooLarge = () => new ApiError('conflict', `The files of a model in this folder hold more than ${L.folderBytes / 1024 / 1024} MB together. Choose a folder in it.`, { details: { reason: 'too_large' } })
const notThere = () => new ApiError('not_found', 'This repository does not exist.')

export async function modelFolder(env: FolderEnv, { orgId, userId, repositoryId, branch, path }: FolderAsked): Promise<CompanyModelFolder> {
  // where each person sees what they may read at the host, the host says it now. One that they may not read is as one that nobody has
  if ((await env.rights.byPerson(orgId)) && (await env.rights.access({ orgId, userId }, [repositoryId], 'now')).notReadable.length > 0) throw notThere()
  const repository = await env.rights.asPerson(userId, () => env.db.withOrg(orgId, (tx) => repositoryOf(tx, repositoryId), { userId, name: 'company_models.repository' }))
  const place = new ConnectedPlace(env, { orgId, userId }, repository)
  const { ref, commit } = await place.choose(branch === undefined ? { is: 'nothing' } : { is: 'ref', kind: 'branch', name: branch, path: '' })
  const found = await place.tree(commit, path)
  // one file is as good as a folder with one file
  const entries: readonly GitTreeEntry[] = found.isFile ? (await place.tree(commit, path.includes('/') ? path.slice(0, path.lastIndexOf('/')) : '')).entries.filter((one) => one.path === path) : found.entries
  if (entries.length === 0) throw new ApiError('not_found', path === '' ? 'There are no files in this branch.' : `There is no folder "${path}" in the branch "${ref.name}".`, { details: { reason: 'no_folder' } })

  const blobs = entries.filter(({ type }) => type === 'blob')
  // a link names another place, and nobody goes there
  const wanted = blobs.filter((one) => one.mode !== LINK && isModelFile(one.path)).sort((left, right) => (left.path < right.path ? -1 : 1))
  if (wanted.length > L.files) throw new ApiError('conflict', `This folder has ${wanted.length} files that can hold a model, and at most ${L.files} are read at once. Choose a folder in it.`, { details: { reason: 'too_many_files' } })
  let bytes: Map<string, Uint8Array | null>
  try { bytes = await place.files(commit, wanted, { each: L.folderBytes, all: L.folderBytes }) } catch (error) { throw error instanceof FilesTooLarge ? tooLarge() : error }

  const files: CompanyModelFolder['files'] = []
  const left: string[] = []
  const start = path === '' || found.isFile ? '' : `${path}/`
  let all = 0
  for (const one of wanted) {
    const own = bytes.get(one.sha)
    const name = one.path.slice(start.length)
    // some hosts say how large a file is only when they give it
    if ((all += own?.byteLength ?? 0) > L.folderBytes) throw tooLarge()
    const text: string | null = own ? textOf(own) : null
    if (text === null) left.push(name)
    else files.push({ path: name, text })
  }
  return { branch: ref.name!, commit, files, others: blobs.length - wanted.length, left }
}

/** Null: it is no text. */
function textOf(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes)
    return text.includes('\0') ? null : text
  } catch {
    return null
  }
}
