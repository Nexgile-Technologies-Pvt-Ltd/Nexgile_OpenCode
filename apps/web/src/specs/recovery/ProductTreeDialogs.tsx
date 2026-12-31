/**
 * WHL-2: the dialogs that change the tree of the product: a feature's words, its place, two that become one, one that becomes several, what
 * is left out and what is missing. A change shows in the tree as soon as the dialog is closed; what cannot be made is said in the dialog,
 * and what was typed stays there.
 */
import { useId, useMemo, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { RECOVERY_TREE_LIMITS, type RecoveryFeature, type RecoveryTreeFeatureChange } from '@nexgile/platform-client'
import { branchOf, partsOf } from '@nexgile/spec-model/product-tree'
import { formatNumber } from '../../format'
import { SecondaryButton } from '../../pages/page-parts'
import { SettingsDialog } from '../../settings/components/SettingsDialog'
import { SpecsProblemNotice } from '../components/parts'
import { SPECS_FIELD } from '../components/SpecsScreen'
import { describedBy, Field } from '../parity/parts'
import { Buttons } from './dialogs'
import type { RecoveryProblem } from './model'
import { PlaceName } from './parts'
import { isUnsent, isWaiting, treeRows } from './product-tree'

const L = RECOVERY_TREE_LIMITS
const CODE = /^[A-Z][A-Z0-9]{0,9}(?:-[A-Z][A-Z0-9]{0,9}){0,3}$/

export type TreeAsk = { do: 'rename' | 'move' | 'join' | 'divide' | 'leave_out'; id: string } | { do: 'add'; parentId: string | null }

export interface TreeDialogProps {
  ask: TreeAsk
  features: readonly RecoveryFeature[]
  /** Makes the change; what it answers is why not, and the dialog stays. */
  onChange(change: RecoveryTreeFeatureChange): RecoveryProblem | null
  onClose(): void
}

export function TreeDialog(props: TreeDialogProps) {
  const { ask, features } = props
  if (ask.do === 'add') return <AddFeature {...props} parentId={ask.parentId} />
  // as it was when the person asked: somebody else can change or remove it meanwhile
  return <OfFeature key={`${ask.do}:${ask.id}`} {...props} act={ask.do} now={features.find((f) => f.id === ask.id) ?? null} />
}

type FormProps = Omit<TreeDialogProps, 'ask'> & { feature: RecoveryFeature }
const FORMS = { rename: Rename, move: Place, join: Join, divide: Divide, leave_out: LeaveOut } as const

function OfFeature({ act, now, ...props }: TreeDialogProps & { act: keyof typeof FORMS; now: RecoveryFeature | null }) {
  const first = useRef(now)
  const Form = FORMS[act]
  return first.current ? <Form {...props} feature={first.current} /> : null
}

/** Says what is wrong once somebody pressed Save, and goes to the first field with a fault. */
function useForm(onChange: TreeDialogProps['onChange'], onClose: () => void) {
  const id = useId()
  const [touched, setTouched] = useState(false)
  const [problem, setProblem] = useState<RecoveryProblem | null>(null)
  const submit = (faults: Readonly<Record<string, string | null>>, change: () => RecoveryTreeFeatureChange | null) => {
    setTouched(true)
    const wrong = Object.keys(faults).find((field) => faults[field] !== null)
    if (wrong) return void document.getElementById(`${id}-${wrong}`)?.focus()
    const made = change()
    const why = made && onChange(made)
    if (why) setProblem(why)
    else onClose()
  }
  return { id, problem, submit, shown: (fault: string | null) => (touched ? fault : null) }
}

function useTextFault() {
  const { t } = useTranslation()
  return (text: string, max: number, missing: string | null) => (text.trim() === '' ? missing : text.trim().length > max ? t('specs.cutover.form.tooLong', { max: formatNumber(max) }) : null)
}

function TextField({ id, label, hint, value, fault, max, onChange, ...data }: { id: string; label: string; hint?: string; value: string; fault: string | null; max: number; onChange(value: string): void; [data: `data-${string}`]: string }) {
  return (
    <Field id={id} label={label} hint={hint} fault={fault}>
      <input id={id} dir="auto" autoComplete="off" className={SPECS_FIELD} value={value} maxLength={max + 100} onChange={(event) => onChange(event.target.value)} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(id, hint !== undefined, fault !== null)} {...data} />
    </Field>
  )
}

