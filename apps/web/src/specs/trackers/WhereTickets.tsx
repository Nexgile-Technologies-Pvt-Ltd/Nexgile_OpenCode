/**
 * **Where do your tickets live?**: the first thing on **Tickets** while nothing is copied yet, for whoever may connect. One
 * of the trackers is chosen, with what an epic, a story and a task usually are there, and the next step under it: the
 * projects to copy when it is connected, else its connection and the guide for whoever makes the account.
 */
import { useEffect, useId, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Plus } from 'lucide-react'
import type { WorkItemTicketKind } from '@nexgile/platform-client'
import { CONNECTION_GUIDES, guidePath } from '../../guides/guides'
import { PRIMARY_BUTTON_CLASS, PrimaryButton } from '../../pages/page-parts'
import { useSetFlag } from '../../shell/flags'
import { CardChoice } from '../components/CardChoice'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { connectionsPath } from '../paths'
import type { SpecsProblem } from '../specs-errors'
import { trackerProblem } from './model'
import { connectedHomes, homesToChoose, TRACKER_HOMES, type TrackerHome } from './where-model'
import { useTrackerWords } from './words'

export interface WhereTicketsProps {
  orgId: string
  orgSlug: string
  client: SpecsClient
  /** Opens the projects of the tracker that is chosen. */
  onAdd(of: WorkItemTicketKind): void
}

export function WhereTickets({ orgId, orgSlug, client, onAdd }: WhereTicketsProps) {
  const { t } = useTranslation()
  const linear = useSetFlag('cloud.ticket_agents', orgId)
  const [there, setThere] = useState<ReadonlySet<WorkItemTicketKind> | SpecsProblem | null>(null)
  const [chosen, setChosen] = useState<WorkItemTicketKind | null>(null)
  const [turn, setTurn] = useState(0)

  useEffect(() => {
    let left = false
    setThere(null)
    client.call('specs.knowledgeConnections.list', { params: { orgId } }).then(
      ({ connections }) => !left && setThere(connectedHomes(connections)),
      (error: unknown) => !left && setThere(trackerProblem(error)),
    )
    return () => {
      left = true
    }
  }, [client, orgId, turn])

  const known = there instanceof Set ? (there as ReadonlySet<WorkItemTicketKind>) : null
  // the one that is connected already is what a person most likely means
  const homes = homesToChoose(linear, known)
  const kind = chosen ?? homes.find((home) => known?.has(home.kind))?.kind ?? 'jira'
  return (
    <WhereCard kind={kind} homes={homes} onChoose={setChosen}>
      {there === null && <SkeletonRows rows={1} label={t('specs.trackers.add.loading')} />}
      {there !== null && !known && <SpecsProblemNotice problem={there as SpecsProblem} onRetry={() => setTurn((n) => n + 1)} />}
      {known && <NextStep kind={kind} connected={known.has(kind)} orgSlug={orgSlug} onAdd={() => onAdd(kind)} />}
    </WhereCard>
  )
}

/** The choice and what the levels are there. */
export function WhereCard({ kind, homes = TRACKER_HOMES, onChoose, children }: { kind: WorkItemTicketKind; homes?: readonly TrackerHome[]; onChoose(kind: WorkItemTicketKind): void; children?: ReactNode }) {
  const { t } = useTranslation()
  const id = useId()
  const home = TRACKER_HOMES.find((one) => one.kind === kind)!
  return (
    <section className="where" aria-labelledby={id} data-trackers-where={kind}>
      <h3 id={id}>{t('specs.trackers.where.title')}</h3>
      <CardChoice label={{ by: id }} value={kind} options={homes.map((one) => ({ value: one.kind, name: t(one.name), hint: t(one.hint) }))} onPick={onChoose} />
      <p className="where-note">{t('specs.trackers.where.bitbucket')}</p>
      <dl>
        {home.levels.map(([level, type]) => (
          <div key={level}>
            <dt>{t(level)}</dt>
            <dd>{t(type)}</dd>
          </div>
        ))}
      </dl>
      <p className="where-note">{t('specs.trackers.where.asARule')}</p>
      {children && <div className="where-next">{children}</div>}
    </section>
  )
}

export function NextStep({ kind, connected, orgSlug, onAdd }: { kind: WorkItemTicketKind; connected: boolean; orgSlug: string; onAdd(): void }) {
  const { t } = useTrackerWords(kind)
  const { connects } = TRACKER_HOMES.find((one) => one.kind === kind)!
  if (connected) {
    return (
      <>
        <p>{t('specs.trackers.where.thereIs')}</p>
        <PrimaryButton className="min-h-9 w-fit gap-2" onClick={onAdd} data-tracker-add="">
          <Plus aria-hidden="true" className="size-4 shrink-0" />
          {t('specs.trackers.add.button')}
        </PrimaryButton>
      </>
    )
  }
  return (
    <>
      <p>{t('specs.trackers.where.notYet')}</p>
      <div>
        <ShellLink href={connectionsPath(orgSlug, connects)} className={`${PRIMARY_BUTTON_CLASS} min-h-9 w-fit`} data-tracker-connect={kind}>{t('specs.trackers.add.connect')}</ShellLink>
        <a href={guidePath(CONNECTION_GUIDES[connects])} target="_blank" rel="noopener" className="where-guide" data-tracker-guide="">
          {t('specs.trackers.where.guide')}
          <ExternalLink aria-hidden="true" className="size-4 shrink-0" />
          <span className="sr-only">{t('specs.sources.newTab')}</span>
        </a>
      </div>
    </>
  )
}
