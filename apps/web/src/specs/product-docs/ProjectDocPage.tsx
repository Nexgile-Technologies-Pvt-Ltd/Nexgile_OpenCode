/**
 * A product or steering document of a project, `/o/:orgSlug/specs/:projectKey/product/:name` (SPC-08 step 9; the same
 * page shows a system design document under Design, a skill under Skills and a feature under Features, DOC-1.3): its
 * title, kind and file name, and the document in SPC-03's collaborative editor with the Front matter tab first in the
 * side panel. The document is found by name in the project's list (SPC-08's `specs.projectDocs.list`), read again
 * when SPC-02's project event stream says something changed; its text comes from the live connection.
 *
 * A name that cannot exist is WEB-01's not-found page at once (`paths.ts`); a name the project does not have (or no
 * longer has, after a delete) is the same page after the request. A document that somebody else renames while it is
 * open here is still the project's: the page follows it to its new name (`projectDocOfName`).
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
import { navigateShell } from '../../shell/router'
import { useSession } from '../../shell/session'
import { ItemActions } from '../components/ItemActions'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame } from '../components/ProjectFrame'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { PartPlace } from '../contents/PartPlace'
import { LooksAfterThis } from '../differences/LooksAfterThis'
import { useOpenAtText } from '../editor/open-at-text'
import { SpecDocumentEditor } from '../editor/SpecDocumentEditor'
import { useUnsentHold } from '../editor/unsent-hold'
import { HowItWorksInside } from '../feature-designs/HowItWorksInside'
import { WithFeatureNavigator } from '../features/FeatureNavigator'
import { MarksBeside } from '../do-not-touch/MarksBeside'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { PointsOfDocument } from '../open-points/PointsOfDocument'
import { WithProject } from '../pages/ProjectHomePage'
import { designDocPath, designPath, featurePath, productPath, projectDocPath, skillPath } from '../paths'
import { onPartsOnly, seesLess } from '../permissions'
import { FeaturePlacesPanel } from '../places/FeaturePlacesPanel'
import { RetirementPanel } from '../retirement/RetirementPanel'
import { specsProblem } from '../specs-errors'
import './product-document.css'
// every tab, button and bar of a document
import '../editor/document-parts'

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

/** The page of a document under each tab. */
const TAB_PATH: Record<ProjectDocTab, (orgSlug: string, key: string, name: string) => string> = { product: projectDocPath, design: designDocPath, skills: skillPath, features: featurePath }

/**
 * The document a page shows: the one called `name`. When no document has that name any more but the one the page
 * showed so far (`shownId`) is still in the list, somebody renamed it: `renamedTo` is its name now. Null when the
 * project has neither (it was deleted, or never was).
 */
