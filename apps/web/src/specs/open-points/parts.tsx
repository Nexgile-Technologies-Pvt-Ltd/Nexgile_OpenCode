/** Pieces the pages of open points share (REG-1): the state, the date, the sides beside each other, what a point concerns. */
import { SPECS_LINK_WRAP as LINK } from '../components/specs-styles'
import { useTranslation } from 'react-i18next'
import type { OpenPoint, OpenPointKind, OpenPointLink, OpenPointSide, OpenPointState, SpecsRole } from '@nexgile/platform-client'
import { isTestPath } from '@nexgile/shared/codebase-index/worth-documenting'
import { kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { formatDate } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { documentPath } from '../agent/chat/answer-changes'
import { nameInWhole } from '../by-name'
import { ROLE_KEYS, ShellLink, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeDownloadPath } from '../knowledge/model'
import { fileAt, OpenAtSource } from '../knowledge/OpenAtSource'
import { openPointPath, specPath } from '../paths'
import { roleThatCounts, WORK_ITEM_EDITORS } from '../permissions'
import { useProjectMembers } from '../project-people'
import { placeName, TARGET_KIND_KEYS } from '../sources/model'
import { workItemHref } from '../sources/work-item-href'
import { useVersionTimes } from '../versions/parts'
import { ASSUMPTION_FIELDS, ASSUMPTION_LABELS, isOverdue, kindKey, POINT_STATE_KEYS, sideName, type PointProblem } from './model'

export const FIELD = 'min-h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent aria-[invalid]:border-destructive disabled:opacity-60'

export interface Place {
  orgId: string
  orgSlug: string
  projectKey: string
}

/** The state in words, never by colour alone. */
export function PointStateBadge({ state, label = POINT_STATE_KEYS[state] }: { state: OpenPointState; /** Other words for it (`stateKey`). */ label?: string }) {
  const { t } = useTranslation()
  const look = { proposed: 'border border-dashed border-border', open: 'bg-accent-tint text-accent', decided: 'border border-border', confirmed: 'border border-border', wrong: 'border border-destructive/40 bg-destructive/10', dismissed: 'border border-border text-foreground/70' }[state]
  return <span className={`shrink-0 rounded px-1.5 py-0.5 text-label-sm ${look}`} data-point-state={state}>{t(label)}</span>
}

/** REG-4, RUL-4: what kind of point it is, said of everything but a contradiction: the page was there for those first. */
export function PointKindBadge({ point }: { point: Pick<OpenPoint, 'kind' | 'assumed'> }) {
  const { t } = useTranslation()
  return point.kind !== 'contradiction' ? <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-label-sm" data-point-kind={point.kind}>{t(kindKey(point))}</span> : null
}

/** REG-4: what the team goes on with, how it can be checked, and what changes when it is wrong; in the list only the first. Of a question, for which nothing is assumed yet, only the rest. */
export function AssumptionTexts({ point, short = false }: { point: Pick<OpenPoint, 'assumed' | 'howToCheck' | 'ifWrong'>; short?: boolean }) {
  const { t } = useTranslation()
  const shown = ASSUMPTION_FIELDS.filter((f) => point[f] && (!short || f === 'assumed'))
  if (shown.length === 0) return null
  return (
    <dl className="flex min-w-0 flex-col gap-3" data-point-assumption="">
      {shown.map((field) => (
        <div key={field} className="flex min-w-0 flex-col gap-0.5">
          <dt className="text-label-sm font-medium">{t(ASSUMPTION_LABELS[field].label)}</dt>
          <dd className={`min-w-0 whitespace-pre-wrap wrap-anywhere ${short ? 'line-clamp-3 text-label-sm' : 'text-label'}`} dir="auto" data-point-assumption-field={field}>{point[field]}</dd>
        </div>
      ))}
    </dl>
  )
}

export function DueText({ point, now }: { point: Pick<OpenPoint, 'state' | 'dueOn'>; now: number }) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  if (!point.dueOn) return null
  const over = isOverdue(point, now)
  return (
    <span className={over ? 'font-medium text-destructive' : undefined} data-point-due={point.dueOn} data-point-overdue={over || undefined}>
      {t(over ? 'specs.openPoints.dueOver' : 'specs.openPoints.dueOn', { day: day(point.dueOn) })}
    </span>
  )
}

/** Where a side's source opens; null for what has no page here, and for one the reader may not open. */
function sideHref(side: OpenPointSide, at: Place): { href: string; external: boolean } | null {
  if (!side.readable) return null
  if ((side.kind === 'web' || side.kind === 'ticket' || side.kind === 'code') && side.url) return { href: side.url, external: true }
  if (side.kind === 'document' && side.document) {
    const href = documentPath({ documentId: side.document.id, kind: side.document.kind as never, name: side.document.name, specSlug: side.document.specSlug }, at)
    return href ? { href, external: false } : null
  }
  if (side.kind === 'work_item') {
    const href = workItemHref(side.name, `/o/${encodeURIComponent(at.orgSlug)}/specs/${encodeURIComponent(at.projectKey)}/`)
    return href ? { href, external: false } : null
  }
  return null
}

