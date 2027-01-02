/**
 * What a step that reshapes data gives (FLW-3): each result in words and with what the last try makes of it, and a form for the ways that people
 * use most. What a form cannot say is written by hand below, in the general form of the package.
 */
import { useEffect, useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { CalendarDays, Combine, FileSpreadsheet, Pencil, PieChart, Sigma, Trash2, type LucideIcon } from 'lucide-react'
import type { Json } from '@nexgile/agent-spec/expr'
import { lookAt } from '@nexgile/agent-spec/files'
import { resultsNow } from '@nexgile/agent-spec/forms'
import type { StepAt } from '@nexgile/agent-spec/edit'
import { partOfPath, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import type { PictureStep } from '@nexgile/agent-picture'
import { formatDateTime } from '../../format'
import { dropSecondClick } from '../../settings/components/second-click'
import { ShellLink } from '../../shell/ShellLink'
import type { Context } from '../canvas/facts'
import { speakerOf } from '../changes/phrase'
import { resultWords } from '../data-words'
import { LINK, Problem } from '../changes/parts'
import { PANEL_BUTTON } from '../edit/panel'
import { type OnNew, ThingForm } from '../edit/ThingForm'
import type { Editing } from '../edit/use-editing'
import { typeWord } from '../form/ValueChoice'
import { SUMMARY } from '../layout'
import { isGroup, keepUnsent, unsentOf } from '../unsent'
import { expressionWords } from '../words'
import { Outcome } from './Outcome'
import { RecipeForm, type Draft } from './RecipeForm'
import { madeBy, NEW, RECIPE_KINDS, recipeOf, type Recipe, type RecipeKind, type Written } from './recipes'
import { rowsOfExamples, useExamples } from './use-examples'
import { useValues, type TriesOf } from './use-values'

const ICONS: Readonly<Record<RecipeKind, LucideIcon>> = { merge: Combine, sums: Sigma, share: PieChart, days: CalendarDays, rows: FileSpreadsheet }
/** One that this version of the page has kept. */
const isDraft = (kept: unknown): kept is Draft =>
  isGroup(kept) && typeof kept.name === 'string' && isGroup(kept.recipe) && Object.hasOwn(NEW, String(kept.recipe.kind)) && Object.entries(NEW[kept.recipe.kind as RecipeKind]).every(([name, value]) => typeof (kept.recipe as Record<string, unknown>)[name] === typeof value)

export interface ResultsFormProps {
  editing: Editing
  context: Context
  step: PictureStep
  at: StepAt
  /** The file of the workflow. */
  file: string
  tries: TriesOf
  onOpen(part: PartName, id: string): void
  onNew: OnNew
}

export function ResultsForm({ editing, context, step, at, file, tries, onOpen, onNew }: ResultsFormProps) {
  const { t } = useTranslation()
  const { files, model, run, isLocked, groupsOn } = editing
  const hasFiles = groupsOn.has('fil')
  const id = useId()
  const section = useRef<HTMLElement>(null)
  const title = step.title || t('studio.canvas.noTitle')
  const saying = speakerOf(t, context.titles)
  const results = isGroup(step.value.results) ? step.value.results : {}
  const names = Object.keys(results)
  const workflow = partOfPath(file)?.id ?? ''
  const zone = useMemo(() => (lookAt(files, file)?.value as { time_zone?: unknown } | undefined)?.time_zone, [files, file])
  const values = useValues(tries, workflow, model, zone)
  const path = step.path.join('.')
  const kept = `reshape.${tries.projectId}.${workflow}.${step.id}`
  const examples = useExamples(kept, tries.examples)
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
  const seen = useMemo(() => resultsNow(files, file, step.path, { values: values.now, examples: rowsOfExamples(examples.files) }), [files, file, path, values.now, examples.files])

  /** The rows of a file have a form only where files are switched on. */
  const formOf = <One extends { recipe: Recipe | null } | null>(one: One): One | null => (one?.recipe?.kind === 'rows' && !hasFiles ? null : one)
  // What somebody has chosen and not put in yet is there again after another page or a new sign-in
  const [draft, setDraft] = useState<Draft | null>(() => formOf(unsentOf(kept, isDraft)))
  const [byHand, setByHand] = useState<string | null>(null)
  const change = (next: Draft | null) => {
    keepUnsent(kept, next)
    setDraft(next)
  }
  /** What gets the focus as soon as it is drawn: at once after a press, so that the second one of a double click does not come before it. */
  const wanted = useRef<string | null>(null)
  useEffect(() => {
    const target = wanted.current === null ? null : section.current?.querySelector<HTMLElement>(wanted.current)
    if (!target) return
    wanted.current = null
    target.focus()
  })
  const focusOn = (what: string) => { wanted.current = what }
  const focusForm = () => focusOn('[data-recipe] :is(input, select):enabled')
  const begin = (kind: RecipeKind) => {
    setByHand(null)
    change({ was: null, name: '', from: null, recipe: NEW[kind] })
    focusForm()
  }
  const open = (name: string) => {
    const recipe = formOf({ recipe: recipeOf(results[name]) })?.recipe ?? null
    setByHand(recipe ? null : name)
    change(recipe && { was: name, name, from: JSON.stringify(results[name]), recipe })
    if (recipe) focusForm()
    else focusOn(`[data-result="${CSS.escape(name)}"] [data-by-hand] :is(input, select, textarea):enabled`)
  }
  const close = () => {
    const back = draft?.was == null ? `[data-new-recipe="${draft?.recipe.kind}"]` : `[data-result="${CSS.escape(draft.was)}"] [data-change-result]`
    change(null)
    focusOn(back)
  }
  const put = (name: string, result: Written): boolean => {
    const done = run({ do: 'setField', file, step: at, path: ['results', name], value: result as Json }, t('studio.edit.did.changed', { field: name, title }))
    if (done === null) return false
    // Below the pointer stands something else now, and a double click would press it
    dropSecondClick(window)
    change(null)
    focusOn(`[data-result="${CSS.escape(name)}"] [data-change-result]`)
    return true
  }
  const take = (name: string) => {
    const next = names[names.indexOf(name) + 1] ?? names[names.indexOf(name) - 1]
    if (run({ do: 'setField', file, step: at, path: ['results', name] }, t('studio.edit.did.taken', { field: name, title })) === null) return
    dropSecondClick(window)
    if (draft?.was === name) change(null)
    focusOn(next === undefined ? '[data-new-recipe]' : `[data-result="${CSS.escape(next)}"] [data-change-result]`)
  }
  const form = draft && <RecipeForm editing={editing} context={context} file={file} path={step.path} step={step.id} results={results} values={values} examples={examples} draft={draft} onDraft={change} onDone={put} onClose={close} />
  /** The result that is changed may be gone meanwhile: what the person has chosen is still there then. */
  const isWithResult = draft?.was != null && Object.hasOwn(results, draft.was)
  const texts = JSON.stringify([results, draft?.recipe ?? null])
  const cut = values.last ? [...values.last.cut].filter((one) => texts.includes(`steps.${one}.output`)) : []

  return (
    <section ref={section} aria-labelledby={`${id}-title`} className="flex min-w-0 flex-col gap-3 rounded-md border border-border p-3" data-results={names.length} data-values={values.state}>
      <h4 id={`${id}-title`} className="text-label font-medium">{t('studio.reshape.title')}</h4>
      <div role="status" className="flex min-w-0 flex-col gap-1 text-label-sm text-secondary">
        {values.state === 'reading' && <p>{t('studio.reshape.reading')}</p>}
        {values.state === 'none' && <p>{t('studio.reshape.noTry')} <ShellLink href={tries.hrefOf(null)} className={LINK} data-to-try="">{t('studio.reshape.tryIt')}</ShellLink></p>}
        {values.state === 'there' && <p>{t('studio.reshape.withTry', { time: formatDateTime(values.last!.startedAt) })} <ShellLink href={tries.hrefOf(values.last!.tryId)} className={LINK} data-to-try="">{t('studio.reshape.openTry')}</ShellLink></p>}
        {[...examples.files].map(([one, { name }]) => one !== '' && <p key={one} className="wrap-anywhere" data-with-example={name}>{t('studio.reshape.rows.with', { file: expressionWords(t, one, context.titles), name })}</p>)}
        {cut.map((one) => <p key={one} className="wrap-anywhere" data-cut-step={one}>{t('studio.reshape.cut', { title: context.titles.get(one) ?? one })}</p>)}
      </div>
      {values.state === 'failed' && <Problem error={values.error} onRetry={values.again} />}
      {names.length === 0 && draft === null && <p className="text-label-sm text-secondary" data-no-results="">{t('studio.reshape.none')}</p>}
      {names.length > 0 && (
        <ul role="list" className="flex min-w-0 flex-col gap-3">
          {names.map((name, nth) => {
            const now = seen.get(name)
            return (
              <li key={name} className="flex min-w-0 flex-col gap-1.5 border-t border-border pt-3" data-result={name}>
                <p className="flex min-w-0 flex-wrap items-baseline gap-x-2"><strong id={`${id}-result-${nth}`} dir="auto" className="min-w-0 text-label font-medium wrap-anywhere">{name}</strong>{now?.type && now.type.kind !== 'unknown' && <span className="text-label-sm text-secondary">{typeWord(t, now.type)}</span>}</p>
                <p dir="auto" className="text-label-sm text-secondary wrap-anywhere">{results[name] === '' ? t('studio.reshape.empty') : resultWords(results[name] as Json | undefined, saying)}</p>
                {now && results[name] !== '' && now.errors.map(({ path: where, message }) => <p key={`${where.join('.')} ${message}`} dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-result-error="">{message}</p>)}
                {draft?.was === name ? form : now && <Outcome name={name} now={now} first={madeBy(recipeOf(results[name]))} />}
                {byHand === name && (
                  <div className="min-w-0 rounded-md border border-accent p-3" data-by-hand="">
                    <ThingForm editing={editing} file={file} path={[...step.path, 'results', name]} title={name} asksWay onOpen={onOpen} onNew={onNew} onRenamed={() => {}} />
                  </div>
                )}
                {draft?.was !== name && (
                  <div className="flex flex-wrap gap-2">
                    {byHand === name
                      ? <button type="button" aria-describedby={`${id}-result-${nth}`} onClick={() => { setByHand(null); focusOn(`[data-result="${CSS.escape(name)}"] [data-change-result]`) }} className={PANEL_BUTTON} data-close-by-hand="">{t('studio.reshape.close')}</button>
                      : <button type="button" disabled={isLocked} onClick={() => open(name)} aria-label={t('studio.reshape.changeOf', { name })} className={PANEL_BUTTON} data-change-result=""><Pencil aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.reshape.change')}</button>}
                    <button type="button" disabled={isLocked} onClick={() => take(name)} aria-label={t('studio.reshape.takeOf', { name })} className={`${PANEL_BUTTON} text-destructive`} data-take-result=""><Trash2 aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.reshape.take')}</button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      )}
      {!isWithResult && form}
      {draft === null && (
        <div role="group" aria-label={t('studio.reshape.add')} className="flex min-w-0 flex-col gap-2 border-t border-border pt-3">
          <p className="text-label-sm font-medium text-secondary">{t('studio.reshape.add')}</p>
          {RECIPE_KINDS.filter((kind) => kind !== 'rows' || hasFiles).map((kind) => {
            const Icon = ICONS[kind]
            return (
              <button key={kind} type="button" disabled={isLocked} onClick={(event) => { if (event.detail < 2) begin(kind) }} className={`${PANEL_BUTTON} !justify-start text-start`} data-new-recipe={kind}>
                <Icon aria-hidden="true" className="size-4 shrink-0" /><span className="min-w-0 wrap-anywhere">{t(`studio.reshape.${kind}.title`)}</span>
              </button>
            )
          })}
        </div>
      )}
      <details className="min-w-0" data-results-by-hand="">
        <summary className={SUMMARY}>{t('studio.reshape.byHand')}</summary>
        <div className="mt-3 flex min-w-0 flex-col gap-3">
          <p className="text-label-sm text-secondary">{t('studio.reshape.byHandAbout')}</p>
          <ThingForm editing={editing} file={file} path={step.path} step={at} title={title} isHidden={(one) => one.length === step.path.length + 1 && one.at(-1) !== 'results'} onOpen={onOpen} onNew={onNew} onRenamed={() => {}} />
        </div>
      </details>
    </section>
  )
}
