/**
 * A spec, `/o/:orgSlug/specs/:projectKey/s/:specSlug[/:documentKind]` (SPC-16 step 1, SPC-03 step 2): the spec's
 * title, type, flow and where it stands, one tab per document in the flow's order (`flowPhases`), and the chosen
 * document in the collaborative editor (`SpecDocumentEditor`). Without a document kind it opens the document waiting
 * for approval (else the first). A `?thread=` link (an inbox comment item, or a thread's **Copy link**) opens that
 * thread in SPC-05's Comments tab and scrolls to its text (`attachComments`).
 *
 * DOC-1: the header names the features the spec changes (`SpecFeaturesField`), with Edit for Editors and above. SGN-5:
 * and what it needs from other projects (`SpecRequestsField`).
 *
 * SPC-07's workflow bar sits above the documents (`SpecApprovalsBar`): one step per phase with what the person may do on
 * it, and the locked banner names who approved the document. SPC-13's repository line (`RepoSyncStatus`) is above it:
 * where the spec stands with each connected repository, Export, Import and Download spec. RPL-2: a spec that moves data
 * has its rehearsals between the bar and the documents (`RehearsalsSection`). IMP-6: above it all, the other open specs
 * that change the same (`SpecOverlaps`). SRC-17: under the repository line, where the approved spec is published
 * (`SpecPublicationLine`).
 *
 * DSI-1: after the documents, a tab for each API contract of the spec (`…/s/:specSlug/contract/:documentId`,
 * `ContractDocument`), and for people who may edit them "Add an API contract".
 *
 * IMP-1: after them **Impact** (`…/s/:specSlug/impact`, `ImpactTab`), what the change touches in the code and in Nexgile.
 *
 * **Plan** (`…/s/:specSlug/plan`, `PlanTab`), after the documents: the spec as epic, stories and tasks, with their work items.
 *
 * A slug, document kind or contract that does not resolve is WEB-01's not-found page. The page reads the spec again when SPC-02's
 * project event stream says something changed; the document's text comes from SPC-02's live connection, so only its
 * details (title, lock) are read here, once per document.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUp, FileText, Flag, GitFork, ListTree, Tag } from 'lucide-react'
import type { Spec, SpecContract, SpecContractList, SpecDocument, SpecProjectDetail } from '@nexgile/platform-client'
import { flowPhases } from '@nexgile/spec-model/flows'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { forgetRecentHref } from '../home/recent'
import { Notice } from '../../pages/page-parts'
import { ItemActions } from '../components/ItemActions'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { approverNames, headerPhaseWords, stepsOf } from '../approvals/model'
import { nameWords } from '../approvals/name-words'
import { SpecApprovalsBar } from '../approvals/SpecApprovalsBar'
import { AddContractDialog } from '../contracts/ContractDialogs'
import { ContractDocument } from '../contracts/ContractDocument'
import { SpecFeaturesField } from '../features/SpecFeaturesField'
import { WithFeatureNavigator } from '../features/FeatureNavigator'
import { RehearsalsSection } from '../migration/RehearsalsSection'
import { DocumentSignatures } from '../signatures/DocumentSignatures'
import { SpecOverlaps } from '../overlaps/SpecOverlaps'
import { ImpactTab } from '../impact/ImpactTab'
import { PlanTab } from '../plan/PlanTab'
import { seesLess, projectAllows } from '../permissions'
import { RepoSyncStatus, SpecDownload } from '../repo/RepoSyncStatus'
import { SpecPublicationLine } from '../publishing/SpecPublicationLine'
import { SpecRequestsField } from '../requests/SpecRequestsField'
import { useSpecApprovals } from '../approvals/store'
import { isDocumentKind, projectPath, scopePath, sourcesToCheckPath, specContractPath, specImpactPath, specPath, specPlanPath } from '../paths'
import { specWorkItemsPath } from '../views/model/query-url'
import { flowWords, phaseOf, TYPE_KEYS, workflowState } from '../phase'
import { specsProblem } from '../specs-errors'
import { toTop, useCurrentTabInSight, useOpenAtText } from './open-at-text'
import { SpecDocumentEditor } from './SpecDocumentEditor'
import { useUnsentHold } from './unsent-hold'
// every tab, button and bar of a document
import './document-parts'

/** The spec's documents in its flow's order (a document of no phase, last). */
export function specDocumentKinds(spec: Pick<Spec, 'workflow' | 'documents'>): SpecDocKind[] {
  const present = new Set(spec.documents.map(d => d.kind).filter(isDocumentKind))
  const order = flowPhases(workflowState(spec).flow)
  return [...order.filter(kind => present.has(kind)), ...[...present].filter(kind => !order.includes(kind))]
}

