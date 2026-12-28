/** Beside the picture of a run: the ways to go on from the step that is chosen (docs/agents/repeat.md). */
import { type ReactNode, useId } from 'react'
import { withLateTexts } from '../../i18n/index.ts'
import { OpenPage } from '../../shell/OpenPage.tsx'
import { useTexts } from '../../state/console.tsx'
import { areaPath } from '../../state/address.ts'
import { LinkButton } from '../../ui/Link.tsx'
import { nameOf } from '../picture/words.ts'
import { Dot } from '../pages/StateMark.tsx'
import type { From } from './from.ts'
import { quoted } from './words.ts'

const STUDIO = { path: 'runs/in-studio', load: async () => (await withLateTexts(import('./InStudio.tsx'), 'caseTests', 'repeat')).InStudio }

export interface RepeatCardProps {
  area: string
  run: string
  isOver: boolean
  from: From
  /** The button that lets the failed step go again in this run. Null: there is none, or something else has to be done before. `step`: its title when it is another one than the chosen. */
  again: { button: ReactNode; step: string | null } | null
  /** What the run is called, where the area makes tests out of its cases for Studio. */
  studio: string | null
}

/** The address of the page that says what a repeat would do, before anybody decides. */
export const repeatPath = (area: string, run: string, key: string): string => `${areaPath(area, 'runs', run, 'repeat')}?step=${encodeURIComponent(key)}`

export function RepeatCard({ area, run, isOver, from, again, studio }: RepeatCardProps) {
  const { t } = useTexts()
  const id = useId()
  const row = (text: string, way: ReactNode, isFirst = false) => (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 py-1">
      <span className="flex min-w-0 flex-1 basis-40 items-baseline gap-2 break-words">
        <Dot tone={isFirst ? 'good' : 'plain'} />
        <span className="min-w-0">{text}</span>
      </span>
      {way}
    </li>
  )
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper p-4 text-label" data-repeat-card="">
      <h2 id={id} className="mb-2 text-lg font-semibold">
        {t('repeat.card')}
      </h2>
      {!isOver ? (
        <p>{t('repeat.card.open')}</p>
      ) : (
        <ul>
          {again && row(again.step === null ? t('repeat.card.same') : t('repeat.card.other', { step: quoted(t, again.step) }), again.button, true)}
          {from.kind === 'step' ? (
            row(
              t('repeat.card.new', { step: quoted(t, nameOf(t, from.step)) }),
              <LinkButton to={repeatPath(area, run, from.key)} aria-label={t('repeat.card.goFrom', { step: quoted(t, nameOf(t, from.step)) })}>
                {t('repeat.card.go')}
              </LinkButton>,
            )
          ) : (
            <li className="py-1">{t(from.kind === 'round' ? 'repeat.card.round' : 'repeat.card.notThere')}</li>
          )}
        </ul>
      )}
      {isOver && studio !== null && <OpenPage page={STUDIO} area={area} run={run} name={studio} />}
      <p className="mt-2 text-secondary">{t('repeat.card.more')}</p>
    </section>
  )
}
