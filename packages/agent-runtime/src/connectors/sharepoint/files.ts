/**
 * The files of one folder in SharePoint and below it, over Microsoft Graph and always with the rights of a person (docs/agents/file-places.md#sharepoint).
 * From Microsoft's pages, read on 28 December 2026:
 *
 * - An upload session takes a file in parts: https://learn.microsoft.com/en-us/graph/api/driveitem-createuploadsession. The size of each part but
 *   the last one is a multiple of 320 KiB, 5 to 10 MiB is recommended, and the parts go to `uploadUrl` without `Authorization`. `conflictBehavior` is
 *   `fail` or `replace`, `If-Match` holds for the file that is replaced, and "an error is returned when the last byte range is uploaded" when somebody
 *   was faster. Until the last part there is no file. So one way serves for small files and for large ones.
 * - A part that has arrived before is answered with 416, and `GET` of the same address says which one is next.
 * - A folder: https://learn.microsoft.com/en-us/graph/api/driveitem-post-children. A file that is deleted goes into the recycle bin of its site:
 *   https://learn.microsoft.com/en-us/graph/api/driveitem-delete.
 * - No name has `" * : < > ? / \ |`, and some names are not possible at all:
 *   https://support.microsoft.com/en-us/office/restrictions-and-limitations-in-onedrive-and-sharepoint-64883a5d-228e-48f5-b3d2-eb39e07630fa
 * - SharePoint writes the fields of a library into the Office files of it. Then a file has other bytes than the one that was sent.
 */
import { startOf } from '@nexgile/agent-spec/cut'
import { z } from 'zod'
import type { SentFile } from '../../contracts/index.ts'
import type { ComingBytes } from '../coming-files.ts'
import { CallFailure } from '../failure.ts'
import { areBytesOf, type Keeper, type NameRules, NameTaken, nameThere, type Place, placeOfName, type There, wholeOf } from '../file-places/index.ts'
import { valueIn } from '../http/answer.ts'
import { readFile } from '../http/file-body.ts'
import type { HttpRequest } from '../http/request.ts'
import type { OpenSystem, SendOptions } from '../http/way.ts'
import { type Graph, USER_AGENT } from './graph.ts'
import type { SharePointSettings } from './settings.ts'
import { foldersBelow, readablePath, Sites } from './sites.ts'

/** The most that one folder may hold: a page of the list has 200. */
const MOST_FILES = 5_000
/** Sixteen times 320 KiB. One part lies in the memory. */
const PART_BYTES = 16 * 327_680
/** So long the place of a library is known. Which files are in it and who may read them is asked each time. */
const PLACE_KNOWN_MS = 10 * 60_000

