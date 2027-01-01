/**
 * The form of any place of a package (STU-5): `formAt` of `@nexgile/agent-spec/forms` says which fields there are, and this shows them.
 *
 * What is written and what has to be there is shown, everything else is offered below as "More". Nothing is filled in for the person, and a
 * field that this version does not know is shown and stays as it is. Each finished change is one call of `onSet`.
 */
import { createContext, useContext, useEffect, useId, useMemo, useRef, useState, type MouseEvent, type ReactNode, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, ChevronRight, CircleHelp, Plus, X } from 'lucide-react'
import { formAt, isSettled, isWord, newEntry, textOfValue, valueInWay, waysOfEntry, type FormField, type Named } from '@nexgile/agent-spec/forms'
import type { KnownSystems } from '@nexgile/agent-spec/apps'
import type { PackageFiles } from '@nexgile/agent-spec/files'
import { groupsOfField, groupsOfWay, groupsOfWord, type GroupsOn, isOn, waysGroup } from '@nexgile/agent-spec/new-parts'
import { FIELD_NAME_PATTERN, ID_PATTERN, type Json, type PartName, type StepPath } from '@nexgile/agent-spec/schema'
import { focusSoon, isFocusLost } from '@nexgile/ui/focus-soon'
import { FOCUS } from '../changes/parts'
import { FilesField } from '../given/FilesField'
import { isGiven, isMadeUp } from '../given/given'
import { useFileDesk } from '../given/kept-files'
import { AnyInput, ChoiceInput, CONTROL, NumberInput, RowsInput, TextInput, type ControlProps } from './inputs'
import { partWord } from '../edit/things'
import { choiceWord, fieldWord, wayWord } from './labels'
import { ValueChoice } from './ValueChoice'

export interface FormContext {
  files: PackageFiles
  file: string
  part: PartName
  disabled: boolean
  /** One finished change. Without a value the field is taken away. `label` is what the person knows the field by. False: it was refused. */
  onSet(path: StepPath, value: Json | undefined, label: string): boolean | void
  /** Opens the form of a thing that a field names. */
  onOpen?(part: PartName, id: string): void
  /** Makes a new thing of this kind for a field: `use` puts its name in. `at`: where the field stands. */
  /** `kind`: of a connection, where only one kind of it fits. */
  onNew?(part: PartName, use: (id: string) => void, at: StepPath, kind?: string): void
  /** The first sentence of the check about exactly this field. */
  problemAt?(path: StepPath): string | null
  /** The titles of the steps of this workflow, by their ids: a value to choose is called by the step that gives it. */
  titles?: ReadonlyMap<string, string>
  /** The new parts that are switched on for this organisation. What came with another one shows where the file has it, and is not offered. */
  groupsOn?: GroupsOn
  /** What is known about the ready connections: their names, and what the systems of this package can do. */
  systems?: KnownSystems
  /** Fields that the page shows in its own way, or not at all. */
  isHidden?(path: StepPath, field: FormField): boolean
  /** What the page shows below a field, such as how somebody will read it. */
  below?(path: StepPath, field: FormField): ReactNode
  /** Another way to a value than writing it, which the page has for this field: what a company has set up in one of its systems (CNX-7). */
  offers?(field: FormField, label: string, set: (value: Json | undefined) => void): ReactNode
  /** Where the names are not in the files, such as in a map of thousands of entries: what somebody finds them with. Null: the list of the names in the files. */
  named?(of: readonly Named[], control: ControlProps, name: string, set: (name: string | undefined) => void): ReactNode | null
  /** What the page calls a field, where it has another word than Studio. */
  calls?(field: FormField): string | null
  /** What the page says about a field, where the words of the format are about the files of a package. */
  explains?(field: FormField): string | null
  /** The form has a button of its own that saves. A text is taken with each sign then: a word about it that goes when the person leaves the field would move that button away from under their press. */
  asTyped?: boolean
}

/** `depth`: how long the path to the form itself is. */
const Context = createContext<(FormContext & { depth: number }) | null>(null)
const useForm = () => useContext(Context)!
/**
 * Names a field inside the form. The place of a step in its file changes when somebody puts another one before it, and what a person is
 * just writing has to survive that.
 */
const useKeyOf = () => {
  const { depth } = useForm()
  return (path: StepPath): string => path.slice(depth).join('.')
}
const NONE_ON: GroupsOn = new Set()
const isFields = (value: unknown): value is Record<string, Json> => typeof value === 'object' && value !== null && !Array.isArray(value)
const isEmpty = (value: unknown) => value === undefined || value === null || value === ''

/** Expressions that say yes or no. The others give a value. */
const DECIDES: ReadonlySet<string> = new Set(['when', 'until', 'expect', 'expr'])
/** What a text looks like in a field where the usual example of its form would lead astray. */
const EXAMPLE_IN: Partial<Record<string, string>> = { of: '${input.letter}', items: '${input.list}', good_from: '4.5' }
const NO_TITLES: ReadonlyMap<string, string> = new Map()

