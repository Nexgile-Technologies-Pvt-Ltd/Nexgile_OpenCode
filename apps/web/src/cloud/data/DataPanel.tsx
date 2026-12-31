/**
 * The databases beside a chat (WIS-4, docs/cloud/data-connections.md): the one that was asked last, or the one that somebody chooses: what may be seen, what is
 * hidden, what was asked in this chat, also what was refused, and what people wrote down about it (WIS-5). The rows of an answer are in the chat alone.
 */
import { useEffect, useId, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { DataQuestion, PlatformClient } from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { settingsPath } from '../../settings/registry'
import { shortName } from '../../shell/display'
import { ShellLink } from '../../shell/ShellLink'
import { FIELD, LINK } from '../looks'
import { useRows } from '../use-rows'
import type { DatabaseStore } from './data-store'
import { keptPagesPath } from './kept'
import { NotesCard } from './NotesCard'
import { Facts, NotRead, Pill } from './parts'
import { Questions } from './Questions'
import { stateOf } from './words'

export interface DataPlace {
  client: Pick<PlatformClient, 'call'>
  orgId: string
  slug: string
  workspaceId: string
}

/** A question can come at any moment while the agent works; else somebody asks in another window at most. */
const WORKING_MS = 3_000
const RESTING_MS = 20_000
const LIST_MS = 30_000

export default function DataPanel({ place, store, sessionId, isWorking }: { place: DataPlace; store: DatabaseStore; sessionId: string | undefined; isWorking: boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const { client, orgId, slug, workspaceId } = place
  const connections = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot) ?? []
  const rows = useRows<DataQuestion>(
    `${workspaceId}|${sessionId ?? ''}`, (page, signal) => client.call('data.workspaceQuestions', { params: { orgId, workspaceId }, query: { ...page, ...(sessionId !== undefined && { sessionId }) } }, { signal }), (question) => question.id,
  )
  const again = () => { if (!rows.reading) rows.again() }
  usePeriodicRefresh(again, isWorking ? WORKING_MS : RESTING_MS)
  usePeriodicRefresh(() => { void store.load() }, LIST_MS)
  // what came at the very end of the work
  const readAgain = rows.again
  const wasWorking = useRef(isWorking)
  useEffect(() => {
    if (wasWorking.current && !isWorking) readAgain()
    wasWorking.current = isWorking
  }, [isWorking, readAgain])
  /** Null: the one that was asked last. */
  const [chosen, setChosen] = useState<string | null>(null)
  const last = rows.items?.find(({ connection }) => connections.some((one) => one.id === connection.id))?.connection.id
  const connection = connections.find((one) => one.id === chosen) ?? connections.find((one) => one.id === last) ?? connections[0]
  return (
    <div className="@container flex min-w-0 flex-col gap-3 text-foreground" data-data-panel="">
      {connection && (
        <>
          <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1.5 px-1">
            {connections.length === 1
              ? <h2 className="min-w-0 text-label-lg font-semibold wrap-anywhere">{t('web.data.panel.titleOf', { name: shortName(connection.name) })}</h2>
              : (
                  <span className="flex min-w-0 items-center gap-2">
                    <label htmlFor={`${id}-one`} className="shrink-0 text-label-lg font-semibold">{t('web.data.panel.title')}</label>
                    <select id={`${id}-one`} value={connection.id} onChange={({ target }) => setChosen(target.value)} className={`${FIELD} h-9 min-w-0 max-w-full`} data-choose-connection="">
                      {connections.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}
                    </select>
                  </span>
                )}
            <Pill said={stateOf(connection)} name="connection" />
          </div>
          <Card>
            <Facts connection={connection} />
            <ShellLink href={`${settingsPath(slug, 'databases')}?connection=${encodeURIComponent(connection.id)}`} className={`${LINK} self-start text-label-sm`} data-to-connection="">{t('web.data.panel.open')}</ShellLink>
            <ShellLink href={keptPagesPath(slug)} className={`${LINK} self-start text-label-sm`} data-to-kept="">{t('web.data.panel.kept')}</ShellLink>
          </Card>
        </>
      )}
      <Card>
        <h2 className="text-label font-semibold">{t('web.data.record.title')}</h2>
        {rows.error !== null && <NotRead error={rows.error} reading={rows.reading} onRetry={rows.again} />}
        {rows.items === null && rows.error === null && <p role="status" className="text-label-sm text-secondary">{t('web.data.reading')}</p>}
        {rows.items?.length === 0 && <p className="text-label-sm text-secondary" data-nothing-asked="">{t('web.data.panel.none')}</p>}
        {rows.items !== null && rows.items.length > 0 && <Questions orgId={orgId} items={rows.items} />}
        {rows.moreError !== null && <NotRead error={rows.moreError} reading={rows.reading} onRetry={rows.more} />}
        {rows.isMore && <SecondaryButton className="self-start" disabled={rows.reading} onClick={rows.more} data-more-questions="">{t('web.data.record.more', { number: formatNumber(rows.items?.length ?? 0) })}</SecondaryButton>}
      </Card>
      {connection && <NotesCard key={connection.id} place={place} connection={connection} Frame={NotesFrame} isShort />}
    </div>
  )
}

function NotesFrame({ add, children }: { add: ReactNode; children: ReactNode }) {
  const { t } = useTranslation()
  return <Card><div className="flex flex-wrap items-center justify-between gap-2" data-notes-card=""><h2 className="text-label font-semibold">{t('web.data.notes.title')}</h2>{add}</div>{children}</Card>
}

const Card = ({ children }: { children: ReactNode }): ReactNode => <section className="flex min-w-0 flex-col gap-2 rounded-lg border border-border bg-raised px-4 py-3">{children}</section>
