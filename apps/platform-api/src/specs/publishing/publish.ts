/**
 * SRC-17 (#920): publishes one spec to its project's target.
 *
 * - **Confluence**: a page for the spec, and under the same homepage one for each document of which a version was approved.
 *   A new page is made with its first lines only, and its id is stored before anything else is asked: then every title is
 *   known, the texts are made with their links, and written.
 * - **SharePoint**: a PDF for each document. A PDF that was made for the first time has an address only then, so the texts are
 *   made a second time, and written again where a link changed.
 * - **Only what changed is written** (`content_hash`), or what somebody changed there since (`external_version`).
 * - **What somebody changed in a page of Confluence** comes back into the document first (SRC-18, edits.ts): until somebody has
 *   decided it, nothing of the spec is written.
 * - **A page whose answer got lost** is there, and nobody told us its id. So what is asked for is noted before (`asked`), and the
 *   next run looks for that one before it asks again. Else each lost answer would leave a page behind that says nothing.
 * - **A page of ours that is gone** fails with `page_deleted`. A new one is made when somebody asks for it (`remake`), who may
 *   have deleted it on purpose.
 *
 * An approval that comes while this runs marks the spec as due again; `finish` in job.ts sees that.
 */
import { createHash } from 'node:crypto'
import { join } from 'node:path'
import type { OrgTx } from '@nexgile/db'
import { PUBLISHING_LIMITS } from '@nexgile/platform-client'
import type { DocFileJob, DocFileMade, PagesJob, PagesMade } from '../../doc-files/content.ts'
import { inMakerFolder, MakerFailed, runMaker, type RunMakerOptions } from '../../doc-files/run-maker.ts'
import { bannerStorage, indexStorage } from '../../doc-files/storage.ts'
import type { ConnectionSession } from '../../knowledge/connections/session.ts'
import { addTemplate } from '../doc-files/files.ts'
import { fileWords, languageTag, phaseWord, translator, type Translate } from '../doc-files/words.ts'
import type { FolderPlace, SpacePlace } from './check.ts'
import { PublishedEdits, type EditsEnv, type Looked } from './edits.ts'
import { ConfluencePages, isTitleOf, markOf, titleOf, TITLE_ATTEMPTS, type PageThere } from './confluence.ts'
import { ContentFolder, dayOf, phaseBanner, readLinks, specBanner, type ContentEnv, type Subject } from './content.ts'
import { PublishProblem } from './problem.ts'
import { fileNameOf, SharePointFiles, type FileThere } from './sharepoint.ts'
import { askedPage, insertPage, letPageGo, noteAsked, pagesOfOurs, pagesOfSpec, storePage, systemOf, type ApprovedPhase, type PageRow } from './store.ts'

export interface PublishEnv extends ContentEnv {
  now(): number
  /** SRC-18: what somebody changed there is looked for; null writes over it. */
  edits: EditsEnv | null
  /** Tests only. */
  maker?: RunMakerOptions
}

export interface PublishTask {
  orgId: string
  targetId: string
  subject: Subject
  session: ConnectionSession
  /** Pages that were deleted there are made again, and every page is written, whatever is known of it. */
  remake: boolean
  /** Nothing is written: only what somebody changed there is looked for. */
  look: boolean
  signal: AbortSignal
}

export interface Published {
  made: number
  changed: number
  /** What was found out about changes there; null where nobody looks. */
  looked: Looked | null
  /** False: somebody has to decide first, or there was only to be looked. */
  written: boolean
}

/** Somebody changed a page while it was being published: it has to be looked at again. */
export class PageMoved extends Error {
  override readonly name = 'PageMoved'
}

/** A page that ought to be there: `phase` null for the page of the spec. */
interface Wanted {
  phase: ApprovedPhase | null
  base: string
}

class Publisher {
  private readonly t: Translate = translator()
  private readonly out: Published = { made: 0, changed: 0, looked: null, written: true }

  constructor(
    private readonly env: PublishEnv,
    private readonly task: PublishTask,
  ) {}

  private inTx = <T>(name: string, work: (tx: OrgTx) => Promise<T>): Promise<T> => this.env.db.withOrg(this.task.orgId, work, { name: `specs.publishing.${name}` })

  private wanted(): Wanted[] {
    const { spec, phases } = this.task.subject
    return phases.map((phase) => ({ phase, base: this.t('specs.publishing.page.title', { spec: spec.title, document: phaseWord(phase.phase, this.t) }) }))
  }

  private rowOf = (rows: readonly PageRow[], w: Wanted) => rows.find((r) => r.documentId === (w.phase?.documentId ?? null))

