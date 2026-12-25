/** The versions of a project, the newest first: who made each one, how and why, and the ways to a comparison (STU-7). */
import { useCallback, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { StudioVersion } from '@nexgile/platform-client'
import { formatDateTime } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { navigateShell } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import type { StudioClient } from '../home-store'
import { comparisonPath, type Pair } from './comparison'
import { FOCUS, LINK, makerWords, Problem, Reading, SCROLLS } from './parts'
import { useRead } from './use-read'

export function VersionRows({ versions, newest, pathOf }: { versions: readonly StudioVersion[]; newest: number; pathOf(pair: Pair): string }) {
  const { t } = useTranslation()
  return (
    <ol role="list" className="flex min-w-0 flex-col rounded-lg border border-border bg-raised" data-versions={versions.length}>
      {versions.map((one) => {
        const { version, message, restoredFrom, joined, basedOn, changedFiles } = one
        return (
          <li key={version} className="flex min-w-0 flex-col gap-0.5 border-t border-border p-3 text-label first:border-t-0" data-version={version}>
            <p className="flex min-w-0 flex-wrap items-baseline gap-x-2">
              <span className="font-semibold">{t('studio.changes.version', { version })}</span>
              {version === newest && <span className="rounded border border-border px-1.5 text-label-sm text-secondary">{t('studio.changes.versions.newest')}</span>}
              <span className="text-label-sm text-secondary">{formatDateTime(one.at)}</span>
            </p>
            <p dir="auto" className="text-label-sm text-secondary wrap-anywhere" data-made-by={one.madeBy}>{makerWords(t, one)}</p>
            {message && <p dir="auto" className="wrap-anywhere">{message}</p>}
            {restoredFrom !== null && <p className="text-label-sm text-secondary">{t('studio.changes.versions.restored', { version: restoredFrom })}</p>}
            {joined && basedOn !== null && <p className="text-label-sm text-secondary">{t('studio.changes.versions.joined', { version: basedOn })}</p>}
            <p className="flex flex-wrap gap-x-4 text-label-sm text-secondary">
              <span>{t('studio.changes.versions.files', { count: changedFiles })}</span>
              <ShellLink href={pathOf({ from: version === 1 ? null : version - 1, to: version })} className={LINK} aria-label={t('studio.changes.versions.whatOf', { version })} data-what-changed={version}>{t('studio.changes.versions.what')}</ShellLink>
              {version < newest - 1 && <ShellLink href={pathOf({ from: version, to: newest })} className={LINK} aria-label={t('studio.changes.versions.sinceOf', { version })} data-changed-since={version}>{t('studio.changes.versions.since')}</ShellLink>}
            </p>
          </li>
        )
      })}
    </ol>
  )
}

/** Any two versions by their numbers. The older one can be the second: then it says what changes by going back. */
export function ChoosePair({ newest, pair, onCompare }: { newest: number; pair: { from: number; to: number }; onCompare(pair: Pair): void }) {
  const { t } = useTranslation()
  const id = useId()
  const [typed, setTyped] = useState({ from: String(pair.from), to: String(pair.to) })
  return (
    <form
      className="flex min-w-0 flex-wrap items-end gap-3"
      onSubmit={(event) => {
        event.preventDefault()
        onCompare({ from: Number(typed.from), to: Number(typed.to) })
      }}
      data-choose-versions=""
    >
      {(['from', 'to'] as const).map((end) => (
        <div key={end} className="flex flex-col gap-1">
          <label htmlFor={`${id}-${end}`} className="text-label-sm font-medium">{end === 'from' ? t('studio.changes.versions.from') : t('studio.changes.versions.to')}</label>
          <input id={`${id}-${end}`} type="number" inputMode="numeric" min={1} max={newest} step={1} required value={typed[end]} onChange={(event) => setTyped({ ...typed, [end]: event.target.value })} className={`h-9 w-28 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm ${FOCUS}`} data-choose-version={end} />
        </div>
      ))}
      <SecondaryButton type="submit" className="h-9" data-compare="">{t('studio.changes.versions.compare')}</SecondaryButton>
    </form>
  )
}

export function VersionList({ client, orgId, orgSlug, projectId, newest }: { client: StudioClient; orgId: string; orgSlug: string; projectId: string; newest: number }) {
  const { t } = useTranslation()
  // Again when somebody saved a newer version
  const read = useCallback((signal: AbortSignal) => client.call('studio.versions.list', { params: { orgId, projectId }, query: {} }, { signal }), [client, orgId, projectId, newest]) // eslint-disable-line react-hooks/exhaustive-deps
  const first = useRead(read)
  const [shown, setShown] = useState<{ versions: StudioVersion[]; more: boolean } | null>(null)
  useEffect(() => {
    if (first.value) setShown(first.value)
  }, [first.value])

  const [before, setBefore] = useState<number | null>(null)
  const readMore = useCallback((signal: AbortSignal) => client.call('studio.versions.list', { params: { orgId, projectId }, query: { before: before! } }, { signal }), [client, orgId, projectId, before])
  const next = useRead(before === null ? null : readMore)
  useEffect(() => {
    if (!next.value) return
    const { versions, more } = next.value
    setBefore(null)
    setShown((now) => (now && now.versions.at(-1)!.version === before ? { versions: [...now.versions, ...versions], more } : now))
  }, [next.value, before])

  const pathOf = (pair: Pair) => comparisonPath(orgSlug, projectId, pair)
  return (
    <div className={SCROLLS} data-version-list="">
      <div className="mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4">
        <h2 className="text-label-lg font-semibold">{t('studio.changes.versions.title')}</h2>
        {newest > 1 && <ChoosePair key={newest} newest={newest} pair={{ from: newest - 1, to: newest }} onCompare={(pair) => navigateShell(pathOf(pair))} />}
        {first.error !== null && <Problem error={first.error} onRetry={first.again} />}
        {!shown && first.reading && <Reading text={t('studio.changes.versions.reading')} />}
        {shown && <VersionRows versions={shown.versions} newest={newest} pathOf={pathOf} />}
        {next.error !== null && <Problem error={next.error} onRetry={next.again} />}
        {shown?.more && next.error === null && <SecondaryButton onClick={() => setBefore(shown.versions.at(-1)!.version)} disabled={next.reading} className="self-start" data-more-versions="">{t('studio.changes.versions.more')}</SecondaryButton>}
      </div>
    </div>
  )
}
