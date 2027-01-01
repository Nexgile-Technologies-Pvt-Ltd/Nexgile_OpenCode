/**
 * What the Approve dialog says about the standards when a Design phase is approved (DSI-2): how many rules the design
 * breaks, for how many the agent could not tell, that it was not checked since it or a rule changed, or why the last
 * check gave no answer, with **Check now**. It never keeps anyone from approving: a check may take minutes, and an approver may know better.
 */
import { useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignStandards, PlatformClient } from '@nexgile/platform-client'
import { SecondaryButton } from '../../pages/page-parts'
import { JobTrouble } from '../agent/JobTrouble'
import { WarningNotRead } from '../components/choices'
import { SpecsProblemNotice } from '../components/parts'
import { designStandardsStore, type DesignStandardsState } from './design-store'
import { failureKey, standardsShown } from './model'

/** The notice's sentences: the counts of what was checked, then whether that is still so. */
export function approveWords(value: DesignStandards, t: (key: string, values?: Record<string, unknown>) => string): string[] {
  const words: string[] = []
  const { breaksMust, breaksShould, unclear } = value.counts
  if (breaksMust > 0) words.push(t('specs.standards.approve.must', { count: breaksMust }))
  if (breaksShould > 0) words.push(t('specs.standards.approve.should', { count: breaksShould }))
  // "breaks none" would be a promise the check did not make: for these rules the agent could not tell
  if (unclear > 0) words.push(t(words.length === 0 ? 'specs.standards.approve.unclearOnly' : 'specs.standards.approve.unclear', { count: unclear }))
  if (value.state === 'running') words.push(t('specs.standards.approve.running'))
  else if (value.state === 'unchecked') words.push(t('specs.standards.approve.unchecked'))
  else if (value.state === 'outdated') words.push(t('specs.standards.approve.outdated'))
  else if (value.state === 'failed') words.push(t('specs.standards.panel.failed'), t(failureKey(value.reason)))
  else if (words.length === 0) words.push(t('specs.standards.approve.clean'))
  return words
}

export function ApproveNoticeView({ projectId, state, onCheck }: { projectId: string; state: DesignStandardsState; onCheck(): void }) {
  const { t } = useTranslation()
  const { value } = state
  if (!value || !standardsShown(value)) return null
  const due = value.state === 'unchecked' || value.state === 'outdated' || value.state === 'failed'
  return (
    <div className="flex min-w-0 flex-col gap-2 rounded-md border border-border bg-foreground/[0.03] p-3 text-label-sm" data-approve-standards={value.state}>
      {approveWords(value, t).map((words) => (
        <p key={words}>{words}</p>
      ))}
      {value.state === 'failed' && <JobTrouble projectId={projectId} errorCode={value.reason} at={value.checkedAt} />}
      {due && value.mayCheck && (
        <div>
          <SecondaryButton onClick={onCheck} disabled={state.starting} aria-disabled={state.starting} data-approve-standards-check="">{t('specs.standards.panel.check')}</SecondaryButton>
        </div>
      )}
      <SpecsProblemNotice problem={state.problem} />
    </div>
  )
}

export function ApproveNotice({ client, orgId, projectId, documentId }: { client: Pick<PlatformClient, 'call'>; orgId: string; projectId: string; documentId: string }) {
  const store = designStandardsStore(client, orgId, documentId)
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  if (state.value === null && state.error) return <WarningNotRead of="standards" error={state.error} again={() => void store.load()} />
  return <ApproveNoticeView projectId={projectId} state={state} onCheck={() => void store.check()} />
}
