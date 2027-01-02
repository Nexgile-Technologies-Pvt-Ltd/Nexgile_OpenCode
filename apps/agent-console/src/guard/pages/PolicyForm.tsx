/**
 * The fields of a policy, for a new one and for a change. Each change is a version, so it is kept with a reason, and takes the place of the version that the person had before
 * them. What is in the fields stays while somebody looks at another page.
 */
import { type ReactNode, useEffect, useId, useRef, useState } from 'react'
import { CONTENT_HARMS, CONTENT_SHAPES, HARM_LEVELS, HIDDEN_DATES, HIDDEN_LINKS } from '@nexgile/agent-spec/content'
import type { Answer } from '../../api/client.ts'
import type { AreaOfMe } from '../../pages/index.ts'
import { QUESTIONS_OF_SET, SET_NAMES, SETS } from '../../rules/sets.ts'
import { severitiesWorstFirst } from '../../rules/words.ts'
import { Refused } from '../../settings/pages/Refused.tsx'
import type { SettingButtonProps } from '../../settings/pages/SettingButtons.tsx'
import type { Setting } from '../../settings/words.ts'
import { useConsole, useTexts } from '../../state/console.tsx'
import { Button } from '../../ui/Button.tsx'
import { FIELD } from '../../ui/field.ts'
import { Notice } from '../../ui/Notice.tsx'
import { Choices, Field } from '../../ui/PageField.tsx'
import { type Failure, ReasonDialog } from '../../ui/ReasonDialog.tsx'
import { Segments } from '../../ui/Segments.tsx'
import { useFocusAfterDrawing } from '../../ui/use-focus.ts'
import { useSaw } from '../../ui/use-saw.ts'
import {
  asText, CONDITIONS, type Condition, DATA_RULES, type DataRule, FIRST_DRAFT, HARM_RULES, type HarmRule, isHidden, MAPS, type MapKept, NEW_ALLOWED, NEW_OWN, NEW_TOOL, NEW_TOPIC, NEW_WORDED, openDraft, type PolicyDraft, type Problems, TOOL_RULES, type ToolRule, TOPIC_RULES,
  type TopicRule, type Unit, UNITS, valueOf,
} from '../form.ts'
import { settingOf } from '../words.ts'

export type PolicySettings = Omit<SettingButtonProps, 'setting'> & { settings: readonly Setting[] }

interface Kept {
  draft: PolicyDraft
  /** Of the version that the person had before them when they began. */
  from: number | null
}
/** What nobody has sent yet: by the area, and by the policy. */
const kept = new Map<string, Kept>()

interface PolicyFormProps extends PolicySettings {
  of: AreaOfMe
  /** Null: a new one. */
  setting: Setting | null
  /** Tells its name, and whether it waits for another administrator. */
  onKept(name: string, waits: boolean): void
}

