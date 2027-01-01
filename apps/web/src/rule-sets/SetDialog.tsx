/**
 * A new set of rules, or one that is changed (CTL-6). Each rule stands at "As the organisation" until somebody says something else, and what the
 * organisation does not allow is not offered. What somebody else saved meanwhile is joined with what was typed here, and shown before anything is stored.
 */
import { useId, useRef, useState, type ReactNode } from 'react'
import {
  AI_PERMISSION_MODES, MODEL_WORDS, PREVIEW_REACHES, RESOURCE_CLASS_NAMES, RULE_APPROVALS, RULE_SET_LIMITS,
  type ReadySet, type RuleKind, type RuleSet, type RuleSetList,
} from '@nexgile/platform-client'
import { PERMISSION_LEVEL_LABEL_KEYS } from '@/lib/permission-labels'
import { SIZE_NAME_KEYS } from '../cloud/agents/workspace-settings'
import { Notice, PrimaryButton, SecondaryButton, TextField } from '../pages/page-parts'
import { ProblemNotice } from '../settings/components/ProblemNotice'
import { SettingsDialog } from '../settings/components/SettingsDialog'
import { keepEdits } from '../settings/keep-edits'
import { REACH_KEYS } from '../settings/pages/previews-model'
import { apart } from '../shell/display'
import { useFlag } from '../shell/flags'
import { platform } from '../shell/platform'
import {
  changesOf, formOf, looserThan, PLUGIN_RULES_FLAG, problemsOf, READY_WORDS, rulesOf, showsKind, startOf,
  type FormField, type FormProblems, type ListKind, type SetForm, type ThreadKind,
} from './model'
import { useRequest } from './use-request'
import { APPROVAL_WORDS, KIND_WORDS, LIST_WORDS, MODEL_WORDS_OF_SETS, organizationWords, type Words } from './words'

const SELECT = 'h-9 w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent max-sm:h-11'
const AREA = 'w-full min-w-0 rounded-md border bg-background px-3 py-2 text-label-sm text-foreground outline-none focus-visible:ring-2 focus-visible:ring-accent'
const GROUPS: ReadonlyArray<{ title: string; kinds: readonly RuleKind[] }> = [
  { title: 'web.settings.ruleSets.group.agent', kinds: ['models', 'mode', 'approvals'] },
  { title: 'web.settings.ruleSets.group.reach', kinds: ['network', 'sources', 'skills', 'plugins', 'givenPlugins', 'secrets'] },
  { title: 'web.settings.ruleSets.group.work', kinds: ['threadsAtOnce', 'threadsADay', 'size'] },
  { title: 'web.settings.ruleSets.group.out', kinds: ['mergeWhenReady', 'sharing'] },
]

export interface SetDialogProps {
  orgId: string
  list: RuleSetList
  words: Words
  isPersonal: boolean
  /** The set to change; without one a new one is made, which starts `from` a ready one, another set, or nothing. */
  set?: RuleSet
  from?: string
  onSaved(set: RuleSet, isNew: boolean): void
  onReadAgain(): Promise<RuleSetList | null>
  onClose(): void
}

