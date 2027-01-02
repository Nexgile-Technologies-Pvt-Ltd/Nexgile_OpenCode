/**
 * The head of an entry of the company map (CMP-4): what it is called, what it means in plain words, how it is worked out, and the facts that
 * somebody asks for before they decide. Everything else of it stands below (`EntryView`).
 */
import { useMemo, type ReactNode, type Ref } from 'react'
import { KNOWN_ANSWER } from '@nexgile/agent-ontology/entry'
import { written } from '@nexgile/agent-spec/signs'
import { formatDate, formatList } from '../format'
import { Notice } from '../pages/page-parts'
import { useLate } from '../shell/late-code'
import { ShellLink } from '../shell/ShellLink'
import { CARD } from '../studio/layout'
import { rowsOf } from '../studio/ontology/entry-words'
import { entryName, kindWord } from '../studio/ontology/entry-name'
import type { MapCalls } from '../studio/ontology/map-calls'
import type { MapEntry, MapKey, MapKind } from '../studio/ontology/map-entry'
import { useMapText } from '../studio/ontology/map-text'
import { LINK_ALONE } from '../studio/ontology/parts'
import { keyText } from '../studio/ontology/place'
import { Columns } from '../studio/ontology/questions/AskedCards'
import { numberWords } from '../studio/ontology/questions/asked-words'
import { CHIP, StateChip } from './Chips'
import { GivenFrom } from './GivenFrom'
import { ownerWord, unitWord } from './graph/words'
import { KeyTable } from './KeyTable'
import { fieldsOfOthers, namedIn, plainOf, type Named } from './plain'
import { useRead } from './read'
import { ruleCode } from './rule-code'
import { useSourceName } from './sources'

interface Fact { name: string; label: string; value: ReactNode }

const textOf = (value: unknown): string | null => (typeof value === 'string' && value.trim() !== '' ? value.trim() : null)
const textsOf = (value: unknown): string[] => (Array.isArray(value) ? value.flatMap((one) => textOf(one) ?? []) : [])

const WRITES: ReadonlySet<string> = new Set(['write', 'change', 'take'])
const ENDS: ReadonlySet<string> = new Set(['take_out', 'stop', 'outdated'])
/**
 * The decision that put these words into the map, `digest`. After a change that somebody rejected the approved text stands again, and after going back an older one: it is not from whoever wrote
 * the change.
 */
export function wroteLast<D extends { decision: string; digest: string | null }>(history: readonly D[], digest: string | null): D | undefined {
  const at = history.findIndex(({ decision }) => decision === 'reject' || decision === 'back' || WRITES.has(decision))
  if (at < 0 || WRITES.has(history[at]!.decision)) return history[at]
  const older = history.slice(at + 1)
  if (history[at]!.decision === 'back') {
    const then = digest === null ? -1 : older.findIndex((one) => one.decision === 'approve' && one.digest === digest)
    return then < 0 ? undefined : wroteLast(older.slice(then + 1), digest)
  }
  const counted = older.findIndex(({ decision }) => decision === 'approve' || decision === 'back')
  return wroteLast(counted < 0 || older.slice(0, counted).some(({ decision }) => ENDS.has(decision)) ? older : older.slice(older[counted]!.decision === 'back' ? counted : counted + 1), digest)
}

/** Who put these words into the map, and when. */
function useWrittenBy(entry: MapEntry): string {
  const t = useMapText()
  const wrote = wroteLast(entry.history, entry.digest)
  if (wrote?.person) return t('companyMap.card.writtenBy', { name: wrote.person.name, day: formatDate(wrote.at) })
  const isFound = entry.origins.some(({ foundBy }) => foundBy !== null && foundBy.method !== 'person')
  return t(isFound && !wrote ? 'companyMap.card.foundBy' : 'companyMap.card.written', { day: formatDate(wrote?.at ?? entry.updatedAt) })
}

function useOthers(entry: MapEntry, calls: Pick<MapCalls, 'get'>) {
  // what the map does not have is not asked for
  const notThere = new Set(entry.names.filter(({ state }) => state === null).map(keyText))
  const read = useRead(calls, fieldsOfOthers(entry.kind, entry.content, entry.names).filter((key) => !notThere.has(key)))
  const nameOf = useSourceName()
  return { read, named: useMemo(() => namedIn(entry, read, nameOf), [entry, read, nameOf]) }
}
/** What the entries, the fields and the sources are called that this one names. */
export const useNamed = (entry: MapEntry, calls: Pick<MapCalls, 'get'>): Named => useOthers(entry, calls).named

