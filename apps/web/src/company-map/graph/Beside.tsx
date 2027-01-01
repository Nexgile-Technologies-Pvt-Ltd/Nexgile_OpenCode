/**
 * The entry that is open, beside the graph (GRF-1): what it is, where it stands, and what it goes with. Each line leads to what is at its other end, so the map
 * can be walked without the picture.
 */
import { Fragment, useId, useMemo, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import { KeyRound, Route, UserRound, X } from 'lucide-react'
import { type Graph, type GraphEntry, graphKey, GRAPH_KINDS, type GraphLine, graphOf, linesAt } from '@nexgile/agent-ontology/graph'
import { ShellLink } from '../../shell/ShellLink'
import { SecondaryButton } from '../../pages/page-parts'
import type { At } from './picture'
import { betweenWord, KIND_ICON, kindWord, nameOf, ownerWord, type Names, shareWord, sourceWord, stateWord } from './words'

export interface BesideProps {
  at: At | null
  /** Everything that the person may see, whatever the filters leave. */
  entries: readonly GraphEntry[]
  /** The objects of a thing stand beside it, here as in the picture. */
  isApart: boolean
  names: Names | undefined
  hrefOf(key: string): string
  onClose(): void
  /** Somebody goes on to another entry by a link of this one. */
  onFollow(): void
  /** Takes the filters away that hide it. */
  onShow(): void
  /** Somebody looks for the way from it to another one. */
  onWay?: () => void
  /** In the list: shows it in the graph. */
  onGraph?: () => void
  headingRef?: Ref<HTMLHeadingElement>
  /** What somebody can do with it. */
  acts?: ReactNode
  /** While they write in it, this stands in the place of what it says. */
  form?: ReactNode
  /** It waits for a decision: what it rests on, and the decision. */
  decision?: ReactNode
  /** More about the entry, from whoever shows the map. */
  children?: ReactNode
}
const FIRST_FIELDS = 8
const FIRST_LINES = 8
const LINK = 'font-medium text-accent hover:text-foreground wrap-anywhere'

export function Beside({ at, entries, isApart, names, hrefOf, onClose, onFollow, onShow, onWay, onGraph, headingRef, acts, form, decision, children }: BesideProps) {
  const { t } = useTranslation()
  const heading = useId()
  const title = at ? nameOf(at.entry) : ''
  const Icon = at && KIND_ICON[at.entry.kind]
  const key = at && graphKey(at.entry)
  // an object that stands in the box of its thing has lines of its own here, and a thing has those of its objects
  const { all, self } = useMemo(() => {
    const whole = graphOf(entries, { kinds: GRAPH_KINDS, isApart })
    const box = whole.boxes.find((one) => one.key === key)
    return box || !key?.startsWith('object/') ? { all: whole, self: box } : { all: graphOf(entries, { kinds: GRAPH_KINDS, isApart: true }), self: undefined }
  }, [entries, key, isApart])
  return (
    <section aria-labelledby={heading} onClick={({ target }) => target instanceof Element && target.closest('[data-goes-to]') && onFollow()} className="flex min-w-0 flex-col gap-3 rounded-xl border border-border bg-raised p-4 shadow-lift-1" data-map-entry={key ?? ''}>
      <div className="flex min-w-0 items-start gap-2">
        <div className="min-w-0 flex-1">
          {at && Icon && (
            <p className="mb-1 flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary">
              <span className="inline-flex items-center gap-1 font-medium"><Icon aria-hidden="true" className="size-4 shrink-0" />{kindWord(t, at.entry.kind)}</span>
              <State entry={at.entry} />
            </p>
          )}
          <h2 id={heading} ref={headingRef} tabIndex={-1} dir="auto" className="text-label-lg font-semibold outline-none wrap-anywhere">{at ? title : t('companyMap.graph.beside.notThere')}</h2>
        </div>
        <button type="button" onClick={onClose} aria-label={at ? t('companyMap.graph.beside.close', { title }) : t('companyMap.graph.filter.close')} className="-me-1.5 -mt-1 grid size-8 shrink-0 place-items-center rounded-lg text-secondary outline-none hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:size-11" data-close-entry="">
          <X aria-hidden="true" className="size-4" />
        </button>
      </div>
      {at && form}
      {at && !form && (
        <>
          {(acts || onWay) && (
            <div className="flex min-w-0 flex-wrap gap-2">
              {acts}
              {onWay && <SecondaryButton className="gap-1.5" onClick={onWay} data-find-way=""><Route aria-hidden="true" className="size-4" />{t('companyMap.graph.way.find')}</SecondaryButton>}
            </div>
          )}
          {at.key === null && (
            <div className="flex min-w-0 flex-col items-start gap-2 rounded-lg bg-sunken p-3 text-label-sm" data-entry-hidden="">
              <p>{t('companyMap.graph.beside.hidden')}</p>
              <SecondaryButton onClick={onShow}>{t('companyMap.graph.beside.showIt')}</SecondaryButton>
            </div>
          )}
          {at.entry.kind === 'link' && <Ends entry={at.entry} all={all} hrefOf={hrefOf} />}
          {decision}
          <Facts entry={at.entry} sources={self?.sources ?? at.entry.sources} names={names} hasShare={!decision} />
          {children}
          {(at.entry.fields?.length ?? 0) > 0 && <Fields key={key} fields={at.entry.fields!} />}
          {self && self.parts.length > 0 && (
            <Part title={t('companyMap.graph.beside.parts')}>
              <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm" data-entry-parts={self.parts.length}>
                {self.parts.map((part) => <li key={graphKey(part)} className="min-w-0 wrap-anywhere"><ShellLink dir="auto" href={hrefOf(graphKey(part))} className={LINK} data-goes-to={graphKey(part)}>{nameOf(part)}</ShellLink>{part.sources.length > 0 && <span className="text-secondary">, {part.sources.map((source) => sourceWord(source, names)).join(', ')}</span>}</li>)}
              </ul>
            </Part>
          )}
          {at.entry.kind !== 'link' && <GoesWith key={`lines of ${key}`} entry={at.entry} all={all} hrefOf={hrefOf} />}
          {onGraph && at.key !== null && <SecondaryButton className="self-start" onClick={onGraph} data-show-in-graph="">{t('companyMap.graph.beside.goTo')}</SecondaryButton>}
        </>
      )}
    </section>
  )
}

/** In words, with the same sign as the border of its box: nothing is said by colour alone. */
export function State({ entry: { state, leaving, proposed } }: { entry: Pick<GraphEntry, 'state' | 'leaving' | 'proposed'> }) {
  const { t } = useTranslation()
  const look = state === 'approved' && !leaving ? 'border-border' : state === 'outdated' ? 'border-dotted border-destructive text-destructive' : 'border-dashed border-info text-info'
  return <span className={`rounded-full border bg-background px-2 py-0.5 font-medium ${look}`} data-entry-state={state}>{stateWord(t, state, { leaving, proposed })}</span>
}

function Facts({ entry, sources, names, hasShare }: { entry: GraphEntry; sources: readonly string[]; names: Names | undefined; hasShare: boolean }) {
  const { t } = useTranslation()
  const facts: Array<['sources' | 'papers' | 'place' | 'unit' | 'owner' | 'area' | 'also' | 'share', string | undefined]> = [
    ['sources', sources.length > 0 ? sources.map((source) => sourceWord(source, names)).join(', ') : undefined],
    ['papers', entry.papers?.map((paper) => nameOf({ title: paper, id: paper })).join(', ')],
    ['place', entry.place && nameOf({ title: entry.place, id: entry.place })],
    ['unit', entry.unit && nameOf({ title: entry.unit, id: entry.unit })],
    ['owner', ownerWord(t, entry.owner, names)],
    ['area', entry.area && nameOf({ title: entry.area, id: entry.area })],
    ['also', entry.also?.map((one) => nameOf({ title: one, id: one })).join(', ')],
    ['share', !hasShare || entry.share === undefined || entry.state === 'approved' ? undefined : shareWord(entry.share)],
  ]
  return (
    <dl className="grid min-w-0 gap-x-3 gap-y-1.5 text-label-sm" style={{ gridTemplateColumns: 'minmax(5rem, auto) minmax(0, 1fr)' }}>
      {facts.map(([name, value]) => value && (
        <Fragment key={name}>
          <dt className="text-secondary">{t(`companyMap.graph.beside.${name}`)}</dt>
          <dd dir="auto" className={`wrap-anywhere ${name === 'place' ? 'font-mono text-caption leading-5' : ''}`}>{value}</dd>
        </Fragment>
      ))}
    </dl>
  )
}

function Part({ title, children }: { title: string; children: ReactNode }) {
  const id = useId()
  return (
    <div role="group" aria-labelledby={id} className="flex min-w-0 flex-col gap-1.5 border-t border-border pt-3">
      <h3 id={id} className="text-label-sm font-semibold">{title}</h3>
      {children}
    </div>
  )
}
/** The first ones, and the others with a press. */
function useSome<T>(all: readonly T[], first: number): { some: readonly T[]; more: ReactNode } {
  const { t } = useTranslation()
  const [isAll, setIsAll] = useState(false)
  const left = all.length - first
  if (isAll || left <= 2) return { some: all, more: null }
  return { some: all.slice(0, first), more: <button type="button" onClick={() => setIsAll(true)} className="self-start rounded-sm text-label-sm font-medium text-accent underline underline-offset-2 outline-none hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent pointer-coarse:min-h-11" data-more="">{t('companyMap.graph.beside.more', { count: left })}</button> }
}

function Fields({ fields }: { fields: NonNullable<GraphEntry['fields']> }) {
  const { t } = useTranslation()
  const { some, more } = useSome(fields, FIRST_FIELDS)
  return (
    <Part title={t('companyMap.graph.beside.fields')}>
      <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm" data-entry-fields={fields.length}>
        {some.map(({ name, title, isKey, isPersonal }) => (
          <li key={name} className="flex min-w-0 flex-wrap items-center gap-x-1.5">
            <span dir="auto" className="min-w-0 wrap-anywhere">{nameOf({ title, id: name })}</span>
            {isKey && <span className="inline-flex items-center gap-1 text-secondary"><KeyRound aria-hidden="true" className="size-3.5 shrink-0" />{t('companyMap.graph.beside.key')}</span>}
            {isPersonal && <span className="inline-flex items-center gap-1 text-secondary"><UserRound aria-hidden="true" className="size-3.5 shrink-0" />{t('companyMap.graph.beside.personal')}</span>}
          </li>
        ))}
      </ul>
      {more}
    </Part>
  )
}

interface Other {
  key: string
  title: string
  state: GraphEntry['state']
}
/** Everything that names it or that it names, as sentences. */
function GoesWith({ entry, all, hrefOf }: { entry: GraphEntry; all: Graph; hrefOf(key: string): string }) {
  const { t } = useTranslation()
  const key = graphKey(entry)
  const lines = linesAt(all, key)
  const { some, more } = useSome(lines, FIRST_LINES)
  return (
    <Part title={t('companyMap.graph.beside.goesWith')}>
      {lines.length === 0 && <p className="text-label-sm text-secondary">{t('companyMap.graph.beside.goesWithNothing')}</p>}
      <ul role="list" className="flex min-w-0 flex-col gap-1.5 text-label-sm pointer-coarse:leading-8" data-entry-lines={lines.length}>
        {some.map(({ line, other, isOut }) => {
          const [self, there]: [Other, Other] = [{ key, title: nameOf(entry), state: entry.state }, { key: other.key, title: nameOf(other.entry), state: other.state }]
          return <li key={line.key} className="min-w-0"><Sentence line={line} from={isOut ? self : there} to={isOut ? there : self} at={key} hrefOf={hrefOf} /></li>
        })}
      </ul>
      {more}
    </Part>
  )
}
/** "Order *was placed by* Customer": what is open stands there as text, and what it goes with leads there. The word of a link leads to the link. A finger hits each of them above and below its letters too; where nothing else can be pressed, the lines stand farther apart. */
const FINGER = 'relative pointer-coarse:py-2'
export function Sentence({ line, from, to, at, hrefOf }: { line: GraphLine; from: Other; to: Other; at: string | null; hrefOf(key: string): string }) {
  const { t } = useTranslation()
  const end = ({ key, title }: Other): ReactNode => (key === at ? <span dir="auto" className="font-medium">{title}</span> : <ShellLink dir="auto" href={hrefOf(key)} className={`${LINK} ${FINGER}`} data-goes-to={key}>{title}</ShellLink>)
  const word = betweenWord(t, line)
  return (
    <span className="wrap-anywhere">
      {end(from)}{' '}
      {line.entry ? <ShellLink dir="auto" href={hrefOf(line.key)} className={`text-secondary underline decoration-border underline-offset-2 hover:text-foreground ${FINGER}`} data-goes-to={line.key}>{word}</ShellLink> : <span className="text-secondary">{word}</span>}{' '}
      {end(to)}
      {line.kind === 'link' && (line.state !== 'approved' || line.entry?.leaving || line.entry?.proposed) && <span className="text-secondary"> ({stateWord(t, line.state, line.entry)})</span>}
    </span>
  )
}
/** What a link joins. */
function Ends({ entry, all, hrefOf }: { entry: GraphEntry; all: Graph; hrefOf(key: string): string }) {
  const line = all.lines.find(({ key }) => key === graphKey(entry))
  const [from, to] = [line?.from, line?.to].map((key) => all.boxes.find((box) => box.key === key))
  if (!line || !from || !to) return null
  const other = (box: NonNullable<typeof from>): Other => ({ key: box.key, title: nameOf(box.entry), state: box.state })
  return <p className="text-label-sm" data-link-ends=""><Sentence line={{ ...line, entry: undefined }} from={other(from)} to={other(to)} at={null} hrefOf={hrefOf} /></p>
}