/** The features to choose one of, each under the one that it belongs to. */
function FeatureSelect({ id, value, features, top, allowed, onChange, ...data }: { id: string; value: string; features: readonly RecoveryFeature[]; /** The entry for none of them. */ top: string | null; allowed(f: RecoveryFeature, level: number): boolean; onChange(id: string): void; [data: `data-${string}`]: string }) {
  const rows = useMemo(() => treeRows(features, new Set()), [features])
  return (
    <select id={id} className={`${SPECS_FIELD} max-w-full truncate`} value={value} onChange={(event) => onChange(event.target.value)} {...data}>
      {top !== null && <option value="">{top}</option>}
      {rows.flatMap(({ feature: f, level }) => (allowed(f, level) ? [<option key={f.id} value={f.id}>{`${'\u2003'.repeat(level - 1)}${f.code} ${f.name}`}</option>] : []))}
    </select>
  )
}

function Rename({ feature, onChange, onClose }: FormProps) {
  const { t } = useTranslation()
  const { id, problem, submit, shown } = useForm(onChange, onClose)
  const textFault = useTextFault()
  const [name, setName] = useState(feature.name)
  const [sentence, setSentence] = useState(feature.sentence)
  const [code, setCode] = useState(feature.code)
  const faults = {
    name: textFault(name, L.nameChars, t('specs.recovery.tree.form.nameMissing')),
    sentence: textFault(sentence, L.sentenceChars, null),
    code: CODE.test(code) ? null : t('specs.recovery.tree.form.codeWrong'),
  }
  return (
    <SettingsDialog
      name="tree-rename"
      title={t('specs.recovery.tree.rename.title', { name: feature.name })}
      onClose={onClose}
      onSubmit={() =>
        submit(faults, () => {
          const next = { ...(name.trim() === feature.name ? {} : { name: name.trim() }), ...(sentence.trim() === feature.sentence ? {} : { sentence: sentence.trim() }), ...(code === feature.code ? {} : { code }) }
          return Object.keys(next).length === 0 ? null : { do: 'rename', id: feature.id, version: feature.version, ...next }
        })
      }
      actions={<Buttons busy={false} onClose={onClose} save={t('specs.recovery.tree.rename.save')} />}
    >
      <TextField id={`${id}-name`} label={t('specs.recovery.tree.form.name')} value={name} fault={shown(faults.name)} max={L.nameChars} onChange={setName} data-tree-field="name" />
      <TextField id={`${id}-sentence`} label={t('specs.recovery.tree.form.sentence')} value={sentence} fault={shown(faults.sentence)} max={L.sentenceChars} onChange={setSentence} data-tree-field="sentence" />
      <TextField id={`${id}-code`} label={t('specs.recovery.tree.form.code')} hint={t('specs.recovery.tree.form.codeHint', { code: feature.code })} value={code} fault={shown(faults.code)} max={L.codeChars} onChange={(typed) => setCode(typed.toUpperCase().trim())} data-tree-field="code" />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

const AS_FIRST = '-'

function Place({ feature, features, onChange, onClose }: FormProps) {
  const { t } = useTranslation()
  const { id, problem, submit } = useForm(onChange, onClose)
  const parts = useMemo(() => partsOf(features), [features])
  const own = useMemo(() => new Set(branchOf(features, feature.id).map((f) => f.id)), [features, feature.id])
  const besideOf = (parentId: string) => (parts.get(parentId || null) ?? []).filter((f) => f.id !== feature.id && f.state === 'in')
  const [parent, setParent] = useState(feature.parentId ?? '')
  const beside = besideOf(parent)
  const before = (parts.get(feature.parentId) ?? []).filter((f) => f.state === 'in')
  const [after, setAfter] = useState(before[before.findIndex((f) => f.id === feature.id) - 1]?.id ?? AS_FIRST)
  return (
    <SettingsDialog
      name="tree-move"
      title={t('specs.recovery.tree.move.title', { name: feature.name })}
      description={<p>{t('specs.recovery.tree.move.text')}</p>}
      onClose={onClose}
      onSubmit={() => submit({}, () => ({ do: 'move', id: feature.id, version: feature.version, parentId: parent || null, after: after === AS_FIRST ? null : after }))}
      actions={<Buttons busy={false} onClose={onClose} save={t('specs.recovery.tree.move.save')} />}
    >
      <Field id={`${id}-parent`} label={t('specs.recovery.tree.move.under')}>
        <FeatureSelect
          id={`${id}-parent`}
          value={parent}
          features={features}
          top={t('specs.recovery.tree.move.top')}
          allowed={(f, level) => !own.has(f.id) && !isUnsent(f.id) && level < L.levels}
          onChange={(next) => {
            setParent(next)
            // as the last one there, unless the person says another place
            setAfter(besideOf(next).at(-1)?.id ?? AS_FIRST)
          }}
          data-tree-field="parent"
        />
      </Field>
      {beside.length > 0 && (
        <Field id={`${id}-after`} label={t('specs.recovery.tree.move.after')}>
          <select id={`${id}-after`} className={`${SPECS_FIELD} max-w-full truncate`} value={after} onChange={(event) => setAfter(event.target.value)} data-tree-field="after">
            <option value={AS_FIRST}>{t('specs.recovery.tree.move.first')}</option>
            {beside.map((f) => (isUnsent(f.id) ? null : <option key={f.id} value={f.id}>{t('specs.recovery.tree.move.afterOne', { name: f.name })}</option>))}
          </select>
        </Field>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function Join({ feature, features, onChange, onClose }: FormProps) {
  const { t } = useTranslation()
  const { id, problem, submit, shown } = useForm(onChange, onClose)
  const own = useMemo(() => new Set(branchOf(features, feature.id).map((f) => f.id)), [features, feature.id])
  const [into, setInto] = useState('')
  const other = features.find((f) => f.id === into)
  const faults = { into: other ? null : t('specs.recovery.tree.join.missing') }
  return (
    <SettingsDialog
      name="tree-join"
      title={t('specs.recovery.tree.join.title', { name: feature.name })}
      description={<p>{t('specs.recovery.tree.join.text', { name: feature.name })}</p>}
      onClose={onClose}
      onSubmit={() => submit(faults, () => ({ do: 'join', id: feature.id, version: feature.version, into, intoVersion: other!.version }))}
      actions={<Buttons busy={false} onClose={onClose} save={t('specs.recovery.tree.join.save')} />}
    >
      <Field id={`${id}-into`} label={t('specs.recovery.tree.join.into')} fault={shown(faults.into)}>
        <FeatureSelect id={`${id}-into`} value={into} features={features} top={t('specs.recovery.tree.join.choose')} allowed={(f) => !own.has(f.id) && !isUnsent(f.id) && isWaiting(f)} onChange={setInto} data-tree-field="into" />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

interface NewPart {
  key: number
  name: string
}

function Divide({ feature, features, onChange, onClose }: FormProps) {
  const { t } = useTranslation()
  const { id, problem, submit, shown } = useForm(onChange, onClose)
  const textFault = useTextFault()
  const level = useMemo(() => treeRows(features, new Set()).find((r) => r.feature.id === feature.id)?.level ?? 1, [features, feature.id])
  const count = useRef(2)
  const [where, setWhere] = useState<'under' | 'beside'>(level < L.levels ? 'under' : 'beside')
  const [parts, setParts] = useState<readonly NewPart[]>([{ key: 1, name: '' }, { key: 2, name: '' }])
  /** The part that a place goes to; one that is not here stays. */
  const [goesTo, setGoesTo] = useState<ReadonlyMap<string, number>>(new Map())
  const named = parts.filter((p) => p.name.trim() !== '')
  const faults: Record<string, string | null> = Object.fromEntries(parts.map((p, i) => [`part-${p.key}`, textFault(p.name, L.nameChars, i === 0 && named.length === 0 ? t('specs.recovery.tree.divide.missing') : null)]))
  const placeKey = (p: RecoveryFeature['places'][number]) => `${p.repository}\n${p.path}`
  const places = feature.places.filter((p) => !p.alsoRead)
  return (
    <SettingsDialog
      name="tree-divide"
      title={t('specs.recovery.tree.divide.title', { name: feature.name })}
      description={<p>{t('specs.recovery.tree.divide.text')}</p>}
      wide
      scrollBody
      onClose={onClose}
      onSubmit={() =>
        submit(faults, () => ({
          do: 'divide',
          id: feature.id,
          version: feature.version,
          where,
          parts: named.map((p) => {
            const own = places.filter((place) => goesTo.get(placeKey(place)) === p.key).map(({ repository, path }) => ({ repository, path }))
            return { name: p.name.trim(), ...(own.length > 0 ? { places: own } : {}) }
          }),
        }))
      }
      actions={<Buttons busy={false} onClose={onClose} save={t('specs.recovery.tree.divide.save')} />}
    >
      <fieldset className="flex min-w-0 flex-col gap-2">
        <legend className="mb-1.5 text-label-sm font-medium">{t('specs.recovery.tree.divide.parts')}</legend>
        {parts.map((p, i) => {
          const field = `${id}-part-${p.key}`
          const fault = shown(faults[`part-${p.key}`] ?? null)
          return (
            <div key={p.key} className="flex min-w-0 flex-col gap-1">
              <div className="flex min-w-0 items-center gap-1">
                <input id={field} dir="auto" autoComplete="off" className={SPECS_FIELD} value={p.name} maxLength={L.nameChars + 100} aria-label={t('specs.recovery.tree.divide.name', { number: formatNumber(i + 1) })} aria-invalid={fault ? true : undefined} aria-describedby={describedBy(field, false, fault !== null)} onChange={(event) => setParts(parts.map((one) => (one.key === p.key ? { ...one, name: event.target.value } : one)))} data-tree-part={i + 1} />
                {parts.length > 1 && (
                  <button
                    type="button"
                    className="flex size-11 shrink-0 items-center justify-center rounded-md text-secondary hover:bg-fill-hover hover:text-foreground focus-visible:ring-2 focus-visible:ring-accent focus-visible:outline-none"
                    aria-label={t('specs.recovery.tree.divide.remove', { number: formatNumber(i + 1) })}
                    onClick={() => {
                      const left = parts.filter((one) => one.key !== p.key)
                      setParts(left)
                      setGoesTo(new Map([...goesTo].filter(([, to]) => to !== p.key)))
                      document.getElementById(`${id}-part-${left[Math.max(0, i - 1)]!.key}`)?.focus()
                    }}
                  >
                    <X aria-hidden="true" className="size-4" />
                  </button>
                )}
              </div>
              {fault && <p id={`${field}-fault`} className="text-label-sm text-destructive">{fault}</p>}
            </div>
          )
        })}
        {parts.length < L.parts && (
          <SecondaryButton className="w-fit gap-2" onClick={() => setParts([...parts, { key: ++count.current, name: '' }])} data-tree-part-add=""><Plus aria-hidden="true" className="size-4" />{t('specs.recovery.tree.divide.another')}</SecondaryButton>
        )}
      </fieldset>
      {level < L.levels && (
        <fieldset className="flex min-w-0 flex-col">
          <legend className="text-label-sm font-medium">{t('specs.recovery.tree.divide.where')}</legend>
          {(['under', 'beside'] as const).map((one) => (
            <label key={one} className="flex min-h-11 min-w-0 items-center gap-2 text-label-sm">
              <input type="radio" name={`${id}-where`} className="size-4 shrink-0 accent-[var(--color-accent)]" checked={where === one} onChange={() => setWhere(one)} data-tree-where={one} />
              <span className="min-w-0 wrap-anywhere">{t(one === 'under' ? 'specs.recovery.tree.divide.under' : 'specs.recovery.tree.divide.beside', { name: feature.name })}</span>
            </label>
          ))}
        </fieldset>
      )}
      {places.length > 0 && named.length > 0 && (
        <fieldset className="flex min-w-0 flex-col gap-2">
          <legend className="text-label-sm font-medium">{t('specs.recovery.tree.divide.places')}</legend>
          <p className="text-label-sm text-foreground/70">{t('specs.recovery.tree.divide.placesHint', { name: feature.name })}</p>
          <ul className="flex min-w-0 flex-col divide-y divide-border">
            {places.map((place, i) => {
              const key = placeKey(place)
              return (
                <li key={key} className="flex min-w-0 flex-wrap items-center gap-2 py-1.5 text-label-sm">
                  <span id={`${id}-place-${i}`} className="min-w-0 flex-1 basis-48"><PlaceName path={place.path} /></span>
                  <select className={`${SPECS_FIELD} !w-auto max-w-full basis-48 truncate`} aria-labelledby={`${id}-place-${i}`} value={named.some((p) => p.key === goesTo.get(key)) ? goesTo.get(key) : ''} onChange={(event) => { const next = new Map(goesTo); if (event.target.value === '') next.delete(key); else next.set(key, Number(event.target.value)); setGoesTo(next) }} data-tree-place={place.path}>
                    <option value="">{t('specs.recovery.tree.divide.stays', { name: feature.name })}</option>
                    {named.map((p) => <option key={p.key} value={p.key}>{p.name.trim()}</option>)}
                  </select>
                </li>
              )
            })}
          </ul>
        </fieldset>
      )}
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function LeaveOut({ feature, features, onChange, onClose }: FormProps) {
  const { t } = useTranslation()
  const { id, problem, submit } = useForm(onChange, onClose)
  const textFault = useTextFault()
  const [reason, setReason] = useState('')
  const fault = textFault(reason, L.reasonChars, null)
  const parts = branchOf(features, feature.id).filter((f) => f.state === 'in').length - 1
  return (
    <SettingsDialog
      name="tree-leave-out"
      title={t('specs.recovery.tree.leave.title', { name: feature.name })}
      description={<p>{parts > 0 ? t('specs.recovery.tree.leave.withParts', { count: parts, number: formatNumber(parts) }) : t('specs.recovery.tree.leave.text')}</p>}
      onClose={onClose}
      onSubmit={() => submit({ reason: fault }, () => ({ do: 'leave_out', id: feature.id, version: feature.version, ...(reason.trim() === '' ? {} : { reason: reason.trim() }) }))}
      actions={<Buttons busy={false} onClose={onClose} save={t('specs.recovery.tree.leave.save')} />}
    >
      <TextField id={`${id}-reason`} label={t('specs.recovery.tree.leave.reason')} value={reason} fault={fault} max={L.reasonChars} onChange={setReason} data-tree-field="reason" />
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}

function AddFeature({ parentId, features, onChange, onClose }: Omit<TreeDialogProps, 'ask'> & { parentId: string | null }) {
  const { t } = useTranslation()
  const { id, problem, submit, shown } = useForm(onChange, onClose)
  const textFault = useTextFault()
  const [name, setName] = useState('')
  const [sentence, setSentence] = useState('')
  const [parent, setParent] = useState(parentId ?? '')
  const faults = {
    name: textFault(name, L.nameChars, t('specs.recovery.tree.form.nameMissing')),
    sentence: textFault(sentence, L.sentenceChars, t('specs.recovery.tree.add.sentenceMissing')),
  }
  return (
    <SettingsDialog
      name="tree-add"
      title={t('specs.recovery.tree.add.title')}
      description={<p>{t('specs.recovery.tree.add.text')}</p>}
      onClose={onClose}
      onSubmit={() => submit(faults, () => ({ do: 'add', parentId: parent || null, name: name.trim(), sentence: sentence.trim() }))}
      actions={<Buttons busy={false} onClose={onClose} save={t('specs.recovery.tree.add.save')} />}
    >
      <TextField id={`${id}-name`} label={t('specs.recovery.tree.form.name')} value={name} fault={shown(faults.name)} max={L.nameChars} onChange={setName} data-tree-field="name" />
      <TextField id={`${id}-sentence`} label={t('specs.recovery.tree.add.sentence')} hint={t('specs.recovery.tree.add.sentenceHint')} value={sentence} fault={shown(faults.sentence)} max={L.sentenceChars} onChange={setSentence} data-tree-field="sentence" />
      <Field id={`${id}-parent`} label={t('specs.recovery.tree.move.under')}>
        <FeatureSelect id={`${id}-parent`} value={parent} features={features} top={t('specs.recovery.tree.move.top')} allowed={(f, level) => !isUnsent(f.id) && level < L.levels} onChange={setParent} data-tree-field="parent" />
      </Field>
      <SpecsProblemNotice problem={problem} />
    </SettingsDialog>
  )
}
