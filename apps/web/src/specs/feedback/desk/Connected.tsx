/** The requirements, work items and designs that belong to a theme, with where they stand (FDB-2). What the reader may not open is left out by the server. */
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { FileText, Network, Rocket, SquareKanban, Waypoints, type LucideIcon } from 'lucide-react'
import type { Connections, SpecProjectDetail, ThemeDetail } from '@nexgile/platform-client'
import { formatNumber } from '../../../format'
import type { CurrentOrg } from '../../../shell/OrgRoute'
import { useKeptOpen } from '../../../shell/kept-place'
import { ShellLink } from '../../components/parts'
import { useSheet } from '../../components/sheet-address'
import { SPECS_LINK_ACTION } from '../../components/specs-styles'
import { connectionsPlace } from '../../connections/connections-address'
import { twinsTold } from '../../connections/connections-model'
import { openConnections } from '../../connections/open-connections'
import { useProjectEvents, type SpecsClient } from '../../hooks/useSpecsProject'
import { serverNow } from '../../../server-clock'
import { liveWords, peopleOf } from './live-model'
import { CONNECTED_SHOWN, connectedRows, type ConnectedKind, type ConnectedRow } from './model'
import { DeskCard } from './parts'

const ICONS: Readonly<Record<ConnectedKind, LucideIcon>> = { requirement: FileText, page: FileText, design: Network, work_item: SquareKanban, release: Rocket }

export function ConnectedView({ rows, isLoading, everything, after }: { rows: readonly ConnectedRow[]; isLoading: boolean; everything?: ReactNode; after?: ReactNode }) {
  const { t } = useTranslation()
  const [showsAll, setShowsAll] = useKeptOpen('desk-connected')
  const shown = showsAll ? rows : rows.slice(0, CONNECTED_SHOWN)
  const waits = isLoading ? '' : undefined
  return (
    <DeskCard id="desk-connected" title={t('specs.feedback.desk.connected.title')} aside={everything} data-desk-connected={String(rows.length)}>
      {rows.length === 0 ? (
        <p className="text-label-sm text-secondary" data-answer-waits={waits}>{t(isLoading ? 'specs.feedback.desk.connected.loading' : 'specs.feedback.desk.connected.none')}</p>
      ) : (
        <ul className="flex min-w-0 flex-col divide-y divide-border border-t border-border" data-answer-waits={waits}>
          {shown.map((row) => {
            const Icon = ICONS[row.kind]
            return (
              <li key={row.id} className="flex min-w-0 items-center gap-2 py-2 text-label-sm" data-desk-connected-row={row.id}>
                <Icon aria-hidden="true" className="size-4 shrink-0 text-secondary" />
                <span className="min-w-0 flex-1 truncate" title={row.title ? `${row.name}: ${row.title}` : row.name}>
                  {row.href ? <ShellLink href={row.href} className="rounded-sm underline-offset-2 outline-none hover:underline focus-visible:ring-2 focus-visible:ring-accent">{row.name}</ShellLink> : row.name}
                  {row.title && <span className="text-secondary"> {row.title}</span>}
                </span>
                {row.state && <span className="shrink-0 text-secondary" data-desk-connected-state="">{'key' in row.state ? t(row.state.key, row.state.values) : row.state.text}</span>}
              </li>
            )
          })}
        </ul>
      )}
      {rows.length > shown.length && <button type="button" className={`${SPECS_LINK_ACTION} self-start text-label-sm`} onClick={() => setShowsAll(true)}>{t('specs.feedback.desk.connected.all', { count: rows.length })}</button>}
      {after}
    </DeskCard>
  )
}

/** Everything that hangs on the theme, as a map or a list beside it (LNK-2); the page's `ProjectFrame` draws the sheet. */
function Everything({ themeKey }: { themeKey: string }) {
  const { t } = useTranslation()
  const isOpen = connectionsPlace(useSheet()) !== null
  return (
    <button type="button" aria-expanded={isOpen} onClick={() => openConnections(`theme:${themeKey}`)} className={`${SPECS_LINK_ACTION} inline-flex items-center gap-1.5 text-label-sm pointer-coarse:min-h-11`} data-connections-button="">
      <Waypoints aria-hidden="true" className="size-4" />
      {t('specs.connections.action')}
    </button>
  )
}

/** What happens when it is live (FDB-3), or what happened; and the way to say so for work that no release has. */
export function WhenLive({ theme, now, onMark }: { theme: Pick<ThemeDetail, 'live' | 'status'>; now: number; onMark?: (() => void) | undefined }) {
  const { t } = useTranslation()
  const { now: live, told } = theme.live
  if (!live && theme.status === 'archived') return null
  if (!live) {
    return (
      <p className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1 text-label-sm text-secondary" data-desk-when-live="">
        <span>{t('specs.feedback.desk.connected.whenLive')}</span>
        {onMark && <button type="button" className={`${SPECS_LINK_ACTION} pointer-coarse:min-h-11`} onClick={onMark} data-desk-mark="">{t('specs.feedback.desk.live.mark.title')}</button>}
      </p>
    )
  }
  const words = liveWords(live, now)
  const people = peopleOf(told)
  return <p className="text-label-sm text-secondary wrap-anywhere" data-desk-when-live="live"><span dir="auto">{t(words.key, words.values)}</span>. {t(told ? 'specs.feedback.desk.connected.wereTold' : 'specs.feedback.desk.connected.notTold', { count: people, n: formatNumber(people) })}</p>
}

export function Connected({ org, project, theme, client, onMark }: { org: CurrentOrg; project: SpecProjectDetail; theme: ThemeDetail; client: SpecsClient; onMark?: (() => void) | undefined }) {
  const [connections, setConnections] = useState<Connections | null | undefined>(undefined)
  const read = useCallback(() => {
    client.call('specs.connections.get', { params: { orgId: org.orgId, projectId: project.id }, query: { of: `theme:${theme.id}`, depth: 2 } }).then((answer) => setConnections(twinsTold(answer)), () => {
      // what the theme itself knows is still there
      setConnections((current) => current ?? null)
    })
  }, [client, org.orgId, project.id, theme.id])
  // a decision, or the agent, may have brought something new
  const linked = `${theme.links.map((l) => l.id).join()} ${theme.look.verdict?.id ?? ''} ${theme.next.current?.id ?? ''}`
  useEffect(read, [read, linked])
  useProjectEvents(org.orgId, project.id, read)
  const rows = useMemo(() => connectedRows(theme, connections ?? null, { orgSlug: org.slug, projectKey: project.key }), [theme, connections, org.slug, project.key])
  return <ConnectedView rows={rows} isLoading={connections === undefined} everything={<Everything themeKey={theme.key} />} after={<WhenLive theme={theme} now={serverNow()} onMark={onMark} />} />
}