export const RULES: NameRules = {
  signs: /["*:<>?|]|_vti_/gi, end: /(?<![. ])[. ]+$/, isTaken: (name) => /^(?:~\$.*|\.lock|con|prn|aux|nul|com\d|lpt\d|desktop\.ini)$/i.test(name),
  most: 255, length: (name) => name.length,
}
const OFFICE = /\.(?:docx|docm|dotx|dotm|xlsx|xlsm|xlsb|xltx|pptx|pptm|potx|ppsx|doc|xls|ppt)$/i
/** An item of a library in SharePoint. A name in its place has no such form, unless somebody wants it. */
const ITEM_ID = /^01[A-Z2-7]{32}$/

const text = z.string().nullish()
const facet = z.record(z.string(), z.unknown()).nullish()
const ItemSchema = z.object({
  id: z.string(), name: z.string(), webUrl: text, size: z.number().nullish(), lastModifiedDateTime: text, eTag: text, cTag: text, folder: facet, package: facet, remoteItem: facet, file: z.object({ mimeType: text }).nullish(),
  parentReference: z.object({ path: text }).nullish(), publication: z.object({ level: text, versionId: text }).nullish(),
})
type Item = z.infer<typeof ItemSchema>
const SELECT = '$select=id,name,webUrl,size,lastModifiedDateTime,eTag,cTag,folder,package,remoteItem,file,parentReference,publication'
const ListSchema = z.object({ value: z.array(ItemSchema), '@odata.nextLink': text })
const SiteSchema = z.object({ id: z.string() })
const DrivesSchema = z.object({ value: z.array(z.object({ id: z.string(), webUrl: z.string() })) })
const SessionSchema = z.object({ uploadUrl: z.string() })
const RangesSchema = z.object({ nextExpectedRanges: z.array(z.string()).nullish() })
const ErrorSchema = z.object({ error: z.object({ code: z.string().nullish(), message: z.string().nullish() }) })

/** The library in which the files of a connection lie, and the folders from it to the one of the settings. */
export interface Library {
  driveId: string
  site: string
  base: readonly string[]
}
/** Where the libraries of the connections are. The same for every person. */
export class Libraries {
  private readonly known = new Map<string, { until: number; library: Library }>()

  constructor(private readonly now: () => Date) {}

  async of(key: string, find: () => Promise<Library>): Promise<Library> {
    const at = this.now().getTime()
    const known = this.known.get(key)
    if (known && known.until > at) return known.library
    const library = await find()
    this.known.set(key, { until: at + PLACE_KNOWN_MS, library })
    return library
  }
}

const refused = (code: string, message: string) => new CallFailure('refused', code, message)
const encoded = (parts: readonly string[]): string => parts.map(encodeURIComponent).join('/')
const isSame = (a: readonly string[], b: readonly string[]): boolean => a.length === b.length && a.every((part, i) => part.normalize('NFC').toLowerCase() === b[i]!.normalize('NFC').toLowerCase())

export class FolderFiles implements Keeper {
  readonly allowsTwins = false
  readonly names = RULES
  readonly system: string
  private readonly drive: string

  private constructor(
    private readonly at: OpenSystem<SharePointSettings>,
    private readonly graph: Graph,
    private readonly library: Library,
  ) {
    this.system = at.name
    this.drive = `/drives/${encodeURIComponent(library.driveId)}`
  }

  /** `changes`: a file is put there, or something is made or taken away. */
  static async open(at: OpenSystem<SharePointSettings>, graph: Graph, libraries: Libraries, place: string, { changes }: { changes: boolean }): Promise<FolderFiles> {
    const { files, sites, url } = at.settings
    if (!files) throw refused('no_folder', 'The settings of the connection name no folder for files. Write its address into them: { files: { folder: "https://example.sharepoint.com/sites/claims/Shared%20Documents" } }.')
    if (changes && !files.may_write) throw refused('read_only', 'The settings of the connection only let files be read. Write "may_write: true" beside the folder, and a scope that may write.')
    const library = await libraries.of(JSON.stringify([place, url, files.folder]), () => libraryOf(at, graph, files.folder, new Sites(sites)))
    return new FolderFiles(at, graph, library)
  }

  say(place: Place): string {
    return `the folder "${'folder' in place ? place.folder.join('/') || '/' : ''}" of ${this.system}`
  }

  /** Rejects when this person may not open the folder of the settings. */
  async opens(): Promise<void> {
    await this.theBase()
  }

  async list(place: Place): Promise<There[]> {
    const folder = this.folderOf(place)
    const found: There[] = []
    for (let next: string | null = `${this.pathOf(folder, '/children')}?${SELECT}`; next !== null; ) {
      const answer: z.infer<typeof ListSchema> | null = await this.orMissing(this.graph.json(ListSchema, next.startsWith('/') ? this.graph.get(next) : { ...this.graph.get(''), url: next }))
      if (!answer) {
        // a folder that nobody has made yet is empty, and one that the settings name has to be there
        if (folder.length > 0) await this.theBase()
        else throw this.noBase()
        return []
      }
      found.push(...answer.value.filter(isFile).map((item) => this.thereOf(item, folder)))
      if (found.length > MOST_FILES) throw refused('too_many_files', `${this.say(place)} has more than ${MOST_FILES.toLocaleString('en-US')} files. Name a smaller folder.`)
      next = this.nextOf(answer['@odata.nextLink'])
    }
    return found
  }

  async called(place: Place, name: string): Promise<There[]> {
    const folder = this.folderOf(place)
    const item = await this.itemAt([...folder, name])
    if (!item) return []
    if (!isFile(item)) throw refused('exists', `In ${this.say(place)}, "${name}" is a folder and not a file.`)
    return [this.thereOf(item, folder)]
  }

  async one(file: string, from: Place | null): Promise<There | null> {
    if (from !== null) throw refused('bad_operation', 'SharePoint has folders and no records. Leave out "from", and write the folder in front of the name of the file.')
    if (!ITEM_ID.test(file)) {
      const parts = this.folderOf({ folder: file.replace(/^\/+/, '').split('/') })
      const item = await this.itemAt(parts)
      return item && isFile(item) ? this.thereOf(item, parts.slice(0, -1)) : null
    }
    const item = await this.orMissing(this.graph.json(ItemSchema, this.graph.get(`${this.drive}/items/${file}?${SELECT}`)))
    const folder = item && isFile(item) ? this.belowBase(item) : null
    if (!item || !folder) return null
    // an id can be of any file of the library. The one at this path below the folder is certain
    return (await this.itemAt([...folder, item.name]))?.id === item.id ? this.thereOf(item, folder) : null
  }

  open<T>(file: There, take: (coming: ComingBytes) => Promise<T>): Promise<T> {
    return this.graph.open({ driveId: this.library.driveId, id: file.id }, null, this.library.site, ({ body }) => take({ name: file.name, mediaType: file.mediaType, size: file.size, bytes: wholeOf(body, file, this.system) }))
  }

  /** Graph names a sum of its own (`quickXorHash`), which two different files can share. So the bytes are compared. */
  async hasBytesOf(there: There, file: Pick<SentFile, 'size' | 'digest'>): Promise<boolean> {
    return (there.size === null || there.size === file.size) && this.open(there, ({ bytes }) => areBytesOf(file, bytes))
  }

  mayWriteInto({ name }: SentFile): boolean {
    return OFFICE.test(name)
  }

  async send(place: Place, name: string, file: SentFile, inPlaceOf: There | null): Promise<There> {
    const folder = this.folderOf(place)
    const where = inPlaceOf ? `/items/${inPlaceOf.id}` : `/items/${(await this.make(folder, { prepares: true })).item.id}:/${encodeURIComponent(name)}:`
    const session = this.post(`${where}/createUploadSession`, { item: { '@microsoft.graph.conflictBehavior': inPlaceOf ? 'replace' : 'fail' } })
    const etag = inPlaceOf ? this.etags.get(inPlaceOf.id) : undefined
    if (etag) session.headers.set('if-match', etag)
    const { uploadUrl } = await this.at.ask(session, (response) => this.good(SessionSchema, response), { prepares: true, mayRepeat: true, takesStatus: [409, 412] })
    const address = this.graph.ownAddress(uploadUrl, this.library.site)
    if (!address) throw new CallFailure('not_sent', 'redirected', `${this.system} wants the file at another host than the one of its site. It was not sent.`)
    const item = await this.upload(address, file)
    // the answer of an upload does not say its number of a version
    const whole = await this.itemAt([...folder, item.name]).catch(() => null)
    const there = this.thereOf(whole?.id === item.id ? whole : item, folder)
    return whole?.publication?.level && whole.publication.level !== 'published' ? { ...there, note: 'The library shows a file to everybody only when it is checked in, published or approved. This one is not yet.' } : there
  }

  async folder(folder: readonly string[]): Promise<There | null> {
    const parts = this.folderOf({ folder })
    const item = await this.itemAt(parts)
    return item && !isFile(item) ? this.thereOf(item, parts.slice(0, -1)) : null
  }

  async makeFolder(folder: readonly string[]): Promise<{ folder: There; isNew: boolean }> {
    const parts = this.folderOf({ folder })
    const { item, isNew } = await this.make(parts, {})
    return { folder: this.thereOf(item, parts.slice(0, -1)), isNew }
  }

  async remove(file: There): Promise<string[]> {
    const request: HttpRequest = { ...this.graph.get(`${this.drive}/items/${file.id}`), method: 'DELETE' }
    const etag = this.etags.get(file.id)
    if (etag) request.headers.set('if-match', etag)
    await this.at.ask(request, async (response) => {
      await response.body?.cancel()
      if (response.status === 412) throw new NameTaken()
    }, { mayRepeat: true, takesStatus: [404, 412] })
    return []
  }

  labelOf(): Promise<string> {
    return Promise.resolve(this.system)
  }

  // --- The parts of a file ----------------------------------------------------------------------------------------------------------------

  private async upload(address: string, file: SentFile): Promise<Item> {
    let from = 0
    try {
      for await (const part of partsOf(file, this.at.signal)) {
        const isLast = from + part.length === file.size
        const request: HttpRequest = { method: 'PUT', url: address, headers: new Headers({ 'user-agent': USER_AGENT, 'content-type': 'application/octet-stream', 'content-range': `bytes ${from}-${from + part.length - 1}/${file.size}` }), body: part }
        if (isLast) return await this.at.ask(request, (response) => this.good(ItemSchema, response), { withoutSignIn: true, takesStatus: [409, 412] })
        const next = await this.at.ask(request, async (response) => {
          await response.body?.cancel()
          return response.status
        }, { withoutSignIn: true, prepares: true, mayRepeat: true, takesStatus: [416] })
        // it had arrived, and only the answer was lost
        if (next === 416 && (await this.nextByte(address)) !== from + part.length) throw new CallFailure('not_sent', 'upload_broken', `${this.system} has lost a part of the file while it came. Nothing was put there.`, true)
        from += part.length
      }
      throw new CallFailure('not_sent', 'file_lost', `The bytes of the file "${file.name}" are gone here, so it cannot be sent.`)
    } catch (error) {
      // a session that nobody ends holds its parts for days
      if (!this.at.signal.aborted && !(error instanceof CallFailure && error.kind === 'not_known')) {
        await this.at.ask({ method: 'DELETE', url: address, headers: new Headers({ 'user-agent': USER_AGENT }), body: null }, async (response) => void (await response.body?.cancel()), { withoutSignIn: true, isRead: true, takesStatus: [404] }).catch(() => undefined)
      }
      throw error
    }
  }

  private async nextByte(address: string): Promise<number | null> {
    const { nextExpectedRanges } = await this.graph.json(RangesSchema, { method: 'GET', url: address, headers: new Headers({ 'user-agent': USER_AGENT }), body: null }, { withoutSignIn: true, isRead: true })
    const next = /^(\d+)-/.exec(nextExpectedRanges?.[0] ?? '')
    return next ? Number(next[1]) : null
  }

  /** What was made, or why not. 409: somebody was faster. 412: the file that should be replaced has changed since the look. */
  private async good<T>(schema: z.ZodType<T>, response: Response): Promise<T> {
    if (response.status !== 409 && response.status !== 412) return this.graph.valueOf(schema, response)
    const { value } = await valueIn(response, this.system)
    const { data } = ErrorSchema.safeParse(value)
    if (response.status === 412 || data?.error.code === 'nameAlreadyExists') throw new NameTaken()
    throw refused('server_refused', `${this.system} refused the call (HTTP 409).${data?.error.message ? ` It says: "${startOf(data.error.message, 300)}"` : ''}`)
  }

  // --- Folders ----------------------------------------------------------------------------------------------------------------------------

  /** The parts of a folder, or of the path of a file, with the names that they have there. */
  private folderOf(place: Place): string[] {
    if (!('folder' in place)) throw refused('bad_operation', 'SharePoint has folders and no records. Write a folder, such as "Claims/2026".')
    return place.folder.map((part) => nameThere(part, RULES))
  }

  private pathOf(folder: readonly string[], rest: string): string {
    const parts = [...this.library.base, ...folder]
    return parts.length === 0 ? `${this.drive}/root${rest}` : `${this.drive}/root:/${encoded(parts)}${rest === '' ? '' : `:${rest}`}`
  }

  /** Null: there is nothing. Everything that a person may not open is a no. */
  private itemAt(parts: readonly string[]): Promise<Item | null> {
    return this.orMissing(this.graph.json(ItemSchema, this.graph.get(`${this.pathOf(parts, '')}?${SELECT}`), { isRead: true }))
  }

  private async theBase(): Promise<Item> {
    const base = await this.itemAt([])
    if (!base || isFile(base)) throw this.noBase()
    return base
  }

  private noBase(): CallFailure {
    return refused('not_found', `The folder that the settings of the connection name is not in ${this.system}.`)
  }

  /** The folder, which is made when it is not there, with those above it. For a file that comes next, it only prepares. */
  private async make(parts: readonly string[], how: Pick<SendOptions, 'prepares'>): Promise<{ item: Item; isNew: boolean }> {
    if (parts.length === 0) return { item: await this.theBase(), isNew: false }
    const there = async () => {
      const item = await this.itemAt(parts)
      if (item && isFile(item)) throw refused('exists', `"${parts.join('/')}" is a file in ${this.system} and not a folder.`)
      return item
    }
    const known = await there()
    if (known) return { item: known, isNew: false }
    const { item: above } = await this.make(parts.slice(0, -1), how)
    const request = this.post(`/items/${above.id}/children`, { name: parts.at(-1)!, folder: {}, '@microsoft.graph.conflictBehavior': 'fail' })
    try {
      return { item: await this.at.ask(request, (response) => this.good(ItemSchema, response), { ...how, mayRepeat: true, takesStatus: [409] }), isNew: true }
    } catch (error) {
      const item = error instanceof NameTaken ? await there() : null
      if (!item) throw error instanceof NameTaken ? refused('exists', `The folder "${parts.join('/')}" cannot be made in ${this.system}: its name is taken, and nothing is there for this account.`) : error
      return { item, isNew: false }
    }
  }

  /** The folder of an item below the one of the settings. Null: it lies elsewhere. */
  private belowBase({ parentReference }: Item): string[] | null {
    const path = /\/root:(.*)$/.exec(parentReference?.path ?? '')?.[1]
    if (path === undefined) return null
    const parts = path.split('/').filter((part) => part !== '').map(readablePath)
    const { base } = this.library
    return isSame(parts.slice(0, base.length), base) ? parts.slice(base.length) : null
  }

  // --- Small things -----------------------------------------------------------------------------------------------------------------------

  /** Those of the items that this call has seen: a file is replaced and taken away only as it was then. */
  private readonly etags = new Map<string, string>()

  private thereOf(item: Item, folder: readonly string[]): There {
    if (item.eTag) this.etags.set(item.id, item.eTag)
    return {
      id: item.id, name: item.name, mediaType: item.file?.mimeType ?? null, size: item.size ?? null, folder: folder.join('/') || '/', address: item.webUrl ?? null,
      changedAt: item.lastModifiedDateTime ?? null, version: item.publication?.versionId ?? null, place: placeOfName(...folder, item.name),
      // the first one stays when somebody only fills in a field of the library
      mark: JSON.stringify([item.id, item.cTag ?? item.eTag ?? [item.size ?? null, item.lastModifiedDateTime ?? null]]),
    }
  }

  private post(path: string, body: unknown): HttpRequest {
    const request = this.graph.get(`${this.drive}${path}`)
    request.headers.set('content-type', 'application/json')
    request.headers.set('accept', 'application/json')
    return { ...request, method: 'POST', body: JSON.stringify(body) }
  }

  private nextOf(link: string | null | undefined): string | null {
    if (!link) return null
    if (URL.parse(link)?.origin !== new URL(this.at.settings.url).origin) throw new CallFailure('unusable', 'bad_answer', `${this.system} names another host for the rest of the list. It was not called.`)
    return link
  }

  private orMissing<T>(asked: Promise<T>): Promise<T | null> {
    return asked.catch((error: unknown) => {
      if (error instanceof CallFailure && error.code === 'not_found') return null
      throw error
    })
  }
}

/** A notebook and a shortcut to another library are neither a file nor a folder. */
const isFile = ({ file, folder, package: notebook, remoteItem }: Item): boolean => !!file && !folder && !notebook && !remoteItem

async function libraryOf(at: OpenSystem<SharePointSettings>, graph: Graph, folder: string, sites: Sites): Promise<Library> {
  const none = (): CallFailure => refused('no_folder', `In ${at.name}, no library that this account may open has the folder of the settings: ${folder}`)
  const site = sites.siteOf(folder)
  if (site === null) throw none()
  const { host, pathname } = new URL(site)
  const path = pathname.replace(/\/+$/, '')
  const found = await graph.orNull(graph.json(SiteSchema, graph.get(`/sites/${host}${path === '' ? '' : `:${path}`}?$select=id`), { isRead: true }))
  const drives = found && (await graph.orNull(graph.json(DrivesSchema, graph.get(`/sites/${found.id.split(',').map(encodeURIComponent).join(',')}/drives?$select=id,webUrl`), { isRead: true })))
  const holding = (drives?.value ?? []).flatMap(({ id, webUrl }) => {
    const base = foldersBelow(webUrl, folder)
    return base ? [{ driveId: id, site, base }] : []
  })
  const [library] = holding.sort((a, b) => a.base.length - b.base.length)
  if (!library) throw none()
  return library
}

/** The bytes of a file in parts of one size; the last one is smaller. */
async function* partsOf(file: SentFile, signal: AbortSignal): AsyncGenerator<Uint8Array> {
  let waiting: Uint8Array[] = []
  let size = 0
  for await (const bytes of readFile(file, signal)) {
    for (let rest = bytes; rest.length > 0; ) {
      const taken = rest.subarray(0, PART_BYTES - size)
      waiting.push(taken)
      size += taken.length
      rest = rest.subarray(taken.length)
      if (size < PART_BYTES) continue
      yield new Uint8Array(Buffer.concat(waiting))
      waiting = []
      size = 0
    }
  }
  if (size > 0) yield new Uint8Array(Buffer.concat(waiting))
}
