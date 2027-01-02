/** Why somebody is asked although it is small: it goes to another bank account, address or mailbox than before (docs/agents/approvals.md#another-bank-account-than-before). */
import type { Times } from '../../runs/times.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import type { Approval } from '../words.ts'
import { OutsideText } from './Values.tsx'

export function Elsewhere({ view: { elsewhere, state }, times }: { view: Pick<Approval, 'elsewhere'> & { state: string }; times: Times }) {
  const { t, language } = useTexts()
  if (elsewhere === null) return null
  const { kind, count, since, last, to, was, isHidden } = elsewhere
  const whom = new Intl.ListFormat(language).format(elsewhere.for.map(visible))
  const places = [...(was === null ? [] : [[t('inbox.elsewhere.was'), was] as const]), ...(to.length === 0 ? [] : [[t('inbox.elsewhere.now'), to] as const])]
  return (
    <Notice title={kind === 'another' ? t('inbox.elsewhere') : kind === 'first' ? t('inbox.elsewhere.first', { whom }) : t('inbox.elsewhere.unknown')}>
      <p className="break-words">
        {kind === 'unknown' ? t('inbox.elsewhere.unknown.more') : kind === 'first' || since === null || last === null ? t('inbox.elsewhere.first.more') : t('inbox.elsewhere.before', { count, whom, since: times.date(since), last: times.date(last) })}
      </p>
      {places.length > 0 && (
        <dl className="my-2 grid gap-x-4 gap-y-1 sm:grid-cols-[auto_minmax(0,1fr)]">
          {places.map(([title, values]) => (
            <div key={title} className="contents">
              <dt className="text-secondary">{title}</dt>
              <dd className="font-medium break-words tabular-nums">
                {values.map((value, index) => (
                  <bdi key={index} className="block"><OutsideText text={value} /></bdi>
                ))}
              </dd>
            </div>
          ))}
        </dl>
      )}
      {isHidden && <p>{t('inbox.elsewhere.hidden')}</p>}
      {state === 'open' && <p>{t('inbox.elsewhere.ask')}{kind !== 'unknown' && ` ${t('inbox.elsewhere.after')}`}</p>}
    </Notice>
  )
}
