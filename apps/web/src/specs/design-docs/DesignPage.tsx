/**
 * The project's system design documents, `/o/:orgSlug/specs/:projectKey/design` (SPC-09 step 9), behind the map of
 * the system (MAP-2, `design-map/MapPage.tsx`): grouped by scope
 * (overview, service, module, then each of the project's own categories that has documents, and those whose category
 * was deleted: DOC-3), each with its export path, its code link counts (found, missing, not checked) and when its
 * links were last checked; **Show links** lists a document's links as the Links tab does (an unsafe address is text).
 * DOC-3 adds the **decision log** (decision documents in date order, with their status) and **Components and models**
 * (the project's registry by name, each a link to its page, a name defined twice marked). DSI-3 lists the systems of
 * others in **Integrations**, each with who uses it and the questions its sheet leaves open. People who can create specs
 * get **New design document**; everyone gets EDT-6's **Download as one file** (every system design document in this
 * order, with a table of contents). RPO-1: links that are missing here and may be in another repository get a note
 * (MissingHereNote.tsx). RPO-8: **New code** lists what came to the repositories and no document links, by folder
 * (NewCodeSection.tsx). RPO-13: while no automation compares those documents with the code, one line offers to turn it on
 * (DriftOfferLine). DBR-1.2: under them, how an imported database differs from the project's repositories
 * (DatabaseComparison.tsx). DBR-4: a link to **Uses**, what uses a table or a routine in the code. Read again on the
 * project's events.
 */
