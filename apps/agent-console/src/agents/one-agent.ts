/** What the page of one agent and its line in the list say: its limits, its tools and its open door. The pages about cases get along without it. */
import { moneyIn } from '@nexgile/agent-spec/values'
import type { TextKey, Texts } from '../i18n/index.ts'
import { lengthIn, tagOf } from '../runs/lengths.ts'
import { roleName } from '../ui/role-name.ts'
import { inQuotes } from '../ui/in-quotes.ts'
import { visible } from '../ui/outside.ts'
import type { AgentRow, Limit, Tool } from './words.ts'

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
export function toolSentences(texts: Texts, { kind, title, connection, also, change, isForHelpers, isRefused }: Tool): string[] {
  const { t } = texts
  const name = visible(title)
  if (isRefused) return [t('agents.tool.refused', { tool: name })]
  const said: string[] = []
  if (kind === 'rule') said.push(t('agents.tool.rule', { tool: name }))
  else if (also.length > 0) said.push(t('agents.tool.read.several', { tool: name, connections: inQuotes(texts, [connection ?? '', ...also.map((one) => one.connection)].map(visible)) }))
  else said.push(t(`agents.tool.${kind}`, { tool: name, connection: visible(connection ?? '') }))
  if (isForHelpers) said.push(t('agents.tool.helpers'))
  if (!change) return said
  said.push(change.undo ? t(`agents.tool.${change.effect}` as TextKey, { undo: visible(change.undo.title) }) : t('agents.tool.final'))
  const { approval } = change
  if (!approval) said.push(t('agents.tool.noApproval'))
  else {
    const who = t('agents.tool.approval.who', { count: approval.people, role: roleName(texts, approval.by) })
    said.push(approval.when === 'always' ? t('agents.tool.approval.always', { who }) : t('agents.tool.approval.when', { who }))
    if (approval.inParts) said.push(partsSentence(texts, approval.inParts))
    if (approval.asBefore) said.push(...placeSentences(texts, approval.asBefore))
    if (approval.neverBy.length > 0) said.push(t('agents.tool.approval.never', { who: listOf(texts.language, approval.neverBy.map((one) => neverWords(texts, one))) }))
  }
  if (change.noLimit !== null) said.push(t('agents.tool.noLimit', { reason: visible(change.noLimit) }))
  return said
}

/** An address stands there as it is, and of a value of the case the name of its field. */
function neverWords(texts: Texts, template: string): string {
  const field = /^\$\{input\.([^}]+)\}$/.exec(template)?.[1]
  return field === undefined ? visible(template) : texts.t('agents.tool.approval.field', { field: inQuotes(texts, [visible(field)]) })
}

const fieldName = (template: string): string => /^\$\{input\.([^}]+)\}$/.exec(template)?.[1] ?? template

function placeSentences({ t, language }: Texts, { to, for: whose, withinMs, asksFirst }: NonNullable<NonNullable<NonNullable<Tool['change']>['approval']>['asBefore']>): string[] {
  const list = (all: readonly string[]): string => listOf(language, all.map((one) => visible(fieldName(one))))
  return [t('agents.tool.approval.place', { to: list(to), same: list(whose), time: lengthIn(language, withinMs) }), ...(asksFirst ? [] : [t('agents.tool.approval.place.first')])]
}

function partsSentence({ t, language }: Texts, { over, currency, withinMs, same }: NonNullable<NonNullable<NonNullable<Tool['change']>['approval']>['inParts']>): string {
  const size = currency === null ? new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: 6 }).format(over as `${number}`) : moneyIn(language, { value: over, currency })
  return t('agents.tool.approval.parts', { over: size, time: lengthIn(language, withinMs), same: listOf(language, same.map(fieldName)) })
}

/** The action is held back for a person only then: the condition as the package has it. */
export const approvalCondition = ({ change }: Tool): string | null => (change?.approval && change.approval.when !== 'always' ? visible(change.approval.when) : null)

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

/** Names out of a package in one sentence: `Name, address and phone`. */
export const listOf = (language: Texts['language'], names: readonly string[]): string => new Intl.ListFormat(language).format(names.map((name) => visible(name)))

/** One business object with its personal fields: `“Customer”: name and address`. */
export const personalFields = ({ t, language }: Texts, { title, fields }: AgentRow['personal'][number]): string => t('agents.personal.fields', { object: visible(title), fields: listOf(language, fields) })
