/** The files of one folder on a server and below it, over SFTP (docs/agents/file-places.md#sftp). */
import { startOf } from '@nexgile/agent-spec/cut'
import { randomBytes } from 'node:crypto'
import { posix } from 'node:path'
import type { SentFile } from '../../contracts/index.ts'
import type { ComingBytes } from '../coming-files.ts'
import { CallFailure } from '../failure.ts'
import { areBytesOf, beforehand, type Keeper, type NameRules, NameTaken, nameThere, type Place, stillWritten, type There, wholeOf } from '../file-places/index.ts'
import { readFile } from '../http/file-body.ts'
import { type Entry, Refusal, type Session } from './session.ts'
import type { SftpSettings } from './settings.ts'
import { changedSince, stillEmpty, Wholeness } from './whole.ts'

const MOST_FILES = 5_000
/** Of a name, nearly every file system keeps so many bytes. */
export const RULES: NameRules = { signs: /[\u0000]/g, isTaken: () => false, most: 255, length: (name) => Buffer.byteLength(name, 'utf8') }
/** A file that still comes. Others who look into the folder leave out what begins with a point. */
const DRAFT = /^\.nexgile-[0-9a-f]{16}\.part$/
/** The file before, for the moment between two steps on a server that cannot replace in one. */
const before = (draft: string) => `${draft}.old`
const isOurs = (name: string) => DRAFT.test(name.replace(/\.old$/, ''))

const refused = (code: string, message: string) => new CallFailure('refused', code, message)

export interface OnServer {
  settings: SftpSettings
  /** `the system "archive"`, for the middle of a sentence. */
  system: string
  signal: AbortSignal
  /** From now on nobody knows whether something was changed until the answer is there. */
  leaves(): void
  now(): Date
  /** The time between two looks at a file that was changed a moment ago. */
  betweenLooks(): Promise<void>
}

export class RemoteFiles implements Keeper {
  readonly allowsTwins = false
  readonly names = RULES
  readonly system: string
  readonly draft = `.nexgile-${randomBytes(8).toString('hex')}.part`
  private readonly whole: Wholeness

  private constructor(
    private readonly at: OnServer,
    private readonly session: Session,
    /** The true path of the folder of the settings. */
    private readonly base: string,
  ) {
    this.system = at.system
    this.whole = new Wholeness(at.settings, at.now)
  }

  /** Rejects when the folder of the settings is not there. */
  static async open(at: OnServer, session: Session): Promise<RemoteFiles> {
    const { folder } = at.settings
    try {
      const base = await session.realPath(folder)
      if ((await session.entry(base, ''))?.is === 'folder') return new RemoteFiles(at, session, base)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (!error.isMissing) throw saidNo(error, at.system)
    }
    throw refused('not_found', `The folder that the settings of the connection name is not in ${at.system}: ${folder}`)
  }

  say(place: Place): string {
    return `the folder "${'folder' in place ? place.folder.join('/') || '/' : ''}" of ${this.system}`
  }

  async list(place: Place): Promise<There[]> {
    const folder = this.folderOf(place)
    const path = await this.trueFolder(folder)
    if (path === null) return []
    const found = await this.no(this.session.list(path, MOST_FILES))
    if (!found) throw refused('too_many_files', `${this.say(place)} has more than ${MOST_FILES.toLocaleString('en-US')} files. Name a smaller folder.`)
    const own = new Map(found.filter((entry) => entry.is === 'file' && !isOurs(entry.name)).map((entry) => [entry.name, entry]))
    return [...own.values()].filter(({ name }) => !this.whole.isSign(name)).map((entry) => this.asWhole(thereOf(entry, folder), own.get(this.whole.signOf(entry.name) ?? '') ?? null))
  }

  private asWhole(file: There, sign: Entry | null): There {
    const why = this.whole.why(file, sign)
    return why === null ? file : { ...file, unfinished: why }
  }

