/** The form of a place in a file, connected with the commands: each finished change is one step for undo, with words that say what it was. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formAt } from '@nexgile/agent-spec/forms'
import type { StepAt } from '@nexgile/agent-spec/edit'
import { partOfPath, type Json, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { isError } from '../canvas/picture'
import { FieldForm, type FieldFormProps } from '../form/FieldForm'
import type { Editing } from './use-editing'

export interface ThingFormProps extends Pick<FieldFormProps, 'first' | 'last' | 'isHidden'> {
  editing: Editing
  file: string
  path: StepPath
  /** The step that stands at this path. */
  step?: StepAt
  /** What the person knows it by. */
  title: string
  onOpen(part: PartName, id: string): void
  onNew(part: PartName, use: (id: string) => void): void
  /** The name in the files is another one now. */
  onRenamed(id: string): void
}

const NEXT_TO_LAST = ['description'] as const
export function ThingForm({ editing, file, path, step, title, onOpen, onNew, onRenamed, first = ['title'], last = NEXT_TO_LAST, isHidden }: ThingFormProps) {
  const { t } = useTranslation()
  const { files, findings, run, isLocked } = editing
  const { part } = partOfPath(file)!
  // The path is a new list each time the page is drawn
  const place = path.join('.')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const field = useMemo(() => formAt(files, file, path), [files, file, place])
  const problems = useMemo(() => {
    const found = new Map<string, string>()
    for (const finding of findings) if (finding.file === file && isError(finding) && !found.has(finding.path.join('.'))) found.set(finding.path.join('.'), finding.message)
    return found
  }, [findings, file])
  if (!field) return <p className="text-label-sm text-secondary" data-not-readable="">{t('studio.canvas.notReadable', { file })}</p>
  const onSet = (at: StepPath, value: Json | undefined, label: string) => {
    const own = at.slice(path.length)
    const done = run({ do: 'setField', file, ...(step === undefined ? { path: at } : { step, path: own }), ...(value !== undefined && { value }) }, t(value === undefined ? 'studio.edit.did.taken' : 'studio.edit.did.changed', { field: label, title }))
    if (done && own.length === 1 && own[0] === (part === 'skills' ? 'name' : 'id') && typeof value === 'string') onRenamed(value)
    return done !== null
  }
  return (
    <FieldForm
      field={field} title={title} files={files} file={file} part={part} disabled={isLocked} first={first} last={[...last, 'id']} onSet={onSet} onOpen={onOpen} onNew={onNew} isHidden={isHidden}
      problemAt={(at) => (at.length > path.length ? (problems.get(at.join('.')) ?? null) : null)}
    />
  )
}
