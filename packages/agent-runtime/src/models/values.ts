/** Temperature and top-p (MDL-2): which values a call gets, and which of them its model does not take. */
import type { LeftOutValue, ModelRequest } from '../contracts/index.ts'
import type { ListedModel } from './price-list.ts'
import { type ConnectionKind, type ModelChoice, mostTemperature } from './settings.ts'

export interface ModelValues {
  temperature?: number
  topP?: number
}

/** What the agent asks for, as near as the area allows it, and else what the settings of the role say. */
export function valuesOf({ temperature, topP, agentsMaySet }: Pick<ModelChoice, 'temperature' | 'topP' | 'agentsMaySet'>, kind: ConnectionKind, asked: Pick<ModelRequest, 'temperature' | 'topP'> = {}): ModelValues {
  const within = (value: number | undefined, range: { from: number; to: number } | undefined): number | undefined => (value === undefined || !range ? value : Math.min(Math.max(value, range.from), range.to))
  const free = within(asked.temperature, agentsMaySet?.temperature) ?? temperature
  const from = within(asked.topP, agentsMaySet?.topP) ?? topP
  return { ...(free !== undefined && { temperature: Math.min(free, mostTemperature(kind)) }), ...(from !== undefined && { topP: from }) }
}

/** What this model does not take, as far as that is known without asking its vendor. */
export function knownLeftOut(kind: ConnectionKind, { model, thinking }: Pick<ModelChoice, 'model' | 'thinking'>, listed: Pick<ListedModel, 'compat'> | null): LeftOutValue[] {
  const compat = listed?.compat as { supportsTemperature?: boolean; supportsMidConvoEffort?: boolean } | undefined
  const isClaude = kind === 'anthropic' || (kind === 'amazon-bedrock' && /anthropic|claude/i.test(model))
  // Claude takes neither while it thinks, and its newer models never do
  return isClaude && (thinking !== 'off' || compat?.supportsTemperature === false || compat?.supportsMidConvoEffort === true) ? ['temperature', 'top_p'] : []
}

export const without = (values: ModelValues, leftOut: readonly LeftOutValue[]): ModelValues => ({
  ...(values.temperature !== undefined && !leftOut.includes('temperature') && { temperature: values.temperature }),
  ...(values.topP !== undefined && !leftOut.includes('top_p') && { topP: values.topP }),
})

/** Those of the values that somebody asked for and that are left out. */
export const leftOutOf = ({ temperature, topP }: ModelValues, leftOut: readonly LeftOutValue[]): LeftOutValue[] => [
  ...(temperature !== undefined && leftOut.includes('temperature') ? (['temperature'] as const) : []),
  ...(topP !== undefined && leftOut.includes('top_p') ? (['top_p'] as const) : []),
]

/**
 * What a vendor that refuses a request says it does not take. Some take one of the two and not both together, and then name both: top-p goes first,
 * because the vendors say that the temperature is the one to change.
 */
export function refusedValue(said: string, { temperature, topP }: ModelValues): LeftOutValue | null {
  if (topP !== undefined && /top[_ -]?p\b/i.test(said)) return 'top_p'
  return temperature !== undefined && /temperature/i.test(said) ? 'temperature' : null
}
