import { useCallback, useRef } from 'react'
import { STUDIO_PROJECT_LIMITS, type StudioDecisionTableInfo, type StudioDecisionTableTake, type StudioProjectDecisionTables, type StudioSaved } from '@nexgile/platform-client'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { useRead } from '../changes/use-read'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { useOnce } from '../once'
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

const messageOf = (t: TFunction, name: string, version: number) => t('studio.tableLibrary.take.message', { name, version }).slice(0, STUDIO_PROJECT_LIMITS.message)

/** Takes a version that projects can take into one of them, on top of its newest version. */
export function useTakeInto(client: StudioClient, params: { orgId: string; projectId: string }, onTaken: (saved: StudioSaved, version: number) => void): { busy: boolean; error: unknown; take: TakeInto } {
  const { t } = useTranslation()
  const once = useOnce()
  const { busy, error, run } = useStep(undefined, libraryProblem)
  const take: TakeInto = ({ id, title, version }, conflicts = 'ask', onRefused) => void run('take', async () => {
    const { version: base } = await client.call('studio.decisionTables.ofProject', { params })
    const body: StudioDecisionTableTake = { tableId: id, version, base, conflicts, message: messageOf(t, title, version) }
    try {
      onTaken(await once(body, (idempotencyKey) => client.call('studio.decisionTables.take', { params, body }, { idempotencyKey })), version)
    } catch (caught) {
      onRefused?.(caught)
      throw caught
    }
  })
  return { busy: busy !== null, error, take }
}
