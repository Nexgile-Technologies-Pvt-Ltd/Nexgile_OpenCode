/** The shortest way between two things over the facts that somebody has chosen (KNW-5): as sentences with their documents here, and marked in the picture. */
import { useEffect, useMemo } from 'react'
import { useAnswer, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { visible } from '../../ui/outside.ts'
import { Failed, Waiting } from '../../ui/Page.tsx'
import { useHeard } from '../../ui/Voice.tsx'
import { calledIn } from '../facts.ts'
import { FactSourceLink, Sentence } from './fact-parts.tsx'
import { NotAsked } from './NotAsked.tsx'
import { PickThing } from './PickThing.tsx'
import type { OfWhole } from './WholeFacts.tsx'

/** The things on it, from the one end to the other: two of them, or more. */
export interface Way {
  things: string[]
}
/** As many as the picture looks for at once. */
const IN_PICTURE = 40

export function WayBetween({ area, base, view, asked, query, go, decided, onWay }: OfWhole & { decided: number; onWay(way: Way | null): void }) {
  const texts = useTexts()
  const { t, language } = texts
  const { start, end } = asked
  const isAsked = start !== null && end !== null
  const params = { area: area.id, base: base.id }
  const known = useAnswer('knowledge_facts.whole_way', { params, query: { ...query, start: start ?? '0', end: end ?? '0' } }, { every: 120_000, waits: !isAsked })
  // the name of an end that somebody has chosen, before there is the other one: the thing is asked for alone
  const alone = start ?? end
  const half = useAnswer('knowledge_facts.whole_way', { params, query: { start: alone ?? '0', end: alone ?? '0' } }, { every: 120_000, waits: alone === null || isAsked })
  useEffect(() => {
    if (decided > 0 && isAsked) void known.refresh()
  }, [decided])
  const way = isAsked ? known.data : undefined
  const things = useMemo(() => (way?.steps && way.start ? [way.start.id, ...way.steps.map(({ to }) => to.id)] : null), [way])
  useEffect(() => onWay(things === null || things.length < 2 ? null : { things: things.slice(0, IN_PICTURE) }), [things])
  const ends = { start: way ? way.start : start === alone ? half.data?.start : null, end: way ? way.end : end === alone ? half.data?.start : null }
  const said = !way ? null : way.start === null || way.end === null ? t('bases.whole.way.gone') : way.steps === null ? t('bases.whole.way.none') : way.steps.length === 0 ? t('bases.whole.way.same') : t('bases.whole.way.steps', { count: way.steps.length, number: new Intl.NumberFormat(language).format(way.steps.length) })
  useHeard(() => said, { when: `${start} ${end} ${said}`, isAnswer: true })
  return (
    <div className="space-y-3">
      <h3 className="font-semibold">{t('bases.whole.way')}</h3>
      {(['start', 'end'] as const).map((side) => {
        const chosen = asked[side]
        const thing = ends[side]
        return chosen === null ? (
          <PickThing key={side} area={area.id} base={base.id} view={view} query={query} label={t(`bases.whole.way.${side}`)} onPick={({ id }) => go({ [side]: id })} />
        ) : (
          <div key={side} data-end={side}>
            <p id={`way-${side}`} className="mb-1 text-secondary">{t(`bases.whole.way.${side}`)}</p>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <bdi className="min-w-0 font-medium wrap-anywhere">{thing ? calledIn(view, thing) : thing === undefined ? '…' : t('bases.whole.way.unknown')}</bdi>
              <Button aria-describedby={`way-${side}`} onClick={() => go({ [side]: null })}>{t('bases.whole.way.other')}</Button>
            </div>
          </div>
        )
      })}
      {isAsked && !way && (known.error ? <Failed {...known} /> : <Waiting isLost={known.isLost} />)}
      {way && (
        <div data-way={way.steps?.length ?? 'none'} className="space-y-2">
          {things && things.length > 1 && (
            <p className="wrap-anywhere">
              <span className="font-medium">{t('bases.whole.way.shortest')}</span> {[way.start!, ...way.steps!.map(({ to }) => to)].map(({ name }) => visible(name)).join(' → ')}
            </p>
          )}
          <p className="text-secondary">{said}</p>
          <NotAsked sources={way.notAsked} />
          {way.isPart && <p className="text-secondary">{t('bases.whole.part')}</p>}
          <ol className="space-y-2 empty:hidden">
            {(way.steps ?? []).map(({ fact }) => (
              <li key={fact.id} className="border-t border-subtle pt-2 wrap-anywhere">
                <Sentence map={view} fact={fact} onPress={(id) => go({ thing: id })} /> <FactSourceLink area={area.id} base={base} version={view.version} fact={fact} className="text-secondary underline underline-offset-2" />
              </li>
            ))}
          </ol>
        </div>
      )}
    </div>
  )
}
