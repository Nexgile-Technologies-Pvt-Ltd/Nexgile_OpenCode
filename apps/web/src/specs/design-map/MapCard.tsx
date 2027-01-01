/**
 * The card under the map (DGN-4): what is known of the part that was pressed, or of the feature that the person looks at. Everything behind it is one press
 * away, with its number: the features, the open flags, the open work, the tests, the design and the code.
 *
 * Over the list the same card stands at the top.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, MapPin, X } from 'lucide-react'
import type { DesignMap, DesignMapBox, MapAbout, MapFeature } from '@nexgile/platform-client'
import { formatList, formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { WaitsBeside } from '../../shell/LoadingState'
import { ShellLink, SpecsProblemNotice } from '../components/parts'
import { openSheet } from '../components/sheet-address'
import { featurePath } from '../paths'
import type { At } from './AboutLists'
import { boxSheet, LIVES_TABS, livesSheet, type BoxTab, type LivesTab } from './map-address'
import { byWords, openWords } from './map-feature-words'
import { featuresOn, hasOpen, withBelow, type MapFeatureIndex } from './map-features'
import { itemOf } from './map-model'
import { signOf } from './map-states'
import { KIND_KEYS } from './map-words'
import type { ReadAbout } from './useMapFeatures'

function Ways<T extends string>({ name, ways, open }: { name: string; ways: Array<{ id: T; words: string } | null>; open(id: T, from: Element): void }) {
  const { t } = useTranslation()
  return (
    <div className="map-ways" role="group" aria-label={t('specs.designMap.box.tabsOf', { name })}>
      {ways.map((way) => way && <button key={way.id} type="button" onClick={(event) => open(way.id, event.currentTarget)} data-map-way={way.id}>{way.words}</button>)}
    </div>
  )
}

/** The name of a thing, and how many there are when that is known. */
function useCounted() {
  const { t } = useTranslation()
  return (key: string, count: number | undefined): string => (count === undefined || count === 0 ? t(key) : t('specs.designMap.box.withCount', { name: t(key), number: formatNumber(count) }))
}

export interface CardFocus {
  /** What the last press asks of the card, which may only come with it: to take the focus, or to be in view. */
  asked: { current: 'focus' | 'view' | null }
  round: number
}

/** A press brings the card into view, and one by the keyboard leads into it; `pressed` is what the person came from, where closing leads back to. */
export function useCardFocus() {
  const asked = useRef<'focus' | 'view' | null>(null)
  const pressed = useRef<Element | null>(null)
  const [round, setRound] = useState(0)
  const leadsToCard = useCallback((from: Element) => {
    pressed.current = from
    asked.current = from.matches(':focus-visible') ? 'focus' : 'view'
    setRound((was) => was + 1)
  }, [])
  return { focus: useMemo((): CardFocus => ({ asked, round }), [round]), pressed, leadsToCard }
}

const isFirstRead = ({ about, problem }: ReadAbout): boolean => about === null && problem === null

interface CardProps {
  /** Each press by the keyboard leads into the card. */
  focus: CardFocus
  onClose(): void
  closes: string
  is: string
  title: ReactNode
  children: ReactNode
  ways: ReactNode
  /** The numbers in `ways` are still asked for: on a phone they need one more line. */
  waits: boolean
}
function Card({ focus, onClose, closes, is, title, children, ways, waits }: CardProps) {
  const heading = useRef<HTMLHeadingElement>(null)
  useEffect(() => {
    if (focus.asked.current === 'focus') heading.current?.focus()
    else if (focus.asked.current === 'view') heading.current?.closest('section')?.scrollIntoView({ block: 'nearest' })
    focus.asked.current = null
  }, [focus])
  return (
    <section
      className="map-card"
      aria-labelledby="map-card-name"
      onKeyDown={(event) => {
        if (event.key !== 'Escape' || event.defaultPrevented) return
        event.preventDefault()
        onClose()
      }}
      data-map-card={is}
      data-print-hide=""
    >
      <div className="map-card-head">
        <h2 ref={heading} id="map-card-name" tabIndex={-1} dir="auto">{title}</h2>
        {waits && <WaitsBeside />}
        {ways}
        <button type="button" className="map-card-close" aria-label={closes} title={closes} onClick={onClose} data-map-card-close=""><X aria-hidden="true" /></button>
      </div>
      {waits && <div className="absolute size-0" data-answer-waits="" />}
      {children}
    </section>
  )
}

export interface PartCardProps {
  system: DesignMap
  box: DesignMapBox
  index: MapFeatureIndex
  read: ReadAbout
  /** What this person may see of a box. */
  tabs: readonly BoxTab[]
  focus: CardFocus
  onClose(): void
}
export function PartCard({ system, box, index, read, tabs, focus, onClose }: PartCardProps) {
  const { t } = useTranslation()
  const counted = useCounted()
  const { about } = read
  const features = featuresOn(index, [box.id, ...system.boxes.flatMap((b) => (b.parent === box.id ? [b.id] : []))])
  const state = signOf(t, box, { show: 'state', failed: system.failed })
  const words: Partial<Record<BoxTab, string>> = {
    text: t('specs.designMap.box.text'),
    features: features.length === 0 ? t('specs.designMap.box.features') : t('specs.designMap.features.count', { count: features.length }),
    flags: counted('specs.designMap.box.flags', about?.flags.count),
    work: counted('specs.designMap.box.work', about?.work.count),
    tests: counted('specs.designMap.box.tests', about?.tests?.count),
    code: about && about.code.files > 0 ? t('specs.designMap.box.codeFiles', { count: about.code.files, number: formatNumber(about.code.files) }) : t('specs.designMap.box.code'),
  }
  return (
    <Card
      focus={focus}
      onClose={onClose}
      closes={t('specs.designMap.features.closeCard')}
      waits={isFirstRead(read)}
      is="part"
      title={<>{box.name}{state && <span className="map-row-state" data-state={state.is}>{state.words}</span>}</>}
      ways={<Ways name={box.name} ways={tabs.map((id) => (words[id] === undefined ? null : { id, words: words[id] }))} open={(tab, from) => openSheet(boxSheet(box.id, tab), { from })} />}
    >
      <p dir="auto" className="map-card-line">{box.line ?? t(KIND_KEYS[box.kind])}</p>
      {read.problem && !read.problem.gone && <SpecsProblemNotice problem={read.problem} onRetry={() => void read.reload()} retrying={read.isReading} />}
    </Card>
  )
}

