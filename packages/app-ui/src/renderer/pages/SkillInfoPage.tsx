/**
 * SkillInfoPage
 *
 * Displays comprehensive skill details including metadata,
 * permission modes, and instructions.
 * Uses the Info_ component system for consistent styling with SourceInfoPage.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { useEffect, useState, useCallback } from 'react'
import { Check, X, Minus, FolderOpen } from 'lucide-react'
import { EditPopover, EditButton, getEditConfig } from '@/components/ui/EditPopover'
import { toast } from 'sonner'
import { SkillMenu } from '@/components/app-shell/SkillMenu'
import { SkillAvatar } from '@/components/ui/skill-avatar'
import { confirmDelete } from '@/lib/confirm-delete'
import { routes, navigate } from '@/lib/navigate'
import { getFileManagerName } from '@/lib/platform'
import {
  Info_Page,
  Info_Section,
  Info_Table,
  Info_Markdown,
  Info_HeaderMenu,
} from '@/components/info'
import type { LoadedSkill } from '../../shared/types'
import { PERMISSION_LEVEL_LABEL_KEYS } from '@/lib/permission-labels'
import { SkillPublishSection } from './skill-info/SkillPublishSection'

interface SkillInfoPageProps {
  skillSlug: string
  workspaceId: string
  workingDirectory?: string
}

export default function SkillInfoPage({ skillSlug, workspaceId, workingDirectory }: SkillInfoPageProps) {
  const { t } = useTranslation()
  const [skill, setSkill] = useState<LoadedSkill | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Load skill data
  useEffect(() => {
    let isMounted = true
    setLoading(true)
    setError(null)

    const loadSkill = async () => {
      try {
        const skills = await window.electronAPI.getSkills(workspaceId, workingDirectory)

        if (!isMounted) return

        // Find the skill by slug
        const found = skills.find((s) => s.slug === skillSlug)
        if (found) {
          setSkill(found)
        } else {
          setError(t('skillInfo.notFound'))
        }
      } catch (err) {
        if (!isMounted) return
        setError(err instanceof Error ? err.message : t('skillInfo.failedToLoad'))
      } finally {
        if (isMounted) setLoading(false)
      }
    }

    loadSkill()

    // Subscribe to skill changes
    const unsubscribe = window.electronAPI.onSkillsChanged?.((changedWorkspaceId, skills) => {
      if (changedWorkspaceId !== workspaceId) return
      const updated = skills.find((s) => s.slug === skillSlug)
      if (updated) {
        setSkill(updated)
      }
    })

    return () => {
      isMounted = false
      unsubscribe?.()
    }
  }, [workspaceId, skillSlug, workingDirectory])

  // Handle open in finder
  const handleOpenInFinder = useCallback(async () => {
    if (!skill) return
    try {
      await window.electronAPI.showInFolder(skill.path)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast.error(t('toast.failedToReveal', { fileManager: getFileManagerName() }), {
        description: message,
      })
    }
  }, [skill, t])

  // Handle delete
  const handleDelete = useCallback(async () => {
    if (!skill) return

    if (skill.source !== 'workspace' || !await confirmDelete('skill', skill.metadata.name)) return
    try {
      await window.electronAPI.deleteSkill(workspaceId, skillSlug)
      toast.success(t('skillInfo.deletedSkill', { name: skill.metadata.name }))
      navigate(routes.view.skills())
    } catch (err) {
      toast.error(t('skillInfo.failedToDelete'), {
        description: err instanceof Error ? err.message : undefined,
      })
    }
  }, [skill, workspaceId, skillSlug])

  // Handle opening in new window
  const handleOpenInNewWindow = useCallback(() => {
    window.electronAPI.openUrl(`nexgilecode://skills/skill/${skillSlug}?window=focused`)
  }, [skillSlug])

  // Get skill name for header
  const skillName = skill?.metadata.name || skillSlug
  const canDeleteSkill = skill?.source === 'workspace'
  const sourceLabel = skill?.source === 'project' ? t('skillInfo.sourceProject') :
    skill?.source === 'global' ? t('skillInfo.sourceGlobal') :
    skill?.source === 'builtin' ? t('skillInfo.sourceBuiltin') :
    skill?.source === 'org' && skill.org?.library ? t('skillInfo.sourceLibrary', { org: skill.org.library.orgName }) :
    skill?.source === 'org' && skill.org ? t('skillInfo.sourceOrg', { repository: skill.org.repository, sha: skill.org.sha.slice(0, 7) }) :
    t('skillInfo.sourceWorkspace')

  // Format path to show just the skill-relative portion (skills/{slug}/)
  const formatPath = (path: string) => {
    const skillsIndex = path.indexOf('/skills/')
    if (skillsIndex !== -1) {
      return path.slice(skillsIndex + 1) // Remove leading slash, keep "skills/{slug}/..."
    }
    return path
  }

  // Open the skill folder in Finder
  const handleLocationClick = async () => {
    if (!skill) return
    try {
      await window.electronAPI.showInFolder(skill.path)
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      toast.error(t('toast.failedToReveal', { fileManager: getFileManagerName() }), {
        description: message,
      })
    }
  }

  return (
    <Info_Page
      loading={loading}
      error={error ?? undefined}
      empty={!skill && !loading && !error ? t('skillInfo.notFound') : undefined}
    >
      {/* Keep the selected skill visible while reading long instructions. */}
      <Info_Page.Header
        title={skillName}
        actions={
          <Info_HeaderMenu>
            <SkillMenu
              skillSlug={skillSlug}
              skillName={skillName}
              onOpenInNewWindow={handleOpenInNewWindow}
              onShowInFinder={handleOpenInFinder}
              canShowInFinder
              onDelete={canDeleteSkill ? handleDelete : undefined}
              canDelete={canDeleteSkill}
              deleteLabel={canDeleteSkill ? t('skillInfo.deleteSkill') : t('skillInfo.managedByProject')}
            />
          </Info_HeaderMenu>
        }
      />

      {skill && (
        <Info_Page.Content fullWidth>
          <div className="rounded-lg bg-raised p-5 shadow-elev-1 @max-mobile/panel:p-4">
            <Info_Page.Hero
              className="mt-0 items-start"
              avatar={<SkillAvatar skill={skill} fluid workspaceId={workspaceId} />}
              title={skill.metadata.name}
              meta={
                <span className="mt-1 rounded-sm bg-muted px-2 py-0.5 text-caption font-medium text-secondary [overflow-wrap:anywhere]">
                  {sourceLabel}
                </span>
              }
            />
            {skill.metadata.description && (
              <p className="mt-4 text-label leading-relaxed text-secondary [overflow-wrap:anywhere]">
                {skill.metadata.description}
              </p>
            )}
          </div>

          {/* Publish to organisation (SAG-03): while this computer is signed in to Nexgile Cloud */}
          <SkillPublishSection workspaceId={workspaceId} slug={skill.slug} source={skill.source} workingDirectory={workingDirectory} />

          {/* Metadata */}
          <Info_Section
            title={t('skillInfo.metadata')}
            actions={
              // EditPopover for AI-assisted metadata editing (name, description in frontmatter)
              <EditPopover
                trigger={<EditButton />}
                {...getEditConfig('skill-metadata', skill.path)}
                secondaryAction={{
                  label: t('common.editFile'),
                  filePath: `${skill.path}/SKILL.md`,
                }}
              />
            }
          >
            <Info_Table>
              <Info_Table.Row label={t('common.slug')}>
                <span className="font-mono text-mono-ui">{skill.slug}</span>
              </Info_Table.Row>
              <Info_Table.Row label={t('common.name')}>{skill.metadata.name}</Info_Table.Row>
              <Info_Table.Row label={t('common.location')}>
                <button
                  type="button"
                  onClick={handleLocationClick}
                  title={skill.path}
                  className="-my-1 flex max-w-full items-start gap-2 rounded-sm py-1 text-left text-secondary transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-focus"
                >
                  <FolderOpen className="mt-0.5 size-4 shrink-0" aria-hidden />
                  <span className="min-w-0 font-mono text-mono-ui [overflow-wrap:anywhere]">{formatPath(skill.path)}</span>
                </button>
              </Info_Table.Row>
              {skill.metadata.requiredSources && skill.metadata.requiredSources.length > 0 && (
                <Info_Table.Row label={t('skillInfo.requiredSources')}>
                  {skill.metadata.requiredSources.join(', ')}
                </Info_Table.Row>
              )}
            </Info_Table>
          </Info_Section>

          {/* Permissions (COW-05): the levels by the names the Permissions control uses */}
          {skill.metadata.alwaysAllow && skill.metadata.alwaysAllow.length > 0 && (
            <Info_Section title={t('skillInfo.permissionModes')}>
              <div className="space-y-2 px-3.5 py-3">
                <p className="text-label-sm text-tertiary">
                  {t('skillInfo.permissionModesDesc')}
                </p>
                <div className="overflow-hidden rounded-md shadow-elev-0">
                  <table className="w-full text-label">
                    <tbody>
                      <tr className="border-b border-subtle">
                        <td className="w-[140px] px-3 py-2 font-medium text-secondary">{t(PERMISSION_LEVEL_LABEL_KEYS.safe)}</td>
                        <td className="px-3 py-2 flex items-center gap-2">
                          <X className="size-3.5 shrink-0 text-destructive" aria-hidden />
                          <span className="text-foreground">{t('skillInfo.exploreDesc')}</span>
                        </td>
                      </tr>
                      <tr className="border-b border-subtle">
                        <td className="px-3 py-2 font-medium text-secondary">{t(PERMISSION_LEVEL_LABEL_KEYS.ask)}</td>
                        <td className="px-3 py-2 flex items-center gap-2">
                          <Check className="size-3.5 shrink-0 text-success" aria-hidden />
                          <span className="text-foreground">{t('skillInfo.askToEditDesc')}</span>
                        </td>
                      </tr>
                      <tr className="border-b border-subtle">
                        <td className="px-3 py-2 font-medium text-secondary">{t(PERMISSION_LEVEL_LABEL_KEYS.guarded)}</td>
                        <td className="px-3 py-2 flex items-center gap-2">
                          <Minus className="size-3.5 shrink-0 text-tertiary" aria-hidden />
                          <span className="text-foreground">{t('skillInfo.guardedDesc')}</span>
                        </td>
                      </tr>
                      <tr>
                        <td className="px-3 py-2 font-medium text-secondary">{t(PERMISSION_LEVEL_LABEL_KEYS['allow-all'])}</td>
                        <td className="px-3 py-2 flex items-center gap-2">
                          <Minus className="size-3.5 shrink-0 text-tertiary" aria-hidden />
                          <span className="text-foreground">{t('skillInfo.autoDesc')}</span>
                        </td>
                      </tr>
                    </tbody>
                  </table>
                </div>
              </div>
            </Info_Section>
          )}

          {/* Instructions */}
          <Info_Section
            title={t('skillInfo.instructions')}
            actions={
              // EditPopover for AI-assisted editing with "Edit File" as secondary action
              <EditPopover
                trigger={<EditButton />}
                {...getEditConfig('skill-instructions', skill.path)}
                secondaryAction={{
                  label: t('common.editFile'),
                  filePath: `${skill.path}/SKILL.md`,
                }}
              />
            }
          >
            <Info_Markdown className="px-5 py-4 [overflow-wrap:anywhere] @max-mobile/panel:px-4" fullscreen>
              {skill.content || t('skillInfo.noInstructions')}
            </Info_Markdown>
          </Info_Section>

        </Info_Page.Content>
      )}
    </Info_Page>
  )
}
