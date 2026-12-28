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

const amountIn = ({ t, language }: Texts, { currency }: Pick<Limit, 'currency'>, value: string): string => (currency === null ? t('inbox.limit.times', { count: Number(value) }) : moneyIn(language, { value, currency }))

/** `At most EUR 5,000.00 a day, for each agent` */
export const limitText = (texts: Texts, limit: Limit): string =>
  texts.t('agents.limit', { max: amountIn(texts, limit, limit.max), window: texts.t(`inbox.limit.per.${limit.per}` as TextKey), scope: texts.t(`agents.limit.for.${limit.for}`) })

/** `EUR 499.50 of it is used.` Null for the limit of a case: each case has its own. */
export function usedText(texts: Texts, limit: Limit, workflows: ReadonlyArray<{ id: string; title: string }> = []): string | null {
  if (limit.used === null) return null
  const used = amountIn(texts, limit, limit.used)
  if (limit.for === 'person') return texts.t('agents.limit.used.person', { used })
  if (limit.workflow === null) return texts.t('agents.limit.used', { used })
  const { workflow } = limit
  return texts.t('agents.limit.used.workflow', { used, workflow: visible(workflows.find(({ id }) => id === workflow)?.title ?? workflow) })
}

/** What an agent may do with one of its tools, in full sentences made from the package. */
export function toolSentences(texts: Texts, { kind, title, connection, change, isForHelpers, isRefused }: Tool): string[] {
  const { t } = texts
  const name = visible(title)
  if (isRefused) return [t('agents.tool.refused', { tool: name })]
  const said: string[] = []
  if (kind === 'rule') said.push(t('agents.tool.rule', { tool: name }))
  else said.push(t(`agents.tool.${kind}`, { tool: name, connection: visible(connection ?? '') }))
  if (isForHelpers) said.push(t('agents.tool.helpers'))
  if (!change) return said
  said.push(change.undo ? t(`agents.tool.${change.effect}` as TextKey, { undo: visible(change.undo.title) }) : t('agents.tool.final'))
  const { approval } = change
  if (!approval) said.push(t('agents.tool.noApproval'))
  else {
    const who = t('agents.tool.approval.who', { count: approval.people, role: roleName(texts, approval.by) })
    said.push(approval.when === 'always' ? t('agents.tool.approval.always', { who }) : t('agents.tool.approval.when', { who }))
  }
  if (change.noLimit !== null) said.push(t('agents.tool.noLimit', { reason: visible(change.noLimit) }))
  return said
}

/** The action is held back for a person only then: the condition as the package has it. */
export const approvalCondition = ({ change }: Tool): string | null => (change?.approval && change.approval.when !== 'always' ? visible(change.approval.when) : null)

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

/** What the open door does not give to an agent of another kit, as docs/agents/open-door.md says it at length. */
export const NOT_GIVEN = ['agents.door.not.model', 'agents.door.not.steps', 'agents.door.not.why', 'agents.door.not.outside', 'agents.door.not.case', 'agents.door.not.tests'] as const satisfies readonly TextKey[]

export interface DoorWords {
  keys: string
  runs: string
  /** Calls came without a case id: what that means, for the person who has to tell the people with the other kit. */
  noCase: { title: string; more: string } | null
}

/** How an agent of another kit used the open door, in sentences. */
export function doorWords({ t }: Texts, door: NonNullable<AgentRow['door']>): DoorWords {
  return {
    keys: door.keys === 0 ? t('agents.door.keys.none') : t('agents.door.keys', { count: door.keys }),
    runs: door.runs === 0 ? t('agents.door.runs.none') : t('agents.door.runs', { count: door.runs }),
    noCase: door.runsWithoutCase === 0 ? null : { title: t('agents.door.noCase', { count: door.runsWithoutCase }), more: t('agents.door.noCase.more') },
  }
}

/** The line of the list for it: `3 new runs through the open door in 24 hours · 2 of them without a case`. */
export const doorLine = ({ t }: Texts, door: NonNullable<AgentRow['door']>): string =>
  t('agents.door.list', { count: door.runs }) + (door.runsWithoutCase > 0 ? ` · ${t('agents.door.list.noCase', { count: door.runsWithoutCase })}` : '')