  /** Reads the page of a row; a row whose page is gone belongs to nothing any more. */
  private async there<T>(row: PageRow | undefined, read: (id: string) => Promise<T | null>): Promise<T | null> {
    if (!row) return null
    const page = await read(row.externalId)
    if (page) return page
    if (!this.task.remake) throw new PublishProblem('page_deleted')
    await this.inTx('page_gone', (tx) => letPageGo(tx, row.id))
    return null
  }

  private async make<T>(folder: string, operation: 'make' | 'pages'): Promise<T> {
    const answer = await runMaker<T>(folder, operation, { ...this.env.maker, signal: this.task.signal }).catch((err: unknown) => {
      throw err instanceof MakerFailed && err.reason !== 'failed' ? new PublishProblem(err.reason === 'no_font' ? 'no_font' : 'too_large') : err
    })
    if (!('ok' in answer)) throw new PublishProblem(answer.refused === 'no_font' ? 'no_font' : 'failed')
    return answer.ok
  }

  /**
   * Makes a page under the first name that is free. `isOlder`: an earlier run had made it, and its answer got lost; `lost` looks
   * for the one that was noted.
   */
  private async freeName<T extends PageThere | FileThere>(
    { phase, base }: Wanted,
    system: string,
    nameOf: (base: string, key: string, attempt: number) => string,
    writer: { mark: string; lost: (name: string, mark: string) => Promise<T | null>; create: (name: string) => Promise<T | 'taken'> },
  ): Promise<{ there: T; name: string; isOlder: boolean }> {
    const { targetId, subject } = this.task
    const { key } = subject.project
    const documentId = phase?.documentId ?? null
    const asked = await this.inTx('page_asked', (tx) => askedPage(tx, subject.spec.id))
    if (asked && asked.targetId === targetId && asked.documentId === documentId) {
      const there = await writer.lost(asked.name, asked.mark)
      const isKnown = there && (await this.inTx('page_known', (tx) => pagesOfOurs(tx, system, [there.id]))).has(there.id)
      if (there && !isKnown) return { there, name: asked.name, isOlder: true }
    }
    for (let attempt = 0; attempt < TITLE_ATTEMPTS; attempt++) {
      const name = nameOf(base, key, attempt)
      await this.inTx('page_asks', (tx) => noteAsked(tx, subject.spec.id, { targetId, documentId, name, mark: writer.mark }))
      const there = await writer.create(name)
      if (there !== 'taken') return { there, name, isOlder: false }
    }
    throw new PublishProblem('refused')
  }

  // ── Confluence ─────────────────────────────────────────────────────────────

  async toConfluence(place: SpacePlace): Promise<Published> {
    const { task, t } = this
    const { subject, targetId } = task
    const { key } = subject.project
    const writer = new ConfluencePages(task.session, place)
    const system = systemOf.confluence(task.session.config.address!)
    const { publicUrl } = this.env
    const rows = await this.inTx('pages', (tx) => pagesOfSpec(tx, targetId, subject.spec.id))
    const wanted: (Wanted & { row: PageRow | undefined; there: PageThere | null })[] = []
    for (const w of [{ phase: null, base: subject.spec.title }, ...this.wanted()]) {
      const row = this.rowOf(rows, w)
      wanted.push({ ...w, row, there: task.look && row ? await writer.read(row.externalId) : await this.there(row, (id) => writer.read(id)) })
    }
    const looked = this.env.edits && (await new PublishedEdits({ ...this.env, edits: this.env.edits }, task, writer, t).look(wanted.flatMap(({ row, there, phase }) => (row && there ? [{ row, there, phase }] : []))))
    this.out.looked = looked
    if (looked?.waits || task.look) return { ...this.out, written: false }

    const pages: (Wanted & { row: PageRow; there: PageThere; title: string; keep: boolean })[] = []
    for (const { row, there, ...w } of wanted) {
      const banner = w.phase ? phaseBanner(t, publicUrl, subject, w.phase) : specBanner(t, publicUrl, subject)
      if (row && there) {
        const keep = looked?.keep.has(row.id) === true
        pages.push({ ...w, row, there, title: keep || isTitleOf(row.title, w.base, key) ? row.title : titleOf(w.base, key, 0), keep })
        continue
      }
      const first = bannerStorage(banner)
      const made = await this.freeName(w, system, titleOf, { mark: markOf(first), lost: (title, mark) => writer.lost(title, mark), create: (title) => writer.create(title, first) })
      const id = await this.inTx('page_made', (tx) =>
        insertPage(tx, { system, externalId: made.there.id, targetId, specId: subject.spec.id, documentId: w.phase?.documentId ?? null, title: made.name, url: made.there.url, version: String(made.there.version) }),
      )
      this.out.made++
      pages.push({ ...w, row: { id, externalId: made.there.id, documentId: w.phase?.documentId ?? null, title: made.name, url: made.there.url, externalVersion: String(made.there.version), contentHash: null, versionId: null, seenVersion: null, files: [] }, there: made.there, title: isTitleOf(made.name, w.base, key) ? made.name : titleOf(w.base, key, 0), keep: false })
    }

    // a title that another page took meanwhile changes the links to it, so all is made once more
    for (let round = 0; ; round++) {
      if (await this.writePages(pages, writer)) return this.out
      if (round === 3) throw new PublishProblem('refused')
    }
  }