export function projectDocOfName<T extends { id: string; name: string }>(items: readonly T[], name: string, shownId: string | null): { doc: T } | { renamedTo: string } | null {
  const doc = items.find(item => item.name === name)
  if (doc) return { doc }
  const renamed = shownId === null ? undefined : items.find(item => item.id === shownId)
  return renamed ? { renamedTo: renamed.name } : null
}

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
  // the document shown so far, to follow it when somebody else renames it
  const shownId = useRef<string | null>(null)
  const hold = useUnsentHold()
  const isNew = useNewScreens()

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setDoc({ status: 'loading' })
      try {
        // a system design document (the Design tab) and a skill (the Skills tab) are listed by their kind; the others are the default list
        const kind = TAB_KIND[tab]
        const list = await client.call('specs.projectDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: kind === 'feature' ? { kind, retired: 'include' } : kind ? { kind } : {} })
        if (mine !== round.current) return
        const found = projectDocOfName(list.items, name, shownId.current)
        if (!found) return hold.leave('document', () => setDoc({ status: 'notFound' }))
        if ('renamedTo' in found) return hold.leave('document', () => navigateShell(TAB_PATH[tab](org.slug, project.key, found.renamedTo), { replace: true }))
        hold.stay('document')
        shownId.current = found.doc.id
        setDoc({ status: 'ready', value: found.doc })
      } catch (error) {
        if (mine !== round.current) return
        // a quiet read that fails keeps what is shown
        if (quiet && specsProblem(error).retryable) return
        if (specsProblem(error).gone) hold.leave('document', () => setDoc({ status: 'notFound' }))
        else setDoc({ status: 'error', error })
      }
    },
    [client, hold, name, org.orgId, org.slug, project.id, project.key, tab],
  )

  useEffect(() => {
    void load(false)
  }, [load])

  useProjectEvents(org.orgId, project.id, () => void load(true))

  const page = useRef<HTMLDivElement>(null)
  useOpenAtText(page, doc.status === 'ready' ? doc.value.id : null)

  if (doc.status === 'notFound') return <NotFoundPage />
  const ready = doc.status === 'ready' ? doc.value : null
  const title = ready ? <span {...nameProps(ready.title, 200)} /> : t('specs.productDocs.document.loading')
  const collection = tab === 'product' || tab === 'design' ? tab : null
  const insideOf = ready?.kind === 'feature' ? ready.id : ready?.design?.featureId
  const body = (
    <>
      {doc.status === 'loading' && <SkeletonRows rows={8} label={t('specs.productDocs.document.loading')} />}
      {doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void load(false)} />}
      {ready && (
        <div ref={page} className={`flex min-w-0 flex-col gap-4 ${tab === 'product' ? 'product-document' : ''}`} data-project-doc={ready.name} data-project-doc-kind={ready.kind}>
          {/* DOC-7: its folders, its number, and the parts before and after it */}
          {collection && <PartPlace client={client} orgId={org.orgId} orgSlug={org.slug} project={project} part={{ kind: 'document', id: ready.id }} />}
          <div className={collection ? `${SPECS_PANEL} flex min-w-0 flex-wrap items-center gap-x-4 gap-y-2 px-3 py-2 sm:px-4 ${collection === 'design' ? 'design-document-header' : 'justify-between'}` : undefined}>
            {collection && (
              <ShellLink href={(collection === 'design' ? designPath : productPath)(org.slug, project.key)} className="inline-flex min-h-8 items-center gap-1.5 px-1 text-label-sm font-medium text-muted-foreground hover:text-accent">
                <ArrowLeft aria-hidden="true" className="size-4 rtl:rotate-180" />
                {t(collection === 'design' ? 'specs.project.tabs.design' : 'specs.project.tabs.product')}
              </ShellLink>
            )}
            <dl className="flex min-w-0 flex-wrap items-center gap-x-4 gap-y-1.5 text-label-sm">
              <div className={collection ? 'rounded-md bg-accent-tint px-2 py-1 font-medium text-accent' : 'flex gap-1.5'}>
                <dt className={collection ? 'sr-only' : 'text-muted-foreground'}>{t('specs.productDocs.document.kind')}</dt>
                <dd>{t(PROJECT_DOC_KIND_KEYS[ready.kind])}</dd>
              </div>
              <div className="flex min-w-0 items-center gap-1.5">
                <dt className={collection ? 'sr-only' : 'text-muted-foreground'}>{t('specs.productDocs.document.file')}</dt>
                <dd className="flex min-w-0 items-center gap-1.5 font-mono text-muted-foreground">
                  {collection && <FileText aria-hidden="true" className="size-3.5 shrink-0" />}
                  <span className="wrap-anywhere">{projectDocFile(ready)}</span>
                </dd>
              </div>
            </dl>
            {/* a feature and a skill are renamed and deleted on their own pages */}
            {collection && !seesLess(project) && (
              <div className="flex flex-wrap items-center gap-2 empty:hidden">
                <ItemActions
                  showIcons={collection === 'design'}
                  client={client}
                  orgId={org.orgId}
                  project={project}
                  item={{ of: 'document', id: ready.id, title: ready.title, name: ready.name, locked: ready.lock !== 'none' }}
                  onRenamed={(renamed) => {
                    if (renamed && renamed !== ready.name) navigateShell(TAB_PATH[tab](org.slug, project.key, renamed), { replace: true })
                    else void load(true)
                  }}
                  onDeleted={() => navigateShell((tab === 'design' ? designPath : productPath)(org.slug, project.key), { replace: true })}
                />
              </div>
            )}
          </div>
          {isNew && (ready.kind === 'feature' || ready.kind === 'system_design') && <LooksAfterThis client={client} orgId={org.orgId} project={project} documentId={ready.id} />}
          {/* MAP-5: what must not be touched in the code of the part or the piece that it is about */}
          {isNew && ready.kind === 'system_design' && !onPartsOnly(project) && <MarksBeside key={`marks:${ready.id}`} client={client} orgId={org.orgId} orgSlug={org.slug} project={project} of={{ documentId: ready.id }} />}
          {/* MAP-4: the design that says how a feature works inside, and on that design the feature */}
          {insideOf && <HowItWorksInside key={`inside:${insideOf}`} client={client} orgId={org.orgId} orgSlug={org.slug} project={project} featureId={insideOf} on={ready.kind === 'feature' ? 'feature' : 'design'} />}
          {/* RPL-7: where a feature is live, and what counts in the place the reader is about */}
          {ready.kind === 'feature' && !seesLess(project) && <FeaturePlacesPanel key={`places:${ready.id}`} client={client} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} documentId={ready.id} />}
          {/* IMP-11: its way out of the product */}
          {ready.kind === 'feature' && session && !seesLess(project) && (
            <RetirementPanel key={`retirement:${ready.id}`} client={client} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} documentId={ready.id} me={session.user.id} retired={ready.retiredAt !== undefined} onMoved={() => void load(true)} />
          )}
          {!seesLess(project) && <PointsOfDocument key={`points:${ready.id}`} client={client} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} documentId={ready.id} />}
          {session && (
            <SpecDocumentEditor
              key={ready.id}
              groupedControls={tab === 'design'}
              orgId={org.orgId}
              projectId={project.id}
              allowed={project.allowed}
              specId={null}
              document={{ id: ready.id, kind: ready.kind, lock: ready.lock, title: ready.title, fileName: ready.kind === 'skill' ? 'SKILL.md' : `${ready.name}.md`, name: ready.name }}
              approvedAt={null}
              part={seesLess(project)}
              user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
              orgSlug={org.slug}
              projectKey={project.key}
              // the room refused: the person's rights changed, or the document was deleted meanwhile (its deletion is
              // not in the project's events for those who may no longer read it), so read the project and the list again
              onRightsChanged={() => {
                onRightsChanged?.()
                void load(true)
              }}
              onUnsent={hold.onUnsent}
            />
          )}
        </div>
      )}
    </>
  )
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={tab} title={title} connections={ready && tab !== 'skills' ? `document:${ready.id}` : null}>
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
