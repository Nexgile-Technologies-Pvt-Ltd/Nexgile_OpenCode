/**
 * The documents of a project in which agents search (docs/agents/knowledge.md, "Documents of a package"): a person drops their files, sees
 * what was read of them, says which agents may search there, and tries a question. Each press is saved by itself and can be taken back.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen } from 'lucide-react'
import { classOfDocument } from '@nexgile/agent-spec/classes'
import { PACKAGE_LIMITS, type PackageDocument } from '@nexgile/agent-spec/schema'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { formatNumber } from '../../format'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch, useWayFromHere } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SCROLLS } from '../changes/parts'
import type { DraftKeeper } from '../code/kept-drafts'
import { ClassMark } from '../content-rules/ClassMark'
import { EditNotes, EditTools } from '../edit/EditNotes'
import { useEditing, type Editing } from '../edit/use-editing'
import { EmptyState } from '../EmptyState'
import { useGap } from '../gaps'
import type { StudioClient } from '../home-store'
import { CARD, PAGE_STACK, SECTION_TITLE } from '../layout'
import { studioProjectPath } from '../paths'
import { useNameInTitle } from '../project/title'
import type { ProjectViewProps } from '../project/views'
import { AddDocuments } from './AddDocuments'
import { AskThem } from './AskThem'
import { DocumentPage } from './DocumentPage'
import { stateOf } from './facts'
import { FactsPage } from './FactsPage'
import { HowCompared } from './HowCompared'
import type { FactsPlace } from './LookUp'
import { documentsOf } from './shelf'
import { WhoAsks } from './WhoAsks'

type Props = ProjectViewProps & { client?: StudioClient; keeper?: DraftKeeper }

export default function DocumentsView(props: Props) {
  return props.mayEdit ? <ForEditors {...props} /> : <Shown projectId={props.project.id} files={props.files} model={props.read.package.model} editing={null} client={props.client ?? platform} />
}

function ForEditors({ project, version, files, findings, onReload, history, client = platform, keeper }: Props) {
  const editing = useEditing({ client, project, version, files, findings, onReload, history, keeper })
  return <Shown projectId={project.id} files={editing.files} model={editing.model} editing={editing} client={client} />
}

function Shown({ projectId, files, model, editing, client }: { projectId: string; files: PackageFiles; model: PackageModel; editing: Editing | null; client: StudioClient }) {
  const leadOn = useWayFromHere()
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const hasMeaning = useGap('kbs', org.orgId)
  const hasClasses = useGap('saf', org.orgId)
  const query = new URLSearchParams(useShellSearch())
  const open = query.get('document')
  const facts = query.get('facts')
  const documents = useMemo(() => documentsOf(model), [model])
  const shown = open === null ? undefined : documents.find(({ id }) => id === open)
  const hrefOf = (document: string | null) => studioProjectPath(org.slug, projectId, 'documents', { document })
  useNameInTitle(shown?.title ?? null)
  const notes = editing && <EditNotes editing={editing} projectId={projectId} onOpenStep={(step) => navigateShell(studioProjectPath(org.slug, projectId, 'picture', { step }))} />
  /** `facts=all`, or only what waits of one document. */
  const factsHref = (place: FactsPlace, of: string | null = facts) => studioProjectPath(org.slug, projectId, 'documents', { facts: of ?? 'all', ...place })
  if (facts !== null && documents.length > 0) {
    return (
      <FactsPage
        projectId={projectId} files={files} model={model} editing={editing} notes={notes} only={documents.some(({ id }) => id === facts) ? facts : null} place={{ thing: query.get('thing') ?? '', to: query.get('to') ?? '' }}
        listHref={hrefOf(null)} hrefOf={(place) => factsHref(place)} documentHref={hrefOf}
      />
    )
  }
  if (shown) return <DocumentPage key={shown.id} document={shown} hasClasses={hasClasses} editing={editing} notes={notes} factsHref={factsHref({}, shown.id)} factsCount={model.facts[shown.id]?.facts.length ?? 0} listHref={hrefOf(null)} codeHref={(file) => studioProjectPath(org.slug, projectId, 'code', { file })} onGone={() => leadOn(hrefOf(null))} />
  return (
    <div className={SCROLLS} data-keeps-place="page" data-documents={documents.length} data-ready="">
      <div className={PAGE_STACK}>
        <div className="flex min-w-0 flex-wrap items-start gap-x-4 gap-y-2">
          <div className="flex min-w-0 flex-1 basis-72 flex-col gap-1">
            <h2 tabIndex={-1} className="text-title font-semibold outline-none">{t('studio.documents.title')}</h2>
            <p className="text-secondary">{t('studio.documents.about')}</p>
          </div>
          {editing && <EditTools editing={editing} />}
        </div>
        {notes}
        {open !== null && <p role="alert" className="wrap-anywhere" data-document-missing="">{t('studio.documents.missing', { document: open })}</p>}
        {editing && <AddDocuments client={client} projectId={projectId} editing={editing} room={PACKAGE_LIMITS.documents - documents.length} />}
        {documents.length === 0 && !editing && <EmptyState inset={false} icon={BookOpen} data-no-documents=""><p className="max-w-md text-label text-secondary">{t('studio.documents.noneToRead')}</p></EmptyState>}
        {documents.length > 0 && (
          <>
            <AskThem documents={documents} hrefOf={hrefOf} />
            <FactsCard model={model} href={factsHref({})} mayEdit={editing !== null} />
            <WhoAsks asking="search" projectId={projectId} files={files} model={model} editing={editing} />
            {hasMeaning && <HowCompared model={model} editing={editing} />}
            <DocumentList documents={documents} hasClasses={hasClasses} hrefOf={hrefOf} />
          </>
        )}
      </div>
    </div>
  )
}

