/**
 * A spec, `/o/:orgSlug/specs/:projectKey/s/:specSlug[/:documentKind]` (SPC-16 step 1, SPC-03 step 2): in the header its
 * title, where it stands, its flow and type, and its steps: one per document in the flow's order (`flowPhases`) and
 * **Build**; below it the chosen document in the collaborative editor (`SpecDocumentEditor`). Without a document kind it opens the document waiting
 * for approval (else the first). A `?thread=` link (an inbox comment item, or a thread's **Copy link**) opens that
 * thread in SPC-05's Comments tab and scrolls to its text (`attachComments`).
 *
 * DOC-1: the header names the features the spec changes (`SpecFeaturesField`), with Edit for Editors and above. SGN-5:
 * and what it needs from other projects (`SpecRequestsField`).
 *
 * SPC-07's workflow bar is those steps (`SpecApprovalsBar`): each says what the person may do on it, and the locked
 * banner names who approved the document. IMP-6: below the header first the other open specs that change the same
 * (`SpecOverlaps`), then SPC-13's repository line (`RepoSyncStatus`): where the spec stands with each connected
 * repository, Export and Import. RPL-2: a spec that moves data has its rehearsals there too (`RehearsalsSection`). SRC-17: under the repository line, where the approved spec is published
 * (`SpecPublicationLine`).
 *
 * Right above the document stands one line with what else belongs to the spec, and Rename, Delete and Download spec.
 * DSI-1: in it a link for each API contract of the spec (`…/s/:specSlug/contract/:documentId`,
 * `ContractDocument`), and for people who may edit them "Add an API contract".
 *
 * IMP-1: beside them **Impact** (`…/s/:specSlug/impact`, `ImpactTab`), what the change touches in the code and in Nexgile.
 *
 * **Build** (`…/s/:specSlug/plan`, `PlanTab`), the last step: the spec as epic, stories and tasks, with their work items.
 *
 * A slug, document kind or contract that does not resolve is WEB-01's not-found page. The page reads the spec again when SPC-02's
 * project event stream says something changed; the document's text comes from SPC-02's live connection, so only its
 * details (title, lock) are read here, once per document.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { FileCode2, Gauge, Hammer, Waypoints } from 'lucide-react'
import type { Spec, SpecContract, SpecContractList, SpecDocument, SpecProjectDetail } from '@nexgile/platform-client'
import { flowPhases } from '@nexgile/spec-model/flows'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import { formatRelative } from '../../format'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { askTicketSoon } from '../../shell/collab-ticket'
import { platform } from '../../shell/platform'
import { aheadOr, lookAhead } from '../../shell/read-ahead'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { forgetRecentHref } from '../home/recent'
import { Notice } from '../../pages/page-parts'
import { ItemActions } from '../components/ItemActions'
import { ConnectedHere } from '../connections/ConnectedHere'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame, ProjectNotes } from '../components/ProjectFrame'
import { useNameWords } from '../hooks/useDocumentNames'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { approverNames, documentStateWords, headerPhaseWords, stepsOf } from '../approvals/model'
import { SpecApprovalsBar } from '../approvals/SpecApprovalsBar'
import { PlainSteps, SpecLine } from '../approvals/SpecSteps'
import { PartPlace } from '../contents/PartPlace'
import { DocumentTree } from '../contents/DocumentTree'
import { AddContractDialog } from '../contracts/ContractDialogs'
import { ContractDocument } from '../contracts/ContractDocument'
import { LooksAfterThis } from '../differences/LooksAfterThis'
import { MarksBeside } from '../do-not-touch/MarksBeside'
import { SpecFeaturesField } from '../features/SpecFeaturesField'
import { WorkItemFromText } from '../items/WorkItemFromText'
import { WithFeatureNavigator } from '../features/FeatureNavigator'
import { RehearsalsSection } from '../migration/RehearsalsSection'
import { DocumentSignatures } from '../signatures/DocumentSignatures'
import { SpecOverlaps } from '../overlaps/SpecOverlaps'
import { ImpactTab } from '../impact/ImpactTab'
import { PlanTab } from '../plan/PlanTab'
import { onPartsOnly, seesLess, projectAllows } from '../permissions'
import { RepoSyncStatus, SpecDownload } from '../repo/RepoSyncStatus'
import { SpecPublicationLine } from '../publishing/SpecPublicationLine'
import { SpecRequestsField } from '../requests/SpecRequestsField'
import { useSpecApprovals } from '../approvals/store'
import { isDocumentKind, projectPath, requirementsPath, scopePath, sourcesToCheckPath, specContractPath, specImpactPath, specPath, specPlanPath } from '../paths'
import { specWorkItemsPath } from '../views/model/query-url'
import { DOCUMENT_NAME_KEYS, flowWords, phaseOf, TYPE_KEYS, workflowState } from '../phase'
import { specsProblem } from '../specs-errors'
import { useCurrentTabInSight, useOpenAtText } from './open-at-text'
import { CopyLinkEntry } from './CopyLinkEntry'
import { DocumentName, isSameName } from './DocumentName'
import { DocumentFrame, InFrame } from './DocumentFrame'
import { InDocumentMenu, type DocumentMenuEntry } from './document-menu'
import { DocumentPageBar, type DocumentBar } from './DocumentPageBar'
import { PhaseLine, type Phase } from './PhaseLine'
import { PanelBoundary } from './SidePanel'
import { SpecDocumentEditor } from './SpecDocumentEditor'
import { useUnsentHold } from './unsent-hold'
// every tab, button and bar of a document
import './document-parts'
// what stands here while the next one is read
import './DocumentLoading'

/** The spec's documents in its flow's order (a document of no phase, last). */
export function specDocumentKinds(spec: Pick<Spec, 'workflow' | 'documents'>): SpecDocKind[] {
  const present = new Set(spec.documents.map(d => d.kind).filter(isDocumentKind))
  const order = flowPhases(workflowState(spec).flow)
  return [...order.filter(kind => present.has(kind)), ...[...present].filter(kind => !order.includes(kind))]
}

