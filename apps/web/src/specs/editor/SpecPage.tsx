/**
 * A spec, `/o/:orgSlug/specs/:projectKey/s/:specSlug[/:documentKind]` (SPC-16 step 1, SPC-03 step 2): the spec's
 * title, type, flow and where it stands, one tab per document in the flow's order (`flowPhases`), and the chosen
 * document in the collaborative editor (`SpecDocumentEditor`). Without a document kind it opens the document waiting
 * for approval (else the first). A `?thread=` link (an inbox comment item) keeps its thread in the address for
 * SPC-05's thread panel.
 *
 * A slug or document kind that does not resolve is WEB-01's not-found page. The page reads the spec again when SPC-02's
 * project event stream says something changed; the document's text comes from SPC-02's live connection, so only its
 * details (title, lock) are read here, once per document.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Spec, SpecDocument, SpecProjectDetail } from '@nexgile/platform-client'
import { flowPhases } from '@nexgile/spec-model/flows'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { isDocumentKind, specPath } from '../paths'
import { flowWords, phaseOf, phaseWords, TYPE_KEYS, workflowState } from '../phase'
import { specsProblem } from '../specs-errors'
import { SpecDocumentEditor } from './SpecDocumentEditor'
// SPC-04: Suggesting
import '../suggestions'
// SPC-08: the Checks tab and Insert EARS criterion
import '../checks'
// SAG-01: Draft with agent, Refine with agent, Ask agent and the Agent tab
import '../agent'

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

/** The `thread` of the address, when it is an id (SPC-05). */
export function threadOfSearch(search: string): string | null {
  const thread = new URLSearchParams(search).get('thread')
  return thread && /^[A-Za-z0-9_-]{1,64}$/.test(thread) ? thread : null
}

type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'notFound' } | { status: 'error'; error: unknown }

export default function SpecPage({ projectKey, specSlug, documentKind, client = platform }: { projectKey: string; specSlug: string; documentKind: SpecDocKind | null; client?: SpecsClient }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project, controls) => <SpecView key={`${org.orgId}:${project.id}:${specSlug}`} org={org} project={project} specSlug={specSlug} documentKind={documentKind} client={client} onRightsChanged={() => void controls.reload()} />}
    />
  )
}

function SpecView({ org, project, specSlug, documentKind, client, onRightsChanged }: { org: CurrentOrg; project: SpecProjectDetail; specSlug: string; documentKind: SpecDocKind | null; client: SpecsClient; onRightsChanged?: () => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [spec, setSpec] = useState<Loaded<Spec>>({ status: 'loading' })
  const [doc, setDoc] = useState<Loaded<SpecDocument>>({ status: 'loading' })
  const specRound = useRef(0)
  const documentRound = useRef(0)
  const thread = useMemo(() => threadOfSearch(window.location.search), [])

  const loadSpec = useCallback(async (quiet: boolean) => {
    const mine = ++specRound.current
    if (!quiet) setSpec({ status: 'loading' })
    try {
      const value = await client.call('specs.specs.getBySlug', { params: { orgId: org.orgId, projectId: project.id, slug: specSlug } })
      if (mine === specRound.current) setSpec({ status: 'ready', value })
    } catch (error) {
      if (mine !== specRound.current) return
      // A quiet read that fails keeps what is shown
      if (quiet && specsProblem(error).retryable) return
      setSpec(specsProblem(error).gone ? { status: 'notFound' } : { status: 'error', error })
    }
  }, [client, org.orgId, project.id, specSlug])

  useEffect(() => {
    void loadSpec(false)
  }, [loadSpec])

  const ready = spec.status === 'ready' ? spec.value : null
  const kind = ready ? documentKind ?? defaultDocumentKind(ready) : null
  const summary = ready && kind ? ready.documents.find(d => d.kind === kind) ?? null : null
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

  useProjectEvents(org.orgId, project.id, () => void loadSpec(true))

  if (spec.status === 'notFound') return <NotFoundPage />
  if (ready && documentKind && !summary) return <NotFoundPage />

  const title = ready ? <span {...nameProps(ready.title, 200)} /> : t('specs.project.spec.loading')
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="specs" title={title}>
      {spec.status === 'loading' && <SkeletonRows rows={6} label={t('specs.project.spec.loading')} />}
      {spec.status === 'error' && <SpecsProblemNotice problem={specsProblem(spec.error)} onRetry={() => void loadSpec(false)} />}
      {ready && (
        <div className="flex flex-col gap-4" data-spec-page={ready.slug}>
          <dl className="flex flex-wrap gap-x-6 gap-y-1 text-label-sm">
            <div className="flex gap-1.5">
              <dt className="text-foreground/70">{t('specs.project.specs.columnType')}</dt>
              <dd>{t(TYPE_KEYS[ready.type])}</dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-foreground/70">{t('specs.project.specs.columnFlow')}</dt>
              <dd>
                {t(flowWords(ready).flow)}
                {flowWords(ready).designLevel && <> ({t(flowWords(ready).designLevel!)})</>}
              </dd>
            </div>
            <div className="flex gap-1.5">
              <dt className="text-foreground/70">{t('specs.project.specs.columnPhase')}</dt>
              <dd data-spec-phase={phaseOf(ready)}>{t(phaseWords(ready).key, phaseWords(ready).values)}</dd>
            </div>
          </dl>
          {thread && <p className="text-label-sm text-foreground/70" data-comment-thread={thread}>{t('specs.project.spec.threadLinked')}</p>}
          {specDocumentKinds(ready).length === 0
            ? <p className="text-label-sm text-foreground/70" data-specs-empty="documents">{t('specs.project.spec.noDocuments')}</p>
            : (
                <>
                  <nav aria-label={t('specs.project.spec.documents')} className="border-b border-border">
                    <ul className="-mb-px flex flex-wrap gap-1">
                      {specDocumentKinds(ready).map(item => (
                        <li key={item}>
                          <ShellLink
                            href={specPath(org.slug, project.key, ready.slug, item)}
                            aria-current={item === kind ? 'page' : undefined}
                            data-document-tab={item}
                            className={`inline-block border-b-2 px-3 py-1.5 font-mono text-label-sm no-underline ${item === kind ? 'border-accent font-medium text-foreground' : 'border-transparent text-foreground/70 hover:text-foreground'}`}
                          >
                            {SPEC_DOC_FILE_NAMES[item]}
                          </ShellLink>
                        </li>
                      ))}
                    </ul>
                  </nav>
                  {doc.status === 'loading' && <SkeletonRows rows={8} label={t('specs.project.spec.loadingDocument')} />}
                  {doc.status === 'notFound' && <SpecsProblemNotice problem={{ key: 'specs.project.errors.notFound' }} onRetry={() => void loadSpec(false)} />}
                  {doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void loadDocument(false)} />}
                  {doc.status === 'ready' && session && (
                    <div data-spec-document={doc.value.kind}>
                      <SpecDocumentEditor
                        key={doc.value.id}
                        orgId={org.orgId}
                        projectId={project.id}
                        allowed={project.allowed}
                        specId={ready.id}
                        document={{ id: doc.value.id, kind: doc.value.kind, lock: doc.value.lock, title: doc.value.title }}
                        approvedAt={kind ? ready.workflow.approvals[kind]?.approvedAt ?? null : null}
                        user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
                        onRightsChanged={onRightsChanged}
                      />
                    </div>
                  )}
                </>
              )}
        </div>
      )}
    </ProjectFrame>
  )
}
