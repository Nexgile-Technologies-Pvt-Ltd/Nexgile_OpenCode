/** How much is read on the pages of one file that are pictures: only the words, everything on them, or what each page needs (`files.set_reading`). What it reads and costs stands there before. */
import { useState } from 'react'
import type { Answer } from '../api/client.ts'
import { type Shown, useConsole, useTexts } from '../state/console.tsx'
import { useActWith } from '../ui/act.tsx'
import { Button } from '../ui/Button.tsx'
import { dollarsIn } from '../ui/dollars.ts'
import { Pill } from '../ui/Pill.tsx'
import { Segments } from '../ui/Segments.tsx'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { type ReadingView, Refused } from './FoundPart.tsx'
import { Reader } from './Reader.tsx'

export const LEVELS = ['text', 'everything', 'itself'] as const
type Level = (typeof LEVELS)[number]

export function LevelSwitch({ area, file, known, reading, onDone }: { area: string; file: string; known: Shown<Answer<'files.pages'>>; reading: ReadingView; onDone(): Promise<void> }) {
  const { t, language } = useTexts()
  const { client } = useConsole()
  const [wanted, setWanted] = useState<Level | null>(null)
  const focusOn = useFocusAfterDrawing()
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), onDone()]))
  const act = useActWith({ data: known.data, at: known.at, refresh }, { unsure: 'pieces.level.unsure', refused: (error) => <Refused error={error} most={reading.pagesOfFile} /> })
  const now = reading.level ?? reading.levelOfArea
  if (!reading.mayChange) return <Pill>{t(`pieces.level.${now}`)}</Pill>
  const close = (): void => {
    setWanted(null)
    focusOn(() => document.querySelector<HTMLElement>('[data-field="level"] input:checked'))
  }
  const send = (level: Level): Promise<void> =>
    act.run(() => client('files.set_reading', { params: { area, file }, body: { level, was: reading.level } }), {
      isDone: ({ reading: heard }) => heard?.level === level,
      said: t('pieces.level.chosen', { level: t(`pieces.level.${level}`) }),
      onDone: close,
    })
  const pages = wanted === null || wanted === 'text' ? 0 : reading.next[wanted]
  const usd = (cost: string | number): string => dollarsIn(language, String(cost))
  const cannot = wanted !== null && wanted !== 'text' && reading.reader === null
  return (
    <div className="max-w-full">
      <Segments label={t('pieces.level')} field="level" options={LEVELS.map((id) => ({ id, name: t(`pieces.level.${id}`) }))} chosen={wanted ?? now} onChoose={(level) => setWanted(level === now && reading.level !== null ? null : level)} />
      {wanted !== null && (
        <div role="group" aria-label={t(`pieces.level.${wanted}`)} className="mt-2 max-w-xl space-y-2 rounded-xl border bg-paper p-4 text-label">
          <p>{t(`pieces.level.${wanted}.does`)}</p>
          {cannot ? (
            <p className="font-medium">{t(`pieces.noReader.${reading.why ?? 'no_folder'}`)}</p>
          ) : (
            wanted !== 'text' && (
              <>
                <p className="font-medium">
                  {pages === 0 ? t('pieces.level.noPages') : t('pieces.level.pages', { count: pages })} {pages > 0 && reading.usdOfPage !== null && t('pieces.level.price', { page: usd(reading.usdOfPage), all: usd(Math.min(Number(reading.usdOfPage) * pages, Number(reading.usdOfFile ?? Infinity))) })}
                </p>
                {reading.usdOfFile !== null && reading.usdOfDay !== null && <p className="text-secondary">{t('pieces.level.limits', { file: usd(reading.usdOfFile), day: usd(reading.usdOfDay) })}</p>}
                {pages > reading.pagesOfFile && <p>{t('pieces.refused.tooMany', { count: reading.pagesOfFile })}</p>}
                {reading.reader && (
                  <p>
                    <Reader by={reading.reader} />
                  </p>
                )}
              </>
            )
          )}
          <div className="flex flex-wrap gap-2 pt-1">
            {!cannot && (
              <Button look="main" disabled={act.isBusy} onClick={() => void send(wanted)}>
                {t(pages > 0 ? 'pieces.level.read' : 'pieces.level.choose')}
              </Button>
            )}
            <Button disabled={act.isBusy} onClick={close}>
              {t('reason.back')}
            </Button>
          </div>
          {act.trouble}
        </div>
      )}
    </div>
  )
}
