/**
 * SRC-10 (#913): a folder of a file share, with everything below it.
 *
 * - A share says nothing of what changed, so each list goes through all of it (walk.ts); a file with the size and the time we hold is
 *   not read. It has no page, no owner and no versions to tell of.
 * - Which file is which is in index-store.ts, who may read it in access.ts. A reader needs a place in both lists: that of the share
 *   (`shareReaders` of the relay's file, because the share's own is told to administrators of the server only) and that of the file.
 * - A share that is not mounted is an empty folder. When there were files before, that is no list of anything.
 * - A share shows a file from its first byte on. One that grows while it is read is `being_edited`: half of a document is none, and the
 *   copy from before stays until the next run.
 */
import { createReadStream, type Stats } from 'node:fs'
import { access, constants, lstat, open, readdir, realpath, stat } from 'node:fs/promises'
import { sep } from 'node:path'
import { Readable } from 'node:stream'
import { setTimeout as sleep } from 'node:timers/promises'
import { RELAY_LIMITS } from '@nexgile/platform-client/schemas/relay'
import { namedFile } from '@nexgile/document-systems/calls'
import { ConnectorError } from '@nexgile/document-systems/connector'
import { COMPANY, Once, readersOfEach, UnknownKind, type GroupRead, type SourcePrincipal } from '@nexgile/document-systems/readers'
import type { SourceOf } from '../config.ts'
import type { Directory } from '../directory.ts'
import { itemJson } from '../items.ts'
import { readersJson, type Source, type SourceState } from '../sources.ts'
import { membersBut, readersBy, shareReader } from './access.ts'
import { readEntries } from './descriptor.ts'
import type { FileIndex, Seen } from './index-store.ts'
import type { ReadList } from './permissions.ts'
import { codeOf, isMissing, numberOf, onDisk, walk } from './walk.ts'

/** Whoever writes a file slowly writes at least once in this time. What was changed before is not looked at twice. */
const MOMENT_MS = 60_000
const SECOND_LOOK_MS = 2_000
/** One list goes on for this long before it answers with what it has. */
const PAGE_MS = 45_000

export interface FilesDeps {
  index: FileIndex
  /** Null: `permissions` is `none`. */
  directory: Directory | null
  lists: ReadList
  now(): number
  /** The time between two looks at a file that was changed a moment ago. */
  secondLookMs?: number
}

const folderKey = (path: string): string => path.split(/[\\/]+/).filter((p) => p !== '' && p !== '.').join('/').toLowerCase()

