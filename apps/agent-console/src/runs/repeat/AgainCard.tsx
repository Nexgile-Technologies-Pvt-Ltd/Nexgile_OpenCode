/** Below the values of a step in two runs: one of them is done again from there (docs/agents/repeat.md). */
import { useId, useState } from 'react'
import { useTexts } from '../../state/console.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { Switch } from '../../ui/Switch.tsx'
import type { ComparedStep } from '../picture/compare.ts'
import type { ComparedSide } from '../picture/use-side.ts'
import { nameOf } from '../picture/words.ts'
import { fromStep, lookupBefore } from './from.ts'
import { repeatPath } from './RepeatCard.tsx'
import { quoted } from './words.ts'

export interface AgainCardProps {
  area: string
  sides: readonly [ComparedSide, ComparedSide]
  step: ComparedStep
  /** The rounds that are chosen in each of them, by the keys of their loops. */
  chosen: readonly [ReadonlyMap<string, number>, ReadonlyMap<string, number>]
}

export function AgainCard({ area, sides, step, chosen }: AgainCardProps) {
  const { t } = useTexts()
  const id = useId()
  const [asked, setSide] = useState<'0' | '1'>('0')
  const [isKept, setKept] = useState(true)
  const ways = ([0, 1] as const).flatMap((index) => {
    const side = sides[index]
    const own = step.steps[index]
    const from = own && side.run.endedAt !== null ? fromStep(side.on, own, chosen[index]) : null
    return own && from?.kind === 'step' ? [{ id: `${index}` as const, side, from, before: lookupBefore(side.on, side.picture, own) }] : []
  })
  const way = ways.find((one) => one.id === asked) ?? ways[0]
  const from = way && (way.before && !isKept ? way.before : way.from)
  return (
    <section aria-labelledby={id} className="min-w-0 rounded-lg border bg-paper p-4 text-label" data-again-card="">
      <h2 id={id} className="text-lg font-semibold">
        {t('repeat.beside')}
      </h2>
      <p className="mt-1 text-secondary">{t(way ? 'repeat.beside.more' : 'repeat.beside.open')}</p>
      {way && from && (
        <div className="mt-3 space-y-3">
          {ways.length > 1 && <Segments<'0' | '1'> label={t('repeat.beside.which')} field="which" options={ways.map((one) => ({ id: one.id, name: one.side.name }))} chosen={way.id} onChoose={setSide} />}
          {way.before && (
            <label className="flex w-fit items-center gap-2">
              <Switch isOn={isKept} onTurn={setKept} />
              <span className="min-w-0 break-words">{t('repeat.beside.keep', { step: quoted(t, nameOf(t, way.before.step)) })}</span>
            </label>
          )}
          <LinkButton look="main" to={repeatPath(area, way.side.run.id, from.key)}>
            {t('repeat.card.goFrom', { step: quoted(t, nameOf(t, from.step)) })}
          </LinkButton>
        </div>
      )}
    </section>
  )
}
