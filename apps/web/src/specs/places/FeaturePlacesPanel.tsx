/**
 * RPL-7: on a feature's document, in how many places the feature is live, and Show for…: with a place chosen in which it
 * is not live, the page says so above the text, with the feature of the old system that counts there instead. The choice is
 * kept in the browser for each project, so that the next feature is read for the same place.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { FeaturePlaces } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useFlag } from '../../shell/flags'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { featurePath, placesPath } from '../paths'
import { useVersionTimes } from '../versions/parts'
import { placeName, placesProblem, rememberedPlace, rememberPlace, shownFor, wordOf, type PlaceProblem } from './model'
import { PlaceOptions } from './parts'

export interface FeaturePlacesProps {
  orgSlug: string
  projectKey: string
  answer: FeaturePlaces
  chosen: string | null
  onChoose(placeId: string | null): void
}

export const liveIn = (answer: Pick<FeaturePlaces, 'places'>): number => answer.places.filter((p) => p.state === 'live').length

/** "Live in 2 of 5 countries". */
export const liveWords = (answer: Pick<FeaturePlaces, 'places' | 'word'>, t: (key: string, values?: Record<string, unknown>) => string): string =>
  t('specs.places.one.line', { live: formatNumber(liveIn(answer)), all: formatNumber(answer.places.length), word: wordOf(answer.word, t) })

/** In how many places it is live, and the choice of the place that the reader is about. */
export function FeaturePlacesLine({ orgSlug, projectKey, answer, chosen, onChoose }: FeaturePlacesProps) {
  const { t } = useTranslation()
  const shown = shownFor(answer, chosen)
  return (
    <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
      <ShellLink href={placesPath(orgSlug, projectKey)} title={t('specs.places.one.matrix')} className="min-w-0 rounded-sm text-foreground/80 underline underline-offset-2 wrap-anywhere hover:text-accent" data-feature-places-line="">
        {liveWords(answer, t)}
      </ShellLink>
      <span className="flex min-w-0 items-center gap-2">
        <label htmlFor="feature-show-for" className="shrink-0">{t('specs.places.one.showFor')}</label>
        <select id="feature-show-for" className={`${SPECS_FIELD} max-w-56 truncate`} value={shown ? shown.place.id : ''} onChange={(event) => onChoose(event.target.value || null)} aria-label={t('specs.places.one.showForLabel')} data-feature-show-for="">
          <option value="">{t('specs.places.one.nobody')}</option>
          <PlaceOptions places={answer.places} />
        </select>
      </span>
    </div>
  )
}

/** What counts in the chosen place, as long as one is chosen: whoever reads the text has to know it. */
export function ShownForPlace({ orgSlug, projectKey, answer, chosen }: Omit<FeaturePlacesProps, 'onChoose'>) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const shown = shownFor(answer, chosen)
  return (
    <div role="status" className="empty:hidden">
      {shown && (
        <div className={`flex min-w-0 flex-col gap-1 rounded-md border px-3 py-2 text-label-sm wrap-anywhere ${shown.counts === 'new' ? 'border-border bg-accent-tint' : 'border-info/50 bg-info-tint'}`} data-feature-shown-for={shown.place.state}>
          <p className="font-medium">{t(shown.key, { place: placeName(shown.place, shown.number, t), day: shown.place.since ? day(shown.place.since) : '' })}</p>
          {shown.counts !== 'new' && (shown.old.length === 0 ? (
            <p data-feature-no-old="">{t('specs.places.one.noOld')}</p>
          ) : (
            <>
              <p>{t(shown.counts === 'both' ? 'specs.places.one.oldToo' : 'specs.places.one.old')}</p>
              <ul className="flex min-w-0 list-disc flex-col gap-0.5 ps-5">
                {shown.old.map((o) => {
                  const words = t('specs.places.one.oldOf', { feature: o.name, system: o.system })
                  return <li key={`${o.planId}:${o.itemId}`} data-feature-old="">{o.link ? <ShellLink href={featurePath(orgSlug, o.link.projectKey, o.link.name)} className="rounded-sm text-accent underline underline-offset-2">{words}</ShellLink> : words}</li>
                })}
              </ul>
            </>
          ))}
        </div>
      )}
    </div>
  )
}

export function FeaturePlacesView(props: FeaturePlacesProps) {
  const { t } = useTranslation()
  return (
    <section aria-label={t('specs.places.one.region')} className="flex min-w-0 flex-col gap-2" data-feature-places={liveIn(props.answer)}>
      <FeaturePlacesLine {...props} />
      <ShownForPlace {...props} />
    </section>
  )
}

export interface FeaturePlacesRead {
  /** Null while it is read, and where the project has no places. */
  answer: FeaturePlaces | null
  problem: PlaceProblem | null
  /** It is not known yet whether there are any. */
  isReading: boolean
  read(): Promise<void>
  chosen: string | null
  choose(placeId: string | null): void
}

/** `documentId` null: nothing is read. */
export function useFeaturePlaces(client: SpecsClient, orgId: string, projectId: string, documentId: string | null): FeaturePlacesRead {
  const on = useFlag('specs.places', orgId) && documentId !== null
  const [answer, setAnswer] = useState<FeaturePlaces | null>(null)
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const [isRead, setRead] = useState(false)
  const [chosen, setChosen] = useState(() => rememberedPlace(projectId))
  const round = useRef(0)
  const read = useCallback(async () => {
    if (documentId === null) return
    const mine = ++round.current
    try {
      const found = await client.call('specs.places.ofFeature', { params: { orgId, documentId } })
      if (mine !== round.current) return
      setAnswer(found)
      setProblem(null)
    } catch (error) {
      if (mine !== round.current) return
      const why = placesProblem(error)
      // a document that is gone, or that they may no longer read, is for the page itself to say
      setProblem(why.gone || why.notAllowed ? null : why)
      if (why.gone || why.notAllowed) setAnswer(null)
    }
    setRead(true)
  }, [client, orgId, documentId])
  useEffect(() => {
    if (!on) return
    void read()
    return () => {
      round.current += 1
    }
  }, [on, read])
  useProjectEvents(orgId, on ? projectId : null, () => void read())
  const choose = (placeId: string | null) => {
    rememberPlace(projectId, placeId)
    setChosen(placeId)
  }
  return { answer: on && answer !== null && answer.places.length > 0 ? answer : null, problem: on ? problem : null, isReading: on && !isRead, read, chosen, choose }
}

/** On the screens of before; with the new ones the facts of the feature say it (`features/FeatureFacts.tsx`). It goes with the switch (#1883). */
export function FeaturePlacesPanel({ client, orgId, orgSlug, projectId, projectKey, documentId }: { client: SpecsClient; orgId: string; orgSlug: string; projectId: string; projectKey: string; documentId: string }) {
  const { answer, problem, read, chosen, choose } = useFeaturePlaces(client, orgId, projectId, documentId)
  if (problem && !answer) return <SpecsProblemNotice problem={problem} onRetry={() => void read()} />
  if (!answer) return null
  return <FeaturePlacesView orgSlug={orgSlug} projectKey={projectKey} answer={answer} chosen={chosen} onChoose={choose} />
}
