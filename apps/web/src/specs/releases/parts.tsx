/** Small pieces the pages of releases share (SCP-4): badges, facts, and Download with its words while it runs. */
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { PlatformClient, Release, ReleaseKind } from '@nexgile/platform-client'
import { Download } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import { saveBlobAs } from '../../settings/audit-export'
import { platform } from '../../shell/platform'
import { SpecsProblemNotice } from '../components/parts'
import { sayIfHidden } from '../repo/hidden-folder'
import { useVersionTimes } from '../versions/parts'
import { RELEASE_KIND_KEYS, releaseProblem, type ReleaseProblem } from './model'

export type ReleasesClient = Pick<PlatformClient, 'call' | 'download'>

export function ReleaseKindBadge({ kind }: { kind: ReleaseKind }) {
  const { t } = useTranslation()
  return <span className="shrink-0 rounded border border-border px-1.5 py-0.5 text-label-sm" data-release-kind={kind}>{t(RELEASE_KIND_KEYS[kind])}</span>
}

/** "Yes" or "Not yet" about an approval, never by colour alone. */
export function ApprovedMark({ approved }: { approved: boolean }) {
  const { t } = useTranslation()
  return (
    <span className={`shrink-0 rounded px-1.5 py-0.5 text-label-sm ${approved ? 'bg-accent-tint text-accent' : 'border border-border text-foreground/70'}`} data-approved={approved}>
      {approved ? t('specs.releases.view.approved') : t('specs.releases.view.notApproved')}
    </span>
  )
}

/** What a frozen release holds, in one line ("42 documents, 7 specs, 120 work items, 60 test cases"). */
export function useHolds() {
  const { t } = useTranslation()
  return (r: Pick<Release, 'counts'>): string => {
    const c = r.counts
    if (!c) return ''
    return [
      t('specs.releases.counts.documents', { count: c.documents }),
      t('specs.releases.counts.specs', { count: c.specs }),
      ...(c.workItems > 0 ? [t('specs.releases.counts.workItems', { count: c.workItems })] : []),
      ...(c.testCases > 0 ? [t('specs.releases.counts.testCases', { count: c.testCases })] : []),
    ].join(', ')
  }
}

/** "Frozen Dec 28, 2026, 10:12 AM by Olivia". */
export function useFrozenWords(): (r: Pick<Release, 'frozenAt' | 'frozenByName'>) => string {
  const { t } = useTranslation()
  const { dateTime } = useVersionTimes()
  return (r) => {
    const time = dateTime(r.frozenAt!)
    return r.frozenByName ? t('specs.releases.view.frozenBy', { time, name: r.frozenByName }) : t('specs.releases.view.frozenAt', { time })
  }
}

/** The branch, tag or commit of each repository it names, with the commit a branch was at when it was frozen. */
export function useCodeWords(): (r: Pick<Release, 'repositories'>) => string {
  const { t } = useTranslation()
  return (r) => r.repositories.map((g) => (g.commit ? t('specs.releases.view.codeAt', { repository: g.fullName, branch: g.ref, commit: g.commit.slice(0, 7) }) : `${g.fullName} ${g.ref}`)).join(', ')
}

/** The name in an answer's `Content-Disposition`; `release.zip` when it says none this app would write. */
export function exportName(disposition: string | null): string {
  return /filename="([A-Za-z0-9][\w.-]{0,150}\.zip)"/.exec(disposition ?? '')?.[1] ?? 'release.zip'
}

export interface ReleaseDownload {
  busy: boolean
  problem: ReleaseProblem | null
  start(): void
}

/** Downloads the zip file of a frozen release; a second press while it is made does nothing. Null: there is none yet. */
export function useReleaseDownload(orgId: string, release: Pick<Release, 'id'> | null, client: ReleasesClient = platform, save: (blob: Blob, fileName: string) => void = saveBlobAs): ReleaseDownload {
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useState<ReleaseProblem | null>(null)
  const running = useRef(false)
  const mounted = useRef(true)
  useEffect(() => {
    mounted.current = true
    return () => {
      mounted.current = false
    }
  }, [])

  async function download() {
    if (running.current || !release) return
    running.current = true
    setBusy(true)
    setProblem(null)
    try {
      const res = await client.download('specs.releases.export', { params: { orgId, releaseId: release.id } })
      const [file, name] = [await res.blob(), exportName(res.headers.get('content-disposition'))]
      save(file, name)
      await sayIfHidden(file, name).catch(() => {})
    } catch (error) {
      if (mounted.current) setProblem(releaseProblem(error))
    } finally {
      running.current = false
      if (mounted.current) setBusy(false)
    }
  }
  return { busy, problem, start: () => void download() }
}

export function DownloadRelease({ orgId, release, client = platform, save = saveBlobAs }: { orgId: string; release: Pick<Release, 'id' | 'name'>; client?: ReleasesClient; save?(blob: Blob, fileName: string): void }) {
  const { t } = useTranslation()
  const { busy, problem, start } = useReleaseDownload(orgId, release, client, save)
  return (
    <>
      <SecondaryButton className="gap-1.5" onClick={start} disabled={busy} aria-disabled={busy} aria-busy={busy} aria-label={t('specs.releases.download.of', { name: release.name })} data-release-download={release.id}>
        <Download aria-hidden="true" className="size-4 shrink-0" />
        {busy ? t('specs.releases.download.busy') : t('specs.releases.download.button')}
      </SecondaryButton>
      {/* its words take the width there is and never ask for more: a row that grows with them squeezes what stands beside it */}
      {problem && <div className="basis-full contain-inline-size empty:hidden"><SpecsProblemNotice problem={problem} /></div>}
    </>
  )
}

export function Fact({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      <dt className="text-label-sm text-foreground/70">{label}</dt>
      <dd className="min-w-0 text-label-sm font-medium wrap-anywhere">{children}</dd>
    </div>
  )
}
