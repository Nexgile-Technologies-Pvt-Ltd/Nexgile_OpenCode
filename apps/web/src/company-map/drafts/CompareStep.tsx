/**
 * The second step of "Bring in a model that you have" (DRF-4): how much of it comes in, what could not be translated and why, which number of the map is the same one, and what comes in. Nothing is
 * written before the person presses "Take in".
 */
import { Check, TriangleAlert } from 'lucide-react'
import { useId, useMemo, type CSSProperties, type ReactNode, type Ref } from 'react'
import type { TableAt } from '@nexgile/agent-ontology/from-models'
import { written } from '@nexgile/agent-spec/signs'
import { useMoreLines } from '@nexgile/ui/page-search'
import { formatNumber } from '../../format'
import { Notice, PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { LoadingStatus } from '../../shell/LoadingState'
import { ShellLink } from '../../shell/ShellLink'
import { MoreButton } from '../../studio/changes/parts'
import type { StudioClient } from '../../studio/home-store'
import type { useStanding } from '../../studio/ontology/DraftsStanding'
import { changeLines, withSide } from '../../studio/ontology/entry-changes'
import { entryName, KIND_ICON, kindWord } from '../../studio/ontology/entry-name'
import type { MapEntry, MapKey } from '../../studio/ontology/map-entry'
import { useMapText } from '../../studio/ontology/map-text'
import { OwnerChoice } from '../../studio/ontology/OwnerChoice'
import { Changes, FIELD, LABEL, LINK, Problem } from '../../studio/ontology/parts'
import { CHIP } from '../Chips'
import { type Named, plainOf } from '../plain'
import { useSourceName } from '../sources'
import type { LeftOut, ModelDrafted } from './answers'
import { becomes, pairsOf, type Becomes, type ModelSnapshot, type ModelStore, type Pair } from './model-store'
import { countWords, insteadWords, modelProblem, namesWords, noteWords, partWords, whyWords } from './model-words'

/** So many lines are drawn at first, and with each press more. */
const ROWS = 30
type Content = Readonly<Record<string, unknown>>

/** What the objects are called, of the model and of the map, and their columns: for a sentence about a number. */
function namesOf({ drafts, tables }: Pick<ModelSnapshot, 'drafts' | 'tables'>, sourceOf: (key: string) => string): Named {
  const objects = new Map<string, Content>()
  for (const { object } of tables?.found ?? []) if (object) objects.set(object.content.id, object.content)
  for (const { kind, content } of drafts?.finds ?? []) if (kind === 'object' && typeof content.id === 'string') objects.set(content.id, content)
  const fieldsOf = (id: string) => Object.entries((objects.get(id)?.fields ?? {}) as Record<string, { title?: unknown }>)
  return {
    titleOf: ({ id }) => written(String(objects.get(id)?.title ?? id)),
    columnsOf: (id) => new Map(fieldsOf(id).flatMap(([name, { title }]) => (typeof title === 'string' && title.trim() !== '' ? [[name, written(title.trim())]] : []))),
    sourceOf,
  }
}

export interface CompareStepProps {
  store: ModelStore
  snapshot: ModelSnapshot
  client: StudioClient
  orgId: string
  /** Roles that entries of this map belong to. */
  roles: readonly string[]
  standing: ReturnType<typeof useStanding>
  heading: Ref<HTMLHeadingElement>
  hrefOf(key: MapKey): string
  /** The form of a new number, which begins with the name that the model has for it. */
  onWrite(part: LeftOut): void
  writeHref: string
  /** Where a source is connected. Null: this person may not. */
  connectHref: string | null
  onTake(): void
  onBack(): void
}

export function CompareStep({ store, snapshot, client, orgId, roles, standing, heading, hrefOf, onWrite, writeHref, connectHref, onTake, onBack }: CompareStepProps) {
  const t = useMapText()
  const sourceOf = useSourceName()
  const { drafts, compared, tables, isLooking, isTaking, error } = snapshot
  const pairs = useMemo(() => pairsOf(snapshot), [snapshot])
  const named = useMemo(() => namesOf({ drafts, tables }, sourceOf), [drafts, tables, sourceOf])
  const fate = useMemo(() => { const byAt = new Map(pairs.map((pair) => [pair.at, pair])); return new Map((compared?.entries ?? []).map((entry) => [entry.at, becomes(entry, byAt.get(entry.at))])) }, [compared, pairs])
  const numbers = useMemo(() => drafts?.left.filter(({ kind }) => kind === 'number') ?? [], [drafts])
  const others = useMemo(() => drafts?.left.filter(({ kind }) => kind !== 'number') ?? [], [drafts])
  if (!drafts || !compared) return null
  const busy = isLooking || isTaking
  const many = (what: Becomes) => [...fate.values()].filter((one) => one === what).length
  const [comes, waits] = [many('comes'), many('waits')]
  const hasChosen = pairs.some(({ choice, before }) => choice !== null && choice !== before)
  return (
    <section aria-label={t('companyMap.model.step2')} className="flex min-w-0 flex-col gap-5" data-model-step="2" aria-busy={busy || undefined}>
      <h3 ref={heading} tabIndex={-1} className="sr-only">{t('companyMap.model.step2')}</h3>
      <dl className="grid min-w-0 grid-cols-2 gap-3 lg:grid-cols-4" data-model-counts="">
        <Figure name="objects" count={drafts.counts.tables.taken} />
        <Figure name="links" count={drafts.counts.links.taken} />
        <Figure name="numbers" count={drafts.counts.numbers.taken} />
        <Figure name="left" count={drafts.counts.numbers.left} isBad={drafts.counts.numbers.left > 0} />
      </dl>
      <WhichTables store={store} snapshot={snapshot} busy={busy} connectHref={connectHref} />
      <LeftNumbers left={numbers} onWrite={onWrite} writeHref={writeHref} />
      <Already pairs={pairs} drafts={drafts} named={named} busy={busy} hrefOf={hrefOf} onChoose={(pair, choice) => store.choose(pair, choice)} />
      <WhatComes drafts={drafts} compared={compared.entries} fate={fate} named={named} hrefOf={hrefOf} />
      {others.length > 0 && <OtherParts left={others} />}
      {comes > 0 && <Standing standing={standing} client={client} orgId={orgId} roles={roles} busy={busy} />}
      <Problem error={error} problemOf={modelProblem} />
      <footer className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-3 border-t border-border pt-4">
        <div className="min-w-0 flex-[1_1_20rem] text-label-sm text-secondary">
          <p>{t('companyMap.model.footer')}</p>
          <p role="status" className="text-foreground empty:sr-only" data-model-waits={waits}>{waits > 0 ? t('companyMap.model.waits', { count: waits, number: formatNumber(waits) }) : comes === 0 && !hasChosen ? t(drafts.finds.length === 0 ? 'companyMap.model.nothing' : 'companyMap.model.nothingNew') : null}</p>
        </div>
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          <div role="status" className="empty:sr-only">{busy && <LoadingStatus>{t(isTaking ? 'companyMap.model.taking' : 'companyMap.model.looking')}</LoadingStatus>}</div>
          <SecondaryButton onClick={onBack} disabled={isTaking} data-model-back="">{t('companyMap.model.back')}</SecondaryButton>
          {(comes > 0 || hasChosen) && <PrimaryButton onClick={onTake} aria-disabled={busy || undefined} data-model-take={comes}>{comes > 0 ? t('companyMap.model.take', { count: comes, number: formatNumber(comes) }) : t('companyMap.model.keepChoice')}</PrimaryButton>}
        </div>
      </footer>
    </section>
  )
}

function Figure({ name, count, isBad = false }: { name: 'objects' | 'links' | 'numbers' | 'left'; count: number; isBad?: boolean }) {
  const t = useMapText()
  return (
    <div className={`flex min-w-0 flex-col-reverse justify-end rounded-lg border p-3 sm:p-4 ${isBad ? 'border-destructive' : 'border-border'}`} data-model-count={name} data-count={count}>
      <dt className="text-label-sm text-secondary wrap-anywhere">{t(`companyMap.model.count.${name}`, { count })}</dt>
      <dd className="text-title font-semibold tabular-nums">{formatNumber(count)}</dd>
    </div>
  )
}

const TITLE = 'text-label-lg font-semibold'
// every list of this page shares two classes, and says its widths in variables: each class of its own makes the styles that every page loads larger
const COLUMNS = 'sm:grid-cols-(--columns) lg:grid-cols-(--wide-columns)'
const HEAD = `hidden text-label-sm text-secondary sm:grid sm:gap-4 sm:px-2 sm:pb-2 ${COLUMNS}`
const ROW = `grid min-w-0 gap-x-4 gap-y-1.5 border-t border-border py-2.5 sm:items-start sm:px-2 ${COLUMNS}`

/** A list whose parts stand in columns where there is room, and below each other on a phone: each part says there what it is. */
function Rows({ heads, columns, children, ...props }: { heads: readonly string[]; /** Their widths, also where the page is wide. */ columns: readonly [usual: string, wide?: string]; children: ReactNode }) {
  return (
    <div className="min-w-0" style={{ '--columns': columns[0], '--wide-columns': columns[1] ?? columns[0] } as CSSProperties} {...props}>
      <div aria-hidden="true" className={HEAD}>{heads.map((head, at) => <span key={at}>{head}</span>)}</div>
      <ul role="list" className="min-w-0">{children}</ul>
    </div>
  )
}
const Cell = ({ head, children, className = '' }: { head: string; children: ReactNode; className?: string }) => <div className={`min-w-0 wrap-anywhere ${className}`}><span className="block text-label-sm text-secondary sm:sr-only">{head} </span>{children}</div>

function LeftNumbers({ left, onWrite, writeHref }: { left: readonly LeftOut[]; onWrite(part: LeftOut): void; writeHref: string }) {
  const t = useMapText()
  const id = useId()
  const [rows, setRows] = useMoreLines(ROWS)
  if (left.length === 0) return <p className="flex items-start gap-2" data-model-all-translated=""><Check aria-hidden="true" className="mt-0.5 size-4 shrink-0 text-success" />{t('companyMap.model.left.none')}</p>
  const heads = [t('companyMap.model.left.inModel'), t('companyMap.model.left.why'), t('companyMap.model.left.do')]
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-model-left={left.length}>
      <h3 id={id} className={TITLE}>{t('companyMap.model.left.title')}</h3>
      <Rows heads={heads} columns={['minmax(0,1.1fr) minmax(0,2.4fr) minmax(0,1fr)']}>
        {left.slice(0, rows).map((part, at) => (
          <li key={at} className={ROW} data-model-left-part={part.why.code}>
            <Cell head={heads[0]!}><bdi className="font-mono text-label-sm">{written(part.name)}</bdi></Cell>
            <Cell head={heads[1]!}>
              {whyWords(t, part.why)}
              {part.said !== undefined && <Formula text={part.said} name={part.name} />}
            </Cell>
            <Cell head={heads[2]!}>
              {part.instead === 'write'
                ? <ShellLink href={writeHref} onClick={() => onWrite(part)} className="inline-flex min-h-7 items-center rounded-lg border border-border bg-background px-2.5 text-label-sm font-medium hover:bg-fill-hover focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" data-model-write="">{t('companyMap.model.instead.write')}<span className="sr-only">: {written(part.name)}</span></ShellLink>
                : insteadWords(t, part.instead)}
            </Cell>
          </li>
        ))}
      </Rows>
      {left.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-model-left-more="">{t('companyMap.model.showMore', { count: left.length - rows, number: formatNumber(left.length - rows) })}</MoreButton>}
    </section>
  )
}

