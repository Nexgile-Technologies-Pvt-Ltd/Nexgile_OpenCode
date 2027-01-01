/**
 * The databases of the areas whose administrators let Studio know them (`tellsSources`, CMP-3, docs/cloud/company-map-sources.md): what each is called, whether it
 * answers, by which digests the same one is known again in Cowork or in another Runtime, and the names of its tables. Its address, its account and the
 * words of its errors stay here, and no row is read.
 */
import { ConnectionLost, SqlFailed } from '@nexgile/agent-ontology/from-sql'
import type { Connectors } from '@nexgile/agent-runtime/connectors'
import { DEFAULT_AT_ONCE, isOnlyHere, marksOf, SqlFailure, SqlSettingsSchema } from '@nexgile/agent-runtime/connectors/sql/alone'
import type { Clock, Stops } from '@nexgile/agent-runtime/contracts'
import { type ConnectionRow, listConnections, listConnectionTests, type Store } from '@nexgile/agent-runtime/store'
import { type SourcesOfAreas, tablesToTell } from '@nexgile/agent-runtime/studio-link'
import type { StudioLinkSource } from '@nexgile/agent-spec/studio-link'
import type { AreaSettingsNow } from './area-settings/kinds.ts'
import type { Log } from './log.ts'
import type { Settings } from './settings.ts'

export interface StudioSourcesOptions {
  settings: Pick<Settings, 'areas'>
  areaSettings: Pick<AreaSettingsNow, 'of'>
  store: Pick<Store, 'inArea'>
  connectors: Pick<Connectors, 'databaseAnswers' | 'contentsOfDatabase'>
  stops: Pick<Stops, 'covering'>
  clock: Pick<Clock, 'now'>
  log: Pick<Log, 'info'>
}

/** So often a database is asked whether it is there. One in the cloud that sleeps is not woken up for that: what a test or a read found holds there. */
const LOOK_EVERY_MS = 30_000
/** An account with a wrong password is locked after a few tries. A good test of an administrator counts at once. */
const REFUSED_AGAIN_MS = 15 * 60_000
const REFUSED: ReadonlySet<string> = new Set(['no_login', 'too_many_rights', 'no_connection', 'bad_connection'])
const LOOK_MS = 10_000
const LOOKS_AT_ONCE = 10
const READ_MS = 10 * 60_000

/** What is known of a connection since this program began. */
interface Known {
  /** Of these settings. */
  of: number
  /** Null: nobody has asked it. */
  last: { isGood: boolean; at: number } | null
  dueAt: number
}

export function createStudioSources({ settings, areaSettings, store, connectors, stops, clock, log }: StudioSourcesOptions): SourcesOfAreas {
  const all = new Map<string, Known>()
  const going = new Set<Known>()
  const keyOf = (area: string, connection: string): string => JSON.stringify([area, connection])
  const knownOf = (area: string, { name, changedAt }: Pick<ConnectionRow, 'name' | 'changedAt'>): Known => {
    const before = all.get(keyOf(area, name))
    if (before?.of === changedAt.getTime()) return before
    const fresh: Known = { of: changedAt.getTime(), last: null, dueAt: 0 }
    all.set(keyOf(area, name), fresh)
    return fresh
  }

  async function look(area: string, connection: string, known: Known, signal: AbortSignal): Promise<void> {
    const at = clock.now().getTime()
    going.add(known)
    known.dueAt = at + LOOK_EVERY_MS
    try {
      const answer = await connectors.databaseAnswers(area, connection, AbortSignal.any([signal, AbortSignal.timeout(LOOK_MS)]))
      if (answer === null || signal.aborted) return
      known.last = { isGood: answer.ok, at }
      if (!answer.ok && REFUSED.has(answer.code)) known.dueAt = at + REFUSED_AGAIN_MS
    } catch {
      // the place of its secret does not answer now, or something is wrong here: the next look says more
    } finally {
      going.delete(known)
    }
  }

  return {
    areas: () => settings.areas.filter(({ id }) => areaSettings.of(id, 'tellsSources')).map(({ id }) => id),

    async of(area, secret, signal) {
      const { rows, tests } = await store.inArea(area, async (tx) => ({ rows: (await listConnections(tx)).filter(({ kind }) => kind === 'sql'), tests: new Map((await listConnectionTests(tx)).map((one) => [one.connection, one])) }), 'studio.sources')
      const told: StudioLinkSource[] = []
      for (const row of rows) {
        const read = SqlSettingsSchema.safeParse(row.settings)
        // settings that nobody can read: the page of the area says so
        if (!read.success) continue
        const { name } = row
        const [known, now, test] = [knownOf(area, row), clock.now().getTime(), tests.get(name)]
        const isPaused = row.pausedAt !== null || (await stops.covering({ areaId: area, connection: name })) !== null
        if (isPaused) Object.assign(known, { last: null, dueAt: 0 })
        // what somebody tried since then says more, and after a good one nothing is locked
        else if (test && test.at.getTime() >= known.of && test.at.getTime() > (known.last?.at ?? 0)) {
          known.last = { isGood: test.test.ok, at: test.at.getTime() }
          if (test.test.ok) known.dueAt = Math.min(known.dueAt, now + LOOK_EVERY_MS)
        }
        // a clock that was set back keeps nobody waiting
        const isDue = now >= known.dueAt || known.dueAt - now > REFUSED_AGAIN_MS
        if (!isPaused && isDue && !going.has(known) && going.size < LOOKS_AT_ONCE) void look(area, name, known, signal)
        const hosts = 'host' in read.data && read.data.host !== undefined ? [read.data.host] : []
        told.push({
          name, system: read.data.system,
          atOnce: read.data.at_once ?? DEFAULT_AT_ONCE,
          state: isPaused ? 'paused' : known.last === null ? 'checking' : known.last.isGood ? 'ready' : 'failing',
          marks: { ...(secret ? marksOf(read.data, secret) : { exact: [], short: [] }), isOnlyHere: isOnlyHere(hosts) },
        })
      }
      return told
    },

    async tables(area, connection, signal) {
      if (await stops.covering({ areaId: area, connection })) return null
      const at = clock.now().getTime()
      const note = (isGood: boolean): void => {
        const known = all.get(keyOf(area, connection))
        if (known) known.last = { isGood, at }
      }
      try {
        const found = tablesToTell(await connectors.contentsOfDatabase(area, connection, AbortSignal.any([signal, AbortSignal.timeout(READ_MS)])))
        note(true)
        log.info('studio_source_read', { area, connection, tables: found.tables.length })
        return found
      } catch (error) {
        if (signal.aborted) throw error
        if (!(error instanceof SqlFailure || error instanceof SqlFailed || error instanceof ConnectionLost || (error instanceof Error && error.name === 'TimeoutError'))) throw error
        note(false)
        log.info('studio_source_not_read', { area, connection, code: 'code' in error ? String(error.code) : error.name })
        return null
      }
    },
  }
}
