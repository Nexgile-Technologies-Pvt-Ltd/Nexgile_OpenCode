/**
 * A product or steering document of a project, `/o/:orgSlug/specs/:projectKey/product/:name` (SPC-08 step 9; the same
 * page shows a system design document under Design, a skill under Skills and a feature under Features, DOC-1.3): its
 * title, kind and file name, and the document in SPC-03's collaborative editor with the Front matter tab first in the
 * side panel. The document is found by name in the project's list (SPC-08's `specs.projectDocs.list`), read again
 * when SPC-02's project event stream says something changed; its text comes from the live connection.
 *
 * A name that cannot exist is WEB-01's not-found page at once (`paths.ts`); a name the project does not have (or no
 * longer has, after a rename or delete) is the same page after the request.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowLeft, FileText } from 'lucide-react'
import type { ProjectDocumentSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { featureFilePath } from '@nexgile/spec-model/features'
import { skillFilePath } from '@nexgile/spec-model/skills'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { SpecDocumentEditor } from '../editor/SpecDocumentEditor'
import { WithFeatureNavigator } from '../features/FeatureNavigator'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { productPath } from '../paths'
import { FeaturePlacesPanel } from '../places/FeaturePlacesPanel'
import { specsProblem } from '../specs-errors'
import './product-document.css'
// SPC-04: Suggesting works in these documents as in a spec's (front matter aside)
import '../suggestions'
// the Front matter tab
import './index'
// SPC-08: the Checks tab and Insert EARS criterion
import '../checks'
import '../quality'
import '../standards'
// SPC-17: Insert image
import '../editor/attachments'
// EDT-4: Insert table
import '../editor/tables'
// SAG-01: Draft with agent, Refine with agent, Ask agent and the Agent tab on the steering documents (after the
// Checks tab, as on a spec's page)
import '../agent'
// TRC-1.3: the Sources tab and Add source
import '../sources'
import '../demands'
// SPC-06: the History tab
import '../versions'
// SPC-13: Download in the document toolbar
import '../repo'
// SGN-3: Download as Word or PDF in the document toolbar
import '../doc-files'
// EDT-7: Share in the document toolbar
import '../shares'
// SPC-09: the Links, Linked from and Design level tabs, and Link to code
import '../design-docs'
// SSK-1: the Skill tab (description and category) of a skill
import '../skills'
// DOC-1: the Changes tab of a feature (the specs that change it)
import '../features'
// IMP-3: the Rules tab of a feature document
import '../feature-rules'

export const PROJECT_DOC_KIND_KEYS: Record<ProjectDocumentSummary['kind'], string> = {
  product: 'specs.productDocs.kind.product',
  steering: 'specs.productDocs.kind.steering',
  system_design: 'specs.productDocs.kind.systemDesign',
  skill: 'specs.productDocs.kind.skill',
  feature: 'specs.productDocs.kind.feature',
}

type Loaded<T> = { status: 'loading' } | { status: 'ready'; value: T } | { status: 'notFound' } | { status: 'error'; error: unknown }

/** The project document kind listed under each tab: the Product tab's default list, system design, skills (SSK-1). */
const TAB_KIND = { product: undefined, design: 'system_design', skills: 'skill', features: 'feature' } as const

export type ProjectDocTab = keyof typeof TAB_KIND

/** Where a document is exported, as the page shows it. */
export function projectDocFile(doc: Pick<ProjectDocumentSummary, 'kind' | 'name' | 'design'>): string {
  if (doc.design?.exportPath) return doc.design.exportPath
  if (doc.kind === 'feature') return featureFilePath(doc.name)
  return doc.kind === 'skill' ? skillFilePath(doc.name) : `${doc.name}.md`
}

/** `tab`: the project tab the page is under (`design` for a system design document, SPC-09; `skills` for a skill, SSK-1; `features` for a feature, DOC-1). */
export default function ProjectDocPage({ projectKey, name, client = platform, tab = 'product' }: { projectKey: string; name: string; client?: SpecsClient; tab?: ProjectDocTab }) {
  return (
    <WithProject
      projectKey={projectKey}
      client={client}
      render={(org, project, controls) => <ProjectDocView key={`${org.orgId}:${project.id}:${name}`} org={org} project={project} name={name} client={client} tab={tab} onRightsChanged={() => void controls.reload()} />}
    />
  )
}

