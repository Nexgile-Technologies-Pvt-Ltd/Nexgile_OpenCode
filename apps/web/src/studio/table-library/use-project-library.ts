import { startOf } from '@nexgile/agent-spec/cut'
import { useCallback, useRef } from 'react'
import { STUDIO_PROJECT_LIMITS, type StudioDecisionTableInfo, type StudioDecisionTableTake, type StudioProjectDecisionTable, type StudioProjectDecisionTables } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useRead } from '../changes/use-read'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
import { isUnanswered } from '../studio-errors'
import { libraryProblem } from './library-words'
import { useStep } from '../release/parts'

/** What somebody else approves shows without a reload. */
const REFRESH_MS = 60_000

export interface ProjectLibrary {
  /** Null while it is read for the first time, and when that did not work. */
  value: StudioProjectDecisionTables | null
  /** Why it could not be read. What was read before stays. */
  error: unknown
  reading: boolean
  again(): void
}

/** What a project has from the library of tables, and what it could take (FLW-4). Null: the switch is off. */
export function useProjectLibrary(client: StudioClient, { orgId, projectId }: { orgId: string; projectId: string }, version: number): ProjectLibrary | null {
  const isOn = useGap('flw', orgId)
  const read = useCallback((signal: AbortSignal) => client.call('studio.decisionTables.ofProject', { params: { orgId, projectId } }, { signal }), [client, orgId, projectId, version]) // eslint-disable-line react-hooks/exhaustive-deps -- a newer version of the project can have other tables
  const { value, error, reading, again } = useRead(isOn ? read : null)
  usePeriodicRefresh(again, REFRESH_MS)
  /** While it is read again, what was there stays. */
  const known = useRef<StudioProjectDecisionTables | null>(null)
  if (value) known.current = value
  return isOn ? { value: value ?? known.current, error, reading, again } : null
}

export type TakeInto = (table: Pick<StudioDecisionTableInfo, 'id' | 'title'> & { version: number }, conflicts?: StudioDecisionTableTake['conflicts'], onRefused?: (error: unknown) => void) => void

const messageOf = (t: TFunction, name: string, version: number) => startOf(t('studio.tableLibrary.take.message', { name, version }), STUDIO_PROJECT_LIMITS.message)

/** After a press that nobody answered: the project has this version by now, and after `replace` nothing of its own in it. */
export const hasTaken = (tables: readonly StudioProjectDecisionTable[], { tableId, version, conflicts }: Pick<StudioDecisionTableTake, 'tableId' | 'version' | 'conflicts'>): boolean =>
  tables.some((one) => one.is === 'copy' && one.table?.id === tableId && one.version === version && (conflicts !== 'replace' || !one.changed))

/** Takes a version that projects can take into one of them, on top of its newest version. */
export function useTakeInto(client: StudioClient, params: { orgId: string; projectId: string }, onTaken: (version: number) => void): { busy: boolean; error: unknown; take: TakeInto } {
  const { t } = useTranslation()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, libraryProblem)
  /** What was asked for and has no answer yet. */
  const unanswered = useRef<string | null>(null)
  const take: TakeInto = ({ id, title, version }, conflicts = 'ask', onRefused) => void run('take', async () => {
    const wish = { tableId: id, version, conflicts }
    const name = JSON.stringify(wish)
    const look = () => client.call('studio.decisionTables.ofProject', { params })
    const done = () => {
      unanswered.current = null
      onTaken(version)
    }
    const { version: base, tables } = await look()
    if (unanswered.current === name && hasTaken(tables, wish)) return done()
    const body: StudioDecisionTableTake = { ...wish, base, message: messageOf(t, title, version) }
    unanswered.current = name
    try {
      await once(body, (idempotencyKey) => client.call('studio.decisionTables.take', { params, body }, { idempotencyKey }))
    } catch (caught) {
      if (!isUnanswered(caught)) unanswered.current = null
      else if (hasTaken((await look()).tables, wish)) return done()
      onRefused?.(caught)
      throw caught
    }
    done()
  })
  return { busy: busy !== null, error, take }
}
