/**
 * A knowledge note in the Specs editor, `/o/:orgSlug/specs/knowledge/:documentId` (KB-3): the note's name, where it
 * lives (a project's knowledge, or the organisation's own), its status for the knowledge search, and its text in SPC-03's
 * editor, written together with comments, suggestions and versions. The editor runs as for a document without its
 * project (`shared`): only the panels and actions that read the document itself show (Comments, Suggestions,
 * History, Download), since an organisation note's project is one nobody sees. A comment mentions the project's
 * members, or for an organisation note the organisation's members (all of whom read it); in what only the person sees (KNW-3) nobody. `allowed` is what the server says the
 * person may do on the document (`specs.knowledge.note`): a project's roles for a project note; read for every member
 * and edit for Owners and Admins for an organisation note.
 *
 * A note the person cannot read (or that does not exist) is WEB-01's not-found page, as the server answers 404. The
 * page reads the note again every minute, on window focus and when the server changes the person's rights, and every
 * 3 seconds while its text is being checked and indexed (Processing), so its status follows. When the note is
 * deleted while open, it says so in place of the editor.
 */
import { useEffect, useRef } from 'react'
import { ArrowLeft, FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { PROJECT_TITLE } from '../../pages/page-headings'
import { Notice } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useShownAs } from '../../shell/was-here'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { navigateShell, useShellHash, useShellSearch } from '../../shell/router'
import { useSpecsTitle } from '../components/page-title'
import { KeyBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PAGE } from '../components/specs-styles'
import { useOpenAtText } from '../editor/open-at-text'
import { useUnsentHold } from '../editor/unsent-hold'
import { useNewScreens } from '../hooks/useNewScreens'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgeFilePath, knowledgePath } from '../paths'
import { SpecsSearchBar } from '../search/SearchBox'
import { specsProblem } from '../specs-errors'
import { StatusBadge } from './FileRow'
import { reasonWords } from './model'
import NoteEditor from './NoteEditor'
import { useKnowledgeNote } from './use-knowledge-note'
// every tab, button and bar of a document
import '../editor/document-parts'
import '../components/project-frame.css'
import '../product-docs/product-document.css'
import './knowledge-note.css'

export default function KnowledgeNotePage({ documentId, client = platform }: { documentId: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const isNew = useNewScreens()
  const heading = usePageHeadingFocus()
  const hold = useUnsentHold()
  const { note, load } = useKnowledgeNote(client, org.orgId, documentId, hold)
  const page = useRef<HTMLDivElement>(null)
  useOpenAtText(page, note.status === 'ready' ? documentId : null)

  const ready = note.status === 'ready' ? note.value : null
  const name = ready ? ready.file.name : note.status === 'ended' ? note.name : null
  const project = ready?.project ?? null
  useSpecsTitle(name, project?.name)
  // KNW-1: a project's note opens beside the tree of its project
  const [search, hash] = [useShellSearch(), useShellHash()]
  const inTree = isNew && ready && project ? `${knowledgeFilePath(org.slug, project.key, ready.file.id)}${search}${hash}` : null
  useEffect(() => {
    if (inTree !== null) navigateShell(inTree, { replace: true })
  }, [inTree])
  useShownAs(name)
  if (note.status === 'notFound') return <NotFoundPage />
  const back = ready && project ? knowledgePath(org.slug, project.key) : settingsPath(org.slug, 'knowledge')
  const reason = ready ? reasonWords(ready.file) : null
  return (
    <div ref={page} className={SPECS_PAGE} data-knowledge-note-page={documentId}>
      <header className="specs-project-header">
        <div className="specs-project-places">
          <nav aria-label={t('specs.knowledge.notePage.back')}>
            <ol>
              <li className="shrink-0">
                <ShellLink href={back} aria-label={project ? t('specs.knowledge.notePage.backProject', { project: project.name }) : undefined} data-knowledge-note-back="">
                  <ArrowLeft aria-hidden className="size-4 rtl:rotate-180" />
                  {t('specs.knowledge.org.title')}
                </ShellLink>
              </li>
              {ready && (
                <li className="project-title-row gap-1.5 text-muted-foreground" data-knowledge-note-scope={project ? 'project' : 'org'}>
                  <span className="sr-only">{t('specs.knowledge.notePage.where')}</span>
                  {project ? <span className="line-clamp-2 min-w-0 wrap-anywhere" {...nameProps(project.name)} title={project.name} /> : t('specs.knowledge.notePage.orgNote')}
                  {project && <KeyBadge projectKey={project.key} />}
                </li>
              )}
            </ol>
          </nav>
        </div>
        <div className="specs-project-heading">
          <div className="project-title-row flex min-w-0 max-w-full flex-wrap items-center gap-2.5">
            <h1 ref={heading} tabIndex={-1} className={`${PROJECT_TITLE} flex items-center gap-2.5`} data-knowledge-note-title="">
              <span className="grid size-10 shrink-0 place-items-center rounded-xl border border-border bg-raised text-accent">
                <FileText aria-hidden className="size-5" />
              </span>
              {name !== null ? <span className="line-clamp-2 min-w-0" title={name}>{name}</span> : note.status === 'loading' ? t('specs.knowledge.notePage.loading') : t('specs.knowledge.note')}
            </h1>
            {ready && (
              <div className="flex flex-wrap items-center gap-1.5 text-label-sm text-muted-foreground">
                {t('specs.knowledge.notePage.search')}
                <StatusBadge file={ready.file} />
              </div>
            )}
          </div>
          <div className="specs-project-actions flex min-w-0 shrink-0 items-center">
            <SpecsSearchBar embedded shortcutBadge />
          </div>
        </div>
      </header>
      {(note.status === 'loading' || inTree !== null) && <SkeletonRows rows={8} label={t('specs.knowledge.notePage.loading')} />}
      {note.status === 'error' && <SpecsProblemNotice problem={specsProblem(note.error)} onRetry={() => void load(false)} />}
      {note.status === 'ended' && (
        <div data-knowledge-note-ended="">
          <Notice tone="info">{t('specs.knowledge.notePage.ended')}</Notice>
        </div>
      )}
      {ready && inTree === null && (
        <div className="product-document flex min-w-0 flex-col gap-4">
          {reason && (
            <p className="text-label-sm text-destructive" data-knowledge-note-reason="">
              {t(reason.key, reason.values)}
            </p>
          )}
          <NoteEditor note={ready} documentId={ready.document.id} onRightsChanged={() => void load(true)} onUnsent={hold.onUnsent} />
        </div>
      )}
    </div>
  )
}
