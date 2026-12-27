/**
 * DOC-7: where a spec or a product, steering or system design document stands in the specification, above its page: the folders it is
 * in, each a link to that part of the index, its number, and the part before and after it. A part in no folder says so; a project
 * without folders, and an address where folders cannot be read, show nothing.
 */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, ListTree } from 'lucide-react'
import type { ContentsEntry, SpecProjectDetail } from '@nexgile/platform-client'
import { nameProps } from '../../shell/display'
import { ShellLink } from '../components/parts'
import type { SpecsClient } from '../hooks/useSpecsProject'
import { contentsPath } from '../paths'
import { contentsKey, folderPath, neighbours, partHref, type PartRow } from './model'
import { useContents } from './useContents'

const LINK = 'rounded-sm underline-offset-2 outline-none hover:text-accent hover:underline focus-visible:ring-2 focus-visible:ring-accent'

export function PartPlace({ client, orgId, orgSlug, project, part }: { client: SpecsClient; orgId: string; orgSlug: string; project: SpecProjectDetail; part: Pick<ContentsEntry, 'id'> & { kind: 'spec' | 'document' } }) {
  const { t } = useTranslation()
  const { state } = useContents(client, orgId, project.id)
  const key = contentsKey(part)
  const contents = state.status === 'ready' ? state.contents : null
  const items = state.status === 'ready' ? state.items : null
  const place = useMemo(() => (contents && items ? neighbours(contents.tree.folders, items, key) : null), [contents, items, key])
  const item = items?.find((i) => i.kind === part.kind && i.id === part.id)
  if (!contents || !item || contents.tree.folders.length === 0) return null
  const path = folderPath(contents.tree.folders, item.folderId)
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