function useSentences(entry: MapEntry, calls: Pick<MapCalls, 'get'>, isShort = false) {
  const t = useMapText()
  const { read, named } = useOthers(entry, calls)
  const cases = useLate(ruleCode, entry.kind === 'rule')
  return { named, read, sentences: useMemo(() => plainOf(t, entry, named, isShort), [t, entry, named, isShort, cases]) } // eslint-disable-line react-hooks/exhaustive-deps -- `plainOf` says more of a rule once its words are there
}
/** Of a thing each place is a line of its own, and of a rule each case, because somebody compares them. */
const IN_LINES: ReadonlySet<MapKind> = new Set(['thing', 'rule'])
/** They are in the language of the page, and so is their direction, also where one begins with a name in other letters. */
export function Sentences({ kind, of, isShort = false }: { kind: MapKind; of: readonly string[]; isShort?: boolean }) {
  if (of.length === 0) return null
  // in short a thing is its places and nothing before them
  const [first, others] = isShort && kind === 'thing' ? [null, of] : [of[0], of.slice(1)]
  return !IN_LINES.has(kind) || of.length === 1 ? <p className="text-label wrap-anywhere" data-entry-plain="">{of.join(' ')}</p> : (
    <div className="flex min-w-0 flex-col gap-1 text-label" data-entry-plain="">
      {first !== null && <p className="wrap-anywhere">{first}</p>}
      <ul role="list" className="flex min-w-0 list-disc flex-col gap-0.5 ps-5">{others.map((one, index) => <li key={index} className="wrap-anywhere">{one}</li>)}</ul>
    </div>
  )
}
/** Only what the entry says in plain words, where its fields stand beside it. */
export function PlainWords({ entry, calls, isShort = false, otherwise = null }: { entry: MapEntry; calls: Pick<MapCalls, 'get'>; /** For somebody who decides about many. */ isShort?: boolean; /** Stands there when it says too little for a sentence. */ otherwise?: ReactNode }) {
  const { sentences } = useSentences(entry, calls, isShort)
  return sentences.length === 0 ? otherwise : <Sentences kind={entry.kind} of={sentences} isShort={isShort} />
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
  /** What becomes of it now, beside its name. */
  chip?: ReactNode
  /** What came out of it, below what it means. */
  children?: ReactNode
}

