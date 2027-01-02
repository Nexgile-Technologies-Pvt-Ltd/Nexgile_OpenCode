/**
 * The workspace's side of a creation that a person publishes (SHW-3, docs/cloud/published-creations.md). platform-api's `publications` service asks for it:
 *
 * - `publications:make`: the page of the creation's newest version is drawn (`@nexgile/server-core/artifacts/published-page`), with what was found in it.
 *   The files stay here for a quarter of an hour, so that the page a person looked at is the one that goes out, whatever an agent writes meanwhile;
 * - `publications:piece`: a piece of one of them.
 *
 * Nothing in the workspace publishes: it draws when the platform asks for a person, and the platform keeps the copy. Logs carry types, sizes and reasons,
 * never a name.
 */
import { createHash, randomUUID } from 'node:crypto'
import { mkdir, open, readdir, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import {
  PUBLICATION_MADE_KEPT_MS, PUBLICATION_PIECE_BYTES, PublicationsMakeArgs, PublicationsPieceArgs,
  type PublicationMade, type PublicationMakeProblem, type PublicationsMakeResult, type PublicationsPieceResult, type PublicationsRows,
} from '@nexgile/platform-client/internal'
import { PUBLICATION_LIMITS } from '@nexgile/platform-client/schemas/publications'
import { ArtifactExportError, ArtifactPageNotBuiltError, publishedPage, type PublishedPage } from '@nexgile/server-core/artifacts/published-page'
import { getArtifactService } from '@nexgile/server-core/artifacts/service'
import type { RpcServer } from '@nexgile/server-core/transport'
import { isExportFormatAllowed } from '@nexgile/shared/artifacts/policy'
import { ArtifactStoreError } from '@nexgile/shared/artifacts/store'
import { CodedError, RPC_CHANNELS } from '@nexgile/shared/protocol'
import { personOf } from './chat-moves.ts'
import { isFeatureDisabled } from './disabled-features.ts'
import { logEvent } from './log.ts'

/** The switch. */
export const PUBLICATIONS_FEATURE = 'cloud.published_creations'
const MADE_FOLDER = 'published-pages'
/** Pages that are kept at once; the oldest goes first. */
const MADE_MOST = 8

export interface RunnerPublicationsOptions {
  configDir: string
  workspace: () => { id: string; rootPath: string } | null
  /** RUN-09's watcher: true while the volume is full. */
  diskFull: () => boolean
  /** A person waits for this: the workspace does not go to sleep now. */
  used: () => void
  now?: () => number
  /** Whether the rules for creations let a web page leave the workspace, as for its export. */
  mayLeave?: () => Promise<boolean>
  draw?: (workspace: { id: string; rootPath: string }, creationId: string) => Promise<PublishedPage>
  /** What a page that takes long is drawn from; null: this one is drawn again each time. */
  drawnFrom?: (workspace: { id: string; rootPath: string }, creationId: string) => Promise<string | null>
}

interface Kept { made: PublicationMade; at: number; from: string | null }

const NO_PERSON = 'A creation is published for a person; this call has none.'
const pagesMayLeave = async (): Promise<boolean> => isExportFormatAllowed((await import('@nexgile/shared/config/storage')).getArtifactsPolicyState(), 'html')
/** Slides and designs are drawn as pictures, 80 of them in half a minute, and hold no data that changes without a new version. */
const slowPageFrom = async (workspace: { id: string; rootPath: string }, creationId: string): Promise<string | null> => {
  const read = await getArtifactService().getVersion(workspace, creationId)
  const { type, name, description } = read.config
  return !('error' in read) && (type === 'slides' || type === 'design') ? JSON.stringify([read.version.n, name, description]) : null
}
const drawPage: NonNullable<RunnerPublicationsOptions['draw']> = (workspace, creationId) => publishedPage({ workspace, service: getArtifactService() }, creationId)

export class RunnerPublications {
  private readonly folder: string
  private readonly kept = new Map<string, Kept>()
  private readonly making = new Map<string, Promise<PublicationsMakeResult>>()

  constructor(private readonly o: RunnerPublicationsOptions) {
    this.folder = join(o.configDir, MADE_FOLDER)
  }

  async make({ creationId, sha256 }: PublicationsMakeArgs): Promise<PublicationsMakeResult> {
    if (isFeatureDisabled(PUBLICATIONS_FEATURE)) throw new CodedError('NOT_OFFERED_IN_CLOUD', 'Publishing is switched off.')
    this.o.used()
    await this.forgetOld()
    const wanted = sha256 && [...this.kept.values()].find(({ made }) => made.creationId === creationId && made.sha256 === sha256)
    if (wanted) {
      wanted.at = this.now()
      return wanted.made
    }
    // Two people look at the same one: it is drawn once
    const now = this.making.get(creationId) ?? this.draw(creationId).finally(() => this.making.delete(creationId))
    this.making.set(creationId, now)
    return now
  }

  async piece({ makeId, file, offset }: PublicationsPieceArgs): Promise<PublicationsPieceResult> {
    this.o.used()
    const kept = this.kept.get(makeId)
    if (!kept) return { base64: null }
    kept.at = this.now()
    const size = file === 'page' ? kept.made.pageBytes : kept.made.rowsBytes
    if (offset >= size) throw new CodedError('HANDLER_ERROR', 'The offset is past the end of the file.', { reason: 'offset_out_of_range' })
    const handle = await open(this.pathOf(makeId, file), 'r')
    try {
      const { buffer, bytesRead } = await handle.read(Buffer.alloc(Math.min(PUBLICATION_PIECE_BYTES, size - offset)), 0, undefined, offset)
      return { base64: buffer.subarray(0, bytesRead).toString('base64') }
    } finally {
      await handle.close()
    }
  }

  /** What the process of before left. */
  async tidy(): Promise<void> {
    await rm(this.folder, { recursive: true, force: true })
  }

  private async draw(creationId: string): Promise<PublicationsMakeResult> {
    const started = performance.now()
    const workspace = this.o.workspace()
    if (!workspace) throw new CodedError('HANDLER_ERROR', 'The workspace is still starting.', { reason: 'starting' })
    let type = 'unknown'
    const none = (problem: PublicationMakeProblem): PublicationsMakeResult => {
      logEvent('runner.publication_made', { result: problem, artifact_type: type, seconds: (performance.now() - started) / 1000 })
      return { state: 'none', problem }
    }
    if (!(await (this.o.mayLeave ?? pagesMayLeave)())) return none('not_allowed')
    if (this.o.diskFull()) return none('disk_full')
    let page: PublishedPage
    // What can not be read says so below
    const from = await (this.o.drawnFrom ?? slowPageFrom)(workspace, creationId).catch(() => null)
    const same = from !== null && [...this.kept.values()].find((one) => one.from === from && one.made.creationId === creationId)
    if (same) {
      same.at = this.now()
      return same.made
    }
    try {
      page = await (this.o.draw ?? drawPage)(workspace, creationId)
    } catch (error) {
      if (error instanceof ArtifactPageNotBuiltError) return none('not_built')
      if (error instanceof ArtifactStoreError && error.problem === 'not_found') return none('not_found')
      if (error instanceof ArtifactExportError || error instanceof ArtifactStoreError) return none('unreadable')
      throw error
    }
    type = page.type
    const html = Buffer.from(page.html.toWellFormed(), 'utf8')
    const rows: PublicationsRows = page.collections.map(({ name, rows }) => ({ name, rows: rows.map(({ id, data, updatedAt, by }) => ({ id, data: (data ?? null) as never, updatedAt, by })) }))
    const rowsFile = rows.length > 0 ? Buffer.from(JSON.stringify(rows), 'utf8') : Buffer.alloc(0)
    if (html.length > PUBLICATION_LIMITS.pageBytes || rowsFile.length > PUBLICATION_LIMITS.rowsBytes * 2) return none('too_large')
    const makeId = randomUUID()
    await mkdir(this.folder, { recursive: true, mode: 0o700 })
    await writeFile(this.pathOf(makeId, 'page'), html, { mode: 0o600 })
    if (rowsFile.length > 0) await writeFile(this.pathOf(makeId, 'rows'), rowsFile, { mode: 0o600 })
    const made: PublicationMade = {
      state: 'made', makeId, creationId, name: page.name.trim().slice(0, 200) || creationId, type: page.type, version: page.version, pageBytes: html.length, rowsBytes: rowsFile.length,
      sha256: createHash('sha256').update(html).update('\0').update(rowsFile).digest('hex'),
      keys: page.keys.slice(0, 50), personal: page.personal, declares: page.declares, needs: page.needs,
    }
    this.kept.set(makeId, { made, at: this.now(), from })
    logEvent('runner.publication_made', { result: 'ok', artifact_type: type, bytes: html.length, keys: made.keys.length, seconds: (performance.now() - started) / 1000 })
    return made
  }

  private async forgetOld(): Promise<void> {
    const oldest = [...this.kept].sort(([, a], [, b]) => a.at - b.at)
    const over = oldest.filter(([, { at }], i) => at < this.now() - PUBLICATION_MADE_KEPT_MS || i <= oldest.length - MADE_MOST)
    for (const [makeId] of over) {
      this.kept.delete(makeId)
      await Promise.all([rm(this.pathOf(makeId, 'page'), { force: true }), rm(this.pathOf(makeId, 'rows'), { force: true })])
    }
  }

  private pathOf(makeId: string, file: 'page' | 'rows'): string {
    return join(this.folder, `${makeId}.${file}`)
  }

  private now(): number {
    return (this.o.now ?? Date.now)()
  }
}

/** For tests: which files are there. */
export const madeFiles = (configDir: string): Promise<string[]> => readdir(join(configDir, MADE_FOLDER)).catch(() => [])

export function registerPublicationHandlers(server: RpcServer, publications: Pick<RunnerPublications, 'make' | 'piece'> | null): void {
  const there = () => {
    if (!publications) throw new Error('This workspace publishes nothing.')
    return publications
  }
  server.handle(RPC_CHANNELS.publications.MAKE, (ctx, args: unknown) => (personOf(ctx, NO_PERSON), there().make(PublicationsMakeArgs.parse(args))))
  server.handle(RPC_CHANNELS.publications.PIECE, (ctx, args: unknown) => (personOf(ctx, NO_PERSON), there().piece(PublicationsPieceArgs.parse(args))))
}
