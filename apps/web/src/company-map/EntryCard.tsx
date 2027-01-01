/**
 * The head of an entry of the company map (CMP-4): what it is called, what it means in plain words, how it is worked out, and the facts that
 * somebody asks for before they decide. Everything else of it stands below (`EntryView`).
 */
import { useEffect, useMemo, useState, type ReactNode, type Ref } from 'react'
import { KNOWN_ANSWER } from '@nexgile/agent-ontology/entry'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatList } from '../format'
import { ShellLink } from '../shell/ShellLink'
import { CARD } from '../studio/layout'
import { entryName, kindWord, ownerWords, rowsOf } from '../studio/ontology/entry-words'
import type { MapCalls } from '../studio/ontology/map-calls'
import type { MapEntry, MapKey } from '../studio/ontology/map-entry'
import { useMapText } from '../studio/ontology/map-text'
import { LINK } from '../studio/ontology/parts'
import { keyText } from '../studio/ontology/place'
import { Columns } from '../studio/ontology/questions/AskedCards'
import { numberWords } from '../studio/ontology/questions/asked-words'
import { CHIP, sourceName, StateChip } from './Chips'
import { namedIn, objectsIn, plainOf } from './plain'

export type Content = Readonly<Record<string, unknown>>
const NOTHING_READ: ReadonlyMap<string, Content> = new Map()

/** The objects whose fields an entry names, so that the sentence has the names that people gave the fields. One that cannot be read leaves its fields as they are written. */
export function useObjects(calls: Pick<MapCalls, 'get'>, ids: readonly string[]): ReadonlyMap<string, Content> {
  const wanted = ids.join(' ')
  const [read, setRead] = useState<{ of: string; objects: ReadonlyMap<string, Content> } | null>(null)
  useEffect(() => {
    const names = wanted.split(' ').filter((one) => one !== '')
    if (names.length === 0) return
    const stop = new AbortController()
    void Promise.all(names.map((id) => calls.get({ kind: 'object', id }, stop.signal).then(({ content, title }) => [[`object/${id}`, { title, ...content }] as const], () => []))).then((found) => {
      if (!stop.signal.aborted) setRead({ of: wanted, objects: new Map(found.flat()) })
    })
    return () => stop.abort()
  }, [calls, wanted])
  return read !== null && read.of === wanted ? read.objects : NOTHING_READ
}

interface Fact { name: string; label: string; value: ReactNode }

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((one) => textOf(one) ?? []) : [])

/** Who put these words into the map, and when. */
function useWrittenBy(entry: MapEntry): string {
  const t = useMapText()
  const wrote = entry.history.find(({ decision }) => decision === 'write' || decision === 'change' || decision === 'take')
  if (wrote?.person) return t('companyMap.card.writtenBy', { name: wrote.person.name, day: formatDate(wrote.at) })
  const isFound = entry.origins.some(({ foundBy }) => foundBy !== null && foundBy.method !== 'person')
  return t(isFound && !wrote ? 'companyMap.card.foundBy' : 'companyMap.card.written', { day: formatDate(wrote?.at ?? entry.updatedAt) })
}

export interface EntryCardProps {
  entry: MapEntry
  calls: Pick<MapCalls, 'get'>
  heading: Ref<HTMLHeadingElement>
  hrefOf(key: MapKey): string
  /** The part of the company, with the way to say another one. */
  area?: ReactNode
  /** How many places use it, where the map knows that. */
  usedBy?: ReactNode
  onAnswer?: ((field: string | null) => void) | undefined
}

