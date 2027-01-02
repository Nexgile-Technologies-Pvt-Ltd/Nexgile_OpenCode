import { onWeb } from '../../chat/source-place.ts'
import { useTexts } from '../../state/console.tsx'
import { Notice } from '../../ui/Notice.tsx'
import { visible } from '../../ui/outside.ts'
import { longDayIn } from '../../ui/time.ts'
import type { Approval } from '../words.ts'

/** New terms hold from 1 January, and the order is of December: whoever decides reads both days (docs/agents/which-day-counts.md). */
export function HoldsThen({ otherDay: { says, documents, of, askedOn } }: { otherDay: NonNullable<Approval['otherDay']> }) {
  const { t, language } = useTexts()
  const day = (one: string | null): string => (one === null ? '' : longDayIn(language, one))
  const list = new Intl.ListFormat(language).format(says.map((one) => t('runs.quoted', { text: visible(one) })))
  return (
    <Notice title={t('inbox.far.terms')}>
      <p>{of === null ? t('inbox.far.terms.nobody', { day: day(askedOn) }) : of.day === null ? t('inbox.far.terms.hidden') : t(`inbox.far.terms.of.${of.kind}`, { day: day(of.day) })}</p>
      <ul className="my-1 list-disc ps-5">
        {documents.map(({ title, address, from, until }, at) => (
          <li key={at} className="break-words">
            <Title title={title === null ? t('inbox.far.terms.theirs') : visible(title)} web={address === null ? null : onWeb(address)} />, {t(`inbox.far.terms.${from === null ? 'until' : until === null ? 'from' : 'between'}`, { from: day(from), until: day(until) })}
          </li>
        ))}
      </ul>
      <p className="break-words">{says.length === 0 ? t('inbox.far.terms.all') : t('inbox.far.terms.says', { count: says.length, says: list })}</p>
    </Notice>
  )
}

const Title = ({ title, web }: { title: string; web: URL | null }) =>
  web === null ? <bdi className="font-medium">{title}</bdi> : <a href={web.href} target="_blank" rel="noreferrer" className="font-medium underline underline-offset-2"><bdi>{title}</bdi></a>
