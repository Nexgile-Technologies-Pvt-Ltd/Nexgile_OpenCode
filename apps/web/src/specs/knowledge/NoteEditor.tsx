/** KB-3: a knowledge note in the editor of the documents, for its own page (`KnowledgeNotePage.tsx`) and beside the tree of its project (KNW-1). */
import { useTranslation } from 'react-i18next'
import type { KnowledgeNoteDocument } from '@nexgile/platform-client'
import { useCurrentOrg } from '../../shell/OrgRoute'
import { useSession } from '../../shell/session'
import type { DocumentBar } from '../editor/DocumentPageBar'
import { SpecDocumentEditor } from '../editor/SpecDocumentEditor'
// every tab, button and bar of a document
import '../editor/document-parts'

/** The note's file name for the editor's Download and its fallback link: the name, with `.md` when it has none. */
export function noteFileName(name: string): string {
  return /\.(md|markdown)$/i.test(name) ? name : `${name}.md`
}

/**
 * The note in the editor. `bar`: what the page of a document says of it (KNW-1); without it the page has a header of its own.
 * `openedIn`: the project whose home remembers that it was opened, which is not always the one that holds it: the organisation's own
 * pages and those that only the person sees are kept elsewhere.
 * `name`: what the file is called now, where the page knows it: somebody may have renamed it since the note was read.
 */
export default function NoteEditor({ note, name, documentId, onRightsChanged, onUnsent, bar, openedIn }: { note: KnowledgeNoteDocument; name?: string; documentId: string; onRightsChanged(): void; onUnsent(unsent: boolean): void; bar?: DocumentBar; openedIn?: string }) {
  const { t } = useTranslation()
  const org = useCurrentOrg()
  const { session } = useSession()
  if (!session) return null
  const { document, file, project, allowed } = note
  return (
    <SpecDocumentEditor
      key={document.id}
      statusHint={file.status === 'ready' ? t('specs.knowledge.notePage.intro') : undefined}
      orgId={org.orgId}
      projectId={document.projectId}
      allowed={allowed}
      specId={null}
      document={{ id: document.id, kind: 'knowledge', lock: document.lock, title: name ?? document.title, fileName: noteFileName(name ?? file.name) }}
      approvedAt={null}
      user={{ id: session.user.id, name: session.user.displayName ?? session.user.email ?? '' }}
      onRightsChanged={onRightsChanged}
      onUnsent={onUnsent}
      shared
      projectEvents
      // KNW-3: nobody else reads what only the person sees, so nobody can be mentioned there
      {...(file.private ? {} : { mentionPeople: project ? { projectId: project.id, documentId } : { org: true as const } })}
      {...(bar ? { bar } : {})}
      {...(openedIn ? { openedIn } : {})}
    />
  )
}
