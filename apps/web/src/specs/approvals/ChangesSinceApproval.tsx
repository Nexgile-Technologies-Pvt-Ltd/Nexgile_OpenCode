/**
 * What changed in a document since a person approved it (SGN-1 step 6), in the Approve dialog: the version their
 * approval holds compared with the text now (SPC-06's compare), as the changed blocks, removed ones and added ones.
 * They approve again after they saw it; a failed read says so and does not stop them.
 */
import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { VersionCompare } from '@nexgile/platform-client'
import { SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { specsProblem } from '../specs-errors'
import { statsLine } from '../versions/compare-model'
import { RenderedHunk } from '../versions/CompareView'

export function ChangesSinceApproval({ client, orgId, documentId, versionId, revision }: { client: SpecsClient; orgId: string; documentId: string; versionId: string; revision: number | null }) {
  const { t } = useTranslation()
  const [state, setState] = useState<{ status: 'loading' } | { status: 'ready'; compare: VersionCompare } | { status: 'error'; error: unknown }>({ status: 'loading' })
  const [round, setRound] = useState(0)
  // `revision`: a text that changes while the dialog is open is compared again
  useEffect(() => {
    let alive = true
    client.call('specs.versions.compare', { params: { orgId, documentId }, query: { from: versionId, to: 'current' } }).then(
      (compare) => alive && setState({ status: 'ready', compare }),
      (error) => alive && setState({ status: 'error', error }),
    )
    return () => {
      alive = false
    }
  }, [client, orgId, documentId, versionId, revision, round])
  return (
    <section aria-label={t('specs.approvals.approve.changesLabel')} className="flex min-w-0 flex-col gap-2" data-changes-since-approval={state.status}>
      <h3 className="text-label-sm font-medium">{t('specs.approvals.approve.changesLabel')}</h3>
      {state.status === 'loading' && <SkeletonRows rows={2} label={t('specs.versions.compare.loading')} />}
      {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => { setState({ status: 'loading' }); setRound((r) => r + 1) }} />}
      {state.status === 'ready' && <ChangesList compare={state.compare} />}
    </section>
  )
}

/** The changes themselves (unit tests render it with `react-dom/server`). */
export function ChangesList({ compare }: { compare: VersionCompare }) {
  const { t } = useTranslation()
  const stats = statsLine(compare)
  return (
    <>
      <p className="text-label-sm text-foreground/70" data-changes-stats="">{t(stats.key, stats.values)}</p>
      {compare.hunks.length > 0 && (
        // the list scrolls: it takes the focus so that a keyboard can
        <div tabIndex={0} role="group" aria-label={t('specs.approvals.approve.changesLabel')} className="flex max-h-60 min-w-0 flex-col gap-2 overflow-y-auto rounded-md border border-border p-2 outline-none focus-visible:ring-2 focus-visible:ring-accent" data-changes-list={compare.hunks.length}>
          {compare.hunks.map((hunk, i) => <RenderedHunk key={i} hunk={hunk} />)}
        </div>
      )}
    </>
  )
}