const exampleOf = (form: Parameters<typeof TextInput>[0]['form'], field: string): string | undefined => EXAMPLE_IN[field] ?? (form === 'expression' && !DECIDES.has(field) ? '${input.amount}' : undefined)

const LABEL = 'text-label-sm font-medium text-secondary'
const SMALL = `grid size-7 shrink-0 place-items-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground disabled:opacity-40 ${FOCUS}`
const CHIP = `inline-flex min-h-7 items-center gap-1 rounded-md border border-dashed border-[color:var(--border-control)] px-2 py-0.5 text-start text-label-sm hover:bg-fill-hover disabled:opacity-50 ${FOCUS}`
/** The second click of a double click does nothing: it would add a second one. */
const once = (act: () => void) => (event: MouseEvent) => { if (event.detail < 2) act() }

/** The word that says which form a group has, for the words of its fields. */
const kindOf = (field: FormField | undefined): string | undefined => {
  if (!field || !isFields(field.value)) return undefined
  const { kind } = field.value
  // steps of a browser are something else than the links that a question about objects follows
  return typeof kind === 'string' ? kind : 'browse' in field.value ? 'browse' : undefined
}
function useLabel() {
  const { t } = useTranslation()
  const { part, calls } = useForm()
  return (field: FormField, group?: FormField): string => {
    const own = calls?.(field)
    if (own) return own
    if (field.title) return field.title
    if (typeof field.name === 'number') return t('studio.form.entry', { number: field.name + 1 })
    // Names that a person chose, and the ones of an input, are no words of the format
    if (field.isFree || group?.input.kind === 'named') return field.name
    return fieldWord(t, part, field.path, kindOf(group))
  }
}

/** The files of a test in this field. Null: it shows as any other value, because it holds something else, or because nobody can choose files here. */
function useFilesIn({ input, value }: FormField) {
  const desk = useFileDesk()
  if (input.kind !== 'file' || !desk) return null
  const files = value === undefined || value === null ? [] : input.isMany ? value : [value]
  return Array.isArray(files) && files.every((one) => isGiven(one) && isMadeUp(one)) ? { desk, files, input } : null
}

/** The field after which the focus goes to, as soon as it is there. */
function useFocusOn() {
  const keyOf = useKeyOf()
  const root = useRef<HTMLDivElement>(null)
  const wanted = useRef<string | null>(null)
  useEffect(() => {
    if (wanted.current === null) return
    const field = root.current?.querySelector(`[data-field="${CSS.escape(wanted.current)}"]`)
    // What a person writes in comes first: before it stands the question mark that explains the field
    const target = field?.querySelector<HTMLElement>(':is(input, select, textarea):not([disabled])') ?? field?.querySelector<HTMLElement>('button:not([disabled], [data-about])')
    if (!target) return
    wanted.current = null
    target.focus()
  })
  return { root, focusOn: (path: StepPath) => { wanted.current = keyOf(path) } }
}

/**
 * What had the focus may be gone after a change: the focus goes to the last thing in the group that `what` names then. A group inside this
 * one has such things too, and stands before its own.
 */
const whenLost = (group: RefObject<HTMLElement>, what: string) =>
  focusSoon(() => (isFocusLost() ? [...(group.current?.querySelectorAll<HTMLElement>(what) ?? [])].at(-1) : null))

export interface FieldFormProps extends FormContext {
  /** The place that is shown: a step, or a whole file. */
  field: FormField
  /** What it is called. A file that is one text has no other name for its field. */
  title: string
  /** These fields come first, in this order. The others follow in the order of the format. */
  first?: readonly string[]
  last?: readonly string[]
  /** Fields that nobody has to press "+" for. */
  opened?: readonly string[]
  /** Where the place can have several forms, the person chooses here which one. Without it, something around this form says so, such as the kind of a step. */
  asksWay?: boolean
}

export function FieldForm({ field, title, first, last, opened, asksWay, ...context }: FieldFormProps) {
  return (
    <Context.Provider value={{ ...context, depth: field.path.length }}>
      <Input field={field} first={first} last={last} opened={opened} label={title} isRoot asksWay={asksWay} />
    </Context.Provider>
  )
}

// --- One field -------------------------------------------------------------------------------------------------------------------------

