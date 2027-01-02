/**
 * A project's Links (issue #60, CW-58): web pages saved as context, next to its Files. Add one (a
 * URL and an optional title), open it, or remove it. Saved in the project's config.json, so they
 * arrive with the project and its change broadcasts.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { ExternalLink, Link2, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useMarkdownLinks } from '@nexgile/ui'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import type { LoadedProject, ProjectContextUrl } from '@nexgile/shared/projects/types'
import { unlessTypedOn } from '@/hooks/useTypedOn'
import { useRoleAllows } from '@/host'
import { toastWithUndo } from '@/lib/undo-toast'
import { cn } from '@/lib/utils'

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err)).replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

export function ProjectLinksSection({ workspaceId, project, onChanged }: { workspaceId: string; project: LoadedProject; onChanged?: () => void }) {
  const { t } = useTranslation()
  const { onUrlClick } = useMarkdownLinks()
  const [url, setUrl] = React.useState('')
  const [title, setTitle] = React.useState('')
  const [adding, setAdding] = React.useState(false)
  const mayAdd = useRoleAllows('projects:addUrl')
  const mayRemove = useRoleAllows('projects:removeUrl')
  const links: ProjectContextUrl[] = project.config.contextUrls ?? []

  const add = async () => {
    if (!url.trim()) return
    setAdding(true)
    try {
      await window.electronAPI.addProjectUrl(workspaceId, project.config.slug, { url, title: title.trim() || undefined })
      setUrl(unlessTypedOn(url, ''))
      setTitle(unlessTypedOn(title, ''))
      onChanged?.()
      toast.success(t('projectInfo.linkAdded'))
    } catch (err) {
      console.error('[ProjectLinks] Add URL failed:', err)
      toast.error(t('projectInfo.linkAddFailed', { error: errorText(err) }))
    } finally {
      setAdding(false)
    }
  }

  const putBack = async ({ url, title }: ProjectContextUrl) => {
    try {
      await window.electronAPI.addProjectUrl(workspaceId, project.config.slug, { url, title })
      onChanged?.()
    } catch (err) {
      console.error('[ProjectLinks] Put the link back failed:', err)
      toast.error(t('projectInfo.linkAddFailed', { error: errorText(err) }))
    }
  }

  const remove = async (entry: ProjectContextUrl) => {
    try {
      await window.electronAPI.removeProjectUrl(workspaceId, project.config.slug, entry.id)
      onChanged?.()
      if (mayAdd) toastWithUndo(t('projectInfo.linkRemoved'), () => { void putBack(entry) }, { id: `project-link:${entry.id}`, description: entry.title ?? entry.url })
    } catch (err) {
      console.error('[ProjectLinks] Remove URL failed:', err)
      toast.error(t('projectInfo.linkRemoveFailed'), { description: err instanceof Error ? err.message : undefined })
    }
  }

  return (
    <Info_Section title={t('projectInfo.linksTitle')} description={t('projectInfo.linksHint')}>
      {mayAdd && (
        <form
          className="flex flex-wrap gap-2 px-3.5 py-3"
          onSubmit={(e) => {
            e.preventDefault()
            void add()
          }}
        >
          <Input
            value={url}
            onChange={(e) => setUrl(e.target.value)}
            placeholder={t('projectInfo.linkUrlPlaceholder')}
            aria-label={t('projectInfo.linkUrlLabel')}
            className="min-w-48 flex-[2]"
            inputMode="url"
          />
          <Input
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            placeholder={t('projectInfo.linkTitlePlaceholder')}
            aria-label={t('projectInfo.linkTitleLabel')}
            className="min-w-32 flex-1"
          />
          <Button type="submit" size="lg" variant="secondary" disabled={adding || !url.trim()}>
            <Plus className="size-3.5" />
            {t('projectInfo.addLink')}
          </Button>
        </form>
      )}
      {links.length === 0 ? (
        <div className={cn('px-3.5 pb-6 text-label text-tertiary', mayAdd ? 'pt-1' : 'pt-6')}>
          {mayAdd ? t('projectInfo.noLinks') : t('projectInfo.noLinksViewer')}
        </div>
      ) : (
        <ul className={cn('divide-y divide-separator', mayAdd && 'border-t border-separator')} aria-label={t('projectInfo.linksTitle')}>
          {links.map((entry) => (
            <li key={entry.id} className="flex min-h-11 items-center gap-3 px-3.5 py-2">
              <Link2 className="size-3.5 shrink-0 text-tertiary" aria-hidden />
              <div className="flex-1 min-w-0">
                <div className="truncate text-label text-foreground">{entry.title ?? entry.url}</div>
                {entry.title && (
                  <div className="truncate font-mono text-label-sm text-tertiary">{entry.url}</div>
                )}
              </div>
              <IconButton
                size="sm"
                aria-label={t('projectInfo.openLink')}
                tooltip
                icon={<ExternalLink className="size-3.5" />}
                onClick={event => onUrlClick?.(entry.url, event.ctrlKey || event.metaKey)}
              />
              {mayRemove && (
                <IconButton
                  size="sm"
                  aria-label={t('projectInfo.removeLink', { name: entry.title ?? entry.url })}
                  icon={<Trash2 className="size-3.5" />}
                  onClick={() => { void remove(entry) }}
                  className="text-destructive hover:bg-destructive-tint hover:text-destructive"
                />
              )}
            </li>
          ))}
        </ul>
      )}
    </Info_Section>
  )
}