export function PolicyForm({ of, me, setting, settings, proposals, at, refresh, onKept }: PolicyFormProps) {
  const { client, texts: { t } } = useConsole()
  const key = `${of.id}/${setting?.name ?? ''}`
  const number = setting?.change?.number ?? null
  const [{ draft, from }, setKept] = useState<Kept>(() => kept.get(key) ?? { draft: setting ? openDraft(setting.value) : FIRST_DRAFT, from: number })
  const [problems, setProblems] = useState<Problems>({})
  const box = useRef<HTMLDivElement>(null)
  const sent = useRef<{ name: string; state: Answer<'settings.set'>['state'] }>({ name: '', state: 'changed' })
  const isNew = setting === null
  /** Somebody else has made a version since. The person is told, and what they send next takes its place. */
  const isBehind = !isNew && from !== number
  const change = (next: PolicyDraft): void => {
    kept.set(key, { draft: next, from })
    setKept({ draft: next, from })
    setProblems({})
  }
  const taken = new Set(settings.filter(({ value }) => value !== null).map(({ name }) => name.replace(/^guards\./, '')))
  const isReady = (): boolean => {
    const read = valueOf(draft, { isNew, taken })
    const found = 'problems' in read ? read.problems : {}
    setProblems(found)
    return Object.keys(found).length === 0
  }
  const focusOn = useFocusAfterDrawing()
  // the first one from the top, whatever its name is
  const toWrong = (): void => focusOn(() => box.current?.querySelector<HTMLElement>('[aria-invalid="true"]:is(input, select, textarea), [aria-invalid="true"] :is(input, select, textarea)'))
  const nameOf = (): string => (isNew ? settingOf(draft.name.trim()) : setting.name)
  const waits = setting && proposals.some(({ name }) => name === setting.name)
  // of the one with this name: a new one may be there by now
  const saw = useSaw(settings.find((one) => one.name === nameOf())?.change?.number ?? null)
  return (
    <div ref={box} className="min-w-0 space-y-6">
      {isBehind && <Notice kind="bad" title={t('guard.form.behind')}>{t('guard.form.behind.more')}</Notice>}
      {isNew && (
        <Field field="name" label={t('guard.form.name')} hint={t('guard.form.name.hint')} error={problems.name ? t(problems.name) : null}>
          {(shared) => <input {...shared} className={`${shared.className} max-w-sm font-mono`} autoComplete="off" spellCheck={false} maxLength={64} value={draft.name} onChange={(event) => change({ ...draft, name: event.target.value })} />}
        </Field>
      )}
      {draft.text === null ? (
        <PolicyFields draft={draft} problems={problems} change={change} />
      ) : (
        <Field field="text" label={t('guard.form.text')} hint={t('guard.form.text.hint')} error={problems.text ? t(problems.text) : null}>
          {(shared) => <textarea {...shared} rows={24} className={`${shared.className} font-mono text-mono-ui`} spellCheck={false} value={draft.text!} onChange={(event) => change({ ...draft, text: event.target.value })} />}
        </Field>
      )}
      <div className="flex flex-wrap items-center gap-3 border-t border-subtle pt-4">
        <ReasonDialog
          label={t(isNew ? 'guard.form.keep' : 'guard.form.keep.version')}
          look="main"
          title={t(isNew ? 'guard.form.keep.title' : 'guard.form.keep.version.title')}
          confirm={t('guard.form.keep.now')}
          reasonLabel={t('changes.reason')}
          offBecause={waits ? 'policy-waits' : null}
          mayOpen={() => {
            const ready = isReady()
            if (!ready) toWrong()
            return ready
          }}
          onOpen={saw.open}
          send={async (reason) => {
            const read = valueOf(draft, { isNew, taken })
            const name = nameOf()
            sent.current = { name, state: 'changed' }
            sent.current.state = (await saw.send((replaces) => client('settings.set', { params: { area: of.id, name }, body: { value: (read as { value: Record<string, unknown> }).value as never, replaces, reason } }))).state
          }}
          failed={(failure) => <Refused failure={failure} />}
          refresh={refresh}
          at={at}
          hasArrived={({ reason }: Failure) => {
            const isMine = (one: { by: { id: string }; reason: string }): boolean => one.by.id === me && one.reason === reason
            const isWaiting = proposals.some((one) => one.name === sent.current.name && isMine(one))
            if (isWaiting) sent.current.state = 'waits'
            return isWaiting || settings.some((one) => one.name === sent.current.name && one.change !== null && one.change.number !== from && isMine(one.change))
          }}
          said={() => ''}
          goesAway
          onDone={() => {
            kept.delete(key)
            refresh()
            onKept(sent.current.name.replace(/^guards\./, ''), sent.current.state === 'waits')
          }}
        >
          <ul className="space-y-1 text-label">
            <li>{t('guard.form.rule.version')}</li>
            <li>{t('changes.rule.second.looser')}</li>
          </ul>
        </ReasonDialog>
        <Button
          onClick={() => {
            const other = asText(draft)
            if (other) return change(other)
            setProblems({ text: 'guard.form.text.noFields' })
            toWrong()
          }}
        >
          {t(draft.text === null ? 'guard.form.asText' : 'guard.form.asFields')}
        </Button>
        {/* said on the page and not at a field: there is no field for it */}
        {problems.data && (
          <p role="alert" className="basis-full text-label font-medium text-destructive">
            {t(problems.data)}
          </p>
        )}
      </div>
    </div>
  )
}

interface FieldsProps {
  draft: PolicyDraft
  problems: Problems
  change(draft: PolicyDraft): void
}
const GRID = 'grid gap-3 sm:grid-cols-2'