function Row({ field, group, isOpened = false, onTaken }: { field: FormField; group?: FormField; isOpened?: boolean; onTaken?(): void }) {
  const { t } = useTranslation()
  const keyOf = useKeyOf()
  const form = useForm()
  const labelOf = useLabel()
  const id = useId()
  const [isAsked, setIsAsked] = useState(false)
  const label = labelOf(field, group)
  const about = form.explains?.(field) ?? field.about
  const isMissing = field.isRequired && field.value === undefined
  // The word "Missing" says it already
  const problem = isMissing ? null : (form.problemAt?.(field.path) ?? null)
  const describedBy = [isMissing && `${id}-missing`, about && `${id}-about`, problem && `${id}-problem`].filter(Boolean).join(' ') || undefined
  const canTake = !field.isRequired && !field.isMark && field.value !== undefined
  const hasFiles = useFilesIn(field) !== null
  const isGroup = (hasFiles || ['group', 'named', 'list', 'steps'].includes(field.input.kind)) && field.ways.length === 0
  return (
    <div className="flex min-w-0 flex-col gap-1" role={isGroup ? 'group' : undefined} aria-labelledby={isGroup ? `${id}-label` : undefined} aria-describedby={isGroup ? describedBy : undefined} data-field={keyOf(field.path)}>
      <div className="flex min-h-7 min-w-0 items-center gap-1">
        {isGroup
          ? <span id={`${id}-label`} dir="auto" className={`${LABEL} min-w-0 wrap-anywhere`}>{label}</span>
          : <label id={`${id}-label`} htmlFor={id} dir="auto" className={`${LABEL} min-w-0 wrap-anywhere`}>{label}</label>}
        {isMissing && <span id={`${id}-missing`} className="rounded border border-border px-1 text-[0.6875rem] text-secondary">{t('studio.form.isMissing')}</span>}
        {about && (
          <button type="button" aria-expanded={isAsked} aria-label={t('studio.form.about', { name: label })} title={t('studio.form.about', { name: label })} onClick={() => setIsAsked(!isAsked)} className={SMALL} data-about="">
            <CircleHelp aria-hidden="true" className="size-3.5" />
          </button>
        )}
        {(canTake || (isOpened && field.value !== undefined && !field.isRequired)) && !form.disabled && (
          <button type="button" aria-label={t('studio.form.take', { name: label })} title={t('studio.form.take', { name: label })} onClick={() => { form.onSet(field.path, undefined, label); onTaken?.() }} className={`${SMALL} ms-auto`} data-take="">
            <X aria-hidden="true" className="size-3.5" />
          </button>
        )}
      </div>
      {about && <p id={`${id}-about`} dir="auto" className={isAsked ? 'text-label-sm text-secondary wrap-anywhere' : 'sr-only'}>{about}</p>}
      <Input field={field} label={label} id={id} describedBy={describedBy} isWrong={problem !== null} />
      {form.below?.(field.path, field)}
      {problem && <p id={`${id}-problem`} dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-field-problem="">{problem}</p>}
    </div>
  )
}

interface InputProps extends Omit<ControlProps, 'id'> {
  field: FormField
  label: string
  id?: string
  first?: readonly string[]
  last?: readonly string[]
  opened?: readonly string[]
  isRoot?: boolean
  asksWay?: boolean
}

/** The control of a field. Where it can have several forms, the person says first which one. */
function Input({ field, label, id = '', first, last, opened, isRoot, asksWay, describedBy, isWrong }: InputProps) {
  const { t } = useTranslation()
  const { part, files, file, disabled, onSet, groupsOn = NONE_ON } = useForm()
  const { ways, way, path, value } = field
  if (ways.length === 0 || (isRoot && !asksWay)) return <Value field={field} label={label} id={id} first={first} last={last} opened={opened} describedBy={describedBy} isWrong={isWrong} />
  const ids = ways.map((one) => one.id)
  return (
    <>
      <div data-ways="">
        <ChoiceInput
          id={id} label={isRoot ? label : undefined} value={way ?? null} isRequired={field.isRequired || value !== undefined} describedBy={describedBy} isWrong={isWrong} disabled={disabled}
          options={ids.filter((one) => one === way || isOn(groupsOfWay(part, waysGroup(ids, path), one), groupsOn)).map((one) => ({ value: one, label: wayWord(t, ids, one, path) }))}
          onCommit={(next) => onSet(path, next === null ? undefined : valueInWay(files, file, path, next), label)}
        />
      </div>
      {way !== undefined && !isWord(field) && <div className="min-w-0 border-s border-border ps-3"><Value field={field} label={label} id={`${id}-value`} isInWay /></div>}
    </>
  )
}

