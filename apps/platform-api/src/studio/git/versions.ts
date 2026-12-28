/** The versions of a project as Git sees them (STU-11): the blob of each file, and the texts that a commit needs. */
import { bytesOfWords } from '@nexgile/agent-spec/files'
import type { OrgTx } from '@nexgile/db'
import { gitBlobSha } from '../../specs/repo-sync/git-host.ts'
import { filesOf, readContents, readFiles } from '../projects/store.ts'

export type InOrg = <T>(fn: (tx: OrgTx) => Promise<T>) => Promise<T>

/** Bytes of content in memory at a time. */
const PART_BYTES = 8 * 1024 * 1024

export class VersionFiles {
  /** A content is known by its path and the version it came with: of a hundred versions, each reads only what it changed. */
  private readonly blobs = new Map<string, string>()

  constructor(
    private readonly inOrg: InOrg,
    private readonly projectId: string,
  ) {}

  /** Path to blob. Version 0 is the empty folder before the first one. */
  async of(version: number): Promise<Map<string, string>> {
    if (version === 0) return new Map()
    const files = await this.inOrg((tx) => filesOf(tx, this.projectId, version, { notes: true }))
    const key = (file: { since: number; path: string }): string => `${file.since} ${file.path}`
    const unknown = files.filter((file) => !this.blobs.has(key(file)))
    while (unknown.length > 0) {
      const part: typeof files = []
      for (let bytes = 0; unknown.length > 0 && (part.length === 0 || bytes + unknown[0]!.sizeBytes <= PART_BYTES); ) {
        bytes += unknown[0]!.sizeBytes
        part.push(unknown.shift()!)
      }
      const texts = await this.inOrg((tx) => readContents(tx, this.projectId, part.map(({ path, since }) => ({ path, fromVersion: since }))))
      for (const [name, text] of texts) this.blobs.set(name, gitBlobSha(bytesOfWords(text)))
    }
    return new Map(files.map((file) => [file.path, this.blobs.get(key(file))!]))
  }

  async texts(version: number, paths: readonly string[]): Promise<Map<string, string>> {
    if (version === 0 || paths.length === 0) return new Map()
    return new Map((await this.inOrg((tx) => readFiles(tx, this.projectId, version, paths, { notes: true }))).map((file) => [file.path, file.content]))
  }
}
