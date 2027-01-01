/**
 * Memory section of a project's page (PRJ-03, issue #205; Cowork: Memory with "Use account
 * memory" on the project).
 *
 * - The project's "Use account memory" switch (the same `useAccountMemory` setting as
 *   Settings → Memory): off, new sessions in the project get no account memory.
 * - The project memory's entries (MEMORY.md, one per `##` section), each with its type,
 *   who last wrote it, Edit and Delete. An edit changes what the next session receives.
 * - "Clear project memory", after a confirmation.
 *
 * Every call names the project by id, so this page can only read or change this project's
 * memory; other projects' memories never show here.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useTranslation } from 'react-i18next'
import { Eraser, Pencil, RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import type { MemoryEntry, ProjectMemoryView } from '@nexgile/shared/memory'
import { Info_Section } from '@/components/info'
import { Button, IconButton } from '@/components/ui/button'
import { confirmDialog } from '@/components/ui/confirm-dialog'
import { Switch } from '@/components/ui/switch'
import { Textarea } from '@/components/ui/textarea'
import { WorkstreamLookBack } from '@/components/look-back/WorkstreamLookBack'
import { MemoryTidy } from '@/components/memory/MemoryTidy'
import { rowKeys, useNoteList } from '@/components/memory/note-list'
import { useUsed } from '@/components/memory/note-words'
import { useTidyMemory } from '@/components/memory/use-tidy'
import { confirmDeleteMemory } from '@/lib/confirm-delete'
import { useUnchangedSince } from '@/hooks/useTypedOn'
import { useInOrder } from '@/hooks/useInOrder'

interface ProjectMemorySectionProps {
  workspaceId: string
  projectId: string
  projectSlug: string
  projectName: string
  /** A chat is opened: what lies over it closes. */
  onLeave?: () => void
}

function formatDate(ms: number | undefined): string | undefined {
  if (!ms) return undefined
  try {
    return new Date(ms).toLocaleString(shownLocale())
  } catch {
    return undefined
  }
}

const NO_ENTRIES: MemoryEntry[] = []
const textOf = (entry: MemoryEntry): string => `${entry.title}\n${entry.content}\n${entry.source ?? ''}`

