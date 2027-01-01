/**
 * GRN-1.3: **Start with the agent** on the project home, with its **Get started** button, and the drawer's progress
 * strip of a Get started run (`get-started.ts` says what each does). The views take their data as props (unit tests
 * render them with `react-dom/server`); `useWorkflowView` reads `specs.workflows.get` into one store per project, which
 * the home's block and the drawer's strip share, and the drawer's `DrawerGetStartedStrip` reads it again each time an
 * answer of the open chat ends (the agent saves the run while it answers) and when another chat opens: the block then
 * says the run is under way without waiting for the home's next refresh.
 */
import { SpecsIcon } from '../../components/SpecsIcon'
import { useCallback, useEffect, useId, useMemo, useRef, useState, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Sparkles } from 'lucide-react'
import { SPECS_CONTROL, SPECS_PANEL } from '../../components/SpecsScreen'
import type { PlatformClient, SpecWorkflowView } from '@nexgile/platform-client'
import type { GetStartedStep } from '@nexgile/platform-client/schemas/specs-workflows'
import { PrimaryButton } from '../../../pages/page-parts'
import { statusOf } from '../../../shell/errors'
import { useFlag } from '../../../shell/flags'
import { runUnderWay, STAGE_KEYS, stripOf } from './get-started'
import { streamingAnswer, type ChatStore } from './store'

export type WorkflowClient = Pick<PlatformClient, 'call'>

/** One project's Get started view, shared by the home's block and the drawer's strip: a read by either shows in both. */
export interface WorkflowViewStore {
  snapshot(): SpecWorkflowView | null
  /** It was asked for once, whatever came: a null is an answer from then on. */
  isRead(): boolean
  subscribe(listener: () => void): () => void
  /** Reads it again; the last read wins. A 404 or 403 (switched off, or the project is gone) clears it; another failure keeps it. */
  refresh(): Promise<void>
}

export function createWorkflowViewStore(client: WorkflowClient, orgId: string, projectId: string): WorkflowViewStore {
  let view: SpecWorkflowView | null = null
  let isRead = false
  let generation = 0
  const listeners = new Set<() => void>()
  const set = (next: SpecWorkflowView | null) => {
    view = next
    isRead = true
    for (const l of [...listeners]) l()
  }
  return {
    snapshot: () => view,
    isRead: () => isRead,
    subscribe(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    async refresh() {
      const gen = ++generation
      try {
        const next = await client.call('specs.workflows.get', { params: { orgId, projectId, workflow: 'get_started' } })
        if (gen === generation) set(next)
      } catch (error) {
        if (gen !== generation) return
        const status = statusOf(error)
        set(status === 404 || status === 403 ? null : view)
      }
    },
  }
}

const viewStores = new Map<string, WorkflowViewStore>()

/** The project's one store (the home and the drawer share it). */
export function workflowViewStoreFor(client: WorkflowClient, orgId: string, projectId: string): WorkflowViewStore {
  const key = `${orgId}:${projectId}`
  let store = viewStores.get(key)
  if (!store) {
    store = createWorkflowViewStore(client, orgId, projectId)
    viewStores.set(key, store)
  }
  return store
}

/** Forgets the stores (tests). */
export function resetWorkflowViews(): void {
  viewStores.clear()
}

/** The project's Get started view (null until read, or when it cannot be), read when the view mounts; `refresh` reads it again. */
export function useWorkflowView(client: WorkflowClient, orgId: string, projectId: string, isWanted = true): { view: SpecWorkflowView | null; isRead: boolean; refresh(): Promise<void> } {
  const on = useFlag('specs.agent_workflows', orgId) && isWanted
  const store = useMemo(() => workflowViewStoreFor(client, orgId, projectId), [client, orgId, projectId])
  const view = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  const isRead = useSyncExternalStore(store.subscribe, store.isRead, store.isRead)
  const refresh = useCallback(async () => {
    if (on) await store.refresh()
  }, [store, on])
  useEffect(() => {
    void refresh()
  }, [refresh])
  return { view: on ? view : null, isRead: !on || isRead, refresh }
}

export interface GetStartedBlockProps {
  /** The route's answer (null while it is read, or when it cannot be). */
  view: SpecWorkflowView | null
  /** The press: resolves once the chat is set up (the button is busy until then). */
  onStart(from: Element | null): Promise<unknown>
  /** WLK-1: what to know before the press, such as the language in which the agent will write. */
  note?: ReactNode
}

/** **Start with the agent**, while the route offers Get started to the person. */
export function GetStartedBlock({ view, onStart, note }: GetStartedBlockProps) {
  const { t } = useTranslation()
  const id = useId()
  const [busy, setBusy] = useState(false)
  if (!view?.offer) return null
  const resumes = runUnderWay(view) !== null
  return (
    <section aria-labelledby={`${id}-heading`} className={`${SPECS_PANEL} flex min-w-0 flex-wrap items-center justify-between gap-3 p-4 sm:p-5`} data-get-started-block="">
      <div className="flex min-w-0 items-start gap-3">
        <SpecsIcon><Sparkles className="size-4" /></SpecsIcon>
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`${id}-heading`} className="text-label-lg font-semibold wrap-anywhere">{t('specs.agent.getStarted.planTitle')}</h2>
          <p className="max-w-3xl text-label-sm wrap-anywhere text-muted-foreground">{t('specs.agent.getStarted.detail')}</p>
          {resumes && <p className="text-label-sm wrap-anywhere text-muted-foreground" data-get-started-resumes="">{t('specs.agent.getStarted.planResumes')}</p>}
          {note}
        </div>
      </div>
      <PrimaryButton
        className={SPECS_CONTROL}
        disabled={busy}
        aria-busy={busy || undefined}
        onClick={(event) => {
          if (busy) return
          setBusy(true)
          void onStart(event.currentTarget).finally(() => setBusy(false))
        }}
        // the home has the checklist's "Get started" too: the name says which one this is
        data-get-started=""
      >
        {t(resumes ? 'specs.agent.getStarted.planGoOn' : 'specs.agent.getStarted.planButton')}
      </PrimaryButton>
    </section>
  )
}

