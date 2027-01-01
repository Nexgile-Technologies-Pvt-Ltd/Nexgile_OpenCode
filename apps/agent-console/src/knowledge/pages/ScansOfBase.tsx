/** How much is read on the pages that are pictures in the documents of a knowledge base (BLD-4): what the base says, what somebody would get and pay before they choose it, and who reads the pages. */
import { useId, useRef, useState } from 'react'
import type { Answer } from '../../api/client.ts'
import { type Level, LevelPanel, LEVELS } from '../../files/LevelPanel.tsx'
import { Reader } from '../../files/Reader.tsx'
import { useAnswer, useConsole, useTexts, type Shown } from '../../state/console.tsx'
import { useActWith } from '../../ui/act.tsx'
import { KnownPart } from '../../ui/Page.tsx'
import { Pill } from '../../ui/Pill.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useSaw } from '../../ui/use-saw.ts'
import { Refused } from './Refused.tsx'

type Scans = Answer<'knowledge_bases.scans'>
/** Nothing is said for the base, so what holds for the area counts here too. */
const AS_AREA = 'area'
type Choice = Level | typeof AS_AREA

export function ScansOfBase({ area, base, refresh }: { area: string; base: string; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const id = useId()
  const known = useAnswer('knowledge_bases.scans', { params: { area, base } })
  return (
    <section aria-labelledby={id} className="mt-8 max-w-3xl">
      <h2 id={id} className="mb-1 text-label-lg font-semibold">
        {t('bases.scans')}
      </h2>
      <p className="mb-3 max-w-prose text-label text-secondary">{t('bases.scans.about')}</p>
      <KnownPart known={known} isSecond>
        {known.data && <Chosen area={area} base={base} scans={known.data} known={known} refresh={refresh} />}
      </KnownPart>
    </section>
  )
}

function Chosen({ area, base, scans, known, refresh: refreshBase }: { area: string; base: string; scans: Scans; known: Shown<Scans>; refresh(): Promise<void> }) {
  const { t } = useTexts()
  const { client } = useConsole()
  const [wanted, setWanted] = useState<Choice | null>(null)
  const focusOn = useFocusAfterDrawing()
  const refresh = async (): Promise<void> => void (await Promise.all([known.refresh(), refreshBase()]))
  const act = useActWith({ data: known.data, at: known.at, refresh }, { unsure: 'pieces.level.unsure', refused: (error) => <Refused failure={{ error, isHeard: true }} /> })
  const { level, levelOfArea, mayChange, seen, documents, pages, next, reader } = scans
  const now = level ?? AS_AREA
  /** From when the person chose: the panel stays open while they read what it costs. */
  const saw = useSaw(seen)
  const latest = useRef({ wanted, saw })
  latest.current = { wanted, saw }
  const nameOf = (choice: Choice): string => (choice === AS_AREA ? t('bases.scans.asArea', { level: t(`pieces.level.${levelOfArea}`) }) : t(`pieces.level.${choice}`))
  const close = (): void => {
    setWanted(null)
    focusOn(() => document.querySelector<HTMLElement>('[data-field="scans"] input:checked'))
  }
  const send = (choice: Choice): Promise<void> => {
    const reading = choice === AS_AREA ? null : choice
    return act.run(() => saw.send((seen) => client('knowledge_bases.set', { params: { area, base }, body: { reading, seen } })), {
      isDone: (heard) => heard.level === reading,
      said: t('pieces.level.chosen', { level: nameOf(choice) }),
      // whoever has chosen the next one in the meantime goes on with that, from what holds now
      onDone: () => (latest.current.wanted === choice ? close() : latest.current.saw.open()),
    })
  }
  const wantedLevel = wanted === null || wanted === AS_AREA ? levelOfArea : wanted
  // what was found before is known, and nobody pays for it twice
  const read = wantedLevel === 'text' ? 0 : next
  return (
    <div className="space-y-3 text-label">
      {mayChange ? (
        <div>
          <Segments label={t('bases.scans')} field="scans" options={([AS_AREA, ...LEVELS] as const).map((choice) => ({ id: choice, name: nameOf(choice) }))} chosen={wanted ?? now} onChoose={(choice) => {
            if (wanted === null) saw.open()
            setWanted(choice === now ? null : choice)
          }} />
          {wanted !== null && (
            <LevelPanel
              name={nameOf(wanted)}
              level={wantedLevel}
              by={scans}
              pages={read}
              saysPages={read === 0 ? t('pieces.level.noPages') : t(wantedLevel === 'itself' ? 'bases.scans.pagesAtMost' : 'pieces.level.pages', { count: read })}
              act={act}
              onSend={() => void send(wanted)}
              onClose={close}
            >
              {documents > 0 && <p>{t('bases.scans.again', { count: documents })}</p>}
            </LevelPanel>
          )}
        </div>
      ) : (
        <Pill>{nameOf(now)}</Pill>
      )}
      <p>{pages === 0 ? t('bases.scans.none') : t('bases.scans.pages', { count: pages })}</p>
      {wanted === null && (level ?? levelOfArea) !== 'text' && reader && (
        <p className="text-secondary">
          <Reader by={reader} />
        </p>
      )}
    </div>
  )
}