/** The formula as it stands in the file. */
function Formula({ text, name }: { text: string; name: string }) {
  const t = useMapText()
  return (
    <details className="mt-1 min-w-0 text-label-sm">
      <summary className="w-fit cursor-pointer rounded-sm text-secondary outline-none focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:py-2">{t('companyMap.model.left.formula')}<span className="sr-only">: {written(name)}</span></summary>
      <pre dir="ltr" tabIndex={0} className="mt-1 max-h-60 min-w-0 overflow-auto rounded-md border border-border bg-sunken p-2 font-mono text-[0.75rem] leading-5 whitespace-pre-wrap wrap-anywhere outline-none focus-visible:ring-2 focus-visible:ring-accent" role="group" aria-label={t('companyMap.model.left.formula')}>{written(text)}</pre>
    </details>
  )
}

const CHOICES = ['ours', 'theirs', 'both'] as const

function Already({ pairs, drafts, named, busy, hrefOf, onChoose }: { pairs: readonly Pair[]; drafts: ModelDrafted; named: Named; busy: boolean; hrefOf(key: MapKey): string; onChoose(pair: Pair, choice: (typeof CHOICES)[number]): void }) {
  const t = useMapText()
  const id = useId()
  const [rows, setRows] = useMoreLines(ROWS)
  if (pairs.length === 0) return null
  const heads = [t('companyMap.model.already.number'), t('companyMap.model.already.here'), t('companyMap.model.already.inModel'), t('companyMap.model.already.counts')]
  const says = (content: Content, title: string) => plainOf(t, { kind: 'number', id: '', title, content } as Pick<MapEntry, 'kind' | 'id' | 'title' | 'content'>, named)
  return (
    <section aria-labelledby={id} className="flex min-w-0 flex-col gap-2" data-model-already={pairs.length}>
      <h3 id={id} className={TITLE}>{t('companyMap.model.already.title')}</h3>
      <p className="text-label-sm text-secondary">{t('companyMap.model.already.about')}</p>
      <Rows heads={heads.slice(0, 3)} columns={['minmax(0,0.8fr) minmax(0,1.3fr) minmax(0,1.3fr)', 'minmax(0,0.8fr) minmax(0,1.3fr) minmax(0,1.3fr) minmax(0,1.6fr)']}>
        {pairs.slice(0, rows).map((pair) => {
          const { key, at, ours, choice, before, isChanged } = pair
          const theirs = drafts.finds[at]!.content as Content & { title: string }
          const [here, there] = [says(ours.content, ours.title), says(theirs, theirs.title)]
          const shown = choice ?? before
          return (
            <li key={key} className={ROW} data-model-pair={ours.id} data-choice={shown ?? ''}>
              <Cell head={heads[0]!} className="font-semibold">
                <ShellLink href={hrefOf({ kind: 'number', id: ours.id })} className={LINK}><bdi>{written(ours.title)}</bdi></ShellLink>
                {ours.state === 'approved' && <span className={`${CHIP} ms-2 bg-success-tint text-success font-normal`}>{t('companyMap.model.already.approved')}</span>}
              </Cell>
              <Cell head={heads[1]!}><Says lines={here} content={ours.content} other={theirs} /></Cell>
              <Cell head={heads[2]!}><Says lines={there} content={theirs} other={ours.content} /></Cell>
              <div className="flex min-w-0 flex-col gap-1.5 sm:col-span-full lg:col-span-1">
                <div role="group" aria-label={t('companyMap.model.already.choose', { name: written(ours.title) })} className="flex min-w-0 flex-wrap gap-2">
                  {CHOICES.filter((one) => one !== 'both' || !ours.isSame).map((one) => (
                    <button
                      key={one} type="button" aria-pressed={shown === one} disabled={busy} onClick={() => onChoose(pair, one)} data-model-choose={one}
                      className={`inline-flex min-h-7 items-center gap-1 rounded-lg border px-2.5 text-label-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60 pointer-coarse:min-h-11 ${shown === one ? 'border-accent bg-accent-tint text-accent' : 'border-border bg-background hover:bg-fill-hover'}`}
                    >{shown === one && <Check aria-hidden="true" className="size-3.5" />}{t(`companyMap.model.choose.${one}`)}</button>
                  ))}
                </div>
                <p role="status" className="text-label-sm text-secondary empty:sr-only" data-model-pair-says="">
                  {isChanged ? t('companyMap.model.already.changed') : choice === null && before !== null ? t(`companyMap.model.already.before.${before}`) : choice === null ? t(ours.isSame ? 'companyMap.model.already.same' : 'companyMap.model.already.waits') : t(`companyMap.model.already.then.${choice}`)}
                </p>
              </div>
            </li>
          )
        })}
      </Rows>
      {pairs.length > rows && <MoreButton reading={false} onMore={() => setRows(rows + ROWS)} className="self-start" data-model-pairs-more="">{t('companyMap.model.showMore', { count: pairs.length - rows, number: formatNumber(pairs.length - rows) })}</MoreButton>}
    </section>
  )
}