export function EntryCard({ entry, calls, heading, hrefOf, area, usedBy, onAnswer }: EntryCardProps) {
  const t = useMapText()
  const { kind, content, checks } = entry
  const objects = useObjects(calls, objectsIn(kind, content))
  const named = useMemo(() => namedIn(entry, objects), [entry, objects])
  const sentences = useMemo(() => plainOf(t, entry, named), [t, entry, named])
  const by = useWrittenBy(entry)
  const description = textOf(content.description)
  const object = textOf(content.object)
  const words = kind === 'number' ? numberWords(t, { says: content, also: textsOf(content.also), owner: entry.owner }, named.columnsOf(object ?? '')) : null
  const failed = checks?.results.filter(({ outcome }) => outcome === 'failed').length ?? 0
  const isKnownRight = checks?.results.some(({ name, outcome }) => name === KNOWN_ANSWER && outcome === 'passed') ?? false
  const formula = textOf(content.formula)
  const valid = (content.valid ?? {}) as { from?: unknown; until?: unknown }
  const facts: Fact[] = [
    ...(words?.unit ? [{ name: 'unit', label: t('companyMap.card.countedIn'), value: words.unit }] : []),
    ...(entry.sources.length > 0 ? [{ name: 'sources', label: t('companyMap.card.sources', { count: entry.sources.length }), value: formatList([...new Set(entry.sources.map(sourceName))]) }] : []),
    { name: 'owner', label: t('studio.map.field.owner'), value: entry.ownerPerson?.name ?? ownerWords(t, entry.owner) },
    ...(textsOf(content.also).length > 0 && kind !== 'example' ? [{ name: 'also', label: t('studio.map.field.also'), value: formatList(textsOf(content.also).map((one) => written(one))) }] : []),
    ...(area !== undefined ? [{ name: 'area', label: t('companyMap.area'), value: area }] : textOf(entry.area) ? [{ name: 'area', label: t('companyMap.area'), value: entry.area }] : []),
    ...(words ? [{ name: 'known', label: t('companyMap.card.known'), value: words.known ?? t('companyMap.card.knownNone') }] : []),
    { name: 'checked', label: t('companyMap.card.checked'), value: checks === null ? t('companyMap.card.notChecked') : failed > 0 ? <span className="font-medium text-destructive">{t('companyMap.card.doNotFit', { count: failed })}</span> : <>{formatDate(checks.at)} <span className={`${CHIP} bg-success-tint text-success`}>{t(isKnownRight ? 'companyMap.card.agrees' : 'companyMap.card.fits')}</span></> },
    ...(usedBy === undefined ? [] : [{ name: 'uses', label: t('companyMap.card.usedBy'), value: usedBy }]),
    { name: 'risk', label: t('studio.map.filter.risk'), value: entry.alone === null ? t(`companyMap.risk.${entry.risk}`) : t('companyMap.risk.why', { risk: t(`companyMap.risk.${entry.risk}`), why: t(`companyMap.why.${entry.alone}`) }) },
    ...(textOf(valid.from) !== null || textOf(valid.until) !== null ? rowsOf(t, kind, { valid: content.valid }).map(({ label, lines }) => ({ name: 'valid', label, value: lines.join(' ') })) : []),
  ]
  return (
    <section className={CARD} data-entry-card={`${kind}/${entry.id}`}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <h2 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 text-title font-semibold outline-none wrap-anywhere">{entryName(entry)}</h2>
        <span className={`${CHIP} bg-sunken text-secondary`} data-entry-kind={kind}>{kindWord(t, kind)}</span>
        <StateChip item={entry} />
        <p className="ms-auto text-label-sm text-secondary" data-written-by="">{by}</p>
      </header>
      {entry.counts && entry.state !== 'approved' && entry.state !== 'outdated' && <p className="text-label-sm text-secondary" data-entry-counts="">{t('companyMap.card.stillCounts')}</p>}
      {description !== null && <p dir="auto" className="whitespace-pre-line text-label wrap-anywhere" data-entry-description="">{written(description)}</p>}
      {sentences.length > 0 && <p dir="auto" className="text-label wrap-anywhere" data-entry-plain="">{sentences.join(' ')}</p>}
      {formula !== null && (
        <pre dir="ltr" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" data-entry-formula="">{[written(formula), textOf(content.where) !== null && `where ${written(textOf(content.where)!)}`].filter(Boolean).join('\n')}</pre>
      )}
      {kind === 'example' && textOf(content.query) !== null && <pre dir="ltr" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" data-entry-formula="">{written(textOf(content.query)!)}</pre>}
      <dl className="@container text-label-sm">
        <div className="gap-x-8 @[36rem]:columns-2">
          {facts.map(({ name, label, value }) => (
            <div key={name} className="flex min-w-0 break-inside-avoid gap-3 border-b border-border py-1.5" data-entry-fact={name}>
              <dt className="w-32 shrink-0 text-secondary wrap-anywhere">{label}</dt>
              <dd dir="auto" className="min-w-0 flex-1 wrap-anywhere">{value}</dd>
            </div>
          ))}
        </div>
      </dl>
      {entry.more === true && <p className="text-label-sm text-secondary" data-entry-more="">{t('companyMap.card.more')}</p>}
      {kind === 'object' && Object.keys((content.fields ?? {}) as object).length > 0 && <Columns entry={entry} asked={null} hrefOf={hrefOf} onAnswer={onAnswer} />}
      {kind !== 'object' && entry.names.length > 0 && (
        <p className="flex min-w-0 flex-wrap gap-x-3 gap-y-1 text-label-sm" data-entry-builds-on="">
          <span className="text-secondary">{t('studio.map.part.names')}</span>
          {entry.names.filter(({ state }) => state !== null).map((one) => <ShellLink key={keyText(one)} href={hrefOf(one)} dir="auto" className={`${LINK} min-w-0 wrap-anywhere`}>{entryName(one)}</ShellLink>)}
        </p>
      )}
    </section>
  )
}
