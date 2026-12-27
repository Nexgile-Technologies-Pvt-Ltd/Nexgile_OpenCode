/**
 * A knowledge note in the Specs editor, `/o/:orgSlug/specs/knowledge/:documentId` (KB-3): the note's name, where it
 * lives (a project's knowledge, or the organisation's own), its status for the knowledge search, and its text in SPC-03's
 * editor, written together with comments, suggestions and versions. The editor runs as for a document without its
 * project (`shared`): only the panels and actions that read the document itself show (Comments, Suggestions,
 * History, Download), since an organisation note's project is one nobody sees. A comment mentions the project's
 * members, or for an organisation note the organisation's members (all of whom read it). `allowed` is what the server says the
 * person may do on the document (`specs.knowledge.note`): a project's roles for a project note; read for every member
 * and edit for Owners and Admins for an organisation note.
 *
 * A note the person cannot read (or that does not exist) is WEB-01's not-found page, as the server answers 404. The
 * page reads the note again every minute, on window focus and when the server changes the person's rights, and every
 * 3 seconds while its text is being checked and indexed (Processing), so its status follows. When the note is
 * deleted while open, it says so in place of the editor.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { ArrowLeft, FileText } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import type { KnowledgeNoteDocument } from '@nexgile/platform-client'
import { PROJECT_TITLE } from '../../pages/page-headings'
import { Notice } from '../../pages/page-parts'
import { settingsPath } from '../../settings/registry'
import { nameProps } from '../../shell/display'
import NotFoundPage from '../../shell/NotFoundPage'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { usePageHeadingFocus } from '../../shell/page-heading'
import { platform } from '../../shell/platform'
import { useSession } from '../../shell/session'
import { useSpecsTitle } from '../components/page-title'
import { KeyBadge, ShellLink, SkeletonRows, SpecsProblemNotice } from '../components/parts'
import { SPECS_PAGE } from '../components/specs-styles'
import { useOpenAtText } from '../editor/open-at-text'
import { SpecDocumentEditor } from '../editor/SpecDocumentEditor'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { knowledgePath } from '../paths'
import { SpecsSearchBar } from '../search/SearchBox'
import { specsProblem } from '../specs-errors'
import { StatusBadge } from './KnowledgePanel'
import { KNOWLEDGE_POLL_MS, reasonWords } from './model'
// every tab, button and bar of a document
import '../editor/document-parts'
import '../components/project-frame.css'
import '../product-docs/product-document.css'
import './knowledge-note.css'

/** How often an open note is read again (its status, and what the person may do). */
const RECHECK_MS = 60_000

type Loaded = { status: 'loading' } | { status: 'ready'; value: KnowledgeNoteDocument } | { status: 'notFound' } | { status: 'ended'; name: string | null } | { status: 'error'; error: unknown }

/** The note's file name for the editor's Download and its fallback link: the name, with `.md` when it has none. */
export function noteFileName(name: string): string {
  return /\.(md|markdown)$/i.test(name) ? name : `${name}.md`
}

export default function KnowledgeNotePage({ documentId, client = platform }: { documentId: string; client?: SpecsClient }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { session } = useSession()
  const heading = usePageHeadingFocus()
  const [note, setNote] = useState<Loaded>({ status: 'loading' })
  const round = useRef(0)
  const shown = useRef<Loaded['status']>('loading')
  shown.current = note.status

  const load = useCallback(
    async (again: boolean) => {
      const mine = ++round.current
      if (!again) setNote({ status: 'loading' })
      try {
        const value = await client.call('specs.knowledge.note', { params: { orgId: org.orgId, documentId } })
        if (mine === round.current) setNote({ status: 'ready', value })
      } catch (error) {
        if (mine !== round.current) return
        const problem = specsProblem(error)
        // read again after the note was open: a 404 now means it was deleted (or the person lost access)
        if (problem.gone) setNote((before) => (again ? { status: 'ended', name: before.status === 'ready' ? before.value.file.name : before.status === 'ended' ? before.name : null } : { status: 'notFound' }))
        // a quiet read that fails otherwise keeps what is shown
        else if (!again) setNote({ status: 'error', error })
      }
    },
    [client, documentId, org.orgId],
  )

  useEffect(() => {
    void load(false)
    const again = () => {
      if (shown.current === 'ready') void load(true)
    }
    const timer = setInterval(again, RECHECK_MS)
    window.addEventListener('focus', again)
    return () => {
      clearInterval(timer)
      window.removeEventListener('focus', again)
    }
  }, [load])

  // while its text is checked and indexed, and until somebody took a secret out of it, the status is read again
  const isOnItsWay = note.status === 'ready' && note.value.file.status !== 'ready'
  useEffect(() => {
    if (!isOnItsWay) return
    const timer = setInterval(() => void load(true), KNOWLEDGE_POLL_MS)
    return () => clearInterval(timer)
  }, [isOnItsWay, load])

  const page = useRef<HTMLDivElement>(null)
  useOpenAtText(page, note.status === 'ready' ? documentId : null)

  const ready = note.status === 'ready' ? note.value : null
  const name = ready ? ready.file.name : note.status === 'ended' ? note.name : null
  const project = ready?.project ?? null
  useSpecsTitle(name, project?.name)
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
      {note.status === 'loading' && <SkeletonRows rows={8} label={t('specs.knowledge.notePage.loading')} />}
      {note.status === 'error' && <SpecsProblemNotice problem={specsProblem(note.error)} onRetry={() => void load(false)} />}
      {note.status === 'ended' && (
        <div data-knowledge-note-ended="">
          <Notice tone="info">{t('specs.knowledge.notePage.ended')}</Notice>
        </div>
      )}
      {ready && session && (
        <div className="product-document flex min-w-0 flex-col gap-4">
          {reason && (
            <p className="text-label-sm text-destructive" data-knowledge-note-reason="">
              {t(reason.key, reason.values)}
            </p>
          )}
          <SpecDocumentEditor
            key={ready.document.id}
            statusHint={ready.file.status === 'ready' ? t('specs.knowledge.notePage.intro') : undefined}
            orgId={org.orgId}
            projectId={ready.document.projectId}
            allowed={ready.allowed}
            specId={null}
            document={{ id: ready.document.id, kind: 'knowledge', lock: ready.document.lock, title: ready.document.title, fileName: noteFileName(ready.file.name) }}
            approvedAt={null}
            user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
            onRightsChanged={() => void load(true)}
            shared
            projectEvents
            mentionPeople={project ? { projectId: project.id, documentId: ready.document.id } : { org: true }}
          />
        </div>
      )}
    </div>
  )
}
