/**
 * Helpers the components of `@nexgile/ui` share (ART-69, #311). Not exported from the module: nothing in
 * a public type refers to them, so `nexgile-ui.d.ts` leaves this file out.
 */
import { createContext, useContext, type CSSProperties } from 'react'

/** Class names joined, the empty ones left out. */
export function cx(...names: Array<string | false | null | undefined>): string | undefined {
  const joined = names.filter(Boolean).join(' ')
  return joined || undefined
}

/** A spacing step of the style (1 to 9 → `var(--space-n)`), or any CSS length as written. */
export function space(value: number | string | undefined): string | undefined {
  if (value === undefined) return undefined
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0 && value <= 9 ? (value === 0 ? '0' : `var(--space-${value})`) : `${value}px`
  return value
}

/** A style object with custom properties set, those left undefined dropped. */
export function withVars(style: CSSProperties | undefined, vars: Record<string, string | number | undefined>): CSSProperties | undefined {
  const set = Object.entries(vars).filter(([, value]) => value !== undefined)
  if (set.length === 0) return style
  return { ...Object.fromEntries(set), ...style } as CSSProperties
}

/** Ids joined for `aria-describedby`, the missing ones left out. */
export function ids(...values: Array<string | false | null | undefined>): string | undefined {
  const joined = values.filter(Boolean).join(' ')
  return joined || undefined
}

/** What a `Field` tells the one control inside it: its id, the ids that describe it, and its state. */
export interface FieldState {
  id: string
  describedBy?: string
  invalid: boolean
  required: boolean
  disabled: boolean
}

export const FieldContext = createContext<FieldState | null>(null)

export function useField(): FieldState | null {
  return useContext(FieldContext)
}

/** The props a form control takes from the `Field` around it, its own props first. */
export function fieldProps(
  field: FieldState | null,
  own: { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: boolean | 'true' | 'false' | 'grammar' | 'spelling'; required?: boolean; disabled?: boolean; invalid?: boolean },
): { id?: string; 'aria-describedby'?: string; 'aria-invalid'?: true; required?: boolean; disabled?: boolean } {
  const invalid = own.invalid ?? (own['aria-invalid'] === true || own['aria-invalid'] === 'true' ? true : field?.invalid)
  return {
    id: own.id ?? field?.id,
    'aria-describedby': ids(own['aria-describedby'], field?.describedBy),
    ...(invalid ? { 'aria-invalid': true } : {}),
    required: own.required ?? (field?.required || undefined),
    disabled: own.disabled ?? (field?.disabled || undefined),
  }
}

/** The colour of chart series `index` (0-based): the style's eight chart tokens, in turn. */
export function seriesColor(index: number): string {
  return `var(--chart-${(index % 8) + 1})`
}

/** The elements inside `root` that take focus with Tab, in order. */
export function focusableIn(root: HTMLElement): HTMLElement[] {
  const selector = 'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"]), summary'
  return Array.from(root.querySelectorAll<HTMLElement>(selector)).filter(element => !element.closest('[hidden]') && element.getClientRects().length > 0)
}
