/**
 * A project's living feature documents, `/o/:orgSlug/specs/:projectKey/features` (DOC-1 step 6, DOC-1.3; DOC-2 builds
 * a tree on it): each feature by title with its file in a repository (`.nexgile/features/<name>.md`) and when it last
 * changed. **New feature** for people allowed `spec.create`, **Rename** for `document.edit` and **Delete** for
 * `spec.delete` (the server checks each; a Viewer or Commenter sees the list read only). A feature opens on its own
 * page (`ProjectDocPage`: the collaborative editor with the Changes tab, the specs that change it).
 *
 * The list is read again when SPC-02's project event stream says something changed, and every minute. A failure
 * reading it shows the Specs sentence with Retry; a quiet read that fails keeps the list and says so under it.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SPEC_FEATURE_LIMITS, type ProjectDocumentSummary, type SpecProjectDetail } from '@nexgile/platform-client'
import { relativeTime } from '../../cloud/agents/relative-time'
import { formatNumber } from '../../format'
import { PrimaryButton } from '../../pages/page-parts'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { featurePath } from '../paths'
import { projectAllows } from '../permissions'
import { specsProblem } from '../specs-errors'
import { DeleteFeatureDialog, NewFeatureDialog, RenameFeatureDialog } from './FeatureDialogs'
import { featureFile } from './model'

/** How often an open Features page reads its list again when no event came. */
export const FEATURES_REFRESH_MS = 60_000

export type FeatureListState = { status: 'loading' } | { status: 'ready'; items: ProjectDocumentSummary[]; error: unknown } | { status: 'error'; error: unknown }

