/**
 * Where an answer comes from (ACR-6, docs/cloud/data-questions.md): each source with its time and its rows, and which rows of one have no partner in another. What is missing from the number in a
 * greater part stands beside the number itself (`Missing`), and here for the rest. A program counted all of it, and the words say it without any colour.
 */
import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ListOrdered, TriangleAlert } from 'lucide-react'
import type { AnswerCard } from '@nexgile/shared/databases/answer'
import { type AnswerMissing, behindWords, fromWords, isBeside, keysWords, type MissingWords, missingWords, notCountedInWords } from '@nexgile/shared/databases/missing'
import { isBesideNote, noteInWords } from '@nexgile/shared/databases/answer-notes'
import { useToday } from '../../lib/each-minute'
import { cn } from '../../lib/utils'
import { DataAnswerWorkedOutContext } from './actions'
import { dayOf, isToday, timeOfDay } from './answer-format'

/** One sentence after the other, in the language of the app. */
function useSaying(): (...words: ReadonlyArray<MissingWords | null>) => string {
  const { t } = useTranslation()
  return (...words) => words.flatMap((one) => (one === null ? [] : [t(one.key, one.values)])).join(' ')
}

/** `says`: what else has to be read together with the number. */
export function Missing({ missing, says = [], isTinted = false }: { missing: readonly AnswerMissing[]; says?: readonly string[]; isTinted?: boolean }) {
  const { t, i18n } = useTranslation()
  const language = i18n.resolvedLanguage ?? i18n.language
  const say = useSaying()
  const line = (words: string) => <><TriangleAlert aria-hidden className="mt-0.5 size-3.5 shrink-0" /><span dir="auto" className="min-w-0 wrap-anywhere">{words}</span></>
  return (
    <ul role="list" className={cn('!m-0 flex min-w-0 list-none flex-col gap-1 p-0', isTinted && 'rounded-md bg-info-tint px-3 py-2')} data-answer-missing={isTinted ? 'beside' : 'below'}>
      {missing.map((one) => (
        <li key={`${one.in} ${one.of} ${one.partnerIn} ${one.partner}`} className="flex min-w-0 items-start gap-1.5 !ps-0 text-label text-info" data-missing={one.without}>
          {line(say(missingWords(one, language), keysWords(one, language)))}
        </li>
      ))}
      {says.map((note) => <li key={note} className="flex min-w-0 items-start gap-1.5 !ps-0 text-label text-info" data-answer-says="beside">{line(noteInWords(note, language, t))}</li>)}
    </ul>
  )
}

export function WhereFrom({ card: { from = [], missing = [], notCounted = [], says: notes = [], across } }: { card: Pick<AnswerCard, 'from' | 'missing' | 'notCounted' | 'says' | 'across'> }) {
  useToday()
  const { t, i18n } = useTranslation()
  const say = useSaying()
  const worked = React.useContext(DataAnswerWorkedOutContext)
  const id = React.useId()
  const few = missing.filter((one) => !isBeside(one))
  const says = notes.filter((note) => !isBesideNote(note))
  const button = across && worked && (
    <button type="button" aria-expanded={worked.isShown?.(across.id)} onClick={() => worked.show(across.id)} data-worked-out-of={across.id} data-print-hide="" className="motion-press inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border bg-raised px-2.5 text-label-sm font-medium text-foreground hover:bg-fill-hover pointer-coarse:min-h-11 in-data-compact:min-h-11 [&_svg]:size-3.5">
      <ListOrdered aria-hidden />{t('dataAnswer.workedOut')}
    </button>
  )
  // one of before has no sources, and only how it was worked out
  if (from.length === 0 && few.length === 0 && notCounted.length === 0 && says.length === 0) return button ? <div>{button}</div> : null
  const language = i18n.resolvedLanguage ?? i18n.language
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5 rounded-md border border-subtle bg-sunken px-3 py-2.5" data-answer-from={from.length}>
      <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-1.5">
        <div id={id} className="text-label font-semibold">{t('dataAnswer.from.title')}</div>
        {button}
      </div>
      {from.length > 0 && (
        <ul role="list" className="!m-0 grid min-w-0 list-none grid-cols-1 gap-x-6 gap-y-1 p-0 text-label @sm:grid-cols-[fit-content(45%)_minmax(0,1fr)]">
          {[...Map.groupBy(from, (one) => JSON.stringify([one.source, timeOfDay(one.at, language, t)]))].map(([key, all]) => (
            <li key={key} className="grid min-w-0 grid-cols-subgrid !ps-0 @sm:col-span-2" data-source-of-answer={all[0]!.source}>
              <span className="min-w-0 wrap-anywhere"><bdi>{all[0]!.source}</bdi>, <time dateTime={all[0]!.at} title={isToday(all[0]!.at) ? dayOf(all[0]!.at, language) : undefined}>{timeOfDay(all[0]!.at, language, t)}</time></span>
              <span className="flex min-w-0 flex-col gap-0.5 text-secondary">{all.map((one) => <span key={one.about} className="min-w-0 wrap-anywhere">{say(fromWords(one, language), behindWords(one, language))}</span>)}</span>
            </li>
          ))}
        </ul>
      )}
      {few.length > 0 && <Missing missing={few} />}
      {notCountedInWords(notCounted, language, t).map((one) => <p key={one.why} dir="auto" className="m-0 text-label-sm text-secondary wrap-anywhere" data-not-counted={one.why}>{one.says}</p>)}
      {says.map((note) => <p key={note} dir="auto" className="m-0 text-label-sm text-secondary wrap-anywhere" data-answer-says="">{noteInWords(note, language, t)}</p>)}
    </section>
  )
}