export interface SideCardProps {
  side: OpenPointSide
  /** Its place among the sides, from 1. */
  n: number
  at: Place
  /** The decision follows this side. */
  chosen?: boolean
  /** In the list: fewer lines of the words, and no way to the file. */
  short?: boolean
  /** The only side: a number would make people look for the others. */
  isOnly?: boolean
}

export function SideCard({ side, n, at, chosen = false, short = false, isOnly = false }: SideCardProps) {
  const { t } = useTranslation()
  const { day } = useVersionTimes()
  const name = sideName(side, t)
  const to = short ? null : sideHref(side, at)
  const newer = side.fileVersion !== null && side.fileCurrentVersion !== null && side.fileCurrentVersion > side.fileVersion
  return (
    <li className={`flex min-w-0 flex-col gap-1 rounded-lg border p-3 text-label-sm ${chosen ? 'border-accent' : 'border-border'}`} data-point-side={n} data-side-kind={side.kind} data-side-readable={side.readable}>
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-foreground/70">
        {!isOnly && <span className="font-medium">{t('specs.openPoints.side.nth', { n })}</span>}
        <span>{t(side.kind === 'code' && side.name && isTestPath(side.name.replace(/:[\d-]+$/, '')) ? 'specs.sources.kind.test' : TARGET_KIND_KEYS[side.kind])}</span>
        {chosen && <span className="rounded bg-accent-tint px-1.5 py-0.5 text-accent" data-side-chosen="">{t('specs.openPoints.side.chosen')}</span>}
      </p>
      {(side.kind !== 'statement' || !side.readable) &&
        (to?.external ? (
          <a href={to.href} target="_blank" rel="noopener noreferrer nofollow" className={`${LINK} font-medium`} data-side-name="">
            {name}
            <span className="sr-only"> {t('specs.sources.newTab')}</span>
          </a>
        ) : to ? (
          <ShellLink href={to.href} className={`${LINK} font-medium`} data-side-name=""><span dir="auto">{name}</span></ShellLink>
        ) : (
          <p className="min-w-0 font-medium wrap-anywhere" dir="auto" data-side-name="">{name}</p>
        ))}
      {side.readable && (
        <>
          {(side.fileVersion !== null || side.date) && (
            <p className="text-foreground/70">
              {[...(side.fileVersion !== null ? [t('specs.sources.version', { version: side.fileVersion })] : []), ...(side.date ? [t('specs.openPoints.side.date', { day: day(side.date) })] : [])].join(' · ')}
              {newer && <span data-side-newer={side.fileCurrentVersion}> · {t('specs.sources.newer', { version: side.fileCurrentVersion })}</span>}
            </p>
          )}
          {side.fileState === 'deleted' && <p className="text-foreground/70" data-side-file="deleted">{t('specs.sources.fileDeleted')}</p>}
          {side.passageRemovedAt && <p className="text-foreground/70" data-side-file="removed">{t('specs.sources.passageRemoved', { date: formatDate(side.passageRemovedAt) })}</p>}
          {!short && side.headingPath && side.headingPath.length > 0 && <p className="min-w-0 wrap-anywhere text-foreground/70" dir="auto">{side.headingPath.join(' › ')}</p>}
          {side.says && <blockquote className={`min-w-0 border-l-2 border-border pl-2 whitespace-pre-wrap wrap-anywhere ${short ? 'line-clamp-3' : ''} ${side.kind === 'code' ? 'font-mono' : ''}`} dir="auto" data-side-says="">{side.says}</blockquote>}
          {!short && side.atSource && <OpenAtSource file={fileAt(name, side.atSource)} className={`${LINK} inline-flex w-fit items-center gap-1`} />}
          {!short && side.kind === 'knowledge' && side.fileId && side.fileVersion !== null && side.fileState === 'here' && !side.atSource && (
            <a href={knowledgeDownloadPath(at.orgId, side.fileId, side.fileVersion)} className={`${LINK} w-fit`} aria-label={t('specs.sources.downloadOf', { name, version: side.fileVersion })} data-side-download="">{t('specs.knowledge.versions.download')}</a>
          )}
        </>
      )}
    </li>
  )
}

/** Both sides (or up to six) beside each other; under each other where the screen is narrow, and in a `column` of the page. */
export function SideCards({ point, at, short = false, column = false }: { point: Pick<OpenPoint, 'sides' | 'decision'>; at: Place; short?: boolean; column?: boolean }) {
  const { t } = useTranslation()
  return (
    <ul className={`grid min-w-0 gap-3 ${column ? '' : 'md:grid-cols-2'}`} aria-label={t('specs.openPoints.side.label')} data-point-sides={point.sides.length}>
      {point.sides.map((side, i) => <SideCard key={side.id} side={side} n={i + 1} at={at} short={short} chosen={point.decision?.sideId === side.id} isOnly={point.sides.length === 1} />)}
    </ul>
  )
}