export function EntryCard({ entry, calls, heading, hrefOf, area, usedBy, onAnswer, chip, children }: EntryCardProps) {
  const t = useMapText()
  const { kind, content, checks } = entry
  const { named, read, sentences } = useSentences(entry, calls)
  const by = useWrittenBy(entry)
  const nameOf = useSourceName()
  const description = textOf(content.description)
  const object = textOf(content.object)
  const words = kind === 'number' ? numberWords(t, { says: content, also: textsOf(content.also), owner: entry.owner }, textOf(content.thing) === null ? named.columnsOf(object ?? '') : named.columnsOf(textOf(content.thing)!, 'thing')) : null
  const failed = checks?.results.filter(({ outcome }) => outcome === 'failed').length ?? 0
  const isKnownRight = checks?.results.some(({ name, outcome }) => name === KNOWN_ANSWER && outcome === 'passed') ?? false
  const formula = textOf(content.formula)
  const waitsFor = entry.state === 'approved' ? entry.names.filter(({ counts }) => counts === false) : []
  const valid = (content.valid ?? {}) as { from?: unknown; until?: unknown }
  const facts: Fact[] = [
    ...(words?.unit ? [{ name: 'unit', label: t('companyMap.card.countedIn'), value: unitWord(words.unit) }] : []),
    ...(entry.sources.length > 0 ? [{ name: 'sources', label: t('companyMap.card.sources', { count: entry.sources.length }), value: formatList([...new Set(entry.sources.map(nameOf))]) }] : []),
    ...(entry.from ? [{ name: 'given', label: t('companyMap.card.given'), value: <GivenFrom {...entry.from} /> }] : []),
    { name: 'owner', label: t('studio.map.field.owner'), value: entry.ownerPerson?.name ?? (entry.owner?.startsWith('person:') ? t('companyMap.card.ownerGone') : ownerWord(t, entry.owner ?? undefined)) },
    ...(textsOf(content.also).length > 0 && kind !== 'example' ? [{ name: 'also', label: t('studio.map.field.also'), value: formatList(textsOf(content.also).map((one) => written(one))) }] : []),
    ...(area !== undefined ? [{ name: 'area', label: t('companyMap.area'), value: area }] : textOf(entry.area) ? [{ name: 'area', label: t('companyMap.area'), value: entry.area }] : []),
    ...(words ? [{ name: 'known', label: t('companyMap.card.known'), value: words.known ?? t('companyMap.card.knownNone') }] : []),
    { name: 'checked', label: t('companyMap.card.checked'), value: checks === null ? t('companyMap.card.notChecked') : failed > 0 ? <span className="font-medium text-destructive">{t('companyMap.card.doNotFit', { count: failed })}</span> : <>{formatDate(checks.at)} <span className={`${CHIP} bg-success-tint text-success`}>{t(isKnownRight ? 'companyMap.card.agrees' : 'companyMap.card.fits')}</span></> },
    ...(usedBy === undefined ? [] : [{ name: 'uses', label: t('companyMap.card.usedBy'), value: usedBy }]),
    { name: 'risk', label: t('studio.map.filter.risk'), value: entry.alone === null ? t(`companyMap.risk.${entry.risk}`) : t('companyMap.risk.why', { risk: t(`companyMap.risk.${entry.risk}`), why: t(`companyMap.why.${entry.alone}`) }) },
    ...(textOf(valid.from) !== null || textOf(valid.until) !== null ? rowsOf(t, kind, { valid: content.valid }).map(({ label, lines }) => ({ name: 'valid', label, value: lines.join(' ') })) : []),
  ]
  return (
    <>
    <section className={CARD} data-entry-card={`${kind}/${entry.id}`}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-2.5 gap-y-1.5">
        <h2 ref={heading} tabIndex={-1} dir="auto" className="min-w-0 text-title font-semibold outline-none wrap-anywhere">{entryName(entry)}</h2>
        <span className={`${CHIP} bg-sunken text-secondary`} data-entry-kind={kind}>{kindWord(t, kind)}</span>
        <StateChip item={entry} />
        {chip}
        <p className="ms-auto text-label-sm text-secondary" data-written-by="">{by}</p>
      </header>
      {entry.counts && entry.state !== 'approved' && entry.state !== 'outdated' && <p className="text-label-sm text-secondary" data-entry-counts="">{t('companyMap.card.stillCounts')}</p>}
      {entry.leave && (
        <Notice tone="info">
          <span data-entry-leaving="">{t(entry.leave.by ? 'companyMap.decide.leaving' : entry.leave.byCode ? 'companyMap.decide.leavingCode' : 'companyMap.decide.leavingSomebody', { name: entry.leave.by?.name, time: formatDate(entry.leave.at) })}</span>
          {entry.leave.note !== '' && <span dir="auto" className="mt-1 block whitespace-pre-line wrap-anywhere">{written(entry.leave.note)}</span>}
        </Notice>
      )}
      {entry.inCode && <p className="text-label-sm text-secondary" data-entry-in-code="">{t('companyMap.card.inCode', { day: formatDate(entry.inCode) })}</p>}
      {waitsFor.length > 0 && <Notice tone="info"><span data-entry-waits-for="">{t('companyMap.card.waitsFor', { count: waitsFor.length, names: formatList(waitsFor.map((one) => entryName(one))) })}</span></Notice>}
      {description !== null && <p dir="auto" className="whitespace-pre-line text-label wrap-anywhere" data-entry-description="">{written(description)}</p>}
      {/* where each part lies, and its rule, stands in the table below. A word that stands for nothing else means what its description says, which is above */}
      <Sentences kind={kind} of={kind === 'thing' ? sentences.slice(0, 1) : kind === 'word' && description !== null && content.stands_for === undefined ? [] : sentences} />
      {formula !== null && (
        <pre dir="ltr" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" data-entry-formula="">{[written(formula), textOf(content.where) !== null && `where ${written(textOf(content.where)!)}`].filter(Boolean).join('\n')}</pre>
      )}
      {kind === 'example' && textOf(content.query) !== null && <pre dir="ltr" className="min-w-0 rounded-md border border-border bg-sunken px-3 py-2.5 font-mono text-label-sm whitespace-pre-wrap wrap-anywhere" data-entry-formula="">{written(textOf(content.query)!)}</pre>}
      {children}
      <div className="@container text-label-sm">
        <dl className="gap-x-8 @[36rem]:columns-2">
          {facts.map(({ name, label, value }) => (
            <div key={name} className="flex min-w-0 break-inside-avoid gap-3 border-b border-border py-1.5" data-entry-fact={name}>
              <dt className="w-32 shrink-0 text-secondary wrap-anywhere">{label}</dt>
              <dd dir="auto" className="min-w-0 flex-1 wrap-anywhere">{value}</dd>
            </div>
          ))}
        </dl>
      </div>
      {entry.more === true && <p className="text-label-sm text-secondary" data-entry-more="">{t('companyMap.card.more')}</p>}
      {kind === 'object' && Object.keys((content.fields ?? {}) as object).length > 0 && <Columns entry={entry} asked={null} hrefOf={hrefOf} onAnswer={onAnswer} />}
      {kind !== 'object' && entry.names.length > 0 && (
        <p className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 text-label-sm" data-entry-builds-on="">
          <span className="text-secondary">{t('studio.map.part.names')}</span>
          {entry.names.filter(({ state }) => state !== null).map((one) => <ShellLink key={keyText(one)} href={hrefOf(one)} dir="auto" className={`${LINK_ALONE} min-w-0 wrap-anywhere`}>{entryName(one)}</ShellLink>)}
        </p>
      )}
    </section>
    {kind === 'thing' && <KeyTable key={entry.revision} thing={content} read={read} sourceOf={nameOf} />}
    </>
  )
}