  async called(place: Place, name: string): Promise<There[]> {
    const folder = this.folderOf(place)
    const path = await this.trueFolder(folder)
    const entry = path === null ? null : await this.no(this.session.entry(posix.join(path, name), name))
    if (!entry) return []
    if (entry.is !== 'file') throw refused('exists', `In ${this.say(place)}, "${name}" is ${entry.is === 'folder' ? 'a folder' : 'something else'} and not a file.`)
    return [thereOf(entry, folder)]
  }

  async one(file: string, from: Place | null): Promise<There | null> {
    if (from !== null) throw refused('bad_operation', 'A server for files has folders and no records. Leave out "from", and write the folder in front of the name of the file.')
    const parts = file.replace(/^\/+/, '').split('/')
    if (parts.some((part) => part === '' || part === '.' || part === '..' || part.includes('\u0000'))) throw refused('bad_input', 'This is not the path of a file. Write the names of its folders and its own, with "/" between them.')
    const [name, folder] = [parts.at(-1)!, parts.slice(0, -1)]
    const path = await this.trueFolder(folder)
    const entry = path === null ? null : await this.no(this.session.entry(posix.join(path, name), name))
    if (entry?.is !== 'file') return null
    const there = thereOf(entry, folder)
    return this.asWhole(there, await this.signOf(there))
  }

  private async signOf(file: There): Promise<Entry | null> {
    const name = this.whole.signOf(file.name)
    const found = name === null ? null : await this.no(this.session.entry(this.beside(file, name), name))
    return found?.is === 'file' ? found : null
  }
  private readonly beside = ({ id }: There, name: string): string => posix.join(this.base, posix.dirname(id), name)

  async lookAgain(files: readonly There[]): Promise<There[]> {
    const fresh = files.filter((file) => file.unfinished === undefined && this.whole.needsSecondLook(file))
    if (fresh.length === 0) return [...files]
    await this.at.betweenLooks()
    const second = new Map(await Promise.all(fresh.map(async (file) => [file.id, await this.no(this.session.entry(posix.join(this.base, file.id), file.name))] as const)))
    return files.map((file) => {
      const now = second.get(file.id)
      if (now === undefined) return file
      const why = changedSince(file, now) ?? (file.size === 0 ? stillEmpty(file) : null)
      return why === null ? file : { ...file, unfinished: why }
    })
  }

  open<T>(file: There, take: (coming: ComingBytes) => Promise<T>): Promise<T> {
    const bytes = this.bytesOf(file)
    return take({ name: file.name, mediaType: null, size: file.size, bytes: wholeOf(bytes, file, this.system) })
  }

  private async *bytesOf(file: There): AsyncGenerator<Uint8Array> {
    try {
      yield* this.session.read(posix.join(this.base, file.id))
    } catch (error) {
      throw error instanceof Refusal ? saidNo(error, this.system) : error
    }
    // as many bytes as it had before the first of them came are no whole file when more have come since
    const why = changedSince(file, await this.no(this.session.entry(posix.join(this.base, file.id), file.name)))
    if (why !== null) throw stillWritten(why)
  }

  async hasBytesOf(there: There, file: Pick<SentFile, 'size' | 'digest'>): Promise<boolean> {
    return (there.size === null || there.size === file.size) && this.open(there, ({ bytes }) => areBytesOf(file, bytes))
  }

  mayWriteInto(): boolean {
    return false
  }

  /** Whoever fetches from the folder never sees a half file: it gets its name when all of its bytes are there. */
  async send(place: Place, name: string, file: SentFile, inPlaceOf: There | null): Promise<There> {
    const folder = this.folderOf(place)
    const path = await beforehand(() => this.make(folder))
    const [draft, target] = [posix.join(path, this.draft), posix.join(path, name)]
    try {
      await beforehand(async () => {
        await this.no(this.session.write(draft, readFile(file, this.at.signal)))
        const there = await this.no(this.session.entry(draft, name))
        if (there?.size !== null && there?.size !== file.size) throw new CallFailure('not_sent', 'cut_off', `${this.system} has kept only a part of the file.`, true)
      })
      if (inPlaceOf) await this.replace(draft, target, inPlaceOf)
      else await this.take(draft, target)
    } catch (error) {
      if (!this.at.signal.aborted) await this.session.remove(draft).catch(() => undefined)
      throw error
    }
    const entry = await this.session.entry(target, name).catch(() => null)
    return thereOf(entry ?? { name, size: file.size, changedAt: null, is: 'file' }, folder)
  }

