/** What the pages about agents say, in the words of the reader. Names of packages stand in them as the package has them. */
import { moneyIn } from '@nexgile/agent-spec/values'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { roleName } from '../ui/role-name.ts'
import type { Tone } from '../runs/sentence.ts'
import { visible } from '../ui/outside.ts'

export type AgentRow = Answer<'agents.list'>['agents'][number]
export type Agent = Answer<'agents.get'>['agent']
export type Tool = Agent['tools'][number]
export type Limit = NonNullable<Tool['change']>['limits'][number]
export type Problem = AgentRow['problems'][number]
export type OpenStop = Answer<'stops.list'>['stops'][number]
export type Covers = OpenStop['covers']

export const STATE_TONES: Record<AgentRow['state'], Tone> = { active: 'good', partly_stopped: 'waiting', stopped: 'bad' }

export { dollarsIn } from '../ui/dollars.ts'

// --- Stops ------------------------------------------------------------------------------------------------------------------------------------

export interface StopTarget {
  covers: Exclude<Covers, 'runtime'>
  /** Null for the area. */
  id: string | null
  /** As a person knows it: `the agent “Books refunds”`. */
  name: string
  /** Open runs that wait or end at once. Null: nobody knows it before. */
  openRuns: number | null
}

/** A tool, a connection and a model are no runs, so there is nothing to end. */
export const canEnd = ({ covers }: Pick<StopTarget, 'covers'>): boolean => !['tool', 'connection', 'model'].includes(covers)

/** What happens to the runs that are open, before the person confirms it. */
export function effectOf({ t }: Texts, { covers, openRuns }: StopTarget, form: OpenStop['form']): string {
  if (covers === 'tool' || covers === 'connection' || covers === 'model') return t(`agents.stop.effect.${covers}`)
  if (covers === 'run') return t(`agents.stop.effect.run.${form}`)
  if (covers === 'agent') return t(`agents.stop.effect.agent.${form}`, { count: openRuns ?? 0 })
  return openRuns === null ? t(`agents.stop.effect.runs.${form}`) : t(`agents.stop.effect.count.${form}`, { count: openRuns })
}

/** In single quotes nothing has a meaning for the shell, except the quote itself. */
const quoted = (text: string): string => `'${text.replaceAll("'", `'\\''`)}'`

/** The same stop on the server, for when the Runtime does not answer (docs/agents/stops.md). */
export function stopCommand(area: string, { covers, id }: Pick<StopTarget, 'covers' | 'id'>, { form, allowsReserve, until = null, reason }: { form: OpenStop['form']; allowsReserve: boolean; until?: string | null; reason: string }): string {
  return ['bun run apps/agent-runtime/src/main.ts stops set', `--area ${quoted(area)}`, id === null ? '' : `--${covers} ${quoted(id)}`, `--form ${form}`, allowsReserve ? '--allows-reserve' : '', until === null ? '' : `--until ${until}`, `--reason=${quoted(reason)}`].filter((part) => part !== '').join(' ')
}

/** The stop of a run for whose case something else came. It always has the same reason, so the Console says it in the language of the reader. */
export const UNTIL_READ = 'server:came-again'
/** The Runtime set these itself: nobody has such a name, and no login on the server. */
const BY_ITSELF: ReadonlySet<string> = new Set([UNTIL_READ, 'server:identities', 'server:rounds', 'server:settings'])
/** Whether the Runtime stopped it by itself. Its reason says why. */
export const isByItself = (by: string): boolean => BY_ITSELF.has(by)

/** What a stop that holds covers: `the agent “refund-booker”`. */
export const coveredBy = ({ t }: Texts, { covers, id, release }: Pick<OpenStop, 'covers' | 'id'> & Partial<Pick<OpenStop, 'release'>>, names: ReadonlyMap<string, string> = new Map()): string =>
  t(`agents.stop.covers.${covers}`, { name: visible(names.get(`${covers}:${id}`) ?? (release ? `${release.package} ${release.version}` : id) ?? '') })
