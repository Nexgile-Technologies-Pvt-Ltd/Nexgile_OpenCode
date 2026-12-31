/**
 * **Designs** for somebody with a role on a part of the project (DGN-4, docs/specs/areas.md): where their features live in the whole system. The documents
 * of the design are not theirs to read, so there is no text, no code and no page of a box here: a press on a feature or on a part of theirs shows its flags, its
 * work and its tests, as their own pages do. What is not theirs is a grey box without a word.
 */
import { useCallback, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecProjectDetail } from '@nexgile/platform-client'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { useSetFlag } from '../../shell/flags'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { openSheet, useSheet } from '../components/sheet-address'
import { useMedia } from '../hooks/use-media'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { featuresPath } from '../paths'
import { FeatureTray } from './FeatureTray'
import { LivesSheet, PartSheet } from './LivesSheet'
import { FeatureCard, PartCard, useCardFocus } from './MapCard'
import { Meanings } from './MapLegend'
import { MapList } from './MapList'
import { SMALL, useMeasure } from './MapPage'
import { MapPicture, type PictureFeatures } from './MapPicture'
import { boxSheet, PART_LIVES_TABS, PART_TABS, readBoxSheet, readLivesSheet, readMapPlace, withMapPlace, type MapPlace } from './map-address'
import { openWords } from './map-feature-words'
import { lookAt } from './map-features'
import { inOrder, shownMap } from './map-model'
import { isUnnamed, systemOfPart } from './map-part'
import { sceneOfMap } from './map-scene'
import { boxWords, spokenWords } from './map-words'
import { useMapAbout, useMapFeatures } from './useMapFeatures'
import './map.css'

const NEVER = () => null

