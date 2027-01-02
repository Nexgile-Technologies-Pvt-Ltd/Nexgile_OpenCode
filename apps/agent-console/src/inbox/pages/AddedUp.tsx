/** Why somebody is asked for a small one: small ones are added up, and with those that went out before without a yes it is a large one. */
import { moneyIn } from '@nexgile/agent-spec/values'
import { tagOf } from '../../runs/lengths.ts'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

export function AddedUp({ view: { inParts }, times }: { view: Pick<Approval, 'inParts'>; times: Times }) {
  const { t, language } = useTexts()
  if (inParts === null) return null
  const { before, currency, same } = inParts
  const size = (value: string): string => (currency === null ? new Intl.NumberFormat(tagOf(language), { maximumFractionDigits: 6 }).format(value as `${number}`) : moneyIn(language, { value, currency }))
  const over = size(inParts.over)
  const whom = new Intl.ListFormat(language).format(same.map(visible))
  return (
    <Notice title={t('inbox.parts')}>
      {before === null ? t('inbox.parts.unknown', { over }) : before.count === 0 || before.since === null ? t('inbox.parts.alone', { over }) : t('inbox.parts.before', { count: before.count, since: times.date(before.since), whom, sum: size(before.sum), over })}
    </Notice>
  )
}
