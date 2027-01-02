/**
 * What there is of a system's design, beside its map (MAP-2): the whole system, the parts that run, the pieces that several share, the designs of the
 * features, the decisions, and what must not be touched. A part leads to its place on the map, a document to its page.
 * DGN-5: with `byFeature`, every feature stands there as in the tree of the features, one that nobody designed yet with the place for it; and below the
 * whole system stand the pages about all of it, such as the overview.
 *
 * Long lists are folded behind "Show all", so the last group stays near.
 */
import { type MouseEvent, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { CircleAlert, FileText, Folder, Map as MapIcon, Scale, SquareDashed, type LucideIcon } from 'lucide-react'
import type { DesignMap, DesignMapBox, DesignMapDocument, FeatureOfDesigns } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { useKeptOpen } from '../../shell/kept-place'
import { ShellLink } from '../components/parts'
import { designDocPath, odditiesPath, specPath } from '../paths'
import { KIND_ICONS } from './kind-icons'
import { itemOf } from './map-model'
import { boxWords } from './map-words'

/** So many rows of a group before the rest is folded. */
const ROWS = 8
const RUNS = new Set<DesignMapBox['kind']>(['application', 'service', 'job'])

/** Where the page of a document behind the map is. */
export const documentHref = (at: { orgSlug: string; projectKey: string }, doc: DesignMapDocument): string | null =>
  doc.name !== null ? designDocPath(at.orgSlug, at.projectKey, doc.name) : doc.spec !== null ? specPath(at.orgSlug, at.projectKey, doc.spec, 'design') : null

export const partsThatRun = (system: DesignMap): DesignMapBox[] => system.boxes.filter((b) => b.parent === null && b.level === 'part' && RUNS.has(b.kind))
/** A store or a system of others that has a page of its own, such as the page that a run writes about a system that the code calls. */
export const othersWithPage = (system: DesignMap): DesignMapBox[] => system.boxes.filter((b) => b.parent === null && b.level === 'part' && !RUNS.has(b.kind) && b.documents.some((d) => d.scope === 'service'))
/** Pieces of no single part, and those that boxes elsewhere use too. */
export function sharedPieces(system: DesignMap): DesignMapBox[] {
  const byId = new Map(system.boxes.map((b) => [b.id, b]))
  const partOf = (id: string) => byId.get(id)?.parent ?? id
  const users = new Map<string, Set<string>>()
  for (const { from, to } of system.arrows) users.set(to, (users.get(to) ?? new Set()).add(partOf(from)))
  return system.boxes.filter((b) => b.level === 'piece' && (b.parent === null || (users.get(b.id)?.size ?? 0) > 1 || b.usedBy > 1))
}

export interface MapTreeProps {
  at: { orgSlug: string; projectKey: string }
  system: DesignMap
  /** The part that is open, or the box whose page is. */
  current: string | null
  isWhole: boolean
  /** The address of a box on the map, for a new tab. */
  hrefOf(box: DesignMapBox | null): string
  onBox(box: DesignMapBox | null): void
}

export function MapTree({ at, system, current, isWhole, hrefOf, onBox }: MapTreeProps) {
  const { t } = useTranslation()
  const boxRow = (box: DesignMapBox) => {
    const state = box.state === 'differs' ? boxWords(t, itemOf(box)).state : null
    return (
      <Leaf key={box.id} icon={KIND_ICONS[box.kind]} words={box.name} href={hrefOf(box)} isCurrent={current === box.id} onGo={() => onBox(box)} data={{ 'data-map-tree-box': box.id }}
        {...(state ? { count: Math.max(1, box.differences), says: state.words } : {})} />
    )
  }
  const documentRow = (doc: DesignMapDocument, icon: LucideIcon, level = 1) => {
    const href = documentHref(at, doc)
    return href && <Leaf key={doc.id} icon={icon} words={doc.title} href={href} isCurrent={false} level={level} data={{ 'data-map-tree-document': doc.id }} />
  }
  const featureRow = ({ featureId, title, name, level, isPlace }: FeatureOfDesigns) => (
    <Leaf key={featureId} icon={isPlace ? SquareDashed : name === null ? Folder : FileText} words={title} href={name === null ? null : designDocPath(at.orgSlug, at.projectKey, name)} isCurrent={false} level={level}
      {...(isPlace ? { empty: t('specs.tree.notWritten') } : {})} data={{ 'data-map-tree-feature': featureId }} />
  )
  // the designs of the features stand among the features; those of specs come after them
  const features = system.byFeature ? [...system.byFeature.map(featureRow), ...system.features.filter((f) => f.document.spec !== null).map((f) => documentRow({ ...f.document, title: f.feature }, FileText))] : system.features.map((f) => documentRow({ ...f.document, title: f.feature }, FileText))
  return (
    <div className="map-tree" data-map-tree="">
      <ul>
        <Leaf icon={MapIcon} words={t('specs.designMap.whole')} href={hrefOf(null)} isCurrent={isWhole} onGo={() => onBox(null)} data={{ 'data-map-tree-whole': '' }} />
        {system.byFeature && system.documents.map((doc) => documentRow(doc, FileText, 2))}
      </ul>
      <Group title={t('specs.designMap.tree.runs')} rows={partsThatRun(system).map(boxRow)} id="runs" />
      <Group title={t('specs.designMap.tree.shared')} rows={sharedPieces(system).map(boxRow)} id="shared" />
      <Group title={t('specs.designMap.tree.features')} rows={features} id="features" />
      <Group title={t('specs.designMap.tree.others')} rows={[...othersWithPage(system).map(boxRow), ...system.others.map((doc) => documentRow(doc, FileText))]} id="others" />
      <Group title={t('specs.designMap.tree.decisions')} rows={system.decisions.map((d) => documentRow(d.document, Scale))} id="decisions" last={system.marks.length > 0 && (
        <Leaf icon={CircleAlert} words={t('specs.designMap.tree.marks')} href={odditiesPath(at.orgSlug, at.projectKey)} isCurrent={false} count={system.marks.length} says={t('specs.designMap.tree.marksCount', { count: system.marks.length })} data={{ 'data-map-tree-marks': system.marks.length }} />
      )} />
    </div>
  )
}

function Group({ title, rows, id, last }: { title: string; rows: ReactNode[]; id: string; last?: ReactNode }) {
  const { t } = useTranslation()
  const [isAll, setAll] = useKeptOpen(`map.${id}`)
  if (rows.length === 0 && !last) return null
  const isLong = rows.length > ROWS + 1
  return (
    <section aria-labelledby={`map-tree-${id}`} data-map-tree-group={id}>
      <h3 id={`map-tree-${id}`}>{title}</h3>
      <ul>
        {isLong && !isAll ? rows.slice(0, ROWS) : rows}
        {isLong && <li><button type="button" className="map-tree-all" aria-expanded={isAll} onClick={() => setAll(!isAll)} data-map-tree-all={id}>{t(isAll ? 'specs.designMap.tree.fewer' : 'specs.designMap.tree.all', { count: rows.length })}</button></li>}
        {last}
      </ul>
    </section>
  )
}

interface LeafProps {
  icon: LucideIcon
  words: string
  /** Null: a name that only holds others together. */
  href: string | null
  isCurrent: boolean
  onGo?(): void
  count?: number
  says?: string
  /** How deep it stands, from 1. */
  level?: number
  /** What is said of a page that nobody wrote yet. */
  empty?: string
  data: Readonly<Record<`data-${string}`, string | number>>
}

function Leaf({ icon: Icon, words, href, isCurrent, onGo, count, says, level = 1, empty, data }: LeafProps) {
  const go = (event: MouseEvent) => {
    if (!onGo || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return
    // the frame closes a tree that lies over the text when a link in it was followed
    event.preventDefault()
    onGo()
  }
  const inside = <><Icon aria-hidden="true" /><span dir="auto">{words}</span></>
  const row = { className: 'map-tree-row', ...(level > 1 ? { style: { '--level': level - 1 } as object } : {}), 'data-empty': empty === undefined ? undefined : '' }
  if (href === null) return <li {...row}><span {...data}>{inside}</span></li>
  return (
    <li {...row}>
      <ShellLink href={href} onClick={go} aria-current={isCurrent ? 'true' : undefined} title={empty && `${words}: ${empty}`} {...data}>
        {inside}
        {empty && <span className="sr-only">{`, ${empty}`}</span>}
        {count !== undefined && <span className="map-tree-count" title={says}><span aria-hidden="true">{formatNumber(count)}</span><span className="sr-only">{says}</span></span>}
      </ShellLink>
    </li>
  )
}
