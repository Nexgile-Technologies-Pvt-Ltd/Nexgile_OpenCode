/**
 * The file maker (SGN-3): a process of its own, `bun maker.ts <folder> <operation>`, started by `run-maker.ts` with only
 * PATH and TMPDIR in its environment. It reads what it needs from the folder and writes its result there, opens no
 * connection and knows no secret. Documents, pictures and templates are other people's: what makes it fail, or use up
 * its memory or time, ends this process and never the service.
 *
 * - `make`: makes `out` from `job.json` (`DocFileJob`) and the files it names, and prints a `DocFileMade`, or `no_font`
 *   for a PDF with letters no font here has, or `not_one_page` for a file of one page with more text than that;
 * - `returned`: reads the uploaded `in`, a Word file that came back with comments, and writes what it says to `out`
 *   (`ReturnedFile`, `word-returned.ts`), or prints why the file is refused;
 * - `pages` (SRC-17): makes a page of Confluence of each document that `job.json` names (`PagesJob`), into files of the
 *   folder that it prints the names of (`PagesMade`);
 * - `edits` (SRC-18): compares the page of Confluence in `published` with the one in `now`, both in storage format, and writes
 *   what somebody changed to `out` (`PageEdits`, `page-edits.ts`);
 * - `old_system` (OLD-7): writes what an old system does, `data.json`, as Excel and as pages, and the jobs of `make` for its PDF
 *   (`specs/old-system-files/writer.ts`);
 * - `template`: makes a clean `out` from the uploaded `in` (`word-template.ts`), and prints what it found or why the
 *   file is refused.
 *
 * What it prints is one line of JSON: `{ "ok": … }`, or `{ "refused": "<reason>" }`. An exit code other than 0 says that
 * the file could not be made; the reason on stderr may quote a document, so nobody logs it.
 */
import { join } from 'node:path'
import { marked } from '@nexgile/agent-spec/ai-mark'
import { acceptedOffset, acceptedTree, documentTree, inlineByPlace, parseSpecMarkdown, type TreeBlock } from '@nexgile/spec-editor'
import type { DocFileComment, DocFileDocument, DocFileItem, DocFileJob, DocFileMade, DocFileRemark, PagesJob, PagesMade } from './content.ts'
import { DiagramDrawer, type Diagram } from './diagrams.ts'
import { NoFont } from './fonts.ts'
import { NO_PLACE, placesOf } from './items.ts'
import { NotOnePage } from './one-page.ts'
import { pagesOf } from './pdf-finish.ts'
import { pictureOf, type Picture } from './pictures.ts'
import { WordRefused, type WordRefusal } from './word-package.ts'
import type { TemplateFound } from './word-template.ts'

export type MakerOperation = 'make' | 'pages' | 'edits' | 'template' | 'returned' | 'old_system'

/** A comment's words where they are once the suggestions' insertions are left out. */
export function acceptedComments(blocks: readonly TreeBlock[], comments: readonly DocFileComment[]): DocFileComment[] {
  if (comments.length === 0) return []
  const inline = inlineByPlace(blocks)
  const moved = (place: number, offset: number) => {
    const text = inline.get(place)
    return text ? acceptedOffset(text, offset) : offset
  }
  return comments.map((c) => (c.place === null || c.from === null || c.to === null ? c : { ...c, from: moved(c.place, c.from), to: moved(c.endPlace ?? c.place, c.to) }))
}

/**
 * The blocks with each remark as a quote below the block that it is about: in the point of a list, and below a table or a list of tasks. It is
 * at no place of the document, so a Word file that comes back has it neither as text nor as a change.
 */
export function withRemarks(blocks: readonly TreeBlock[], remarks: readonly DocFileRemark[]): readonly TreeBlock[] {
  if (remarks.length === 0) return blocks
  const at = Map.groupBy(remarks, (r) => r.place)
  const quote = ({ id, label, lines }: DocFileRemark, isNamed: boolean): TreeBlock => ({
    type: 'quote',
    blocks: lines.map((text, i) => ({ type: 'paragraph', place: NO_PLACE, inline: [...(i === 0 ? [{ type: 'text' as const, text: `${isNamed && id !== null ? `${id}: ` : ''}${label}: `, bold: true as const }] : []), { type: 'text', text }] })),
  })
  const below = (inside: readonly TreeBlock[]): TreeBlock[] =>
    inside.flatMap((b): TreeBlock[] => {
      if (b.type === 'quote') return [{ ...b, blocks: below(b.blocks) }]
      if (b.type === 'list') return [{ ...b, items: b.items.map(below) }]
      const isMany = b.type === 'table' || b.type === 'tasks'
      return [b, ...placesOf([b]).flatMap((place) => at.get(place) ?? []).map((r) => quote(r, isMany))]
    })
  return below(blocks)
}

/** One document of the folder: its blocks, and with them what the file needs of its comments and pictures. */
class FolderDocument {
  private comments: readonly DocFileComment[] = []

  constructor(
    private readonly folder: string,
    private readonly item: Pick<DocFileItem, 'kind' | 'file'>,
    private readonly drawer: DiagramDrawer,
  ) {}

  private read = async (): Promise<DocFileDocument> => JSON.parse(await Bun.file(join(this.folder, this.item.file)).text()) as DocFileDocument

  blocks = async (): Promise<readonly TreeBlock[]> => {
    const document = await this.read()
    const blocks = documentTree('json' in document.text ? document.text.json : parseSpecMarkdown(document.text.markdown, this.item.kind).doc)
    this.comments = document.changes ? document.comments : acceptedComments(blocks, document.comments)
    return withRemarks(document.changes ? blocks : acceptedTree(blocks), document.remarks ?? [])
  }

