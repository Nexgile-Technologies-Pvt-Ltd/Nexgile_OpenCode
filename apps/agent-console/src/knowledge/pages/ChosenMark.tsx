/** What somebody has chosen in the picture of all facts (KNW-5), in words: how much is in it, what it is joined with, and where one goes on from here. */
import { useId } from 'react'
import { useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { LinkButton } from '../../ui/Link.tsx'
import { factsPath } from '../address.ts'
import { linkWords } from '../facts.ts'
import { type Mark, type Scene, linesAt, type SceneCircle } from '../whole/scene.ts'
import { aboutOf, factsText } from '../whole/words.ts'
import type { OfWhole } from './WholeFacts.tsx'

/** So many of its relations stand here, the strongest ones. */
const RELATIONS = 6

export function ChosenMark({ area, base, view, go, tableAt, scene, mark, onMark, onCloser }: OfWhole & { scene: Scene; mark: Mark; onMark(mark: Mark): void; onCloser(place: string): void }) {
  const texts = useTexts()
  const { t } = texts
  const id = useId()
  const line = mark.is === 'line' ? scene.lines.find(({ key }) => key === mark.key) : undefined
  const circle = mark.is === 'circle' ? scene.byPlace.get(mark.place) : undefined
  const one = line ?? circle
  if (!one) return null
  const [title, ...more] = aboutOf(texts, view, one, scene)
  const joined = circle ? linesAt(scene, circle.place) : []
  return (
    <section aria-labelledby={id} data-chosen={circle?.place ?? line!.key} className="space-y-2 rounded-lg border bg-paper p-3 text-label">
      <h2 id={id} className="font-semibold wrap-anywhere">
        <bdi>{title}</bdi>
      </h2>
      <p className="text-secondary">{more.join(' · ')}</p>
      <div className="flex flex-wrap gap-2 empty:hidden">
        {circle?.opens && (
          <Button look="main" onClick={() => onCloser(circle.place)}>
            {t('bases.whole.goCloser')}
          </Button>
        )}
        {circle?.opens && <LinkButton to={tableAt('things', circle.what === 'kind' ? { of: circle.kind } : { place: circle.place })}>{t('bases.whole.itsThings')}</LinkButton>}
        {circle?.thing && !circle.opens && (
          <>
            <LinkButton look="main" to={factsPath(area.id, base.id, '', { thing: circle.thing.id })}>
              {t('bases.whole.itsFacts')}
            </LinkButton>
            <Button onClick={() => go({ start: circle.thing!.id })}>{t('bases.whole.way.from.here')}</Button>
            <Button onClick={() => go({ end: circle.thing!.id })}>{t('bases.whole.way.to.here')}</Button>
          </>
        )}
        {line && <FactsOfLine tableAt={tableAt} from={scene.byPlace.get(line.from)!} to={scene.byPlace.get(line.to)!} link={line.link} />}
      </div>
      {joined.length > 0 && (
        <ul aria-label={t('bases.whole.joined')} className="space-y-0.5">
          {joined.slice(0, RELATIONS).map(({ key, from, to, link, facts }) => {
            const isBack = to === circle!.place && from !== to
            const other = scene.byPlace.get(isBack ? from : to)!
            return (
              <li key={key} className="wrap-anywhere">
                {linkWords(view, link, isBack)}{' '}
                <button type="button" onClick={() => onMark({ is: 'circle', place: other.place })} className="inline max-w-full text-start font-medium underline decoration-control underline-offset-2 wrap-anywhere hover:decoration-current pointer-coarse:min-h-11">
                  <bdi>{other.title}</bdi>
                </button>{' '}
                <span className="text-secondary">{factsText(texts, facts)}</span>
              </li>
            )
          })}
          {joined.length > RELATIONS && <li className="text-secondary">{t('bases.whole.joined.more', { count: joined.length - RELATIONS })}</li>}
        </ul>
      )}
    </section>
  )
}

/** Between two kinds, the list of these facts. Between two groups there is none, so those of their kinds. */
function FactsOfLine({ tableAt, from, to, link }: Pick<OfWhole, 'tableAt'> & { from: SceneCircle; to: SceneCircle; link: string }) {
  const { t } = useTexts()
  const isWhole = from.what === 'kind' && to.what === 'kind'
  return <LinkButton to={tableAt('facts', { from: from.kind, to: to.kind }, { links: [link] })}>{t(isWhole ? 'bases.whole.theseFacts' : 'bases.whole.theirFacts')}</LinkButton>
}
