/**
 * "Good news, your lamp is on its way", and at the order stands that it is packed. Whoever decides reads the sentence, what the record says, when it was read, and where
 * they can look (docs/agents/how-it-stands.md).
 */
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'

type Stands = NonNullable<Approval['standsOtherwise']>
type Kind = Stands['all'][number]['kind']

/** What somebody asks when they want to know how it really stands. */
const ABOUT = {
  on_its_way: 'delivery', sent: 'delivery', delivered: 'delivery', not_sent: 'delivery', paid: 'money', unpaid: 'money', refunded: 'refund', came_back: 'return', not_back: 'return',
  ended: 'contract', running: 'contract', approved: 'decision', refused: 'decision', in_review: 'decision', in_stock: 'stock', sold_out: 'stock',
} as const satisfies Record<Kind, string>

export function StandsOtherwise({ stands: { all, more }, mayChange, isOpen, times }: { stands: Stands; mayChange: boolean; isOpen: boolean; times: Times }) {
  const { t } = useTexts()
  const looks = [...new Set(all.map(({ kind }) => ABOUT[kind]))]
  return (
    <Notice title={t('inbox.far.stands')}>
      {all.map(({ written, field, value, readAt }) => (
        <div key={written}>
          <blockquote className="my-1 border-s-2 border-strong ps-3 break-words"><bdi>{visible(written)}</bdi></blockquote>
          <p className="break-words">
            {field === null ? t('inbox.far.stands.hidden') : <>{t('inbox.far.stands.record')} <bdi className="font-medium">{visible(field)}: {value === null || value === '' ? t('inbox.far.theySay.empty') : visible(value)}</bdi></>}
            {readAt !== null && ` ${t('inbox.far.stands.read', { at: times.moment(readAt) })}`}
          </p>
        </div>
      ))}
      {more > 0 && <p>{t('inbox.far.promised.more', { count: more })}</p>}
      {isOpen && looks.map((one) => <p key={one}>{t(`inbox.far.stands.look.${one}`)}</p>)}
      {isOpen && <p>{t(mayChange ? 'inbox.far.stands.yes.agent' : 'inbox.far.stands.yes.step')}</p>}
    </Notice>
  )
}
