/** What the facts say about a thing, as an agent hears it: a list, and beside it a picture of what lies around the thing. */
import { useId, useMemo, useRef, useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { Search } from 'lucide-react'
import type { PackageModel } from '@nexgile/agent-spec/files'
import { factsAbout, thingsCalled, waysBetween, type FactGraph, type GraphThing, type PlacedFact } from '@nexgile/agent-spec/graph'
import { PACKAGE_LIMITS } from '@nexgile/agent-spec/schema'
import { formatNumber } from '../../format'
import { SecondaryButton, TextField } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK } from '../changes/parts'
import { CARD, SECTION_TITLE } from '../layout'
import { kindOf, relationOf } from './facts'

/** So many facts one question gives, the nearest first. */
const MOST = 50
/** So many things stand around the one in the middle. The list has all of them. */
const AROUND = 10

export interface FactsPlace { thing?: string | null; to?: string | null }
interface Props { graph: FactGraph; model: PackageModel; thing: string; to: string; hrefOf(place: FactsPlace): string; documentHref(id: string): string }

export function LookUp({ graph, model, thing, to, hrefOf, documentHref }: Props) {
  const { t } = useTranslation()
  const id = useId()
  const [asked, setAsked] = useState({ thing, to })
  const [isMissing, setMissing] = useState(false)
  const box = useRef<HTMLInputElement>(null)
  const from = useMemo(() => thingsCalled(graph, thing), [graph, thing])
  const other = useMemo(() => (to === '' ? null : thingsCalled(graph, to)), [graph, to])
  const found = useMemo(() => {
    if (thing === '' || from.things.length === 0 || other?.things.length === 0) return { facts: [], more: false }
    return other ? waysBetween(graph, from.things, other.things, PACKAGE_LIMITS.factSteps, MOST) : factsAbout(graph, from.things, 1, MOST)
  }, [graph, thing, from, other])
  const nameOf = (thingId: string) => graph.things.get(thingId)?.names[0] ?? thingId
  const ask = (event: FormEvent) => {
    event.preventDefault()
    setMissing(asked.thing.trim() === '')
    if (asked.thing.trim() === '') return box.current?.focus()
    navigateShell(hrefOf({ thing: asked.thing.trim(), to: asked.to.trim() }))
  }
  const said = thing === '' ? null
    : from.things.length === 0 ? t('studio.facts.look.unknown', { name: thing })
    : other?.things.length === 0 ? t('studio.facts.look.unknown', { name: to })
    : found.facts.length === 0 ? t(other ? 'studio.facts.look.noWay' : 'studio.facts.look.nothing')
    : `${t('studio.facts.look.found', { count: found.facts.length, number: formatNumber(found.facts.length) })}${found.more ? ` ${t('studio.facts.look.more')}` : ''}`
  return (
    <section aria-labelledby={`${id}-title`} className={CARD} data-look-up="">
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id={`${id}-title`} className={SECTION_TITLE}>{t('studio.facts.look.title')}</h3>
        <p className="text-label-sm text-secondary">{t('studio.facts.look.about')}</p>
      </div>
      <form onSubmit={ask} className="flex min-w-0 flex-col items-stretch gap-2 sm:flex-row sm:items-end">
        <div className="min-w-0 flex-1"><TextField ref={box} id={`${id}-thing`} label={t('studio.facts.look.thing')} dir="auto" value={asked.thing} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={({ target }) => { setMissing(false); setAsked({ ...asked, thing: target.value }) }} error={isMissing ? t('studio.facts.look.empty') : null} data-look-thing="" /></div>
        <div className="min-w-0 flex-1"><TextField id={`${id}-to`} label={t('studio.facts.look.to')} dir="auto" value={asked.to} maxLength={PACKAGE_LIMITS.title} autoComplete="off" onChange={({ target }) => setAsked({ ...asked, to: target.value })} data-look-to="" /></div>
        <SecondaryButton type="submit" className="gap-1.5" data-look=""><Search aria-hidden="true" className="size-4 shrink-0" />{t('studio.facts.look.ask')}</SecondaryButton>
      </form>
      <div role="status" className="min-w-0 empty:sr-only">
        {said !== null && <p className="text-label-sm font-medium wrap-anywhere" data-found-facts={found.facts.length}>{said}</p>}
        {thing !== '' && from.things.length > 0 && !from.isExact && <p className="text-label-sm text-secondary">{t('studio.facts.look.similar')}</p>}
        {from.isExact && from.things.length > 1 && <p className="text-label-sm text-secondary" data-namesakes={from.things.length}>{t('studio.facts.look.several', { count: from.things.length, number: formatNumber(from.things.length) })}</p>}
      </div>
      {!other && from.things.slice(0, 3).map((one) => <Around key={one.id} graph={graph} model={model} thing={one} hrefOf={hrefOf} />)}
      {found.facts.length > 0 && (
        <ol role="list" className="flex min-w-0 flex-col gap-3">
          {found.facts.map(({ fact }) => (
            <li key={`${fact.document} ${fact.id}`} className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-background p-3" data-fact={`${fact.document}/${fact.id}`}>
              <p className="font-medium wrap-anywhere">
                <ShellLink href={hrefOf({ thing: fact.from })} className="text-accent"><bdi>{nameOf(fact.from)}</bdi></ShellLink> <bdi className="font-normal text-secondary">{relationOf(model, fact.link)}</bdi> <ShellLink href={hrefOf({ thing: fact.to })} className="text-accent"><bdi>{nameOf(fact.to)}</bdi></ShellLink>
              </p>
              {fact.contradicts && <p className="text-label-sm text-destructive">{t('studio.facts.contradicts')}</p>}
              <Words fact={fact} model={model} href={documentHref(fact.document)} />
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** The words of the document, and where they stand. */
export function Words({ fact: { words, document, place }, model, href, around }: { fact: Pick<PlacedFact, 'words' | 'document' | 'place'>; model: PackageModel; href: string; around?: string | null }) {
  const at = around?.indexOf(words) ?? -1
  return (
    <>
      <blockquote dir="auto" className="max-h-60 overflow-auto border-s-2 border-border ps-3 text-label-sm whitespace-pre-wrap wrap-anywhere">
        {around && at >= 0 ? <>{around.slice(0, at)}<mark className="rounded-sm bg-accent-tint px-0.5 text-foreground">{words}</mark>{around.slice(at + words.length)}</> : words}
      </blockquote>
      <p className="text-label-sm"><ShellLink href={href} className={LINK}><span dir="auto" className="wrap-anywhere">{model.documents[document]?.title ?? document}</span></ShellLink>{place !== '' && <span dir="auto" className="text-secondary wrap-anywhere"> · {place}</span>}</p>
    </>
  )
}

/** The thing in the middle, and what it is joined to around it. The list says the same in words, so the picture is only for the eyes. */
function Around({ graph, model, thing, hrefOf }: { graph: FactGraph; model: PackageModel; thing: GraphThing; hrefOf(place: FactsPlace): string }) {
  const { t } = useTranslation()
  const neighbours = new Map<string, PlacedFact[]>()
  for (const fact of thing.facts) {
    const there = fact.from === thing.id ? fact.to : fact.from
    neighbours.set(there, [...(neighbours.get(there) ?? []), fact])
  }
  const shown = [...neighbours].slice(0, AROUND)
  const places = shown.map((_, index) => {
    const angle = (index / shown.length) * 2 * Math.PI - Math.PI / 2 + (shown.length <= 2 ? Math.PI / 2 : 0)
    return { x: 50 + 36 * Math.cos(angle), y: 50 + 38 * Math.sin(angle) }
  })
  const node = 'absolute flex max-w-32 -translate-x-1/2 -translate-y-1/2 flex-col items-center rounded-lg border px-2 py-1 text-center text-label-sm sm:max-w-44'
  return (
    <div className="flex min-w-0 flex-col gap-1 rounded-lg border border-border bg-background p-3" data-around={thing.id}>
      <p className="wrap-anywhere"><bdi className="font-semibold">{thing.names[0]}</bdi> <span className="text-label-sm text-secondary"><bdi>{kindOf(model, thing.kind)}</bdi>{thing.about.length > 0 && <> · <bdi>{thing.about.join(' ')}</bdi></>}</span></p>
      {thing.names.length > 1 && <p className="text-label-sm text-secondary wrap-anywhere">{t('studio.facts.look.also', { names: thing.names.slice(1, 8).join(', ') })}</p>}
      <div aria-hidden="true" dir="ltr" className={`relative hidden min-w-0 sm:block ${shown.length <= 2 ? 'h-24' : 'h-80'}`} data-picture={shown.length}>
        <svg viewBox="0 0 100 100" preserveAspectRatio="none" className="absolute inset-0 size-full">
          {places.map(({ x, y }, index) => <line key={shown[index]![0]} x1="50" y1="50" x2={x} y2={y} vectorEffect="non-scaling-stroke" strokeWidth="1.5" strokeDasharray={shown[index]![1].some(({ contradicts }) => contradicts) ? '4 4' : undefined} className={shown[index]![1].some(({ contradicts }) => contradicts) ? 'stroke-[var(--destructive-solid)]' : 'stroke-[var(--border-control)]'} />)}
        </svg>
        <span className={`${node} border-accent bg-accent-tint font-semibold`} style={{ left: '50%', top: '50%' }}><bdi className="line-clamp-2 wrap-anywhere">{thing.names[0]}</bdi></span>
        {shown.map(([id, facts], index) => (
          <ShellLink key={id} tabIndex={-1} href={hrefOf({ thing: id })} className={`${node} border-border bg-raised hover:border-accent`} style={{ left: `${places[index]!.x}%`, top: `${places[index]!.y}%` }}>
            <bdi className="line-clamp-1 text-secondary wrap-anywhere">{relationOf(model, facts[0]!.link)}</bdi>
            <bdi className="line-clamp-2 font-medium wrap-anywhere">{graph.things.get(id)!.names[0]}</bdi>
          </ShellLink>
        ))}
      </div>
      {neighbours.size > AROUND && <p className="hidden text-label-sm text-secondary sm:block">{t('studio.facts.look.notInPicture', { count: neighbours.size - AROUND, number: formatNumber(neighbours.size - AROUND) })}</p>}
    </div>
  )
}