export function SetDialog({ orgId, list, words, isPersonal, set, from = '', onSaved, onReadAgain, onClose }: SetDialogProps) {
  const { t } = words
  const id = useId()
  const hasPlugins = useFlag(PLUGIN_RULES_FLAG, orgId)
  const [start, setStart] = useState(from)
  const [form, setForm] = useState<SetForm>(() => (set ? formOf(set) : startOf(from, list, t, isPersonal)))
  /** The set as it was read: somebody else's, when they were first. */
  const [was, setWas] = useState(set)
  const [isAsked, setAsked] = useState(false)
  const [notice, setNotice] = useState<string | null>(null)
  const { busy, problem, setProblem, run } = useRequest()
  const fields = useRef<HTMLDivElement>(null)
  const problems: FormProblems = isAsked ? problemsOf(form, list, set?.id) : {}
  const changes = was && changesOf(form, was)

  function change(next: Partial<SetForm>) {
    setForm((now) => ({ ...now, ...next }))
    if (problem) setProblem(null)
  }
  const goTo = (field: FormField | undefined) => requestAnimationFrame(() => fields.current?.querySelector<HTMLElement>(`[data-rule-field="${field}"]`)?.focus())

  function submit() {
    setAsked(true)
    const wrong = Object.keys(problemsOf(form, list, set?.id)) as FormField[]
    if (wrong.length > 0) return goTo(wrong[0])
    // Nothing is changed: there is nothing to store
    if (was && !changes) return onClose()
    void run(async () => {
      const { name, description } = form
      const saved = was && changes
        ? await platform.call('ruleSets.update', { params: { orgId, setId: was.id }, body: changes })
        : await platform.call('ruleSets.create', { params: { orgId }, body: { name: name.trim(), description: description.trim(), ready: readyOf(start, name, t), rules: rulesOf(form) } })
      onSaved(saved, !was)
    }).then(async (found) => {
      if (found?.isName) goTo('name')
      if (!found?.isConflict || !was) return
      const theirs = (await onReadAgain())?.items.find((one) => one.id === was.id)
      if (!theirs) return setProblem({ key: 'web.settings.ruleSets.problem.gone', gone: true })
      setForm((mine) => keepEdits(mine, formOf(was), formOf(theirs)))
      setWas(theirs)
      setProblem(null)
      setNotice(theirs.updatedBy ? t('web.settings.ruleSets.edit.joined', { name: apart(theirs.updatedBy.name) }) : t('web.settings.ruleSets.edit.joinedNobody'))
    })
  }

  return (
    <SettingsDialog
      name="rule-set"
      wide="lg"
      scrollBody
      title={<span className="wrap-anywhere">{set ? t('web.settings.ruleSets.edit.title', { name: apart(set.name) }) : t('web.settings.ruleSets.new.title')}</span>}
      busy={busy}
      onClose={onClose}
      onSubmit={submit}
      actions={
        <>
          <SecondaryButton onClick={onClose} disabled={busy}>{t('common.cancel')}</SecondaryButton>
          <PrimaryButton type="submit" disabled={busy} aria-busy={busy} data-rule-set-save="">{busy ? t('web.settings.ruleSets.edit.saving') : set ? t('common.save') : t('web.settings.ruleSets.new.confirm')}</PrimaryButton>
        </>
      }
    >
      <div ref={fields} className="flex min-w-0 flex-col gap-5">
        {notice && <Notice tone="info">{notice}</Notice>}
        {!set && (
          <div className="flex flex-col gap-1.5">
            <label htmlFor={`${id}-from`} className="text-label-sm font-medium">{t('web.settings.ruleSets.new.from')}</label>
            <select
              id={`${id}-from`}
              value={start}
              disabled={busy}
              onChange={(event) => { setStart(event.target.value); setForm(startOf(event.target.value, list, t, isPersonal)); setProblem(null); setAsked(false) }}
              className={SELECT}
              data-rule-set-from=""
            >
              <option value="">{t('web.settings.ruleSets.new.fromNothing')}</option>
              <option value="strict">{t(READY_WORDS.strict.name)}</option>
              <option value="trying">{t(READY_WORDS.trying.name)}</option>
              {list.items.length > 0 && <optgroup label={t('web.settings.ruleSets.new.fromSet')}>{list.items.map((one) => <option key={one.id} value={one.id}>{one.name}</option>)}</optgroup>}
            </select>
            {(start === 'strict' || start === 'trying') && <p className="text-label-sm text-secondary">{t(READY_WORDS[start].about)}</p>}
          </div>
        )}
        <TextField id={`${id}-name`} label={t('web.settings.ruleSets.form.name')} value={form.name} maxLength={RULE_SET_LIMITS.name} autoComplete="off" readOnly={busy} error={sayOf(problems.name, t)} onChange={(event) => change({ name: event.target.value })} data-rule-field="name" />
        <div className="flex flex-col gap-1.5">
          <label htmlFor={`${id}-description`} className="text-label-sm font-medium">{t('web.settings.ruleSets.form.description')}</label>
          <textarea id={`${id}-description`} dir="auto" rows={2} value={form.description} maxLength={RULE_SET_LIMITS.description} readOnly={busy} onChange={(event) => change({ description: event.target.value })} className={`min-h-16 border-[color:var(--border-control)] ${AREA}`} data-rule-field="description" />
        </div>
        <p className="text-label-sm text-secondary">{t('web.settings.ruleSets.form.help')}</p>
        {GROUPS.map(({ title, kinds }) => (
          <section key={title} aria-labelledby={`${id}-${title}`} className="flex min-w-0 flex-col gap-4 border-t border-border pt-4">
            <h3 id={`${id}-${title}`} className="text-label font-semibold">{t(title)}</h3>
            {kinds.filter((kind) => showsKind(kind, hasPlugins, set?.rules)).map((kind) => <RuleFields key={kind} id={`${id}-${kind}`} kind={kind} form={form} problems={problems} list={list} words={words} isPersonal={isPersonal} busy={busy} onChange={change} />)}
          </section>
        ))}
        {!problem?.isConflict && <ProblemNotice problem={problem} inline />}
      </div>
    </SettingsDialog>
  )
}

