/**
 * Which model answers behind a name (docs/agents/models.md#another-model-behind-the-same-name). A maker can put another one behind the same name:
 * nobody has changed a setting, and the answers can be different. What is asked for and what has answered are two names, and every answer says the
 * second one. Here the program notices when it is a new one, and says what is known of it.
 */
import type { MakerId } from '@nexgile/agent-spec/model-makers'
import { isOwnName } from '@nexgile/agent-spec/test-report'
import type { Clock } from '../contracts/index.ts'
import { answeredAs, type ModelVersionRow, type Store, versionTold } from '../store/index.ts'
import type { ModelPlace } from './states.ts'
import { type ConnectionSettings, makerFor } from './settings.ts'

export interface ModelVersions {
  /** Called with each answer. Writes something down at once when another version answers, and else once an hour. */
  answered(areaId: string, place: ModelPlace, version: string): Promise<void>
}

/** Another version than before has given its first answer in this area. */
export interface NewVersion {
  areaId: string
  place: ModelPlace
  now: { version: string; since: Date }
  /** `until`: its last answer, to the hour. */
  before: { version: string; until: Date }
}

const WRITTEN_AGAIN_MS = 60 * 60_000
/** While a maker changes, both versions answer in turns. Then not every answer is worth a question to the database. */
const AT_A_CHANGE_MS = 60_000
/** Each area has few models. More are no models any more, but names that somebody makes up. */
const MOST_PLACES = 5_000

interface Seen {
  last: string
  writtenAt: Map<string, number>
  /** Nobody has heard of it yet. */
  news?: NewVersion | null
}

export function versionsInStore({ store, clock, tell, say }: { store: Pick<Store, 'inArea'>; clock: Clock; tell(news: NewVersion): Promise<void>; say?: (error: unknown) => void }): ModelVersions {
  const seen = new Map<string, Seen>()
  return {
    async answered(areaId, place, version) {
      const { connection, model } = place
      if (isOwnName(model, version)) return
      const key = JSON.stringify([areaId, connection, model])
      const known: Seen = seen.get(key) ?? { last: version, writtenAt: new Map<string, number>() }
      const [at, written] = [clock.now(), known.writtenAt.get(version) ?? -Infinity]
      const isDue = at.getTime() - written >= (known.last === version ? WRITTEN_AGAIN_MS : AT_A_CHANGE_MS)
      known.last = version
      if (!isDue) return
      if (seen.size >= MOST_PLACES) seen.clear()
      if (known.writtenAt.size >= 20) known.writtenAt.clear()
      // the other questions of this moment do not write it once more
      known.writtenAt.set(version, at.getTime())
      seen.set(key, known)
      try {
        const untold = await store.inArea(areaId, (tx) => answeredAs(tx, { connection, model, version }, at), 'models.answered_as')
        if (untold) known.news = { areaId, place: { connection, model }, now: { version, since: untold.since }, before: { version: untold.before.version, until: untold.before.lastAt } }
        const { news } = known
        if (!news) return
        await tell(news)
        known.news = null
        await store.inArea(areaId, (tx) => versionTold(tx, { connection, model, version: news.now.version }, clock.now()), 'models.version_told')
      } catch (error) {
        // the answer counts more than who has given it. The next one writes it down
        known.writtenAt.delete(version)
        say?.(error)
      }
    },
  }
}

/** What is known of the model behind one name. */
export interface VersionsOfModel {
  /** The one that answers now. */
  name: string
  /** Since when. Null: it was the first one that this area has heard of, and nobody knows what was before. */
  since: Date | null
  /** While a maker changes, others answer in turns with it. */
  others: string[]
  /** The one before, and its last answer to the hour. */
  before: { name: string; until: Date } | null
}

/** So long after its last answer a version counts as one that answers, when another one does too. */
const TOGETHER_MS = 2 * 60 * 60_000

/** `rows`: of one model. Null: nobody has heard what it is called. */
export function versionsOf(rows: readonly ModelVersionRow[]): VersionsOfModel | null {
  if (rows.length === 0) return null
  const last = Math.max(...rows.map(({ lastAt }) => lastAt.getTime()))
  const newest = Math.max(...rows.map(({ firstAt }) => firstAt.getTime()))
  // one whose last answer came before the first one of another is gone, however short ago it was
  const answers = ({ lastAt }: ModelVersionRow): boolean => lastAt.getTime() === last || (lastAt.getTime() >= newest && last - lastAt.getTime() <= TOGETHER_MS)
  const byFirst = (a: ModelVersionRow, b: ModelVersionRow): number => b.firstAt.getTime() - a.firstAt.getTime() || b.lastAt.getTime() - a.lastAt.getTime()
  const [now, ...others] = rows.filter(answers).toSorted(byFirst)
  const gone = rows.filter((row) => !answers(row)).toSorted((a, b) => b.lastAt.getTime() - a.lastAt.getTime())
  const before = gone[0]
  const isFirst = rows.every((row) => row === now || row.firstAt >= now!.firstAt)
  // the one before came back: since when it answers again is when the other one was gone
  const since = isFirst ? (before ? before.lastAt : null) : now!.firstAt
  return { name: now!.version, since, others: others.map(({ version }) => version), before: before ? { name: before.version, until: before.lastAt } : null }
}

/** When another version began to answer, the first time first. `rows`: of one model. */
export const changesOfVersions = (rows: readonly ModelVersionRow[]): Array<{ at: Date; version: string; before: string }> =>
  rows.toSorted((a, b) => a.firstAt.getTime() - b.firstAt.getTime()).flatMap(({ firstAt, version }, index, all) => (index === 0 ? [] : [{ at: firstAt, version, before: all[index - 1]!.version }]))

export const versionsIn = (rows: readonly ModelVersionRow[], { connection, model }: ModelPlace): VersionsOfModel | null => versionsOf(rows.filter((row) => row.connection === connection && row.model === model))
export const namesOfVersions = (versions: VersionsOfModel | null): string[] => (versions ? [versions.name, ...versions.others] : [])

/** Its maker can put another model behind the name of the settings. */
export interface CanMove {
  /** `name`: the maker has names that always mean the same model, and this is none of them. `deployment`: what stands behind it is a setting at its cloud. */
  by: 'name' | 'deployment'
  /** The name that stays with the model that answers now. Null: nobody knows one. */
  stays: string | null
}

/** They take the name that they say, and write that it stays (read on 2 January 2027): docs/agents/models.md#which-names-move-on. Of others, and of a program in front of several makers, nobody knows it here. */
const SAYS_WHAT_IT_TAKES: ReadonlySet<string> = new Set<MakerId>(['openai', 'google-gemini', 'mistral'])

/** Null: the name stays with its model, or nobody knows better. */
export function canMove(connection: ConnectionSettings, model: string, version: string | null): CanMove | null {
  const isOther = version !== null && !isOwnName(model, version)
  if (connection.kind === 'azure-openai') return isOther ? { by: 'deployment', stays: null } : null
  if (!isOther) return /(^|[-:@])latest$/i.test(model) ? { by: 'name', stays: null } : null
  const takesIt = connection.kind === 'anthropic' || SAYS_WHAT_IT_TAKES.has(makerFor(connection) ?? '')
  return { by: 'name', stays: takesIt ? version : null }
}
