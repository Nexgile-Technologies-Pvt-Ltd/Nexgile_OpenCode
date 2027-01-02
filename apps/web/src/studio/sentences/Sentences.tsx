/**
 * An answer, sentence by sentence (SAF-5): behind each one the source that says it, or that none does. A press opens what stands there. The page that tries a
 * text shows it, and a step of a try.
 */
import { Fragment, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { lackingLine, type ShownPiece } from './words'

const PILL = 'mx-0.5 inline-flex max-w-full min-h-6 items-center gap-1 rounded-xl px-2 align-baseline text-start text-label-sm leading-tight font-medium underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11'
const PILLS = { held: 'bg-success-tint text-success', none: 'bg-info-tint text-info', unknown: 'bg-fill-selected text-secondary' } as const
const LOOK = { held: 'bg-success-tint', none: 'bg-info-tint', unknown: 'bg-fill-selected', nothing: '' } as const
/** A long text has more sentences than a browser draws at once. */
const FIRST = 300

/** How many have a source, behind a title. */
export function SentencesCount({ held, claims, isGood }: { held: number; claims: number; isGood: boolean }) {
  const { t } = useTranslation()
  return <span className={`inline-block rounded-xl px-2 py-0.5 text-label-sm font-medium tabular-nums ${isGood ? PILLS.held : PILLS.none}`} data-sentences-count={`${held}/${claims}`}>{t('studio.sentences.of', { held: formatNumber(held), claims: formatNumber(claims) })}</span>
}

/** `isHere`: Studio alone has looked, and has no model for what a sentence means. */
export function Sentences({ label, pieces, isHere = false }: { label: string; pieces: readonly ShownPiece[]; isHere?: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [open, setOpen] = useState<number | null>(null)
  const [shown, setShown] = useMoreLines(FIRST)
  const isLong = pieces.length > 40 || pieces.reduce((sum, { text }) => sum + text.length, 0) > 3_000
  return (
    <>
      <div dir="auto" className={`min-w-0 text-label leading-7 whitespace-pre-wrap wrap-anywhere ${isLong ? 'max-h-[32rem] overflow-y-auto rounded-md outline-none focus-visible:ring-2 focus-visible:ring-accent' : ''}`} {...(isLong && { role: 'region', 'aria-label': label, tabIndex: 0 })} data-sentences="">
        {pieces.slice(0, shown).map((piece, at) => {
          const { text, is, by } = piece
          if (is === 'nothing') return <Fragment key={at}>{written(text)}</Fragment>
          const isOpen = open === at
          return (
            <Fragment key={at}>
              <span className={`rounded-sm box-decoration-clone ${LOOK[is]}`}>{written(text)}</span>
              <button type="button" aria-expanded={isOpen} aria-controls={isOpen ? `${id}-${at}` : undefined} onClick={() => setOpen(isOpen ? null : at)} className={`${PILL} ${PILLS[is]}`} data-sentence={is}>
                <span className="min-w-0 wrap-anywhere">{is === 'held' ? [...new Set(by.map(({ name }) => written(name)))].join(' · ') : is === 'none' ? lackingLine(t, piece) : t(isHere ? 'studio.sentences.notHere' : 'studio.sentences.unknown')}</span>
                <ChevronDown aria-hidden="true" className={`size-3.5 shrink-0 ${isOpen ? 'rotate-180' : ''}`} />
              </button>
              {isOpen && <Behind id={`${id}-${at}`} piece={piece} isHere={isHere} />}
            </Fragment>
          )
        })}
      </div>
      {pieces.length > shown && <SecondaryButton onClick={() => setShown((now) => now + FIRST)} className="h-8 self-start text-label-sm max-md:h-11" data-sentences-more="">{t('studio.sentences.more')}</SecondaryButton>}
    </>
  )
}

/** What stands in the sources of one sentence, and what they say instead when it has none. */
function Behind({ id, piece: { is, missing, says, by, deed }, isHere }: { id: string; piece: ShownPiece; isHere: boolean }) {
  const { t } = useTranslation()
  const sources = [...Map.groupBy(by, ({ name }) => name)]
  const isEmpty = missing.length === 0 && says === '' && sources.length === 0
  return (
    <div id={id} role="group" aria-label={t(is === 'held' ? 'studio.sentences.passages' : 'studio.sentences.about')} className="my-2 flex min-w-0 flex-col gap-2 rounded-md bg-sunken px-3 py-2 text-label-sm leading-normal" data-sentence-sources={sources.length}>
      {missing.length > 0 && <p className="wrap-anywhere">{t(deed ? 'studio.sentences.work.missing' : 'studio.sentences.missing', { missing: written(formatList(missing)) })}</p>}
      {is !== 'held' && says !== '' && <p className="wrap-anywhere">{t(deed ? 'studio.sentences.work.says' : 'studio.sentences.says', { says: written(says) })}</p>}
      {isEmpty && <p className="text-secondary">{t(is === 'unknown' ? (isHere ? 'studio.sentences.notHereAbout' : 'studio.sentences.unknownAbout') : deed ? 'studio.sentences.work.nothing' : 'studio.sentences.nothingAbout')}</p>}
      {sources.map(([name, passages]) => (
        <div key={name} className="min-w-0">
          <p dir="auto" className="font-medium wrap-anywhere">{written(name)}</p>
          {passages.map(({ quote }, at) => (quote === null ? <p key={at} className="text-secondary">{t('studio.sentences.notShown')}</p> : <blockquote key={at} dir="auto" className="mt-1 border-s-4 border-border ps-3 whitespace-pre-wrap wrap-anywhere">{written(quote)}</blockquote>))}
        </div>
      ))}
    </div>
  )
}