/**
 * The document a spec opens on without a kind in the address: the one waiting for approval, else the first. Who only reads gets the last one that
 * somebody has written: the one that waits is often still the empty headings of its template, which are for who writes them.
 */
export function defaultDocumentKind(spec: Pick<Spec, 'workflow' | 'documents'>, mayWrite = true): SpecDocKind | null {
  const kinds = specDocumentKinds(spec)
  const phase = phaseOf(spec)
  const waits = kinds.findIndex(kind => kind === phase)
  if (mayWrite) return kinds[waits] ?? kinds[0] ?? null
  // a document's first revision is its template
  const written = kinds.slice(0, waits + 1).findLast(kind => spec.documents.some(one => one.kind === kind && one.revision > 1))
  return written ?? kinds[waits] ?? kinds[0] ?? null
}

/**
 * The document the page shows without a kind in its address, after the spec was read again: the one it opened on, so that
 * somebody else's approval does not take a person away from what they read or write. `moveOn`: they approved or reopened
 * a phase themselves, and go to what waits now. After the last one no document waits: they stay, and the page says what comes next.
 */
export function shownDocumentKind(shown: SpecDocKind | null, spec: Pick<Spec, 'workflow' | 'documents'>, moveOn: boolean, mayWrite = true): SpecDocKind | null {
  const kinds = specDocumentKinds(spec)
  const goes = moveOn && kinds.some(kind => kind === phaseOf(spec))
  return shown !== null && !goes && kinds.includes(shown) ? shown : defaultDocumentKind(spec, mayWrite)
}

/** The `thread` of the address, when it is an id (SPC-05). */
export { threadOfSearch } from '../comments/model'

type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'notFound' } | { status: 'error'; error: unknown }

export default function SpecPage({ projectKey, specSlug, documentKind, contractId = null, impact = false, plan = false, client = platform }: { projectKey: string; specSlug: string; documentKind: SpecDocKind | null; /** DSI-1: an API contract instead of a document. */ contractId?: string | null; /** IMP-1: what the spec touches instead of a document. */ impact?: boolean; /** Its stories and tasks instead of a document. */ plan?: boolean; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project, controls) => <SpecView key={`${org.orgId}:${project.id}:${specSlug}`} org={org} project={project} specSlug={specSlug} documentKind={documentKind} contractId={contractId} impact={impact} plan={plan} client={client} onRightsChanged={() => void controls.reload()} />}
    />
  )
}