function Value({ field, label, id, first, last, opened, describedBy, isWrong, isInWay }: Omit<InputProps, 'id' | 'isRoot'> & { id: string; isInWay?: boolean }) {
  const { t } = useTranslation()
  const { part, files, file, disabled, onSet, titles = NO_TITLES, asTyped, groupsOn = NONE_ON, systems, offers } = useForm()
  const { input, value, path, takes } = field
  // Below the choice of a form, and in a file that is one text, no label stands beside the control
  const control = { id, label: isInWay || path.length === 0 ? label : undefined, describedBy, isWrong, disabled, asTyped }
  /** An empty field is no field, except where the form of the group rests on it. */
  const set = (next: Json | undefined) => onSet(path, next === '' || next === undefined ? (field.isMark || isInWay ? '' : undefined) : next, label)
  const given = useFilesIn(field)
  const isReference = takes !== undefined && typeof value === 'string' && value.includes('${')
  const choose = takes && !disabled && <ValueChoice groupsOn={groupsOn} files={files} systems={systems} file={file} field={field} label={label} titles={titles} onChoose={(text) => onSet(path, text, label)} />
  const asText = (form: Parameters<typeof TextInput>[0]['form'], most?: number) => <TextInput {...control} form={form} example={exampleOf(form, String(path.at(-1)))} most={most} isLong={path.length === 0} value={typeof value === 'string' ? value : isEmpty(value) ? '' : textOfValue(value)} onCommit={set} />
  switch (input.kind) {
    case 'group': return <Fields field={field} fields={input.fields} first={first} last={last} opened={opened} />
    case 'named': return <Named field={field} input={input} label={label} />
    case 'list': return <List field={field} input={input} label={label} />
    case 'steps': return <p className="text-label-sm text-secondary" data-steps={input.count}>{input.count === 0 ? t('studio.form.noSteps') : t('studio.form.steps', { count: input.count })}</p>
    case 'name': return <Name field={field} input={input} {...control} onCommit={set} />
    case 'choice': {
      const words = (
        <ChoiceInput
          {...control} isRequired={field.isRequired || field.usual !== undefined} value={isEmpty(value) ? (field.usual === undefined ? null : String(field.usual)) : String(value)} onCommit={(next) => set(next === null ? undefined : input.options.find((one) => String(one) === next) ?? next)}
          options={[...input.options.filter((one) => one === value || isOn(groupsOfWord(part, path, one), groupsOn)), ...(isEmpty(value) || input.options.some((one) => one === value) ? [] : [value as Json])].map((one) => ({ value: String(one), label: choiceWord(t, part, path, one) }))}
        />
      )
      // One of the words, or one that an earlier step found out
      return takes ? <>{isReference ? asText('expression') : words}{choose}</> : words
    }
    case 'rows': return <RowsInput {...control} value={value} most={input.most} onCommit={set} />
    case 'open': return null
    case 'file':
      if (!given) return input.isMany || typeof value === 'object' ? <AnyInput {...control} value={value} onCommit={set} /> : asText('line')
      return (
        <FilesField
          desk={given.desk} field={String(field.name)} title={label} takes={{ most: input.isMany ? (input.most ?? MOST_FILES) : 1, types: input.types ?? null, maxBytes: Infinity }} value={given.files} disabled={disabled} describedBy={describedBy} isWrong={isWrong}
          onChange={(files) => onSet(path, files.length === 0 ? undefined : ((input.isMany ? files : files[0]) as Json), label)}
        />
      )
  }
  // What a value can be, a fixed one or a reference
  return (
    <>
      {isReference ? asText('expression')
        : input.kind === 'text' ? asText(input.form, input.most)
        : input.kind === 'number' && typeof value !== 'string' ? <NumberInput {...control} value={typeof value === 'number' ? String(value) : ''} isDecimal={input.isDecimal} least={input.least} most={input.most} onCommit={set} />
        : input.kind === 'yesNo' && typeof value !== 'string' ? (
            <ChoiceInput
              {...control} isRequired={field.isRequired} value={typeof value === 'boolean' ? String(value) : null} onCommit={(next) => set(next === null ? undefined : next === 'true')}
              options={[{ value: 'true', label: t('studio.form.yes') }, { value: 'false', label: t('studio.form.no') }]}
            />
          )
        : <AnyInput {...control} value={value} onCommit={set} />}
      {choose}
      {!disabled && offers?.(field, label, set)}
    </>
  )
}

/** Of a list whose shape names no limit. */
const MOST_FILES = 50

// --- The name of something -------------------------------------------------------------------------------------------------------------

const NEW = '\u0000new:'

function Name({ field: { value, isRequired, path }, input, onCommit, ...control }: ControlProps & { field: FormField; input: Extract<FormField['input'], { kind: 'name' }>; onCommit(value: string | undefined): boolean | void }) {
  const { t } = useTranslation()
  const { onOpen, onNew, named } = useForm()
  const name = typeof value === 'string' ? value : ''
  const own = named?.(input.of, control, name, (next) => void onCommit(next))
  if (own) return own
  const isThere = input.names.some((one) => one.name === name)
  const makes = onNew ? input.of : []
  const of = input.of.find(({ before }) => name.startsWith(before) && name !== '')
  if (input.names.length === 0 && input.of.length === 0) return <TextInput {...control} form="line" value={name} onCommit={(text) => onCommit(text)} />
  return (
    <div className="flex min-w-0 items-center gap-2">
      <select
        {...(({ id, label: own, disabled, describedBy, isWrong }) => ({ id, disabled, 'aria-label': own, 'aria-describedby': describedBy, 'aria-invalid': isWrong || undefined }))(control)} value={name} className={`${CONTROL} select-long-label h-9 truncate`}
        onChange={({ target: { value: chosen } }) => {
          if (!chosen.startsWith(NEW)) return void onCommit(chosen || undefined)
          // The new one gets its name later, when the list shows the old choice again
          const made = input.of[Number(chosen.slice(NEW.length))]!
          onNew!(made.part, (id) => onCommit(made.before + id), path, made.kind)
        }}
      >
        {(name === '' || !isRequired) && <option value="" disabled={isRequired}>{t(isRequired ? 'studio.form.choose' : 'studio.form.notSaid')}</option>}
        {name !== '' && !isThere && <option value={name}>{t('studio.form.missing', { name })}</option>}
        {input.names.map((one) => <option key={one.name} value={one.name}>{one.title && one.title !== one.name ? `${one.title} (${one.name})` : one.name}</option>)}
        {makes.map(({ part }, index) => <option key={part} value={`${NEW}${index}`}>{makes.length === 1 ? t('studio.form.new') : t('studio.form.newOf', { what: partWord(t, part) })}</option>)}
      </select>
      {of && isThere && onOpen && (
        <button type="button" aria-label={t('studio.form.open', { name: input.names.find((one) => one.name === name)?.title ?? name })} title={t('common.open')} onClick={() => onOpen(of.part, name.slice(of.before.length))} className={`grid size-9 shrink-0 place-items-center rounded-md border border-border bg-raised text-accent hover:border-accent hover:bg-accent-tint ${FOCUS}`} data-open-thing={name}>
          <ChevronRight aria-hidden="true" className="size-4 rtl:rotate-180" />
        </button>
      )}
    </div>
  )
}

