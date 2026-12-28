/**
 * The scans and photos of a case as a model gets them that can see (FIL-2). The words that a program has read in a page say what may be seen of it:
 * what the area hides from its models is black in the picture as well, and where the area keeps something from them, a word that is not sure is black
 * too, because nobody can say whether it belongs to a number that is to be hidden. So the picture never tells more words than the text.
 */
import type { CasePictures, ShownFile } from '../agent-step/index.ts'
import { SIGN } from '../content-checks/index.ts'
import type { Clock, ContentAbout, ContentAllowed, ContentChecks, ContentOf, ModelPicture, RunScope } from '../contracts/index.ts'
import { FileParts } from '../files/index.ts'
import { paperOf } from '../documents/index.ts'
import { isUnclear, type KeptPage, linesOf, type PageOfFile, type PageShower, type PapersOfFiles, type ReadPages, wordsOf } from '../recognition/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import type { Store } from '../store/index.ts'
import { bytesOf, fileOfCase, type FileFound, type ShownToModels } from './case-files.ts'

/** The longer side in dots. Vendors make a larger one smaller, or count more for it: an A4 page has 135 dots an inch then, and small print can be read. */
export const MOST_SIDE = 1_568
/** An agent asks its model many times, each time with all pictures. So many characters of them are kept, for so long. */
const MOST_KEPT = 64 * 1024 * 1024
const KEPT_MS = 10 * 60_000

export interface CasePicturesOptions {
  store: Store
  keys: RuntimeKeys
  clock: Clock
  content: ContentChecks
  pages: Pick<ReadPages, 'kept'>
  shower: Pick<PageShower, 'show'>
  papers: Pick<PapersOfFiles, 'of'>
  shownToModels(of: ContentOf): Promise<ShownToModels>
}

interface Wanted {
  picture: ModelPicture
  found: FileFound
  page: PageOfFile
  isUnread: boolean
  covers: ReadonlyArray<{ x: number; y: number; w: number; h: number }>
}

export class StoredCasePictures implements CasePictures {
  private readonly parts: FileParts
  private readonly made = new Map<string, { jpeg: string; until: number }>()

  constructor(private readonly options: CasePicturesOptions) {
    this.parts = new FileParts({ objects: options.store.objects, keys: options.keys })
  }

  async forModel(scope: Pick<RunScope, 'areaId' | 'caseId'>, named: readonly ModelPicture[], checkedFor: { allowed: readonly ContentAllowed[]; about?: ContentAbout; modelLabels?: readonly string[] }, signal: AbortSignal): Promise<{ pictures: ModelPicture[]; shown: ShownFile[] }> {
    const { areaId, caseId } = scope
    const may = await this.options.shownToModels({ areaId, caseId, ...(checkedFor.about && { about: checkedFor.about }) })
    if (!may.read) return { pictures: [], shown: [] }
    const ready = (await this.pagesOf(scope, named)).filter(({ isUnread }) => may.unread || !isUnread)
    const hidden = await this.hiddenIn(scope, ready.map(({ page }) => page.content), checkedFor, signal)
    // the text of these pages has just been let through, so a check that now says no has another reason: nothing of them is shown
    if (hidden === null) return { pictures: [], shown: [] }
    const pictures = await Promise.all(ready.map(async ({ picture, found, page, isUnread }, index) => {
      const words = page.content ? wordsOf(page.content).filter(({ text, isSure }) => text !== '' && ((!isSure && !may.unread) || isHidden(text, hidden[index]!))) : []
      const jpeg = await this.drawn(areaId, { picture, found, page, isUnread, covers: words.map(({ x, y, w, h }) => ({ x, y, w, h })) }, signal)
      return jpeg === null ? null : { picture: { ...picture, jpeg }, covered: words.length, isUnread }
    }))
    const given = pictures.filter((one) => one !== null)
    const shown = new Map<string, ShownFile>()
    for (const { picture: { file, page }, covered, isUnread } of given) {
      const of = shown.get(file) ?? { file, pages: [], unread: [], covered: 0 }
      shown.set(file, { ...of, pages: [...of.pages, page], unread: isUnread ? [...of.unread, page] : of.unread, covered: of.covered + covered })
    }
    return { pictures: given.map(({ picture }) => picture), shown: [...shown.values()] }
  }