  /** False when a page needs another title than the one that the texts were made with. */
  private async writePages(pages: (Wanted & { row: PageRow; there: PageThere; title: string; keep: boolean })[], writer: ConfluencePages): Promise<boolean> {
    const { task, t } = this
    const { subject } = task
    const documents = pages.flatMap((p) => (p.phase ? [{ ...p, phase: p.phase }] : []))
    return inMakerFolder(async (folder) => {
      const links = await this.inTx('links', (tx) => readLinks(tx, task.targetId, subject))
      // also the ones of this spec that are new, or get another title now
      const titles = { ...Object.fromEntries([...links.pages].map(([id, page]) => [id, page.title])), ...Object.fromEntries(documents.map((d) => [d.phase.documentId, d.title])) }
      for (const d of documents) links.pages.set(d.phase.documentId, { title: d.title, url: d.there.url })
      const content = new ContentFolder(this.env, task.orgId, folder, subject)
      const job: PagesJob = { words: fileWords(t), titles, pages: [] }
      for (const { phase } of documents) job.pages.push({ kind: phase.phase, file: await content.write(phase, links, (id) => `document:${id}`), banner: phaseBanner(t, this.env.publicUrl, subject, phase) })
      await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
      const { pages: made } = await this.make<PagesMade>(folder, 'pages')
      const bodies = new Map<ApprovedPhase | null, { storage: string; files: PagesMade['pages'][number]['files'] }>()
      for (const [i, page] of made.entries()) {
        const file = Bun.file(join(folder, page.storage))
        if (file.size > PUBLISHING_LIMITS.pageBytes) throw new PublishProblem('too_large')
        bodies.set(documents[i]!.phase, { storage: await file.text(), files: page.files })
      }
      const head = [t('specs.publishing.page.document'), t('specs.publishing.page.version'), t('specs.publishing.page.approvedOn'), t('specs.publishing.page.approvals')]
      const lines = documents.map((d) => ({ title: d.title, name: phaseWord(d.phase.phase, t), cells: [String(d.phase.revision), dayOf(d.phase.approvedAt, subject), String(d.phase.approvals)] }))
      bodies.set(null, { storage: indexStorage(specBanner(t, this.env.publicUrl, subject), head, lines), files: [] })

      for (const page of pages) {
        const { storage, files } = bodies.get(page.phase)!
        const hash = createHash('sha256').update(JSON.stringify([page.title, storage])).digest('hex')
        if (page.keep) continue
        if (!task.remake && page.row.contentHash === hash && page.row.externalVersion === String(page.there.version)) continue
        const attached = new Set(task.remake ? [] : page.row.files)
        for (const file of files) if (!attached.has(file.name)) await writer.attach(page.there.id, { name: file.name, type: file.type, bytes: await Bun.file(join(folder, file.file)).bytes() })
        const message = page.phase ? t('specs.publishing.page.change', { version: page.phase.revision }) : t('specs.publishing.page.changeSpec')
        // a page that was just made says nothing yet that somebody could have changed
        const after = await writer.update(page.there, page.title, storage, message, this.env.edits === null || page.row.contentHash === null)
        if (after === 'gone') throw new PublishProblem('page_deleted')
        if (after === 'edited') throw new PageMoved()
        if (after === 'taken') {
          page.title = nextTitle(page.title, page.base, subject.project.key)
          return false
        }
        const stored = { title: page.title, url: after.url, version: String(after.version), hash, files: [...new Set([...attached, ...files.map((f) => f.name)])], approved: page.phase, at: new Date(this.env.now()) }
        await this.inTx('page_written', (tx) => storePage(tx, page.row.id, stored))
        page.there = after
        page.row = { ...page.row, title: page.title, externalVersion: stored.version, contentHash: hash, files: stored.files }
        this.out.changed++
      }
      return true
    })
  }

  // ── SharePoint ─────────────────────────────────────────────────────────────

  async toSharePoint(place: FolderPlace): Promise<Published> {
    const { task } = this
    const { subject } = task
    const writer = new SharePointFiles(task.session, place)
    const rows = await this.inTx('pages', (tx) => pagesOfSpec(tx, task.targetId, subject.spec.id))
    const files: SharePointFile[] = []
    for (const w of this.wanted()) {
      const row = this.rowOf(rows, w)
      const there = await this.there(row, (id) => writer.read(id))
      files.push({ phase: w.phase!, base: w.base, row: there ? row! : null, there })
    }
    const before = this.out.made
    await this.writeFiles(files, place, writer, task.remake)
    if (this.out.made > before) await this.writeFiles(files, place, writer, false)
    return this.out
  }

