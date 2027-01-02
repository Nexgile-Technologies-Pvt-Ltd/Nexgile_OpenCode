import { nameOf, wayOf } from '@nexgile/agent-spec/values'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { longDayIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'

/** The cancellation came on 30 November, and it is booked for 2 December: whoever decides reads both days (docs/agents/came-in.md). */
export function CameInThen({ cameIn: { says, late, came }, fields }: { cameIn: NonNullable<Approval['cameIn']>; fields: Approval['inputFields'] }) {
  const { t, language } = useTexts()
  const day = (one: string): string => longDayIn(language, one)
  const quoted = (text: string): string => t('runs.quoted', { text: visible(text) })
  return (
    <Notice title={t(says.length > 0 ? 'inbox.far.came' : 'inbox.far.came.late')}>
      <p>{came.length === 0 ? t('inbox.far.came.hidden') : t('inbox.far.came.on', { days: new Intl.ListFormat(language).format(came.map(day)) })}</p>
      <ul className="my-1 list-disc ps-5">
        {says.map((one, at) => (
          <li key={at} className="break-words">
            {one.written === null ? t('inbox.far.came.field', { field: visible(nameOf(wayOf(one.path), fields)), day: day(one.day) }) : t('inbox.far.came.text', { text: quoted(one.written), day: day(one.day) })}
          </li>
        ))}
        {late.map((one) => <li key={one} className="break-words">{quoted(one)}</li>)}
      </ul>
      {says.length > 0 && <p>{t('inbox.far.came.counts')}</p>}
      {late.length > 0 && <p>{t('inbox.far.came.look')}</p>}
    </Notice>
  )
}