  /** What was read on them. One that nobody has read, that is empty or damaged, or whose file is not there any more, is not among them. */
  private async pagesOf({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, named: readonly ModelPicture[]): Promise<Array<Omit<Wanted, 'covers'>>> {
    const { store, pages } = this.options
    const ids = [...new Set(named.map(({ file }) => file))]
    const files = new Map(await Promise.all(ids.map(async (id) => {
      const found = await store.inArea(areaId, (tx) => fileOfCase(tx, caseId, id), 'pictures.file')
      const owner = (found?.ofRun ?? found?.ofAnswer)?.caseId ?? null
      return [id, found && owner !== null ? { found, read: await pages.kept({ areaId, caseId: owner }, id) } : null] as const
    })))
    return named.flatMap((picture) => {
      const file = files.get(picture.file)
      const page = file?.read.get(picture.page)
      return file && page && page.state !== 'blank' && page.why !== 'broken' ? [{ picture, found: file.found, page, isUnread: page.content === null || isUnclear(page) }] : []
    })
  }

  /** The words of each page that the area hides from its models. Null: it does not let one of the pages go to a model. */
  private async hiddenIn({ areaId, caseId }: Pick<RunScope, 'areaId' | 'caseId'>, pages: ReadonlyArray<KeptPage | null>, { allowed, about, modelLabels }: { allowed: readonly ContentAllowed[]; about?: ContentAbout; modelLabels?: readonly string[] }, signal: AbortSignal): Promise<Array<ReadonlySet<string>> | null> {
    const texts = pages.map((page) => (page ? linesOf(page, { saysUnsure: false }).join('\n') : ''))
    if (texts.every((text) => text === '')) return texts.map(() => new Set())
    const { verdict, value } = await this.options.content.check({ areaId, caseId, place: 'to_model', value: { pages: texts }, allowed, about, ...(modelLabels && { modelLabels }) }, signal)
    return verdict === 'pass' ? texts.map((text, index) => takenOut(text, String((value.pages as unknown[])[index]))) : null
  }

  /** In base64. Null: it cannot be drawn. */
  private async drawn(areaId: string, { picture: { file, page: number }, found, page: { content }, covers }: Omit<Wanted, 'isUnread'> & { isUnread: boolean }, signal: AbortSignal): Promise<string | null> {
    const { store, clock, shower, papers } = this.options
    const now = clock.now().getTime()
    const key = JSON.stringify([areaId, file, number, content?.angle ?? 0, covers])
    const known = this.made.get(key)
    if (known && known.until > now) return known.jpeg
    const row = (found.ofRun ?? found.ofAnswer)!
    let bytes: Uint8Array | null = null
    const load = async (): Promise<Uint8Array | null> => (bytes ??= await bytesOf(this.parts, store, areaId, found))
    const at = paperOf(await papers.of(areaId, row, load, signal), number)
    if (!at || (await load()) === null) return null
    const shown = await shower.show(bytes!, {
      form: at.paper.form, inside: at.paper.inside, page: at.page, mostSide: MOST_SIDE, as: 'jpeg', turned: content?.angle ?? 0,
      ...(content && covers.length > 0 && { covers: { of: { width: content.width, height: content.height, angle: content.angle }, places: covers } }),
    }, signal)
    if (!shown.ok) return null
    const jpeg = Buffer.from(shown.bytes).toString('base64')
    this.keep(key, jpeg, now)
    return jpeg
  }

  private keep(key: string, jpeg: string, now: number): void {
    this.made.delete(key)
    this.made.set(key, { jpeg, until: now + KEPT_MS })
    let size = [...this.made.values()].reduce((all, one) => all + one.jpeg.length, 0)
    for (const [old, one] of this.made) {
      if (size <= MOST_KEPT && one.until > now) break
      this.made.delete(old)
      size -= one.jpeg.length
    }
  }
}

const wordsIn = (text: string): string[] => text.split(/\s+/).filter((word) => word !== '')
const isHidden = (text: string, hidden: ReadonlySet<string>): boolean => wordsIn(text).some((word) => hidden.has(word))

/** The words that stand less often in a text after a check. Which one of two equal words it took, nobody can say, so both are hidden. */
export function takenOut(before: string, after: string): ReadonlySet<string> {
  const left = new Map<string, number>()
  for (const word of wordsIn(before)) left.set(word, (left.get(word) ?? 0) + 1)
  for (const word of wordsIn(after.replaceAll(SIGN, ' '))) left.set(word, (left.get(word) ?? 0) - 1)
  return new Set([...left].filter(([, count]) => count > 0).map(([word]) => word))
}