function PolicyFields({ draft, problems, change }: FieldsProps) {
  const { t } = useTexts()
  const wrong = (field: string): string | null => (problems[field] ? t(problems[field]) : null)
  const line = (field: 'title' | 'says' | 'perMinute' | 'usdPerDay', maxLength: number, more: { inputMode?: 'numeric' | 'decimal' } = {}) => (
    <Field field={field} label={t(`guard.form.${field}`)} hint={t(`guard.form.${field}.hint`)} error={wrong(field)}>
      {(shared) => <input {...shared} {...more} autoComplete="off" maxLength={maxLength} value={draft[field]} onChange={(event) => change({ ...draft, [field]: event.target.value })} />}
    </Field>
  )
  return (
    <>
      {line('title', 100)}
      <Part title={t('guard.form.texts')} about={t('guard.form.texts.about')}>
        <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2" data-field="data">
          {CONTENT_SHAPES.map((kind) => (
            <RuleOf key={kind} label={t(`content.kind.${kind}`)} rules={DATA_RULES} chosen={draft.data[kind]} name={(rule) => t(`content.rule.${rule}`)} set={(rule: DataRule) => change({ ...draft, data: { ...draft.data, [kind]: rule } })} />
          ))}
        </div>
        {isHidden(draft.data.date) && <RuleOf label={t('content.hiddenAs.date')} rules={HIDDEN_DATES} chosen={draft.as.date} name={(as) => t(`content.hiddenAs.date.${as}`)} set={(date) => change({ ...draft, as: { ...draft.as, date } })} />}
        {isHidden(draft.data.link) && <RuleOf label={t('content.hiddenAs.link')} rules={HIDDEN_LINKS} chosen={draft.as.link} name={(as) => t(`content.hiddenAs.link.${as}`)} set={(link) => change({ ...draft, as: { ...draft.as, link } })} />}
        <div className="space-y-2">
          <Tick label={t('guard.form.orders')} isOn={draft.orders} set={(orders) => change({ ...draft, orders })} />
          <Tick label={t('guard.form.sense')} isOn={draft.sense} set={(sense) => change({ ...draft, sense })} />
        </div>
      </Part>
      <Part title={t('guard.form.harm')} about={t('guard.form.harm.about')}>
        <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2">
          {CONTENT_HARMS.map((kind) => {
            const { then, level } = draft.harm[kind]
            const set = (next: Partial<PolicyDraft['harm'][typeof kind]>): void => change({ ...draft, harm: { ...draft.harm, [kind]: { then, level, ...next } } })
            return (
              <div key={kind} className="space-y-2">
                <RuleOf label={t(`content.harm.${kind}`)} rules={HARM_RULES} chosen={then} name={(rule) => t(`content.rule.${rule}`)} set={(rule: HarmRule) => set({ then: rule })} />
                {then !== 'let_through' && <RuleOf label={t('guard.form.harm.level', { what: t(`content.harm.${kind}`) })} rules={HARM_LEVELS} chosen={level} name={(one) => t(`content.harm.level.${one}`)} set={(one) => set({ level: one })} />}
              </div>
            )
          })}
        </div>
      </Part>
      <Listed
        list="tools" draft={draft} change={change} first={NEW_TOOL} title={t('guard.form.tools')} about={t('guard.form.tools.about')} add={t('guard.form.tools.add')}
        row={(one, at, set) => (
          <>
            <div className={GRID}>
              <Line at={`${at}.tool`} label={t('guard.form.tool')} hint={t('guard.form.tool.hint')} value={one.tool} most={200} isExact wrong={wrong} set={(tool) => set({ tool })} />
              <Select at={`${at}.when`} label={t('guard.form.when')} all={CONDITIONS} chosen={one.when} name={(when) => t(`guard.when.${when}`)} set={(when: Condition) => set({ when })} />
              {one.when !== 'always' && <Line at={`${at}.value`} label={t('guard.form.value')} hint={t(one.when === 'to' || one.when === 'notTo' ? 'guard.form.value.hint.any' : 'guard.form.value.hint')} value={one.value} most={200} isExact wrong={wrong} set={(value) => set({ value })} />}
              {one.when !== 'always' && <Than at={`${at}.than`} when={one.when} value={one.than} wrong={wrong} set={(than) => set({ than })} />}
              <Select at={`${at}.then`} label={t('guard.form.then')} all={TOOL_RULES} chosen={one.then} name={(then) => t(`content.rule.${then}`)} set={(then: ToolRule) => set({ then })} />
            </div>
            <Line at={`${at}.reason`} label={t('guard.form.reason')} hint={t('guard.form.reason.hint')} value={one.reason} most={300} wrong={wrong} set={(reason) => set({ reason })} />
          </>
        )}
      />
      <Listed
        list="own" draft={draft} change={change} first={NEW_OWN} title={t('guard.form.own')} about={t('guard.form.own.about')} add={t('guard.form.own.add')}
        row={(one, at, set) => (
          <>
            <div className={GRID}>
              <Line at={`${at}.name`} label={t('guard.form.nameOf')} value={one.name} most={60} wrong={wrong} set={(name) => set({ name })} />
              <Select at={`${at}.then`} label={t('guard.form.then')} all={DATA_RULES.filter((rule) => rule !== 'let_through')} chosen={one.then} name={(then) => t(`content.rule.${then}`)} set={(then) => set({ then })} />
            </div>
            <Lines at={`${at}.words`} label={t('guard.form.own.words')} hint={t('guard.form.list.hint')} value={one.words} wrong={wrong} set={(words) => set({ words })} />
            <Line at={`${at}.pattern`} label={t('guard.form.own.pattern')} hint={t('guard.form.own.pattern.hint')} value={one.pattern} most={300} wrong={wrong} isCode set={(pattern) => set({ pattern })} />
          </>
        )}
      />
      <Listed
        list="topics" draft={draft} change={change} first={NEW_TOPIC} title={t('guard.form.topics')} about={t('guard.form.topics.about')} add={t('guard.form.topics.add')}
        row={(one, at, set) => (
          <>
            <div className={GRID}>
              <Line at={`${at}.name`} label={t('guard.form.nameOf')} value={one.name} most={60} wrong={wrong} set={(name) => set({ name })} />
              <Select at={`${at}.then`} label={t('guard.form.then')} all={TOPIC_RULES} chosen={one.then} name={(then) => t(then === 'approval' ? 'guard.rule.approval' : `content.rule.${then}`)} set={(then: TopicRule) => set({ then })} />
            </div>
            <Line at={`${at}.about`} label={t('guard.form.about')} hint={t('guard.form.about.hint')} value={one.about} most={300} wrong={wrong} set={(about) => set({ about })} />
          </>
        )}
      />
      <Listed
        list="only" draft={draft} change={change} first={NEW_ALLOWED} title={t('guard.form.only')} about={t('guard.form.only.about')} add={t('guard.form.only.add')}
        row={(one, at, set) => (
          <div className={GRID}>
            <Line at={`${at}.name`} label={t('guard.form.nameOf')} value={one.name} most={60} wrong={wrong} set={(name) => set({ name })} />
            <Line at={`${at}.about`} label={t('guard.form.about')} hint={t('guard.form.only.hint')} value={one.about} most={300} wrong={wrong} set={(about) => set({ about })} />
          </div>
        )}
      />
      <Part title={t('guard.form.sets')} about={t('guard.form.sets.about')}>
        <div className="grid gap-x-6 gap-y-2 lg:grid-cols-2" data-field="sets">
          {SETS.map((set) => (
            <Tick
              key={set} label={t(SET_NAMES[set])} isOn={draft.sets[set] !== undefined}
              set={(isOn) => {
                const { [set]: _, ...others } = draft.sets
                change({ ...draft, sets: isOn ? { ...others, [set]: QUESTIONS_OF_SET[set] } : others })
              }}
            />
          ))}
        </div>
      </Part>
      <Listed
        list="worded" draft={draft} change={change} first={NEW_WORDED} title={t('guard.form.worded')} about={t('guard.form.worded.about')} add={t('guard.form.worded.add')}
        row={(one, at, set) => (
          <>
            <div className={GRID}>
              <Line at={`${at}.name`} label={t('guard.form.nameOf')} value={one.name} most={80} wrong={wrong} set={(name) => set({ name })} />
              <Select at={`${at}.severity`} label={t('guard.form.worded.severity')} all={severitiesWorstFirst} chosen={one.severity} name={(severity) => t(`severity.${severity}`)} set={(severity) => set({ severity })} />
            </div>
            <Line at={`${at}.rule`} label={t('guard.form.worded.rule')} hint={t('guard.form.worded.rule.hint')} value={one.rule} most={500} wrong={wrong} set={(rule) => set({ rule })} />
            <div className={GRID}>
              <Lines at={`${at}.against`} label={t('guard.form.worded.against')} hint={t('guard.form.worded.examples')} value={one.against} wrong={wrong} set={(against) => set({ against })} />
              <Lines at={`${at}.fine`} label={t('guard.form.worded.fine')} hint={t('guard.form.worded.examples')} value={one.fine} wrong={wrong} set={(fine) => set({ fine })} />
            </div>
          </>
        )}
      />
      <Part title={t('guard.form.map')} about={t('guard.form.map.about')}>
        <Choices field="kept" label={t('guard.form.map.where')} error={null}>
          <Ways all={MAPS} chosen={draft.kept} name={(one) => t(`guard.form.map.${one}`)} set={(one: MapKept) => change({ ...draft, kept: one })} />
        </Choices>
        {draft.kept !== 'nowhere' && (
          <div className="flex max-w-sm items-start gap-3">
            <div className="min-w-0 flex-1">
              <Line at="time" label={t('guard.form.time')} value={draft.time} most={5} wrong={wrong} set={(time) => change({ ...draft, time })} />
            </div>
            {/* beside the field, whose name stands above it */}
            <div className="w-32 shrink-0 pt-6">
              <select aria-label={t('guard.form.unit')} value={draft.unit} onChange={(event) => change({ ...draft, unit: event.target.value as Unit })} className={FIELD}>
                {(Object.keys(UNITS) as Unit[]).map((unit) => (
                  <option key={unit} value={unit}>
                    {t(`guard.unit.${unit}`)}
                  </option>
                ))}
              </select>
            </div>
          </div>
        )}
      </Part>
      <Part title={t('guard.form.limits')}>
        {line('says', 300)}
        <div className={GRID}>
          {line('perMinute', 7, { inputMode: 'numeric' })}
          {draft.topics.length + draft.only.length + draft.worded.length + Object.keys(draft.sets).length > 0 && line('usdPerDay', 13, { inputMode: 'decimal' })}
        </div>
      </Part>
    </>
  )
}

