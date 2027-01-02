/** The branches that are in the repository alone (BLD-8): why each has not come in by itself, and the way to take it in. */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioBranchOutside, StudioBranches } from '@nexgile/platform-client'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatDateTime, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { holdsWords } from '../../shell/find-words'
import { LINK } from '../changes/parts'
import { useFirstNew } from '../first-new'
import { SUMMARY } from '../layout'
import { outsideWords } from './words'

const LINES = 50

export function InGitOnly({ outside, words, mayChange, isFull, onTakeIn }: { outside: NonNullable<StudioBranches['outside']>; /** What the person looks for. */ words: string; mayChange: boolean; isFull: boolean; onTakeIn(branch: StudioBranchOutside): void }) {
  const { t } = useTranslation()
  const { branches, more, lookedAt } = outside
  const [most, setMost] = useMoreLines(LINES)
  const [isOpen, setOpen] = useState(false)
  const [lines, goOn] = useFirstNew<HTMLUListElement>()
  const isSearched = words.trim() !== ''
  const found = useMemo(() => (isSearched ? branches.filter(({ name }) => holdsWords(words, name)) : branches), [branches, words, isSearched])
  if (branches.length === 0 && !more) return null
  if (isSearched && found.length === 0) return null
  return (
    <details className="min-w-0" open={isOpen || isSearched} data-only-in-git={branches.length}>
      <summary className={SUMMARY} onClick={(event) => { event.preventDefault(); if (!isSearched) setOpen(!isOpen) }}>{t('studio.branches.outside.title', { count: found.length, number: formatNumber(found.length) })}</summary>
      <p className="mt-2 text-label-sm text-secondary">{t('studio.branches.outside.about')}{lookedAt && ` ${t('studio.git.where.lookedAt', { time: formatDateTime(lookedAt) })}`}{more && ` ${t('studio.branches.outside.more')}`}</p>
      <ul role="list" ref={lines} className="mt-2 flex min-w-0 flex-col divide-y divide-border">
        {found.slice(0, most).map((branch) => (
          <li key={branch.name} className="flex min-w-0 flex-wrap items-center justify-between gap-2 py-2" data-in-git={branch.name} data-why={branch.why}>
            <span className="min-w-0 flex-1 basis-48">
              <span dir="auto" className="text-label font-medium wrap-anywhere">{branch.name}</span>
              <span className="block text-label-sm text-secondary wrap-anywhere">
                {t(outsideWords(branch.why))} {branch.url && <a href={branch.url} target="_blank" rel="noreferrer" className={LINK} aria-label={t('studio.git.commits.open', { commit: branch.commit.slice(0, 8) })}>{branch.commit.slice(0, 8)}</a>}
              </span>
            </span>
            {mayChange && <SecondaryButton onClick={() => onTakeIn(branch)} disabled={isFull} aria-label={t('studio.branches.outside.takeInOf', { name: branch.name })} data-take-in="">{t('studio.branches.outside.takeIn')}</SecondaryButton>}
          </li>
        ))}
      </ul>
      {found.length > most && <button type="button" onClick={goOn(() => setMost(most + LINES))} className={`${LINK} min-h-8 w-fit`} data-more-in-git="">{t('studio.branches.moreOf', { number: formatNumber(Math.min(LINES, found.length - most)) })}</button>}
    </details>
  )
}
