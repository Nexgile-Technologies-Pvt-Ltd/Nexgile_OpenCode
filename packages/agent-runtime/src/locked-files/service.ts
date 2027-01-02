/**
 * Files that open only with a password. A bank, a tax adviser or a doctor sends one, and the password comes in a second email, by telephone, or has been the same for years. Somebody
 * who knows it opens the file here once, and from then on whoever reads it gets the open one. The file itself stays as it came: what is sent on or saved still has its lock.
 *
 * A password is used and forgotten. It stands in no row, no event, no line of the log and no answer, and the process that opens the file gets it over its standard input. Only one that an
 * administrator has written down for the area (a secret with the purpose `files`) is kept, encrypted like every secret.
 */
import { rankOfClass } from '@nexgile/agent-spec/classes'
import { TYPES } from '@nexgile/agent-spec/file-kinds'
import { AtOnce } from '../clock/index.ts'
import type { Actor, Clock, RunScope } from '../contracts/index.ts'
import type { DocumentReader } from '../documents/index.ts'
import { folderOfFile } from '../files/folder.ts'
import { type Files, FileLost, FileParts, ScannerAway } from '../files/index.ts'
import { PART_BYTES } from '../files/parts.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { addAreaEvent, type StoredRunRecord } from '../record/index.ts'
import {
  type AreaTx, asOpened, classesOfFiles, classFile, type FileFound, type FileRow, forgetPagesOf, getFile, holdRun, isLocked, keepUnlocked, needsNoPassword, setFileClass, type Store, takeLockTry, type UnlockedBy, type UnlockedFile,
} from '../store/index.ts'

/** So long nobody tries another password after the last of five wrong ones. */
export const REST_AFTER_WRONG_MS = 15 * 60_000
/** So many passwords of an area are tried with one file. */
export const MOST_OWN_PASSWORDS = 50

type Simply = 'open' | 'wrong' | 'rights' | 'other_way' | 'elsewhere' | 'damaged' | 'too_much' | 'lost' | 'not_now' | 'refused'

/**
 * `opened`: it is open, now or since before. `isPartly`: an archive in which a file has another password still. `open`: it never needed one. `wrong`: this is not the password. `rights`: a service of the
 * company that has made it says who may open it. `other_way`: nothing here opens this kind of lock. `elsewhere`: it stays in the system in which it lies. `too_many`: too many were
 * wrong, and nobody tries one before `until`. `not_now`: nobody can look for viruses in it at the moment. `refused`: one was found in it.
 */
export type Opening =
  | { kind: 'opened'; isPartly: boolean; by: UnlockedBy }
  | { [Kind in Simply]: { kind: Kind } }[Simply]
  | { kind: 'too_many'; until: Date }

/** A password that the area has written down. */
export interface OwnPassword {
  /** Of the secret. */
  name: string
  value: string
}

export interface LockedFilesDeps {
  store: Store
  keys: RuntimeKeys
  clock: Pick<Clock, 'now'>
  record: { appendIn(...given: Parameters<StoredRunRecord['appendIn']>): Promise<unknown> }
  files: Pick<Files, 'lookAt'>
  reader: Pick<DocumentReader, 'unlock'>
  /** Those that the area has written down. Empty: none. */
  passwordsOf(areaId: string): Promise<OwnPassword[]>
  /** Somebody waits for this file (`questions.ts`). */
  onOpened?(areaId: string, file: Pick<FileRow, 'id'>): Promise<void>
}

/** Each of them has the whole file in the memory, and a process beside it. */
const opening = new AtOnce(2)
/** So many files are kept in mind that no password of the area opens. */
const MOST_IN_MIND = 2_000

export class LockedFiles {
  private readonly parts: FileParts
  /** What the passwords of the area have not opened, with a digest of them all: each step that reads the file would try all of them again. */
  private readonly tried = new Map<string, bigint>()

  constructor(private readonly deps: LockedFilesDeps) {
    this.parts = new FileParts({ objects: deps.store.objects, keys: deps.keys })
  }

