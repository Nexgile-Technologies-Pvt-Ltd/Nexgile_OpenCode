/** The code of a step on the canvas (SBX-2, docs/agents/scripts.md): its language, the text, what it may use, and "Try it" below it. */
import { useId, useMemo, useRef, useState, type ReactNode, type Ref } from 'react'
import { useTranslation } from 'react-i18next'
import type { PictureStep } from '@nexgile/agent-picture'
import { usesOfThing } from '@nexgile/agent-spec/edit'
import { filePath, isScriptLanguage, partOfPath, USUAL_SCRIPT_LIMITS, walkSteps, type ScriptLanguage, type ScriptLimits, type ScriptStep } from '@nexgile/agent-spec/schema'
import { formatNumber } from '../../format'
import { scriptFile } from '../canvas/facts'
import { textOf } from '../code/code-store'
import type { Editing } from '../edit/use-editing'
import type { TriesOf } from '../reshape/use-values'
import { megabytes } from '../try/CodeRuns'
import { ScriptEditor, type ScriptText } from './ScriptEditor'
import { TryScript } from './TryScript'

const LANGUAGE: Readonly<Record<ScriptLanguage, string>> = { python: 'studio.form.choice.language_python', javascript: 'studio.form.choice.language_javascript' }
/** What a script of this language can use. */
const HAS: Readonly<Record<ScriptLanguage, string>> = { python: 'studio.script.has.python', javascript: 'studio.script.has.javascript' }

interface CodeProps {
  editing: Editing
  file: string
  language: ScriptLanguage
  title: string
  /** Of the step. Null: the file is shown without one. */
  limits: ScriptLimits | null
  /** So many other steps have the same file. */
  others?: number
  onTyped?(text: string): void
  text?: Ref<ScriptText>
  children?: ReactNode
}

function Code({ editing, file, language, title, limits, others = 0, onTyped, text, children }: CodeProps) {
  const { t } = useTranslation()
  const id = useId()
  const { seconds, memory_mb: memory } = { ...USUAL_SCRIPT_LIMITS, ...limits }
  return (
    <section aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-script={file}>
      <header className="flex min-w-0 flex-wrap items-center gap-x-2 gap-y-1">
        <h4 id={`${id}-title`} className="text-label font-medium">{t('studio.script.title')}</h4>
        <span className="rounded-md bg-accent/10 px-1.5 py-0.5 text-label-sm font-medium text-accent" data-script-language={language}>{t(LANGUAGE[language])}</span>
        <span dir="ltr" className="min-w-0 font-mono text-label-sm text-secondary wrap-anywhere">{file}</span>
      </header>
      {others > 0 && <p className="text-label-sm text-secondary" data-script-shared={others}>{t('studio.script.shared', { count: others })}</p>}
      <ScriptEditor key={file} ref={text} editing={editing} file={file} title={title} onTyped={onTyped} />
      <div className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
        <p className="font-medium" data-script-limits="">{limits === null ? t('studio.script.sealed') : t('studio.script.limits', { seconds: formatNumber(seconds), memory: megabytes(memory * 1024 * 1024) })}</p>
        <p>{t(HAS[language])} {t('studio.script.more')}</p>
      </div>
      {children}
    </section>
  )
}

/** A script by itself, for a page that shows a file of the package. */
export function ScriptOfFile({ editing, file, title }: Pick<CodeProps, 'editing' | 'file' | 'title'>) {
  const language = partOfPath(file)?.part
  return isScriptLanguage(language) ? <Code editing={editing} file={file} language={language} title={title} limits={null} /> : null
}

export interface ScriptFormProps {
  editing: Editing
  step: PictureStep
  /** The file of the workflow. */
  path: string
  title: string
  tries: TriesOf | null
}

/** Nothing while the step names no file that is there: its form says what is missing. */
export function ScriptForm({ editing, step, path, title, tries }: ScriptFormProps) {
  const { t } = useTranslation()
  const { files, model } = editing
  const file = scriptFile(step.value)
  const workflow = partOfPath(path)?.id ?? ''
  const script = useRef<ScriptText>(null)
  const [typed, setTyped] = useState<{ file: string; text: string } | null>(null)
  const whole = useMemo(() => {
    let found: ScriptStep | null = null
    const flow = Object.hasOwn(model.workflows, workflow) ? model.workflows[workflow]! : null
    if (flow) walkSteps(flow, (one) => { if (one.kind === 'script' && one.id === step.id) found ??= one })
    return found as ScriptStep | null
  }, [model, workflow, step.id])
  const others = useMemo(() => {
    const part = file === null ? null : partOfPath(file)
    if (!part?.id) return 0
    return new Set(usesOfThing(files, part.part, part.id).filter((use) => use.step && !(use.step.id === step.id && use.file === path)).map((use) => `${use.file}\n${use.step!.id}`)).size
  }, [files, file, path, step.id])
  const { language } = step.value
  const kept = file === null ? undefined : textOf(files, file)
  if (file === null || kept === undefined || !isScriptLanguage(language)) return null
  const isWhole = whole !== null && filePath(whole.language, whole.script) === file
  return (
    <Code editing={editing} file={file} language={language} title={title} limits={whole?.limits ?? {}} others={others} text={script} onTyped={(text) => setTyped({ file, text })}>
      {tries && (isWhole
        ? <TryScript key={`${workflow}/${whole.id}`} editing={editing} tries={tries} workflow={workflow} step={whole} script={script} text={typed?.file === file ? typed.text : kept} />
        : <p className="border-t border-border pt-3 text-label-sm text-secondary" data-script-not-whole="">{t('studio.script.try.notWhole')}</p>)}
    </Code>
  )
}
