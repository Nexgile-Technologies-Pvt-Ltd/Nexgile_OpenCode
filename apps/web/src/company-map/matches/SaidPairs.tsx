/** What people said about pairs of a match (ONE-4): which two, what, who and when, the newest first, and a way to take each back, today and later. Only the keys stand here, because nothing else is kept. */
import { useEffect, useRef, useState } from 'react'
import type { MapMatchAnswer, MapMatchAnswers } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { useMapText } from '../../studio/ontology/map-text'
import { Problem } from '../../studio/ontology/parts'
import { keyWords, matchProblem } from './match-words'
import type { ListNames } from './MatchParts'
import type { MatchState } from './use-match'

export function SaidPairs({ state, names, mayTakeBack }: { state: Pick<MatchState, 'match' | 'said' | 'looks' | 'answered'>; names: ListNames; mayTakeBack: boolean }) {
  const t = useMapText()
  const [isOpen, setIsOpen] = useState(false)
  const [shown, setShown] = useState<MapMatchAnswers | null>(null)
  const [more, setMore] = useState(0)
  const [error, setError] = useState<unknown>(null)
  const [refused, setRefused] = useState<unknown>(null)
  const [tries, setTries] = useState(0)
  const [busy, setBusy] = useState<string | null>(null)
  const [isBack, setIsBack] = useState(false)
  const list = useRef<HTMLDivElement>(null)
  const calls = useRef(state)
  calls.current = state
  const said = state.match?.answers?.said ?? 0
  useEffect(() => {
    if (!isOpen) return
    const stop = new AbortController()
    setError(null)
    // every page up to the last one that was opened: an answer that came, or went, moves the others
    void (async () => {
      let all = await calls.current.said(0, stop.signal)
      for (let page = 0; page < more && all.next !== null; page++) {
        const next = await calls.current.said(all.next, stop.signal)
        all = { ...next, answers: [...all.answers, ...next.answers] }
      }
      if (!stop.signal.aborted) setShown(all)
    })().catch((caught: unknown) => { if (!stop.signal.aborted) setError(caught) })
    return () => stop.abort()
  }, [isOpen, more, tries, said])

  async function takeBack({ id }: MapMatchAnswer): Promise<void> {
    if (busy !== null) return
    setBusy(id)
    setRefused(null)
    setIsBack(false)
    try {
      calls.current.answered(await calls.current.looks.back(id))
      setShown((was) => was && { ...was, total: was.total - 1, answers: was.answers.filter((one) => one.id !== id) })
      setIsBack(true)
      // its button is gone with its line
      list.current?.focus()
    } catch (caught) {
      setRefused(caught)
      setTries((now) => now + 1)
    }
    setBusy(null)
  }
  return (
    <details className="min-w-0" open={isOpen} onToggle={({ currentTarget }) => setIsOpen(currentTarget.open)} data-match-said="">
      <summary className="w-fit cursor-pointer rounded-sm text-label-sm font-medium text-accent focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('companyMap.match.said.title')}</summary>
      <div className="mt-2 flex min-w-0 flex-col gap-3 text-label-sm">
        {refused !== null && <Problem error={refused} problemOf={matchProblem} />}
        {error !== null ? <Problem error={error} onRetry={() => setTries((now) => now + 1)} /> : shown === null ? <p className="text-secondary">{t('companyMap.match.said.loading')}</p> : (
          <>
            {shown.total === 0 ? <p data-match-said-none="">{t('companyMap.match.said.none')}</p> : (
              <div ref={list} className="min-w-0 overflow-x-auto outline-none focus-visible:ring-2 focus-visible:ring-accent" tabIndex={0} role="region" aria-label={t('companyMap.match.said.title')}>
                <table className="w-full text-start">
                  <thead>
                    <tr className="border-b border-border text-secondary">
                      {[names.from, names.to, t('companyMap.match.said.answer'), t('companyMap.match.said.who')].map((head, index) => <th key={index} scope="col" dir="auto" className="py-1.5 pe-4 text-start font-medium">{head}</th>)}
                      {mayTakeBack && <td />}
                    </tr>
                  </thead>
                  <tbody>
                    {shown.answers.map((answer) => (
                      <tr key={answer.id} className="border-b border-border align-top" data-match-said-id={answer.id}>
                        <td dir="auto" className="py-2 pe-4 font-mono wrap-anywhere">{keyWords(answer.from)}</td>
                        <td dir="auto" className="py-2 pe-4 font-mono wrap-anywhere">{keyWords(answer.to)}</td>
                        <td className="min-w-24 py-2 pe-4">
                          {t(`companyMap.match.beside.said.${answer.said}`)}
                          {answer.asksAgain && <span className="block text-secondary" data-match-said-asks="">{t('companyMap.match.said.asksAgain')}</span>}
                        </td>
                        <td className="min-w-40 py-2 pe-4">{t('companyMap.match.said.by', { name: answer.person?.name ?? t('studio.map.somebody'), time: formatDateTime(answer.at) })}</td>
                        {mayTakeBack && (
                          <td className="py-1 text-end">
                            <SecondaryButton
                              className="whitespace-nowrap" disabled={busy !== null} onClick={() => void takeBack(answer)} data-match-said-back=""
                              aria-label={t('companyMap.match.said.takeBackOf', { from: keyWords(answer.from), to: keyWords(answer.to) })}
                            >{t('companyMap.match.said.takeBack')}</SecondaryButton>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            <div className="flex flex-wrap items-center gap-3 text-secondary">
              <p role="status">{[isBack && t('companyMap.match.said.takenBack'), shown.total > 0 && t('companyMap.match.said.shown', { shown: formatNumber(shown.answers.length), number: formatNumber(shown.total) })].filter(Boolean).join(' ')}</p>
              {shown.next !== null && <SecondaryButton onClick={() => setMore((now) => now + 1)} data-match-said-more="">{t('companyMap.match.said.more')}</SecondaryButton>}
            </div>
          </>
        )}
      </div>
    </details>
  )
}
