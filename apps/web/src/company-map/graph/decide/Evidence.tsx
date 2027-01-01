/**
 * What a proposal rests on (GRF-3): how sure a machine is, how many keys agree, three made-up keys in the same shape, the sentence of a document, and what speaks against it. Numbers and
 * keys that nobody has are all there is of a source here: no row of it was kept.
 */
import type { ReactNode } from 'react'
import type { Json } from '@nexgile/agent-spec/expr'
import { SURE } from '@nexgile/agent-ontology/entry'
import { written } from '@nexgile/agent-spec/signs'
import type { CompanyMapEntry, StudioMapPoint } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import * as v from '../../../studio/changes/values'
import { speakerOf } from '../../../studio/changes/phrase'
import { Origin, Points } from '../../../studio/ontology/EntryView'
import type { MapCalls } from '../../../studio/ontology/map-calls'
import { useMapText } from '../../../studio/ontology/map-text'
import { fieldsOf, textOf } from '../../../studio/ontology/questions/form-parts'
import { CHIP } from '../../Chips'
import { keyRows, type KeyRow } from '../../KeyTable'
import { type Content, type ReadEntries, useRead } from '../../read'
import { shareWord } from '../words'

/** One side of what belongs together: where its key lies, and a key as it looks there. */
interface Side { key: string; source: string; place: string | null; example: string; rule: string | null }
type Guess = StudioMapPoint & { evidence: NonNullable<StudioMapPoint['evidence']> }

export interface EvidenceProps {
  entry: CompanyMapEntry
  calls: Pick<MapCalls, 'get'>
  sourceOf(key: string): string
}

export function Evidence({ entry, calls, sourceOf }: EvidenceProps) {
  const t = useMapText()
  const { kind, content, open, origins } = entry
  const ends = kind === 'link' ? [fieldsOf(content.from), fieldsOf(content.to)] : []
  const read = useRead(calls, kind === 'thing' ? [`thing/${entry.id}`] : ends.flatMap(({ object, thing }) => (textOf(thing) ? [`thing/${textOf(thing)}`] : textOf(object) ? [`object/${textOf(object)}`] : [])))
  const say = speakerOf(t, 'action')
  const ruleOf = ({ rule, match }: KeyRow): string | null => (match === null && Object.keys(rule).length > 0 ? v.keyRule(rule as Json, say) : null)
  const guesses = open.filter((point): point is Guess => point.kind === 'guess' && point.evidence !== undefined)
  const sides: Side[] = kind === 'thing' ? sidesOfThing(content, read, guesses, ruleOf) : ends.map((end, at) => sideOfLink(end, read, guesses[0]?.evidence.examples?.[0]?.[at === 0 ? 'here' : 'there'] ?? '', ruleOf))
  const against = open.filter((point) => point.kind === 'warning')
  const asks = open.filter((point) => point.kind === 'question')
  const why = open.filter((point) => point.kind === 'guess')
  const sure = guesses.flatMap(({ evidence }) => evidence.sure ?? [])
  const papers = origins.filter((origin) => origin.kind === 'document')
  if (open.length === 0 && papers.length === 0) return null
  const isJoin = guesses.length > 0 && (kind === 'thing' || kind === 'link')
  const title = t(`companyMap.graph.decide.${isJoin ? (kind === 'thing' ? 'sameThing' : 'belongs') : 'restsOn'}`)
  /** The rule after which the keys of this guess agree: the one of its own source, or the one of the other side. */
  const ruleFor = ({ field }: Guess): string | undefined => {
    const name = field?.replace(/^in\./, '')
    return (sides.find((side) => side.key === name)?.rule ?? sides.filter((side) => kind === 'link' || !guesses.some((one) => one.field === `in.${side.key}`)).flatMap((side) => side.rule ?? [])[0]) ?? undefined
  }
  return (
    <div role="group" aria-label={title} className="flex min-w-0 flex-col gap-3 border-t border-border pt-3 text-label-sm" data-evidence={entry.kind}>
      {(guesses.length > 0 || papers.length > 0 || why.length > 0) && <div className="flex min-w-0 items-start justify-between gap-2">
        <h3 className="min-w-0 text-label font-semibold wrap-anywhere">{title}</h3>
        {sure.length > 0 && <Sure share={Math.min(...sure)} />}
      </div>}
      {/* before everything that speaks for it */}
      {against.length > 0 && <Part title={t('companyMap.graph.decide.against')} name="against"><Points points={against} entry={entry} /></Part>}
      {isJoin && (
        <>
          {/* of a link the sentence above says it already, with the columns */}
          {kind === 'thing' && <p className="wrap-anywhere">{t('companyMap.graph.decide.sameThingAbout', { title: written(entry.title) })}</p>}
          <ul role="list" className="flex min-w-0 flex-col gap-1.5" data-evidence-sides={sides.length}>
            {sides.map(({ key, source, place, example }, at) => (
              <li key={`${key} ${at}`} className="grid min-w-0 grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-3">
                <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{sourceOf(source)}</span>
                <code dir="ltr" className="row-span-2 max-w-36 text-end font-mono text-caption leading-5 wrap-anywhere" data-evidence-key="">{written(example)}</code>
                <code dir="ltr" className="min-w-0 font-mono text-caption leading-5 text-secondary wrap-anywhere">{place === null ? t('companyMap.keys.notSeen') : written(place)}</code>
              </li>
            ))}
          </ul>
          {guesses.map((one, at) => ({ ...one, at, keys: one.evidence.keys, rule: ruleFor(one) })).map(({ keys, field, rule, at }) => keys && (
            <p key={at} className="text-secondary wrap-anywhere" data-evidence-keys={`${keys.found}/${keys.of}`}>
              {guesses.length > 1 && field && <span className="font-medium">{sourceOf(field.replace(/^in\./, ''))}: </span>}
              {t(rule ? 'companyMap.graph.decide.keysByRule' : 'companyMap.graph.decide.keys', { found: formatNumber(keys.found), of: formatNumber(keys.of), count: keys.of, rule })}
            </p>
          ))}
          <Examples guesses={guesses} />
        </>
      )}
      {papers.length > 0 && <ul role="list" className="flex min-w-0 flex-col gap-3" data-evidence-papers={papers.length}>{papers.map((paper, at) => <Origin key={at} source={paper} />)}</ul>}
      {asks.length > 0 && <Part title={t('companyMap.graph.decide.asks')} name="asks"><Points points={asks} entry={entry} /></Part>}
      {isJoin && against.length === 0 && <p className="text-secondary" data-nothing-against="">{t('companyMap.graph.decide.nothingAgainst')}</p>}
      {why.length > 0 && (
        <details className="min-w-0" data-evidence-why="">
          <summary className="inline-flex cursor-pointer items-center rounded-sm font-medium text-accent outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">{t('companyMap.graph.decide.why')}</summary>
          <div className="mt-2"><Points points={why} entry={entry} /></div>
        </details>
      )}
    </div>
  )
}