function Part({ title, about, children }: { title: string; about?: string; children: ReactNode }) {
  const id = useId()
  return (
    <section aria-labelledby={id} className="min-w-0 space-y-3 rounded-lg border bg-paper p-4">
      <h2 id={id} className="text-label-lg font-semibold">
        {title}
      </h2>
      {about && <p className="max-w-3xl text-label text-secondary">{about}</p>}
      {children}
    </section>
  )
}

type Lists = 'tools' | 'own' | 'topics' | 'only' | 'worded'
interface ListedProps<L extends Lists> {
  list: L
  draft: PolicyDraft
  change(draft: PolicyDraft): void
  first: PolicyDraft[L][number]
  title: string
  about: string
  add: string
  row(one: PolicyDraft[L][number], at: string, set: (next: Partial<PolicyDraft[L][number]>) => void): ReactNode
}
/** Rules of which there can be none or many. */
function Listed<L extends Lists>({ list, draft, change, first, title, about, add, row }: ListedProps<L>) {
  const { t } = useTexts()
  const box = useRef<HTMLUListElement>(null)
  const adds = useRef<HTMLDivElement>(null)
  const focusOn = useFocusAfterDrawing()
  const all = draft[list] as ReadonlyArray<PolicyDraft[L][number]>
  const put = (next: ReadonlyArray<PolicyDraft[L][number]>): void => change({ ...draft, [list]: next })
  return (
    <Part title={title} about={about}>
      {all.length > 0 && (
        <ul ref={box} className="space-y-3">
          {all.map((one, index) => (
            <li key={index} className="space-y-3 rounded-lg border border-subtle p-3">
              {row(one, `${list}.${index}`, (next) => put(all.map((other, at) => (at === index ? { ...other, ...next } : other))))}
              <Button
                aria-label={t('guard.form.remove.named', { number: String(index + 1), list: title })}
                onClick={() => {
                  put(all.filter((_, at) => at !== index))
                  focusOn(() => adds.current?.querySelector('button'))
                }}
              >
                {t('guard.form.remove')}
              </Button>
            </li>
          ))}
        </ul>
      )}
      <div ref={adds}>
        <Button
          onClick={() => {
            put([...all, first])
            focusOn(() => box.current?.lastElementChild?.querySelector<HTMLElement>('input, select, textarea'))
          }}
        >
          {add}
        </Button>
      </div>
    </Part>
  )
}

