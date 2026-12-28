/** The form of a place in a file, connected with the commands: each finished change is one step for undo, with words that say what it was. */
import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { formAt } from '@nexgile/agent-spec/forms'
import type { StepAt } from '@nexgile/agent-spec/edit'
import { lookAt } from '@nexgile/agent-spec/files'
import { partOfPath, type Json, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { isError, pictureOf } from '@nexgile/agent-picture'
import { titlesOf } from '../canvas/facts'
import { FieldForm, type FieldFormProps } from '../form/FieldForm'
import { fieldOfKind, isOfBases, isOfContentRules, isOfOtherKind } from '../form/labels'
import { followsOf } from '../ready/systems'
import { ABOUT_RIGHTS } from './AllowIt'
import { CalculateRow } from './CalculateRow'
import { isAboutMail, MailPreview } from './MailPreview'
import type { Editing } from './use-editing'

export interface ThingFormProps extends Pick<FieldFormProps, 'first' | 'last' | 'opened' | 'isHidden' | 'asksWay'> {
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
const CALCULATE: StepPath = ['calculate']
const LIMITS = ['seconds', 'memory_mb'] as const
export function ThingForm({ editing, file, path, step, title, onOpen, onNew, onRenamed, first = ['title'], last = NEXT_TO_LAST, opened, isHidden, asksWay }: ThingFormProps) {
  const { t } = useTranslation()
  const { files, findings, run, isLocked, hasMails, hasConnections, hasBases, hasFiles, hasScripts, hasContentRules, systems } = editing
  const { part } = partOfPath(file)!
  // The path is a new list each time the page is drawn
  const place = path.join('.')
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const field = useMemo(() => formAt(files, file, path, systems), [files, file, place, systems])
  const problems = useMemo(() => {
    const found = new Map<string, string>()
    for (const finding of findings) if (finding.file === file && isError(finding) && !ABOUT_RIGHTS.has(finding.code) && !found.has(finding.path.join('.'))) found.set(finding.path.join('.'), finding.message)
    return found
  }, [findings, file])
  const titles = useMemo(() => (part === 'workflows' ? titlesOf(pictureOf(file, lookAt(files, file)?.value)) : undefined), [part, files, file])
  const kind = part === 'connections' && field?.input.kind === 'group' ? field.input.fields.find((one) => one.path.at(-1) === 'kind')?.value : undefined
  const call = part === 'reads' ? (lookAt(files, file)?.value as { call?: unknown } | undefined)?.call : undefined
  if (!field) return <p className="text-label-sm text-secondary" data-not-readable="">{t('studio.canvas.notReadable', { file })}</p>
  const onSet = (at: StepPath, value: Json | undefined, label: string) => {
    const own = at.slice(path.length)
    const set = { do: 'setField', file, ...(step === undefined ? { path: at } : { step, path: own }), ...(value !== undefined && { value }) } as const
    // Nothing takes a final action back, so that is no second question
    const follows = part === 'actions' && own.join('.') === 'effect' && value === 'final' ? [{ do: 'setField' as const, file, path: ['undo'], value: null }] : followsOf(files, systems, { part, file }, at, value).map((one) => ({ do: 'setField' as const, file, ...one }))
    const done = run([set, ...follows], t(value === undefined ? 'studio.edit.did.taken' : 'studio.edit.did.changed', { field: label, title }))
    if (done && own.length === 1 && own[0] === (part === 'skills' ? 'name' : 'id') && typeof value === 'string') onRenamed(value)
    return done !== null
  }
  const calculates = part === 'agents' && path.length === 0 ? (lookAt(files, file)?.value as { calculate?: Json } | null | undefined)?.calculate : undefined
  const isCalculating = (at: StepPath) => part === 'agents' && at.length === 1 && at[0] === 'calculate'
  /** Among the tools of an agent, where nobody has to look for it. */
  const calculateRow = () => (
    <CalculateRow value={calculates} disabled={isLocked} problem={problems.get('calculate') ?? null} onSet={(value) => void onSet(['calculate'], value, t('studio.edit.calculate'))}>
      <ThingForm editing={editing} file={file} path={CALCULATE} title={t('studio.edit.calculate')} onOpen={onOpen} onNew={onNew} onRenamed={onRenamed} opened={LIMITS} />
    </CalculateRow>
  )
  return (
    <FieldForm
      field={field} title={title} files={files} file={file} part={part} titles={titles} hasConnections={hasConnections} hasBases={hasBases} hasFiles={hasFiles} systems={systems} disabled={isLocked} first={first} last={[...last, 'id']} opened={kind === undefined ? opened : [...(opened ?? []), ...fieldOfKind(kind)]} onSet={onSet} onOpen={onOpen} onNew={onNew} asksWay={asksWay}
      // What the package has shows in any case: it holds, whatever is offered here
      isHidden={(at, one) => (isHidden?.(at, one) ?? false) || isCalculating(at) || (one.value === undefined && ((!hasMails && isAboutMail(part, at, path)) || (!hasBases && isOfBases(part, at, call)) || (!hasContentRules && isOfContentRules(part, at)) || (kind !== undefined && isOfOtherKind(at.at(-1), kind))))}
      below={(at, one) => (part === 'agents' && at.join('.') === 'tools' ? (hasScripts || calculates !== undefined) && calculateRow() : one.value !== undefined && hasMails && at.at(-1) === 'mail' && isAboutMail(part, at, path) && <MailPreview model={editing.model} file={file} path={at} />)}
      problemAt={(at) => (at.length > path.length ? (problems.get(at.join('.')) ?? null) : null)}
    />
  )
}
