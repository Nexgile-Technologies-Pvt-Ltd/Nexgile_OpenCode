/**
 * The requirements without a source of a project, `/o/:orgSlug/specs/:projectKey/requirements-without-source` (TRC-7):
 * "184 of 210 requirements have a source", then the rest by document, the newest spec first, each leading to its place in
 * the document. The project's home leads here. Nothing is said to be wrong while the project does not ask for a source for
 * every requirement: the page says so, and where that is chosen.
 *
 * The list is read again when a source, a document or the project's settings change. `?document=<id>` lists one document.
 */
import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { RequirementsWithoutSource, SpecProjectDetail } from '@nexgile/platform-client'
import { kindOfAnchorId, writtenAnchorId } from '@nexgile/spec-model/source-anchors'
import { FileCheck2 } from 'lucide-react'
import { SecondaryButton } from '../../pages/page-parts'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useShellSearch } from '../../shell/router'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { ProjectFrame } from '../components/ProjectFrame'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useProjectEventsOf } from '../design-docs/links-store'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { isDocumentId, placeHref, projectSettingsPath, requirementsWithoutSourcePath, specPath } from '../paths'
import { projectAllows } from '../permissions'
import { placeName, sourceProblem } from '../sources/model'

type List = { status: 'loading' } | { status: 'error'; error: unknown } | { status: 'ready'; list: RequirementsWithoutSource; loadingMore: boolean; moreError: unknown }

/** The next page behind the ones shown; the counts are the newer page's. */
export function withPage(list: RequirementsWithoutSource, next: RequirementsWithoutSource): RequirementsWithoutSource {
  const key = (i: { documentId: string; anchor: string }) => `${i.documentId} ${i.anchor}`
  const had = new Set(list.items.map(key))
  return {
    ...next,
    documents: [...list.documents.filter((d) => !next.documents.some((n) => n.id === d.id)), ...next.documents],
    items: [...list.items, ...next.items.filter((i) => !had.has(key(i)))],
  }
}

/** The documents in the order of the list, each with its requirements. */
export function byDocument(list: RequirementsWithoutSource): Array<{ document: RequirementsWithoutSource['documents'][number]; items: RequirementsWithoutSource['items'] }> {
  const documents = new Map(list.documents.map((d) => [d.id, d]))
  const groups = new Map<string, RequirementsWithoutSource['items']>()
  for (const item of list.items) groups.set(item.documentId, [...(groups.get(item.documentId) ?? []), item])
  return [...groups].flatMap(([id, items]) => {
    const document = documents.get(id)
    return document ? [{ document, items }] : []
  })
}

export interface WithoutListProps {
  list: List
  orgSlug: string
  projectKey: string
  /** The person may change the project's writing standard. */
  mayManage: boolean
  onMore(): void
  onRetry(): void
}

export function WithoutList({ list, orgSlug, projectKey, mayManage, onMore, onRetry }: WithoutListProps) {
  const { t } = useTranslation()
  const id = useId()
  if (list.status === 'loading') return <SkeletonRows rows={3} label={t('specs.sources.without.loading')} />
  if (list.status === 'error') return <SpecsProblemNotice problem={sourceProblem(list.error)} onRetry={onRetry} />
  const { items, counts, required, nextCursor } = list.list
  if (items.length === 0)
    return (
      <ProjectEmpty icon={FileCheck2} data-without-empty={counts.requirements}>
        <p className="max-w-xl text-label-sm text-muted-foreground">{t(counts.requirements === 0 ? 'specs.sources.without.none' : 'specs.sources.without.all')}</p>
      </ProjectEmpty>
    )
  return (
    <>
      <div className="flex min-w-0 flex-col gap-1 text-label-sm">
        <p className="font-medium" data-without-counts={`${counts.withSource}/${counts.requirements}`}>{t('specs.sources.without.counts', { count: counts.requirements, withSource: counts.withSource })}</p>
        {!required && (
          <p className="max-w-3xl text-foreground/70" data-without-optional="">
            {t('specs.sources.without.optional')}{' '}
            {mayManage && (
              <ShellLink href={projectSettingsPath(orgSlug, projectKey, 'templates')} className="rounded-sm underline underline-offset-2">
                {t('specs.sources.without.settings')}
              </ShellLink>
            )}
          </p>
        )}
      </div>
      {byDocument(list.list).map(({ document, items: missing }) => {
        const href = specPath(orgSlug, projectKey, document.specSlug, 'requirements')
        return (
          <section key={document.id} aria-labelledby={`${id}-${document.id}`} className={`${SPECS_PANEL} flex min-w-0 flex-col`} data-without-document={document.id}>
            <div className="flex min-w-0 flex-wrap items-baseline gap-x-2 gap-y-1 border-b border-border px-4 py-3 sm:px-5">
              <h3 id={`${id}-${document.id}`} className="min-w-0 text-label font-semibold wrap-anywhere">
                <ShellLink href={href} className="rounded-sm underline-offset-2 hover:underline"><span dir="auto">{document.specTitle}</span></ShellLink>
              </h3>
              {document.approved && <span className="shrink-0 rounded bg-accent-tint px-1.5 py-0.5 text-label-sm text-accent" data-without-approved="">{t('specs.sourcesToCheck.state.approved')}</span>}
              <span className="min-w-0 text-label-sm text-foreground/70">{t('specs.sources.without.counts', { count: document.counts.requirements, withSource: document.counts.withSource })}</span>
            </div>
            <ul className="divide-y divide-border">
              {missing.map((item) => {
                const { nth } = writtenAnchorId(item.anchor)
                const name = placeName({ id: item.anchor, kind: kindOfAnchorId(item.anchor), text: item.title, ...(nth > 1 ? { repeated: true as const } : {}) }, t)
                return (
                  <li key={item.anchor} className="min-w-0 px-4 py-2.5 text-label-sm wrap-anywhere sm:px-5" data-without-source={item.anchor}>
                    <ShellLink href={placeHref(href, item.anchor)} className="rounded-sm font-medium text-accent underline underline-offset-2" data-without-place="">{name}</ShellLink>{' '}
                    <span dir="auto">{item.title}</span>
                  </li>
                )
              })}
            </ul>
          </section>
        )
      })}
      {list.moreError != null && <SpecsProblemNotice problem={sourceProblem(list.moreError)} />}
      {nextCursor && (
        <SecondaryButton className="self-center" onClick={onMore} disabled={list.loadingMore} aria-disabled={list.loadingMore} data-without-more="">
          {t(list.loadingMore ? 'specs.sources.without.loading' : 'specs.sourcesToCheck.more')}
        </SecondaryButton>
      )}
    </>
  )
}