/** What a link of a point is called and where it leads: a spec, a document, a criterion or a heading in one. */
export function useLinkWords() {
  const { t } = useTranslation()
  return (link: OpenPointLink, at: Pick<Place, 'orgSlug' | 'projectKey'>): { name: string; note: string; href: string | null } => {
    if (link.spec) return { name: link.spec.title, note: t('specs.openPoints.links.spec'), href: specPath(at.orgSlug, at.projectKey, link.spec.slug) }
    const d = link.document!
    const href = documentPath({ documentId: d.id, kind: d.kind as never, name: d.name, specSlug: d.specSlug }, at)
    const title = nameInWhole(d.specTitle, d.title)
    if (link.kind !== 'place' || !link.anchor) return { name: title, note: t('specs.openPoints.links.document'), href }
    const { id, nth } = writtenAnchorId(link.anchor)
    const kind = kindOfAnchorId(link.anchor)
    const heading = kind === 'heading'
    const place = placeName({ id: link.anchor, kind, text: heading ? (link.anchorText ?? id.slice(1)) : '', ...(nth > 1 ? { repeated: true } : {}) }, t)
    return { name: `${title}, ${place}`, note: link.anchorGone ? t('specs.openPoints.links.gone') : heading ? '' : (link.anchorText ?? ''), href }
  }
}

/** What a point that is there already is about, when it is not about the same passages. */
const EXISTS_KEYS = { assumption: 'specs.openPoints.errors.existsAssumption', rule: 'specs.openPoints.errors.existsRule', oddity: 'specs.oddities.errors.exists' } as const

/** A refusal; someone's change meanwhile, and the point that is there already with a way to it. */
export function PointProblemNotice({ problem, at, onAddAnyway, busy = false, about }: { problem: PointProblem | null; about?: keyof typeof EXISTS_KEYS; at: Pick<Place, 'orgSlug' | 'projectKey'>; onAddAnyway?: () => void; busy?: boolean }) {
  const { t } = useTranslation()
  if (!problem) return null
  if (problem.exists === undefined) return <SpecsProblemNotice problem={problem} />
  return (
    <div role="alert" className="flex min-w-0 flex-col items-start gap-2 rounded-md border border-border p-3 text-label-sm" data-point-exists={problem.exists}>
      <p>{t(about ? EXISTS_KEYS[about] : 'specs.openPoints.errors.existsNamed', { key: `OP-${problem.exists}` })}</p>
      <div className="flex flex-wrap items-center gap-3">
        <ShellLink href={openPointPath(at.orgSlug, at.projectKey, problem.exists)} className={LINK}>{t('specs.openPoints.errors.openIt', { key: `OP-${problem.exists}` })}</ShellLink>
        {onAddAnyway && <SecondaryButton onClick={onAddAnyway} disabled={busy} data-point-add-anyway="">{t('specs.openPoints.add.anyway')}</SecondaryButton>}
      </div>
    </div>
  )
}

export type Members = ReadonlyArray<{ userId: string; displayName: string | null; accountDeleted?: true; role?: SpecsRole; countsAs?: SpecsRole }>

/** The project's members, for the owner of a point. */
export function useMembers(org: CurrentOrg, projectId: string, client: SpecsClient): Members {
  return useProjectMembers(client, org.orgId, projectId)
}

/** Who has a point settled. A person who may not assign others can take it or leave it. Beside the name of who is asked but cannot settle it, a Commenter or a Viewer, stands their role. */
export function OwnerOptions({ members, me, value, valueName, others, nobody = true }: { members: Members; me: string; value: string; valueName?: string | null; others: boolean; nobody?: boolean }) {
  const { t } = useTranslation()
  const unnamed = t('specs.members.unnamed')
  const rest = others ? members.filter((m) => m.userId !== me && !m.accountDeleted) : []
  const nameOf = (m: Members[number]) => {
    const name = m.displayName ?? unnamed
    const role = m.role && roleThatCounts({ role: m.role, countsAs: m.countsAs })
    return role && !WORK_ITEM_EDITORS.includes(role) ? t('specs.openPoints.owner.withRole', { name, role: t(ROLE_KEYS[role]) }) : name
  }
  return (
    <>
      {nobody && <option value="">{t('specs.openPoints.owner.nobody')}</option>}
      <option value={me}>{t('specs.openPoints.owner.me')}</option>
      {rest.map((m) => <option key={m.userId} value={m.userId}>{nameOf(m)}</option>)}
      {value && value !== me && !rest.some((m) => m.userId === value) && <option value={value}>{valueName ?? unnamed}</option>}
    </>
  )
}

export function PersonName({ name }: { name: string | null }) {
  const { t } = useTranslation()
  return name ? <span {...nameProps(name, 100)} /> : <span>{t('specs.members.unnamed')}</span>
}