  parts = async (blocks: readonly TreeBlock[]) => {
    const { changes, links, videos, pictures: files } = await this.read()
    const pictures = new Map<string, Picture>()
    for (const [src, file] of Object.entries(files)) {
      const picture = await pictureOf(await Bun.file(join(this.folder, file)).bytes())
      if (picture) pictures.set(src, picture)
    }
    const diagrams = new Map<string, Diagram>()
    for (const source of diagramsOf(blocks)) {
      const drawn = await this.drawer.draw(source)
      if (drawn) diagrams.set(source, drawn)
    }
    return { comments: this.comments, changes, pictures, diagrams, links, videos: new Set(videos) }
  }
}

function diagramsOf(blocks: readonly TreeBlock[]): string[] {
  return blocks.flatMap((b): string[] => {
    if (b.type === 'diagram') return [b.text]
    if (b.type === 'quote') return diagramsOf(b.blocks)
    if (b.type === 'list') return b.items.flatMap(diagramsOf)
    if (b.type === 'tasks') return b.lines.flatMap((line) => (line.type === 'code' ? diagramsOf([line.block]) : []))
    return []
  })
}

async function make(folder: string): Promise<{ ok: DocFileMade } | { refused: 'no_font' | 'not_one_page' }> {
  const job = JSON.parse(await Bun.file(join(folder, 'job.json')).text()) as DocFileJob
  const drawer = new DiagramDrawer()
  try {
    const read = (item: DocFileItem) => {
      const document = new FolderDocument(folder, item, drawer)
      return { ...item, blocks: document.blocks, parts: document.parts }
    }
    const template = job.template === null ? null : await Bun.file(join(folder, job.template)).bytes()
    // each format brings much code of its own
    const makeAs = { docx: async () => (await import('./word.ts')).makeWord, pdf: async () => (await import('./pdf.ts')).makePdf }[job.format]
    const makeFile = await makeAs()
    let made = await makeFile(job.head, job.items.map(read), template)
    for (const file of job.shorter ?? []) {
      if (pagesOf(made.bytes) <= 1) break
      made = await makeFile(job.head, [read({ ...job.items[0]!, file })], template)
    }
    await Bun.write(join(folder, 'out'), job.head.hasAiWords ? marked(made.bytes, job.format, { share: 'part', file: null, system: 'Nexgile Specs' }) : made.bytes)
    return { ok: { headings: made.headings, comments: made.comments } }
  } catch (err) {
    if (err instanceof NoFont) return { refused: 'no_font' }
    if (err instanceof NotOnePage) return { refused: 'not_one_page' }
    throw err
  } finally {
    drawer.close()
  }
}

async function pages(folder: string): Promise<{ ok: PagesMade }> {
  const { storagePage } = await import('./storage.ts')
  const job = JSON.parse(await Bun.file(join(folder, 'job.json')).text()) as PagesJob
  const drawer = new DiagramDrawer()
  const titles = new Map(Object.entries(job.titles))
  const made: PagesMade = { pages: [] }
  try {
    for (const [i, page] of job.pages.entries()) {
      const document = new FolderDocument(folder, page, drawer)
      const blocks = await document.blocks()
      const { storage, files } = storagePage(blocks, { words: job.words, parts: await document.parts(blocks), pages: titles, banner: page.banner })
      const name = `page-${i + 1}`
      await Bun.write(join(folder, name), storage)
      const attached: PagesMade['pages'][number]['files'] = []
      for (const [n, file] of files.entries()) {
        await Bun.write(join(folder, `${name}-file-${n + 1}`), file.bytes)
        attached.push({ name: file.name, type: file.type, file: `${name}-file-${n + 1}` })
      }
      made.pages.push({ storage: name, files: attached })
    }
    return { ok: made }
  } finally {
    drawer.close()
  }
}

/** What a file says may be long, so it is a file too: only `true` is printed. */
async function returned(folder: string): Promise<{ ok: true } | { refused: WordRefusal }> {
  const { readReturned } = await import('./word-returned.ts')
  try {
    await Bun.write(join(folder, 'out'), JSON.stringify(readReturned(await Bun.file(join(folder, 'in')).bytes())))
    return { ok: true }
  } catch (err) {
    if (err instanceof WordRefused) return { refused: err.reason }
    throw err
  }
}

async function edits(folder: string): Promise<{ ok: true }> {
  const { pageEdits } = await import('./page-edits.ts')
  const read = (name: string) => Bun.file(join(folder, name)).text()
  await Bun.write(join(folder, 'out'), JSON.stringify(pageEdits(await read('published'), await read('now'))))
  return { ok: true }
}

async function template(folder: string): Promise<{ ok: TemplateFound } | { refused: WordRefusal }> {
  const { cleanTemplate } = await import('./word-template.ts')
  try {
    const { file, found } = cleanTemplate(await Bun.file(join(folder, 'in')).bytes())
    await Bun.write(join(folder, 'out'), file)
    return { ok: found }
  } catch (err) {
    if (err instanceof WordRefused) return { refused: err.reason }
    throw err
  }
}

const old_system = async (folder: string) => (await import('../specs/old-system-files/writer.ts')).writeOldSystem(folder)

const OPERATIONS: Record<MakerOperation, (folder: string) => Promise<{ ok: unknown } | { refused: string }>> = { make, pages, edits, template, returned, old_system }

if (import.meta.main) {
  const [folder, operation] = process.argv.slice(2)
  if (!folder || !operation || !Object.hasOwn(OPERATIONS, operation)) {
    console.error(`usage: bun maker.ts <folder> ${Object.keys(OPERATIONS).join('|')}`)
    process.exit(2)
  }
  process.stdout.write(`${JSON.stringify(await OPERATIONS[operation as MakerOperation](folder))}\n`)
}