export function filesSource(config: SourceOf<'files'>, { index, directory, lists, now, secondLookMs = SECOND_LOOK_MS }: FilesDeps): Source {
  const { ref, path: root } = config
  const leftOut = new Set(config.leaveOut.map(folderKey))
  const isLeftOut = (folder: string) => leftOut.has(folder.toLowerCase())
  const versionOf = (size: number, modifiedAt: Date) => `${modifiedAt.getTime()}-${size}`

  /** The people and groups that the share lets in; null: everybody. */
  async function shareLayer(from: Directory): Promise<SourcePrincipal[] | null> {
    if (config.shareReaders === undefined || config.shareReaders === 'everyone') return null
    return (await Promise.all(config.shareReaders.map((name) => from.named(name)))).flatMap(shareReader)
  }

  /** Why one file is not read: somebody has it open alone, or the account may not read this one. The others are copied. */
  const refusal = (err: unknown): ConnectorError => {
    if (err instanceof ConnectorError) return err
    return new ConnectorError(['EACCES', 'EPERM', 'EBUSY'].includes(codeOf(err)) ? 'blocked' : isMissing(err) ? 'not_found' : 'unavailable')
  }

  /** Where the file is, once more looked at: it is below the folder, and no link leads elsewhere. */
  async function placeOf(id: string): Promise<string> {
    const path = index.pathOf(ref, id)
    if (path === null) throw new ConnectorError('not_found')
    const place = onDisk(root, path)
    try {
      // first, because macOS does not say where a file is that the account may not read
      await access(place, constants.R_OK)
      const [top, real] = await Promise.all([realpath(root), realpath(place)])
      if (!real.startsWith(top.endsWith(sep) ? top : `${top}${sep}`)) throw new ConnectorError('not_found')
    } catch (err) {
      throw refusal(err)
    }
    return place
  }

  return {
    async check(): Promise<SourceState> {
      try {
        await readdir(root)
      } catch (err) {
        return { problem: isMissing(err) ? 'places_closed' : 'unreachable', readers: 'none' }
      }
      if (!directory) return { problem: null, readers: 'none' }
      try {
        await directory.check()
        return { problem: null, readers: readEntries(lists(root) ?? new Uint8Array()) ? 'all' : 'none' }
      } catch {
        return { problem: null, readers: 'none' }
      }
    },

    async list(marker, runId, signal) {
      const after = marker === null ? null : String((JSON.parse(marker) as { after: unknown }).after)
      if (marker === null) index.begin(ref, runId)
      const { files, last, more, empty } = await walk(root, after, { limit: RELAY_LIMITS.itemsPerList, isLeftOut, deadline: now() + PAGE_MS, signal, now })
      if (empty && index.count(ref) > 0) throw new ConnectorError('unavailable')
      const cameFrom = async ({ path, number }: Seen, before: string) => {
        try {
          const there = numberOf(await lstat(onDisk(root, before), { bigint: true }))
          // another spelling of the same name: Windows finds the file by both
          return there === number && before.toLowerCase() === path.toLowerCase()
        } catch (err) {
          if (isMissing(err)) return true
          throw new ConnectorError('unavailable')
        }
      }
      const ids = await index.idsOf(ref, files, cameFrom)
      const items = files.map((file, i) => {
        const parts = file.path.split('/')
        const { name, contentType } = namedFile(parts.at(-1)!, null)
        return itemJson({ externalId: ids[i]!, name, folderPath: parts.slice(0, -1), url: null, version: versionOf(file.size, file.modifiedAt), modifiedAt: file.modifiedAt, contentType, sizeBytes: file.size, ...(file.size === 0 ? { leftOut: 'empty_file' as const } : {}) }, false)
      })
      if (!more) index.keepOnly(ref, runId)
      return { items, marker: more ? JSON.stringify({ after: last }) : null, more }
    },

    async read({ externalId }, signal) {
      const place = await placeOf(externalId)
      const look = async (): Promise<{ info: Stats; version: string }> => {
        const info = await stat(place)
        return { info, version: versionOf(info.size, new Date(Math.trunc(info.mtimeMs))) }
      }
      try {
        const first = await look()
        if (!first.info.isFile()) throw new ConnectorError('not_found')
        if (now() - first.info.mtimeMs < MOMENT_MS) await sleep(secondLookMs, undefined, { signal })
        // what is told of it is of the bytes that are read
        const file = await open(place, 'r')
        const { version, info } = await look()
        if (version !== first.version) {
          await file.close()
          throw new ConnectorError('being_edited')
        }
        const bytes = createReadStream(place, { fd: file as unknown as number, autoClose: true })
        const whole = async function* (): AsyncGenerator<Uint8Array> {
          yield* bytes
          if ((await look()).version !== version) throw new ConnectorError('being_edited')
        }
        return { body: Readable.toWeb(Readable.from(whole())) as unknown as ReadableStream<Uint8Array>, version, modifiedAt: new Date(Math.trunc(info.mtimeMs)).toISOString() }
      } catch (err) {
        throw refusal(err)
      }
    },

    async readers({ items, groups, wide }, signal) {
      if (!directory) return readersJson({ files: new Map(items.map((i) => [i.externalId, { reason: 'no_right' }])), unknownKinds: new Set(), stopped: null }, new Map())
      const share = new Once<SourcePrincipal[] | null>()
      // many files have the same list: whom a SID names is asked once for all of them
      const sids = new Once<SourcePrincipal | null>()
      const asking: Directory = { ...directory, find: (sid) => sids.get(sid, () => directory.find(sid)) }
      const found = await readersOfEach(items, signal, async (item) => {
        const layer = await share.get('share', () => shareLayer(directory))
        const entries = readEntries(lists(await placeOf(item.externalId)) ?? new Uint8Array())
        if (!entries) throw new UnknownKind('no access list')
        const readers = await readersBy(entries, asking, index.lists, wide)
        return { layers: [readers, ...(layer ? [wide ? layer : layer.filter((p) => p.kind !== 'group' || p.externalId !== COMPANY.externalId)] : [])] }
      })
      const read = new Map<string, GroupRead>()
      for (const group of groups) {
        const but = group.externalId.startsWith('but:') ? index.lists.find(group.externalId) : null
        read.set(group.externalId, but ? await membersBut(but, directory, now()) : await directory.members({ kind: 'group', ...group }))
      }
      return readersJson(found, read)
    },
  }
}
