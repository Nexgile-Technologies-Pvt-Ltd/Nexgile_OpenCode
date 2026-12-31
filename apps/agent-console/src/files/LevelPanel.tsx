/** What it means to have more or less read on pages that are pictures, before somebody chooses it: how many pages are read, what they cost at most, and who reads them. */
import type { ReactNode } from 'react'
import type { Answer } from '../api/client.ts'
import { useTexts } from '../state/console.tsx'
import type { Act } from '../ui/act.tsx'
import { Button } from '../ui/Button.tsx'
import { dollarsIn } from '../ui/dollars.ts'
import { Reader } from './Reader.tsx'

export const LEVELS = ['text', 'everything', 'itself'] as const
export type Level = (typeof LEVELS)[number]
type ReaderOfArea = Pick<Answer<'knowledge_bases.scans'>, 'reader' | 'why' | 'usdOfPage' | 'usdOfFile' | 'usdOfDay' | 'pagesOfFile'>

export interface LevelPanelProps {
  name: string
  level: Level
  /** Who reads the pages now, and for how much. */
  by: ReaderOfArea
  /** So many pages are read with everything on them. */
  pages: number
  /** What is said of them, such as that they are read next. */
  saysPages: string
  /** They belong to one file, of which the area limits the money and the pages. */
  isOneFile?: boolean
  act: Act<never>
  onSend(): void
  onClose(): void
  /** What else happens. */
  children?: ReactNode
}

export function LevelPanel({ name, level, by: { reader, why, usdOfPage, usdOfFile, usdOfDay, pagesOfFile }, pages, saysPages, isOneFile = false, act, onSend, onClose, children }: LevelPanelProps) {
  const { t, language } = useTexts()
  const usd = (cost: string | number): string => dollarsIn(language, String(cost))
  const cannot = level !== 'text' && reader === null
  return (
    <div role="group" aria-label={name} className="mt-2 max-w-xl space-y-2 rounded-xl border bg-paper p-4 text-label">
      <p>{t(`pieces.level.${level}.does`)}</p>
      {cannot ? (
        <p className="font-medium">{t(`pieces.noReader.${why ?? 'no_folder'}`)}</p>
      ) : (
        <>
          {children}
          {level !== 'text' && (
            <>
              <p className="font-medium">
                {saysPages} {pages > 0 && usdOfPage !== null && t('pieces.level.price', { page: usd(usdOfPage), all: usd(Math.min(Number(usdOfPage) * pages, isOneFile ? Number(usdOfFile ?? Infinity) : Infinity)) })}
              </p>
              {usdOfFile !== null && usdOfDay !== null && <p className="text-secondary">{t('pieces.level.limits', { file: usd(usdOfFile), day: usd(usdOfDay) })}</p>}
              {isOneFile && pages > pagesOfFile && <p>{t('pieces.refused.tooMany', { count: pagesOfFile })}</p>}
              {reader && (
                <p>
                  <Reader by={reader} />
                </p>
              )}
            </>
          )}
        </>
      )}
      <div className="flex flex-wrap gap-2 pt-1">
        {!cannot && (
          <Button look="main" disabled={act.isBusy} onClick={onSend}>
            {t(pages > 0 ? 'pieces.level.read' : 'pieces.level.choose')}
          </Button>
        )}
        <Button disabled={act.isBusy} onClick={onClose}>
          {t('reason.back')}
        </Button>
      </div>
      {act.trouble}
    </div>
  )
}
