/** One thing more that the page of a box reads (LNK-2, LNK-3): waiting, read, or failed with a way to try again. */
import { useEffect, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { SecondaryButton } from '../../pages/page-parts'
import { SkeletonRows } from '../components/parts'

export type Reading<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'failed'; retry(): void }

/** Reads `load()` once for each `key`; null reads nothing. An answer that comes after the person went on is dropped. */
export function useRead<T>(key: string | null, load: () => Promise<T>): Reading<T> {
  const [read, setRead] = useState<{ key: string; round: number; value?: T; hasFailed: boolean } | null>(null)
  const [round, setRound] = useState(0)
  useEffect(() => {
    if (key === null) return
    let isCurrent = true
    load().then(
      (value) => isCurrent && setRead({ key, round, value, hasFailed: false }),
      () => isCurrent && setRead({ key, round, hasFailed: true }),
    )
    return () => {
      isCurrent = false
    }
    // The key says what is read
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, round])
  if (read === null || read.key !== key || read.round !== round) return { status: 'loading' }
  return read.hasFailed ? { status: 'failed', retry: () => setRound((n) => n + 1) } : { status: 'ready', value: read.value as T }
}

/** What stands there until it is read, and when it could not be. */
export function WhenRead<T>({ reading, rows = 2, children }: { reading: Reading<T>; rows?: number; children(value: T): ReactNode }) {
  const { t } = useTranslation()
  if (reading.status === 'loading') return <SkeletonRows rows={rows} label={t('specs.project.loading')} />
  if (reading.status === 'ready') return <>{children(reading.value)}</>
  return (
    <p className="flex flex-wrap items-center gap-2 text-muted-foreground" data-detail-failed="">
      {t('specs.connections.detail.failed')}
      <SecondaryButton onClick={reading.retry}>{t('specs.project.retry')}</SecondaryButton>
    </p>
  )
}
