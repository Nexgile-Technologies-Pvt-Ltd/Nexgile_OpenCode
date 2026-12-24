/**
 * The API file of a connected repository a contract is compared with (DSI-1), read from the head of the repository's
 * default branch (or, for a drift check, from the commit it checks) with the files it refers to. The read uses the project's connection (`repository_read` tokens of the
 * GitHub App, or the GitLab connection), never a person's own rights; the caller checked those for the project.
 */
import { MAX_CONTRACT_BYTES } from '@nexgile/spec-model/contracts/files'
import type { GitHostClient, GitTreeEntry } from '../repo-sync/git-host.ts'
import { refusalOf, repoRefOf } from '../repo-sync/export.ts'
import { isConnectedHost } from '../repo-sync/host-error-types.ts'
import type { ConnectedRepository } from '../repo-sync/store.ts'
import { MAX_REACHED_FILES, TooManyReferences, type ContractFile, type ContractFiles } from './texts.ts'

export type RepositoryHost = (orgId: string, repo: ConnectedRepository) => GitHostClient

export interface RepositoryContract {
  fullName: string
  branch: string
  commitSha: string
  /** Null when the branch has no such file, or it is too large or not UTF-8 text. */
  file: ContractFile | null
  files: ContractFiles
}

/** UTF-8 text of a file, byte for byte (a byte order mark stays); null for anything else. */
export function textOfBytes(bytes: Uint8Array): string | null {
  try {
    const text = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true }).decode(bytes)
    return text.includes('\u0000') ? null : text
  } catch {
    return null
  }
}

const folderOf = (path: string) => path.split('/').slice(0, -1).join('/')

/** Reads `path` at the head of the default branch, or at `commitSha`. Throws the API's refusal when the host cannot be read now. */
export async function repositoryContract(host: RepositoryHost, orgId: string, repo: ConnectedRepository, path: string, commitSha?: string): Promise<RepositoryContract> {
  const branch = repo.defaultBranch ?? 'main'
  let asked: ReturnType<RepositoryHost> | undefined
  const guarded = async <T>(read: () => Promise<T>): Promise<T> => {
    try {
      return await read()
    } catch (err) {
      throw refusalOf(err, 'import', asked)
    }
  }
  const client = await guarded(async () => (asked = host(orgId, repo)))
  const ref = repoRefOf(orgId, repo)
  const head = await guarded(() => (commitSha === undefined ? client.getBranchHead(ref, branch) : client.getCommit(ref, commitSha)))
  const entries = new Map<string, GitTreeEntry>()
  const listed = new Set<string>()
  const load = async (paths: readonly string[]) => {
    // GitHub gives the whole tree in one answer; GitLab and Azure DevOps are asked for the folders of the files only
    const folders = [...new Set(paths.map(folderOf))].filter((folder) => !listed.has(folder))
    if (!head || folders.length === 0 || (!isConnectedHost(repo.provider) && listed.size > 0)) return
    // a folder is a call to them, whether the files are there or not
    if (isConnectedHost(repo.provider) && folders.length > MAX_REACHED_FILES) throw new TooManyReferences()
    const tree = await guarded(() => client.readTreeListing(ref, head.treeSha, folders))
    for (const folder of folders) listed.add(folder)
    for (const entry of tree.entries) entries.set(entry.path, entry)
  }
  const files: ContractFiles = {
    async find(paths) {
      await load(paths)
      return paths.flatMap((p) => {
        const entry = entries.get(p)
        // a symlink or a submodule is not followed: it may lead anywhere
        if (!entry || entry.type !== 'blob' || (entry.mode !== '100644' && entry.mode !== '100755') || (entry.size ?? 0) > MAX_CONTRACT_BYTES) return []
        return [
          {
            path: p,
            sha: entry.sha,
            bytes: entry.size ?? 0,
            text: async () => {
              const bytes = await guarded(() => client.readBlob(ref, entry.sha))
              return bytes.byteLength > MAX_CONTRACT_BYTES ? null : textOfBytes(bytes)
            },
          },
        ]
      })
    },
  }
  const file = head ? ((await files.find([path]))[0] ?? null) : null
  return { fullName: repo.fullName, branch, commitSha: head?.commitSha ?? '', file, files }
}