function DocumentList({ documents, hasClasses, hrefOf }: { documents: readonly PackageDocument[]; hasClasses: boolean; hrefOf(id: string): string }) {
  const { t } = useTranslation()
  const classes = useMemo(() => new Map(documents.map((one) => [one.id, hasClasses || one.class !== undefined ? classOfDocument(one) : null])), [documents, hasClasses])
  return (
    <section aria-labelledby="studio-documents-list" className="flex min-w-0 flex-col gap-2">
      <h3 id="studio-documents-list" className={SECTION_TITLE}>{t('studio.documents.list', { count: documents.length, number: formatNumber(documents.length) })}</h3>
      <ul role="list" className="grid min-w-0 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {documents.map((document) => (
          <li key={document.id} className="relative flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-raised p-4 shadow-lift-1 hover:border-accent focus-within:border-accent" data-document={document.id}>
            <h4 className="font-semibold"><ShellLink href={hrefOf(document.id)} className="text-label text-accent after:absolute after:inset-0 after:rounded-xl"><span dir="auto" className="wrap-anywhere">{document.title}</span></ShellLink></h4>
            {classes.get(document.id) && <p><ClassMark of={classes.get(document.id)!} /></p>}
            <p className="text-label-sm text-secondary wrap-anywhere"><Facts document={document} /></p>
          </li>
        ))}
      </ul>
    </section>
  )
}

/** Where a document comes from, and how long it is. */
export function Facts({ document: { source, body } }: { document: PackageDocument }): ReactNode {
  const { t } = useTranslation()
  const long = t('studio.documents.chars', { count: body.length, number: formatNumber(body.length) })
  return source === undefined ? long : <><bdi>{source}</bdi> · {long}</>
}

/** What the documents say about the things of the company, and what of it waits for a person. */
function FactsCard({ model, href, mayEdit }: { model: PackageModel; href: string; mayEdit: boolean }) {
  const { t } = useTranslation()
  const { graph, waiting, gone, same } = useMemo(() => stateOf(model), [model])
  const open = waiting.reduce((sum, { drafts, wrong }) => sum + drafts.length + wrong.length, 0) + gone.length + graph.contradictions.length + same.length
  if (graph.facts.length + open === 0 && !mayEdit) return null
  return (
    <section aria-labelledby="studio-documents-facts" className={CARD} data-facts-card={graph.facts.length} data-facts-open={open}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id="studio-documents-facts" className={SECTION_TITLE}>{t('studio.facts.title')}</h3>
        <p className="text-label-sm text-secondary">{t('studio.facts.card')}</p>
      </div>
      {graph.facts.length > 0 && <p className="text-label-sm">{t('studio.facts.known', { count: graph.facts.length, number: formatNumber(graph.facts.length) })}</p>}
      {open > 0 && <p className="text-label-sm font-medium">{t('studio.facts.open', { count: open, number: formatNumber(open) })}</p>}
      <ShellLink href={href} className={`${LINK} w-fit`} data-to-facts="">{t(graph.facts.length + open === 0 ? 'studio.facts.begin' : 'studio.facts.show')}</ShellLink>
    </section>
  )
}