  private async writeFiles(files: SharePointFile[], place: FolderPlace, writer: SharePointFiles, all: boolean): Promise<void> {
    const { task, t } = this
    const { subject } = task
    await inMakerFolder(async (folder) => {
      const links = await this.inTx('links', (tx) => readLinks(tx, task.targetId, subject))
      const content = new ContentFolder(this.env, task.orgId, folder, subject)
      for (const file of files) {
        const { phase, base } = file
        const name = await content.write(phase, links, (_, page) => page.url)
        const banner = phaseBanner(t, this.env.publicUrl, subject, phase)
        const job: DocFileJob = {
          format: 'pdf',
          head: {
            title: base,
            subtitles: [subject.project.name],
            banner,
            version: t('specs.docFiles.file.revision', { revision: phase.revision }),
            state: t('specs.docFiles.file.approved'),
            project: subject.project.name,
            date: dayOf(phase.approvedAt, subject),
            label: null,
            language: languageTag(phase.markdown),
            words: fileWords(t),
            appendices: [],
          },
          items: [{ id: phase.documentId, group: null, title: phaseWord(phase.phase, t), kind: phase.phase, revision: phase.revision, line: null, file: name }],
          template: null,
        }
        await Bun.write(join(folder, 'job.json'), JSON.stringify(job))
        await addTemplate(this.env, task.orgId, folder)
        // a PDF says when it was made: what goes in tells whether it is another one
        const marks = await Promise.all(['job.json', name].map((f) => Bun.file(join(folder, f)).text()))
        const hash = createHash('sha256').update(JSON.stringify([...marks, ...(await content.pictureMarks(phase))])).digest('hex')
        if (!all && file.row && file.there && file.row.contentHash === hash && file.row.externalVersion === file.there.version) continue
        await this.make<DocFileMade>(folder, 'make')
        const bytes = await Bun.file(join(folder, 'out')).bytes()
        await this.writeFile(file, place, writer, bytes, hash)
      }
    })
  }

  private async replace(writer: SharePointFiles, id: string, bytes: Uint8Array): Promise<FileThere> {
    const after = await writer.update(id, bytes)
    if (after === 'gone') throw new PublishProblem('page_deleted')
    return after
  }

  private async writeFile(file: SharePointFile, place: FolderPlace, writer: SharePointFiles, bytes: Uint8Array, hash: string): Promise<void> {
    const { targetId, subject } = this.task
    const { phase, base } = file
    let there: FileThere
    if (!file.row || !file.there) {
      const system = systemOf.library(place.driveId)
      const made = await this.freeName(file, system, fileNameOf, { mark: String(bytes.byteLength), lost: (name, mark) => writer.lost(name, mark), create: (name) => writer.create(name, bytes) })
      there = made.there
      const page = { system, externalId: there.id, targetId, specId: subject.spec.id, documentId: phase.documentId, title: there.name || fileNameOf(base, subject.project.key, 0), url: there.url, version: there.version }
      const id = await this.inTx('page_made', (tx) => insertPage(tx, page))
      this.out.made++
      file.row = { id, externalId: there.id, documentId: phase.documentId, title: page.title, url: there.url, externalVersion: there.version, contentHash: null, versionId: null, seenVersion: null, files: [] }
      // the one of an earlier run says what was approved then
      if (made.isOlder) there = await this.replace(writer, there.id, bytes)
    } else {
      there = await this.replace(writer, file.there.id, bytes)
      this.out.changed++
    }
    file.there = there
    const { row } = file
    const title = there.name || row.title
    await this.inTx('page_written', (tx) => storePage(tx, row.id, { title, url: there.url, version: there.version, hash, files: [], approved: phase, at: new Date(this.env.now()) }))
    file.row = { ...row, title, url: there.url, externalVersion: there.version, contentHash: hash }
  }
}

interface SharePointFile {
  phase: ApprovedPhase
  base: string
  row: PageRow | null
  there: FileThere | null
}

function nextTitle(title: string, base: string, key: string): string {
  const at = Array.from({ length: TITLE_ATTEMPTS }, (_, i) => titleOf(base, key, i)).indexOf(title)
  return titleOf(base, key, at + 1)
}

export function publishSpec(env: PublishEnv, task: PublishTask, place: SpacePlace | FolderPlace): Promise<Published> {
  const publisher = new Publisher(env, task)
  return place.kind === 'space' ? publisher.toConfluence(place) : publisher.toSharePoint(place)
}
