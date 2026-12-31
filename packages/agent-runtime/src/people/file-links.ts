/**
 * Links that open one file of a case for a short time (FIL-5, docs/agents/files.md#links-to-a-file): for a system that takes no bytes and fetches the
 * file by itself. An area has them only when its settings say so. Whoever has such a link gets the file, so it is long, holds for minutes, opens this
 * one file and nothing else, and stands in no log and no record.
 */
import { keyedDigests } from '../ledger/keyed-digest.ts'
import type { Clock, RunRecord, RunScope, SentFile, Stops, WhyNotTo } from '../contracts/index.ts'
import type { RuntimeKeys } from '../record/case-keys.ts'
import { openFileLink, putFileLink, sha256, type Store } from '../store/index.ts'

/** A system asks again when a connection was cut, and some look first. More than that is somebody else. */
export const MOST_OPENINGS = 20
const TOKEN = /^[A-Za-z0-9_-]{43}$/

export interface FileLinksOptions {
  store: Store
  clock: Pick<Clock, 'now'>
  keys: RuntimeKeys
  record: Pick<RunRecord, 'append'>
  stops: Stops
  /** The class of a case can have gone up since the link was given (GRD-3). Left out: nothing has a class here. */
  whyNotTo?: WhyNotTo
  files: { of(scope: RunScope, ids: readonly string[]): Promise<ReadonlyMap<string, SentFile>> }
  /** For how many minutes a link holds. Null: the area gives none. */
  minutesOf(areaId: string): number | null
  /** The address at which this Runtime answers with what stands behind `opened`. `file`: how the last part of the address ends, for systems that go by it. */
  addressOf(areaId: string, token: string, file: string): string
}

export interface LinkedCall {
  /** The number of the attempt of an action, or the request of a read: a repeat gets the same address, because some systems take a repeat only when it is the same. */
  name: string
  requestKey: string
  connection: string
  account: string
}

export class FileLinks {
  private readonly digests: ReturnType<typeof keyedDigests>

  constructor(private readonly options: FileLinksOptions) {
    this.digests = keyedDigests(options.keys, 'links to files')
  }

  /** What stands in the address and must be nowhere else, and until when it holds. Null: this area gives no links. */
  async give({ areaId, runId }: RunScope, { id, name }: Pick<SentFile, 'id' | 'name'>, call: LinkedCall): Promise<{ address: string; token: string; until: Date } | null> {
    const { store, clock, minutesOf, addressOf } = this.options
    const minutes = minutesOf(areaId)
    if (minutes === null) return null
    const token = Buffer.from(this.digests(JSON.stringify([areaId, runId, call.name, id]))[0].digest, 'hex').toString('base64url')
    const at = clock.now()
    const until = new Date(at.getTime() + minutes * 60_000)
    await store.inArea(areaId, (tx) => putFileLink(tx, { digest: sha256(token), runId, fileId: id, requestKey: call.requestKey, connection: call.connection, account: call.account, at, endsAt: until }), 'files.link')
    return { address: addressOf(areaId, token, `file${/\.[A-Za-z0-9]{1,8}$/.exec(name)?.[0].toLowerCase() ?? ''}`), token, until }
  }

  /** The file behind a link. Null: its time is over, somebody has stopped the run or the connection, or there never was one. Nobody tells which of them. */
  async open(areaId: string, token: string, { isLook = false }: { /** Nothing of the file leaves: some systems ask first how large it is. */ isLook?: boolean } = {}): Promise<SentFile | null> {
    const { store, clock, minutesOf, stops, files, record, whyNotTo } = this.options
    if (!TOKEN.test(token) || minutesOf(areaId) === null) return null
    const at = clock.now()
    const link = await store.inArea(areaId, (tx) => openFileLink(tx, sha256(token), { at, most: MOST_OPENINGS, isLook }), 'files.open_link')
    if (!link) return null
    const { fileId, requestKey, run } = link
    for (const connection of new Set([link.connection, link.account])) if (await stops.covering({ areaId, runId: run.id, workflowId: run.workflow, connection }) || ((await whyNotTo?.(areaId, { runId: run.id }, connection)) ?? null) !== null) return null
    const scope: RunScope = { areaId, caseId: run.caseId, runId: run.id, releaseDigest: run.releaseDigest }
    const file = (await files.of(scope, [fileId])).get(fileId)
    if (!file || isLook) return file ?? null
    // before anything leaves
    await record.append({ scope, eventKey: `file.fetched:${sha256(token).slice(0, 32)}:${link.endsAt.getTime()}:${link.opened}`, actor: { kind: 'system' }, event: { type: 'file.fetched', v: 1, requestKey, connection: link.connection, file: fileId } })
    return file
  }
}
