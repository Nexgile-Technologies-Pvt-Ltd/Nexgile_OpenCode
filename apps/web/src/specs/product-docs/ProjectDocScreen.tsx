/**
 * The page of a feature, a design, a product or steering page and a skill (PGE-5): the same frame, bar and four tabs
 * as the page of a spec (`editor/SpecPage.tsx`), so that people learn one page. What only one kind has stands
 *
 * - in the line of facts under the name (`FeatureFacts`, `ProjectDocFacts`), which opens on a press,
 * - in the menu of the page: rename, delete, move to a folder, retire a feature,
 * - beside the text: the code of a design and what a skill needs under Connections, the way of a feature out of the product under History.
 *
 * A design that nobody wrote yet is a place (DGN-5, `feature-designs/DesignPlaceView.tsx`): what belongs there, and how to begin.
 *
 * Where a spec has its phases, this page has the way back to its list. Beside a skill the tree lists the skills, beside everything else
 * it is the tree of the specification.
 */
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignPlace, FeatureRetirement, ProjectDocumentSummary, SkillSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { formatRelative } from '../../format'
import { nameProps } from '../../shell/display'
import { useSetFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { navigateShell, useWayFromHere } from '../../shell/router'
import { useSession } from '../../shell/session'
import { AgentWritesNote } from '../agent/chat/AgentWorks'
import { ItemActions } from '../components/ItemActions'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { ProjectFrame, ProjectNotes } from '../components/ProjectFrame'
import { SPECS_LINK_ACTION } from '../components/specs-styles'
import { ConnectedHere } from '../connections/ConnectedHere'
import { useConnectionsAction } from '../connections/useConnectionsAction'
import { DocumentTree } from '../contents/DocumentTree'
import { PartPlace } from '../contents/PartPlace'
import { SCOPE_KEYS } from '../design-docs/links-model'
import { CopyLinkEntry } from '../editor/CopyLinkEntry'
import { TABS_WITHOUT_DOCUMENT } from '../editor/document-frame'
import { AlertsToCome } from '../editor/DocumentAlerts'
import { DocumentFrame, InFrame } from '../editor/DocumentFrame'
import { DocumentName, isSameName } from '../editor/DocumentName'
import { DocumentPageBar, type DocumentBar } from '../editor/DocumentPageBar'
import { PlaceLine } from '../editor/PhaseLine'
import { PanelBoundary } from '../editor/SidePanel'
import { SpecDocumentEditor, type EditorParts } from '../editor/SpecDocumentEditor'
import { FeatureActions } from '../features/FeatureActions'
import { FeatureFacts } from '../features/FeatureFacts'
import { DesignPlaceView } from '../feature-designs/DesignPlaceView'
import { useFirstWords } from '../feature-designs/use-first-words'
import { useQuietRead, type ReadState } from '../feature-rules/useQuietRead'
import { forgetRecentHref } from '../home/recent'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WorkItemFromText } from '../items/WorkItemFromText'
import { featurePath } from '../paths'
import { seesLess } from '../permissions'
import { RetirementPanel } from '../retirement/RetirementPanel'
import { SkillActions } from '../skills/SkillActions'
import { areaOf, SKILL_AREA_KEYS } from '../skills/skill-list'
import { SkillTree } from '../skills/SkillTree'
import { specsProblem } from '../specs-errors'
import { ProjectDocFacts } from './ProjectDocFacts'
import { LIST_PATH, PROJECT_DOC_KIND_KEYS, projectDocFile, TAB_PATH, type ProjectDocTab } from './project-doc'
import '../editor/DocumentLoading'

const LIST_KEYS: Record<ProjectDocTab, string> = { product: 'specs.project.tabs.product', design: 'specs.tree.designs', skills: 'specs.project.tabs.skills', features: 'specs.project.tabs.features' }