import { LoadingStatus, WaitsBeside } from '../../shell/LoadingState'
import { SpecsIcon } from '../components/SpecsIcon'
import { memo, useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import type { DesignComponentEntry, DesignDocumentSummary, DocumentLinkList, MissingHere, SpecProjectDetail } from '@nexgile/platform-client'
import { designBlockNameKey } from '@nexgile/spec-model/design-blocks'
import { formatDateTime, formatDay } from '../../format'
import { PrimaryButton, SECONDARY_BUTTON_CLASS, SecondaryButton } from '../../pages/page-parts'
import { nameProps } from '../../shell/display'
import { useFlag } from '../../shell/flags'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { useWayFromHere } from '../../shell/router'
import { useFilling } from '../components/filling-list'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { FileCode2, FileSearch, FileText, Palette, Plus, Table2 } from 'lucide-react'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { DatabasePanel } from '../database/DatabaseComparison'
import { PlaceAfterRequirement } from '../help/PlaceAfterRequirement'
import { useAskAgent } from '../help/useAskAgent'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/WithProject'
import { codeUsesPath, configTablesPath, designComponentPath, designDocPath, unusedCodePath } from '../paths'
import { onPartsOnly, projectAllows, seesLess } from '../permissions'
import { DocumentFileButton } from '../doc-files'
import { useDriftOffer } from '../automations/drift-offer'
import { CombinedDownloadButton } from '../repo/CombinedDownload'
import { MapPage } from '../design-map/MapPage'
import { PartMap } from '../design-map/PartMap'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { UploadedCodePanel } from '../uploads/UploadedCode'
import { useVariantChoice } from '../variants/VariantChoice'
import { CodeCoveragePanel } from './CodeCoveragePanel'
import { INTEGRATION_LABEL_KEYS } from './integration-model'
import { BLOCK_KIND_KEYS, SCOPE_KEYS } from './links-model'
import { useProjectEventsOf } from './links-store'
import { backlinkPath, LinkAddress, linkStatusText } from './LinksPanel'
import { linkCodeOf, linkCounts } from './links-model'
import { MissingHereNote } from './MissingHereNote'
import { NewCodeSection } from './NewCodeSection'
import { NewDesignDocDialog } from './NewDesignDocDialog'
import { listsIntegrations, loadRegistry, useDesignRegistry, useRegistryProblem } from './registry-store'
import { UsedBy } from './UsedBy'
import { compareNames } from '../by-name'

type ListState = { status: 'loading' } | { status: 'ready'; items: DesignDocumentSummary[]; missingHere: MissingHere | null } | { status: 'error'; error: unknown }

/** Of each list that many rows are drawn in the first moment (BIG-1): together they fill a tall window. */
const ROWS_AT_ONCE = 20

/** The fixed scopes, each listed even without documents. */
const FIXED_SCOPES = ['overview', 'service', 'module'] as const

/** DOC-3: the documents of the project's categories, a group per category (by name), then those whose category is gone. */
export function categoryGroups(items: readonly DesignDocumentSummary[]): Array<{ id: string | null; name: string | null; docs: DesignDocumentSummary[] }> {
  const groups = new Map<string | null, { id: string | null; name: string | null; docs: DesignDocumentSummary[] }>()
  for (const d of items) {
    if (d.scope !== 'category') continue
    const id = d.categoryId
    const group = groups.get(id) ?? { id, name: d.categoryName, docs: [] }
    group.docs.push(d)
    groups.set(id, group)
  }
  return [...groups.values()].sort((a, b) => (a.id === null ? 1 : b.id === null ? -1 : compareNames(a.name, b.name)))
}

export function DesignLists({ orgSlug, projectKey, orgId, items, client }: { orgSlug: string; projectKey: string; orgId: string; items: DesignDocumentSummary[]; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const group = (id: string, title: string, docs: DesignDocumentSummary[], attrs: Record<string, string>) => (
    <DesignGroup key={id} id={id} title={title} docs={docs} attrs={attrs} orgSlug={orgSlug} projectKey={projectKey} orgId={orgId} client={client} />
  )
  // MAP-4: a project may have features without having a design of one
  const ofFeatures = items.filter(d => d.scope === 'feature')
  return (
    <div className="grid min-w-0 grid-cols-1 gap-4 lg:grid-cols-2">
      {FIXED_SCOPES.map(scope => group(scope, t(SCOPE_KEYS[scope]), items.filter(d => d.scope === scope), { 'data-design-scope': scope }))}
      {ofFeatures.length > 0 && group('feature', t('specs.designMap.tree.features'), ofFeatures, { 'data-design-scope': 'feature' })}
      {categoryGroups(items).map(g => group(`category-${g.id ?? 'none'}`, g.id === null ? t('specs.designDocs.page.noCategory') : (g.name ?? ''), g.docs, { 'data-design-scope': 'category', 'data-design-category-group': g.name ?? '' }))}
      <DecisionLog orgSlug={orgSlug} projectKey={projectKey} items={items.filter(d => d.scope === 'decision')} />
    </div>
  )
}

interface DesignGroupProps {
  id: string
  title: string
  docs: DesignDocumentSummary[]
  attrs: Record<string, string>
  orgSlug: string
  projectKey: string
  orgId: string
  client: Pick<SpecsClient, 'call'>
}

function DesignGroup({ id, title, docs, attrs, orgSlug, projectKey, orgId, client }: DesignGroupProps) {
  const { t } = useTranslation()
  const drawn = useFilling(docs.length, ROWS_AT_ONCE)
  return (
    <section aria-labelledby={`design-scope-${id}`} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} {...attrs}>
      <h2 id={`design-scope-${id}`} className="break-words text-label-lg font-semibold">{title}</h2>
      {docs.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.designDocs.page.noneInScope')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {docs.slice(0, drawn).map(doc => (
            <DesignRow key={doc.id} orgSlug={orgSlug} projectKey={projectKey} orgId={orgId} doc={doc} client={client} />
          ))}
        </ul>
      )}
    </section>
  )
}

/** DOC-3: the project's decisions in date order (the service's), each with its status and date. */
export function DecisionLog({ orgSlug, projectKey, items }: { orgSlug: string; projectKey: string; items: DesignDocumentSummary[] }) {
  const { t } = useTranslation()
  const drawn = useFilling(items.length, ROWS_AT_ONCE)
  return (
    <section aria-labelledby="design-decision-log" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-design-scope="decision">
      <h2 id="design-decision-log" className="text-label-lg font-semibold">{t('specs.designDocs.page.decisionLog')}</h2>
      {items.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.designDocs.page.noDecisions')}</p>
      ) : (
        <ol className="flex flex-col divide-y divide-border rounded-md border border-border" data-decision-log="">
          {items.slice(0, drawn).map(doc => (
            <li key={doc.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3" data-decision={doc.name}>
              <span className="text-label-sm tabular-nums text-foreground/70" data-decision-date={doc.decision?.date ?? ''}>
                {doc.decision?.date ? formatDay(doc.decision.date) : t('specs.designDocs.page.noDate')}
              </span>
              <ShellLink href={designDocPath(orgSlug, projectKey, doc.name)} className="min-w-0 break-words text-label font-medium underline-offset-2 hover:underline">
                <span {...nameProps(doc.title, 200)} />
              </ShellLink>
              {doc.decision?.status && (
                <span className="rounded bg-foreground/10 px-1.5 text-label-sm" data-decision-status="">
                  {doc.decision.status}
                </span>
              )}
            </li>
          ))}
        </ol>
      )}
    </section>
  )
}

