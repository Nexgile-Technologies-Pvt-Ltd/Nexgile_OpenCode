/**
 * What of a request somebody does not see by themselves: that nothing proves who has sent the email behind it, and what of it is far above the ones before it
 * that got their yes.
 */
import { moneyIn } from '@nexgile/agent-spec/values'
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

export interface FarAboveProps {
  view: Pick<Approval, 'farAbove' | 'amount' | 'mailSender'>
  times: Times
}

export function FarAbove({ view: { farAbove, amount, mailSender }, times }: FarAboveProps) {
  const { t, language } = useTexts()
  const currency = amount?.currency ?? ''
  const far = farAbove.map(({ what, before, highest, half, since }) => {
    const size = (value: string): string | number => (what === 'amount' ? moneyIn(language, { value, currency }) : what === 'currency' ? visible(value) : Number(value))
    return (
      <Notice key={what} title={t(`inbox.far.${what}`, { currency: visible(currency) })}>
        <p>{t(`inbox.far.${what}.more`, { since: times.date(since), number: before, highest: size(highest), half: size(half ?? '') })}</p>
      </Notice>
    )
  })
  return (
    <>
      {mailSender !== null && (
        <Notice title={t(`inbox.far.mail.${mailSender}`)}>
          <p>{t(`inbox.far.mail.${mailSender}.more`)}</p>
        </Notice>
      )}
      {far}
    </>
  )
}