const documentOf = (search: string) => {
  const id = new URLSearchParams(search).get('document')
  return id && isDocumentId(id) ? id.toLowerCase() : null
}

/** The project events after which the list may be another one. */
const CHANGES = new Set(['requirement_source.changed', 'suggestion.changed', 'document.changed', 'document.restored', 'spec.changed', 'approval.changed', 'spec_project.changed'])

function Without({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const id = useId()
  const document = documentOf(useShellSearch())
  const [list, setList] = useState<List>({ status: 'loading' })
  const reads = useRef(0)
  const loaded = useRef(0)

  const page = useCallback(
    (cursor: string | null) => client.call('specs.sources.without', { params: { orgId: org.orgId, projectId: project.id }, query: { ...(document ? { document } : {}), ...(cursor ? { cursor } : {}) } }),
    [client, document, org.orgId, project.id],
  )
  const read = useCallback(
    async (quiet: boolean) => {
      const mine = ++reads.current
      if (!quiet) setList({ status: 'loading' })
      try {
        // as many as were on the page: somebody who is far down the list stays there
        let next = await page(null)
        while (quiet && next.nextCursor && next.items.length < loaded.current && mine === reads.current) next = withPage(next, await page(next.nextCursor))
        if (mine === reads.current) setList({ status: 'ready', list: next, loadingMore: false, moreError: null })
      } catch (error) {
        // a quiet read that failed leaves the list as it is: the next change or a visit reads it again
        if (mine === reads.current && !quiet) setList({ status: 'error', error })
      }
    },
    [page],
  )
  useEffect(() => {
    void read(false)
    return () => {
      reads.current += 1
    }
  }, [read])
  useEffect(() => {
    loaded.current = list.status === 'ready' ? list.list.items.length : 0
  }, [list])
  useProjectEventsOf(org.orgId, project.id, (event) => CHANGES.has(event.type), () => void read(true))

  async function more() {
    if (list.status !== 'ready' || !list.list.nextCursor || list.loadingMore) return
    const mine = reads.current
    setList({ ...list, loadingMore: true, moreError: null })
    try {
      const next = await page(list.list.nextCursor)
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, list: withPage(now.list, next) } : now))
    } catch (moreError) {
      if (mine === reads.current) setList((now) => (now.status === 'ready' ? { ...now, loadingMore: false, moreError } : now))
    }
  }

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={null}>
      <section className="flex min-w-0 flex-col gap-5" aria-labelledby={`${id}-title`} data-without-source-page="">
        <div className="flex min-w-0 flex-col gap-1">
          <h2 id={`${id}-title`} className="text-xl font-semibold tracking-tight">{t('specs.sources.without.title')}</h2>
          <p className="max-w-3xl text-label-sm text-foreground/70">{t('specs.sources.without.intro')}</p>
          {document && (
            <p className="text-label-sm" data-without-one={document}>
              {t('specs.sources.without.oneDocument')} <ShellLink href={requirementsWithoutSourcePath(org.slug, project.key)} className="rounded-sm underline underline-offset-2">{t('specs.sourcesToCheck.showAll')}</ShellLink>
            </p>
          )}
        </div>
        <WithoutList list={list} orgSlug={org.slug} projectKey={project.key} mayManage={projectAllows(project, 'project.manage')} onMore={() => void more()} onRetry={() => void read(false)} />
      </section>
    </ProjectFrame>
  )
}

export default function RequirementsWithoutSourcePage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <Without key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