// --- Several fields --------------------------------------------------------------------------------------------------------------------

const holdsSteps = ({ input }: FormField): boolean => input.kind === 'group' && input.fields.some((one) => one.input.kind === 'steps')

function Fields({ field, fields, first = [], last = [], opened: atOnce = [] }: { field: FormField; fields: readonly FormField[]; first?: readonly string[]; last?: readonly string[]; opened?: readonly string[] }) {
  const { t } = useTranslation()
  const { part, disabled, isHidden, onSet, groupsOn = NONE_ON } = useForm()
  const keyOf = useKeyOf()
  const labelOf = useLabel()
  const { root, focusOn } = useFocusOn()
  /** Fields that the person has opened and not filled in yet. */
  const [opened, setOpened] = useState<ReadonlySet<string>>(new Set())
  const place = ({ name }: FormField) => {
    const [early, late] = [first.indexOf(String(name)), last.indexOf(String(name))]
    return early >= 0 ? early - first.length : late >= 0 ? late + 1 : 0
  }
  const isOffered = (one: FormField) => one.value !== undefined || isOn(groupsOfField(part, one.path, field.way), groupsOn)
  const all = fields.filter((one) => isOffered(one) && !isHidden?.(one.path, one) && !isSettled(one, field)).sort((a, b) => place(a) - place(b))
  const isShown = (one: FormField) => one.value !== undefined || (atOnce.includes(String(one.name)) && !one.isIdle) || (one.isRequired && !one.isIdle) || (opened.has(keyOf(one.path)) && !one.isIdle)
  const more = all.filter((one) => !isShown(one) && !one.isIdle)
  const open = (one: FormField) => {
    setOpened(new Set([...opened, keyOf(one.path)]))
    // Steps are put in where they run, in the picture or the list: there is a place for them only when the group is there
    if (holdsSteps(one)) onSet(one.path, { steps: [] }, labelOf(one, field))
    focusOn(one.path)
  }
  // An empty field that stays, or the button that brings it back
  const onTaken = (one: FormField) => whenLost(root, `[data-field="${CSS.escape(keyOf(one.path))}"] :is(input, select, textarea), [data-more-field="${CSS.escape(String(one.name))}"]`)
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-3">
      {all.filter(isShown).map((one) => (one.isUnknown ? <Unknown key={keyOf(one.path)} field={one} /> : <Row key={keyOf(one.path)} field={one} group={field} isOpened={opened.has(keyOf(one.path))} onTaken={() => onTaken(one)} />))}
      {more.length > 0 && !disabled && (
        <div className="flex min-w-0 flex-wrap gap-1.5" role="group" aria-label={t('studio.form.more')} data-more="">
          {more.map((one) => (
            <button key={keyOf(one.path)} type="button" className={CHIP} data-more-field={one.name} onClick={() => open(one)}>
              <Plus aria-hidden="true" className="size-3.5 shrink-0" />{labelOf(one, field)}
            </button>
          ))}
        </div>
      )}
    </div>
  )
}

function Unknown({ field: { name, value } }: { field: FormField }) {
  const { t } = useTranslation()
  return (
    <div className="flex min-w-0 flex-col gap-1" data-unknown-field={name}>
      <span dir="ltr" className={`${LABEL} font-mono`}>{name}</span>
      <pre dir="ltr" className="min-w-0 overflow-x-auto font-mono text-label-sm whitespace-pre-wrap wrap-anywhere">{textOfValue(value)}</pre>
      <p className="text-label-sm text-secondary">{t('studio.form.unknown')}</p>
    </div>
  )
}

/** What an entry is called in its heading: what it says about itself, or its place. */
function titleOf(value: unknown, instead: string): string {
  if (!isFields(value)) return instead
  for (const name of ['title', 'label', 'id', 'agent', 'read', 'action', 'column', 'repository']) if (typeof value[name] === 'string' && value[name] !== '') return value[name]
  // Somebody outside the company. A value of the run is no name before the run has it
  for (const name of ['name', 'email']) if (typeof value[name] === 'string' && value[name] !== '' && !value[name].includes('${')) return value[name]
  return instead
}