/** The registry's blocks by name (in any case), in the service's order. */
function byName(entries: readonly DesignComponentEntry[] | null): DesignComponentEntry[][] {
  const names = new Map<string, DesignComponentEntry[]>()
  for (const e of entries ?? []) {
    const key = designBlockNameKey(e.name)
    names.set(key, [...(names.get(key) ?? []), e])
  }
  return [...names.values()]
}

/** DOC-3: the registry by name (the service's order), each name once with where it is defined. */
export function ComponentList({ orgSlug, projectKey, entries, problem = null, onRetry }: { orgSlug: string; projectKey: string; entries: readonly DesignComponentEntry[] | null; problem?: SpecsProblem | null; onRetry?(): void }) {
  const { t } = useTranslation()
  const names = byName(entries)
  const drawn = useFilling(names.length, ROWS_AT_ONCE)
  return (
    <section aria-labelledby="design-components" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-design-components="">
      <h2 id="design-components" className="text-label-lg font-semibold">{t('specs.designDocs.page.components')}</h2>
      {entries === null && problem !== null ? (
        <SpecsProblemNotice problem={problem} onRetry={onRetry} />
      ) : entries === null ? (
        <SkeletonRows rows={2} label={t('specs.designDocs.component.loading')} />
      ) : names.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.designDocs.page.noComponents')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {names.slice(0, drawn).map(list => {
            const first = list[0]!
            return (
              <li key={first.name} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 p-3" data-design-component={first.name}>
                <ShellLink href={designComponentPath(orgSlug, projectKey, first.name)} className="min-w-0 break-words text-label font-medium underline-offset-2 hover:underline">
                  {first.name}
                </ShellLink>
                <span className="text-label-sm text-foreground/70">{t(BLOCK_KIND_KEYS[first.kind])}</span>
                <span className="min-w-0 break-words text-label-sm text-foreground/70">{t('specs.designDocs.page.definedIn', { title: first.documentTitle })}</span>
                {list.length > 1 && (
                  <span className="text-label-sm font-medium" data-design-component-duplicate="">
                    {t('specs.designDocs.page.definedTimes', { count: list.length })}
                  </span>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

/**
 * DSI-3: the sheets of outside systems, by name: where each is written, the components that depend on it, and the
 * questions it leaves open, by their short names. Open questions are marked in words, never by a colour alone.
 */
export function IntegrationList({ orgSlug, projectKey, entries }: { orgSlug: string; projectKey: string; entries: readonly DesignComponentEntry[] | null }) {
  const { t } = useTranslation()
  const names = byName(entries)
  return (
    <section aria-labelledby="design-integrations" className={`${SPECS_PANEL} flex min-w-0 flex-col gap-2 p-4 sm:p-5`} data-design-integrations={entries === null ? '' : names.length}>
      <h2 id="design-integrations" className="text-label-lg font-semibold">{t('specs.designDocs.page.integrations')}</h2>
      <p className="max-w-3xl text-label-sm text-muted-foreground">{t('specs.designDocs.page.integrationsIntro')}</p>
      {entries === null ? (
        <SkeletonRows rows={2} label={t('specs.designDocs.component.loading')} />
      ) : names.length === 0 ? (
        <p className="text-label-sm text-foreground/70">{t('specs.designDocs.page.noIntegrations')}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-border rounded-md border border-border">
          {names.map(list => {
            const first = list[0]!
            const missing = first.missing.map(key => t(INTEGRATION_LABEL_KEYS[key]))
            return (
              <li key={first.name} className="flex flex-col gap-1 p-3" data-design-integration={first.name}>
                <div className="flex flex-wrap items-baseline gap-x-3 gap-y-1">
                  <ShellLink href={designComponentPath(orgSlug, projectKey, first.name)} className="min-w-0 break-words text-label font-medium underline-offset-2 hover:underline">
                    {first.name}
                  </ShellLink>
                  <span className="min-w-0 break-words text-label-sm text-foreground/70">{t('specs.designDocs.page.definedIn', { title: first.documentTitle })}</span>
                  {list.length > 1 && (
                    <span className="text-label-sm font-medium" data-design-component-duplicate="">
                      {t('specs.designDocs.page.definedTimes', { count: list.length })}
                    </span>
                  )}
                </div>
                <UsedBy orgSlug={orgSlug} projectKey={projectKey} names={first.usedBy} />
                {missing.length > 0 ? (
                  <p className="break-words text-label-sm font-medium" data-design-integration-missing={missing.length}>
                    {t('specs.designDocs.page.integrationMissing', { count: missing.length, names: missing.join(', ') })}
                  </p>
                ) : (
                  <p className="text-label-sm text-foreground/70" data-design-integration-missing="0">{t('specs.designDocs.page.integrationComplete')}</p>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

const DesignRow = memo(function DesignRow({ orgSlug, projectKey, orgId, doc, client }: { orgSlug: string; projectKey: string; orgId: string; doc: DesignDocumentSummary; client: Pick<SpecsClient, 'call'> }) {
  const { t } = useTranslation()
  const [links, setLinks] = useState<{ status: 'closed' } | { status: 'loading' } | { status: 'ready'; list: DocumentLinkList } | { status: 'error'; error: unknown }>({ status: 'closed' })
  const toggle = async () => {
    if (links.status !== 'closed') return setLinks({ status: 'closed' })
    setLinks({ status: 'loading' })
    try {
      setLinks({ status: 'ready', list: await client.call('specs.designDocs.links', { params: { orgId, documentId: doc.id } }) })
    } catch (error) {
      setLinks({ status: 'error', error })
    }
  }
  const c = doc.links
  return (
    <li className="flex flex-col gap-1 p-3" data-design-doc={doc.name}>
      <ShellLink href={designDocPath(orgSlug, projectKey, doc.name)} className="text-label font-medium underline-offset-2 hover:underline" data-design-doc-link="">
        <span {...nameProps(doc.title, 200)} />
      </ShellLink>
      <span className="break-all font-mono text-label-sm text-foreground/70">{doc.exportPath}</span>
      {doc.release && <span className="text-label-sm wrap-anywhere" data-design-doc-release={doc.release.id}>{t(doc.release.deleted ? 'specs.designDocs.release.aboutDeleted' : 'specs.designDocs.release.about', { release: doc.release.name })}</span>}
      <span className="text-label-sm" data-design-doc-counts={`${c.ok}/${c.missing}/${c.unchecked}`}>
        {linkCounts(t, c)}
      </span>
      <span className="text-label-sm text-foreground/70">{doc.checkedAt ? t('specs.designDocs.check.lastChecked', { when: formatDateTime(doc.checkedAt) }) : t('specs.designDocs.check.never')}</span>
      {c.code + c.document + c.external > 0 && (
        <SecondaryButton className="self-start" aria-expanded={links.status !== 'closed'} onClick={() => void toggle()} data-design-doc-show-links="">
          {links.status === 'closed' ? t('specs.designDocs.page.showLinks') : t('specs.designDocs.page.hideLinks')}
        </SecondaryButton>
      )}
      {links.status === 'loading' && <LoadingStatus aria-busy="true">{t('specs.designDocs.links.loading')}</LoadingStatus>}
      {links.status === 'error' && <p className="text-label-sm" role="alert">{t(specsProblem(links.error).key)}</p>}
      {links.status === 'ready' && (
        <ul className="flex flex-col gap-1 pl-2" data-design-doc-links="">
          {links.list.items.map(l => (
            <li key={l.id} className="flex flex-wrap items-baseline gap-2" data-link-row={l.status}>
              <LinkAddress link={l} pathOf={d => backlinkPath(orgSlug, projectKey, d)} />
              {l.kind === 'code' && <span className="text-label-sm text-foreground/70">{linkStatusText(t, l, linkCodeOf(links.list))}</span>}
            </li>
          ))}
        </ul>
      )}
    </li>
  )
})

/** MAP-2: the page begins with the map of the system, and the documents are its view Text. */
function DesignView(props: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  // DGN-4: who has a role on a part of the project sees where their features live, and nothing else of the design
  if (onPartsOnly(props.project)) return <PartMap {...props} />
  return <MapPage {...props} documents={<div className="flex min-w-0 flex-col gap-4"><DesignContents {...props} /></div>} />
}

function DesignContents({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const leadOn = useWayFromHere()
  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [creating, setCreating] = useState(false)
  // SGN-10: a guest has the documents, and each as a file; what is read from the code and the database, and one file of all, is for members
  const documentsOnly = seesLess(project)
  const variant = useVariantChoice(org.orgId, documentsOnly ? null : project.id, { client })
  const round = useRef(0)
  const mayCreate = projectAllows(project, 'spec.create')
  const hasDocuments = state.status === 'ready' && state.items.length > 0
  const usesOn = useFlag('cloud.code_graph', org.orgId)
  const configTablesOn = useFlag('specs.config_tables', org.orgId)
  const unusedCodeOn = useFlag('specs.unused_code', org.orgId)
  const recoveryOn = useFlag('specs.recovery_runs', org.orgId)
  const releasesOn = useFlag('specs.code_releases', org.orgId)
  const syncOn = useFlag('specs.repo_sync', org.orgId)
  const registry = useDesignRegistry(org.orgId, documentsOnly ? null : project.id, client)
  const registryProblem = useRegistryProblem(project.id)
  const integrations = registry?.filter(e => e.kind === 'integration') ?? null

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const list = await client.call('specs.designDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: {} })
        if (mine === round.current) setState({ status: 'ready', items: list.items, missingHere: list.missingHere ?? null })
      } catch (error) {
        if (mine !== round.current) return
        if (quiet && specsProblem(error).retryable) return
        setState({ status: 'error', error })
      }
    },
    [client, org.orgId, project.id],
  )
  useEffect(() => {
    void load(false)
  }, [load])
  const ask = useAskAgent(org, project, client)
  const isBare = state.status === 'ready' && state.items.length === 0
  const driftSource = useMemo(() => (documentsOnly ? null : { client, orgId: org.orgId, projectId: project.id }), [client, documentsOnly, org.orgId, project.id])
  const drift = useDriftOffer(driftSource)
  useEffect(() => () => drift.store?.leave('page'), [drift.store])
  useProjectEventsOf(org.orgId, project.id, () => true, () => void load(true))

  return (
    <>
      {/* the home and the list Code and documents ask, for both checks at once (DFT-6) */}
      {isBare ? (
        <PlaceAfterRequirement
          place="design"
          org={org}
          project={project}
          client={client}
          ways={[
            mayCreate && ask && { label: t('specs.help.empty.designs.draft'), onPress: () => ask('design') },
            mayCreate && ask && { label: t('specs.help.empty.designs.fromCode'), onPress: () => ask('designFromCode') },
            mayCreate && { label: t('specs.help.empty.designs.write'), onPress: () => setCreating(true), data: { 'data-new-design-doc': '' } },
          ]}
        />
      ) : <section aria-labelledby="design-documents-title" className={`${SPECS_PANEL} min-w-0`}>
        <header className="flex flex-wrap items-start justify-between gap-3 px-4 py-3 sm:items-center sm:px-5 sm:py-4">
          <div className="flex min-w-0 items-start gap-3">
            <SpecsIcon><Palette className="size-5" /></SpecsIcon>
            <div className="min-w-0">
              <h2 id="design-documents-title" className="text-xl font-semibold tracking-tight">{t('specs.search.groups.documents')}</h2>
              <p className="mt-1 max-w-3xl text-label-sm text-muted-foreground">{t('specs.designDocs.page.intro')}</p>
            </div>
          </div>
          {/* with three buttons they go into the next line */}
          {state.status === 'loading' && <WaitsBeside />}
          {(hasDocuments || mayCreate) && (
            <div className="flex flex-wrap items-start gap-2 [&_button]:min-h-10">
              {hasDocuments && variant.field}
              {hasDocuments && !documentsOnly && <CombinedDownloadButton orgId={org.orgId} projectId={project.id} projectKey={project.key} module="design" variant={variant.codes} />}
              {hasDocuments && !documentsOnly && <DocumentFileButton orgId={org.orgId} target={{ of: 'page', projectId: project.id, modules: ['design'], variant: variant.codes }} />}
              {mayCreate && (
                <PrimaryButton className="gap-2" onClick={() => setCreating(true)} data-new-design-doc="">
                  <Plus aria-hidden="true" className="size-4 shrink-0" />
                  {t('specs.designDocs.page.new')}
                </PrimaryButton>
              )}
            </div>
          )}
        </header>
        <div className="border-t border-border p-4 sm:px-5">
          {state.status === 'loading' && <SkeletonRows rows={6} label={t('specs.designDocs.page.loading')} />}
          {state.status === 'error' && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={() => void load(false)} />}
          {state.status === 'ready' &&
            (state.items.length === 0 ? (
              <div className="flex flex-col items-center gap-2 px-3 py-5 text-center sm:py-7" data-design-docs="0">
                <FileText aria-hidden="true" className="size-5 text-muted-foreground" />
                <p className="text-label-sm text-muted-foreground">{t('specs.designDocs.page.none')}</p>
              </div>
            ) : (
              <DesignLists orgSlug={org.slug} projectKey={project.key} orgId={org.orgId} items={state.items} client={client} />
            ))}
        </div>
      </section>}
      {!documentsOnly && (
        <>
          <MissingHereNote
            orgId={org.orgId}
            projectId={project.id}
            missing={state.status === 'ready' ? state.missingHere : null}
            maySuggest={syncOn && projectAllows(project, 'document.suggest')}
            client={client}
            onChecked={() => void load(true)}
          />
          <NewCodeSection
            orgId={org.orgId}
            orgSlug={org.slug}
            projectId={project.id}
            projectKey={project.key}
            rights={{ create: mayCreate, link: projectAllows(project, 'document.suggest'), leaveOut: projectAllows(project, 'document.edit'), notices: projectAllows(project, 'project.manage') }}
            documents={state.status === 'ready' ? state.items : []}
            client={client}
          />
          {hasDocuments && <ComponentList orgSlug={org.slug} projectKey={project.key} entries={registry?.filter(e => e.kind !== 'integration') ?? null} problem={registryProblem === null ? null : specsProblem(registryProblem)} onRetry={() => void loadRegistry(client, org.orgId, project.id)} />}
          {listsIntegrations(project.id) && (hasDocuments || !!integrations?.length) && <IntegrationList orgSlug={org.slug} projectKey={project.key} entries={integrations} />}
          <div className="grid gap-4 empty:hidden" style={{ gridTemplateColumns: 'repeat(auto-fit, minmax(min(19rem, 100%), 1fr))' }}>
            {usesOn && (
              <DesignTool
                id="design-uses" icon={FileCode2} href={codeUsesPath(org.slug, project.key)}
                title={t('specs.codeUses.link.title')} description={t('specs.codeUses.link.intro')} action={t('specs.codeUses.link.open')}
              />
            )}
            {configTablesOn && (
              <DesignTool
                id="design-config-tables" icon={Table2} href={configTablesPath(org.slug, project.key)}
                title={t('specs.configTables.link.title')} description={t('specs.configTables.link.intro')} action={t('specs.configTables.link.open')}
              />
            )}
            {unusedCodeOn && (
              <DesignTool
                id="design-unused-code" icon={FileSearch} href={unusedCodePath(org.slug, project.key)}
                title={t('specs.unusedCode.link.title')} description={t('specs.unusedCode.link.intro')} action={t('specs.unusedCode.link.open')}
              />
            )}
          </div>
          <UploadedCodePanel orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} client={client} />
          <DatabasePanel orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} client={client} />
          <CodeCoveragePanel orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} canManage={projectAllows(project, 'repositories.manage')} recoveryOn={recoveryOn} releasesOn={releasesOn} client={client} />
        </>
      )}
      {creating && (
        <NewDesignDocDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          isGuest={project.guest === true}
          onClose={() => setCreating(false)}
          onCreated={doc => {
            setCreating(false)
            leadOn(designDocPath(org.slug, project.key, doc.name))
          }}
        />
      )}
    </>
  )
}

export default function DesignPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <DesignView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}

function DesignTool({ id, icon: Icon, title, description, href, action }: {
  id: string
  icon: typeof FileCode2
  title: string
  description: string
  href: string
  action: string
}) {
  return (
    <section aria-labelledby={id} className={`${SPECS_PANEL} flex min-w-0 flex-col gap-3 p-4`} {...{ [`data-${id}`]: '' }}>
      <Icon aria-hidden className="size-9 rounded-lg bg-accent-tint p-2 text-accent" />
      <div className="flex min-w-0 grow flex-col gap-1">
        <h2 id={id} className="text-label-lg font-semibold">{title}</h2>
        <p className="text-label-sm text-foreground/70">{description}</p>
      </div>
      <ShellLink href={href} className={`${SECONDARY_BUTTON_CLASS} min-h-9 w-fit shrink-0 !px-3 text-label-sm no-underline`}>{action}</ShellLink>
    </section>
  )
}
