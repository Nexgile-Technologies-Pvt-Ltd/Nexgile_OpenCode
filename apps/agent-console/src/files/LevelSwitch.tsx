/** How much is read on the pages of one file that are pictures: only the words, everything on them, or what each page needs (`files.set_reading`). What it reads and costs stands there before somebody chooses it. Of a scan in a knowledge base, the base says it. */
import { useRef, useState } from 'react'
import type { Answer } from '../api/client.ts'
import { basePath } from '../knowledge/address.ts'
import { type Shown, useConsole, useTexts } from '../state/console.tsx'
import { useActWith } from '../ui/act.tsx'
import { Link } from '../ui/Link.tsx'
import { visible } from '../ui/outside.ts'
import { Pill } from '../ui/Pill.tsx'
import { Segments } from '../ui/Segments.tsx'
import { useFocusAfterDrawing } from '../ui/use-focus.ts'
import { useSaw } from '../ui/use-saw.ts'
import { type ReadingView, Refused } from './FoundPart.tsx'
import { type Level, LevelPanel, LEVELS } from './LevelPanel.tsx'

export function LevelSwitch({ area, file, known, reading, onDone }: { area: string; file: string; known: Shown<Answer<'files.pages'>>; reading: ReadingView; onDone(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [wanted, setWanted] = useState<Level | null>(null)
  const focusOn = useFocusAfterDrawing()
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), onDone()]))
  const act = useActWith({ data: known.data, at: known.at, refresh }, { unsure: 'pieces.level.unsure', refused: (error) => <Refused error={error} most={reading.pagesOfFile} /> })
  /** From when the person chose: the panel stays open while they read what it costs. */
  const saw = useSaw(reading.level)
  const latest = useRef({ wanted, saw })
  latest.current = { wanted, saw }
  const { base } = reading
  const now = reading.level ?? reading.levelOfArea
  if (base)
    return (
      <p className="flex min-w-0 flex-wrap items-center gap-2 text-label">
        <Pill>{t(`pieces.level.${now}`)}</Pill>
        <Link to={basePath(area, base.id, 'how')} className="min-w-0 underline underline-offset-2 wrap-anywhere pointer-coarse:min-h-11">
          {t('pieces.level.ofBase', { base: visible(base.title) })}
        </Link>
      </p>
    )
  if (!reading.mayChange) return <Pill>{t(`pieces.level.${now}`)}</Pill>
  const close = (): void => {
    setWanted(null)
    focusOn(() => document.querySelector<HTMLElement>('[data-field="level"] input:checked'))
  }
  const send = (level: Level): Promise<void> =>
    act.run(() => saw.send((was) => client('files.set_reading', { params: { area, file }, body: { level, was } })), {
      isDone: ({ reading: heard }) => heard?.level === level,
      said: t('pieces.level.chosen', { level: t(`pieces.level.${level}`) }),
      // whoever has chosen the next one in the meantime goes on with that, from what holds now
      onDone: () => (latest.current.wanted === level ? close() : latest.current.saw.open()),
    })
  const pages = wanted === null || wanted === 'text' ? 0 : reading.next[wanted]
  return (
    <div className="max-w-full">
      <Segments label={t('pieces.level')} field="level" options={LEVELS.map((id) => ({ id, name: t(`pieces.level.${id}`) }))} chosen={wanted ?? now} onChoose={(level) => {
        if (wanted === null) saw.open()
        setWanted(level === now && reading.level !== null ? null : level)
      }} />
      {wanted !== null && (
        <LevelPanel
          name={t(`pieces.level.${wanted}`)}
          level={wanted}
          by={reading}
          pages={pages}
          saysPages={pages === 0 ? t('pieces.level.noPages') : t('pieces.level.pages', { count: pages })}
          isOneFile
          act={act}
          onSend={() => void send(wanted)}
          onClose={close}
        />
      )}
    </div>
  )
}