/** An entry of a list or a named group, folded in until the person wants to see it. */
function Entry({ title, about, isOpen, onOpen, buttons, children, path }: { title: string; about?: string; isOpen: boolean; onOpen(isOpen: boolean): void; buttons: ReactNode; children: ReactNode; path: StepPath }) {
  const keyOf = useKeyOf()
  const id = useId()
  return (
    <div className="min-w-0 rounded-md border border-border" data-entry={keyOf(path)}>
      <div className="flex min-w-0 items-center gap-0.5 pe-1">
        <button type="button" aria-expanded={isOpen} aria-controls={id} onClick={() => onOpen(!isOpen)} className={`flex min-h-9 min-w-0 flex-1 items-center gap-1.5 rounded-md px-2 text-start text-label-sm hover:bg-fill-hover ${FOCUS}`} data-open-entry="">
          <ChevronRight aria-hidden="true" className={`size-4 shrink-0 text-secondary ${isOpen ? 'rotate-90' : 'rtl:rotate-180'}`} />
          {/* where both do not fit, the kind stands below the name, and no word breaks */}
          <span className="flex min-w-0 flex-1 flex-wrap gap-x-1.5 py-1">
            <span dir="auto" className="min-w-0 font-medium wrap-anywhere">{title}</span>
            {about && <span className="min-w-0 text-secondary">{about}</span>}
          </span>
        </button>
        {buttons}
      </div>
      <div id={id} hidden={!isOpen} className="border-t border-border p-3">{isOpen && children}</div>
    </div>
  )
}

function List({ field, input, label }: { field: FormField; input: Extract<FormField['input'], { kind: 'list' }>; label: string }) {
  const { t } = useTranslation()
  const { part, files, file, disabled, onSet, groupsOn = NONE_ON, isHidden, offers } = useForm()
  const keyOf = useKeyOf()
  const { root, focusOn } = useFocusOn()
  const { path } = field
  const { items } = input
  const values = Array.isArray(field.value) ? (field.value as Json[]) : []
  const next: StepPath = [...path, items.length]
  const ways = useMemo(() => waysOfEntry(files, file, path), [files, file, path])
  const blank = useMemo(() => newEntry(files, file, path), [files, file, path])
  const isOfGroups = ways.length > 0 || typeof blank === 'object'
  const [open, setOpen] = useState<number | null>(null)
  const [isAdding, setIsAdding] = useState(false)
  const isFull = input.most !== undefined && items.length >= input.most
  /** To the button for the next one. A list that is full has none. */
  const toNext = () => whenLost(root, '[data-add], [data-entry-take]')
  const take = (index: number) => {
    onSet([...path, index], undefined, label)
    setOpen(null)
    toNext()
  }
  const move = (index: number, by: 1 | -1) => {
    const moved = [...values]
    moved.splice(index + by, 0, ...moved.splice(index, 1))
    onSet(path, moved, label)
    setOpen(open === index ? index + by : open)
    // The focus goes with it, so that a second press moves the same one again
    const heading = `[data-entry="${CSS.escape(keyOf([...path, index + by]))}"] > div:first-child`
    focusSoon(() => root.current?.querySelector<HTMLElement>(`${heading} > [data-entry-${by < 0 ? 'up' : 'down'}]:enabled`) ?? root.current?.querySelector<HTMLElement>(`${heading} > :is([data-entry-up], [data-entry-down]):enabled`))
  }
  const add = (way?: string) => {
    onSet(next, newEntry(files, file, path, way), label)
    setOpen(items.length)
    focusOn(next)
  }
  const buttons = (index: number, name: string) => !disabled && (
    <>
      {isOfGroups && items.length > 1 && (
        <>
          <button type="button" disabled={index === 0} aria-label={t('studio.form.moveUp', { name })} title={t('studio.form.moveUp', { name })} onClick={() => move(index, -1)} className={SMALL} data-entry-up=""><ArrowUp aria-hidden="true" className="size-3.5" /></button>
          <button type="button" disabled={index === items.length - 1} aria-label={t('studio.form.moveDown', { name })} title={t('studio.form.moveDown', { name })} onClick={() => move(index, 1)} className={SMALL} data-entry-down=""><ArrowDown aria-hidden="true" className="size-3.5" /></button>
        </>
      )}
      <button type="button" aria-label={t('studio.form.takeEntry', { name })} title={t('studio.form.takeEntry', { name })} onClick={() => take(index)} className={SMALL} data-entry-take=""><X aria-hidden="true" className="size-3.5" /></button>
    </>
  )
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-1.5" data-list={items.length}>
      {items.length === 0 && !isAdding && <p className="text-label-sm text-secondary">{t('studio.form.empty')}</p>}
      {items.map((item, index) => {
        if (isHidden?.(item.path, item)) return null
        const name = titleOf(values[index], typeof values[index] === 'string' ? (values[index] as string) : t('studio.form.entry', { number: index + 1 }))
        const isGroup = isOfGroups || item.input.kind === 'group'
        return isGroup
          ? <Entry key={index} path={item.path} title={name} about={item.way && ways.length > 1 ? wayWord(t, ways, item.way, item.path) : undefined} isOpen={open === index} onOpen={(isOpen) => setOpen(isOpen ? index : null)} buttons={buttons(index, name)}><div data-field={keyOf(item.path)}><Input field={item} label={name} isRoot={item.input.kind === 'group'} /></div></Entry>
          : <div key={index} className="flex min-w-0 items-start gap-1" data-field={keyOf(item.path)}><div className="min-w-0 flex-1"><Single field={item} label={`${label}: ${index + 1}`} /></div>{buttons(index, name)}</div>
      })}
      {isAdding && !isOfGroups && (
        <div data-field={keyOf(next)} onKeyDown={(event) => { if (event.key === 'Escape') { event.stopPropagation(); setIsAdding(false); toNext() } }}>
          <NewSimple path={path} index={items.length} list={label} onDone={() => { setIsAdding(false); toNext() }} />
        </div>
      )}
      {!disabled && !isFull && !isAdding && (
        <div className="flex min-w-0 flex-wrap gap-1.5">
          {isOfGroups && ways.length > 1
            ? ways.filter((way) => isOn(groupsOfWay(part, waysGroup(ways, next), way), groupsOn)).map((way) => <button key={way} type="button" className={CHIP} aria-label={t('studio.form.addToAs', { name: label, way: wayWord(t, ways, way, next) })} onClick={once(() => add(way))} data-add={way}><Plus aria-hidden="true" className="size-3.5 shrink-0" />{wayWord(t, ways, way, next)}</button>)
            : <button type="button" className={CHIP} aria-label={t('studio.form.addTo', { name: label })} onClick={once(() => (isOfGroups ? add() : (setIsAdding(true), focusOn(next))))} data-add=""><Plus aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.form.addShort')}</button>}
        </div>
      )}
      {!disabled && !isOfGroups && offers?.(field, label, (value) => onSet(path, value, label))}
    </div>
  )
}

