/** The locks that a version was the newest one for, in the list of versions (ORG-4): who, why, and until when, also after they have ended. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Lock } from 'lucide-react'
import { written } from '@nexgile/agent-spec/signs'
import type { StudioLock } from '@nexgile/platform-client'
import { formatDateTime, formatNumber } from '../../format'
import { useRead } from '../changes/use-read'
import type { StudioClient } from '../home-store'
import { endWords, lockedBy, partWords } from './lock-words'

export type LocksByVersion = ReadonlyMap<number, readonly StudioLock[]>
const NONE: LocksByVersion = new Map()

/** By version, the first lock first. Nobody waits for it: the list says that a version was locked in any case. `turn`: read it again. */
export function useVersionLocks(client: StudioClient, orgId: string, projectId: string, isOn: boolean, turn: unknown): LocksByVersion {
  const read = useMemo(() => (isOn ? (signal: AbortSignal) => client.call('studio.locks.list', { params: { orgId, projectId } }, { signal }) : null), [client, orgId, projectId, isOn, turn]) // eslint-disable-line react-hooks/exhaustive-deps
  const { value } = useRead(read)
  return useMemo(() => {
    if (!value) return NONE
    const all = new Map<number, StudioLock[]>()
    for (const lock of [...value.open, ...value.ended].sort((a, b) => (a.at < b.at ? -1 : 1))) all.set(lock.version, [...(all.get(lock.version) ?? []), lock])
    return all
  }, [value])
}

/** More than so many locks on one version are counted: all of them stand on the page of who may see the project. */
const NAMED = 3

export function VersionLocks({ locks = [] }: { locks?: readonly StudioLock[] }) {
  const { t } = useTranslation()
  if (locks.length === 0) return null
  return (
    <ul role="list" className="flex min-w-0 flex-col gap-1 text-label-sm lg:col-start-1" data-version-locks={locks.length}>
      {locks.slice(0, NAMED).map((lock) => (
        <li key={lock.id} className="flex min-w-0 items-start gap-1.5" data-locked-part={lock.path}>
          <Lock aria-hidden="true" className="mt-0.5 size-3.5 shrink-0 text-accent" />
          <span className="min-w-0 wrap-anywhere">
            <span dir="auto" className="font-medium">{partWords(t, lock)}</span>. {t('studio.locks.byAt', { who: lockedBy(t, lock), time: formatDateTime(lock.at) })}: <q dir="auto">{written(lock.reason)}</q>{' '}
            <span className="text-secondary">{lock.ended ? endWords(t, lock) : lock.until ? t('studio.locks.endsAt', { time: formatDateTime(lock.until) }) : t('studio.locks.noEnd')}</span>
          </span>
        </li>
      ))}
      {locks.length > NAMED && <li>{t('studio.locks.moreLocks', { count: locks.length - NAMED, number: formatNumber(locks.length - NAMED) })}</li>}
    </ul>
  )
}