const sayOf = (problem: { key: string; values?: Record<string, string | number> } | undefined, t: Words['t']): string | null => (problem ? t(problem.key, problem.values) : null)
/** It stays one of the two sets to begin with as long as it has their name. */
const readyOf = (start: string, name: string, t: Words['t']): ReadySet | null => ((start === 'strict' || start === 'trying') && name.trim() === t(READY_WORDS[start].name) ? start : null)

interface FieldsProps {
  id: string
  kind: RuleKind
  form: SetForm
  problems: FormProblems
  list: RuleSetList
  words: Words
  isPersonal: boolean
  busy: boolean
  onChange(next: Partial<SetForm>): void
}

/** A rule with what the organisation says to it. */
function RuleFields(props: FieldsProps) {
  const { id, kind, form, problems, list: { organization: says }, words, isPersonal, busy, onChange } = props
  const { t, org } = words
  const theirs = organizationWords(kind, says, words)
  const asTheirs = t('web.settings.ruleSets.form.asOrganisation', { value: theirs })
  const hint = t(KIND_WORDS[kind].hint)
  /** One value of an order: what is looser than the organisation is left out, except the one that is stored. */
  const choice = <T extends string>(field: 'mode' | 'sharing' | 'size', values: readonly T[], label: (value: T) => string) => (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{t(KIND_WORDS[kind].name)}</label>
      <select id={id} value={form[field]} disabled={busy} aria-describedby={`${id}-hint`} onChange={(event) => onChange({ [field]: event.target.value })} className={SELECT} data-rule-field={kind}>
        <option value="">{asTheirs}</option>
        {values.filter((value) => value === form[field] || looserThan(says, kind, { [kind]: value }) === null).map((value) => <option key={value} value={value}>{label(value)}</option>)}
      </select>
      <Hint id={`${id}-hint`}>{hint}</Hint>
    </div>
  )
  switch (kind) {
    case 'mode': return choice('mode', AI_PERMISSION_MODES, (mode) => t(PERMISSION_LEVEL_LABEL_KEYS[mode]))
    case 'sharing': return choice('sharing', PREVIEW_REACHES.filter((reach) => !isPersonal || (reach !== 'people' && reach !== 'org') || reach === form.sharing), (reach) => t(REACH_KEYS[reach], { org }))
    case 'size': return choice('size', RESOURCE_CLASS_NAMES, (size) => t(SIZE_NAME_KEYS[size]))
    case 'threadsAtOnce': case 'threadsADay': return <CountField {...props} kind={kind} hint={`${hint} ${t('web.settings.ruleSets.form.emptyCount')}`} />
    case 'approvals':
      return (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy} aria-describedby={`${id}-hint`}>
          <legend className="mb-1 text-label-sm font-medium">{t(KIND_WORDS.approvals.name)}</legend>
          {RULE_APPROVALS.map((one, at) => (
            <Check key={one} isOn={form.approvals.includes(one)} name={`approvals:${one}`} field={at === 0 ? 'approvals' : undefined} onChange={(on) => onChange({ approvals: on ? [...form.approvals, one] : form.approvals.filter((other) => other !== one) })}>{t(APPROVAL_WORDS[one])}</Check>
          ))}
          <Hint id={`${id}-hint`}>{hint}</Hint>
        </fieldset>
      )
    case 'mergeWhenReady':
      return (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy} aria-describedby={`${id}-hint`}>
          <legend className="mb-1 text-label-sm font-medium">{t(KIND_WORDS.mergeWhenReady.name)}</legend>
          <Check isOn={form.neverMerges} name="mergeWhenReady" field="mergeWhenReady" onChange={(neverMerges) => onChange({ neverMerges })}>{t('web.settings.ruleSets.form.neverMerges')}</Check>
          <Hint id={`${id}-hint`}>{hint}</Hint>
        </fieldset>
      )
    case 'models': case 'network': case 'sources': case 'skills': case 'plugins': case 'givenPlugins': case 'secrets': {
      const isOn = form.lists.includes(kind)
      return (
        <fieldset className="flex min-w-0 flex-col gap-1" disabled={busy} aria-describedby={`${id}-hint`}>
          <legend className="mb-1 text-label-sm font-medium">{t(KIND_WORDS[kind].name)}</legend>
          <Check isOn={isOn} name={kind} field={isOn ? undefined : kind} onChange={(on) => onChange({ lists: on ? [...form.lists, kind] : form.lists.filter((other) => other !== kind) })}>{t(LIST_WORDS[kind].only)}</Check>
          <Hint id={`${id}-hint`}>{isOn ? hint : asTheirs}</Hint>
          {isOn && (
            <div className="mt-1 flex min-w-0 flex-col gap-1 border-s-2 border-border ps-3">
              {kind === 'models' && MODEL_WORDS.map((word) => (
                <Check key={word} isOn={form.words.includes(word)} name={`word:${word}`} onChange={(on) => onChange({ words: on ? [...form.words, word] : form.words.filter((other) => other !== word) })}>{t(MODEL_WORDS_OF_SETS[word])}</Check>
              ))}
              {kind === 'network' && <Check isOn={form.packages} name="packages" onChange={(packages) => onChange({ packages })}>{t('web.settings.ruleSets.form.packages')}</Check>}
              <Lines id={`${id}-names`} kind={kind} form={form} problem={sayOf(problems[kind], t)} busy={busy} words={words} onChange={onChange} />
            </div>
          )}
        </fieldset>
      )
    }
  }
}

