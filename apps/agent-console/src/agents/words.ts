/** What the pages about agents say, in the words of the reader. Names of packages stand in them as the package has them. */
import { moneyIn } from '@nexgile/agent-spec/values'
import type { Answer } from '../api/client.ts'
import type { TextKey, Texts } from '../i18n/index.ts'
import { roleName } from '../inbox/words.ts'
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

/** `USD 0.018`: up to four places, because one call often costs less than a cent, and more for an amount that would be nothing with four. */
export const dollarsIn = (language: Texts['language'], usd: string): string =>
  new Intl.NumberFormat(language === 'en' ? 'en-GB' : 'de-DE', { style: 'currency', currency: 'USD', currencyDisplay: 'code', minimumFractionDigits: 2, maximumFractionDigits: Number(usd) > 0 && Number(usd) < 0.0001 ? 6 : 4 }).format(Number(usd))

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
export function stopCommand(area: string, { covers, id }: Pick<StopTarget, 'covers' | 'id'>, { form, allowsReserve, reason }: { form: OpenStop['form']; allowsReserve: boolean; reason: string }): string {
  return ['bun run apps/agent-runtime/src/main.ts stops set', `--area ${quoted(area)}`, id === null ? '' : `--${covers} ${quoted(id)}`, `--form ${form}`, allowsReserve ? '--allows-reserve' : '', `--reason=${quoted(reason)}`].filter((part) => part !== '').join(' ')
}

/** What a stop that holds covers: `the agent “refund-booker”`. */
export const coveredBy = ({ t }: Texts, { covers, id }: Pick<OpenStop, 'covers' | 'id'>, names: ReadonlyMap<string, string> = new Map()): string =>
  t(`agents.stop.covers.${covers}`, { name: visible(names.get(`${covers}:${id}`) ?? id ?? '') })

/** The actions that were at a business system in the moment of the stop, and what became of them. Null: there was none. */
export function actionsText({ t }: Texts, actions: OpenStop['actions']): { summary: string; ends: string[]; isRunning: boolean } | null {
  if (actions === null) return null
  const { running, done, failed, unknown } = actions
  const all = running + done + failed + unknown
  if (all === 0) return { summary: t('agents.stop.actions.none'), ends: [], isRunning: false }
  const ends = ([['running', running], ['done', done], ['failed', failed], ['unknown', unknown]] as const).filter(([, count]) => count > 0).map(([end, count]) => t(`agents.stop.actions.${end}`, { count }))
  return { summary: t('agents.stop.actions', { count: all }), ends, isRunning: running > 0 }
}
