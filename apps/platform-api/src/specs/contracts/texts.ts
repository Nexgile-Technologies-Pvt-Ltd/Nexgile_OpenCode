/**
 * A contract with every other contract it refers to (DSI-1), as the checks and the comparisons need them: a `$ref` may
 * lead to another contract of the same project by its path in the repository's layout (`../../items/api/items.yaml`),
 * and that one to a third. Where the files come from is the caller's {@link ContractFiles}: the documents as they are
 * now, their versions of an earlier time, or a repository. A web address is never one of them, and nothing is fetched.
 *
 * Files are known by their hash first and read only when what they refer to, or a result, is not kept from before.
 */
import type { OrgTx } from '@nexgile/db'
import { contractPath } from '@nexgile/spec-model/contracts/files'
import { textWrittenAt } from '../version-text-at.ts'
import type { ContractWork } from './runner.ts'
import type { ContractInput } from './worker.ts'

/** The most other files one contract reaches, and their size together; one that reaches more is not checked or compared. */
export const MAX_REACHED_FILES = 50
export const MAX_REACHED_BYTES = 20 * 1024 * 1024

export interface ContractFile {
  path: string
  /** The same text has the same one. */
  sha: string
  bytes: number
  /** Null when it is gone or is no text: it then counts as a file that is not there. */
  text(): Promise<string | null>
}

export interface ContractFiles {
  /** Those of `paths` that are there. */
  find(paths: readonly string[]): Promise<ContractFile[]>
}

/** The files a contract reaches are more, or larger, than one run takes. */
export class TooManyReferences extends Error {
  override readonly name = 'TooManyReferences'
}

export const shaOf = (text: string) => new Bun.CryptoHasher('sha256').update(text).digest('hex')

/** A text at hand as a file. */
export const fileOf = (path: string, text: string, sha: string = shaOf(text)): ContractFile => ({ path, sha, bytes: Buffer.byteLength(text), text: async () => text })

export interface ContractWithFiles {
  /** Names every text of it: the same key, the same result. */
  key: string
  /** The texts for a run (null when the contract itself is gone). */
  input(): Promise<ContractInput | null>
}

/** `start` with the files it reaches among `files`. */
export async function withReferences(work: ContractWork, start: ContractFile, files: ContractFiles): Promise<ContractWithFiles> {
  const reached: ContractFile[] = []
  const texts = new Map<string, string>()
  const asked = new Set([start.path])
  const textOf = async (file: ContractFile): Promise<string | null> => {
    const kept = texts.get(file.path)
    if (kept !== undefined) return kept
    const text = await file.text()
    if (text !== null) texts.set(file.path, text)
    return text
  }
  let bytes = 0
  let level = [start]
  while (level.length > 0) {
    const next: string[] = []
    for (const file of level) {
      const key = `${file.path}@${file.sha}`
      let refs = await work.files.going(key)
      if (!refs) {
        const text = await textOf(file)
        if (text === null) continue
        refs = await work.files.once(key, () => work.runner.run({ task: 'files', path: file.path, text }))
      }
      for (const path of refs) {
        if (asked.has(path)) continue
        asked.add(path)
        next.push(path)
      }
    }
    if (next.length === 0) break
    // those the project does not have are not read: the check names them, however many there are
    level = await files.find(next)
    if (reached.length + level.length > MAX_REACHED_FILES) throw new TooManyReferences()
    for (const file of level) bytes += file.bytes
    if (bytes > MAX_REACHED_BYTES) throw new TooManyReferences()
    reached.push(...level)
  }
  reached.sort((a, b) => (a.path < b.path ? -1 : 1))
  return {
    key: [start, ...reached].map((f) => `${f.path}@${f.sha}`).join('|'),
    async input() {
      const text = await textOf(start)
      if (text === null) return null
      const others: Array<[string, string]> = []
      for (const file of reached) {
        const other = await textOf(file)
        if (other !== null) others.push([file.path, other])
      }
      return { path: start.path, text, others }
    },
  }
}

/** Runs a query as the caller, in a transaction of its own: nobody holds a connection while a thread reads what it found. */
export type Query = <T>(run: (tx: OrgTx) => Promise<T>) => Promise<T>