export interface FeatureCardProps {
  system: DesignMap
  feature: MapFeature
  index: MapFeatureIndex
  at: At
  read: ReadAbout
  locale: string
  focus: CardFocus
  onClose(): void
  /** Null for somebody who may not say it. */
  onPlace: (() => void) | null
  /** What this person may see of it. */
  tabs?: readonly LivesTab[]
  /** For somebody with a part of the project: what says where it lives is not told to them. */
  isPartly?: boolean
}
export function FeatureCard({ system, feature, index, at, read, locale, focus, onClose, onPlace, tabs = LIVES_TABS, isPartly = false }: FeatureCardProps) {
  const { t } = useTranslation()
  const counted = useCounted()
  const { about } = read
  const all = withBelow(index, feature.id)
  const names = new Map(system.boxes.map((b) => [b.id, b.name]))
  /** Each part once, with what says it; of a group of features those of all of them. */
  const places = [...Map.groupBy(all.flatMap((f) => f.boxes.map((b) => ({ ...b, feature: f }))), (b) => b.box)].flatMap(([box, on]) => (names.has(box) ? [{ box, name: names.get(box)!, on }] : []))
  const isGroup = all.length > 1
  const ways: Array<{ id: LivesTab; words: string }> = [
    { id: 'flags', words: counted('specs.designMap.box.flags', about?.flags.count) },
    { id: 'work', words: counted('specs.designMap.box.work', about?.work.count) },
    { id: 'tests', words: counted('specs.designMap.box.tests', about?.tests?.count) },
    { id: 'design', words: counted('specs.designMap.box.design', about?.designs.length) },
    { id: 'code', words: about && about.code.files > 0 ? t('specs.designMap.box.codeFiles', { count: about.code.files, number: formatNumber(about.code.files) }) : t('specs.designMap.box.code') },
  ]
  return (
    <Card
      focus={focus}
      onClose={onClose}
      closes={t('specs.designMap.features.showAll')}
      waits={isFirstRead(read)}
      is="feature"
      title={<>{feature.title}<span className="map-row-state" data-state={hasOpen(feature) ? 'differs' : undefined}>{openWords(t, feature)}</span></>}
      ways={
        <>
          <Ways name={feature.title} ways={ways.filter(({ id }) => tabs.includes(id))} open={(tab, from) => openSheet(livesSheet(feature.id, tab), { from })} />
          <ShellLink href={featurePath(at.orgSlug, at.projectKey, feature.name)} className="connections-action map-card-page" data-map-card-page=""><ExternalLink aria-hidden="true" className="size-4 shrink-0" />{t('specs.designMap.features.page')}</ShellLink>
        </>
      }
    >
      <div className="map-card-line">
        {places.length === 0 ? <span data-map-lives="none">{t('specs.designMap.features.nowhere')}</span> : (
          <span data-map-lives={places.length}>
            {t('specs.designMap.features.livesOn')}{' '}
            {isGroup || isPartly ? <bdi>{formatList(places.map((p) => p.name), { locale })}</bdi> : places.map(({ box, name, on }, i) => (
              <span key={box} data-map-lives-on={box}>{i > 0 && '; '}<bdi>{name}</bdi> ({byWords(t, on[0]!, feature.said, locale)})</span>
            ))}
          </span>
        )}
        {feature.lost.length > 0 && <span data-map-lost={feature.lost.length}>{t('specs.designMap.features.lost', { names: formatList(feature.lost, { locale }) })}</span>}
        {onPlace && <SecondaryButton className="map-legend-button gap-1.5" onClick={onPlace} data-map-place=""><MapPin aria-hidden="true" className="size-4" />{t('specs.designMap.features.say')}</SecondaryButton>}
      </div>
      {about && about.way.length > 0 && <Way way={about.way} names={names} />}
      {read.problem && !read.problem.gone && <SpecsProblemNotice problem={read.problem} onRetry={() => void read.reload()} retrying={read.isReading} />}
    </Card>
  )
}

/** How a request goes, in the words of the design; the numbers stand on the map too. */
function Way({ way, names }: { way: MapAbout['way']; names: ReadonlyMap<string, string> }) {
  const { t } = useTranslation()
  return (
    <section className="map-way" aria-label={t('specs.designMap.features.way')} tabIndex={0} data-map-way-steps={way.length}>
      <h3>{t('specs.designMap.features.way')}</h3>
      <ol>
        {way.map((step, at) => (
          <li key={at}>
            <span aria-hidden="true" className="map-way-number">{at + 1}</span>
            <span><span dir="auto">{step.words}</span>{step.boxes.length > 0 && <span className="text-muted-foreground"> <bdi>{step.boxes.flatMap((id) => names.get(id) ?? []).join(', ')}</bdi></span>}</span>
          </li>
        ))}
      </ol>
    </section>
  )
}