export function ProjectMemorySection({ workspaceId, projectId, projectSlug, projectName, onLeave }: ProjectMemorySectionProps) {
  const { t } = useTranslation()
  const [view, setView] = React.useState<ProjectMemoryView | null>(null)
  const [loading, setLoading] = React.useState(true)
  const [refreshing, setRefreshing] = React.useState(false)
  const [editingId, setEditingId] = React.useState<string | null>(null)
  const [draft, setDraft] = React.useState('')
  const [savingEdit, setSavingEdit] = React.useState(false)

  const begin = useInOrder(`${workspaceId}/${projectId}`)
  const load = React.useCallback(async () => {
    const isToShow = begin()
    try {
      const next = await window.electronAPI.getProjectMemory(workspaceId, projectId)
      if (isToShow()) setView(next)
    } catch (error) {
      console.error('[ProjectMemory] Failed to load memory:', error)
      if (isToShow()) toast.error(t('settings.memory.loadFailed'), { description: error instanceof Error ? error.message : undefined })
    } finally {
      if (isToShow()) setLoading(false)
    }
  }, [workspaceId, projectId, begin, t])

  React.useEffect(() => {
    void load()
  }, [load])

  // WIS-7: the look through the notes
  const tidy = useTidyMemory(workspaceId, projectId, load)
  const used = useUsed()
  const { shown, search, more } = useNoteList(view?.entries ?? NO_ENTRIES, textOf, tidy.view !== null)
  const keys = rowKeys(shown)

  // The switch lives in the project's config.json: reload when the project changes elsewhere.
  React.useEffect(() => {
    const off = window.electronAPI.onProjectsChanged((wsId: string) => {
      if (wsId === workspaceId) void load()
    })
    return () => {
      if (typeof off === 'function') off()
    }
  }, [workspaceId, load])

  const refresh = React.useCallback(async () => {
    setRefreshing(true)
    await load()
    setRefreshing(false)
  }, [load])

  const setUseAccountMemory = React.useCallback(async (enabled: boolean) => {
    setView(prev => (prev ? { ...prev, useAccountMemory: enabled } : prev))
    try {
      await window.electronAPI.updateProject(workspaceId, projectSlug, { useAccountMemory: enabled })
    } catch (error) {
      console.error('[ProjectMemory] Failed to save Use account memory:', error)
      toast.error(t('settings.memory.saveFailed'), { description: error instanceof Error ? error.message : undefined })
      void load()
    }
  }, [workspaceId, projectSlug, load, t])

  const startEdit = React.useCallback((entry: MemoryEntry) => {
    setEditingId(entry.id)
    setDraft(entry.content || entry.title)
  }, [])

  const draftSince = useUnchangedSince(draft)
  const saveEdit = React.useCallback(async (entry: MemoryEntry) => {
    if (!draft.trim()) return
    setSavingEdit(true)
    const isDraftOfThen = draftSince()
    try {
      const updated = await window.electronAPI.updateMemoryEntry(workspaceId, { projectId, id: entry.id, content: draft })
      if (!updated) {
        toast.error(t('projectMemory.saveFailed'))
      } else {
        toast.success(t('projectMemory.saved'))
        if (isDraftOfThen()) setEditingId(now => (now === entry.id ? null : now))
      }
    } catch (error) {
      console.error('[ProjectMemory] Failed to edit memory:', error)
      toast.error(t('projectMemory.saveFailed'), { description: error instanceof Error ? error.message : undefined })
    } finally {
      setSavingEdit(false)
    }
    await load()
  }, [draft, draftSince, workspaceId, projectId, load, t])

  const deleteEntry = React.useCallback(async (entry: MemoryEntry) => {
    if (!await confirmDeleteMemory(entry)) return
    try {
      const deleted = await window.electronAPI.deleteMemoryEntry(workspaceId, { scope: 'project', id: entry.id, projectId })
      if (!deleted) toast.error(t('settings.memory.deleteFailed'))
    } catch (error) {
      console.error('[ProjectMemory] Failed to delete memory:', error)
      toast.error(t('settings.memory.deleteFailed'), { description: error instanceof Error ? error.message : undefined })
    }
    setEditingId(now => (now === entry.id ? null : now))
    await load()
  }, [workspaceId, projectId, load, t])

  const clearAll = React.useCallback(async () => {
    if (!await confirmDialog({ title: t('projectMemory.clearConfirm', { name: projectName }), confirmLabel: t('projectMemory.clear'), destructive: true })) return
    try {
      const count = await window.electronAPI.clearProjectMemory(workspaceId, projectId)
      toast.success(t('projectMemory.cleared', { count }))
    } catch (error) {
      console.error('[ProjectMemory] Failed to clear memory:', error)
      toast.error(t('projectMemory.clearFailed'), { description: error instanceof Error ? error.message : undefined })
    }
    setEditingId(null)
    await load()
  }, [workspaceId, projectId, projectName, load, t])

  if (loading || !view) {
    return (
      <Info_Section title={t('projectMemory.title')}>
        <div className="px-3.5 py-6 text-label text-tertiary">{loading ? t('common.loading') : t('settings.memory.loadFailed')}</div>
      </Info_Section>
    )
  }

  const listLabel = t('projectMemory.entriesTitle')
  const writer = (entry: MemoryEntry, id: string): string => {
    const by = tidy.view?.about[id]?.by
    if (by) return t('projectMemory.writtenByPerson', { name: by.name })
    if (entry.writtenBy === 'user') return t('projectMemory.writtenByUser')
    if (entry.writtenBy === 'session' && entry.source) return t('projectMemory.writtenBySession', { name: entry.source })
    return entry.title && entry.writtenBy === 'unknown' ? entry.title : t('projectMemory.writtenByUnknown')
  }

  return (
    <>
      <Info_Section title={t('projectMemory.title')} description={t('projectMemory.description')}>
        {view.settings.mode === 'off' && (
          <div className="border-b border-separator px-3.5 py-2.5 text-label-sm text-secondary" role="note">
            {t('projectMemory.memoryOff')}
          </div>
        )}
        <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-label font-medium text-foreground">{t('settings.memory.useAccountMemory')}</div>
            <div className="mt-0.5 text-label-sm text-tertiary">{t('settings.memory.useAccountMemoryDesc')}</div>
          </div>
          <Switch
            aria-label={t('settings.memory.useAccountMemory')}
            checked={view.useAccountMemory}
            onCheckedChange={(enabled) => { void setUseAccountMemory(enabled) }}
          />
        </label>
      </Info_Section>

      <WorkstreamLookBack workspaceId={workspaceId} projectId={projectId} onLeave={onLeave} />

      <MemoryTidy workspaceId={workspaceId} memory={projectId} state={tidy} onChanged={load} />

      <Info_Section
        title={listLabel}
        count={view.entries.length}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Button size="md" variant="secondary" onClick={() => { void refresh() }} disabled={refreshing}>
              <RefreshCw className={refreshing ? 'size-3.5 animate-spin' : 'size-3.5'} />
              {t('settings.memory.refresh')}
            </Button>
            <Button size="md" variant="secondary" onClick={() => { void clearAll() }} disabled={view.entries.length === 0}>
              <Eraser className="size-3.5" />
              {t('projectMemory.clear')}
            </Button>
          </div>
        }
      >
        {search}
        {view.entries.length === 0 ? (
          <div className="pane-empty px-3.5 py-6 text-label text-tertiary">{t('projectMemory.empty')}</div>
        ) : (
          <ul aria-label={listLabel} className="divide-y divide-separator">
            {shown.map((entry, index) => {
              const text = entry.content || entry.title
              const short = text.slice(0, 60)
              const editing = editingId === entry.id
              const when = formatDate(entry.createdAt)
              return (
                <li key={keys[index]} className="flex items-start gap-3 px-3.5 py-2.5" data-memory-type={entry.type}>
                  <span className="mt-0.5 shrink-0 rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary">
                    {t(`settings.memory.types.${entry.type}`)}
                  </span>
                  <div className="min-w-0 flex-1">
                    {editing ? (
                      <form
                        className="space-y-2"
                        data-closes-on-escape=""
                        onSubmit={(e) => {
                          e.preventDefault()
                          void saveEdit(entry)
                        }}
                      >
                        <Textarea
                          aria-label={t('projectMemory.editLabel')}
                          value={draft}
                          onChange={(e) => setDraft(e.target.value)}
                          rows={Math.min(10, Math.max(3, draft.split('\n').length + 1))}
                          autoFocus
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') setEditingId(null)
                            if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) {
                              e.preventDefault()
                              void saveEdit(entry)
                            }
                          }}
                        />
                        <div className="flex justify-end gap-2">
                          <Button type="button" size="md" variant="secondary" onClick={() => setEditingId(null)}>
                            {t('common.cancel')}
                          </Button>
                          <Button type="submit" size="md" variant="primary" disabled={savingEdit || !draft.trim()}>
                            {savingEdit ? t('common.saving') : t('common.save')}
                          </Button>
                        </div>
                      </form>
                    ) : (
                      <>
                        <div className="whitespace-pre-wrap break-words text-label text-foreground">{text}</div>
                        <div className="mt-0.5 truncate text-label-sm text-tertiary">
                          {[writer(entry, keys[index]!), when, tidy.view && used({ writtenAt: entry.createdAt, usedAt: tidy.view.about[keys[index]!]?.usedAt }, tidy.view.since)].filter(Boolean).join(' · ')}
                        </div>
                      </>
                    )}
                  </div>
                  {!editing && (
                    <div className="flex shrink-0 items-center gap-1">
                      <IconButton
                        size="sm"
                        aria-label={t('projectMemory.editEntry', { text: short })}
                        icon={<Pencil className="size-3.5" />}
                        onClick={() => startEdit(entry)}
                      />
                      <IconButton
                        size="sm"
                        aria-label={t('settings.memory.deleteEntry', { text: short })}
                        icon={<Trash2 className="size-3.5" />}
                        onClick={() => { void deleteEntry(entry) }}
                        className="text-destructive hover:bg-destructive-tint hover:text-destructive"
                      />
                    </div>
                  )}
                </li>
              )
            })}
          </ul>
        )}
        {more}
      </Info_Section>
    </>
  )
}
