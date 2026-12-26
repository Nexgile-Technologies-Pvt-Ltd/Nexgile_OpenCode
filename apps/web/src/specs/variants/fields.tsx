/**
 * SCP-10: the two ways a person names variants. `VariantSelects`: one of each dimension, for what is for one variant (a
 * reading view, a download, a test run). `MarkFields`: for whom a rule or a test case is, all, only some or not some.
 */
import { useId } from 'react'
import { useTranslation } from 'react-i18next'
import { VariantIndex, variantKey, type ProjectVariants, type VariantMark } from '@nexgile/spec-model/variant-marks'
import { chosenWith } from './model'

export const VARIANT_SELECT = 'h-9 max-w-full min-w-0 rounded-md border border-[color:var(--border-control)] bg-background px-2 text-label-sm outline-none focus-visible:ring-2 focus-visible:ring-accent disabled:opacity-60'

export interface VariantSelectsProps {
  variants: ProjectVariants
  /** One code of each dimension at most. */
  codes: readonly string[]
  onChange(codes: string[]): void
  /** What no choice says ("Everybody"); the dimension's name is beside it. */
  none: string
  disabled?: boolean
  /** What the selects are for, before the name of each dimension ("Show for"), for a reader who hears one alone. */
  label: string
  describedBy?: string | undefined
  /** The name above each select, as the fields of a form have it. */
  isStacked?: boolean
}

/** The dimension that a code the project lost is shown in: the first one that no other code names; -1: each has one. */
export const lostIn = (codes: readonly string[], index: VariantIndex): number => index.variants.findIndex((_, d) => !codes.some((c) => index.find(c)?.dimension === d))

/** A select for each dimension of the project. */
export function VariantSelects({ variants, codes, onChange, none, disabled = false, label, describedBy, isStacked = false }: VariantSelectsProps) {
  const id = useId()
  const index = new VariantIndex(variants)
  const lostAt = lostIn(codes, index)
  return (
    <>
      {variants.map((dimension, d) => {
        const code = codes.find((c) => index.find(c)?.dimension === d) ?? ''
        // a code that the project lost since: still what is chosen, until somebody chooses again
        const lost = lostAt === d ? codes.find((c) => !index.find(c)) : undefined
        return (
          <span key={dimension.name} className={isStacked ? 'flex min-w-0 flex-col gap-1' : 'flex min-w-0 flex-wrap items-center gap-2'}>
            <label htmlFor={`${id}-${d}`} className={`min-w-0 text-label-sm wrap-anywhere ${isStacked ? 'font-medium' : ''}`} dir="auto">
              <span className="sr-only">{label} </span>
              {dimension.name}
            </label>
            <select id={`${id}-${d}`} value={code || (lost ?? '')} disabled={disabled} aria-describedby={describedBy} onChange={(event) => onChange(chosenWith(lost === undefined ? codes : codes.filter((c) => index.find(c)), d, event.target.value || null, variants))} className={VARIANT_SELECT} data-variant-select={d}>
              <option value="">{none}</option>
              {lost !== undefined && <option value={lost}>{lost}</option>}
              {dimension.variants.map((v) => (
                <option key={v.code} value={v.code}>{`${v.name} (${v.code})`}</option>
              ))}
            </select>
          </span>
        )
      })}
    </>
  )
}

/** For whom something is, as a form has it: `only` and `not` keep their codes while the person changes their mind. */
export interface MarkForm {
  kind: 'all' | 'only' | 'not'
  codes: readonly string[]
}
export const markFormOf = (mark: VariantMark | null, variants: ProjectVariants): MarkForm =>
  mark === null || (mark.kind === 'not' && mark.codes.length === 0) ? { kind: 'all', codes: [] } : { kind: mark.kind, codes: new VariantIndex(variants).inOrder(mark.codes) }
/** The mark of a form; undefined when nothing is ticked for "only" or "not". */
export const markOfForm = ({ kind, codes }: MarkForm): VariantMark | null | undefined => (kind === 'all' ? null : codes.length === 0 ? undefined : { kind, codes: [...codes] })

const KINDS = [
  { kind: 'all', key: 'specs.variants.for.all' },
  { kind: 'only', key: 'specs.variants.for.only' },
  { kind: 'not', key: 'specs.variants.for.not' },
] as const

export interface MarkFieldsProps {
  variants: ProjectVariants
  form: MarkForm
  onChange(form: MarkForm): void
  /** Nothing was ticked, and somebody pressed the button. */
  empty: boolean
  disabled?: boolean
  legend: string
}

export function MarkFields({ variants, form, onChange, empty, disabled = false, legend }: MarkFieldsProps) {
  const { t } = useTranslation()
  const id = useId()
  const index = new VariantIndex(variants)
  const chosen = new Set(form.codes.map(variantKey))
  const lost = form.codes.filter((code) => !index.find(code))
  const toggle = (code: string, on: boolean) => onChange({ ...form, codes: index.inOrder(on ? [...form.codes, code] : form.codes.filter((c) => variantKey(c) !== variantKey(code))) })
  const box = (code: string, name: string, isLost: boolean) => (
    <label key={code} className="flex min-w-0 items-start gap-2 text-label-sm">
      <input type="checkbox" checked={chosen.has(variantKey(code))} onChange={(event) => toggle(code, event.target.checked)} aria-invalid={empty ? true : undefined} aria-describedby={empty ? `${id}-empty` : undefined} className="mt-0.5 size-4 shrink-0 accent-accent-solid" data-variant-box={code} />
      <span className="min-w-0 wrap-anywhere" dir="auto">{isLost ? t('specs.variants.for.lost', { code }) : `${name} (${code})`}</span>
    </label>
  )
  return (
    <fieldset disabled={disabled} className="flex min-w-0 flex-col gap-2" data-variant-mark={form.kind}>
      <legend className="mb-1 text-label-sm font-medium">{legend}</legend>
      <div className="flex min-w-0 flex-wrap gap-x-4 gap-y-1">
        {KINDS.map(({ kind, key }) => (
          <label key={kind} className="flex items-center gap-2 text-label-sm">
            <input type="radio" name={`${id}-kind`} checked={form.kind === kind} onChange={() => onChange({ ...form, kind })} className="size-4 shrink-0 accent-accent-solid" data-variant-kind={kind} />
            {t(key)}
          </label>
        ))}
      </div>
      {form.kind !== 'all' && (
        <div className="flex max-h-56 min-w-0 flex-col gap-3 overflow-y-auto rounded-md border border-border p-3">
          {variants.map((dimension) => (
            <div key={dimension.name} role="group" aria-label={dimension.name} className="flex min-w-0 flex-col gap-1.5">
              {variants.length > 1 && <span className="text-label-sm text-foreground/70 wrap-anywhere" dir="auto">{dimension.name}</span>}
              <div className="grid min-w-0 gap-x-4 gap-y-1.5 sm:grid-cols-2">{dimension.variants.map((v) => box(v.code, v.name, false))}</div>
            </div>
          ))}
          {lost.length > 0 && <div className="flex min-w-0 flex-col gap-1.5">{lost.map((code) => box(code, code, true))}</div>}
        </div>
      )}
      {form.kind !== 'all' && variants.length > 1 && <p className="text-label-sm text-foreground/70">{t(form.kind === 'only' ? 'specs.variants.for.onlyHint' : 'specs.variants.for.notHint')}</p>}
      {empty && <p id={`${id}-empty`} className="text-label-sm text-destructive" data-variant-mark-empty="">{t('specs.variants.for.empty')}</p>}
    </fieldset>
  )
}
