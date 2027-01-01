/**
 * DOC-7: where a spec or a product, steering or system design document stands in the specification, above its page: the folders it is
 * in, each a link to that part of the index, its number, and the part before and after it. A part in no folder says so; a project
 * without folders, and an address where folders cannot be read, show nothing.
 *
 * Beside the tree of a document's frame (PGE-2) nothing of it is drawn: the tree shows the folder and the parts around. Its menu says to
 * which folder the part belongs, and moves it to another one.
 */
import { useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, FolderInput, ListTree } from 'lucide-react'
import type { ContentsEntry, SpecProjectDetail } from '@nexgile/platform-client'
import { apart, nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import { useInDocumentMenu } from '../editor/document-menu'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { contentsPath } from '../paths'
import { projectAllows } from '../permissions'
import { FolderDialog, MoveDialog } from './FolderDialogs'
import { contentsKey, folderPath, neighbours, partHref, pathNames, type PartRow } from './model'
import { useContents } from './useContents'

const LINK = 'rounded-sm underline-offset-2 outline-none hover:text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent'

export function PartPlace({ client, orgId, orgSlug, project, part }: { client: SpecsClient; orgId: string; orgSlug: string; project: SpecProjectDetail; part: Pick<ContentsEntry, 'id'> & { kind: 'spec' | 'document' } }) {
  const { t } = useTranslation()
  const { state, actions } = useContents(client, orgId, project.id)
  const [open, setOpen] = useState<'move' | 'newFolder' | null>(null)
  const key = contentsKey(part)
  const contents = state.status === 'ready' ? state.contents : null
  const items = state.status === 'ready' ? state.items : null
  const place = useMemo(() => (contents && items ? neighbours(contents.tree.folders, items, key) : null), [contents, items, key])
  const item = items?.find((i) => i.kind === part.kind && i.id === part.id)
  const folders = contents?.tree.folders ?? []
  const names = item ? pathNames(folders, item.folderId) : []
  const isInMenu = useInDocumentMenu('place', [
    item && contents?.mayEdit && contents.enabled && projectAllows(project, 'document.edit') && { id: 'move', group: 'place', order: 20, icon: FolderInput, label: t('specs.frame.menu.move'), data: { 'data-part-move': '' }, onSelect: () => setOpen('move') },
    item && { id: 'place', group: 'place', order: 30, icon: ListTree, label: names.length > 0 ? t('specs.frame.menu.belongsTo', { folder: names.map(apart).join(' / ') }) : t('specs.frame.menu.index'), href: contentsPath(orgSlug, project.key, item.folderId), data: { 'data-part-place': place?.number ?? '' } },
  ])
  if (isInMenu) {
    if (!contents || !items || !item || !open) return null
    const entries = [{ kind: part.kind, id: part.id }]
    const close = () => setOpen(null)
    return open === 'move'
      ? <MoveDialog folders={folders} items={items} entries={entries} partial={contents.partial} actions={actions} onClose={close} onNewFolder={() => setOpen('newFolder')} onDone={close} />
      : <FolderDialog folders={folders} actions={actions} entries={entries} onClose={close} onDone={close} />
  }
  if (!contents || !item || folders.length === 0) return null
  const path = folderPath(folders, item.folderId)
  const step = (row: PartRow | null, which: 'before' | 'after') => {
    if (!row) return null
    const Icon = which === 'before' ? ChevronLeft : ChevronRight
    return (
      <ShellLink href={partHref(orgSlug, project.key, row.item!)} title={row.title} className={`inline-flex min-h-8 min-w-0 max-w-full items-center gap-1 px-1 ${LINK}`} data-part-step={which}>
        {which === 'before' && <Icon aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />}
        <span className="sr-only">{t(which === 'before' ? 'specs.contents.place.before' : 'specs.contents.place.after')}</span>
        {!contents.partial && <span className="shrink-0 font-mono text-muted-foreground tabular-nums">{row.number}</span>}
        <span className="max-w-56 truncate" {...nameProps(row.title, 80)} />
        {which === 'after' && <Icon aria-hidden="true" className="size-4 shrink-0 rtl:rotate-180" />}
      </ShellLink>
    )
  }
  return (
    <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-6 gap-y-1 text-label-sm print:hidden" data-part-place={place?.number ?? ''}>
      <nav aria-label={t('specs.contents.index.path')} className="min-w-0">
        <ol className="flex min-w-0 flex-wrap items-center gap-x-1.5 gap-y-1">
          <li>
            <ShellLink href={contentsPath(orgSlug, project.key)} className={`inline-flex min-h-8 items-center gap-1.5 text-muted-foreground ${LINK}`}>
              <ListTree aria-hidden="true" className="size-4 shrink-0" />
              {t('specs.contents.fullIndex')}
            </ShellLink>
          </li>
          {path.map((folder) => (
            <li key={folder.id} className="flex min-w-0 items-center gap-1.5 before:text-muted-foreground before:content-['/']">
              <ShellLink href={contentsPath(orgSlug, project.key, folder.id)} title={folder.description ?? undefined} className={`min-w-0 wrap-anywhere ${LINK}`}>
                <span {...nameProps(folder.name, 80)} />
              </ShellLink>
            </li>
          ))}
          <li aria-current="page" className="flex items-center gap-1.5 text-muted-foreground before:content-['/']">
            {place === null ? t('specs.contents.place.loose') : contents.partial ? <span {...nameProps(item.title, 80)} /> : <span className="font-mono tabular-nums">{place.number}</span>}
          </li>
        </ol>
      </nav>
      {place && (place.before || place.after) && (
        <nav aria-label={t('specs.contents.place.steps')} className="flex min-w-0 flex-wrap items-center gap-x-4">
          {step(place.before, 'before')}
          {step(place.after, 'after')}
        </nav>
      )}
    </div>
  )
}