/** In a list of many: how sure it is, and how many keys agree. */
export function Counted({ entry: { open } }: Pick<EvidenceProps, 'entry'>) {
  const t = useMapText()
  const all = open.flatMap(({ kind, evidence }) => (kind === 'guess' && evidence ? [evidence] : []))
  if (all.length === 0) return null
  const sure = all.flatMap((one) => one.sure ?? [])
  return (
    <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-counted={all.length}>
      {sure.length > 0 && <Sure share={Math.min(...sure)} />}
      {all.map(({ keys }, at) => keys && <span key={at}>{t('companyMap.graph.decide.keys', { found: formatNumber(keys.found), of: formatNumber(keys.of), count: keys.of })}</span>)}
    </p>
  )
}

/** In words for who cannot see the colour: the number itself says how sure, and its name what it is. */
export function Sure({ share }: { share: number }) {
  const t = useMapText()
  return <span className={`${CHIP} tabular-nums ${share >= SURE ? 'bg-success-tint text-success' : 'bg-info-tint text-info'}`} title={t('companyMap.graph.beside.share')} data-sure-share={share}><span className="sr-only">{t('companyMap.graph.beside.share')}: </span>{shareWord(share)}</span>
}

function Part({ title, name, children }: { title: string; name: string; children: ReactNode }) {
  return <div className="flex min-w-0 flex-col gap-2" data-evidence-part={name}><h4 className="font-semibold">{title}</h4>{children}</div>
}

/** The keys that were made up: the first ones stand beside where they lie, and here are all three with what they become. */
function Examples({ guesses }: { guesses: readonly Guess[] }) {
  const t = useMapText()
  const all = guesses.flatMap(({ evidence }) => evidence.examples ?? [])
  if (all.length === 0) return null
  return (
    <details className="min-w-0" data-evidence-examples={all.length}>
      <summary className="inline-flex cursor-pointer items-center rounded-sm font-medium text-accent outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11">{t('companyMap.graph.decide.examples', { count: all.length, number: formatNumber(all.length) })}</summary>
      <p className="mt-1 text-secondary">{t('companyMap.graph.decide.examplesAbout')}</p>
      <ul role="list" className="mt-1.5 flex min-w-0 flex-col gap-1">
        {all.map(({ here, there, common }, at) => (
          <li key={at} className="min-w-0 wrap-anywhere">{t('companyMap.graph.decide.becomes', { here: written(here), there: written(there), common: written(common) })}</li>
        ))}
      </ul>
    </details>
  )
}

function sidesOfThing(thing: Content, read: ReadEntries, guesses: readonly Guess[], ruleOf: (row: KeyRow) => string | null): Side[] {
  const own = new Map(guesses.flatMap(({ field, evidence }) => (field && evidence.examples?.[0] ? [[field.replace(/^in\./, ''), evidence.examples[0].here] as const] : [])))
  const other = guesses.flatMap(({ evidence }) => evidence.examples?.[0]?.there ?? [])[0] ?? ''
  return keyRows(thing, read).map((row) => ({ key: row.name, source: row.source, place: row.place, example: own.get(row.name) ?? own.get(row.source) ?? (row.leads || own.size === 0 ? other : ''), rule: ruleOf(row) }))
}
/** A side of a link is a table with its columns, or a thing, whose key lies where it leads. */
function sideOfLink(end: Content, read: ReadEntries, example: string, ruleOf: (row: KeyRow) => string | null): Side {
  const thing = textOf(end.thing)
  if (thing) {
    const content = read.get(`thing/${thing}`)
    const row = content && keyRows(content, read)[0]
    return { key: `thing/${thing}`, source: row?.source ?? '', place: row?.place ?? null, example, rule: row ? ruleOf(row) : null }
  }
  const object = textOf(end.object)
  const content = read.get(`object/${object}`)
  const fields = fieldsOf(content?.fields)
  const columns = (Array.isArray(end.fields) ? end.fields : []).map((field) => textOf(fieldsOf(fields[textOf(field)]).column) || textOf(field))
  const table = textOf(content?.table)
  return { key: `object/${object}`, source: textOf(fieldsOf(content?.questions).connection), place: table === '' ? null : [table, columns.join(' + ')].filter((part) => part !== '').join('.'), example, rule: null }
}
