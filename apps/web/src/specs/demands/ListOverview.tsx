/** The project's lists of demands (SCP-1, SCP-2), and the head of one: what was read, what waits, what a new version changed. */
import { useTranslation } from 'react-i18next'
import type { DemandList } from '@nexgile/platform-client'
import { ClipboardList } from 'lucide-react'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { datesApart } from '../by-name'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { useWhoCan } from '../components/only-read'
import { ShellLink } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { LimitedBadge, PeopleNames } from './ListPeople'
import { demandsHref, LIST_KIND_KEYS, stateKey, statesOf, unread } from './model'

/** `withKind={false}`: the bar of the page says the kind already. */
export function ListBadges({ list, withKind = true }: { list: DemandList; withKind?: boolean }) {
  const { t } = useTranslation()
  return (
    <>
      {withKind && <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-label-sm" data-list-kind={list.kind}>{t(LIST_KIND_KEYS[list.kind])}</span>}
      {list.isOrganisations && <span className="shrink-0 rounded border border-accent/40 px-1.5 py-0.5 text-label-sm text-accent" data-list-organisations="">{t('specs.controls.list.organisations')}</span>}
      {list.edition > 1 && <span className="shrink-0 rounded bg-foreground/[0.06] px-1.5 py-0.5 text-label-sm" data-list-edition={list.edition}>{t('specs.demands.list.edition', { edition: list.edition })}</span>}
      {list.people !== null && <LimitedBadge />}
    </>
  )
}

/** How many demands of a list have each state that a person can give them; the state of a control is worked out, so only the ones that are not relevant are counted. */
function countsText(list: DemandList, isControls: boolean, t: (key: string) => string): string {
  const states = statesOf(isControls).filter((s) => list.counts[s] > 0 && !(isControls && s === 'open'))
  return states.length === 0 ? '' : `: ${states.map((s) => `${list.counts[s]} ${t(stateKey(s, isControls))}`).join(', ')}`
}

/** `hasOthers`: the project has lists for named people that the person is not on. */
export function AllLists({ lists, hasOthers, orgSlug, projectKey, titleId, mayEdit, controlsOn }: { lists: readonly DemandList[]; hasOthers: boolean; orgSlug: string; projectKey: string; titleId: string; mayEdit: boolean; controlsOn: boolean }) {
  const { t } = useTranslation()
  const who = useWhoCan()
  if (lists.length === 0) return <ProjectEmpty icon={ClipboardList} data-demands-empty=""><p className="text-label-sm text-muted-foreground">{who(hasOthers ? 'specs.demands.emptyLimited' : mayEdit ? 'specs.demands.emptyWriter' : 'specs.demands.empty')}</p></ProjectEmpty>
  const names = datesApart(lists, (l) => l.name, 'since', (l) => l.editionStartedAt)
  return (
    <ul className={`${SPECS_PANEL} divide-y divide-border`} aria-labelledby={titleId} data-demand-lists={lists.length}>
      {lists.map((list) => (
        <li key={list.id} className="flex min-w-0 flex-col gap-1.5 px-4 py-4 sm:px-5" data-demand-list={list.id}>
          <div className="flex min-w-0 flex-wrap items-center gap-2">
            <ShellLink href={demandsHref(orgSlug, projectKey, { list: list.id })} className="min-w-0 text-label font-semibold wrap-anywhere underline-offset-2 hover:underline" data-demand-list-link=""><span dir="auto" {...nameProps(names.get(list.id)!, 200)} /></ShellLink>
            <ListBadges list={list} />
          </div>
          <p className="text-label-sm text-foreground/70">{t('specs.demands.list.demands', { count: list.counts.listed })}{list.counts.listed > 0 && countsText(list, controlsOn && list.kind === 'regulation', t)}</p>
          {list.delivery !== null && list.delivery.total > 0 && <p className="text-label-sm text-foreground/70" data-list-delivery={list.delivery.total}>{t('specs.demands.delivery.summary', { count: list.delivery.total, done: list.delivery.done + list.delivery.accepted, accepted: list.delivery.accepted })}</p>}
          {list.people !== null && <p className="min-w-0 text-label-sm wrap-anywhere text-foreground/70"><PeopleNames people={list.people} /></p>}
          {(unread(list) > 0 || list.counts.waiting > 0) && (
            <p className="text-label-sm">
              {[unread(list) > 0 ? t('specs.demands.list.unread', { count: unread(list), total: list.sections.total }) : null, list.counts.waiting > 0 ? t('specs.demands.list.waiting', { count: list.counts.waiting }) : null].filter(Boolean).join(' · ')}
            </p>
          )}
        </li>
      ))}
    </ul>
  )
}

export interface ListHeadProps {
  list: DemandList
  mayEdit: boolean
  /** The agent can be asked (its switches are on). */
  agentOn: boolean
  /** Sections the rules are reading now, of how many. */
  reading: { left: number } | null
  waitingHref: string
  proposedHref: string
  onAgentRead(): void
  onRulesRead(): void
  onNewEdition(): void
}

/** How far the source is read, and what a person does next. */
export function ListProgress({ list, mayEdit, agentOn, reading, waitingHref, proposedHref, onAgentRead, onRulesRead, onNewEdition }: ListHeadProps) {
  const { t } = useTranslation()
  const left = unread(list)
  const newer = list.files.filter((f) => f.isNewer)
  const c = list.comparison
  // a list without a file: its demands are added by hand
  if (list.sections.total === 0 && list.counts.waiting === 0 && list.counts.proposed === 0) return null
  return (
    <div className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 px-4 py-3 text-label-sm sm:px-5`} data-demand-progress={list.sections.read} data-sections={list.sections.total}>
      {list.sections.total > 0 && <p>{t(left === 0 ? 'specs.demands.progress.read' : 'specs.demands.progress.reading', { read: list.sections.read, total: list.sections.total })} {t('specs.demands.progress.found', { places: t('specs.demands.section.places', { count: list.places }), count: list.found })}</p>}
      {left > 0 && mayEdit && (
        <div className="flex min-w-0 flex-wrap items-center gap-2">
          {agentOn && <PrimaryButton disabled={reading !== null} onClick={onAgentRead} data-demands-agent-read="">{t(list.sections.read === 0 ? 'specs.demands.progress.agent' : 'specs.demands.progress.agentOn')}</PrimaryButton>}
          <SecondaryButton disabled={reading !== null} aria-busy={reading !== null} onClick={onRulesRead} data-demands-rules-read="">{reading ? t('specs.demands.progress.rulesBusy', { left: reading.left }) : t('specs.demands.progress.rules')}</SecondaryButton>
        </div>
      )}
      {list.counts.waiting > 0 && <p data-demands-waiting={list.counts.waiting}>{t('specs.demands.list.waiting', { count: list.counts.waiting })} <ShellLink href={waitingHref} className="font-medium underline underline-offset-2">{t('specs.demands.progress.decide')}</ShellLink></p>}
      {list.counts.proposed > 0 && <p data-demands-proposed={list.counts.proposed}>{t('specs.demands.progress.proposed', { count: list.counts.proposed })} <ShellLink href={proposedHref} className="font-medium underline underline-offset-2">{t('specs.demands.progress.decide')}</ShellLink></p>}
      {c && <p data-demands-comparison={c.ready}>{c.ready ? t('specs.demands.progress.compared', { edition: list.edition, same: c.same, changed: c.changed, renumbered: c.renumbered, added: c.added, dropped: c.dropped }) : t('specs.demands.progress.comparing', { edition: list.edition })}</p>}
      {newer.length > 0 && (
        <div className="flex min-w-0 flex-wrap items-center gap-2" data-demands-newer={newer.length}>
          <p className="min-w-0 wrap-anywhere">{t('specs.demands.progress.newer', { name: newer[0]!.name ?? t('specs.demands.files.hidden') })}</p>
          {mayEdit && <SecondaryButton onClick={onNewEdition}>{t('specs.demands.edition.button', { edition: list.edition + 1 })}</SecondaryButton>}
        </div>
      )}
    </div>
  )
}
