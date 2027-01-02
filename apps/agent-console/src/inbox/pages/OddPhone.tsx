/** What is odd about a telephone number (docs/agents/telephone-numbers.md): in a row of digits nobody sees that the country in front is the wrong one. */
import { countryIn } from '@nexgile/agent-spec/content'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

type Unread = Approval['unread'][number]
export type OddPhoneProps = Omit<Unread, 'phone'> & { phone: NonNullable<Unread['phone']>; field: string }

export function OddPhone({ address, near, phone: { is, country, read }, field }: OddPhoneProps) {
  const { t, language } = useTexts()
  const those = new Intl.ListFormat(language, { type: 'disjunction' }).format(near.map(visible))
  const about = { address: visible(address), country: countryIn(language, country), near: those, read: visible(read ?? '') }
  return (
    <Notice title={t(`inbox.far.phone.${is}`, { field })}>
      <p className="break-words">
        {is === 'nowhere' && near.length > 0 ? t('inbox.far.phone.near', about) : t(`inbox.far.phone.${is}.more`, about)}
        {is !== 'nowhere' && near.length > 0 && ` ${t('inbox.far.phone.meant', about)}`}
      </p>
    </Notice>
  )
}
