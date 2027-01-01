/** The kept pairs of a match (ONE-3): the key on each side, how sure it is, and why. Names and addresses are not here, because nothing keeps them. */
import { useEffect, useState } from 'react'
import type { MapMatchPairs } from '@nexgile/platform-client'
import { formatNumber, formatPercent } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import type { ListNames } from './MatchParts'
import { keyWords, pairWords } from './match-words'
import type { MatchState } from './use-match'

const RESULTS = ['same', 'look'] as const
type Result = (typeof RESULTS)[number]
interface Shown { of: Result; pairs: MapMatchPairs['pairs']; total: number; next: number | null }

/** `look`: from there on somebody has to look. One pair alone is never below it: it is the best of several that fit, and those take from each other. */
export function MatchPairs({ state, names, look }: { state: Pick<MatchState, 'pairs'>; names: ListNames; look: number }) {
  const t = useMapText()
  const [isOpen, setIsOpen] = useState(false)
  const [result, setResult] = useState<Result>('same')
  const [shown, setShown] = useState<Shown | null>(null)
  const [after, setAfter] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const [tries, setTries] = useState(0)
  const { pairs: ask } = state
  const [read] = useState(() => ({ ask }))
  read.ask = ask
  useEffect(() => {
    if (!isOpen) return
    const stop = new AbortController()
    setError(null)
    read.ask(result, after, stop.signal).then(
      ({ pairs, total, next }) => { if (!stop.signal.aborted) setShown((was) => ({ of: result, total, next, pairs: after > 0 && was?.of === result ? [...was.pairs, ...pairs] : pairs })) },
      (caught: unknown) => { if (!stop.signal.aborted) setError(caught) },
    )
    return () => stop.abort()
  }, [read, isOpen, result, after, tries])
  const list = shown?.of === result ? shown : null
  return (
    <details className="min-w-0" open={isOpen} onToggle={({ currentTarget }) => setIsOpen(currentTarget.open)} data-match-pairs="">
      <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('companyMap.match.pairs.title')}</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-3 text-label-sm">
        <div role="group" aria-label={t('companyMap.match.pairs.which')} className="flex flex-wrap gap-2">
          {RESULTS.map((one) => (
            <button
              key={one} type="button" aria-pressed={one === result} onClick={() => { setAfter(0); setResult(one) }} data-match-show={one}
              className="min-h-8 rounded-full border border-border px-3 font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent aria-pressed:border-accent aria-pressed:bg-fill-selected"
            >{t(`companyMap.match.pairs.${one}`)}</button>
          ))}
        </div>
        {error !== null ? <Problem error={error} onRetry={() => setTries((now) => now + 1)} /> : list === null ? <p className="text-secondary">{t('companyMap.match.pairs.loading')}</p> : list.total === 0 ? <p data-match-pairs-none="">{t('companyMap.match.pairs.none')}</p> : (
          <>
            <div className="min-w-0 overflow-x-auto" tabIndex={0} role="region" aria-label={t('companyMap.match.pairs.title')}>
              <table className="w-full text-start" data-match-pairs-of={result}>
                <thead>
                  <tr className="border-b border-border text-secondary">
                    {[names.from, names.to, t('companyMap.match.pairs.sure'), t('companyMap.match.pairs.why')].map((head, index) => <th key={index} scope="col" dir="auto" className="py-1.5 pe-4 text-start font-medium">{head}</th>)}
                  </tr>
                </thead>
                <tbody>
                  {list.pairs.map(({ from, to, sure, outcomes, isSaid }) => (
                    <tr key={`${keyWords(from)} ${keyWords(to)}`} className="border-b border-border align-top">
                      <td dir="auto" className="py-1.5 pe-4 font-mono wrap-anywhere">{keyWords(from)}</td>
                      <td dir="auto" className="py-1.5 pe-4 font-mono wrap-anywhere">{keyWords(to)}</td>
                      <td className="py-1.5 pe-4 tabular-nums">{formatPercent(Math.min(99, Math.floor(sure * 100)))}</td>
                      <td className="min-w-48 py-1.5">{[isSaid && t('companyMap.match.said.byPerson'), pairWords(t, outcomes, sure < look)].filter(Boolean).join(' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="flex flex-wrap items-center gap-3 text-secondary">
              <p role="status">{t('companyMap.match.pairs.shown', { shown: formatNumber(list.pairs.length), number: formatNumber(list.total) })}</p>
              {list.next !== null && <SecondaryButton onClick={() => setAfter(list.next!)} data-match-pairs-more="">{t('companyMap.match.pairs.more')}</SecondaryButton>}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