/** Two sentences can read alike and mean two objects or two units. Then the fields themselves are shown. */
function Says({ lines, content, other }: { lines: readonly string[]; content: Content; other: Content }) {
  const t = useMapText()
  const parts = (['object', 'formula', 'where', 'day', 'unit'] as const).filter((name) => content[name] !== undefined && content[name] !== other[name])
  return (
    <>
      {lines.map((line, at) => <span key={at} dir="auto" className="block">{line}</span>)}
      {parts.length > 0 && <span className="mt-1 block text-label-sm text-secondary" data-model-differs={parts.join(' ')}>{parts.map((name) => <span key={name} className="block"><span>{t(`companyMap.model.field.${name}`)}: </span><bdi className="font-mono">{written(String(content[name]))}</bdi></span>)}</span>}
    </>
  )
}

const SHOWN = ['comes', 'same', 'stays', 'waits', 'out'] as const satisfies readonly Becomes[]

function WhatComes({ drafts, compared, fate, named, hrefOf }: { drafts: ModelDrafted; compared: NonNullable<ModelSnapshot['compared']>['entries']; fate: ReadonlyMap<number, Becomes>; named: Named; hrefOf(key: MapKey): string }) {
  const t = useMapText()
  const [rows, setRows] = useMoreLines(ROWS)
  const notes = useMemo(() => new Map(drafts.numbers.map((number) => [number.find, number])), [drafts])
  const coming = compared.filter(({ at }) => fate.get(at) === 'comes')
  // what changes something in the map comes first: whoever brings in a newer file came for it
  const sorted = [...coming.filter(({ becomes: now }) => now !== 'added'), ...coming.filter(({ becomes: now }) => now === 'added')]
  const changes = coming.filter(({ becomes: now }) => now === 'updated' || now === 'proposed').length
  const rest = SHOWN.slice(1).filter((one) => one !== 'waits').flatMap((one) => { const count = [...fate.values()].filter((is) => is === one).length + (one === 'same' ? drafts.same : 0); return count > 0 ? [[one, count] as const] : [] })
  const notTaken = drafts.finds.length - compared.length
  if (drafts.finds.length + drafts.same === 0) return null
  return (
    <section className="flex min-w-0 flex-col gap-2" data-model-comes={coming.length}>
      {coming.length > 0 && (
        <details className="min-w-0 rounded-lg border border-border" open={changes > 0} data-model-changes={changes}>
          <summary className="cursor-pointer rounded-lg px-3 py-2 font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">
            {changes > 0 ? t('companyMap.model.comes.changes', { changes: countWords(t, 'drafts', changes), added: countWords(t, 'drafts', coming.length - changes) }) : t('companyMap.model.comes.title', { count: coming.length, number: formatNumber(coming.length) })}
          </summary>
          <ul role="list" className="flex min-w-0 flex-col px-3 pb-3">
            {sorted.slice(0, rows).map((entry) => {
              const { at, kind, title, becomes: now, changes: paths } = entry
              const content = drafts.finds[at]!.content as Content
              const Icon = KIND_ICON[kind]
              const number = notes.get(at)
              return (
                <li key={at} className="flex min-w-0 flex-col gap-1 border-t border-border py-2.5" data-model-entry={`${kind}/${entry.id ?? ''}`} data-becomes={now}>
                  <p className="min-w-0 wrap-anywhere"><Icon aria-hidden="true" className="me-1.5 inline size-4 align-[-0.1875rem] text-secondary" /><span className="text-label-sm text-secondary">{kindWord(t, kind)}</span>{' '}
                    {now === 'added' ? <bdi className="font-medium">{written(title)}</bdi> : <ShellLink href={hrefOf(entry)} className={LINK}><bdi>{entryName(entry)}</bdi></ShellLink>}
                    {now === 'proposed' && <span className="text-label-sm text-secondary"> {t('companyMap.model.comes.proposed')}</span>}
                  </p>
                  {now === 'added'
                    ? (kind === 'number' || kind === 'link') && plainOf(t, { kind, id: '', title, content } as Pick<MapEntry, 'kind' | 'id' | 'title' | 'content'>, named).map((line, index) => <p key={index} dir="auto" className="text-label-sm text-secondary wrap-anywhere">{line}</p>)
                    : paths.length > 0 && <div className="text-label-sm"><Changes lines={changeLines(t, kind, withSide(content, paths, 'before'), withSide(content, paths, 'after'))} /></div>}
                  {number && number.notes.length > 0 && <ul className="flex min-w-0 flex-col gap-0.5 text-label-sm" data-model-notes={number.notes.map(({ code }) => code).join(' ')}>{number.notes.map((note, index) => <li key={index} className="flex min-w-0 items-start gap-1.5"><TriangleAlert aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-info" /><span className="min-w-0 wrap-anywhere">{noteWords(t, note)}</span></li>)}</ul>}
                </li>
              )
            })}
          </ul>
          {sorted.length > rows && <div className="px-3 pb-3"><MoreButton reading={false} onMore={() => setRows(rows + ROWS)} data-model-comes-more="">{t('companyMap.model.showMore', { count: sorted.length - rows, number: formatNumber(sorted.length - rows) })}</MoreButton></div>}
        </details>
      )}
      {(rest.length > 0 || notTaken > 0) && <p className="text-label-sm text-secondary" data-model-rest={rest.map(([one, count]) => `${one}:${count}`).join(' ')}>{[...rest.map(([one, count]) => t(`companyMap.model.rest.${one}`, { count, number: formatNumber(count) })), ...(notTaken > 0 ? [t('companyMap.model.rest.notTaken', { count: notTaken, number: formatNumber(notTaken) })] : [])].join(' ')}</p>}
    </section>
  )
}

function OtherParts({ left }: { left: readonly LeftOut[] }) {
  const t = useMapText()
  const [rows, setRows] = useMoreLines(ROWS)
  return (
    <details className="min-w-0 rounded-lg border border-border" data-model-other-parts={left.length}>
      <summary className="cursor-pointer rounded-lg px-3 py-2 font-medium outline-none focus-visible:ring-2 focus-visible:ring-accent">{t('companyMap.model.otherParts', { count: left.length, number: formatNumber(left.length) })}</summary>
      <ul role="list" className="flex min-w-0 flex-col px-3 pb-3">
        {left.slice(0, rows).map(({ kind, name, why }, at) => (
          <li key={at} className="grid min-w-0 gap-x-4 gap-y-0.5 border-t border-border py-2 text-label-sm sm:grid-cols-[minmax(0,1fr)_minmax(0,2fr)]">
            <span className="min-w-0 wrap-anywhere"><span className="text-secondary">{partWords(t, kind)}</span> <bdi className="font-mono">{written(name)}</bdi></span>
            <span className="min-w-0 wrap-anywhere">{whyWords(t, why)}</span>
          </li>
        ))}
      </ul>
      {left.length > rows && <div className="px-3 pb-3"><MoreButton reading={false} onMore={() => setRows(rows + 10 * ROWS)} data-model-other-more="">{t('companyMap.model.showMore', { count: left.length - rows, number: formatNumber(left.length - rows) })}</MoreButton></div>}
    </details>
  )
}

const tableText = ({ database, schema, name }: TableAt): string => [database, schema, name].filter(Boolean).join('.')
const NONE = '\n'
/** Of the list: the place of the one that was chosen, none of them, or nothing yet. */
const valueOf = (chosen: TableAt | null | undefined, fits: readonly TableAt[]): string => (chosen === undefined ? '' : chosen === null ? NONE : String(fits.findIndex((fit) => tableText(fit) === tableText(chosen) && fit.source === chosen.source)))

/** Where a table lies that several sources have, and the tables that no source has. */
function WhichTables({ store, snapshot, busy, connectHref }: { store: ModelStore; snapshot: ModelSnapshot; busy: boolean; connectHref: string | null }) {
  const t = useMapText()
  const id = useId()
  const sourceOf = useSourceName()
  const { drafts, tables, which } = snapshot
  const open = [...snapshot.several.values()]
  const nowhere = (drafts?.unmatched ?? []).filter(({ fits }) => fits.length === 0)
  const names = [...new Set(nowhere.map(({ lies, table }) => lies || table))]
  return (
    <>
      {open.length > 0 && (
        <section aria-labelledby={id} className="flex min-w-0 flex-col gap-3 rounded-lg border border-[color:var(--info-solid)] p-3" data-model-which={open.filter(({ id: table }) => !which.has(table)).length}>
          <h3 id={id} className={TITLE}>{t('companyMap.model.which.title')}</h3>
          <p className="text-label-sm text-secondary">{t('companyMap.model.which.about')}</p>
          {open.slice(0, ROWS).map(({ id: table, lies, table: called, fits }) => (
            <div key={table} className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-${table}`} className={LABEL}><bdi>{written(lies || called)}</bdi></label>
              <select
                id={`${id}-${table}`} value={valueOf(which.get(table), fits)} disabled={busy} className={`${FIELD} h-9 w-full max-w-xl`} data-model-table={table}
                onChange={({ target }) => void store.chooseTable(table, target.value === NONE ? null : fits[Number(target.value)]!)}
              >
                <option value="" disabled>{t('companyMap.model.which.choose')}</option>
                {fits.map((fit, at) => <option key={at} value={at}>{t('companyMap.model.which.in', { table: written(tableText(fit)), source: sourceOf(`database ${fit.source}`) })}</option>)}
                <option value={NONE}>{t('companyMap.model.which.none')}</option>
              </select>
            </div>
          ))}
        </section>
      )}
      {names.length > 0 && (
        <div data-model-nowhere={names.length}>
          <Notice tone="info">
            {t('companyMap.model.nowhere', { count: names.length, number: formatNumber(names.length), names: namesWords(t, names) })}
            {connectHref !== null && <> <ShellLink href={connectHref} className={LINK}>{t('companyMap.model.connect')}</ShellLink></>}
          </Notice>
        </div>
      )}
      {tables?.isCut && <Notice tone="info">{t('companyMap.model.cut')}</Notice>}
    </>
  )
}

function Standing({ standing: { to, days, dayFields, wrong, setTo, setDay }, client, orgId, roles, busy }: { standing: ReturnType<typeof useStanding>; client: StudioClient; orgId: string; roles: readonly string[]; busy: boolean }) {
  const t = useMapText()
  const id = useId()
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3" data-model-standing="">
      <h3 id={`${id}-title`} className={TITLE}>{t('studio.map.drafts.standing.title')}</h3>
      <p className="text-label-sm text-secondary">{t('companyMap.model.standing')}</p>
      <div className="grid min-w-0 gap-x-8 gap-y-4 lg:grid-cols-2">
        <div className="flex min-w-0 flex-col gap-2"><OwnerChoice legend={t('studio.map.drafts.standing.who')} value={to} onChange={setTo} problem={wrong.owner} client={client} orgId={orgId} roles={roles} busy={busy} everyone /></div>
        <div ref={dayFields} className="grid min-w-0 content-start gap-4 sm:grid-cols-2">
          {(['from', 'until'] as const).map((name) => (
            <div key={name} className="flex min-w-0 flex-col gap-1">
              <label htmlFor={`${id}-${name}`} className={LABEL}>{t(`studio.map.change.${name}`)}</label>
              <input id={`${id}-${name}`} type="date" value={days[name]} disabled={busy} aria-invalid={wrong.days !== null || undefined} aria-describedby={[name === 'until' ? `${id}-until-hint` : '', wrong.days ? `${id}-days-problem` : ''].filter(Boolean).join(' ') || undefined} onChange={({ target }) => setDay(name, target.value)} className={`${FIELD} h-9 w-full`} />
              {name === 'until' && <p id={`${id}-until-hint`} className="text-label-sm text-secondary">{t('studio.map.change.untilHint')}</p>}
            </div>
          ))}
          {wrong.days && <p id={`${id}-days-problem`} role="alert" className="text-label-sm text-destructive sm:col-span-2">{wrong.days}</p>}
        </div>
      </div>
    </section>
  )
}