interface OneProps {
  at: string
  label: string
  hint?: string
  value: string
  wrong(field: string): string | null
  set(value: string): void
}
/** `isExact`: it is compared letter by letter, so the keyboard of a telephone corrects nothing in it. */
const Line = ({ at, label, hint, value, most, isCode = false, isExact = isCode, wrong, set }: OneProps & { most: number; isCode?: boolean; isExact?: boolean }) => (
  <Field field={at} label={label} {...(hint !== undefined && { hint })} error={wrong(at)}>
    {(shared) => <input {...shared} className={`${shared.className} ${isCode ? 'font-mono' : ''}`} autoComplete="off" spellCheck={isExact ? false : undefined} maxLength={most} value={value} onChange={(event) => set(event.target.value)} />}
  </Field>
)
const Lines = ({ at, label, hint, value, wrong, set }: OneProps) => (
  <Field field={at} label={label} {...(hint !== undefined && { hint })} error={wrong(at)}>
    {(shared) => <textarea {...shared} rows={2} value={value} onChange={(event) => set(event.target.value)} />}
  </Field>
)
/** A number, or a list of words or addresses. */
function Than({ when, ...rest }: Omit<OneProps, 'label' | 'hint'> & { when: Exclude<Condition, 'always'> }) {
  const { t } = useTexts()
  if (when === 'moreThan' || when === 'lessThan') return <Line {...rest} label={t('guard.form.than.amount')} hint={t('guard.form.than.amount.hint')} most={26} />
  const isAddress = when === 'to' || when === 'notTo'
  return <Lines {...rest} label={t(isAddress ? 'guard.form.than.addresses' : 'guard.form.than.words')} hint={t(isAddress ? 'guard.form.than.addresses.hint' : 'guard.form.list.hint')} />
}
function Select<T extends string>({ at, label, all, chosen, name, set }: { at: string; label: string; all: readonly T[]; chosen: T; name(one: T): string; set(one: T): void }) {
  return (
    <Field field={at} label={label} error={null}>
      {(shared) => (
        <select {...shared} value={chosen} onChange={(event) => set(event.target.value as T)}>
          {all.map((one) => (
            <option key={one} value={one}>
              {name(one)}
            </option>
          ))}
        </select>
      )}
    </Field>
  )
}
/** The name on the left and the choice on the right, so that twenty of them can be read. */
function RuleOf<T extends string>({ label, rules, chosen, name, set }: { label: string; rules: readonly T[]; chosen: T; name(rule: T): string; set(rule: T): void }) {
  const id = useId()
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <label htmlFor={id} className="min-w-0 flex-1 basis-40 text-label wrap-anywhere">
        {label}
      </label>
      <select id={id} value={chosen} onChange={(event) => set(event.target.value as T)} className={`${FIELD} max-w-48`}>
        {rules.map((rule) => (
          <option key={rule} value={rule}>
            {name(rule)}
          </option>
        ))}
      </select>
    </div>
  )
}
const Tick = ({ label, isOn, set }: { label: string; isOn: boolean; set(isOn: boolean): void }) => (
  <label className="flex min-h-6 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
    <input type="checkbox" className="mt-0.5 size-4 shrink-0 pointer-coarse:mt-0" checked={isOn} onChange={(event) => set(event.target.checked)} />
    <span className="min-w-0">{label}</span>
  </label>
)
function Ways<T extends string>({ all, chosen, name, set }: { all: readonly T[]; chosen: T; name(one: T): string; set(one: T): void }) {
  const id = useId()
  return (
    <>
      {all.map((one) => (
        <label key={one} className="flex min-h-6 items-start gap-2 text-label pointer-coarse:min-h-11 pointer-coarse:items-center">
          <input type="radio" name={id} className="mt-0.5 size-4 shrink-0 pointer-coarse:mt-0" checked={chosen === one} onChange={() => set(one)} />
          <span className="min-w-0">{name(one)}</span>
        </label>
      ))}
    </>
  )
}
