/**
 * The Demands tab of a document's side panel (SCP-1): what tenders, contracts and regulations ask for and this document
 * answers, by requirement in the order of the text; then the proposed ones that wait for a decision. Each demand opens
 * on the project's page of demands, where it is linked, decided and answered. Of a list for named people the reader is not
 * one of (SCP-2) it says which place has such a source, and of which kind.
 */
import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import type { DemandListKind } from '@nexgile/platform-client'
import { platform } from '../../shell/platform'
import { ShellLink } from '../components/parts'
import { ControlBadge } from '../controls/parts'
import type { SpecDocumentContext } from '../editor/registries'
import { projectOfPath } from '../paths'
import { groupName, type SourceGroup, type StoredAtPlace } from '../sources/model'
import { goToPlace } from '../sources/useRequirementSources'
import { demandGroups, documentDemandsFor, limitedGroups, useDocumentDemandsSnapshot, type PlacedDemand, type PlacedLimited } from './document-demands'
import { demandsHref } from './model'
import { StateBadge, type DemandsClient } from './parts'

export interface DemandGroupsProps {
  groups: ReadonlyArray<SourceGroup<PlacedDemand>>
  label: string
  /** The project the page is of, from its address. */
  project: { orgSlug: string; key: string } | null
  onPlace(anchor: string): void
}

/** The place a group is about, which leads to it in the text. */
function GroupHeading({ group, onPlace }: { group: SourceGroup<StoredAtPlace>; onPlace(anchor: string): void }) {
  const { t } = useTranslation()
  // focused when a mark in the text is pressed: the tab opens at its place
  return (
    <h3 tabIndex={-1} className="min-w-0 rounded-sm text-label-sm font-semibold wrap-anywhere outline-none focus:ring-2 focus:ring-accent" data-demand-group={group.anchor}>
      {group.place ? (
        <button type="button" className="rounded-sm text-left hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent" title={t('specs.sources.goTo')} onClick={() => onPlace(group.anchor)}>
          {groupName(group, t)}
          <span className="sr-only">. {t('specs.sources.goTo')}</span>
        </button>
      ) : (
        groupName(group, t)
      )}
    </h3>
  )
}

const LIMITED_KEYS: Readonly<Record<DemandListKind, string>> = {
  tender: 'specs.demands.document.limited.tender',
  contract: 'specs.demands.document.limited.contract',
  regulation: 'specs.demands.document.limited.regulation',
  other: 'specs.demands.document.limited.other',
}

/** Places with a source that only named people can open. */
export function LimitedGroups({ groups, label, onPlace }: { groups: ReadonlyArray<SourceGroup<PlacedLimited>>; label: string; onPlace(anchor: string): void }) {
  const { t } = useTranslation()
  return (
    <ul className="flex flex-col gap-2" aria-label={label}>
      {groups.map((group) => (
        <li key={group.anchor} className="flex min-w-0 flex-col gap-0.5" data-document-limited={group.anchor}>
          <GroupHeading group={group} onPlace={onPlace} />
          {group.sources.map((l) => <p key={l.id} className="text-label-sm text-foreground/70">{t(LIMITED_KEYS[l.kind])}</p>)}
        </li>
      ))}
    </ul>
  )
}

export function DemandGroups({ groups, label, project, onPlace }: DemandGroupsProps) {
  return (
    <ul className="flex flex-col gap-3" aria-label={label}>
      {groups.map((group) => (
        <li key={group.anchor} className="flex min-w-0 flex-col gap-1">
          <GroupHeading group={group} onPlace={onPlace} />
          <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
            {group.sources.map((d) => {
              const words = (
                <>
                  {d.number !== null && <><span className="mr-0.5 font-mono font-semibold">{d.number}</span>{' '}</>}
                  {d.text}
                </>
              )
              return (
                <li key={d.id} className="flex min-w-0 flex-col items-start gap-1 px-2 py-1.5 text-label-sm" data-document-demand={d.demandId}>
                  {project ? (
                    <ShellLink href={demandsHref(project.orgSlug, project.key, { list: d.listId, demand: d.demandId })} className="line-clamp-4 min-w-0 wrap-anywhere underline-offset-2 hover:underline" dir="auto">{words}</ShellLink>
                  ) : (
                    <span className="line-clamp-4 min-w-0 wrap-anywhere" dir="auto">{words}</span>
                  )}
                  <span className="flex min-w-0 flex-wrap items-center gap-2">
                    {d.control === null ? <StateBadge state={d.state} /> : <ControlBadge state={d.control} />}
                    <span className="min-w-0 wrap-anywhere text-foreground/70" dir="auto">{d.listName}</span>
                  </span>
                </li>
              )
            })}
          </ul>
        </li>
      ))}
    </ul>
  )
}

export function DocumentDemandsPanel({ ctx, client = platform }: { ctx: SpecDocumentContext; client?: Pick<DemandsClient, 'call'> }) {
  const { t } = useTranslation()
  const snapshot = useDocumentDemandsSnapshot(documentDemandsFor(client, ctx.orgId, ctx.documentId))
  const area = useRef<HTMLElement>(null)
  const { shown } = snapshot
  // a mark was pressed: its place, or the heading when the place has no demand any more
  const seen = useRef(0)
  useEffect(() => {
    if (!shown || shown.seq <= seen.current) return
    seen.current = shown.seq
    const at = area.current?.querySelector<HTMLElement>(`[data-demand-group="${CSS.escape(shown.anchor)}"]`) ?? area.current?.querySelector<HTMLElement>('h2')
    at?.focus()
    at?.scrollIntoView({ block: 'nearest' })
  }, [shown])
  const accepted = demandGroups(snapshot, 'accepted')
  const proposed = demandGroups(snapshot, 'proposed')
  const limited = limitedGroups(snapshot)
  const count = new Set(accepted.flatMap((g) => g.sources.map((d) => d.demandId))).size
  const common = { project: typeof window === 'undefined' ? null : projectOfPath(window.location.pathname), onPlace: (anchor: string) => goToPlace(ctx.editor, ctx.kind, anchor) }
  return (
    <section ref={area} className="flex min-w-0 flex-col gap-3" aria-labelledby="spec-demands-heading" data-demands-panel={count}>
      <h2 id="spec-demands-heading" tabIndex={-1} className="rounded-sm text-label-lg font-semibold outline-none focus:ring-2 focus:ring-accent">{t('specs.demands.document.heading', { count })}</h2>
      <p className="text-label-sm text-foreground/70">{t('specs.demands.document.hint')}</p>
      {accepted.length > 0 && <DemandGroups groups={accepted} label={t('specs.demands.document.title')} {...common} />}
      {proposed.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="spec-demands-proposed" data-demands-panel-proposed={proposed.length}>
          <h3 id="spec-demands-proposed" className="text-label-sm font-semibold">{t('specs.demands.document.proposed')}</h3>
          <DemandGroups groups={proposed} label={t('specs.demands.document.proposed')} {...common} />
        </section>
      )}
      {limited.length > 0 && (
        <section className="flex min-w-0 flex-col gap-2" aria-labelledby="spec-demands-limited" data-demands-panel-limited={limited.length}>
          <h3 id="spec-demands-limited" className="text-label-sm font-semibold">{t('specs.demands.document.limitedTitle')}</h3>
          <LimitedGroups groups={limited} label={t('specs.demands.document.limitedTitle')} onPlace={common.onPlace} />
        </section>
      )}
    </section>
  )
}