function SpecView({ org, project, specSlug, documentKind, contractId, impact, plan, client, onRightsChanged }: { org: CurrentOrg; project: SpecProjectDetail; specSlug: string; documentKind: SpecDocKind | null; contractId: string | null; impact: boolean; plan: boolean; client: SpecsClient; onRightsChanged?: () => void }) {
  const { t, i18n } = useTranslation()
  const words = useNameWords()
  const { session } = useSession()
  // SGN-7: with a role on a part of the project, what the page reads from all of it is not there
  const part = seesLess(project)
  const mayWrite = projectAllows(project, 'document.edit')
  /** What the address asked for while this page was still on its way (read-ahead.ts) stands there from the first moment. */
  const [first] = useState(() => {
    const spec = lookAhead(client, 'spec', `${project.id}:${specSlug}`)
    const kind = spec ? documentKind ?? shownDocumentKind(null, spec, false, mayWrite) : null
    const documentId = contractId === null && !impact && !plan ? spec?.documents.find((d) => d.kind === kind)?.id : undefined
    return { spec, document: documentId ? lookAhead(client, 'document', documentId) : undefined }
  })
  const [spec, setSpec] = useState<Loaded<Spec>>(first.spec ? { status: 'ready', value: first.spec } : { status: 'loading' })
  const [shownKind, setShownKind] = useState<SpecDocKind | null>(first.spec ? shownDocumentKind(null, first.spec, false, mayWrite) : null)
  // read when an answer comes, and no reason to read: the page began anew when somebody's role changed, and with it went what they had
  // typed offline and the offer to copy it (AC13)
  const mayWriteNow = useRef(mayWrite)
  mayWriteNow.current = mayWrite
  const moveOn = useRef(false)
  /** The bar of a document that is loading makes way for the editor's. */
  const menuOpen = useRef(false)
  const [doc, setDoc] = useState<Loaded<SpecDocument>>(first.document ? { status: 'ready', value: first.document } : { status: 'loading' })
  const specRound = useRef(0)
  const documentRound = useRef(0)
  const hold = useUnsentHold()
  const isNew = useNewScreens()
  const [firstHeading, setFirstHeading] = useState<string | null>(null)

  const loadSpec = useCallback(async (quiet: boolean) => {
    const mine = ++specRound.current
    const id = `${project.id}:${specSlug}`
    const read = () => client.call('specs.specs.getBySlug', { params: { orgId: org.orgId, projectId: project.id, slug: specSlug } })
    if (!quiet && !lookAhead(client, 'spec', id)) setSpec({ status: 'loading' })
    try {
      const value = quiet ? await read() : await aheadOr(client, 'spec', id, read)
      if (mine !== specRound.current) return
      const own = moveOn.current
      moveOn.current = false
      hold.stay('spec')
      setShownKind((shown) => shownDocumentKind(shown, value, own, mayWriteNow.current))
      setSpec((now) => (now.status === 'ready' && now.value === value ? now : { status: 'ready', value }))
    } catch (error) {
      if (mine !== specRound.current) return
      // A quiet read that fails keeps what is shown
      if (quiet && specsProblem(error).retryable) return
      if (specsProblem(error).gone) hold.leave('spec', () => setSpec({ status: 'notFound' }))
      else setSpec({ status: 'error', error })
    }
  }, [client, hold, org.orgId, project.id, specSlug])

  useEffect(() => {
    void loadSpec(false)
  }, [loadSpec])

  const ready = spec.status === 'ready' ? spec.value : null
  const isNameInText = ready !== null && firstHeading !== null && isSameName(firstHeading, ready.title)
  /** Another tab than a document's is open. */
  const aside = contractId !== null || impact || plan
  // an API contract is approved and locked with the Design phase
  const kind = !ready ? null : aside ? 'design' : documentKind ?? shownKind
  const summary = ready && kind && !aside ? ready.documents.find(d => d.kind === kind) ?? null : null
  const documentId = summary?.id ?? null

  const loadDocument = useCallback(async (quiet: boolean) => {
    if (!documentId) return
    const mine = ++documentRound.current
    const read = () => client.call('specs.document.get', { params: { orgId: org.orgId, documentId } })
    if (!quiet && !lookAhead(client, 'document', documentId)) {
      setDoc({ status: 'loading' })
      // the text comes over its own connection: its ticket is asked for beside the details, not after them
      if (client === platform) askTicketSoon(org.orgId, documentId)
    }
    try {
      const value = quiet ? await read() : await aheadOr(client, 'document', documentId, read)
      if (mine !== documentRound.current) return
      hold.stay('document')
      setDoc((now) => (now.status === 'ready' && now.value === value ? now : { status: 'ready', value }))
    } catch (error) {
      if (mine !== documentRound.current) return
      if (quiet && specsProblem(error).retryable) return
      // the text stays while it holds words that nobody else has; another document may be open by then
      if (specsProblem(error).gone) hold.leave('document', () => mine === documentRound.current && setDoc({ status: 'notFound' }))
      else setDoc({ status: 'error', error })
    }
  }, [client, documentId, hold, org.orgId])

  // The document's details once per document: its text is live (SPC-02), and a lock arrives on the socket too
  useEffect(() => {
    setFirstHeading(null)
    if (documentId) void loadDocument(false)
  }, [documentId, loadDocument])

  // DSI-1: the spec's API contracts, for their tabs (null until they are first read)
  const specId = ready?.id ?? null
  const [contracts, setContracts] = useState<Loaded<SpecContractList>>({ status: 'loading' })
  const [adding, setAdding] = useState(false)
  /** The person pressed **+ API contract** while the approved design keeps it from being added: the page says so. */
  const [sayLocked, setSayLocked] = useState(false)
  const contractsRound = useRef(0)
  const openContract = useRef(contractId)
  openContract.current = contractId
  const loadContracts = useCallback(async () => {
    if (!specId) return
    const mine = ++contractsRound.current
    try {
      const value = await client.call('specs.contracts.list', { params: { orgId: org.orgId, specId } })
      if (mine !== contractsRound.current) return
      const show = () => setContracts({ status: 'ready', value })
      const open = openContract.current
      if (open !== null && !value.items.some((c) => c.id === open)) return hold.leave('contract', show)
      hold.stay('contract')
      show()
    } catch (error) {
      // what is shown stays; the next event of the project, or Retry on a contract's page, reads them again
      if (mine === contractsRound.current) setContracts((now) => (now.status === 'ready' ? now : { status: 'error', error }))
    }
  }, [client, hold, org.orgId, specId])
  useEffect(() => {
    void loadContracts()
  }, [loadContracts])
  const contractsOn = useFlag('specs.contracts', org.orgId)
  const impactOn = useFlag('specs.impact', org.orgId) && !part
  const scopeOn = useFlag('specs.scope', org.orgId) && !part
  const listed = contracts.status === 'ready' ? contracts.value.items : []
  const contract = contractId ? listed.find((c) => c.id === contractId) ?? null : null
  /** Puts a contract a request answered in the list at once; the list itself is read again after it. */
  const keepContract = (changed?: SpecContract) => {
    if (changed) {
      setContracts((now) => {
        const items = now.status === 'ready' ? now.value.items.filter((c) => c.id !== changed.id) : []
        return { status: 'ready', value: { mayEdit: now.status === 'ready' ? now.value.mayEdit : true, items: [...items, changed].sort((a, b) => (a.name < b.name ? -1 : 1)) } }
      })
    }
    void loadContracts()
  }

  // the repository line reads its status again on the same events (one stream for the page)
  const [eventsSeen, setEventsSeen] = useState(0)
  useProjectEvents(org.orgId, project.id, () => {
    void loadSpec(true)
    void loadContracts()
    setEventsSeen((n) => n + 1)
  }, undefined, first.spec !== undefined)

  // SPC-07: the bar's answer, shared with the bar and the Approvals tab (who approved this document, for the banner)
  const { state: approvals, reload: reloadApprovals } = useSpecApprovals(client, org.orgId, part ? null : ready?.id ?? null)
  const phaseStatus = approvals?.status === 'ready' && kind ? approvals.value.phases.find(p => p.phase === kind) : undefined
  const approvedBy = phaseStatus?.state === 'approved' ? approverNames(phaseStatus.approvals, words) : []
  // null: not known yet; the document says that it is approved a moment before the approvals do
  const isOwnApproval = approvals?.status === 'loading' || (phaseStatus && phaseStatus.state !== 'approved') ? null : (phaseStatus?.approvals.some(({ userId }) => userId === session?.user.id) ?? false)
  /** An API contract cannot be added only because the design, which it belongs to, is approved. */
  const addLocked = contractsOn && !part && projectAllows(project, 'document.edit')
    && contracts.status === 'ready' && !contracts.value.mayEdit
    && approvals?.status === 'ready' && approvals.value.phases.some(p => p.phase === 'design' && p.state === 'approved')
  // the room refused: read the spec again as well, which may be gone for this person while the project is not. The events
  // of the project say so too, but a stream that is not there at that moment (another network, too many tabs) does not
  const rightsChanged = () => {
    onRightsChanged?.()
    void loadSpec(true)
  }
  const [acted, setActed] = useState(0)
  const afterApproval = useCallback((own: boolean) => {
    if (own) moveOn.current = true
    void loadSpec(true)
    setActed((n) => n + 1)
    // the lock: an approval locks the document, a reopen unlocks it
    void loadDocument(true)
    void loadContracts()
  }, [loadSpec, loadDocument, loadContracts])
  // ACC-3: a spec or document that is gone leaves the project home's Continue where you left off (this browser's list)
  const contractGone = contractId !== null && contracts.status === 'ready' && contract === null
  // one that was open here and is deleted by someone else: the page says so, instead of "Page not found"
  const wasOpen = useRef<{ id: string; name: string } | null>(null)
  useEffect(() => {
    if (contract) wasOpen.current = { id: contract.id, name: contract.name }
  }, [contract])
  const deletedHere = contractGone && wasOpen.current?.id === contractId ? wasOpen.current.name : null
  const gone = spec.status === 'notFound' || doc.status === 'notFound' || contractGone
  const userId = session?.user.id ?? null
  useEffect(() => {
    if (gone && userId && typeof window !== 'undefined') forgetRecentHref({ userId, orgId: org.orgId, projectId: project.id }, window.location.pathname)
  }, [gone, userId, org.orgId, project.id])

  const tabs = useRef<HTMLElement>(null)
  const page = useRef<HTMLDivElement>(null)
  const shown = !ready ? null : contractId ?? (impact ? 'impact' : plan ? 'plan' : documentKind ?? 'spec')
  // a page with a `DocumentFrame` has its text at the top
  useOpenAtText(page, isNew ? null : shown)
  useCurrentTabInSight(tabs, shown, listed.length)
  // who works on a part of the project is told nothing of the rest of it
  const connectedTo = !ready || part ? null : documentId ? `document:${documentId}` : `spec:${ready.id}`
  const connections = useConnectionsAction(connectedTo)

  useShownAs(contract?.name ?? (ready && !contractId && (summary || !documentKind) ? ready.title : null))
  if (spec.status === 'notFound') return <NotFoundPage />
  if (ready && documentKind && !summary) return <NotFoundPage />
  if (contractGone && !deletedHere) return <NotFoundPage />
  // building needs the code, the machines and the money of the whole project
  if (plan && part) return <NotFoundPage />

  const phase = ready && headerPhaseWords(ready, part ? { status: 'error' } : approvals, words.document)
  const approvalSteps = !part && approvals?.status === 'ready' ? stepsOf(approvals.value, words, session?.user.id) : []
  // somebody with a part of the project does not read the approvals; the spec itself says whether tasks.md is approved
  const tasksStep = part
    ? { state: ready?.workflow.approvals.tasks ? 'approved' as const : 'waiting' as const, actions: [], file: words.document('tasks') }
    : approvalSteps.find(step => step.phase === 'tasks') ?? null
  const title = ready ? <span {...nameProps(ready.title, 200)} /> : t('specs.project.spec.loading')
  const flow = ready && flowWords(ready)
  const kinds = ready ? specDocumentKinds(ready) : []
  // the steps are the documents of the flow; one that is not part of it (requirements.md in a bug fix) has its own link below
  const steps = ready ? flowPhases(workflowState(ready).flow).filter(item => kinds.includes(item)) : []
  const others = kinds.filter(item => !steps.includes(item))
  const hrefOf = (item: SpecDocKind) => specPath(org.slug, project.key, specSlug, item)
  const contractPageHref = (id: string) => specContractPath(org.slug, project.key, specSlug, id)
  const planPlace = kinds.includes('tasks') && !part ? { href: specPlanPath(org.slug, project.key, specSlug), current: plan } : null
  const onScreen = aside ? null : kind
  const details = ready && (
    <>
      <div>
        <dt className="sr-only">{t('specs.project.specs.columnType')}</dt>
        <dd>{t(TYPE_KEYS[ready.type])}</dd>
      </div>
      {/* DOC-1: the features the spec changes, with Edit for Editors and above */}
      <SpecFeaturesField client={client} orgId={org.orgId} orgSlug={org.slug} project={project} specId={ready.id} refreshKey={eventsSeen} />
    </>
  )
  const plainSteps = ready && (
    <PlainSteps kinds={steps} approved={ready.workflow.approvals} shown={onScreen} hrefOf={hrefOf} fileOf={item => SPEC_DOC_FILE_NAMES[item]} plan={planPlace} />
  )
  const plainHeader = ready && flow && (
    <section aria-labelledby="spec-workflow-heading" className="flex min-w-0 flex-col gap-2">
      <SpecLine id="spec-workflow-heading" flow={flow.designLevel ? `${t(flow.flow)} (${t(flow.designLevel)})` : t(flow.flow)} status={phase} details={!isNew && details} />
      {!isNew && plainSteps}
    </section>
  )
  const band = ready && (
    <div className="spec-band" data-spec-band="">
      {!session || part ? plainHeader : (
        <SpecApprovalsBar
          client={client}
          orgId={org.orgId}
          orgSlug={org.slug}
          projectId={project.id}
          projectKey={project.key}
          specId={ready.id}
          userId={session.user.id}
          hrefOf={hrefOf}
          impactHref={specImpactPath(org.slug, project.key, ready.slug)}
          contractPageHref={contractPageHref}
          contractHref={documentId => specContractPath(org.slug, project.key, ready.slug, documentId, { view: 'changes' })}
          buildHref={specWorkItemsPath(org.slug, project.key, ready.id)}
          sourcesHref={documentId => sourcesToCheckPath(org.slug, project.key, documentId)}
          plan={planPlace}
          details={!isNew && details}
          without={!isNew && plainSteps}
          plain={plainHeader}
          shown={onScreen}
          mayWrite={mayWrite}
          refreshKey={eventsSeen}
          onChanged={afterApproval}
        />
      )}
    </div>
  )
  /** The document or the API contract on the screen. */
  const shownId = contract?.id ?? (!aside && doc.status === 'ready' ? doc.value.id : null)
  const signatures = shownId && <DocumentSignatures key={`signatures-${shownId}`} client={client} orgId={org.orgId} documentId={shownId} refreshKey={`${eventsSeen}:${acted}`} />
  // the plan and the impact are of the whole spec, an API contract is approved with the design
  const statedKind = impact || plan ? null : kind
  const state = documentStateWords(part
    ? ready && statedKind && steps.includes(statedKind) ? { state: ready.workflow.approvals[statedKind] ? 'approved' : 'waiting', count: 0, outdatedNames: [], changedSources: 0 } : undefined
    : approvals?.status === 'ready' && approvals.value.gated ? approvalSteps.find((step) => step.phase === statedKind) : undefined)
  const bar: DocumentBar = {
    menuOpen,
    title: ready?.title ?? '',
    state: state && { label: t(state.key), tone: state.tone },
    fact: contract ? contract.name : impact ? t('specs.impact.title') : plan ? t('specs.approvals.build.name') : summary && doc.status === 'ready' ? t('specs.frame.fact', { document: doc.value.title, when: formatRelative(summary.updatedAt, undefined, { locale: i18n.language || 'en' }) }) : null,
    actions: [connections],
  }
  const phases: Phase[] = ready ? [
    ...[...steps, ...others].filter((item) => contract === null || item === 'design').map((item): Phase => ({
      id: item,
      name: t(DOCUMENT_NAME_KEYS[item]),
      href: hrefOf(item),
      isCurrent: item === onScreen,
      isDone: Boolean(ready.workflow.approvals[item]),
      title: SPEC_DOC_FILE_NAMES[item],
      data: { 'data-document-tab': item },
    })),
    ...(contract ? [{ id: 'contract', name: contract.name, href: contractPageHref(contract.id), isCurrent: true, isPart: true, title: contract.name, data: { 'data-contract-tab': contract.name } as const }] : []),
    ...(planPlace && plan ? [{ id: 'build', name: t('specs.approvals.build.name'), href: planPlace.href, isCurrent: true, data: { 'data-plan-tab-link': '' } as const }] : []),
  ] : []
  const mayAddContract = kinds.length > 0 && contracts.status === 'ready' && (contracts.value.mayEdit || addLocked)
  /** What the new screens have behind the three dots, and those of before in a line over the text. */
  const pageEntries: Array<DocumentMenuEntry | false> = ready ? [
    mayAddContract && { id: 'add-contract', group: 'insert', order: 200, icon: FileCode2, label: t('specs.frame.menu.addContract'), notNow: addLocked ? t('specs.contracts.errors.locked') : undefined, data: { 'data-add-contract': '' }, onSelect: () => setAdding(true) },
    ...listed.filter(({ id }) => id !== contractId).map(({ id, name }): DocumentMenuEntry => ({ id: `contract-${id}`, group: 'see', order: 44, icon: FileCode2, label: t('specs.frame.menu.contract', { name }), data: { 'data-contract-tab': name }, href: contractPageHref(id) })),
    planPlace !== null && !plan && { id: 'build', group: 'see', order: 46, icon: Hammer, label: t('specs.approvals.build.name'), data: { 'data-plan-tab-link': '' }, href: planPlace.href },
    impactOn && kinds.length > 0 && !impact && { id: 'impact', group: 'see', order: 50, icon: Waypoints, label: t('specs.impact.title'), data: { 'data-impact-tab-link': '' }, href: specImpactPath(org.slug, project.key, ready.slug) },
    scopeOn && kinds.includes('requirements') && { id: 'scope', group: 'see', order: 60, icon: Gauge, label: t('specs.scope.title'), data: { 'data-scope-tab-link': '' }, href: scopePath(org.slug, project.key, { type: 'spec', id: ready.id }) },
  ] : []
  const place = ready && (
    <>
      {/* DOC-7: its folders, its number, and the parts before and after it */}
      <PartPlace client={client} orgId={org.orgId} orgSlug={org.slug} project={project} part={{ kind: 'spec', id: ready.id }} />
      {/* IMP-6: other open specs that change the same rule, feature or file */}
      {!part && <SpecOverlaps client={client} orgId={org.orgId} specId={ready.id} place={{ orgSlug: org.slug, projectKey: project.key }} mayEdit={projectAllows(project, 'document.edit')} refreshKey={`${eventsSeen}:${acted}`} />}
    </>
  )
  const repository = ready && !part && (
    <>
      <RepoSyncStatus client={client} orgId={org.orgId} project={project} spec={{ id: ready.id, slug: ready.slug, title: ready.title }} refreshKey={eventsSeen} onChanged={() => afterApproval(false)} />
      <SpecPublicationLine client={client} orgId={org.orgId} specId={ready.id} refreshKey={`${eventsSeen}:${acted}`} />
      {/* RPL-2: the tab too, because a check can be added in requirements.md, and typing sends no project event */}
      <RehearsalsSection
        client={client}
        orgId={org.orgId}
        specId={ready.id}
        mayEdit={projectAllows(project, 'document.edit')}
        expected={approvals?.status === 'ready' && approvals.value.rehearsal !== null}
        refreshKey={`${eventsSeen}:${acted}:${contractId ?? kind ?? ''}`}
        onChanged={() => void reloadApprovals()}
      />
    </>
  )
  const requests = ready && <SpecRequestsField org={org} project={project} client={client} spec={{ id: ready.id, title: ready.title }} refreshKey={eventsSeen} />
  const documents = ready && (
      <div className={isNew ? 'contents' : 'spec-tools'} data-spec-documents="">
        {!isNew && <nav ref={tabs} aria-label={t('specs.project.spec.also')} className="empty:hidden">
          <ul>
            {others.map(item => (
              <li key={item}>
                <ShellLink href={hrefOf(item)} aria-current={item === onScreen ? 'page' : undefined} data-document-tab={item}>{SPEC_DOC_FILE_NAMES[item]}</ShellLink>
              </li>
            ))}
            {listed.map(item => (
              <li key={item.id}>
                <ShellLink href={contractPageHref(item.id)} aria-current={item.id === contractId ? 'page' : undefined} data-contract-tab={item.name} title={item.name}>
                  {/* a flex box cuts its own text off without the dots */}
                  <span className="max-w-64 min-w-0 truncate font-mono" dir="auto">{item.name}</span>
                </ShellLink>
              </li>
            ))}
            {mayAddContract && (
              <li>
                <button type="button" onClick={() => { setSayLocked(addLocked); setAdding(!addLocked) }} data-add-contract="">
                  {t('specs.contracts.add.action')}
                </button>
              </li>
            )}
            {impactOn && kinds.length > 0 && (
              <li>
                <ShellLink href={specImpactPath(org.slug, project.key, ready.slug)} aria-current={impact ? 'page' : undefined} data-impact-tab-link="">{t('specs.impact.title')}</ShellLink>
              </li>
            )}
            {scopeOn && kinds.includes('requirements') && (
              <li>
                <ShellLink href={scopePath(org.slug, project.key, { type: 'spec', id: ready.id })} data-scope-tab-link="">{t('specs.scope.title')}</ShellLink>
              </li>
            )}
          </ul>
        </nav>}
        {!part && (
          <div className={isNew ? 'contents' : 'spec-tools-actions'}>
            {!isNew && <dl className="min-w-0 empty:hidden">{requests}</dl>}
            <ItemActions
              client={client}
              orgId={org.orgId}
              project={project}
              item={{ of: 'spec', id: ready.id, title: ready.title }}
              onRenamed={() => void loadSpec(true)}
              onDeleted={() => {
                if (userId) forgetRecentHref({ userId, orgId: org.orgId, projectId: project.id }, specPath(org.slug, project.key, specSlug))
                // to the list that has it under "Deleted specs" now, from where it can be restored
                navigateShell((isNew ? requirementsPath : projectPath)(org.slug, project.key), { replace: true })
              }}
            />
            <SpecDownload orgId={org.orgId} projectId={project.id} specId={ready.id} />
          </div>
        )}
      </div>
  )
  const body = ready && (kinds.length === 0 && !aside
      ? <p className="text-label-sm text-foreground/70" data-specs-empty="documents">{t('specs.project.spec.noDocuments')}</p>
      : (
          <>
            {sayLocked && addLocked && (
              <Notice tone="info"><span data-add-contract-locked="">{t('specs.contracts.errors.locked')}</span></Notice>
            )}
            {adding && (
              <AddContractDialog
                client={client}
                orgId={org.orgId}
                projectId={project.id}
                spec={{ id: ready.id, title: ready.title }}
                taken={listed.map(c => c.name)}
                onClose={() => setAdding(false)}
                onAdded={(added) => {
                  setAdding(false)
                  keepContract(added)
                  navigateShell(specContractPath(org.slug, project.key, ready.slug, added.id))
                }}
              />
            )}
            {impact && (impactOn
              ? <ImpactTab client={client} place={{ orgId: org.orgId, orgSlug: org.slug, projectKey: project.key, spec: { id: ready.id, slug: ready.slug } }} mayEdit={projectAllows(project, 'document.edit')} mayMakeItems={projectAllows(project, 'workItem.write')} refreshKey={`${eventsSeen}:${acted}`} />
              : <SpecsProblemNotice problem={{ key: 'specs.impact.errors.off' }} />)}
            {plan && (
              <PlanTab
                client={client}
                orgId={org.orgId}
                orgSlug={org.slug}
                projectKey={project.key}
                spec={{ id: ready.id, slug: ready.slug }}
                step={tasksStep}
                mayMake={projectAllows(project, 'workItem.write')}
                project={project}
                me={session?.user.id ?? ''}
                refreshKey={`${eventsSeen}:${acted}`}
              />
            )}
            {contractId && contracts.status === 'loading' && <SkeletonRows rows={8} label={t('specs.project.spec.loadingDocument')} />}
            {contractId && contracts.status === 'error' && <SpecsProblemNotice problem={specsProblem(contracts.error)} onRetry={() => void loadContracts()} comesBack={loadContracts} />}
            {deletedHere && <Notice tone="info"><span data-contract-deleted={deletedHere}>{t('specs.contracts.deletedByOther', { name: deletedHere })}</span></Notice>}
            {contract && session && (
              <div data-spec-contract={contract.name}>
                <ContractDocument
                  key={contract.id}
                  client={client}
                  orgSlug={org.slug}
                  projectKey={project.key}
                  spec={{ id: ready.id, slug: ready.slug }}
                  contract={contract}
                  contracts={listed}
                  mayEdit={contracts.status === 'ready' && contracts.value.mayEdit}
                  mayChooseFile={contractsOn && !part && projectAllows(project, 'document.edit')}
                  hasRequirements={kinds.includes('requirements')}
                  editor={{
                    orgId: org.orgId,
                    projectId: project.id,
                    orgSlug: org.slug,
                    projectKey: project.key,
                    allowed: project.allowed,
                    specTitle: ready.title,
                    agentLabel: t('specs.agent.drawer.specDocument', { spec: ready.title, document: contract.name }),
                    approvedAt: ready.workflow.approvals.design?.approvedAt ?? null,
                    approvedBy,
                    isOwnApproval,
                    user: { id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' },
                    onRightsChanged: rightsChanged,
                    onUnsent: hold.onUnsent,
                    part,
                  }}
                  onChanged={keepContract}
                  onDeleted={() => {
                    navigateShell(specPath(org.slug, project.key, ready.slug), { replace: true })
                    void loadContracts()
                  }}
                />
                {!isNew && signatures}
              </div>
            )}
            {!aside && doc.status === 'loading' && <SkeletonRows rows={8} label={t('specs.project.spec.loadingDocument')} />}
            {!aside && doc.status === 'notFound' && <SpecsProblemNotice problem={{ key: 'specs.project.errors.notFound' }} onRetry={() => void loadSpec(false)} />}
            {!aside && doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void loadDocument(false)} comesBack={() => loadDocument(true)} />}
            {!aside && doc.status === 'ready' && session && (
              <div data-spec-document={doc.value.kind}>
                <SpecDocumentEditor
                  groupedControls
                  key={doc.value.id}
                  orgId={org.orgId}
                  projectId={project.id}
                  orgSlug={org.slug}
                  projectKey={project.key}
                  allowed={project.allowed}
                  specId={ready.id}
                  document={{ id: doc.value.id, kind: doc.value.kind, lock: doc.value.lock, title: doc.value.title }}
                  specTitle={ready.title}
                  agentLabel={t('specs.agent.drawer.specDocument', { spec: ready.title, document: doc.value.title })}
                  approvedAt={kind ? ready.workflow.approvals[kind]?.approvedAt ?? null : null}
                  approvedBy={approvedBy}
                  isOwnApproval={isOwnApproval}
                  part={part}
                  user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
                  onRightsChanged={rightsChanged}
                  onUnsent={hold.onUnsent}
                  bar={bar}
                  onFirstHeading={setFirstHeading}
                  // DFT-5: at the name, whether the page writes that or the text has it as its first line
                  underTitle={isNew ? { isInText: isNameInText, children: (
                    <>
                      <LooksAfterThis client={client} orgId={org.orgId} project={project} documentId={doc.value.id} />
                      {doc.value.kind === 'design' && !onPartsOnly(project) && <MarksBeside client={client} orgId={org.orgId} orgSlug={org.slug} project={project} of={{ documentId: doc.value.id }} />}
                    </>
                  ) } : undefined}
                />
                {!isNew && signatures}
              </div>
            )}
          </>
        ))

  if (isNew) return (
    <ProjectFrame orgSlug={org.slug} project={project} current="specs" title={title} whole>
      <DocumentFrame label={ready?.title ?? t('specs.project.spec.loadingDocument')} tree={<DocumentTree client={client} orgId={org.orgId} orgSlug={org.slug} project={project} />} isWide={aside}>
        {spec.status === 'loading' && <SkeletonRows rows={8} label={t('specs.project.spec.loading')} />}
        <InFrame part="phases"><PhaseLine phases={phases} isLoading={spec.status === 'loading'} /></InFrame>
        {spec.status === 'error' && <SpecsProblemNotice problem={specsProblem(spec.error)} onRetry={() => void loadSpec(false)} comesBack={() => loadSpec(true)} />}
        {ready && (
          <>
            {/* a document brings the bar itself, with the people who are in it */}
            {(aside || doc.status !== 'ready') && <InFrame part="bar"><DocumentPageBar bar={bar} /></InFrame>}
            <InDocumentMenu owner="spec-page" entries={pageEntries} />
            <CopyLinkEntry />
            <WorkItemFromText org={org} project={project} client={client} spec={ready} documentId={shownId} />
            {/* PGE-3: each part stands in the tab that answers for it (`side-panel-places.ts`) */}
            <InFrame part="connected" isLazy>
              {connectedTo && <PanelBoundary id="connected" fallback={<p className="text-label-sm text-destructive">{t('specs.editor.sidePanel.failed')}</p>}><ConnectedHere key={connectedTo} org={org} project={project} client={client} of={connectedTo} /></PanelBoundary>}
            </InFrame>
            <InFrame part="about">
              <section className="side-section" aria-labelledby="spec-about">
                <h2 id="spec-about">{t('specs.frame.about')}</h2>
                <dl className="side-facts">{details}{!part && requests}</dl>
              </section>
              {place}
              {documents}
              <ProjectNotes orgSlug={org.slug} project={project} />
            </InFrame>
            {plan || impact ? <InFrame part="comments"><p className="text-muted-foreground">{t('specs.frame.noText')}</p></InFrame> : null}
            <InFrame part="steps">{band}</InFrame>
            <InFrame part="published">{repository}{signatures}</InFrame>
            <div ref={page} data-spec-page={ready.slug}>
              <DocumentName title={ready.title} isInText={!aside && doc.status === 'ready' && isNameInText} />
              <div className="flex min-w-0 flex-col gap-4">{body}</div>
            </div>
          </>
        )}
      </DocumentFrame>
    </ProjectFrame>
  )
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="specs" title={title} band={band} specDetails>
      {spec.status === 'loading' && <SkeletonRows rows={6} label={t('specs.project.spec.loading')} />}
      {spec.status === 'error' && <SpecsProblemNotice problem={specsProblem(spec.error)} onRetry={() => void loadSpec(false)} comesBack={() => loadSpec(true)} />}
      {/* DOC-2.2: the feature tree in the left rail, this spec marked under the features it changes */}
      <WithFeatureNavigator client={client} orgId={org.orgId} orgSlug={org.slug} project={project} currentSpecId={ready?.id ?? null}>
        {ready && (
          <div ref={page} className="flex flex-col gap-4" data-spec-page={ready.slug}>
            {place}
            {repository}
            {documents}
            {body}
          </div>
        )}
      </WithFeatureNavigator>
    </ProjectFrame>
  )
}
