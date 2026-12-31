/**
 * Every hosted Runtime of the regions that this program answers for (RDY-6), as the door needs them: kept in memory, and read again at most once a second while somebody comes. When the platform's database is
 * away, what was read last holds: a Runtime goes on while Studio is not there.
 */
import type { Db } from '@nexgile/db'
import type { StudioHostedDomainState, StudioHostedState } from '@nexgile/platform-client'
import { textList } from '../../lists.ts'
import type { Logger } from '../../../observability/logger.ts'
import type { KeyEnv } from '../keys.ts'
import { openDomainKey } from './domains.ts'
import { openDoorKey } from './keys.ts'

/** Less than the time that the steps give the doors to hear of a change (`DOORS_KNOW_MS`). */
const FRESH_MS = 1_000
/** Nobody who comes waits longer than this for the database, once there is something to go on with. */
const WAIT_MS = 1_500

export interface Shown {
  id: string
  orgId: string
  label: string
  region: string
  state: StudioHostedState
  machineId: string | null
  machineUrl: string | null
  hasAdministrator: boolean
  /** A copy of the Runtime beside it, at which people look (RDY-7). */
  isCopy: boolean
  domain: string | null
  domainState: StudioHostedDomainState | null
  /** Of its certificate. Null: it has none. */
  certificateFrom: Date | null
}
interface Row extends Shown {
  door: Uint8Array | null
}

export interface NameKey {
  name: string
  certificate: string
  key: string
}

export interface TableOf {
  db: Db
  keys: Pick<KeyEnv, 'decryptForOrg'>
  logger: Logger
  regions: readonly string[]
}

export class HostedTable {
  private at = Number.NEGATIVE_INFINITY
  private labels = new Map<string, Row>()
  private names = new Map<string, Row>()
  private readonly doors = new Map<string, Promise<string>>()
  private reading: Promise<void> | null = null
  private isAway = false

  constructor(private readonly o: TableOf) {}

  async byLabel(label: string): Promise<Shown | null> {
    await this.fresh()
    return this.labels.get(label) ?? null
  }
  async byName(name: string): Promise<Shown | null> {
    await this.fresh()
    return this.names.get(name) ?? null
  }
  /** One with a certificate, as it was known last: without a look, because every request to the platform asks. */
  hasName(name: string): boolean {
    return this.names.get(name)?.certificateFrom != null
  }
  /** Those with a certificate. */
  async named(): Promise<Shown[]> {
    await this.fresh()
    return [...this.names.values()].filter((one) => one.certificateFrom !== null)
  }

  /** What the door and the machine of now say to each other. */
  async doorKey({ label }: Shown): Promise<string | null> {
    const row = this.labels.get(label)
    return row ? this.keyOf(row) : null
  }

  private keyOf(row: Row): Promise<string> | null {
    const { machineId, door, orgId } = row
    if (!machineId || !door) return null
    let key = this.doors.get(machineId)
    if (!key) {
      key = this.o.db.withOrg(orgId, (tx) => openDoorKey(this.o.keys as KeyEnv, tx, machineId, door), { name: 'studio.hosted.door_key' })
      this.doors.set(machineId, key)
      key.catch(() => this.doors.delete(machineId))
    }
    return key
  }

  /** The certificates of the own names, with their keys. One that cannot be opened is left out. */
  async certificates(of: readonly Shown[]): Promise<NameKey[]> {
    const all: NameKey[] = []
    for (const one of of) {
      try {
        const found = await this.o.db.withOrg(one.orgId, async (tx) => {
          const [row] = await tx.named('studio.hosted.certificate')<{ name: string; certificate: string; key: Uint8Array }>`select name, certificate, key_encrypted as key from studio_hosted_domains where org_id = ${tx.orgId} and hosted_id = ${one.id} and certificate is not null and proven_at is not null`
          return row ? { name: row.name, certificate: row.certificate, key: await openDomainKey(this.o.keys, tx, one.id, row.key) } : null
        }, { name: 'studio.hosted.certificate' })
        if (found) all.push(found)
      } catch (err) {
        this.o.logger.warn('The certificate of an own name cannot be opened', { event: 'studio_hosted_certificate_closed', hosted_id: one.id, org_id: one.orgId, err })
      }
    }
    return all
  }

  private async fresh(): Promise<void> {
    if (performance.now() - this.at < FRESH_MS) return
    this.reading ??= this.read().finally(() => (this.reading = null))
    // the first answer is waited for: without it nobody is known
    if (this.at === Number.NEGATIVE_INFINITY) return this.reading
    const reading = this.reading.then(() => true, () => true)
    if (this.isAway) return
    if (!(await Promise.race([reading, Bun.sleep(WAIT_MS).then(() => false)]))) this.goesAway('late')
  }

  private async read(): Promise<void> {
    const { db, regions, logger } = this.o
    try {
      const rows = await db.system(
        'studio.hosted',
        (tx) => tx.named('studio.hosted.table')<Row>`
          select h.id, h.org_id as "orgId", h.label, h.region, h.state, h.machine_id as "machineId", h.machine_url as "machineUrl", h.door_encrypted as door, h.administrator_at is not null as "hasAdministrator", false as "isCopy", d.name as domain,
            d.state as "domainState", d.valid_from as "certificateFrom"
          from studio_hosted h left join studio_hosted_domains d on d.org_id = h.org_id and d.hosted_id = h.id and d.proven_at is not null where h.state <> 'ended' and h.region = any(${textList(tx, regions)})
          union all
          select h.id, h.org_id, r.label, h.region, 'ready', r.machine_id, r.machine_url, r.door_encrypted, true, true, null, null, null
          from studio_hosted_restores r join studio_hosted h on h.org_id = r.org_id and h.id = r.hosted_id where r.kind = 'asked' and r.state = 'ready' and h.region = any(${textList(tx, regions)})`,
        { name: 'studio.hosted.table' },
      )
      this.labels = new Map(rows.map((row) => [row.label, row]))
      this.names = new Map(rows.filter((row) => row.domain !== null).map((row) => [row.domain!, row]))
      this.at = performance.now()
      const machines = new Set(rows.map((row) => row.machineId))
      for (const id of this.doors.keys()) if (!machines.has(id)) this.doors.delete(id)
      // opened before anybody comes, so that it is there when the database is away
      for (const row of rows) this.keyOf(row)?.catch(() => {})
      if (this.isAway) logger.info('The doors of the hosted Runtimes hear of changes again', { event: 'studio_hosted_table_back' })
      this.isAway = false
    } catch (err) {
      if (this.at === Number.NEGATIVE_INFINITY) throw err
      // not again with the next request, but soon
      this.at = performance.now()
      this.goesAway('failed', err)
    }
  }

  private goesAway(reason: string, err?: unknown): void {
    if (!this.isAway) this.o.logger.warn('The doors of the hosted Runtimes go on with what they know', { event: 'studio_hosted_table_away', runtimes: this.labels.size, reason, ...(err !== undefined && { err }) })
    this.isAway = true
  }
}