export interface FeatureListProps {
  orgSlug: string
  projectKey: string
  state: FeatureListState
  now: number
  mayCreate: boolean
  mayEdit: boolean
  mayDelete: boolean
  onNew(): void
  onRename(feature: ProjectDocumentSummary): void
  onDelete(feature: ProjectDocumentSummary): void
  onRetry(): void
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function FeatureList({ orgSlug, projectKey, state, now, mayCreate, mayEdit, mayDelete, onNew, onRename, onDelete, onRetry }: FeatureListProps) {
  const { t, i18n } = useTranslation()
  const locale = i18n.language || 'en'
  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.features.page.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />
  const items = [...state.items].sort((a, b) => a.title.localeCompare(b.title, locale) || a.name.localeCompare(b.name))
  const full = items.length >= SPEC_FEATURE_LIMITS.perProject
  const newButton = mayCreate && (
    <PrimaryButton onClick={onNew} disabled={full} aria-disabled={full} data-new-feature="">
      {t('specs.features.page.newFeature')}
    </PrimaryButton>
  )
  if (items.length === 0) {
    return (
      <div className="flex flex-col items-start gap-3 rounded-lg border border-dashed border-border p-6" data-features-empty="">
        <h2 className="text-label-lg font-semibold">{t('specs.features.page.emptyTitle')}</h2>
        <p className="text-label-sm text-foreground/70">{mayCreate ? t('specs.features.page.emptyCreate') : t('specs.features.page.emptyReadOnly')}</p>
        {newButton}
      </div>
    )
  }
  const cell = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-0.5'
  const head = 'px-3 py-2 text-left text-label-sm font-medium text-foreground/70'
  const action = 'rounded-sm text-label-sm text-accent underline underline-offset-2 outline-none focus-visible:ring-2 focus-visible:ring-accent'
  return (
    <div className="flex flex-col gap-4" data-features-list={items.length}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p className="text-label-sm text-foreground/70">{t('specs.features.page.intro')}</p>
        {newButton}
      </div>
      {full && mayCreate && <p className="text-label-sm text-foreground/70" data-features-full="">{t('specs.features.errors.tooManyFeatures', { max: formatNumber(SPEC_FEATURE_LIMITS.perProject, { locale }) })}</p>}
      <table className="w-full border-collapse text-label-sm max-md:block">
        <caption className="sr-only">{t('specs.features.page.title')}</caption>
        <thead className="max-md:sr-only">
          <tr>
            <th scope="col" className={head}>{t('specs.productDocs.page.columnTitle')}</th>
            <th scope="col" className={head}>{t('specs.productDocs.document.file')}</th>
            <th scope="col" className={head}>{t('specs.productDocs.page.columnUpdated')}</th>
            {(mayEdit || mayDelete) && <th scope="col" className={head}><span className="sr-only">{t('specs.features.page.actions')}</span></th>}
          </tr>
        </thead>
        <tbody className="max-md:block">
          {items.map((doc) => (
            <tr key={doc.id} className="border-t border-border max-md:mb-2 max-md:block max-md:rounded-md max-md:border max-md:p-3" data-feature={doc.name}>
              <th scope="row" className={`${cell} text-left font-medium`}>
                <ShellLink href={featurePath(orgSlug, projectKey, doc.name)} className="break-words underline-offset-2 hover:underline" data-feature-link="">
                  <span {...nameProps(doc.title, 120)} />
                </ShellLink>
              </th>
              <td className={`${cell} break-all font-mono`}>{featureFile(doc.name)}</td>
              <td className={`${cell} text-foreground/70`}>
                <span className="md:hidden">{t('specs.productDocs.page.columnUpdated')}: </span>
                <time dateTime={doc.updatedAt}>{relativeTime(doc.updatedAt, now, locale) ?? ''}</time>
              </td>
              {(mayEdit || mayDelete) && (
                <td className={cell}>
                  <span className="flex flex-wrap gap-3">
                    {mayEdit && (
                      <button type="button" className={action} onClick={() => onRename(doc)} aria-label={t('specs.features.page.renameOf', { title: doc.title })} data-feature-rename="">
                        {t('specs.features.page.rename')}
                      </button>
                    )}
                    {mayDelete && (
                      <button type="button" className={action} onClick={() => onDelete(doc)} aria-label={t('specs.features.page.deleteOf', { title: doc.title })} data-feature-delete="">
                        {t('specs.features.page.delete')}
                      </button>
                    )}
                  </span>
                </td>
              )}
            </tr>
          ))}
        </tbody>
      </table>
      {state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />}
    </div>
  )
}

function FeaturesView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<FeatureListState>({ status: 'loading' })
  const [dialog, setDialog] = useState<{ kind: 'new' } | { kind: 'rename' | 'delete'; feature: ProjectDocumentSummary } | null>(null)
  const round = useRef(0)
  const mounted = useRef(true)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const list = await client.call('specs.projectDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: { kind: 'feature' } })
        if (mine === round.current && mounted.current) setState({ status: 'ready', items: list.items, error: null })
      } catch (error) {
        if (mine !== round.current || !mounted.current) return
        // a quiet read that fails keeps the list and says so under it
        setState((prev) => (quiet && prev.status === 'ready' ? { ...prev, error } : { status: 'error', error }))
      }
    },
    [client, org.orgId, project.id],
  )

  useEffect(() => {
    mounted.current = true
    void load(false)
    return () => {
      mounted.current = false
    }
  }, [load])
  useProjectEvents(org.orgId, project.id, () => void load(true))
  usePeriodicRefresh(() => void load(true), FEATURES_REFRESH_MS)

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="features" title={t('specs.features.page.title')}>
      <FeatureList
        orgSlug={org.slug}
        projectKey={project.key}
        state={state}
        now={Date.now()}
        mayCreate={projectAllows(project, 'spec.create')}
        mayEdit={projectAllows(project, 'document.edit')}
        mayDelete={projectAllows(project, 'spec.delete')}
        onNew={() => setDialog({ kind: 'new' })}
        onRename={(feature) => setDialog({ kind: 'rename', feature })}
        onDelete={(feature) => setDialog({ kind: 'delete', feature })}
        onRetry={() => void load(false)}
      />
      {dialog?.kind === 'new' && (
        <NewFeatureDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          onClose={() => setDialog(null)}
          onCreated={(doc) => {
            setDialog(null)
            navigateShell(featurePath(org.slug, project.key, doc.name))
          }}
        />
      )}
      {dialog?.kind === 'rename' && (
        <RenameFeatureDialog
          orgId={org.orgId}
          client={client}
          feature={dialog.feature}
          onClose={() => setDialog(null)}
          onRenamed={() => {
            setDialog(null)
            void load(true)
          }}
        />
      )}
      {dialog?.kind === 'delete' && (
        <DeleteFeatureDialog
          orgId={org.orgId}
          client={client}
          feature={dialog.feature}
          onClose={() => setDialog(null)}
          onDeleted={() => {
            setDialog(null)
            void load(true)
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function FeaturesPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <FeaturesView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
