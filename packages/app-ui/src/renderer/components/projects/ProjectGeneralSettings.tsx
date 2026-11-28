/**
 * A project's General settings form (PRJ-02, PRJ-11): name, goal, description, folder, color and
 * icon, saved together with Save. Shown on the Settings tab of the project page and in the project's
 * Settings pop-up.
 *
 * A reload of the project (any `projects:changed`) refreshes the fields the person has not
 * changed since they were shown; a field being edited keeps their text.
 */

import * as React from 'react'
import { useTranslation } from 'react-i18next'
import { FolderOpen } from 'lucide-react'
import { toast } from 'sonner'
import { Button } from '@/components/ui/button'
import { Input } from '@/components/ui/input'
import { cn } from '@/lib/utils'
import { PROJECT_COLOR_PALETTE } from '@/utils/project-colors'
import { InlineColorPickerRow } from '@/components/ui/inline-color-picker-row'
import { PROJECT_ICONS, ProjectIcon } from '@/components/projects/ProjectIcon'
import { PROJECT_ICON_IDS } from '@nexgile/shared/projects/icons'
import type { LoadedProject } from '@nexgile/shared/projects/types'

type FieldKey = 'name' | 'description' | 'workingDirectory' | 'goal' | 'color' | 'icon'

function fieldsOf(project: LoadedProject): Record<FieldKey, string> {
  return {
    name: project.config.name,
    description: project.config.description ?? '',
    workingDirectory: project.config.workingDirectory ?? '',
    goal: project.config.goal ?? '',
    color: project.config.color ?? '',
    icon: project.config.icon ?? '',
  }
}

export function ProjectGeneralSettings({ workspaceId, project }: { workspaceId: string; project: LoadedProject }) {
  const { t } = useTranslation()
  const [edit, setEdit] = React.useState(() => fieldsOf(project))
  const [saving, setSaving] = React.useState(false)
  const shown = React.useRef(fieldsOf(project))

  // A field the person is editing (changed from what was last shown) keeps their text.
  React.useEffect(() => {
    const next = fieldsOf(project)
    const before = shown.current
    setEdit(current => {
      const merged = { ...current }
      for (const key of Object.keys(next) as FieldKey[]) {
        if (current[key] === before[key]) merged[key] = next[key]
      }
      return merged
    })
    shown.current = next
  }, [project])

  const set = (key: FieldKey) => (value: string) => setEdit(prev => ({ ...prev, [key]: value }))

  const pickFolder = async () => {
    try {
      const picked = await window.electronAPI.openFolderDialog?.()
      if (typeof picked === 'string' && picked.trim()) set('workingDirectory')(picked)
    } catch (err) {
      console.error('[ProjectGeneralSettings] Folder picker failed:', err)
    }
  }

  const save = async () => {
    setSaving(true)
    try {
      await window.electronAPI.updateProject(workspaceId, project.config.slug, {
        name: edit.name.trim() || project.config.name,
        // null clears what was saved before (an undefined field never reaches the app's main side)
        description: edit.description.trim() || null,
        goal: edit.goal.trim() || null,
        workingDirectory: edit.workingDirectory.trim() || null,
        // null clears a choice that was saved before (PRJ-11)
        color: edit.color.trim() || null,
        icon: edit.icon || null,
      })
      toast.success(t('projectInfo.saved'))
    } catch (err) {
      console.error('[ProjectGeneralSettings] Save failed:', err)
      toast.error(t('projectInfo.saveFailed'))
    } finally {
      setSaving(false)
    }
  }

  return (
    <div className="space-y-4 px-3.5 py-3.5">
      <Field label={t('projectInfo.title')}>
        <Input value={edit.name} onChange={(e) => set('name')(e.target.value)} placeholder={project.config.name} />
      </Field>
      <Field label={t('projectInfo.goal')} hint={t('projectInfo.goalHint')}>
        <Input value={edit.goal} onChange={(e) => set('goal')(e.target.value)} placeholder={t('projectInfo.goalPlaceholder')} />
      </Field>
      <Field label={t('projectInfo.description')}>
        <Input value={edit.description} onChange={(e) => set('description')(e.target.value)} placeholder={t('projectInfo.descriptionPlaceholder')} />
      </Field>
      <Field label={t('projectInfo.workingDirectory')}>
        <div className="flex gap-2">
          <Input
            value={edit.workingDirectory}
            onChange={(e) => set('workingDirectory')(e.target.value)}
            placeholder={t('projectInfo.workingDirectoryPlaceholder')}
            className="flex-1"
          />
          <Button size="lg" variant="secondary" onClick={() => { void pickFolder() }}>
            <FolderOpen className="size-3.5" />
            {t('projectInfo.workingDirectoryPicker')}
          </Button>
        </div>
      </Field>
      <Field label={t('projectInfo.color')} hint={t('projectInfo.colorHint')}>
        <InlineColorPickerRow
          value={edit.color}
          onChange={set('color')}
          presets={PROJECT_COLOR_PALETTE}
          onClear={() => set('color')('')}
          clearLabel={t('projectInfo.colorClear')}
          customAriaLabel={t('projectInfo.colorCustom')}
        />
      </Field>
      {/* Not a <Field>: its <label> would pass clicks on the hint to the first button */}
      <div>
        <div className="mb-1.5 text-label font-medium text-foreground">{t('projectInfo.icon')}</div>
        <div role="radiogroup" aria-label={t('projectInfo.icon')} className="flex flex-wrap gap-1" data-testid="project-icon-picker">
          <IconChoice label={t('projectInfo.iconNone')} selected={!edit.icon} color={edit.color} onSelect={() => set('icon')('')} />
          {PROJECT_ICON_IDS.map(id => (
            <IconChoice
              key={id}
              id={id}
              label={t(`projectIcon.${id}`)}
              selected={edit.icon === id}
              color={edit.color}
              onSelect={() => set('icon')(id)}
            />
          ))}
        </div>
        <div className="mt-1 text-label-sm text-tertiary">{t('projectInfo.iconHint')}</div>
      </div>
      <div className="flex items-center justify-end gap-3 pt-2">
        <Button variant="primary" onClick={() => { void save() }} disabled={saving}>
          {saving ? t('common.saving') : t('common.save')}
        </Button>
      </div>
    </div>
  )
}

/** One choice of the icon picker (PRJ-11): the glyph in the colour being edited. */
function IconChoice({
  id,
  label,
  selected,
  color,
  onSelect,
}: {
  /** Undefined for the default icon */
  id?: string
  label: string
  selected: boolean
  color: string
  onSelect: () => void
}) {
  const Glyph = id ? PROJECT_ICONS[id as keyof typeof PROJECT_ICONS] : undefined
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      aria-label={label}
      title={label}
      data-icon-choice={id ?? 'default'}
      onClick={onSelect}
      className={cn(
        'motion-press grid size-8 place-items-center rounded-sm border',
        selected ? 'border-accent bg-fill-hover' : 'border-transparent hover:bg-fill-hover'
      )}
    >
      {Glyph ? (
        <Glyph className="size-4" style={{ color: color.trim() || 'var(--text-secondary)' }} aria-hidden="true" />
      ) : (
        <ProjectIcon color={color.trim() || null} className="size-4" />
      )}
    </button>
  )
}

function Field({ label, hint, children }: { label: React.ReactNode; hint?: React.ReactNode; children: React.ReactNode }) {
  return (
    <label className="block">
      <div className="mb-1.5 text-label font-medium text-foreground">{label}</div>
      {children}
      {hint && <div className="mt-1 text-label-sm text-tertiary">{hint}</div>}
    </label>
  )
}
