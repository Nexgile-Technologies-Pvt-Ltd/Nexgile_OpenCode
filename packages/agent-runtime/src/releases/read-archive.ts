/**
 * What the files of a release say. The same archive is opened again and again: when it arrives, when it becomes active, in the next area,
 * for each look at its tests. It is read once for all of them, as long as somebody has what it said. A large package takes seconds, so it is
 * read in a process of its own, and the Runtime goes on meanwhile. Who has signed it is not known here: `verifyReleaseWith` asks that each
 * time.
 */
import { fileURLToPath } from 'node:url'
import { readReleaseFiles, type ReleaseFiles } from '@nexgile/agent-spec/release'
import type { AgentPackage } from '@nexgile/agent-spec/schema'
import { type OwnProcessOptions, ownProcess } from '../own-process/index.ts'
import { sha256 } from '../store/index.ts'

const MOST_MS = 30_000
/** As much as the check of the package had (`check-archive.ts`). */
const MOST_MEMORY = 1024 * 1024 * 1024
/** Unpacked bytes. Reading so many takes about 0.15 seconds, and a process of its own needs that to begin. */
const LARGE = 512 * 1024
/** Archives that are known again. What they said goes when nobody has it any more, but for the last one. */
const MOST_KNOWN = 1_000
const CHILD = fileURLToPath(new URL('./read-child.ts', import.meta.url))

/** `digest`: only when the files have this one, otherwise nobody reads them. Null: whichever they have. */
export type ArchiveReader = (archive: Uint8Array, digest: string | null) => Promise<ReleaseFiles>

export interface ArchiveReaderOptions extends OwnProcessOptions {
  /** From so many unpacked bytes on, an archive is read in a process of its own. */
  large: number
}

export function createArchiveReader({ child = CHILD, atOnce = 1, mostMs = MOST_MS, mostMemory = MOST_MEMORY, large = LARGE, ...options }: Partial<ArchiveReaderOptions> = {}): ArchiveReader {
  const others = ownProcess({ child, atOnce, mostMs, mostMemory, ...options })
  /** By the digest of the archive. */
  const known = new Map<string, { digest: string; model: WeakRef<AgentPackage> }>()
  /** Whoever installs a release makes it active next, and nobody has it in between. */
  let last: AgentPackage | null = null
  /** By the digests of the archive and of the files that somebody asks for. */
  const reading = new Map<string, Promise<ReleaseFiles>>()

  async function read(archive: Uint8Array, digest: string | null): Promise<ReleaseFiles> {
    if (unpackedSize(archive) >= large) {
      const answer = await others.run(archive, { args: digest === null ? [] : [digest] })
      if (answer.ok) return frozen(JSON.parse(answer.said) as ReleaseFiles)
      // the machine has no memory or no time for another process now, and a run that waits for its package still has to go on
    }
    return readReleaseFiles(archive, digest)
  }

  async function readOnce(archive: Uint8Array, name: string, digest: string | null): Promise<ReleaseFiles> {
    const files = await read(archive, digest)
    if (files.ok) {
      known.delete(name)
      known.set(name, { digest: files.digest, model: new WeakRef(files.model) })
      if (known.size > MOST_KNOWN) known.delete(known.keys().next().value!)
      last = files.model
    }
    return files
  }

  return (archive, digest) => {
    const name = sha256(archive)
    const found = known.get(name)
    const model = found?.model.deref()
    if (found && model) {
      last = model
      return Promise.resolve(digest === null || digest === found.digest ? { ok: true, digest: found.digest, model } : { ok: false, why: 'other_files' })
    }
    const question = `${name} ${digest}`
    let answer = reading.get(question)
    if (!answer) {
      answer = readOnce(archive, name, digest).finally(() => reading.delete(question))
      reading.set(question, answer)
    }
    return answer
  }
}

/** For the whole program: the areas of it have the same releases, and not too many are read at the same time. */
export const readArchive: ArchiveReader = createArchiveReader()

/** What a file of gzip says about itself. Nobody has checked it, but only the place where it is read depends on it. */
export function unpackedSize(archive: Uint8Array): number {
  return archive.length < 4 ? 0 : new DataView(archive.buffer, archive.byteOffset + archive.length - 4, 4).getUint32(0, true)
}

/** As `readPackage` gives it: everybody has the same one, so nobody may change it. */
function frozen<T>(value: T): T {
  if (typeof value === 'object' && value !== null) {
    for (const item of Object.values(value)) frozen(item)
    Object.freeze(value)
  }
  return value
}
