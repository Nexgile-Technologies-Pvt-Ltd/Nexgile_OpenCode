/**
 * A spec, `/o/:orgSlug/specs/:projectKey/s/:specSlug[/:documentKind]` (SPC-16 step 1). SPC-03's editor replaces this
 * page; until it lands, it shows the spec's documents read-only: one tab per document (in the flow's order), the
 * Markdown of the chosen one as plain text (`GET …/documents/:id`), the spec's type, flow and where it stands.
 * Without a document kind it opens the document waiting for approval (else the first). A `?thread=` link (an inbox
 * comment item) keeps its thread in the address for SPC-05's thread panel, and the page says where the comment is.
 *
 * A slug or document kind that does not resolve is WEB-01's not-found page. The page reads the spec and the document
 * again when SPC-02's project event stream says something changed.
 */
import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { Spec, SpecDocument, SpecProjectDetail } from '@nexgile/platform-client'
import { flowPhases } from '@nexgile/spec-model/flows'
import { SPEC_DOC_FILE_NAMES, type SpecDocKind } from '@nexgile/spec-model/types'
import { relativeTime } from '../../cloud/agents/relative-time'
import { Notice } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { isDocumentKind, specPath } from '../paths'
import { flowWords, phaseOf, phaseWords, TYPE_KEYS, workflowState } from '../phase'
import { specsProblem } from '../specs-errors'
import { WithProject } from './ProjectHomePage'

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
      render={(org, project) => <SpecView key={`${org.orgId}:${project.id}:${specSlug}`} org={org} project={project} specSlug={specSlug} documentKind={documentKind} client={client} />}
    />
  )
}

function SpecView({ org, project, specSlug, documentKind, client }: { org: CurrentOrg; project: SpecProjectDetail; specSlug: string; documentKind: SpecDocKind | null; client: SpecsClient }) {
  const { t, i18n } = useTranslation()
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
  const revision = summary?.revision ?? 0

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

  // A newer revision in the spec's answer (after an event) reads the document again, without the skeleton
  const shownRevision = useRef<{ id: string; revision: number } | null>(null)
  useEffect(() => {
    if (!documentId) return
    const quiet = shownRevision.current?.id === documentId
    shownRevision.current = { id: documentId, revision }
    void loadDocument(quiet)
  }, [documentId, revision, loadDocument])

  useProjectEvents(org.orgId, project.id, () => void loadSpec(true))

  if (spec.status === 'notFound') return <NotFoundPage />
  if (ready && documentKind && !summary) return <NotFoundPage />

  const locale = i18n.language || 'en'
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
          <Notice tone="info">{t('specs.project.spec.readOnly')}</Notice>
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
                  {doc.status === 'ready' && (
                    <article aria-label={doc.value.title} className="flex flex-col gap-2" data-spec-document={doc.value.kind}>
                      <p className="text-label-sm text-foreground/70">
                        {t('specs.project.spec.revision', { revision: doc.value.revision })}
                        {' · '}
                        <time dateTime={doc.value.updatedAt}>{relativeTime(doc.value.updatedAt, Date.now(), locale) ?? ''}</time>
                        {doc.value.lock === 'approved' && <> · {t('specs.project.spec.approved')}</>}
                      </p>
                      {doc.value.markdown.trim() === ''
                        ? <p className="text-label-sm text-foreground/70">{t('specs.project.spec.emptyDocument')}</p>
                        : <pre className="max-w-full overflow-x-auto whitespace-pre-wrap break-words rounded-md border border-border bg-foreground/[0.02] p-4 font-mono text-label-sm" data-document-markdown="">{doc.value.markdown}</pre>}
                    </article>
                  )}
                </>
              )}
        </div>
      )}
    </ProjectFrame>
  )
}
