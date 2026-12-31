/**
 * DPH-1: **Bring this page to the new form** in the menu of a feature, for who may edit it, while the page has a rule of one line and
 * `specs.full_depth` is on. The agent writes each such rule as a requirement with criteria, and each is a suggestion that a person
 * accepts or rejects (`requirement_form`, apps/platform-api/src/specs/agent-jobs/kinds/requirement-form.ts). A press that the server
 * refused is said under the bar; a card in the panel says that the agent works, and what came of it while the page was open. After
 * that the suggestions are there to see, and the home of the project tells of the job.
 */
import { useEffect, useMemo, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import type { Editor } from '@tiptap/core'
import { ListTree } from 'lucide-react'
import type { AgentJob, PlatformClient, RequirementFormJobReport } from '@nexgile/platform-client'
import { parseFeatureRules } from '@nexgile/spec-model/feature-rules'
import { formatNumber } from '../../format'
import { useSetFlag } from '../../shell/flags'
import { useSession } from '../../shell/session'
import { openAgentDrawer } from '../agent/chat/drawer-state'
import { canCancel, isActive, jobErrorKey, type AgentProblem } from '../agent/model'
import { agentMayBeAsked } from '../agent/readiness'
import { wantSetup } from '../agent/setup-wanted'
import { agentJobStoreFor, type AgentJobStore } from '../agent/store'
import { useJobEvents } from '../agent/useJobEvents'
import { serializedDoc } from '../checks/serialized'
import { useDocumentAlerts, type DocumentAlert } from '../editor/DocumentAlerts'
import { SaidProblem, useInDocumentMenu } from '../editor/document-menu'
import { waitAfter } from '../editor/edit-mapping'
import { showSpecSidePanel, type SpecDocumentContext } from '../editor/registries'
import type { T } from '../product-docs/facts'

export const NEW_FORM_ENTRY = 'feature-new-form'
/** As long as the checks and the sources wait after a change: all of them read the text once (`serializedDoc`). */
const READ_AFTER_MS = 400

/** The people who may start it; the server asks the same. */
export const mayBringToNewForm = (ctx: Pick<SpecDocumentContext, 'kind' | 'allowed' | 'shared'>): boolean =>
  ctx.kind === 'feature' && !ctx.shared && ctx.allowed.includes('document.edit')

export const hasLineRule = (markdown: string): boolean => parseFeatureRules(markdown).some((rule) => rule.kind === undefined)

/** Whether the open text has a rule of one line, read again a moment after somebody typed. */
function useHasLineRule(editor: Editor | null): boolean {
  const [has, setHas] = useState(false)
  useEffect(() => {
    if (!editor) return
    let timer: ReturnType<typeof setTimeout> | null = null
    const read = () => {
      timer = null
      if (!editor.isDestroyed) setHas(hasLineRule(serializedDoc(editor.state.doc).markdown))
    }
    const readIn = (ms: number) => {
      if (timer !== null) clearTimeout(timer)
      timer = setTimeout(read, ms)
    }
    const onUpdate = (event?: Parameters<typeof waitAfter>[0]) => readIn(waitAfter(event, READ_AFTER_MS))
    editor.on('update', onUpdate)
    readIn(0)
    return () => {
      if (timer !== null) clearTimeout(timer)
      editor.off('update', onUpdate)
    }
  }, [editor])
  return has
}

export interface NewFormPresses {
  onCancel(): Promise<void>
  onShow(): void
  onStart(): Promise<void>
  onClose(): void
}

/** The card about the job, or null when there is nothing to say. `problem`: why the last press on the card did nothing. */
export function newFormCard(job: AgentJob, mayCancel: boolean, problem: AgentProblem | null, press: NewFormPresses, t: T): DocumentAlert | null {
  const said = problem ? { problem: t(problem.key, problem.values) } : {}
  const close = { label: t('specs.rules.form.close'), onPress: press.onClose }
  const again = { label: t('specs.rules.form.again'), onPress: press.onStart }
  if (isActive(job)) {
    // for somebody who cannot stop it there is nothing to do here
    if (!mayCancel) return null
    return { id: 'new-form', weight: 20, kind: 'info', title: t('specs.rules.form.working.title'), text: t('specs.rules.form.working.text'), main: { label: t('specs.rules.form.cancel'), onPress: press.onCancel }, ...said }
  }
  if (job.status === 'canceled') return null
  if (job.status !== 'succeeded') {
    return { id: 'new-form', weight: 45, kind: 'warning', title: t('specs.rules.form.failed'), text: t(jobErrorKey(job) ?? 'specs.agent.errors.unexpected'), main: again, quiet: close, ...said }
  }
  const { rules, left, more } = (job.result as RequirementFormJobReport | null | undefined)?.counts ?? { rules: job.suggestionCount ?? 0, left: 0, more: 0 }
  const count = (key: string, n: number): string[] => (n > 0 ? [t(key, { count: n, number: formatNumber(n) })] : [])
  const rest = [...count('specs.rules.form.done.left', left), ...count('specs.rules.form.done.more', more)]
  const next = more > 0 ? { label: t('specs.rules.form.done.next'), onPress: press.onStart } : null
  if (rules === 0) {
    return { id: 'new-form', weight: 45, kind: 'warning', title: t('specs.rules.form.none.title'), text: [t('specs.rules.form.none.text'), ...count('specs.rules.form.done.more', more)].join(' '), main: next ?? again, quiet: close, ...said }
  }
  return {
    id: 'new-form',
    weight: 45,
    kind: 'done',
    title: count('specs.rules.form.done.title', rules)[0]!,
    text: [t('specs.rules.form.done.text'), ...rest].join(' '),
    main: { label: t('specs.rules.form.done.show'), onPress: press.onShow },
    quiet: next ?? close,
    ...said,
  }
}

/** Starts the job, or leads to where the agent gets its AI connection. Answers whether the agent began. */
async function begin(client: Pick<PlatformClient, 'call'>, ctx: Pick<SpecDocumentContext, 'orgId' | 'projectId' | 'documentId'>, store: AgentJobStore): Promise<boolean> {
  if (!(await agentMayBeAsked(client, ctx.orgId, ctx.projectId))) {
    if (!wantSetup()) openAgentDrawer()
    return false
  }
  return store.start({ kind: 'requirement_form', documentId: ctx.documentId })
}

export interface NewFormProps {
  ctx: SpecDocumentContext
  client: Pick<PlatformClient, 'call'>
  store?: AgentJobStore
}

export function NewForm(props: NewFormProps) {
  return useSetFlag('specs.full_depth', props.ctx.orgId) ? <NewFormOfPage {...props} /> : null
}

function NewFormOfPage({ ctx, client, store: given }: NewFormProps) {
  const { t } = useTranslation()
  const { orgId, projectId, documentId, editor } = ctx
  const store = useMemo(() => given ?? agentJobStoreFor(client, { orgId, projectId, documentId }, ['requirement_form']), [given, client, orgId, projectId, documentId])
  const { job, problem } = useSyncExternalStore(store.subscribe, store.snapshot, store.snapshot)
  useJobEvents(ctx, store)
  const userId = useSession().session?.user.id ?? null
  const hasRules = useHasLineRule(editor)
  const [closed, setClosed] = useState<string | null>(null)
  /** The job that the page saw at work: what an earlier one came to is no news. */
  const [seen, setSeen] = useState<string | null>(null)
  const works = job ? isActive(job) : false
  useEffect(() => {
    if (job && works) setSeen(job.id)
  }, [job, works])

  const start = async () => {
    store.showProblem(null)
    const hasBegun = await begin(client, ctx, store)
    const { problem: refused } = store.snapshot()
    if (!hasBegun && refused) {
      // it is said under the bar, not on the card of an earlier job
      store.showProblem(null)
      throw new SaidProblem(refused)
    }
    return hasBegun ? t('specs.rules.form.started') : undefined
  }
  useInDocumentMenu('feature-new-form', [
    hasRules && !works && ctx.mode !== 'viewing' && { id: NEW_FORM_ENTRY, group: 'agent', icon: ListTree, label: t('specs.rules.form.action'), data: { 'data-new-form': '' }, onSelect: () => start() },
  ])
  const close = () => setClosed(job?.id ?? null)
  const card = job && job.id !== closed && (works || job.id === seen)
    ? newFormCard(job, canCancel(job, userId, ctx.allowed), problem, {
        onCancel: () => store.cancel(),
        onShow: () => {
          close()
          showSpecSidePanel('suggestions')
        },
        onStart: async () => void (await begin(client, ctx, store)),
        onClose: close,
      }, t)
    : null
  useDocumentAlerts('feature-new-form', [card])
  return null
}
