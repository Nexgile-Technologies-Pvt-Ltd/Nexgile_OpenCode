/**
 * The bar above a spec's document that says what the agent can do or is doing with it:
 *
 * - The document waiting for approval still holds the template it started with: it says so and offers **Draft with
 *   agent**, the toolbar's action of that name. It goes once the document is written, by the agent or by hand. In a
 *   Quick spec, where nothing waits for approval, it stands on the first document that nobody wrote.
 * - The agent wrote that document, and its text rests on restricted sources and waits for this person (TRC-9): it says
 *   that and leads to it, so that nobody has a draft written twice.
 * - The agent has a job on the document, and the page is narrow: the job's status with **Show the job**. On a wide page
 *   the Agent tab beside the document says it; on a narrow one that tab is below the whole document.
 *
 * A page that the agent is writing already in the project's chat, once **New change** made it, offers no second draft (HLP-2).
 *
 * On the page of a document of the new screens (PGE-2) the first two are cards over the panel, and there is no line above
 * the text at all.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { SpecApprovals } from '@nexgile/platform-client'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { useSpecApprovals } from '../approvals/store'
import { useDocumentAlerts } from '../editor/DocumentAlerts'
import type { SpecDocumentContext } from '../editor/registries'
import { useDocumentNames } from '../hooks/useDocumentNames'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { statusLine } from './AgentJobPanel'
import { useDraftedInChat } from './chat/AgentWorks'
import { isActive } from './model'
import { agentJobStoreFor } from './store'
import { useJobEvents } from './useJobEvents'

/** While someone writes a document that was still empty, its approval step is read again this often until it says so. */
const WRITTEN_POLL_MS = 5_000

export interface DocumentAgentBarViewProps {
  /** The file of a document nobody wrote yet, else null. */
  emptyFile: string | null
  /** The agent's draft of it waits for this person's answer in the Agent tab. */
  draftWaits?: boolean
  /** The status of the job that works on the document now, else null. */
  jobStatus: string | null
  onDraft(): void
  onShowJob(): void
}

const BAR = 'flex flex-wrap items-center justify-between gap-3 rounded-md px-3 py-2 text-label-sm'

export function DocumentAgentBarView({ emptyFile, draftWaits = false, jobStatus, onDraft, onShowJob }: DocumentAgentBarViewProps) {
  const { t } = useTranslation()
  if (jobStatus !== null) {
    return (
      <div className={`${BAR} border border-border bg-foreground/[0.03] lg:hidden`} data-agent-job-bar="">
        <p className="font-medium">{jobStatus}</p>
        <SecondaryButton className="h-7 px-2 text-label-sm" onClick={onShowJob} data-agent-job-show="">{t('specs.agent.bar.showJob')}</SecondaryButton>
      </div>
    )
  }
  if (emptyFile === null) return null
  if (draftWaits) {
    return (
      <div className={`${BAR} bg-accent/10 ring-1 ring-accent/40`} data-draft-waits="">
        <p>{t('specs.agent.bar.waits', { file: emptyFile })}</p>
        <PrimaryButton className="h-8 px-3 text-label-sm" onClick={onShowJob} data-draft-waits-show="">{t('specs.agent.bar.showDraft')}</PrimaryButton>
      </div>
    )
  }
  return (
    <div className={`${BAR} bg-accent/10 ring-1 ring-accent/40`} data-start-draft="">
      <p>{t('specs.agent.bar.empty', { file: emptyFile })}</p>
      <PrimaryButton className="h-8 px-3 text-label-sm" onClick={onDraft} data-start-draft-button="">{t('specs.agent.actions.draft')}</PrimaryButton>
    </div>
  )
}

/** Whether this is the document to write now: the current phase's, or a Quick spec's next one, with nothing of its own and no suggestion in it. */
export function notWritten(approvals: Pick<SpecApprovals, 'phases' | 'nextToWrite'>, doc: { documentId: string; kind: string }): boolean {
  if (approvals.nextToWrite !== undefined) return approvals.nextToWrite === doc.kind
  const phase = approvals.phases.find(p => p.documentId === doc.documentId)
  return phase?.state === 'current' && phase.starter === true && phase.pendingSuggestions === 0
}

/** `onAsk`: the card's own way to a draft, in the chat that stands below it. */
export function DocumentAgentBar({ ctx, client, onDraft, onAsk, onShowJob }: { ctx: SpecDocumentContext; client: SpecsClient; onDraft(): void; onAsk(): void; onShowJob(): void }) {
  const { t } = useTranslation()
  const documentName = useDocumentNames()
  const { orgId, projectId, documentId, editor } = ctx
  const { state: approvals, reload } = useSpecApprovals(client, orgId, ctx.specId)
  const store = useMemo(() => agentJobStoreFor(client, { orgId, projectId, documentId }), [client, documentId, orgId, projectId])
  const { job, composing } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useJobEvents(ctx, store)
  const starter = approvals?.status === 'ready' && notWritten(approvals.value, { documentId, kind: ctx.kind })

  // typing makes the document a written one, but no project event says so: hide at once, and read the step again
  const [typed, setTyped] = useState(false)
  useEffect(() => {
    if (!editor || !starter) return
    const onUpdate = () => {
      if (editor.isFocused) setTyped(true)
    }
    editor.on('update', onUpdate)
    return () => {
      editor.off('update', onUpdate)
    }
  }, [editor, starter])
  useEffect(() => {
    if (!typed || !starter) return
    const timer = setInterval(() => void reload(), WRITTEN_POLL_MS)
    return () => clearInterval(timer)
  }, [typed, starter, reload])

  const active = isActive(job ?? null)
  const file = Object.hasOwn(SPEC_DOC_FILE_NAMES, ctx.kind) ? documentName(ctx.kind as SpecDocKind) : null
  const drafted = useDraftedInChat(ctx)
  const emptyFile = starter && !typed && !composing && !drafted ? file : null
  const areCards = useDocumentAlerts('agent', active || emptyFile === null ? [] : [job?.textWaits === true
    ? { id: 'draft-waits', weight: 50, kind: 'question', title: t('specs.frame.alert.draftWaits.title'), text: t('specs.agent.bar.waits', { file: emptyFile }), main: { label: t('specs.agent.bar.showDraft'), onPress: onShowJob } }
    : { id: 'start-draft', weight: 30, kind: 'info', title: t('specs.frame.alert.empty.title'), text: t('specs.frame.alert.empty.text'), main: { label: t('specs.agent.actions.draft'), onPress: onAsk } }])
  if (areCards) return null
  return (
    <DocumentAgentBarView
      emptyFile={emptyFile}
      draftWaits={job?.textWaits === true}
      jobStatus={active && job ? statusLine(job, t) : null}
      onDraft={onDraft}
      onShowJob={onShowJob}
    />
  )
}