/** One simple value of a list. Its name is the list and its place. */
function Single({ field, label }: { field: FormField; label: string }) {
  const id = useId()
  const { problemAt } = useForm()
  const problem = problemAt?.(field.path) ?? null
  return (
    <>
      <label htmlFor={id} className="sr-only">{label}</label>
      <Value field={field} label={label} id={id} describedBy={problem ? `${id}-problem` : undefined} isWrong={problem !== null} />
      {problem && <p id={`${id}-problem`} dir="auto" className="text-label-sm text-destructive wrap-anywhere" data-field-problem="">{problem}</p>}
    </>
  )
}

/** The next entry of a list of simple values, `list` by its name. It is written as soon as it says something, and the change is said about the list. */
function NewSimple({ path, index, list, onDone }: { path: StepPath; index: number; list: string; onDone(): void }) {
  const { t } = useTranslation()
  const form = useForm()
  const { files, file, systems } = form
  const field = useMemo(() => formAt(files, file, [...path, index], systems), [files, file, path, index, systems])
  if (!field) return null
  return (
    <Context.Provider value={{ ...form, onSet: (at, value) => {
      if (value !== undefined && value !== '' && form.onSet(at, value, list) === false) return false
      onDone()
    } }}>
      <Single field={{ ...field, value: undefined }} label={t('studio.form.addTo', { name: list })} />
    </Context.Provider>
  )
}

const NAME_FORMS = { id: ID_PATTERN, field_name: FIELD_NAME_PATTERN, any: /^[^\p{Cc}]+$/u } as const