/** The document a spec opens on without a kind in the address: the one waiting for approval, else the first. */
export function defaultDocumentKind(spec: Pick<Spec, 'workflow' | 'documents'>): SpecDocKind | null {
  const kinds = specDocumentKinds(spec)
  const phase = phaseOf(spec)
  return kinds.find(kind => kind === phase) ?? kinds[0] ?? null
}

/**
 * The document the page shows without a kind in its address, after the spec was read again: the one it opened on, so that
 * somebody else's approval does not take a person away from what they read or write. `moveOn`: they approved or reopened
 * a phase themselves, and go to what waits now.
 */
export function shownDocumentKind(shown: SpecDocKind | null, spec: Pick<Spec, 'workflow' | 'documents'>, moveOn: boolean): SpecDocKind | null {
  return shown !== null && !moveOn && specDocumentKinds(spec).includes(shown) ? shown : defaultDocumentKind(spec)
}

/** The `thread` of the address, when it is an id (SPC-05). */
export { threadOfSearch } from '../comments/model'

const tabClass = (current: boolean) => `inline-flex min-h-9 items-center gap-2 px-3 py-1.5 font-mono text-label-sm no-underline ${current ? 'bg-accent-tint font-semibold text-accent' : 'text-muted-foreground hover:bg-fill-hover hover:text-foreground'}`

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
  const { t } = useTranslation()
  const { session } = useSession()
  // SGN-7: with a role on a part of the project, what the page reads from all of it is not there
  const part = seesLess(project)
  const [spec, setSpec] = useState<Loaded<Spec>>({ status: 'loading' })
  const [shownKind, setShownKind] = useState<SpecDocKind | null>(null)
  const moveOn = useRef(false)
  const [doc, setDoc] = useState<Loaded<SpecDocument>>({ status: 'loading' })
  const specRound = useRef(0)
  const documentRound = useRef(0)
  const hold = useUnsentHold()

  const loadSpec = useCallback(async (quiet: boolean) => {
    const mine = ++specRound.current
    if (!quiet) setSpec({ status: 'loading' })
    try {
      const value = await client.call('specs.specs.getBySlug', { params: { orgId: org.orgId, projectId: project.id, slug: specSlug } })
      if (mine !== specRound.current) return
      const own = moveOn.current
      moveOn.current = false
      hold.stay('spec')
      setShownKind((shown) => shownDocumentKind(shown, value, own))
      setSpec({ status: 'ready', value })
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
  /** Another tab than a document's is open. */
  const aside = contractId !== null || impact || plan
  // an API contract is approved and locked with the Design phase
  const kind = !ready ? null : aside ? 'design' : documentKind ?? shownKind
  const summary = ready && kind && !aside ? ready.documents.find(d => d.kind === kind) ?? null : null
  const documentId = summary?.id ?? null

  const loadDocument = useCallback(async (quiet: boolean) => {
    if (!documentId) return
    const mine = ++documentRound.current
    if (!quiet) setDoc({ status: 'loading' })
    try {
      const value = await client.call('specs.document.get', { params: { orgId: org.orgId, documentId } })
      if (mine === documentRound.current) setDoc({ status: 'ready', value })
    } catch (error) {
      if (mine !== documentRound.current) return
      if (quiet && specsProblem(error).retryable) return
      setDoc(specsProblem(error).gone ? { status: 'notFound' } : { status: 'error', error })
    }
  }, [client, documentId, org.orgId])

  // The document's details once per document: its text is live (SPC-02), and a lock arrives on the socket too
  useEffect(() => {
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
  })

  // SPC-07: the bar's answer, shared with the bar and the Approvals tab (who approved this document, for the banner)
  const { state: approvals, reload: reloadApprovals } = useSpecApprovals(client, org.orgId, part ? null : ready?.id ?? null)
  const phaseStatus = approvals?.status === 'ready' && kind ? approvals.value.phases.find(p => p.phase === kind) : undefined
  const approvedBy = phaseStatus?.state === 'approved' ? approverNames(phaseStatus.approvals, nameWords(t)) : []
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
  useOpenAtText(page, shown)
  useCurrentTabInSight(tabs, shown, listed.length)

  if (spec.status === 'notFound') return <NotFoundPage />
  if (ready && documentKind && !summary) return <NotFoundPage />
  if (contractGone && !deletedHere) return <NotFoundPage />

  const phase = ready && headerPhaseWords(ready, part ? { status: 'error' } : approvals)
  // somebody with a part of the project does not read the approvals; the spec itself says whether tasks.md is approved
  const tasksStep = part
    ? { state: ready?.workflow.approvals.tasks ? 'approved' as const : 'waiting' as const, actions: [], file: SPEC_DOC_FILE_NAMES.tasks }
    : approvals?.status === 'ready' ? stepsOf(approvals.value, nameWords(t), session?.user.id).find(step => step.phase === 'tasks') ?? null : null
  const title = ready ? <span {...nameProps(ready.title, 200)} /> : t('specs.project.spec.loading')
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="specs" title={title} specDetails>
      {spec.status === 'loading' && <SkeletonRows rows={6} label={t('specs.project.spec.loading')} />}
      {spec.status === 'error' && <SpecsProblemNotice problem={specsProblem(spec.error)} onRetry={() => void loadSpec(false)} />}
      {/* DOC-2.2: the feature tree in the left rail, this spec marked under the features it changes */}
      <WithFeatureNavigator client={client} orgId={org.orgId} orgSlug={org.slug} project={project} currentSpecId={ready?.id ?? null}>
        {ready && (
          <div ref={page} className="flex flex-col gap-4" data-spec-page={ready.slug}>
            {/* IMP-6: other open specs that change the same rule, feature or file */}
            {!part && <SpecOverlaps client={client} orgId={org.orgId} specId={ready.id} place={{ orgSlug: org.slug, projectKey: project.key }} mayEdit={projectAllows(project, 'document.edit')} refreshKey={`${eventsSeen}:${acted}`} />}
            <div className="spec-summary">
              <dl className="grid min-w-0 flex-1 text-label-sm">
                <div className="flex gap-1.5">
                  <dt><Tag aria-hidden />{t('specs.project.specs.columnType')}</dt>
                  <dd>{t(TYPE_KEYS[ready.type])}</dd>
                </div>
                <div className="flex gap-1.5">
                  <dt><GitFork aria-hidden />{t('specs.project.specs.columnFlow')}</dt>
                  <dd>
                    {t(flowWords(ready).flow)}
                    {flowWords(ready).designLevel && <> ({t(flowWords(ready).designLevel!)})</>}
                  </dd>
                </div>
                <div className="flex gap-1.5">
                  <dt><Flag aria-hidden />{t('specs.project.specs.columnPhase')}</dt>
                  <dd data-spec-phase={phaseOf(ready)} aria-busy={phase ? undefined : true}>
                    {phase ? t(phase.key, phase.values) : <span aria-hidden="true" className="inline-block h-3 w-40 animate-pulse rounded bg-foreground/[0.08]" />}
                  </dd>
                </div>
                {/* DOC-1: the features the spec changes, with Edit for Editors and above */}
                <SpecFeaturesField client={client} orgId={org.orgId} orgSlug={org.slug} project={project} specId={ready.id} refreshKey={eventsSeen} />
              </dl>
              {!part && (
                <div className="spec-summary-actions">
                  <dl className="min-w-0 text-label-sm empty:hidden">
                    <SpecRequestsField org={org} project={project} client={client} spec={{ id: ready.id, title: ready.title }} refreshKey={eventsSeen} />
                  </dl>
                  <div className="flex min-w-0 flex-wrap items-center gap-2">
                    <ItemActions
                      client={client}
                      orgId={org.orgId}
                      project={project}
                      item={{ of: 'spec', id: ready.id, title: ready.title }}
                      onRenamed={() => void loadSpec(true)}
                      onDeleted={() => navigateShell(projectPath(org.slug, project.key), { replace: true })}
                    />
                    <SpecDownload orgId={org.orgId} projectId={project.id} specId={ready.id} />
                  </div>
                </div>
              )}
            </div>
            {!part && <RepoSyncStatus client={client} orgId={org.orgId} project={project} spec={{ id: ready.id, slug: ready.slug, title: ready.title }} refreshKey={eventsSeen} onChanged={() => afterApproval(false)} />}
            {!part && <SpecPublicationLine client={client} orgId={org.orgId} specId={ready.id} refreshKey={`${eventsSeen}:${acted}`} />}
            {session && !part && (
              <SpecApprovalsBar
                client={client}
                orgId={org.orgId}
                orgSlug={org.slug}
                projectId={project.id}
                projectKey={project.key}
                specId={ready.id}
                userId={session.user.id}
                hrefOf={phase => specPath(org.slug, project.key, ready.slug, phase)}
                impactHref={specImpactPath(org.slug, project.key, ready.slug)}
                contractHref={documentId => specContractPath(org.slug, project.key, ready.slug, documentId, { view: 'changes' })}
                buildHref={specWorkItemsPath(org.slug, project.key, ready.id)}
                sourcesHref={documentId => sourcesToCheckPath(org.slug, project.key, documentId)}
                shown={aside ? null : kind}
                refreshKey={eventsSeen}
                onChanged={afterApproval}
              />
            )}
            {/* RPL-2: the tab too, because a check can be added in requirements.md, and typing sends no project event */}
            {!part && <RehearsalsSection
              client={client}
              orgId={org.orgId}
              specId={ready.id}
              mayEdit={projectAllows(project, 'document.edit')}
              expected={approvals?.status === 'ready' && approvals.value.rehearsal !== null}
              refreshKey={`${eventsSeen}:${acted}:${contractId ?? kind ?? ''}`}
              onChanged={() => void reloadApprovals()}
            />}
            {specDocumentKinds(ready).length === 0 && !aside
              ? <p className="text-label-sm text-foreground/70" data-specs-empty="documents">{t('specs.project.spec.noDocuments')}</p>
              : (
                  <>
                    <nav ref={tabs} aria-label={t('specs.project.spec.documents')} data-specs-segments="spacious" className="border border-border bg-raised shadow-lift-1" data-spec-documents="">
                      <ul className="flex flex-wrap items-center gap-1">
                        {specDocumentKinds(ready).map(item => (
                          <li key={item}>
                            <ShellLink
                              href={specPath(org.slug, project.key, ready.slug, item)}
                              aria-current={!aside && item === kind ? 'page' : undefined}
                              data-document-tab={item}
                              className={tabClass(!aside && item === kind)}
                            >
                              <FileText aria-hidden className="size-4" />{SPEC_DOC_FILE_NAMES[item]}
                            </ShellLink>
                          </li>
                        ))}
                        {specDocumentKinds(ready).includes('tasks') && (
                          <li>
                            <ShellLink href={specPlanPath(org.slug, project.key, ready.slug)} aria-current={plan ? 'page' : undefined} data-plan-tab-link="" className={tabClass(plan).replace('font-mono ', '')}>
                              <ListTree aria-hidden className="size-4" />{t('specs.plan.title')}
                            </ShellLink>
                          </li>
                        )}
                        {listed.map(item => (
                          <li key={item.id} className="min-w-0">
                            <ShellLink href={specContractPath(org.slug, project.key, ready.slug, item.id)} aria-current={item.id === contractId ? 'page' : undefined} data-contract-tab={item.name} title={item.name} className={`${tabClass(item.id === contractId)} max-w-64`}>
                              {/* a flex box cuts its own text off without the dots */}
                              <span className="min-w-0 truncate">{item.name}</span>
                            </ShellLink>
                          </li>
                        ))}
                        {impactOn && (
                          <li>
                            <ShellLink href={specImpactPath(org.slug, project.key, ready.slug)} aria-current={impact ? 'page' : undefined} data-impact-tab-link="" className={tabClass(impact).replace('font-mono ', '')}>
                              {t('specs.impact.title')}
                            </ShellLink>
                          </li>
                        )}
                        {scopeOn && specDocumentKinds(ready).includes('requirements') && (
                          <li>
                            <ShellLink href={scopePath(org.slug, project.key, { type: 'spec', id: ready.id })} data-scope-tab-link="" className={tabClass(false).replace('font-mono ', '')}>
                              {t('specs.scope.title')}
                            </ShellLink>
                          </li>
                        )}
                        {contracts.status === 'ready' && (contracts.value.mayEdit || addLocked) && (
                          <li>
                            <button type="button" onClick={() => { setSayLocked(addLocked); setAdding(!addLocked) }} data-add-contract="" className="min-h-9 px-3 text-label-sm font-medium text-accent hover:bg-accent-tint focus-visible:ring-2 focus-visible:ring-accent">
                              {t('specs.contracts.add.action')}
                            </button>
                          </li>
                        )}
                        {phase && (
                          <li className="spec-to-top">
                            <button type="button" onClick={() => tabs.current && toTop(tabs.current)} data-spec-to-top="" title={t('specs.project.spec.toTop')} className={tabClass(false).replace('font-mono ', '')}>
                              <ArrowUp aria-hidden className="size-4 flex-none" />
                              <span className="min-w-0 truncate">{t(phase.key, phase.values)}</span>
                              <span className="sr-only">{t('specs.project.spec.toTop')}</span>
                            </button>
                          </li>
                        )}
                      </ul>
                    </nav>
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
                    {contractId && contracts.status === 'error' && <SpecsProblemNotice problem={specsProblem(contracts.error)} onRetry={() => void loadContracts()} />}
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
                          hasRequirements={specDocumentKinds(ready).includes('requirements')}
                          editor={{
                            orgId: org.orgId,
                            projectId: project.id,
                            orgSlug: org.slug,
                            projectKey: project.key,
                            allowed: project.allowed,
                            agentLabel: t('specs.agent.drawer.specDocument', { spec: ready.title, document: contract.name }),
                            approvedAt: ready.workflow.approvals.design?.approvedAt ?? null,
                            approvedBy,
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
                        <DocumentSignatures key={`signatures-${contract.id}`} client={client} orgId={org.orgId} documentId={contract.id} refreshKey={`${eventsSeen}:${acted}`} />
                      </div>
                    )}
                    {!aside && doc.status === 'loading' && <SkeletonRows rows={8} label={t('specs.project.spec.loadingDocument')} />}
                    {!aside && doc.status === 'notFound' && <SpecsProblemNotice problem={{ key: 'specs.project.errors.notFound' }} onRetry={() => void loadSpec(false)} />}
                    {!aside && doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void loadDocument(false)} />}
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
                          agentLabel={t('specs.agent.drawer.specDocument', { spec: ready.title, document: doc.value.title })}
                          approvedAt={kind ? ready.workflow.approvals[kind]?.approvedAt ?? null : null}
                          approvedBy={approvedBy}
                          part={part}
                          user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
                          onRightsChanged={rightsChanged}
                          onUnsent={hold.onUnsent}
                        />
                        <DocumentSignatures key={`signatures-${doc.value.id}`} client={client} orgId={org.orgId} documentId={doc.value.id} refreshKey={`${eventsSeen}:${acted}`} />
                      </div>
                    )}
                  </>
                )}
          </div>
        )}
      </WithFeatureNavigator>
    </ProjectFrame>
  )
}
