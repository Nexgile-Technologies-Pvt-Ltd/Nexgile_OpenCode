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

export function FeaturePlacesView({ orgSlug, projectKey, answer, chosen, onChoose }: FeaturePlacesProps) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const shown = shownFor(answer, chosen)
  const live = answer.places.filter((p) => p.state === 'live').length
  return (
    <section aria-label={t('specs.places.one.region')} className="flex min-w-0 flex-col gap-2" data-feature-places={live}>
      <div className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 text-label-sm">
        <ShellLink href={placesPath(orgSlug, projectKey)} title={t('specs.places.one.matrix')} className="min-w-0 rounded-sm text-foreground/80 underline underline-offset-2 wrap-anywhere hover:text-accent" data-feature-places-line="">
          {t('specs.places.one.line', { live: formatNumber(live), all: formatNumber(answer.places.length), word: wordOf(answer.word, t) })}
        </ShellLink>
        <span className="flex min-w-0 items-center gap-2">
          <label htmlFor="feature-show-for" className="shrink-0">{t('specs.places.one.showFor')}</label>
          <select id="feature-show-for" className={`${SPECS_FIELD} max-w-56 truncate`} value={shown ? shown.place.id : ''} onChange={(event) => onChoose(event.target.value || null)} aria-label={t('specs.places.one.showForLabel')} data-feature-show-for="">
            <option value="">{t('specs.places.one.nobody')}</option>
            <PlaceOptions places={answer.places} />
          </select>
        </span>
      </div>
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
    </section>
  )
}

export function FeaturePlacesPanel({ client, orgId, orgSlug, projectId, projectKey, documentId }: { client: SpecsClient; orgId: string; orgSlug: string; projectId: string; projectKey: string; documentId: string }) {
  const on = useFlag('specs.places', orgId)
  const [answer, setAnswer] = useState<FeaturePlaces | null>(null)
  const [problem, setProblem] = useState<PlaceProblem | null>(null)
  const [chosen, setChosen] = useState(() => rememberedPlace(projectId))
  const round = useRef(0)
  const read = useCallback(async () => {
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
  }, [client, orgId, documentId])
  useEffect(() => {
    if (!on) return
    void read()
    return () => {
      round.current += 1
    }
  }, [on, read])
  useProjectEvents(orgId, on ? projectId : null, () => void read())
  if (!on) return null
  if (problem && !answer) return <SpecsProblemNotice problem={problem} onRetry={() => void read()} />
  if (!answer || answer.places.length === 0) return null
  const choose = (placeId: string | null) => {
    rememberPlace(projectId, placeId)
    setChosen(placeId)
  }
  return <FeaturePlacesView orgSlug={orgSlug} projectKey={projectKey} answer={answer} chosen={chosen} onChoose={choose} />
}
