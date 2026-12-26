/**
 * The General settings form's fields (PRJ-02, PRJ-11): what a Save sends, and what a reload of the
 * project (any `projects:changed`) does to the form.
 *
 * The form keeps the values it counts as shown: those it loaded, then those it last saved. A reload
 * refreshes a field still as shown and leaves a field the person has changed since. A Save's own
 * reload can reach the page after the person has typed again (a field emptied right after Save):
 * the field is measured against what was saved, not against what was loaded before, so it keeps the
 * person's text.
 */
import type { LoadedProject } from '@nexgile/shared/projects/types'

export type FieldKey = 'name' | 'description' | 'workingDirectory' | 'goal' | 'color' | 'icon'
export type GeneralFields = Record<FieldKey, string>

export interface GeneralPatch {
  name: string
  description: string | null
  goal: string | null
  workingDirectory: string | null
  color: string | null
  icon: string | null
}

export function fieldsOf(project: LoadedProject): GeneralFields {
  return {
    name: project.config.name,
    description: project.config.description ?? '',
    workingDirectory: project.config.workingDirectory ?? '',
    goal: project.config.goal ?? '',
    color: project.config.color ?? '',
    icon: project.config.icon ?? '',
  }
}

/** The form once the project reloads as `next`: a field still as `shown` takes the new value */
export function reloadedFields(current: GeneralFields, shown: GeneralFields, next: GeneralFields): GeneralFields {
  const merged = { ...current }
  for (const key of Object.keys(next) as FieldKey[]) {
    if (current[key] === shown[key]) merged[key] = next[key]
  }
  return merged
}

/** What Save sends: null clears what was saved before (an undefined field never reaches the app's main side) */
export function savePatch(edit: GeneralFields, currentName: string): GeneralPatch {
  return {
    name: edit.name.trim() || currentName,
    description: edit.description.trim() || null,
    goal: edit.goal.trim() || null,
    workingDirectory: edit.workingDirectory.trim() || null,
    // null clears a choice that was saved before (PRJ-11)
    color: edit.color.trim() || null,
    icon: edit.icon || null,
  }
}

/** The fields as a Save leaves them, which the form then counts as shown */
export function savedFields(patch: GeneralPatch): GeneralFields {
  return {
    name: patch.name,
    description: patch.description ?? '',
    workingDirectory: patch.workingDirectory ?? '',
    goal: patch.goal ?? '',
    color: patch.color ?? '',
    icon: patch.icon ?? '',
  }
}

/** The form once Save is pressed: an emptied name keeps the one it had, and the field says so instead of staying blank under "saved". */
export function fieldsAfterSave(edit: GeneralFields, saved: GeneralFields): GeneralFields {
  return edit.name.trim() ? edit : { ...edit, name: saved.name }
}
