/**
 * The agent's work on the document (a draft, a change that was asked for) over the chats of the tab **Agent** (PGE-3). It is there
 * while somebody asks for it, then alone in the tab, while the agent works on it and while its text waits for an answer, and stays with
 * its result until the person closes it; a form that is cancelled goes at once. After that, and on the next visit, one line says what
 * the last work was and opens it again. Work that left nothing behind (failed, stopped, refused) folds into that line by itself once
 * the text of the page changed, and is no more to be seen once the page is approved: the red "Draft: Failed" stood beside a page
 * that everybody had agreed to long ago (QAL-1). While the agent has no AI connection it
 * can use there is nothing to start: the chats below say who sets it up, and what leads here goes to that card.
 */
import { useEffect, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, X } from 'lucide-react'
import { focusSoon } from '@nexgile/ui/focus-soon'
import { platform } from '../../shell/platform'
import type { SpecDocumentContext } from '../editor/registries'
import { statusLine } from './AgentJobPanel'
import { agentActionsShown, isActive } from './model'
import { useAgentReadiness, useSetupInChat } from './readiness'
import { agentJobStoreFor, type AgentJobState } from './store'
import { keepSetupInSight } from './chat/setup-in-sight'

/** What the agent has to do with the document now, as a key; null when nothing. */
export function workOf({ job, composing, problem }: Pick<AgentJobState, 'job' | 'composing' | 'problem'>): string | null {
  if (composing) return 'composing'
  if (job && (isActive(job) || job.textWaits)) return job.id
  return problem ? 'problem' : null
}

/** Whether the work is over and the page has nothing from it: it is of interest until the page goes on without it. */
export const isWithoutResult = (job: AgentJobState['job']): boolean => !!job && !isActive(job) && job.status !== 'succeeded' && !job.textWaits

type TextChange = { docChanged: boolean; before: { textContent: string } }

/** Whether somebody wrote in the page: not its text that arrives while it opens, which comes as one change of an empty page. */
export const changesTheText = ({ docChanged, before }: TextChange): boolean => docChanged && before.textContent.trim() !== ''

/** `asked` grows each time something on the page leads here. */
export function AgentJobStrip({ ctx, asked, children }: { ctx: SpecDocumentContext; asked: number; children: ReactNode }) {
  const { t } = useTranslation()
  const { orgId, projectId, documentId } = ctx
  const store = useMemo(() => agentJobStoreFor(platform, { orgId, projectId, documentId }), [orgId, projectId, documentId])
  const state = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const work = workOf(state)
  const [isShown, setShown] = useState(asked > 0)
  const isSetupBelow = useSetupInChat(useAgentReadiness(platform, orgId, projectId, agentActionsShown(ctx)))
  const isOnlySetup = isSetupBelow && !state.job
  // only with the press itself: a connection that goes away later takes the keyboard from nobody
  const onlySetupNow = useRef(isOnlySetup)
  onlySetupNow.current = isOnlySetup
  useEffect(() => {
    if (asked === 0 || !onlySetupNow.current) return
    focusSoon(() => document.querySelector<HTMLElement>('[data-agent-drawer] [data-agent-setup] :is(button, a)'))
    return keepSetupInSight()
  }, [asked])
  const turn = (isOpen: boolean) => {
    setShown(isOpen)
    focusSoon(() => document.querySelector<HTMLElement>(isOpen ? '[data-side-section="agent"] h2' : state.job ? '[data-agent-job-last]' : '[data-frame-tab="agent"]'))
  }
  const before = useRef(work)
  useEffect(() => {
    const isCancelled = before.current === 'composing' && work === null
    before.current = work
    if (isCancelled) turn(false)
    else if (asked > 0 || work !== null) setShown(true)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `turn` reads the state of this drawing
  }, [asked, work])
  const hasNothing = work === null && isWithoutResult(state.job)
  const strip = useRef<HTMLDivElement>(null)
  const { editor } = ctx
  useEffect(() => {
    if (!editor || !isShown || !hasNothing) return
    const onUpdate = ({ transaction }: { transaction: TextChange }) => {
      // whoever reads it now, or is at its button, keeps it
      if (changesTheText(transaction) && !strip.current?.matches(':hover, :focus-within')) setShown(false)
    }
    editor.on('update', onUpdate)
    return () => void editor.off('update', onUpdate)
  }, [editor, isShown, hasNothing])
  if (isOnlySetup || (hasNothing && ctx.locked)) return null
  if (!isShown)
    return state.job ? (
      <button type="button" className="frame-agent-last" onClick={() => turn(true)} data-agent-job-last="">
        <ChevronRight aria-hidden="true" />
        {statusLine(state.job, t)}
      </button>
    ) : null
  return (
    <div ref={strip} className="frame-agent-job" data-side-section="agent">
      {children}
      {work !== 'composing' && (
        <button type="button" className="frame-button" aria-label={t('specs.frame.closeAgentJob')} title={t('specs.frame.closeAgentJob')} onClick={() => turn(false)} data-agent-job-close="">
          <X aria-hidden="true" />
        </button>
      )}
    </div>
  )
}