export interface ProjectDocScreenProps {
  org: CurrentOrg
  project: SpecProjectDetail
  client: SpecsClient
  tab: ProjectDocTab
  /** What the page read of the document (`ProjectDocPage`). */
  doc: { status: 'loading' } | { status: 'ready'; value: ProjectDocumentSummary } | { status: 'place'; value: DesignPlace } | { status: 'error'; error: unknown }
  onReload(quiet: boolean): Promise<void>
  /** The first word was written at the place of a design: this is its page now. */
  onMade(made: ProjectDocumentSummary): void
  onRightsChanged?: () => void
  onUnsent(unsent: boolean): void
}

export function ProjectDocScreen({ org, project, client, tab, doc, onReload, onMade, onRightsChanged, onUnsent }: ProjectDocScreenProps) {
  const leadOn = useWayFromHere()
  const { t, i18n } = useTranslation()
  const { session } = useSession()
  const part = seesLess(project)
  const isInDepth = useSetFlag('specs.full_depth', org.orgId)
  const ready = doc.status === 'ready' ? doc.value : null
  const empty = doc.status === 'place' ? doc.value : null
  const owner = session ? `${session.user.id}.${org.orgId}` : null
  const featureId = empty?.featureId ?? ready?.design?.featureId ?? null
  const first = useFirstWords(owner, isInDepth && !part ? featureId : null, empty)
  // words that are not saved: in the field, or in the editor
  const [isFieldUnsent, setFieldUnsent] = useState(false)
  const [isTextUnsent, setTextUnsent] = useState(false)
  useEffect(() => onUnsent(isFieldUnsent || isTextUnsent), [isFieldUnsent, isTextUnsent, onUnsent])
  const [firstHeading, setFirstHeading] = useState<string | null>(null)
  const isNameInText = ready !== null && firstHeading !== null && isSameName(firstHeading, ready.title)
  const [retirement, setRetirement] = useState<FeatureRetirement | null>(null)

  // the tree beside a skill and what the page says of it are of one answer
  const skills = useSkills(client, org.orgId, tab === 'skills' ? project.id : null)
  const skill = (skills.state.status === 'ready' && ready && skills.state.value.items.find(({ id }) => id === ready.id)) || null

  // who works on a part of the project is told nothing of the rest of it; a skill is connected to nothing
  const connectedTo = !ready || part || ready.kind === 'skill' ? null : (`document:${ready.id}` as const)
  const connections = useConnectionsAction(connectedTo)
  const kindWords = ready && kindOf(ready, skill, t)
  const bar: DocumentBar = {
    title: ready?.title ?? empty?.featureTitle ?? '',
    state: empty ? { label: t('specs.frame.state.notWritten'), tone: 'neutral' } : ready?.retiredAt === undefined ? undefined : { label: t('specs.frame.state.retired'), tone: 'neutral' },
    fact: ready && t('specs.frame.fact', { document: t(PROJECT_DOC_KIND_KEYS[ready.kind]), when: formatRelative(ready.updatedAt, undefined, { locale: i18n.language || 'en' }) }),
    actions: [connections],
  }
  const goTo = (name: string) => navigateShell(TAB_PATH[tab](org.slug, project.key, name), { replace: true })
  const afterRename = (name: string | null) => (ready && name !== null && name !== ready.name ? goTo(name) : void onReload(true))
  const afterDelete = () => {
    if (session) forgetRecentHref({ userId: session.user.id, orgId: org.orgId, projectId: project.id }, window.location.pathname)
    leadOn(LIST_PATH[tab](org.slug, project.key), { isGone: true })
  }
  const place = { client, orgId: org.orgId, orgSlug: org.slug, project }
  const title = ready?.title ?? empty?.featureTitle

  return (
    <ProjectFrame orgSlug={org.slug} project={project} current={tab} title={title !== undefined ? <span {...nameProps(title, 200)} /> : t('specs.productDocs.document.loading')} whole>
      <DocumentFrame
        label={title ?? t('specs.productDocs.document.loading')}
        tree={tab === 'skills' ? <SkillTree {...place} state={skills.state} onRetry={() => void skills.reload(false)} currentId={ready?.id ?? null} /> : <DocumentTree {...place} />}
        treeOf={tab === 'skills' ? 'skills' : 'requirements'}
        {...(empty ? { tabsWithWords: TABS_WITHOUT_DOCUMENT } : {})}
      >
        <InFrame part="phases"><PlaceLine list={{ name: t(LIST_KEYS[tab]), href: LIST_PATH[tab](org.slug, project.key) }} kind={kindWords} /></InFrame>
        {/* a document brings the bar itself, with the people who are in it */}
        {!ready && <InFrame part="bar"><DocumentPageBar bar={bar} /></InFrame>}
        {doc.status === 'loading' && <><SkeletonRows rows={8} label={t('specs.productDocs.document.loading')} /><AlertsToCome /></>}
        {doc.status === 'error' && <SpecsProblemNotice problem={specsProblem(doc.error)} onRetry={() => void onReload(false)} comesBack={() => onReload(true)} />}
        {empty && (
          <>
            <CopyLinkEntry />
            <InFrame part="about">
              <section className="side-section" aria-labelledby="document-about">
                <h2 id="document-about">{t('specs.frame.aboutDocument')}</h2>
                <dl className="side-facts">
                  <div>
                    <dt>{t('specs.frame.facts.label.feature')}</dt>
                    <dd><ShellLink href={featurePath(org.slug, project.key, empty.featureName)} className={SPECS_LINK_ACTION}>{empty.featureTitle}</ShellLink></dd>
                  </div>
                </dl>
              </section>
              <ProjectNotes orgSlug={org.slug} project={project} />
            </InFrame>
          </>
        )}
        {/* it stays where it is in the page while the page is made, so that who writes keeps the field */}
        {session && owner !== null && featureId !== null && (empty !== null || first.isWriting) && (
          <DesignPlaceView
            key={featureId}
            {...place}
            owner={owner}
            featureId={featureId}
            place={first.place}
            isWriting={first.isWriting}
            onWrite={first.write}
            isMade={ready !== null}
            editor={first.editor}
            onBegun={(answer) => onMade(answer.document)}
            onDone={first.done}
            onUnsent={setFieldUnsent}
            onRefused={first.setRefused}
            onDrafting={() => onReload(true)}
          />
        )}
        {ready && (
          <>
            <CopyLinkEntry />
            {!part && ready.kind === 'skill' && skill && <SkillActions {...place} skill={skill} onRenamed={afterRename} onDeleted={afterDelete} onChanged={() => void skills.reload(true)} />}
            {!part && ready.kind === 'feature' && <FeatureActions {...place} feature={ready} onRenamed={afterRename} onDeleted={afterDelete} />}
            {!part && (tab === 'product' || tab === 'design') && (
              <ItemActions
                client={client}
                orgId={org.orgId}
                project={project}
                item={{ of: 'document', id: ready.id, title: ready.title, name: ready.name, locked: ready.lock !== 'none' }}
                onRenamed={afterRename}
                onDeleted={afterDelete}
              />
            )}
            <InFrame part="connected" isLazy>
              {connectedTo && <PanelBoundary id="connected" fallback={<p className="text-label-sm text-destructive">{t('specs.editor.sidePanel.failed')}</p>}><ConnectedHere key={connectedTo} org={org} project={project} client={client} of={connectedTo} /></PanelBoundary>}
            </InFrame>
            <InFrame part="about">
              <section className="side-section" aria-labelledby="document-about">
                <h2 id="document-about">{t('specs.frame.aboutDocument')}</h2>
                <dl className="side-facts">
                  <div>
                    <dt>{t('specs.productDocs.document.kind')}</dt>
                    <dd>{t(PROJECT_DOC_KIND_KEYS[ready.kind])}</dd>
                  </div>
                  <div>
                    <dt>{t('specs.productDocs.document.file')}</dt>
                    <dd className="font-mono wrap-anywhere">{projectDocFile(ready)}</dd>
                  </div>
                </dl>
              </section>
              {/* DOC-7: its folder, in the menu */}
              {(tab === 'product' || tab === 'design') && <PartPlace {...place} part={{ kind: 'document', id: ready.id }} />}
              <ProjectNotes orgSlug={org.slug} project={project} />
            </InFrame>
            {/* IMP-11: its way out of the product */}
            {ready.kind === 'feature' && session && !part && (
              <InFrame part="steps">
                <RetirementPanel
                  client={client}
                  orgId={org.orgId}
                  orgSlug={org.slug}
                  projectId={project.id}
                  projectKey={project.key}
                  documentId={ready.id}
                  me={session.user.id}
                  retired={ready.retiredAt !== undefined}
                  onMoved={() => void onReload(true)}
                  onRead={setRetirement}
                />
              </InFrame>
            )}
            {!part && ready.kind === 'feature' && isInDepth && <WorkItemFromText org={org} project={project} client={client} spec={null} documentId={ready.id} />}
            <div data-project-doc={ready.name} data-project-doc-kind={ready.kind} hidden={first.isCovered}>
              <DocumentName title={ready.title} isInText={isNameInText} />
              {session && (
                <SpecDocumentEditor
                  key={ready.id}
                  orgId={org.orgId}
                  projectId={project.id}
                  orgSlug={org.slug}
                  projectKey={project.key}
                  allowed={project.allowed}
                  specId={null}
                  document={{ id: ready.id, kind: ready.kind, lock: ready.lock, title: ready.title, fileName: ready.kind === 'skill' ? 'SKILL.md' : `${ready.name}.md`, name: ready.name }}
                  approvedAt={null}
                  part={part}
                  user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
                  // the room refused: the person's rights changed, or the document was deleted meanwhile (its deletion is
                  // not in the project's events for those who may no longer read it), so read the project and the list again
                  onRightsChanged={() => {
                    onRightsChanged?.()
                    void onReload(true)
                  }}
                  onUnsent={setTextUnsent}
                  bar={bar}
                  above={first.isWriting ? (parts) => <GivesEditor {...parts} onEditor={first.setEditor} /> : undefined}
                  onFirstHeading={setFirstHeading}
                  underTitle={
                    part
                      ? undefined
                      : {
                          isInText: isNameInText,
                          children: (
                            <>
                              <AgentWritesNote orgId={place.orgId} projectId={project.id} documentId={ready.id} />
                              {ready.kind === 'feature' ? <FeatureFacts client={client} org={org} project={project} document={ready} retirement={retirement} /> : <ProjectDocFacts {...place} document={ready} skill={skill} isSkillRead={skills.state.status !== 'loading'} />}
                            </>
                          ),
                        }
                  }
                />
              )}
            </div>
          </>
        )}
      </DocumentFrame>
    </ProjectFrame>
  )
}

