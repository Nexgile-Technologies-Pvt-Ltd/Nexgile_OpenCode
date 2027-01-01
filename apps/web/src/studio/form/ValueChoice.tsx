/**
 * The values that are known at this place of a run, to choose from (STU-5): what the workflow gets, and the results of the steps before.
 * Those that fit stand first, each with its type. Nobody has to write `${steps.look.output.amount}` by hand, and everybody may.
 */
import { useMemo } from 'react'
import type { TFunction } from 'i18next'
import { useTranslation } from 'react-i18next'
import type { KnownSystems } from '@nexgile/agent-spec/apps'
import { referencesFor, type FormField, type Reference } from '@nexgile/agent-spec/forms'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { groupsOfReference, isOn, type GroupsOn } from '@nexgile/agent-spec/new-parts'
import { partOfPath } from '@nexgile/agent-spec/schema'
import { CONTROL } from './inputs'

export interface ValueChoiceProps {
  files: PackageFiles
  /** What is known of the ready connections. */
  systems?: KnownSystems
  file: string
  field: FormField
  label: string
  /** The titles of the steps, by their ids. */
  titles: ReadonlyMap<string, string>
  /** The new parts that are switched on: a value that came with another one is not offered. */
  groupsOn: GroupsOn
  onChoose(text: string): void
}

export function typeWord(t: TFunction, type: Reference['type']): string {
  // for the Runtime a file is its number, a text. Whoever looks for the file they handed in looks for a file
  if (type.kind === 'text' && type.isFile) return t('studio.form.type.file')
  return type.kind === 'money' && type.currency !== null ? t('studio.form.type.moneyIn', { currency: type.currency }) : t(`studio.form.type.${type.kind}`)
}

/** Where a value comes from, and its name there: `steps.look.output.amount` is "amount" of the step "Look". */
export function originOf(t: TFunction, titles: ReadonlyMap<string, string>, isWorkflow: boolean, { name, step }: Reference): { from: string; name: string } {
  const [root = '', ...rest] = step === undefined ? name.split('.') : name.slice(`steps.${step}.`.length).split('.')
  const from = step !== undefined ? t('studio.form.value.step', { title: titles.get(step) || step })
    : root === 'input' ? t(isWorkflow ? 'studio.form.value.workflowInput' : 'studio.form.value.input') : root === 'output' ? t('studio.form.value.output') : root === 'item' || root === 'index' ? t('studio.form.value.item') : t('studio.form.value.run')
  // A result without a field is the whole of it
  return { from, name: rest.length > 0 ? rest.join('.') : root === 'index' ? t('studio.form.value.index') : t('studio.form.value.whole') }
}

const IS_ONE = /^\$\{[^{}]*\}$/

/** In XML, a value is the text of an element. The new one gets the name of the value, and stands last inside of the element that is there. */
function withElement(text: string, chosen: string): string {
  const name = /([A-Za-z_][\w-]*)\}$/.exec(chosen)?.[1] ?? 'Value'
  const [end = '', space = '', prefix = ''] = /([ \t]*)<\/([\w.-]+:)?[^<>]*>\s*$/.exec(text) ?? []
  const element = `<${prefix}${name}>${chosen}</${prefix}${name}>`
  const before = text.slice(0, text.length - end.length)
  if (end === '') return text === '' ? element : `${text}\n${element}`
  // an element that has each of the others on a line of its own gets this one on a line too
  return before.endsWith('\n') ? `${before}${space}  ${element}\n${end}` : `${before}${space}${element}${end.trimStart()}`
}

/** Whoever ends with one of these goes on with the same word: "ticket-" becomes "ticket-2091", and a path has no space. */
const GOES_ON = /[-_/("“„@=]$/
/** What stands in the field after a choice. Words that a person wrote stay: in a sentence or a condition the value comes behind them. */
export function withValue({ value, takes }: Pick<FormField, 'value' | 'takes'>, chosen: string): string {
  const text = typeof value === 'string' ? value.trimEnd() : ''
  if (takes?.form === 'xml') return withElement(text, chosen)
  const isReplaced = text === '' || takes?.form === 'value' || (takes?.form === 'expression' && IS_ONE.test(text))
  if (isReplaced) return chosen
  // so does a new line that a person has begun
  return takes?.form === 'template' && (GOES_ON.test(String(value)) || String(value).endsWith('\n')) ? `${value}${chosen}` : `${text} ${chosen}`
}

export function ValueChoice({ files, systems, file, field, label, titles, groupsOn, onChoose }: ValueChoiceProps) {
  const { t } = useTranslation()
  const place = field.path.join('.')
  // eslint-disable-next-line react-hooks/exhaustive-deps -- the path is a new list each time
  const references = useMemo(() => referencesFor(files, file, field.path, systems).filter(({ name, text }) => text === field.value || isOn(groupsOfReference(name), groupsOn)), [files, file, place, systems, field.value, groupsOn])
  if (references.length === 0) return null
  const isWorkflow = partOfPath(file)?.part === 'workflows'
  const groups = new Map<string, { text: string; words: string }[]>()
  const others: { text: string; words: string }[] = []
  for (const one of references) {
    const { from, name } = originOf(t, titles, isWorkflow, one)
    const type = one.isOptional ? t('studio.form.value.optional', { type: typeWord(t, one.type) }) : typeWord(t, one.type)
    if (one.fits) groups.set(from, [...(groups.get(from) ?? []), { text: one.text, words: t('studio.form.value.one', { name, type }) }])
    else others.push({ text: one.text, words: t('studio.form.value.oneOf', { name, type, from }) })
  }
  const now = field.takes?.form !== 'template' && field.takes?.form !== 'xml' && references.find(({ text }) => text === field.value)?.text
  return (
    <select
      value={now || ''} aria-label={t('studio.form.value.label', { name: label })} onChange={({ target }) => { if (target.value) onChoose(withValue(field, target.value)) }}
      className={`${CONTROL} h-8 truncate text-secondary`} data-value-choice={references.length}
    >
      <option value="">{t('studio.form.value.choose')}</option>
      {[...groups].map(([from, list]) => <optgroup key={from} label={from}>{list.map(({ text, words }) => <option key={text} value={text}>{words}</option>)}</optgroup>)}
      {others.length > 0 && <optgroup label={t('studio.form.value.others')}>{others.map(({ text, words }) => <option key={text} value={text}>{words}</option>)}</optgroup>}
    </select>
  )
}