export function PartMap({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  const search = useShellSearch()
  const place = useMemo(() => readMapPlace(search, 'features'), [search])
  const isSmall = useMedia(SMALL)
  const view = place.view === 'list' || (place.view !== 'map' && isSmall) ? 'list' : 'map'
  const at = useMemo(() => ({ orgSlug: org.slug, projectKey: project.key }), [org.slug, project.key])
  const features = useMapFeatures(client, org.orgId, project.id, useSetFlag('specs.full_depth', org.orgId))
  const { index } = features
  const system = useMemo(() => (features.answer?.part ? systemOfPart(features.answer.part) : null), [features.answer])
  const theirs = useMemo(() => new Set(system?.boxes.flatMap((b) => (isUnnamed(b) ? [] : [b.id]))), [system])
  const look = place.feature !== null && index?.byId.has(place.feature) ? place.feature : null
  const shown = useMemo(() => system && index && shownMap(system, null, { part: null, groups: [] }, 'features', false, { index, look, keep: theirs }), [system, index, look, theirs])
  const measure = useMeasure()
  const scene = useMemo(() => shown && sceneOfMap(shown, (item) => boxWords(t, item, shown.about), measure), [shown, t, measure])

  const go = useCallback((next: Partial<MapPlace>, { isStep = true } = {}) => navigateShell(`${window.location.pathname}${withMapPlace(window.location.search, next, 'features')}`, { replace: !isStep }), [])
  const [focus, setFocus] = useState<{ box: string; round: number } | null>(null)
  const { focus: cardFocus, pressed, leadsToCard } = useCardFocus()
  const latest = useRef({ look, on: place.on })
  latest.current = { look, on: place.on }
  const onPress = useCallback((id: string, from: Element) => {
    if (!theirs.has(id)) return
    const isShown = latest.current.on === id
    go({ on: isShown ? null : id, feature: null }, { isStep: false })
    if (!isShown) leadsToCard(from)
  }, [theirs, go, leadsToCard])
  const onFeature = useCallback((id: string | null, box: string | null, from: Element) => {
    if (id === null) return box === null ? undefined : openSheet(boxSheet(box, 'features'), { from })
    const isLooking = latest.current.look === id
    go({ feature: isLooking ? null : id, on: null })
    if (!isLooking) leadsToCard(from)
  }, [go, leadsToCard])

  const sheet = useSheet()
  const [boxOfSheet, livesOfSheet] = [readBoxSheet(sheet), readLivesSheet(sheet)]
  const lookedAt = look === null ? null : (index?.byId.get(look) ?? null)
  const picked = lookedAt || place.on === null || !theirs.has(place.on) ? null : (system?.boxes.find((b) => b.id === place.on) ?? null)
  const ofCard = lookedAt ? { feature: lookedAt.id } : picked ? { box: picked.id } : null
  const ofSheet = livesOfSheet && index?.byId.has(livesOfSheet.feature) ? { feature: livesOfSheet.feature } : boxOfSheet && theirs.has(boxOfSheet.box) ? { box: boxOfSheet.box } : null
  const isSame = JSON.stringify(ofCard) === JSON.stringify(ofSheet)
  const cardAbout = useMapAbout(client, org.orgId, project.id, ofCard, features.answer)
  const otherAbout = useMapAbout(client, org.orgId, project.id, isSame ? null : ofSheet, features.answer)
  const sheetAbout = isSame ? cardAbout : otherAbout
  const strong = useMemo(() => (shown && index && look !== null ? lookAt(shown, index, look) : null), [shown, index, look])
  const nameOf = useCallback((id: string) => system?.boxes.find((b) => b.id === id)?.name ?? '', [system])
  const pictureFeatures = useMemo((): PictureFeatures | undefined => index ? {
    look: strong,
    saysOf: (chip, box) => {
      const feature = chip.id === null ? null : index.byId.get(chip.id)
      return feature ? t('specs.designMap.features.mark', { title: feature.title, part: nameOf(box), state: openWords(t, feature) }) : t('specs.designMap.features.moreOn', { part: nameOf(box), more: chip.words })
    },
    onPress: onFeature,
    onGrab: null,
  } : undefined, [index, strong, t, nameOf, onFeature])
  const saysOf = useCallback((id: string) => {
    const item = shown && inOrder(shown).find((i) => i.id === id)
    return shown && item ? spokenWords(t, shown, item, locale) : ''
  }, [shown, t, locale])
  const closeCard = () => {
    const from = pressed.current
    const isInside = document.activeElement?.closest('[data-map-card]') != null
    go({ feature: null, on: null }, { isStep: look !== null })
    if (!isInside) return
    if (from?.isConnected) (from as SVGElement | HTMLElement).focus({ preventScroll: true })
    else if (picked) setFocus((was) => ({ box: picked.id, round: (was?.round ?? 0) + 1 }))
  }

  const onSpot = useCallback((spot: MapPlace['spot']) => go({ spot }, { isStep: false }), [go])
  const card = system && index && (lookedAt
    ? <FeatureCard system={system} feature={lookedAt} index={index} at={at} read={cardAbout} locale={locale} focus={cardFocus} onClose={closeCard} onPlace={null} tabs={PART_LIVES_TABS} isPartly />
    : picked && <PartCard system={system} box={picked} index={index} read={cardAbout} tabs={PART_TABS} focus={cardFocus} onClose={closeCard} />)
  const others = system ? system.boxes.length - theirs.size : 0
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="design" word="design">
      <div className="part-map" data-view={view} data-under-card={card ? '' : undefined} data-part-map={theirs.size}>
        {!system || !index || !shown || !scene ? (
          features.problem ? <SpecsProblemNotice problem={features.problem} onRetry={() => void features.reload()} retrying={features.isReading} />
            : features.answer ? <None words="specs.designMap.part.noMap" href={featuresPath(org.slug, project.key)} /> : <SkeletonRows rows={6} label={t('specs.designMap.loading')} />
        ) : system.boxes.length === 0 ? <None words="specs.designMap.part.noMap" href={featuresPath(org.slug, project.key)} /> : (
          <>
            <div className="part-map-bar">
              <p>{t(theirs.size === 0 ? 'specs.designMap.part.none' : 'specs.designMap.part.says', { count: theirs.size })}</p>
              <div className="map-switch" role="group" aria-label={t('specs.designMap.view.label')}>
                {(['map', 'list'] as const).map((one) => <button key={one} type="button" aria-pressed={view === one} onClick={() => one !== view && go({ view: one }, { isStep: false })} data-map-view={one}>{t(`specs.designMap.view.${one}`)}</button>)}
              </div>
            </div>
            {view === 'map' ? (
              <>
                <div className="map-stage"><MapPicture scene={scene} label={t('specs.designMap.picture', { name: t('specs.designMap.whole') })} spot={place.spot} onSpot={onSpot} saysOf={saysOf} workOf={NEVER} isOpen={NEVER} current={boxOfSheet?.box ?? picked?.id ?? null} focus={focus} onPress={onPress} features={pictureFeatures} /></div>
                <div className="map-legend"><div className="map-legend-says"><Meanings map={shown} release={null} /></div></div>
              </>
            ) : null}
            {card}
            <FeatureTray features={index.nowhere} look={look} onLook={(id, from) => onFeature(id, null, from)} onGrab={null} />
            {view === 'list' && (
              <>
                <MapList map={{ ...shown, items: shown.items.filter((i) => theirs.has(i.id)) }} label={t('specs.designMap.list.label')} current={boxOfSheet?.box ?? null} focus={focus} isOpen={NEVER} onPress={onPress} open={null} itemHref={() => ''} look={strong} onFeature={onFeature} />
                {others > 0 && <p className="text-label-sm text-muted-foreground" data-part-map-others={others}>{t('specs.designMap.part.others', { count: others })}</p>}
              </>
            )}
          </>
        )}
      </div>
      {sheet && livesOfSheet && <LivesSheet org={org} project={project} sheet={sheet} feature={livesOfSheet.feature} tab={livesOfSheet.tab} index={index} read={sheetAbout} isReading={features.isReading} tabs={PART_LIVES_TABS} />}
      {sheet && boxOfSheet && <PartSheet org={org} project={project} sheet={sheet} box={system?.boxes.find((b) => b.id === boxOfSheet.box && !isUnnamed(b)) ?? null} tab={boxOfSheet.tab} index={index} read={sheetAbout} isReading={features.isReading} onLook={(id) => go({ feature: id, on: null })} />}
    </ProjectFrame>
  )
}

function None({ words, href }: { words: string; href: string }) {
  const { t } = useTranslation()
  return (
    <div className="map-empty" data-part-map-none="">
      <p>{t(words)}</p>
      <ShellLink href={href} className="text-accent underline underline-offset-2 pointer-coarse:py-3">{t('specs.designMap.part.toFeatures')}</ShellLink>
    </div>
  )
}