/** Whether a plan is under way that this person may go on with: the page on which they took over what it wrote then says so too (WLK-1). */
export const goesOn = (view: SpecWorkflowView | null): boolean => view?.offer === true && runUnderWay(view) !== null

/**
 * WLK-1: **Go on with the plan** where the pages of it were taken over: the next step stood on another page, and only in the words of the agent's panel.
 * `isFirst`: no plan is under way yet, and it begins one.
 */
export function GoOnWithPlan({ onStart, isFirst = false }: Pick<GetStartedBlockProps, 'onStart'> & { isFirst?: boolean }) {
  const { t } = useTranslation()
  const [busy, setBusy] = useState(false)
  return (
    <PrimaryButton
      disabled={busy}
      aria-busy={busy || undefined}
      onClick={(event) => {
        if (busy) return
        setBusy(true)
        void onStart(event.currentTarget).finally(() => setBusy(false))
      }}
      data-plan-goes-on=""
    >
      {t(isFirst ? 'specs.agent.getStarted.planButton' : 'specs.agent.getStarted.planGoOn')}
    </PrimaryButton>
  )
}

/** The strip of a run at `step`: "Product overview › Features › Requirements › Design › Work items". */
export function GetStartedStrip({ step }: { step: GetStartedStep }) {
  const { t } = useTranslation()
  const id = useId()
  const stages = stripOf(step)
  return (
    <div className="flex min-w-0 shrink-0 flex-col gap-1 border-b border-border px-3 py-2" data-get-started-strip="" data-step={step}>
      <p id={`${id}-label`} className="text-label-sm font-medium">{t('specs.agent.getStarted.strip.label')}</p>
      <ol aria-labelledby={`${id}-label`} className="flex min-w-0 flex-wrap items-center gap-x-1 gap-y-0.5 text-label-sm">
        {stages.map(({ stage, mark }, i) => (
          <li key={stage} aria-current={mark === 'current' ? 'step' : undefined} className="inline-flex min-w-0 items-center gap-1" data-stage={stage} data-mark={mark}>
            {i > 0 && <span aria-hidden="true" className="text-foreground/50">›</span>}
            <span className={mark === 'current' ? 'font-semibold text-foreground' : mark === 'done' ? 'text-foreground/70' : 'text-foreground/70'}>
              {mark === 'done' && <span aria-hidden="true">✓ </span>}
              {t(STAGE_KEYS[stage])}
              {mark !== 'todo' && <span className="sr-only"> ({t(mark === 'done' ? 'specs.agent.getStarted.strip.done' : 'specs.agent.getStarted.strip.current')})</span>}
            </span>
          </li>
        ))}
      </ol>
      <p className="min-w-0 break-words text-label-sm text-foreground/65">{t('specs.agent.getStarted.strip.resume')}</p>
    </div>
  )
}

/** The open chat and whether its answer streams, as one string that changes when either does. */
function answerKeyOf(store: ChatStore): string {
  const s = store.snapshot()
  return `${s.chatId ?? ''}:${streamingAnswer(s.messages) !== null ? 'streaming' : 'idle'}`
}

/** The drawer's strip: read when the drawer opens, again when an answer of the open chat ends or another chat opens. */
export function DrawerGetStartedStrip({ client, orgId, projectId, store }: { client: WorkflowClient; orgId: string; projectId: string; store: ChatStore }) {
  const { view, refresh } = useWorkflowView(client, orgId, projectId)
  const answerKey = useSyncExternalStore(store.subscribe, () => answerKeyOf(store), () => answerKeyOf(store))
  const before = useRef(answerKey)
  useEffect(() => {
    if (before.current === answerKey) return
    before.current = answerKey
    // an answer ended, or another chat opened: the run may have moved (one that begins has saved nothing yet)
    if (answerKey.endsWith(':idle')) void refresh()
  }, [answerKey, refresh])
  const run = runUnderWay(view)
  return run ? <GetStartedStrip step={run.step} /> : null
}
