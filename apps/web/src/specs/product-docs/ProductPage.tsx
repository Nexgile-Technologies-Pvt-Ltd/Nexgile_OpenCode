/**
 * A project's product and steering documents, `/o/:orgSlug/specs/:projectKey/product` (SPC-08 step 9): two lists,
 * Product documents and Steering, each document with its file name, inclusion and the characters it adds to a chat;
 * the characters every chat gets from the `always` documents; "Set up product documents" while the project has none
 * (the starter set: three steering and four product documents) and "New document" for people allowed `spec.create`;
 * EDT-6's **Download as one file** (the product documents, then the steering documents, with a table of contents).
 * The list is read again when SPC-02's project event stream says something changed, and every minute.
 *
 * A failure reading the list (the database down: 503 `unavailable`) shows `specs.project.errors.unavailable` with
 * Retry; a failed starter set leaves the list as it was and says why. The starter set takes no idempotency key: a
 * second call creates only what is missing (nothing), so a repeated click or Retry is safe.
 */
import { formatNumber } from '../../format'
import { useCallback, useEffect, useRef, useState, type ReactElement } from 'react'
import { useTranslation } from 'react-i18next'
import type { ProjectDocumentSummary, SpecProjectDetail } from '@nexgile/platform-client'
import { reachesChatsUnnamed, STEERING_FILE_MAX_CHARS } from '@nexgile/spec-model/project-docs'
import { relativeTime } from '../../cloud/agents/relative-time'
import { PrimaryButton, SecondaryButton } from '../../pages/page-parts'
import { serverNow } from '../../server-clock'
import { usePeriodicRefresh } from '../../settings/components/use-periodic-refresh'
import { nameProps } from '../../shell/display'
import type { CurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell } from '../../shell/router'
import { ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import type { OwnInBar } from '../components/FrameBar'
import { ProjectFrame } from '../components/ProjectFrame'
import { Boxes, Plus } from 'lucide-react'
import { ProjectEmpty } from '../components/ProjectEmpty'
import { SPECS_PANEL } from '../components/SpecsScreen'
import { useNewScreens } from '../hooks/useNewScreens'
import { useProjectEvents, type SpecsClient } from '../hooks/useSpecsProject'
import { WithProject } from '../pages/ProjectHomePage'
import { projectDocPath } from '../paths'
import { projectAllows, seesLess } from '../permissions'
import { DocumentFileButton } from '../doc-files'
import { CombinedDownloadButton } from '../repo/CombinedDownload'
import { specsProblem, type SpecsProblem } from '../specs-errors'
import { GoalsLink } from '../goals/GoalsLink'
import { useVariantChoice } from '../variants/VariantChoice'
import { NewProjectDocDialog } from './NewProjectDocDialog'

/** How often an open Product page reads its list again when no event came. */
export const PRODUCT_REFRESH_MS = 60_000

export const INCLUSION_KEYS: Record<ProjectDocumentSummary['frontMatter']['inclusion'], string> = {
  always: 'specs.productDocs.frontMatter.inclusion.always',
  fileMatch: 'specs.productDocs.frontMatter.inclusion.fileMatch',
  manual: 'specs.productDocs.frontMatter.inclusion.manual',
  auto: 'specs.productDocs.frontMatter.inclusion.auto',
}

/** The characters every chat gets: the `always` documents' bodies, each as the desktop cuts it. */
export function alwaysChars(docs: readonly Pick<ProjectDocumentSummary, 'promptChars' | 'frontMatter'>[]): number {
  return docs.reduce((sum, doc) => sum + (doc.frontMatter.inclusion === 'always' ? charsSent(doc) : 0), 0)
}

/** What a chat gets of one document: a longer `always` or `fileMatch` one is cut (its page says so too). */
export function charsSent(doc: Pick<ProjectDocumentSummary, 'promptChars' | 'frontMatter'>): number {
  return reachesChatsUnnamed(doc.frontMatter.inclusion) ? Math.min(doc.promptChars, STEERING_FILE_MAX_CHARS) : doc.promptChars
}

type ListState = { status: 'loading' } | { status: 'ready'; items: ProjectDocumentSummary[]; error: unknown } | { status: 'error'; error: unknown }

export interface ProductListsProps {
  orgSlug: string
  projectKey: string
  state: ListState
  now: number
  mayCreate: boolean
  settingUp: boolean
  setUpProblem: SpecsProblem | null
  onSetUp(): void
  onNew(): void
  onRetry(): void
  /** EDT-6's **Download as one file** beside "New document" while the project has documents. */
  download?: ReactElement | null
}

/** The page's body, apart from the requests (unit tests render it with `react-dom/server`). */
export function ProductLists({ orgSlug, projectKey, state, now, mayCreate, settingUp, setUpProblem, onSetUp, onNew, onRetry, download }: ProductListsProps) {
  const { t, i18n } = useTranslation()
  const newScreens = useNewScreens()
  const locale = i18n.language || 'en'
  if (state.status === 'loading') return <SkeletonRows rows={6} label={t('specs.productDocs.page.loading')} />
  if (state.status === 'error') return <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />
  const items = state.items
  const total = alwaysChars(items)
  if (items.length === 0) {
    return (
      <ProjectEmpty icon={Boxes} data-product-empty="">
        <h2 className="text-label-lg font-semibold">{t('specs.productDocs.page.emptyTitle')}</h2>
        <p className="text-label-sm text-foreground/70">{mayCreate ? t('specs.productDocs.page.emptyCreate') : t('specs.productDocs.page.emptyReadOnly')}</p>
        {mayCreate && (
          <div className="flex flex-wrap justify-center gap-2">
            <PrimaryButton onClick={onSetUp} disabled={settingUp} aria-disabled={settingUp} data-set-up-product-docs="">
              {settingUp ? t('specs.productDocs.page.settingUp') : t('specs.productDocs.page.setUp')}
            </PrimaryButton>
            <SecondaryButton onClick={onNew} disabled={settingUp} data-new-project-doc="">{t('specs.productDocs.page.newDocument')}</SecondaryButton>
          </div>
        )}
        <SpecsProblemNotice problem={setUpProblem} onRetry={setUpProblem?.retryable ? onSetUp : undefined} retrying={settingUp} />
      </ProjectEmpty>
    )
  }
  const cell = 'px-3 py-2 align-top max-md:block max-md:px-0 max-md:py-0.5'
  const head = 'px-3 py-2 text-left text-label-sm font-medium text-foreground/70'
  const list = (kind: ProjectDocumentSummary['kind']) => {
    const docs = items.filter((doc) => doc.kind === kind)
    const id = `product-docs-${kind}`
    return (
      <section aria-labelledby={id} className={`flex min-w-0 flex-col gap-2 ${newScreens ? '' : `${SPECS_PANEL} p-4 sm:p-5`}`} data-product-section={kind}>
        <div className={newScreens ? 'flex min-w-0 flex-wrap items-baseline gap-x-3' : 'contents'}>
          <h2 id={id} className="text-label-lg font-semibold">{t(kind === 'product' ? 'specs.productDocs.page.productTitle' : 'specs.productDocs.page.steeringTitle')}</h2>
          <p className="text-label-sm text-foreground/70">{t(kind === 'product' ? 'specs.productDocs.page.productHint' : 'specs.productDocs.page.steeringHint')}</p>
        </div>
        {docs.length === 0 ? (
          <>
            <p className="text-label-sm text-foreground/70">{t('specs.productDocs.page.noneOfKind')}</p>
            {/* steering files that came from the repository leave the product documents to write */}
            {kind === 'product' && mayCreate && (
              <div className="flex flex-col items-start gap-2">
                <SecondaryButton onClick={onSetUp} disabled={settingUp} aria-describedby={`${id}-set-up`} data-set-up-product-docs="">
                  {settingUp ? t('specs.productDocs.page.settingUp') : t('specs.productDocs.page.setUp')}
                </SecondaryButton>
                <p id={`${id}-set-up`} className="text-label-sm text-foreground/70">{t('specs.productDocs.page.setUpRest')}</p>
                <SpecsProblemNotice problem={setUpProblem} onRetry={setUpProblem?.retryable ? onSetUp : undefined} retrying={settingUp} />
              </div>
            )}
          </>
        ) : (
          <table className="spec-list-table w-full border-collapse text-label-sm max-md:block" data-product-list={kind}>
            <caption className="sr-only">{t(kind === 'product' ? 'specs.productDocs.page.productTitle' : 'specs.productDocs.page.steeringTitle')}</caption>
            <thead className="max-md:sr-only">
              <tr>
                <th scope="col" className={head}>{t('specs.productDocs.page.columnTitle')}</th>
                <th scope="col" className={head}>{t('specs.productDocs.document.file')}</th>
                <th scope="col" className={head}>{t('specs.productDocs.frontMatter.inclusion.label')}</th>
                <th scope="col" className={head}>{t('specs.productDocs.page.columnChars')}</th>
                <th scope="col" className={head}>{t('specs.productDocs.page.columnUpdated')}</th>
              </tr>
            </thead>
            <tbody className="max-md:block">
              {docs.map((doc) => (
                <tr key={doc.id} className="border-t border-border max-md:mb-2 max-md:block max-md:rounded-md max-md:border max-md:p-3" data-product-doc={doc.name}>
                  <th scope="row" className={`${cell} text-left font-medium`}>
                    <ShellLink href={projectDocPath(orgSlug, projectKey, doc.name)} className="break-words underline-offset-2 hover:underline" data-product-doc-link="">
                      <span {...nameProps(doc.title, 120)} />
                    </ShellLink>
                  </th>
                  <td className={`${cell} font-mono`}>{`${doc.name}.md`}</td>
                  <td className={cell} data-inclusion={doc.frontMatter.inclusion}>
                    <span className="md:hidden">{t('specs.productDocs.frontMatter.inclusion.label')}: </span>
                    {t(INCLUSION_KEYS[doc.frontMatter.inclusion])}
                  </td>
                  <td className={cell}>
                    <span className="md:hidden">{t('specs.productDocs.page.columnChars')}: </span>
                    {charsSent(doc) < doc.promptChars
                      ? t('specs.productDocs.page.charsCut', { sent: formatNumber(charsSent(doc), { locale }), chars: formatNumber(doc.promptChars, { locale }) })
                      : formatNumber(doc.promptChars, { locale })}
                  </td>
                  <td className={`${cell} text-foreground/70`}>
                    <span className="md:hidden">{t('specs.productDocs.page.columnUpdated')}: </span>
                    <time dateTime={doc.updatedAt}>{relativeTime(doc.updatedAt, now, locale) ?? ''}</time>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </section>
    )
  }
  const always = <p className="text-label-sm" data-always-chars={total}>{t('specs.productDocs.page.alwaysChars', { count: total, chars: formatNumber(total, { locale }) })}</p>
  return (
    <div className="flex flex-col gap-6" data-product-lists="">
      {!newScreens && (
        <div className="flex flex-wrap items-center justify-between gap-3">
          {always}
          <div className="flex flex-wrap items-start gap-2">
            {download}
            {mayCreate && <PrimaryButton onClick={onNew} data-new-project-doc="">{t('specs.productDocs.page.newDocument')}</PrimaryButton>}
          </div>
        </div>
      )}
      {list('product')}
      {list('steering')}
      {newScreens && (
        <div className="flex flex-wrap items-center justify-between gap-3 border-t border-border pt-4">
          {always}
          {download}
        </div>
      )}
      {state.error !== null && <SpecsProblemNotice problem={specsProblem(state.error)} onRetry={onRetry} />}
    </div>
  )
}

function ProductView({ org, project, client }: { org: CurrentOrg; project: SpecProjectDetail; client: SpecsClient }) {
  const { t } = useTranslation()
  const [state, setState] = useState<ListState>({ status: 'loading' })
  const [settingUp, setSettingUp] = useState(false)
  const [setUpProblem, setSetUpProblem] = useState<SpecsProblem | null>(null)
  const [creating, setCreating] = useState(false)
  const variant = useVariantChoice(org.orgId, seesLess(project) ? null : project.id, { client })
  const round = useRef(0)
  const mounted = useRef(true)
  const starting = useRef(false)
  const mayCreate = projectAllows(project, 'spec.create')

  const load = useCallback(
    async (quiet: boolean) => {
      const mine = ++round.current
      if (!quiet) setState({ status: 'loading' })
      try {
        const list = await client.call('specs.projectDocs.list', { params: { orgId: org.orgId, projectId: project.id }, query: {} })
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
  usePeriodicRefresh(() => void load(true), PRODUCT_REFRESH_MS)

  async function setUp() {
    if (starting.current) return
    starting.current = true
    setSettingUp(true)
    setSetUpProblem(null)
    try {
      await client.call('specs.projectDocs.starterSet', { params: { orgId: org.orgId, projectId: project.id } })
      if (mounted.current) await load(true)
    } catch (error) {
      if (mounted.current) setSetUpProblem(specsProblem(error))
    } finally {
      starting.current = false
      if (mounted.current) setSettingUp(false)
    }
  }

  const own: OwnInBar = {
    fact: t('specs.productDocs.page.fact'),
    // a project without a document has the button in its empty place
    action: mayCreate && state.status === 'ready' && state.items.length > 0 && { id: 'new', label: t('specs.productDocs.page.newDocument'), icon: Plus, data: { 'data-new-project-doc': '' }, onSelect: () => setCreating(true) },
  }
  return (
    <ProjectFrame orgSlug={org.slug} project={project} current="product" title={t('specs.productDocs.page.title')} own={own}>
      {!seesLess(project) && <GoalsLink client={client} orgId={org.orgId} orgSlug={org.slug} projectId={project.id} projectKey={project.key} />}
      <ProductLists
        orgSlug={org.slug}
        projectKey={project.key}
        state={state}
        now={serverNow()}
        mayCreate={mayCreate}
        settingUp={settingUp}
        setUpProblem={setUpProblem}
        onSetUp={() => void setUp()}
        onNew={() => setCreating(true)}
        onRetry={() => void load(false)}
        // SGN-10: a guest has each document as a file, from its own page
        download={seesLess(project) ? null : (
          <div className="flex flex-wrap items-start gap-2">
            {variant.field}
            <CombinedDownloadButton orgId={org.orgId} projectId={project.id} projectKey={project.key} module="product" variant={variant.codes} />
            <DocumentFileButton orgId={org.orgId} target={{ of: 'page', projectId: project.id, modules: ['product'], variant: variant.codes }} />
          </div>
        )}
      />
      {creating && (
        <NewProjectDocDialog
          orgId={org.orgId}
          projectId={project.id}
          client={client}
          onClose={() => setCreating(false)}
          onCreated={(doc) => {
            setCreating(false)
            navigateShell(projectDocPath(org.slug, project.key, doc.name))
          }}
        />
      )}
    </ProjectFrame>
  )
}

export default function ProductPage({ projectKey, client = platform }: { projectKey: string; client?: SpecsClient }) {
  return <WithProject projectKey={projectKey} client={client} render={(org, project) => <ProductView key={`${org.orgId}:${project.id}`} org={org} project={project} client={client} />} />
}