function ProjectDocView({ org, project, name, client, tab, onRightsChanged }: { org: CurrentOrg; project: SpecProjectDetail; name: string; client: SpecsClient; tab: ProjectDocTab; onRightsChanged?: () => void }) {
  const { t } = useTranslation()
  const { session } = useSession()
  const [doc, setDoc] = useState<Loaded<ProjectDocumentSummary>>({ status: 'loading' })
  const round = useRef(0)

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setDoc({ status: 'loading' })
      try {
        // a system design document (the Design tab) and a skill (the Skills tab) are listed by their kind; the others are the default list
        const kind = TAB_KIND[tab]
        const list = await client.call('specs.projectDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: kind ? { kind } : {} })
        if (mine !== round.current) return
        const found = list.items.find(item => item.name === name)
        setDoc(found ? { status: 'ready', value: found } : { status: 'notFound' })
      } catch (error) {
        if (mine !== round.current) return
        // a quiet read that fails keeps what is shown
        if (quiet && specsProblem(error).retryable) return
        setDoc(specsProblem(error).gone ? { status: 'notFound' } : { status: 'error', error })
      }
    },
    [client, name, org.orgId, project.id, tab],
  )

  useEffect(() => {
    void load(false)
  }, [load])

  useProjectEvents(org.orgId, project.id, () => void load(true))

  if (doc.status === 'notFound') return <NotFoundPage />
  const ready = doc.status === 'ready' ? doc.value : null
  const title = ready ? <span {...nameProps(ready.title, 200)} /> : t('specs.productDocs.document.loading')
  const productDocument = tab === 'product'
  const body = (
    <>
      {doc.status === 'loading' && <SkeletonRows rows={8} label={t('specs.productDocs.document.loading')} />}
      {doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void load(false)} />}
      {ready && (
        <div className={`flex min-w-0 flex-col gap-4 ${productDocument ? 'product-document' : ''}`} data-project-doc={ready.name} data-project-doc-kind={ready.kind}>
          <div className={productDocument ? `${SPECS_PANEL} flex min-w-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 px-3 py-2 sm:px-4` : undefined}>
            {productDocument && (
              <ShellLink href={productPath(org.slug, project.key)} className="inline-flex min-h-8 items-center gap-1.5 px-1 text-label-sm font-medium text-muted-foreground hover:text-accent">
                <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
                {t('specs.project.tabs.product')}
              </ShellLink>
            )}
            <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-label-sm">
              <div className={productDocument ? 'rounded-md bg-accent-tint px-2 py-1 font-medium text-accent' : 'flex gap-1.5'}>
                <dt className={productDocument ? 'sr-only' : 'text-muted-foreground'}>{t('specs.productDocs.document.kind')}</dt>
                <dd>{t(PROJECT_DOC_KIND_KEYS[ready.kind])}</dd>
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <dt className={productDocument ? 'sr-only' : 'text-muted-foreground'}>{t('specs.productDocs.document.file')}</dt>
                <dd className="flex min-w-0 items-center gap-1.5 font-mono text-muted-foreground">
                  {productDocument && <FileText aria-hidden="true" className="size-3.5 shrink-0" />}
                  <span className="wrap-anywhere">{projectDocFile(ready)}</span>
                </dd>
              </div>
            </dl>
          </div>
          {/* RPL-7: where a feature is live, and what counts in the place the reader is about */}
          {ready.kind === 'feature' && <FeaturePlacesPanel key={`places:${ready.id}`} client={client} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} documentId={ready.id} />}
          {session && (
            <SpecDocumentEditor
              key={ready.id}
              orgId={org.orgId}
              projectId={project.id}
              allowed={project.allowed}
              specId={null}
              document={{ id: ready.id, kind: ready.kind, lock: ready.lock, title: ready.title, fileName: ready.kind === 'skill' ? 'SKILL.md' : `${ready.name}.md`, name: ready.name }}
              approvedAt={null}
              user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
              orgSlug={org.slug}
              // the room refused: the person's rights changed, or the document was deleted meanwhile (its deletion is
              // not in the project's events for those who may no longer read it), so read the project and the list again
              onRightsChanged={() => {
                onRightsChanged?.()
                void load(true)
              }}
            />
          )}
        </div>
      )}
    </>
  )
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={tab} title={title}>
      {/* DOC-2.2: a feature's page has the feature tree in its left rail */}
      {tab === 'features' ? (
        <WithFeatureNavigator client={client} orgId={org.orgId} orgSlug={org.slug} project={project} currentFeatureId={ready?.id ?? null}>
          {body}
        </WithFeatureNavigator>
      ) : (
        body
      )}
    </ProjectFrame>
  )
}