/** Tells the page of the editor once it has the text, so that the first words go into it. */
function GivesEditor({ ctx, ready, onEditor }: EditorParts & { onEditor(editor: EditorParts['ctx']['editor'] | null): void }) {
  const editor = ready ? ctx.editor : null
  useEffect(() => {
    onEditor(editor)
    return () => onEditor(null)
  }, [editor, onEditor])
  return null
}

/** What kind of its list it is: a service or a decision, a steering page, a skill for tests. A feature is a feature. */
function kindOf(doc: ProjectDocumentSummary, skill: SkillSummary | null, t: (key: string) => string): string | null {
  if (doc.design) return t(SCOPE_KEYS[doc.design.scope])
  if (doc.kind === 'skill') return skill && t(SKILL_AREA_KEYS[areaOf(skill)])
  return doc.kind === 'feature' ? null : t(PROJECT_DOC_KIND_KEYS[doc.kind])
}

/** The skills of a project; `projectId` null: they are not read. */
function useSkills(client: SpecsClient, orgId: string, projectId: string | null): { state: ReadState<{ items: SkillSummary[] }>; reload(quiet: boolean): Promise<void> } {
  const read = useCallback(async () => (projectId === null ? { items: [] } : client.call('specs.skills.list', { params: { orgId, projectId } })), [client, orgId, projectId])
  return useQuietRead(read, orgId, projectId)
}
