/** Before the first message of a conversation: which of several connections of the area all its answers work with. */
import { useTexts } from '../../state/console.tsx'
import { ChooseConnections, type ChooseConnectionsProps } from './ChooseConnections.tsx'

export function ChooseForTalk({ isMissing, ...props }: Omit<ChooseConnectionsProps, 'hint' | 'problems'> & { /** The names for which nobody has chosen, once somebody wanted to send. */ isMissing: ReadonlySet<string> }) {
  const { t } = useTexts()
  return <ChooseConnections {...props} hint={t('choices.talk.hint')} problems={new Map([...isMissing].map((name) => [name, t('choices.talk.missing')]))} />
}