  /**
   * Opens the file with what somebody has typed in, a program has sent, or an agent has read. Null: there is no such file. Whoever calls it knows that this one may. `actor`: null for a
   * program.
   */
  async open(areaId: string, id: string, password: string, by: Exclude<UnlockedBy, { kind: 'secret' }>, actor: Actor | null): Promise<Opening | null> {
    const { store, clock } = this.deps
    const file = await store.inArea(areaId, (tx) => getFile(tx, id), 'files.locked')
    if (file === null) return null
    const before = stateOf(file)
    if (before) return before
    const at = clock.now()
    const since = new Date(at.getTime() - REST_AFTER_WRONG_MS)
    if (!(await store.inArea(areaId, (tx) => takeLockTry(tx, id, { at, since }), 'files.lock_try'))) return { kind: 'too_many', until: new Date(at.getTime() + REST_AFTER_WRONG_MS) }
    // it comes out of an email with a space behind it, or a line
    const words = [...new Set([password, password.trim()])].filter((one) => one !== '')
    return this.openWith(areaId, file, words, () => by, actor)
  }

  /** Whether a password opens it. None does when a service says who may open a file, or when it is locked in a way that nothing here knows. Nobody is asked for one then. */
  async isOneNeeded(areaId: string, file: FileRow): Promise<boolean> {
    if (!isLocked(file) || stateOf(file)) return false
    const end = await opening.turn()
    try {
      const now = asOpened(file)
      return (await this.deps.reader.unlock(now.type, this.parts.readable(areaId, now), [])).is === 'locked'
    } catch (error) {
      if (error instanceof FileLost) return false
      throw error
    } finally {
      end()
    }
  }

  /** Opens it with the passwords of the area that fit: an archive can have several. Null: none does, or the area has none. */
  async openWithOwn(areaId: string, file: FileRow): Promise<Opening | null> {
    if (!isLocked(file) || stateOf(file)) return null
    const own = (await this.deps.passwordsOf(areaId)).slice(0, MOST_OWN_PASSWORDS)
    let opened: Opening | null = null
    for (let now: FileRow | null = file; own.length > 0 && now && isLocked(now); now = await this.deps.store.inArea(areaId, (tx) => getFile(tx, file.id), 'files.locked')) {
      const next = await this.openOnce(areaId, now, own)
      if (next === null) break
      opened = next
    }
    return opened
  }

  private async openOnce(areaId: string, file: FileRow, own: readonly OwnPassword[]): Promise<Opening | null> {
    const mark = `${areaId}/${file.id}/${asOpened(file).digest}`
    const all = Bun.hash(JSON.stringify(own)) as bigint
    if (this.tried.get(mark) === all) return null
    const opened = await this.openWith(areaId, file, own.map(({ value }) => value), (index) => ({ kind: 'secret', name: own[index]!.name }), { kind: 'system' })
    if (opened.kind === 'opened' || opened.kind === 'open') return opened
    if (opened.kind === 'wrong') {
      if (this.tried.size >= MOST_IN_MIND) this.tried.delete(this.tried.keys().next().value!)
      this.tried.set(mark, all)
    }
    return null
  }

  private async openWith(areaId: string, file: FileRow, passwords: readonly string[], byOf: (index: number) => UnlockedBy, actor: Actor | null): Promise<Opening> {
    const { store, reader } = this.deps
    const end = await opening.turn()
    try {
      const now = asOpened(file)
      const found = await reader.unlock(now.type, this.parts.readable(areaId, now), passwords)
      if (found.is === 'locked') return { kind: 'wrong' }
      if (found.is === 'open') {
        await store.inArea(areaId, (tx) => needsNoPassword(tx, file.id), 'files.needs_no_password')
        return { kind: 'open' }
      }
      if (found.is !== 'opened') return { kind: found.is }
      return await this.keep(areaId, file, found.bytes, byOf(found.with), actor)
    } catch (error) {
      if (error instanceof FileLost) return { kind: 'lost' }
      if (error instanceof ScannerAway) return { kind: 'not_now' }
      throw error
    } finally {
      end()
    }
  }

