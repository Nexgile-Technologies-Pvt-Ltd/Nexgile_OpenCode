/** The files that somebody brings into the map (USE-9): chosen, compared with the map, and brought in. What they compared stays while they look at an entry and come back. */
import type { COMPANY_MAP_FILE_ROUTES, CompanyMapFilesCompared, CompanyMapFilesTaken, PlatformClient } from '@nexgile/platform-client'
import { codeOf, detailsOf } from '../../shell/errors'
import type { Pick as Picked } from '../../specs/knowledge/adding/pick'
import { packed, type NotPacked, type Packed } from './pack'

export type FilesClient = Pick<PlatformClient<typeof COMPANY_MAP_FILE_ROUTES>, 'call' | 'download'>
export interface FilesSnapshot {
  doing: 'packing' | 'comparing' | 'taking' | null
  files: Omit<Packed, 'bytes' | 'contentType'> | null
  compared: CompanyMapFilesCompared | null
  /** Bring in the older ones and those that somebody refused, too. */
  again: boolean
  taken: CompanyMapFilesTaken['counts'] | null
  notPacked: NotPacked | null
  error: unknown
  /** Somebody wrote in the map before these files came in, so what they change was worked out once more. */
  isNew: boolean
}
const NOTHING: FilesSnapshot = { doing: null, files: null, compared: null, again: false, taken: null, notPacked: null, error: null, isNew: false }

const isChanged = (error: unknown): boolean => codeOf(error) === 'conflict' && detailsOf(error).reason === 'changed'

export class FilesStore {
  private snapshot = NOTHING
  private readonly listeners = new Set<() => void>()
  private sent: Packed | null = null
  /** Answers about files that somebody has replaced by now are not shown. */
  private turn = 0

  constructor(private readonly client: FilesClient, private readonly orgId: string) {}

  readonly subscribe = (listener: () => void): (() => void) => { this.listeners.add(listener); return () => { this.listeners.delete(listener) } }
  readonly getSnapshot = (): FilesSnapshot => this.snapshot
  private say(next: Partial<FilesSnapshot>): void { this.snapshot = { ...this.snapshot, ...next }; for (const listener of this.listeners) listener() }

  async choose(picked: Picked | Promise<Picked>): Promise<void> {
    const turn = ++this.turn
    this.say({ ...NOTHING, doing: 'packing' })
    // a folder that was dropped may be gone before it is opened
    const file = await Promise.resolve(picked).then(packed, () => ({ why: 'not_readable' as const }))
    if (turn !== this.turn) return
    if ('why' in file) return this.say({ doing: null, notPacked: file.why })
    this.sent = file
    this.say({ files: { name: file.name, others: file.others } })
    await this.compare()
  }

  async compare(isNew = false): Promise<void> {
    const { sent } = this
    if (!sent) return
    const turn = ++this.turn
    this.say({ doing: 'comparing', error: null, taken: null })
    try {
      const compared = await this.client.call('companyMapFiles.compare', { params: { orgId: this.orgId } }, { rawBody: { contentType: sent.contentType, bytes: sent.bytes } })
      if (turn === this.turn) this.say({ doing: null, compared, isNew })
    } catch (error) {
      if (turn === this.turn) this.say({ doing: null, compared: null, error })
    }
  }

  readonly setAgain = (again: boolean): void => this.say({ again })

  async take(): Promise<void> {
    const { sent, snapshot: { compared, again, doing } } = this
    if (!sent || !compared?.seen || doing !== null) return
    const turn = ++this.turn
    this.say({ doing: 'taking', error: null, isNew: false })
    try {
      const { counts } = await this.client.call('companyMapFiles.take', { params: { orgId: this.orgId }, query: { seen: compared.seen, again: again ? 'true' : 'false' } }, { rawBody: { contentType: sent.contentType, bytes: sent.bytes } })
      if (turn === this.turn) this.say({ doing: null, taken: counts })
    } catch (error) {
      if (turn !== this.turn) return
      if (isChanged(error)) return this.compare(true)
      this.say({ doing: null, error })
    }
  }

  startAgain(): void {
    this.turn++
    this.sent = null
    this.say(NOTHING)
  }
}

/** So many entries come in with these files. */
export const comingIn = ({ compared, again }: Pick<FilesSnapshot, 'compared' | 'again'>): number => {
  if (!compared) return 0
  const { counts } = compared
  return counts.new + counts.changed + (again ? counts.older + counts.refused : 0)
}