function Named({ field, input, label }: { field: FormField; input: Extract<FormField['input'], { kind: 'named' }>; label: string }) {
  const { t } = useTranslation()
  const { files, file, disabled, onSet, systems } = useForm()
  const keyOf = useKeyOf()
  const labelOf = useLabel()
  const id = useId()
  const { root, focusOn } = useFocusOn()
  const { path } = field
  const { fields } = input
  const values = isFields(field.value) ? field.value : {}
  const [open, setOpen] = useState<string | null>(null)
  const [name, setName] = useState('')
  const [wrong, setWrong] = useState<string | null>(null)
  /** What an entry is for the page: it stays the same one under its new name, with the focus and what is just written in it. */
  const keys = useRef(new Map<string, string>())
  const keyOfEntry = (one: string) => keys.current.get(one) ?? one
  /** Why this cannot be a name here, or null. */
  const problemOf = (wanted: string, own?: string): string | null =>
    !NAME_FORMS[input.form].test(wanted) ? t(`studio.form.nameForm.${input.form}`) : wanted !== own && Object.hasOwn(values, wanted) ? t('studio.form.nameTaken', { name: wanted }) : null
  const add = () => {
    const wanted = name.trim()
    const problem = problemOf(wanted)
    setWrong(problem)
    if (problem) return
    const made = formAt(files, file, [...path, wanted], systems)
    // Only what has several forms or fields of its own can begin empty
    onSet([...path, wanted], made && (made.ways.length > 0 || made.input.kind === 'group') ? {} : '', label)
    setName('')
    setOpen(wanted)
    focusOn([...path, wanted])
  }
  const rename = (from: string, to: string): boolean => {
    if (problemOf(to, from)) return false
    if (onSet(path, Object.fromEntries(Object.entries(values).map(([one, value]) => [one === from ? to : one, value])), label) === false) return false
    if (open === from) setOpen(to)
    // Another one can have the name that is free now
    keys.current.set(to, keyOfEntry(from)).set(from, `${from}\u0000${keys.current.size}`)
    return true
  }
  return (
    <div ref={root} className="flex min-w-0 flex-col gap-2" data-named={Object.keys(values).length}>
      {fields.length === 0 && <p className="text-label-sm text-secondary">{t('studio.form.empty')}</p>}
      {fields.map((one) => {
        const isGroup = one.ways.length > 0 || one.input.kind === 'group' || one.input.kind === 'open'
        const own = String(one.name)
        // The fields of an input are there or not, and have their names from what gets them
        if (!one.isFree && !isGroup) return <Row key={keyOfEntry(own)} field={one} group={field} />
        const take = !disabled && one.isFree && one.value !== undefined && <button type="button" aria-label={t('studio.form.takeEntry', { name: own })} title={t('studio.form.takeEntry', { name: own })} onClick={() => { onSet(one.path, undefined, label); whenLost(root, '[data-new-name]') }} className={SMALL} data-entry-take=""><X aria-hidden="true" className="size-3.5" /></button>
        const naming = one.isFree && <NameOfEntry name={own} disabled={disabled} problemOf={problemOf} onRename={(to) => rename(own, to)} />
        if (!isGroup) return <div key={keyOfEntry(own)} className="flex min-w-0 items-end gap-1" data-field={keyOf(one.path)}><div className="w-2/5 min-w-0">{naming}</div><div className="min-w-0 flex-1"><Single field={one} label={own} /></div>{take}</div>
        return (
          <Entry key={keyOfEntry(own)} path={one.path} title={one.title ?? own} about={one.way ? wayWord(t, one.ways.map((way) => way.id), one.way, one.path) : undefined} isOpen={open === own} onOpen={(isOpen) => setOpen(isOpen ? own : null)} buttons={take}>
            <div className="flex min-w-0 flex-col gap-3" data-field={keyOf(one.path)}>{naming}{one.ways.length > 0 ? <Row field={{ ...one, title: labelOf({ ...one, title: undefined, isFree: false, name: 'type', path: [...one.path, 'type'] }) }} /> : <Input field={one} label={own} />}</div>
          </Entry>
        )
      })}
      {input.canAdd && !disabled && (
        <div className="flex min-w-0 flex-col gap-1">
          <div className="flex min-w-0 gap-1.5">
            <label htmlFor={`${id}-new`} className="sr-only">{t('studio.form.nameOfNew', { name: label })}</label>
            <input
              id={`${id}-new`} value={name} dir="ltr" autoComplete="off" spellCheck={false} placeholder={t('studio.form.nameOf')} aria-invalid={wrong !== null || undefined} aria-describedby={wrong ? `${id}-wrong` : undefined} className={`${CONTROL} h-8 font-mono`} data-new-name=""
              onChange={(event) => { setName(event.target.value); setWrong(null) }}
              enterKeyHint="done"
              onKeyDown={(event) => { if (event.key === 'Enter' && !event.nativeEvent.isComposing) { event.preventDefault(); add() } }}
            />
            <button type="button" className={CHIP} aria-label={t('studio.form.addTo', { name: label })} onClick={once(add)} data-add=""><Plus aria-hidden="true" className="size-3.5 shrink-0" />{t('studio.form.addShort')}</button>
          </div>
          <p id={`${id}-wrong`} role="alert" className="text-label-sm text-destructive empty:hidden">{wrong ?? ''}</p>
        </div>
      )}
    </div>
  )
}

function NameOfEntry({ name, disabled, problemOf, onRename }: { name: string; disabled: boolean; problemOf(wanted: string, own: string): string | null; onRename(to: string): boolean }) {
  const { t } = useTranslation()
  const id = useId()
  const [wrong, setWrong] = useState<string | null>(null)
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className={LABEL}>{t('studio.form.nameOf')}</label>
      <TextInput id={id} value={name} form="code" disabled={disabled} isWrong={wrong !== null} describedBy={wrong ? `${id}-wrong` : undefined} onCommit={(text) => {
        const problem = problemOf(text, name)
        setWrong(problem)
        return problem === null && onRename(text)
      }} />
      <p id={`${id}-wrong`} role="alert" className="text-label-sm text-destructive empty:hidden">{wrong ?? ''}</p>
    </div>
  )
}