  private async keep(areaId: string, file: FileRow, bytes: Uint8Array, by: UnlockedBy, actor: Actor | null): Promise<Opening> {
    const { store, clock, record, files } = this.deps
    // no program for viruses has read it with its lock, and nobody knows its class
    const found = await files.lookAt(areaId, { id: file.id, name: file.name, bytes, by: file.givenBy })
    if (found.state !== 'ready') return { kind: 'refused' }
    const parts: UnlockedFile['parts'] = []
    for (let at = 0; at < bytes.length; at += PART_BYTES) parts.push(await this.parts.write(areaId, file, at, bytes.subarray(at, at + PART_BYTES)))
    const isPartly = found.hasPassword
    const isOurs = await store.inArea(areaId, async (tx) => {
      const open = { parts, size: bytes.length, digest: found.digest!, type: found.type, isPartly, at: clock.now().toISOString(), by }
      if (!(await keepUnlocked(tx, file.id, file.unlocked?.digest ?? null, open))) return false
      await classAgain(tx, file.id, found)
      // the pages of an archive have their numbers through all files in it, and some of those open only now
      if (file.type === TYPES.zip) await forgetPagesOf(tx, file.id)
      const details = { file: file.id, name: file.name, how: HOW[by.kind], named: by.kind === 'secret' ? by.name : null, step: by.kind === 'agent' ? by.step : null, isPartly }
      const scope = file.runId === null ? null : await scopeOfRun(tx, file.runId)
      if (scope) await record.appendIn(tx, { scope, eventKey: `file.unlocked:${file.id}/${open.digest}`, actor: actor ?? { kind: 'system' }, event: { type: 'file.unlocked', v: 1, ...details } })
      else await addAreaEvent(tx, clock, { type: 'file.unlocked', v: 1, actor: by.kind === 'person' ? { kind: 'person', id: by.id } : by.kind === 'api' ? { kind: 'access_key', id: by.id } : { kind: 'system' }, details: { ...details, name: null } })
      return true
    }, 'files.unlocked')
    // those of the archive before, or ours when somebody else was faster
    const gone = isOurs ? (file.unlocked?.parts ?? []) : parts
    await Promise.all(gone.map(({ name }) => store.objects.delete(`${folderOfFile(areaId, file.id)}${name}`).catch(() => {})))
    const after = isOurs ? { isPartly, by } : (await store.inArea(areaId, (tx) => getFile(tx, file.id), 'files.locked'))?.unlocked
    if (!after) return { kind: 'lost' }
    if (!after.isPartly) await this.deps.onOpened?.(areaId, file)
    return { kind: 'opened', isPartly: after.isPartly, by: after.by }
  }
}

const HOW = { secret: 'own', person: 'typed', api: 'typed', agent: 'read' } as const

/** What is said without a password. Null: one is needed. */
function stateOf(file: FileRow): Opening | null {
  if (file.state !== 'ready') return { kind: 'lost' }
  if (!isLocked(file)) return file.unlocked ? { kind: 'opened', isPartly: false, by: file.unlocked.by } : { kind: 'open' }
  return file.link?.stays || file.dataKey === null ? { kind: 'elsewhere' } : null
}

async function scopeOfRun(tx: AreaTx, runId: string): Promise<RunScope | null> {
  const run = await holdRun(tx, runId)
  return run && { areaId: tx.area, runId, caseId: run.caseId, releaseDigest: run.releaseDigest }
}

/** While nobody could read it, it counted as the highest class. Now it has the one that its text says, unless a person has said a higher one. A case keeps the class that it got: people lower it. */
async function classAgain(tx: AreaTx, id: string, found: FileFound & { state: 'ready' }): Promise<void> {
  const [now] = await classesOfFiles(tx, [id])
  if (!now) return
  if (now.classFrom === 'person' && now.class !== null && (!found.ofClass || rankOfClass(now.class) >= found.ofClass.rank)) return
  if (found.ofClass) await classFile(tx, id, found.ofClass)
  else if (now.classFrom === 'not_read') await setFileClass(tx, id, null)
}