  /** The draft gets its name. A server refuses that when the name is taken, and does not say that this is the reason. */
  private async take(draft: string, target: string): Promise<void> {
    if (await this.no(this.session.entry(target, ''))) throw new NameTaken()
    this.at.leaves()
    try {
      await this.session.rename(draft, target)
    } catch (error) {
      if (!(error instanceof Refusal)) throw error
      if (await this.session.entry(target, '').catch(() => null)) throw new NameTaken()
      throw saidNo(error, this.system)
    }
  }

  private async replace(draft: string, target: string, inPlaceOf: There): Promise<void> {
    // the bytes can take minutes, and somebody may have put another one there meanwhile
    const now = await this.no(this.session.entry(target, ''))
    if (now && markOf(now) !== inPlaceOf.mark) throw new NameTaken()
    this.at.leaves()
    if (await this.no(this.session.replace(draft, target))) return
    // without a step that replaces, the old one gets another name first: so one of the two is there at any time
    const old = before(draft)
    await this.no(this.session.rename(target, old))
    try {
      await this.no(this.session.rename(draft, target))
    } catch (error) {
      await this.session.rename(old, target).catch(() => undefined)
      throw error
    }
    await this.session.remove(old).catch(() => undefined)
  }

  async forget(place: Place, name: string, draft: string): Promise<void> {
    if (!DRAFT.test(draft)) return
    const path = await this.trueFolder(this.folderOf(place))
    if (path === null) return
    const [old, target] = [posix.join(path, before(draft)), posix.join(path, name)]
    if (await this.session.entry(old, '')) {
      if (await this.session.entry(target, '')) await this.session.remove(old)
      else await this.session.rename(old, target)
    }
    await this.session.remove(posix.join(path, draft))
  }

  async folder(folder: readonly string[]): Promise<There | null> {
    const parts = this.folderOf({ folder })
    const path = await this.trueFolder(parts)
    if (path === null) return null
    const { changedAt = null } = (await this.no(this.session.entry(path, ''))) ?? {}
    return thereOf({ name: parts.at(-1) ?? '/', size: null, changedAt, is: 'folder' }, parts.slice(0, -1))
  }

  async makeFolder(folder: readonly string[]): Promise<{ folder: There; isNew: boolean }> {
    const known = await beforehand(() => this.folder(folder))
    if (known) return { folder: known, isNew: false }
    this.at.leaves()
    await this.make(this.folderOf({ folder }))
    return { folder: (await this.folder(folder))!, isNew: true }
  }

  async remove(file: There): Promise<string[]> {
    const sign = await beforehand(async () => ((await this.isNeededByOthers(file)) ? null : this.signOf(file)))
    this.at.leaves()
    // the sign goes first: one that stays alone would say of the next file with this name that it is whole from its first byte on
    if (sign) await this.takeAway(this.beside(file, sign.name))
    await this.takeAway(posix.join(this.base, file.id))
    return sign ? [`"${sign.name}", which said that the file is whole, was taken away with it.`] : []
  }

  /** Whether the sign of this file is the one of another file too. */
  private async isNeededByOthers(file: There): Promise<boolean> {
    if (!this.whole.isShared) return false
    const all = await this.list({ folder: posix.dirname(file.id).split('/').filter((part) => part !== '.') })
    return all.some(({ id, name }) => id !== file.id && this.whole.signOf(name) === this.whole.signOf(file.name))
  }

  private async takeAway(path: string): Promise<void> {
    try {
      await this.session.remove(path)
    } catch (error) {
      if (error instanceof Refusal && error.isMissing) return
      throw error instanceof Refusal ? saidNo(error, this.system) : error
    }
  }

