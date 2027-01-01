import type { ActionDescription } from '@nexgile/agent-connectors/schema'
import { useTexts } from '../state/console.tsx'
import { Pill } from '../ui/Pill.tsx'

/** Whether an action only reads, changes something, or asks a person each time. */
export function EffectPill({ one: { changes, asks_first: asks = [] } }: { one: ActionDescription }) {
  const { t } = useTexts()
  if (!changes) return <Pill tone="good">{t('connections.actions.reads')}</Pill>
  const isAlways = asks.some(({ when }) => when === undefined)
  return <Pill tone={isAlways ? 'bad' : 'info'}>{t(isAlways ? 'connections.actions.first' : 'connections.actions.changes')}</Pill>
}
