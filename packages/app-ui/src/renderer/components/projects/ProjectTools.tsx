/**
 * Tools section of a project's Settings (PRJ-08, issue #210; Coding Agent: "Choosing a
 * project's tools").
 *
 * Every workspace source and skill is listed with a switch, all on to start. One switched
 * off is not offered in the project's sessions, and the agent cannot turn it on or run it
 * from memory. "Only the ones I switched on" keeps ones added later off for the project.
 * Switching one on approves nothing: the per-session Sources menu and the permission
 * prompts still apply inside this set.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useAtomValue } from 'jotai'
import { toast } from 'sonner'
import type { LoadedProject } from '@nexgile/shared/projects/types'
import {
  isProjectToolOn,
  setProjectToolSwitch,
  setProjectToolsOnlySwitchedOn,
  type ProjectToolKind,
  type ProjectTools,
} from '@nexgile/shared/projects/tools'
import { Info_Section } from '@/components/info'
import { Switch } from '@/components/ui/switch'
import { sourcesAtom } from '@/atoms/sources'
import type { LoadedSkill } from '../../../shared/types'

interface ToolItem {
  slug: string
  name: string
  description?: string
}

interface ProjectToolsSectionProps {
  workspaceId: string
  project: LoadedProject
  /** THR-21: say that a change reaches new threads only (a working thread keeps its tools). */
  threadsEnabled?: boolean
}

export function ProjectToolsSection({ workspaceId, project, threadsEnabled }: ProjectToolsSectionProps) {
  const { t } = useTranslation()
  const workspaceSources = useAtomValue(sourcesAtom)
  const [skills, setSkills] = React.useState<LoadedSkill[]>([])
  const [tools, setTools] = React.useState<ProjectTools | undefined>(project.config.tools)
  const workingDirectory = project.config.workingDirectory

  // The project's config is reloaded by the page on every change broadcast
  React.useEffect(() => {
    setTools(project.config.tools)
  }, [project.config.tools])

  // Skills a session in this project could get: global, workspace, and the project folder's own
  React.useEffect(() => {
    let cancelled = false
    const load = () => {
      window.electronAPI.getSkills(workspaceId, workingDirectory || undefined)
        .then((loaded) => { if (!cancelled) setSkills(loaded ?? []) })
        .catch((error: unknown) => console.error('[ProjectTools] Failed to load skills:', error))
    }
    load()
    const off = window.electronAPI.onSkillsChanged?.((changed: string) => { if (changed === workspaceId) load() })
    return () => {
      cancelled = true
      off?.()
    }
  }, [workspaceId, workingDirectory])

  const sourceItems = React.useMemo<ToolItem[]>(
    () => workspaceSources.map(s => ({ slug: s.config.slug, name: s.config.name || s.config.slug, description: s.config.tagline })),
    [workspaceSources],
  )
  const skillItems = React.useMemo<ToolItem[]>(() => {
    const seen = new Set<string>()
    const items: ToolItem[] = []
    for (const s of skills) {
      if (seen.has(s.slug)) continue
      seen.add(s.slug)
      items.push({ slug: s.slug, name: s.metadata.name || s.slug, description: s.metadata.description })
    }
    return items
  }, [skills])

  const save = React.useCallback(async (next: ProjectTools) => {
    const previous = tools
    setTools(next)
    try {
      await window.electronAPI.updateProject(workspaceId, project.config.slug, { tools: next })
    } catch (error) {
      console.error('[ProjectTools] Failed to save tools:', error)
      toast.error(t('projectTools.saveFailed'), { description: error instanceof Error ? error.message : undefined })
      setTools(previous)
    }
  }, [tools, workspaceId, project.config.slug, t])

  const renderList = (kind: ProjectToolKind, items: ToolItem[]) => {
    const onlySwitchedOn = !!tools?.[kind]?.onlySwitchedOn
    const label = t(kind === 'sources' ? 'projectTools.sources' : 'projectTools.skills')
    return (
      <div role="group" aria-label={label} data-testid={`project-tools-${kind}`}>
        <div className="flex items-center justify-between gap-3 border-b border-separator px-3.5 pb-2 pt-3">
          <div className="text-label font-medium text-foreground">{label}</div>
        </div>
        <label className="flex min-h-11 cursor-pointer items-start gap-3 border-b border-separator px-3.5 py-3">
          <div className="min-w-0 flex-1">
            <div className="text-label text-foreground">{t('projectTools.onlySwitchedOn')}</div>
            <div className="mt-0.5 text-label-sm text-tertiary">
              {t(kind === 'sources' ? 'projectTools.onlySwitchedOnSourcesHint' : 'projectTools.onlySwitchedOnSkillsHint')}
            </div>
          </div>
          <Switch
            aria-label={`${label}: ${t('projectTools.onlySwitchedOn')}`}
            checked={onlySwitchedOn}
            onCheckedChange={(on) => { void save(setProjectToolsOnlySwitchedOn(tools, kind, on, items.map(i => i.slug))) }}
          />
        </label>
        {items.length === 0 ? (
          <div className="px-3.5 py-3 text-label-sm text-tertiary">
            {t(kind === 'sources' ? 'projectTools.noSources' : 'projectTools.noSkills')}
          </div>
        ) : (
          <ul className="divide-y divide-separator">
            {items.map(item => (
              <li key={item.slug}>
                <label className="flex min-h-11 cursor-pointer items-start gap-3 px-3.5 py-2.5">
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-label text-foreground">{item.name}</div>
                    {item.description && (
                      <div className="mt-0.5 line-clamp-2 text-label-sm text-tertiary">{item.description}</div>
                    )}
                  </div>
                  <Switch
                    aria-label={item.name}
                    checked={isProjectToolOn(tools, kind, item.slug)}
                    onCheckedChange={(on) => { void save(setProjectToolSwitch(tools, kind, item.slug, on)) }}
                  />
                </label>
              </li>
            ))}
          </ul>
        )}
      </div>
    )
  }

  return (
    <Info_Section
      title={t('projectTools.title')}
      description={threadsEnabled ? `${t('projectTools.description')} ${t('projectTools.threadsHint')}` : t('projectTools.description')}
    >
      <div data-testid="project-tools">
        {renderList('sources', sourceItems)}
        {renderList('skills', skillItems)}
      </div>
    </Info_Section>
  )
}