  /** Others wait for it, and so does a list of this connection. */
  get sign(): Keeper['sign'] {
    if (!this.whole.hasSigns) return undefined
    return {
      isThere: async (file) => this.whole.whyUnsigned(file, await this.signOf(file)) === null,
      put: async (file) => {
        const before = await this.signOf(file)
        const name = this.whole.signOf(file.name)
        if (name === null || this.whole.whyUnsigned(file, before) === null) return
        this.at.leaves()
        if (before) await this.takeAway(this.beside(file, name))
        await this.no(this.session.write(this.beside(file, name), nothing()))
      },
    }
  }

  labelOf(): Promise<string> {
    return Promise.resolve(this.system)
  }

  // --- Folders ----------------------------------------------------------------------------------------------------------------------------

  private folderOf(place: Place): string[] {
    if (!('folder' in place)) throw refused('bad_operation', 'A server for files has folders and no records. Write a folder, such as "Claims/2026".')
    return place.folder.map((part) => nameThere(part, RULES))
  }

  /** Where a folder truly is. Null: it is not there. A link that leads out of the folder of the settings is not followed. */
  private async trueFolder(parts: readonly string[]): Promise<string | null> {
    if (parts.length === 0) return this.base
    const path = posix.join(this.base, ...parts)
    // a server may give a path back that is not there
    const own = await this.no(this.session.entry(path, ''))
    if (!own) return null
    const real = await this.no(this.session.realPath(path))
    if (!`${real}/`.startsWith(this.base === '/' ? '/' : `${this.base}/`)) throw refused('not_allowed', `The folder "${parts.join('/')}" of ${this.system} is a link that leads out of the folder that the settings name.`)
    const there = own.is === 'folder' ? own : await this.no(this.session.entry(real, ''))
    if (there?.is !== 'folder') throw refused('exists', `"${parts.join('/')}" is a file in ${this.system} and not a folder.`)
    return real
  }

  /** The folder, which is made when it is not there, with those above it. */
  private async make(parts: readonly string[]): Promise<string> {
    const known = await this.trueFolder(parts)
    if (known !== null) return known
    const path = posix.join(await this.make(parts.slice(0, -1)), parts.at(-1)!)
    try {
      await this.session.makeFolder(path)
    } catch (error) {
      // somebody else has made it in this moment
      if (!(error instanceof Refusal) || (await this.no(this.session.entry(path, '')))?.is !== 'folder') throw error instanceof Refusal ? saidNo(error, this.system) : error
    }
    return path
  }

  private async no<T>(asked: Promise<T>): Promise<T> {
    try {
      return await asked
    } catch (error) {
      throw error instanceof Refusal ? saidNo(error, this.system) : error
    }
  }
}

async function* nothing(): AsyncGenerator<Uint8Array> {}

const thereOf = ({ name, size, changedAt }: Entry, folder: readonly string[]): There => ({
  id: [...folder, name].join('/'), name, mediaType: null, size, folder: folder.join('/') || '/', address: null, changedAt, version: null, mark: markOf({ size, changedAt }),
})
/** It is all that a server says of the content. Its time has whole seconds. */
const markOf = ({ size, changedAt }: Pick<Entry, 'size' | 'changedAt'>): string => JSON.stringify([size, changedAt])

/** What the numbers of the protocol mean. For all but a few of them it has only one: "failure". */
export function saidNo({ status, message, isMissing }: Refusal, system: string): CallFailure {
  if (isMissing) return refused('not_found', `${system} does not have this file or folder.`)
  if (status === 3) return refused('not_allowed', `The account of the connection may not do this in ${system}.`)
  const words = message.trim() === '' || /^failure\.?$/i.test(message.trim()) ? ' It does not say why. Often its disk is full, or a rule of the server refuses the name.' : ` It says: "${startOf(message.trim(), 200)}"`
  return refused('server_refused', `${system} refused the call.${words}`)
}
