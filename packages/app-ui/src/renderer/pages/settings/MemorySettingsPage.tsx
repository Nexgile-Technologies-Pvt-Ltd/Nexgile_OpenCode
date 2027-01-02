/**
 * MemorySettingsPage
 *
 * The memory view (issue #59):
 * - Memory mode: Use and learn / Use only / Off (KR-105)
 * - "Include sensitive topics in memory" (CW-45)
 * - Global (account) memory and each project's memory, listed with their types (KR-104),
 *   with delete and refresh (KR-105)
 * - Each project's "Use account memory" switch (CW-59)
 *
 * The per-session switch (CW-44) lives in the session menu.
 */

import * as React from 'react'
import { shownLocale } from '@nexgile/shared/i18n/shown-locale'
import { useCallback, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { RefreshCw, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { Spinner } from '@nexgile/ui'
import type { MemoryEntry, MemoryMode, MemoryOverview, MemoryScope } from '@nexgile/shared/memory'
import type { TidyView } from '@nexgile/shared/memory/tidy/types'
import { HeaderMenu } from '@/components/ui/HeaderMenu'
import { Button, IconButton } from '@/components/ui/button'
import { useRoleAllows } from '@/host'
import { MemoryTidy } from '@/components/memory/MemoryTidy'
import { rowKeys, useNoteList } from '@/components/memory/note-list'
import { useDay, useUsed } from '@/components/memory/note-words'
import { useTidyMemory } from '@/components/memory/use-tidy'
import { confirmDeleteMemory } from '@/lib/confirm-delete'
import { routes } from '@/lib/navigate'
import { useAppShellContext } from '@/context/AppShellContext'
import {
  SettingsPage,
  SettingsSection,
  SettingsCard,
  SettingsToggle,
  SettingsRadioGroup,
  SettingsRadioCard,
} from '@/components/settings'
import type { DetailsPageMeta } from '@/lib/navigation-registry'

export const meta: DetailsPageMeta = {
  navigator: 'settings',
  slug: 'memory',
}

function formatDate(ms: number | undefined): string | undefined {
  if (!ms) return undefined
  try {
    return new Date(ms).toLocaleString(shownLocale())
  } catch {
    return undefined
  }
}

interface MemoryListProps {
  entries: MemoryEntry[]
  label: string
  emptyText: string
  onDelete: (entry: MemoryEntry) => void
  /** WIS-7: what the look knows of these notes; absent where nobody looks through them. */
  tidy?: TidyView | null
  /** A long list is searched, and shown a part at a time. */
  isLong?: boolean
}

const textOf = (entry: MemoryEntry): string => `${entry.title}\n${entry.content}\n${entry.source ?? ''}`

/** One memory store's entries: type, text, where it came from, and a delete button. */
function MemoryList({ entries, label, emptyText, onDelete, tidy, isLong = false }: MemoryListProps) {
  const { t } = useTranslation()
  const mayDelete = useRoleAllows('memory:deleteEntry')
  const used = useUsed()
  const day = useDay()
  const { shown, search, more } = useNoteList(entries, textOf, isLong)
  const keys = rowKeys(shown)
  /** The day of the settings, which all of them had before, says nothing about one note. */
  const noteWords = (about: TidyView['about'][string] = {}) => [
    about.by?.name ?? (about.chat && t('memoryTidy.byAgent', { chat: about.chat })),
    about.writtenAt && day(about.writtenAt),
    tidy && used(about, tidy.since),
  ]
  if (entries.length === 0) {
    return <div className="px-3.5 py-3 text-label-sm text-tertiary">{emptyText}</div>
  }
  return (
    <>
    {search}
    <ul aria-label={label} className="divide-y divide-separator">
      {shown.map((entry, index) => {
        const heading = entry.type === 'profile' && entry.field
          ? t(`settings.memory.profile.${entry.field}`)
          : entry.source ?? (entry.title || undefined)
        const when = formatDate(entry.createdAt)
        return (
          <li key={keys[index]} className="flex items-start gap-3 px-3.5 py-2.5" data-memory-type={entry.type}>
            <span className="mt-0.5 shrink-0 rounded-sm bg-fill-selected px-1.5 py-0.5 text-[0.6875rem] font-medium text-secondary">
              {t(`settings.memory.types.${entry.type}`)}
            </span>
            <div className="min-w-0 flex-1">
              <div className="whitespace-pre-wrap break-words text-label text-primary">{entry.content || heading}</div>
              {(heading || when || tidy) && entry.content && (
                <div className="mt-0.5 truncate text-label-sm text-tertiary">
                  {[heading, tidy && entry.type !== 'profile' ? undefined : when, ...(tidy && entry.type !== 'profile' ? noteWords(tidy.about[keys[index]!]) : [])].filter(Boolean).join(' · ')}
                </div>
              )}
            </div>
            {mayDelete && (
              <IconButton
                aria-label={t('settings.memory.deleteEntry', { text: (entry.content || heading || '').slice(0, 60) })}
                icon={<Trash2 className="size-4" />}
                onClick={() => onDelete(entry)}
              />
            )}
          </li>
        )
      })}
    </ul>
    {more}
    </>
  )
}

export default function MemorySettingsPage() {
  const { t } = useTranslation()
  const { activeWorkspaceId } = useAppShellContext()
  const [overview, setOverview] = useState<MemoryOverview | null>(null)
  const [isLoading, setIsLoading] = useState(true)
  const [isRefreshing, setIsRefreshing] = useState(false)

  const load = useCallback(async () => {
    try {
      setOverview(await window.electronAPI.getMemoryOverview(activeWorkspaceId ?? null))
    } catch (error) {
      console.error('Failed to load memory:', error)
      toast.error(t('settings.memory.loadFailed'), { description: error instanceof Error ? error.message : undefined })
    } finally {
      setIsLoading(false)
    }
  }, [activeWorkspaceId, t])

  useEffect(() => {
    void load()
  }, [load])

  // WIS-7: the look through the account's notes
  const tidy = useTidyMemory(activeWorkspaceId ?? null, 'account', load)

  const refresh = useCallback(async () => {
    setIsRefreshing(true)
    await load()
    setIsRefreshing(false)
  }, [load])

  const updateSettings = useCallback(async (patch: { mode?: MemoryMode; includeSensitive?: boolean }) => {
    setOverview((prev) => (prev ? { ...prev, settings: { ...prev.settings, ...patch } } : prev))
    try {
      const settings = await window.electronAPI.setMemorySettings(activeWorkspaceId ?? null, patch)
      setOverview((prev) => (prev ? { ...prev, settings } : prev))
    } catch (error) {
      console.error('Failed to save memory settings:', error)
      toast.error(t('settings.memory.saveFailed'), { description: error instanceof Error ? error.message : undefined })
      void load()
    }
  }, [activeWorkspaceId, load, t])

  const deleteEntry = useCallback(async (scope: MemoryScope, entry: MemoryEntry, projectId?: string) => {
    if (!await confirmDeleteMemory(entry)) return
    try {
      const deleted = await window.electronAPI.deleteMemoryEntry(activeWorkspaceId ?? null, { scope, id: entry.id, projectId })
      if (!deleted) toast.error(t('settings.memory.deleteFailed'))
    } catch (error) {
      console.error('Failed to delete memory:', error)
      toast.error(t('settings.memory.deleteFailed'), { description: error instanceof Error ? error.message : undefined })
    }
    await load()
  }, [activeWorkspaceId, load, t])

  const setUseAccountMemory = useCallback(async (projectSlug: string, enabled: boolean) => {
    if (!activeWorkspaceId) return
    setOverview((prev) => prev
      ? { ...prev, projects: prev.projects.map((p) => (p.projectSlug === projectSlug ? { ...p, useAccountMemory: enabled } : p)) }
      : prev)
    try {
      await window.electronAPI.updateProject(activeWorkspaceId, projectSlug, { useAccountMemory: enabled })
    } catch (error) {
      console.error('Failed to update project:', error)
      toast.error(t('settings.memory.saveFailed'), { description: error instanceof Error ? error.message : undefined })
      void load()
    }
  }, [activeWorkspaceId, load, t])

  if (isLoading || !overview) {
    return (
      <div className="h-full flex items-center justify-center">
        <Spinner className="text-lg text-tertiary" />
      </div>
    )
  }

  const off = overview.settings.mode === 'off'
  const projects = overview.projects.filter((p) => !p.archived || p.entries.length > 0)

  return (
    <SettingsPage
      title={t('settings.memory.title')}
      description={t('settings.memory.description')}
      actions={<HeaderMenu route={routes.view.settings('memory')} />}
    >
      {/* In the page body, not the header: the Settings modal hides the header row. */}
      <div className="flex justify-end -mt-3">
        <Button variant="secondary" size="md" onClick={() => { void refresh() }} disabled={isRefreshing}>
          <RefreshCw className={isRefreshing ? 'size-4 animate-spin' : 'size-4'} />
          {t('settings.memory.refresh')}
        </Button>
      </div>

      <SettingsSection title={t('settings.memory.modeTitle')} description={t('settings.memory.modeDesc')}>
        <SettingsRadioGroup<MemoryMode> label={t('settings.memory.modeTitle')} value={overview.settings.mode} onValueChange={(mode) => { void updateSettings({ mode }) }}>
          <SettingsRadioCard value="learn" label={t('settings.memory.modes.learn')} description={t('settings.memory.modes.learnDesc')} />
          <SettingsRadioCard value="read" label={t('settings.memory.modes.read')} description={t('settings.memory.modes.readDesc')} />
          <SettingsRadioCard value="off" label={t('settings.memory.modes.off')} description={t('settings.memory.modes.offDesc')} />
        </SettingsRadioGroup>
      </SettingsSection>

      <SettingsCard>
        <SettingsToggle
          label={t('settings.memory.includeSensitive')}
          description={t('settings.memory.includeSensitiveDesc')}
          checked={overview.settings.includeSensitive}
          onCheckedChange={(includeSensitive) => { void updateSettings({ includeSensitive }) }}
          disabled={off}
        />
      </SettingsCard>

      <SettingsSection title={t('settings.memory.globalTitle')} description={t('settings.memory.globalDesc')}>
        <SettingsCard divided={false}>
          <MemoryList
            entries={overview.global.entries}
            label={t('settings.memory.globalTitle')}
            emptyText={t('settings.memory.empty')}
            onDelete={(entry) => { void deleteEntry('global', entry) }}
            tidy={tidy.view}
            isLong={tidy.view !== null}
          />
        </SettingsCard>
      </SettingsSection>
      {activeWorkspaceId && <MemoryTidy workspaceId={activeWorkspaceId} memory="account" state={tidy} onChanged={load} />}

      {projects.length === 0 ? (
        <SettingsSection title={t('settings.memory.projectsTitle')} description={t('settings.memory.projectsDesc')}>
          <SettingsCard divided={false}>
            <div className="px-3.5 py-3 text-label-sm text-tertiary">{t('settings.memory.noProjects')}</div>
          </SettingsCard>
        </SettingsSection>
      ) : (
        projects.map((project) => (
          <SettingsSection
            key={project.projectId}
            title={t('settings.memory.projectTitle', { name: project.projectName })}
            description={t('settings.memory.projectDesc')}
          >
            <SettingsCard>
              <SettingsToggle
                label={t('settings.memory.useAccountMemory')}
                description={t('settings.memory.useAccountMemoryDesc')}
                checked={project.useAccountMemory}
                onCheckedChange={(enabled) => { void setUseAccountMemory(project.projectSlug, enabled) }}
                changes="projects:update"
              />
              <MemoryList
                entries={project.entries}
                label={t('settings.memory.projectTitle', { name: project.projectName })}
                emptyText={t('settings.memory.empty')}
                onDelete={(entry) => { void deleteEntry('project', entry, project.projectId) }}
                isLong={tidy.view !== null}
              />
            </SettingsCard>
          </SettingsSection>
        ))
      )}
    </SettingsPage>
  )
}