function CountField({ id, kind, form, problems, words, busy, hint, onChange }: FieldsProps & { kind: ThreadKind; hint: string }) {
  const { t } = words
  return (
    <TextField
      id={id}
      label={t(KIND_WORDS[kind].name)}
      hint={hint}
      error={sayOf(problems[kind], t)}
      inputMode="numeric"
      autoComplete="off"
      maxLength={8}
      value={form[kind]}
      readOnly={busy}
      onChange={(event) => onChange({ [kind]: event.target.value })}
      className="w-28"
      data-rule-field={kind}
    />
  )
}

function Lines({ id, kind, form, problem, busy, words, onChange }: { id: string; kind: ListKind; form: SetForm; problem: string | null; busy: boolean; words: Words; onChange(next: Partial<SetForm>): void }) {
  const { t } = words
  return (
    <div className="flex min-w-0 flex-col gap-1.5">
      <label htmlFor={id} className="text-label-sm font-medium">{t(LIST_WORDS[kind].names)}</label>
      <textarea
        id={id}
        rows={3}
        dir="auto"
        spellCheck={false}
        autoCapitalize="none"
        autoComplete="off"
        value={form.names[kind]}
        readOnly={busy}
        aria-invalid={problem ? true : undefined}
        aria-describedby={problem ? `${id}-hint ${id}-problem` : `${id}-hint`}
        onChange={(event) => onChange({ names: { ...form.names, [kind]: event.target.value } })}
        className={`font-mono ${AREA} ${problem ? 'border-destructive' : 'border-[color:var(--border-control)]'}`}
        data-rule-field={kind}
      />
      <Hint id={`${id}-hint`}>{t(LIST_WORDS[kind].hint)}</Hint>
      {problem && <p id={`${id}-problem`} className="text-label-sm text-destructive wrap-anywhere">{problem}</p>}
    </div>
  )
}

const Hint = ({ id, children }: { id: string; children: ReactNode }) => <p id={id} className="text-label-sm text-secondary wrap-anywhere">{children}</p>

function Check({ isOn, name, field, onChange, children }: { isOn: boolean; name: string; field?: string | undefined; onChange(on: boolean): void; children: ReactNode }) {
  return (
    <label className="flex min-h-9 cursor-pointer items-center gap-2 text-label-sm max-sm:min-h-11">
      <input type="checkbox" checked={isOn} onChange={(event) => onChange(event.target.checked)} className="size-4 shrink-0 accent-[var(--accent-solid)]" data-rule-check={name} data-rule-field={field} />
      <span className="min-w-0 wrap-anywhere">{children}</span>
    </label>
  )
}
