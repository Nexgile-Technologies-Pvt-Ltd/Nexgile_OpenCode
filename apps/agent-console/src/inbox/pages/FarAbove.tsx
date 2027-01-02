/** What of a request is far above the ones before it that got their yes. Whoever has said yes two hundred times does not see that by themselves. */
import { moneyIn } from '@nexgile/agent-spec/values'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

export interface FarAboveProps {
  view: Pick<Approval, 'farAbove' | 'amount'>
  times: Times
}

export function FarAbove({ view: { farAbove, amount }, times }: FarAboveProps) {
  const { t, language } = useTexts()
  const currency = amount?.currency ?? ''
  return farAbove.map(({ what, before, highest, half, since }) => {
    const size = (value: string): string | number => (what === 'amount' ? moneyIn(language, { value, currency }) : what === 'currency' ? visible(value) : Number(value))
    return (
      <Notice key={what} title={t(`inbox.far.${what}`, { currency: visible(currency) })}>
        <p>{t(`inbox.far.${what}.more`, { since: times.date(since), number: before, highest: size(highest), half: size(half ?? '') })}</p>
      </Notice>
    )
  })
}
