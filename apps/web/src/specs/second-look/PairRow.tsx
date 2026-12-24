/**
 * RUL-6: one rule on **Second look**: the words of the document beside those of the second look, with the lines it was
 * read from, and what the person can make of it. The suggestion and the open point are decided at their own places;
 * here they are named with what became of them.
 */
import { useTranslation } from 'react-i18next'
import { openPointKey, type SecondLookPair, type TakeSecondLookBody } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { ShellLink } from '../components/parts'
import { ruleLabel } from '../feature-rules/model'
import { POINT_STATE_KEYS } from '../open-points/model'
import { openPointPath, suggestionHref } from '../paths'
import { SUGGESTION_WORDS } from '../what-changed/model'
import { DIFFERENCE_WORDS } from './model'

export interface PairActions {
  busy: boolean
  onTake(as: TakeSecondLookBody['as'], rules: number[]): void
}

export interface LookPlace {
  orgSlug: string
  projectKey: string
  /** The feature's page. */
  href: string
}

const WORDS = 'min-w-0 wrap-anywhere'
const LINK = 'min-w-0 wrap-anywhere underline underline-offset-2'

export function PairRow({ pair, place, busy, onTake }: { pair: SecondLookPair; place: LookPlace } & PairActions) {
  const { t } = useTranslation()
  const { first, second, difference, suggestion, point, may } = pair
  const rule = ruleLabel({ ref: first?.ref ?? null, text: (first ?? second)?.text ?? '' }, 80)
  const head = [...(first?.ref ? [first.ref] : []), ...(difference ? [t(DIFFERENCE_WORDS[difference])] : [])]
  // two texts that say the same are shown once: the document's words count
  const both = first !== null && second !== null && difference !== null
  return (
    <li tabIndex={-1} className="flex min-w-0 flex-col gap-2 p-4 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent" data-look-rule={pair.n} data-look-difference={difference ?? ''}>
      {head.length > 0 && <p className="font-medium">{head.join(' · ')}</p>}
      {first && (
        <p className={WORDS} data-look-first="">
          {both && <span className="text-foreground/70">{t('specs.secondLook.row.document')} </span>}
          <span dir="auto">{first.text}</span>
        </p>
      )}
      {second && (both || !first) && (
        <p className={WORDS} data-look-second="">
          {both && <span className="text-foreground/70">{t('specs.secondLook.row.second')} </span>}
          <span dir="auto">{second.text}</span>
        </p>
      )}
      {second && second.code.length > 0 && (both || !first) && (
        <ul role="list" className="flex min-w-0 flex-col gap-0.5 text-foreground/70" aria-label={t('specs.secondLook.row.linesOf', { rule })}>
          {second.code.map((c) => {
            const lines = c.lineFrom === c.lineTo ? t('specs.sources.code.line', { line: c.lineFrom }) : t('specs.sources.code.lines', { from: c.lineFrom, to: c.lineTo })
            return (
              <li key={`${c.path}:${c.lineFrom}`} className={WORDS} data-look-lines={`${c.path}#${c.lineFrom}-${c.lineTo}`}>
                {c.url && /^https?:\/\//.test(c.url) ? (
                  <a href={c.url} target="_blank" rel="noopener noreferrer nofollow" className={LINK}>
                    <bdi>{c.path}</bdi>, {lines}
                    <span className="sr-only"> {t('specs.sources.newTab')}</span>
                  </a>
                ) : (
                  <><bdi>{c.path}</bdi>, {lines}</>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {second?.concluded && (both || !first) && <p className={`${WORDS} text-foreground/70`} data-look-concluded="">{t('specs.secondLook.row.concluded')} <span dir="auto">{second.concluded}</span></p>}
      {first && (first.now === 'gone' || (first.now === 'changed' && suggestion?.status !== 'accepted')) && <p className={WORDS} data-look-now={first.now}>{t(first.now === 'gone' ? 'specs.secondLook.row.gone' : 'specs.secondLook.row.changed')}</p>}
      {both && first.confirmed && <p className={WORDS} data-look-confirmed="">{t('specs.secondLook.row.confirmed')}</p>}
      {suggestion && (
        <p className={WORDS} data-look-suggestion={suggestion.status}>
          {suggestion.status === 'pending' ? <ShellLink href={suggestionHref(place.href, suggestion.id)} className={LINK}>{t(SUGGESTION_WORDS.pending)}</ShellLink> : t(SUGGESTION_WORDS[suggestion.status])}
        </p>
      )}
      {point && (
        <p className={WORDS} data-look-point={point.number}>
          {t('specs.secondLook.row.point')} <ShellLink href={openPointPath(place.orgSlug, place.projectKey, point.number)} className={`${LINK} font-mono`}>{openPointKey(point.number)}</ShellLink> ({t(POINT_STATE_KEYS[point.state])})
        </p>
      )}
      {may.length > 0 && (
        <div className="flex min-w-0 flex-wrap gap-2">
          {may.includes('suggestion') && (
            <SecondaryButton disabled={busy} onClick={() => onTake('suggestion', [pair.n])} aria-label={t(first ? 'specs.secondLook.take.wordsOf' : 'specs.secondLook.take.ruleOf', { rule })} data-look-take="">
              {t(first ? 'specs.secondLook.take.words' : 'specs.secondLook.take.rule')}
            </SecondaryButton>
          )}
          {may.includes('point') && (
            <SecondaryButton disabled={busy} onClick={() => onTake('point', [pair.n])} aria-label={t('specs.secondLook.ask.of', { rule })} data-look-ask="">
              {t('specs.secondLook.ask.button')}
            </SecondaryButton>
          )}
        </div>
      )}
    </li>
  )
}
