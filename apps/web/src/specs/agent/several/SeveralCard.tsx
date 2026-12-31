/**
 * NXT-2: over an answer that several models give together: which step it is at and how far, what it cost so far, and **Stop**. When it is over: how
 * many answered and judged, what it cost beside what was named before, who is missing, and the way to its page, where the single answers are.
 */
import { useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CirclePause, TriangleAlert, Users } from 'lucide-react'
import type { AgentChatMessage, SeveralAnswersLine } from '@nexgile/platform-client'
import { DangerButton, SECONDARY_BUTTON_CLASS } from '../../../pages/page-parts'
import { ShellLink } from '../../components/parts'
import { severalAnswersPath } from '../../paths'
import type { ChatPlace } from '../chat/answer'
import { GoesOn } from '../chat/TodoCard'
import { costSaid, farWords, isOver, shortNote, stepWords, titleWords } from './model'

const Mark = ({ line }: { line: SeveralAnswersLine }) => {
  if (!isOver(line)) return <GoesOn />
  if (line.state === 'failed') return <TriangleAlert aria-hidden="true" className="size-4 shrink-0 text-destructive" />
  if (line.state === 'stopped') return <CirclePause aria-hidden="true" className="size-4 shrink-0 text-info" />
  return <Users aria-hidden="true" className="size-4 shrink-0 text-accent" />
}

export function SeveralCard({ line, place, locale, busy, onStop, onFollow }: { line: SeveralAnswersLine; place: ChatPlace | null; locale: string; busy: boolean; onStop?: (() => void) | undefined; onFollow?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const id = useId()
  const over = isOver(line)
  const far = farWords(line, t)
  const cost = costSaid(line, t, locale)
  const note = shortNote(line, t)
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-raised px-3 py-2 text-label-sm" data-several-card={line.state} data-several-step={over ? undefined : line.step}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <span className="flex h-[1.5em] shrink-0 items-center"><Mark line={line} /></span>
        <h3 id={`${id}-title`} className="min-w-0 grow font-semibold wrap-anywhere">{over ? titleWords(line, t) : stepWords(line, t)}</h3>
        {!over && onStop && (
          <DangerButton className="h-7 px-2 text-label-sm pointer-coarse:min-h-11" disabled={busy} onClick={onStop} data-several-stop="">{t('specs.severalAnswers.stop')}</DangerButton>
        )}
      </div>
      {(far || cost) && (
        <p className="tabular-nums text-foreground/80" data-several-far="">{[far, cost].filter(Boolean).join(' · ')}</p>
      )}
      {note && <p className="wrap-anywhere" data-several-note="">{note}</p>}
      {place && (
        <ShellLink href={severalAnswersPath(place.orgSlug, place.projectKey, line.id)} className={`${SECONDARY_BUTTON_CLASS} h-7 self-start px-2 text-label-sm pointer-coarse:min-h-11`} onClick={(event) => !event.defaultPrevented && event.button === 0 && !event.ctrlKey && !event.metaKey && !event.shiftKey && onFollow?.()} data-several-open="">
          {t('specs.severalAnswers.open')}
        </ShellLink>
      )}
    </section>
  )
}

/** For a screen reader: each step once, when it begins. Empty while no such answer is written; its end is said as that of every answer. */
export function useSeveralWords(messages: readonly AgentChatMessage[]): string {
  const { t } = useTranslation()
  const line = messages.findLast((m) => m.status === 'streaming')?.several
  const words = line && !isOver(line) ? stepWords(line, t) : ''
  const [said, setSaid] = useState('')
  // a region is read when it changes, so not with what stood there when the chat was opened
  useEffect(() => setSaid(words), [words])
  return said
}
