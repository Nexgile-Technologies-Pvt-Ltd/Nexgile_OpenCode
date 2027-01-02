/** What the card of an approval and that of a question share: who is asked, who has answered, and the way to the inbox. */
import { useEffect, useRef } from 'react'
import { GoesOut } from '../../inbox/pages/GoesOut.tsx'
import { Until } from '../../inbox/pages/parts.tsx'
import { Counts } from '../../inbox/pages/UntilItCounts.tsx'
import type { Times } from '../../runs/times.ts'
import { areaPath } from '../../state/address.ts'
import { useNow, useTexts, type Shown } from '../../state/console.tsx'
import { Link } from '../../ui/Link.tsx'
import { visible } from '../../ui/outside.ts'
import type { Part } from '../talk.ts'
import { whomInWords } from '../words.ts'
import type { TalkPlace } from './Card.tsx'

export interface CardProps<Kind extends 'approval' | 'question'> {
  place: TalkPlace
  asked: Part<Kind>
  times: Times
}

/** That somebody else decides, and that nobody has to wait for them here. */
export function Asked({ place, asked, times }: CardProps<'approval' | 'question'>) {
  const texts = useTexts()
  const { t } = texts
  const now = useNow()
  if (asked.state !== 'open') return <Said asked={asked} times={times} />
  if (asked.kind === 'approval' && (asked.goesAt || asked.countsAt))
    return (
      <div className="space-y-1 text-label">
        <p>
          {asked.countsAt ? <Counts at={asked.countsAt} /> : <GoesOut at={asked.goesAt!} times={times} now={now} />}
        </p>
        <Said asked={asked} times={times} />
        <ToInbox place={place} asked={asked} />
      </div>
    )
  return (
    <div className="space-y-1 text-label">
      <p className="break-words">{t(asked.kind === 'approval' ? 'chat.card.others' : 'chat.card.others.question', { who: whomInWords(texts, asked) })}</p>
      {asked.isUnreached && <p className="break-words">{t('chat.card.unreached')}</p>}
      <p className="text-secondary">
        <Until until={asked.until} times={times} now={now} />
      </p>
      <Said asked={asked} times={times} />
      <ToInbox place={place} asked={asked} />
    </div>
  )
}

/** Who has said yes or no, for whoever sees nothing more of it. */
function Said({ asked, times }: Pick<CardProps<'approval' | 'question'>, 'asked' | 'times'>) {
  const { t } = useTexts()
  const lines = asked.kind === 'approval' ? asked.decisions.map(({ person, answer, at }) => ({ words: t(answer === 'yes' ? 'inbox.said.yes' : 'inbox.said.no', { who: visible(person) }), at })) : asked.answeredBy === null || asked.endedAt === null ? [] : [{ words: t('inbox.question.answered', { who: visible(asked.answeredBy) }), at: asked.endedAt }]
  return lines.map(({ words, at }, index) => (
    <p key={index} className="text-label break-words">
      {words} <span className="text-secondary">{times.moment(at)}</span>
    </p>
  ))
}

export function ToInbox({ place, asked }: Pick<CardProps<'approval' | 'question'>, 'place' | 'asked'>) {
  const { t } = useTexts()
  if (asked.you?.sees !== 'shown') return null
  return (
    <p className="text-label">
      <Link to={areaPath(place.area.id, 'inbox', asked.id)} className="underline underline-offset-2">
        {t('chat.card.inbox')}
      </Link>
    </p>
  )
}

/** Reads it again as soon as the conversation has heard something new of it. */
export function useNews(known: Pick<Shown<unknown>, 'refresh'>, asked: unknown): void {
  const news = JSON.stringify(asked)
  const last = useRef(news)
  useEffect(() => {
    if (last.current === news) return
    last.current = news
    void known.refresh()
  }, [news])
}
