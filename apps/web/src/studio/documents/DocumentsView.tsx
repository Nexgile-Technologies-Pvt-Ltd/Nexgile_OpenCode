/**
 * The documents of a project in which agents search (docs/agents/knowledge.md, "Documents of a package"): a person drops their files, sees
 * what was read of them, says which agents may search there, and tries a question. Each press is saved by itself and can be taken back.
 */
import { useMemo, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { BookOpen } from 'lucide-react'
import { PACKAGE_LIMITS, type PackageDocument } from '@nexgile/agent-spec/schema'
import type { PackageFiles, PackageModel } from '@nexgile/agent-spec/files'
import { formatNumber } from '../../format'
import { SettingsSwitch } from '../../settings/components/SettingsSwitch'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { platform } from '../../shell/platform'
import { navigateShell, useShellSearch } from '../../shell/router'
import { ShellLink } from '../../shell/ShellLink'
import { LINK, SCROLLS } from '../changes/parts'
import type { DraftKeeper } from '../code/kept-drafts'
import { EditNotes, EditTools } from '../edit/EditNotes'
import { today } from '../edit/new-things'
import { useEditing, type Editing } from '../edit/use-editing'
import { EmptyState } from '../EmptyState'
import type { StudioClient } from '../home-store'
import { CARD, PAGE_STACK, SECTION_TITLE } from '../layout'
import { studioProjectPath } from '../paths'
import { useNameInTitle } from '../project/title'
import type { ProjectViewProps } from '../project/views'
import { AddDocuments } from './AddDocuments'
import { AskThem } from './AskThem'
import { DocumentPage } from './DocumentPage'
import { documentsOf, letSearch, searchersOf, searchesOf, stopSearch } from './shelf'

type Props = ProjectViewProps & { client?: StudioClient; keeper?: DraftKeeper }

export default function DocumentsView(props: Props) {
  return props.mayEdit ? <ForEditors {...props} /> : <Shown projectId={props.project.id} files={props.files} model={props.read.package.model} editing={null} client={props.client ?? platform} />
}

function ForEditors({ project, version, files, findings, onReload, history, client = platform, keeper }: Props) {
  const editing = useEditing({ client, project, version, files, findings, onReload, history, keeper })
  return <Shown projectId={project.id} files={editing.files} model={editing.model} editing={editing} client={client} />
}

function Shown({ projectId, files, model, editing, client }: { projectId: string; files: PackageFiles; model: PackageModel; editing: Editing | null; client: StudioClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const open = new URLSearchParams(useShellSearch()).get('document')
  const documents = useMemo(() => documentsOf(model), [model])
  const shown = open === null ? undefined : documents.find(({ id }) => id === open)
  const hrefOf = (document: string | null) => studioProjectPath(org.slug, projectId, 'documents', { document })
  useNameInTitle(shown?.title ?? null)
  const notes = editing && <EditNotes editing={editing} projectId={projectId} onOpenStep={(step) => navigateShell(studioProjectPath(org.slug, projectId, 'picture', { step }))} />
  if (shown) return <DocumentPage key={shown.id} document={shown} editing={editing} notes={notes} listHref={hrefOf(null)} codeHref={(file) => studioProjectPath(org.slug, projectId, 'code', { file })} onGone={() => navigateShell(hrefOf(null))} />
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
            <WhoSearches projectId={projectId} files={files} model={model} editing={editing} />
            <DocumentList documents={documents} hrefOf={hrefOf} />
          </>
        )}
      </div>
    </div>
  )
}

function DocumentList({ documents, hrefOf }: { documents: readonly PackageDocument[]; hrefOf(id: string): string }) {
  const { t } = useTranslation()
  return (
    <section aria-labelledby="studio-documents-list" className="flex min-w-0 flex-col gap-2">
      <h3 id="studio-documents-list" className={SECTION_TITLE}>{t('studio.documents.list', { count: documents.length, number: formatNumber(documents.length) })}</h3>
      <ul role="list" className="grid min-w-0 gap-3 lg:grid-cols-2 2xl:grid-cols-3">
        {documents.map((document) => (
          <li key={document.id} className="relative flex min-w-0 flex-col gap-1 rounded-xl border border-border bg-raised p-4 shadow-lift-1 hover:border-accent focus-within:border-accent" data-document={document.id}>
            <h4 className="font-semibold"><ShellLink href={hrefOf(document.id)} className="text-label text-accent after:absolute after:inset-0 after:rounded-xl"><span dir="auto" className="wrap-anywhere">{document.title}</span></ShellLink></h4>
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

/** Which agents search in the documents. Without one, nobody uses them. */
function WhoSearches({ projectId, files, model, editing }: { projectId: string; files: PackageFiles; model: PackageModel; editing: Editing | null }) {
  const { t } = useTranslation()
  const searchers = useMemo(() => searchersOf(files, model), [files, model])
  const org = useCurrentOrg()
  const reads = searchesOf(model)
  const turn = (id: string, searches: boolean) => {
    const { agent } = searchers.find((one) => one.agent.id === id)!
    if (searches) editing!.run(letSearch(t, files, model, agent, today()), t('studio.documents.did.searches', { agent: agent.title }))
    else editing!.run(stopSearch(model, agent), t('studio.documents.did.stopped', { agent: agent.title }))
  }
  return (
    <section aria-labelledby="studio-documents-who" className={CARD} data-who-searches={searchers.filter(({ searches }) => searches === 'yes').length}>
      <div className="flex min-w-0 flex-col gap-1">
        <h3 id="studio-documents-who" className={SECTION_TITLE}>{t('studio.documents.who.title')}</h3>
        <p className="text-label-sm text-secondary">{t(searchers.length === 0 ? 'studio.documents.who.noAgents' : searchers.every(({ searches }) => searches !== 'yes') ? 'studio.documents.who.nobody' : 'studio.documents.who.about')}</p>
      </div>
      {searchers.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col divide-y divide-border">
          {searchers.map(({ agent, searches }) => (
            <li key={agent.id} className="flex min-w-0 items-center gap-3 py-2" data-searcher={agent.id} data-searches={searches}>
              <label htmlFor={`searches-${agent.id}`} className="flex min-w-0 flex-1 flex-col">
                <span dir="auto" className="font-medium wrap-anywhere">{agent.title}</span>
                {searches === 'not_allowed' && <span className="text-label-sm text-destructive">{t('studio.documents.who.notAllowed')}</span>}
              </label>
              {editing
                ? <SettingsSwitch id={`searches-${agent.id}`} checked={searches === 'yes'} disabled={editing.isLocked} onChange={({ target }) => turn(agent.id, target.checked)} />
                : <span className="text-label-sm text-secondary">{t(searches === 'yes' ? 'studio.documents.who.yes' : 'studio.documents.who.no')}</span>}
            </li>
          ))}
        </ul>
      )}
      {searchers.some(({ searches }) => searches !== 'no') && reads.every(({ state }) => state !== 'approved') && (
        <p className="text-label-sm text-secondary" data-search-draft="">
          {t('studio.documents.who.draft')} <ShellLink href={studioProjectPath(org.slug, projectId, 'map', { entry: `read/${reads[0]!.id}` })} className={LINK}>{t('studio.documents.who.toMap')}</ShellLink>
        </p>
      )}
    </section>
  )
}