/** The project's contracts as they are now, by their paths. */
export function projectFiles(query: Query, projectId: string): ContractFiles {
  let index: Map<string, { id: string; sha: string; bytes: number }> | null = null
  return {
    async find(paths) {
      index ??= new Map(
        (
          await query(
            (tx) => tx.named('specs.contracts.paths')<{ id: string; slug: string; name: string; sha: string; bytes: number }>`
              select d.id, s.slug, d.name, d.markdown_sha256 as sha, d.size_bytes as bytes from spec_documents d join specs s on s.id = d.spec_id and s.org_id = d.org_id
              where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null`,
          )
        ).map((r) => [contractPath(r.slug, r.name), r]),
      )
      return paths.flatMap((path) => {
        const found = index!.get(path)
        return found ? [{ path, sha: found.sha, bytes: found.bytes, text: () => currentText(query, found.id) }] : []
      })
    },
  }
}

export async function currentText(query: Query, documentId: string): Promise<string | null> {
  const rows = await query((tx) => tx.named('specs.contracts.text')<{ text: string }>`select markdown as text from spec_documents where org_id = ${tx.orgId} and id = ${documentId} and deleted_at is null`)
  return rows[0]?.text ?? null
}

export async function versionText(query: Query, versionId: string): Promise<string | null> {
  const rows = await query((tx) => tx.named('specs.contracts.version_text')<{ text: string }>`select markdown as text from spec_document_versions where org_id = ${tx.orgId} and id = ${versionId}`)
  return rows[0]?.text ?? null
}

/**
 * The project's contracts as they were at `at`: each one's last version of that time. One that was made later counts
 * with its first version: the nearest there is to what was meant.
 */
export function projectFilesAt(query: Query, projectId: string, at: Date): ContractFiles {
  return {
    async find(paths) {
      const rows = await query(
        (tx) => tx.named('specs.contracts.paths_at')<{ id: string; slug: string; name: string; sha: string; bytes: number; versionId: string | null }>`
          select d.id, s.slug, d.name, coalesce(v.markdown_sha256, d.markdown_sha256) as sha, coalesce(v.bytes, d.size_bytes) as bytes, v.id as "versionId"
          from spec_documents d join specs s on s.id = d.spec_id and s.org_id = d.org_id left join lateral (
            select v.id, v.markdown_sha256, octet_length(v.markdown) as bytes from spec_document_versions v
            where v.org_id = d.org_id and v.document_id = d.id
            order by (${textWrittenAt(tx, tx.fragment`v`)} <= ${at}) desc, case when ${textWrittenAt(tx, tx.fragment`v`)} <= ${at} then v.created_at end desc, v.created_at, v.id desc limit 1) v on true
          where d.org_id = ${tx.orgId} and d.project_id = ${projectId} and d.kind = 'contract' and d.deleted_at is null and s.deleted_at is null
            and s.slug || '/api/' || d.name = any(${pathArray(paths)}::text[])`,
      )
      return rows.map((r) => ({ path: contractPath(r.slug, r.name), sha: r.sha, bytes: r.bytes, text: () => (r.versionId ? versionText(query, r.versionId) : currentText(query, r.id)) }))
    },
  }
}

/** The contracts as the frozen release holds them, under the names of that time; one outside its scope as it was at `at`. */
export function releaseFiles(query: Query, projectId: string, releaseId: string, at: Date): ContractFiles {
  const earlier = projectFilesAt(query, projectId, at)
  return {
    async find(paths) {
      const rows = await query(
        (tx) => tx.named('specs.contracts.release_paths')<{ slug: string; name: string; sha: string; bytes: number; versionId: string }>`
          select h.spec_slug as slug, h.name, v.markdown_sha256 as sha, octet_length(v.markdown) as bytes, v.id as "versionId"
          from spec_release_documents h join spec_document_versions v on v.id = h.version_id and v.org_id = h.org_id
          where h.org_id = ${tx.orgId} and h.release_id = ${releaseId} and h.kind = 'contract' and h.spec_slug || '/api/' || h.name = any(${pathArray(paths)}::text[])`,
      )
      const held = rows.map((r) => ({ path: contractPath(r.slug, r.name), sha: r.sha, bytes: r.bytes, text: () => versionText(query, r.versionId) }))
      const missing = paths.filter((p) => !held.some((h) => h.path === p))
      return missing.length === 0 ? held : [...held, ...(await earlier.find(missing))]
    },
  }
}

/** A text[] literal of paths (a reference may hold any character). */
const pathArray = (paths: readonly string[]) => `{${paths.map((p) => `"${p.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`).join(',')}}`
