/**
 * SCP-10 in the web app, without React: for whom a rule or a test is in words, the variant in a page's address, and the
 * form of the project's list.
 */
import { isVariantMarkWord, SPEC_VARIANT_LIMITS, SpecVariantCode, variantCodeKey, type SpecVariantDimension } from '@nexgile/platform-client'
import { VariantIndex, type ProjectVariants, type VariantMark } from '@nexgile/spec-model/variant-marks'
import { formatList } from '../../format'
import { codeOf } from '../../shell/errors'
import { specsProblem, type SpecsProblem } from '../specs-errors'

export type Translate = (key: string, values?: Record<string, unknown>) => string

/** The names of these variants, in the project's order; a code that the project does not have (any more) as it is. */
export function namesOf(codes: readonly string[], variants: ProjectVariants): string[] {
  const index = new VariantIndex(variants)
  return index.inOrder(codes).map((code) => index.find(code)?.variant.name ?? code)
}

/** `Germany · Professional`: one variant of each dimension. */
export const oneName = (codes: readonly string[], variants: ProjectVariants): string => namesOf(codes, variants).join(' · ')

/** "Only Germany and Austria", "All but Switzerland". */
export function markWords(mark: VariantMark | null, variants: ProjectVariants, t: Translate): string {
  if (mark === null || (mark.kind === 'not' && mark.codes.length === 0)) return t('specs.variants.mark.all')
  return t(mark.kind === 'only' ? 'specs.variants.mark.only' : 'specs.variants.mark.not', { names: formatList(namesOf(mark.codes, variants)) })
}

/** The words of a mark that the history of a test case keeps as `DE, AT` or `not DE`. */
export function writtenMarkWords(written: string, variants: ProjectVariants, t: Translate): string {
  const isNot = written.startsWith('not ')
  const codes = (isNot ? written.slice(4) : written).split(',').map((code) => code.trim()).filter(Boolean)
  return markWords(codes.length === 0 ? null : { kind: isNot ? 'not' : 'only', codes }, variants, t)
}

// ---- the variant in the address ----

export const VARIANT_PARAM = 'variant'

/** The variant that a page's address names; none when the project does not have it. */
export function variantOfSearch(search: string, variants: ProjectVariants): string[] {
  const codes = (new URLSearchParams(search).get(VARIANT_PARAM) ?? '').split(',').map((code) => code.trim()).filter(Boolean)
  if (codes.length === 0) return []
  const index = new VariantIndex(variants)
  return index.chosen(codes) ? index.inOrder(codes) : []
}

/** The same address with another variant; without one, the whole text. */
export function searchWithVariant(search: string, codes: readonly string[]): string {
  const params = new URLSearchParams(search)
  params.delete(VARIANT_PARAM)
  const rest = params.toString()
  // a comma that reads as one
  const variant = codes.length === 0 ? '' : `${VARIANT_PARAM}=${codes.map(encodeURIComponent).join(',')}`
  const all = [rest, variant].filter(Boolean).join('&')
  return all === '' ? '' : `?${all}`
}

/** The codes with another choice in one dimension (null: none). */
export function chosenWith(codes: readonly string[], dimension: number, code: string | null, variants: ProjectVariants): string[] {
  const mine = new Set((variants[dimension]?.variants ?? []).map((v) => variantCodeKey(v.code)))
  const others = codes.filter((c) => !mine.has(variantCodeKey(c)))
  return new VariantIndex(variants).inOrder(code === null ? others : [...others, code])
}

// ---- the form of the list ----

export interface VariantRow {
  /** Stays with the row while it is edited. */
  key: number
  code: string
  name: string
}
export interface DimensionForm {
  key: number
  name: string
  variants: VariantRow[]
}

let keys = 0
export const newRow = (code = '', name = ''): VariantRow => ({ key: ++keys, code, name })
export const newDimension = (name = ''): DimensionForm => ({ key: ++keys, name, variants: [newRow()] })
export const formOf = (dimensions: ProjectVariants): DimensionForm[] => dimensions.map((d) => ({ key: ++keys, name: d.name, variants: d.variants.map((v) => newRow(v.code, v.name)) }))

const tidy = (text: string) => text.normalize('NFC').replace(/\s+/g, ' ').trim()
const isEmpty = (row: VariantRow) => tidy(row.code) === '' && tidy(row.name) === ''

export interface FormFault {
  /** `d<key>` for a dimension's name, `c<key>` and `n<key>` for a row's code and name. */
  field: string
  key: string
  values?: Record<string, string | number>
}

/** The list that a form makes, and what is wrong with it. An empty row at the end of a dimension is not one. */
export function listOfForm(form: readonly DimensionForm[]): { dimensions: SpecVariantDimension[]; faults: FormFault[] } {
  const L = SPEC_VARIANT_LIMITS
  const faults: FormFault[] = []
  const names = new Set<string>()
  const codes = new Set<string>()
  let count = 0
  const dimensions = form.map((d) => {
    const name = tidy(d.name)
    const at = `d${d.key}`
    if (name === '') faults.push({ field: at, key: 'specs.variants.form.required' })
    else if (name.length > L.dimensionNameChars) faults.push({ field: at, key: 'specs.variants.form.tooLong', values: { max: L.dimensionNameChars } })
    else if (names.has(variantCodeKey(name))) faults.push({ field: at, key: 'specs.variants.form.repeated' })
    names.add(variantCodeKey(name))
    const rows = d.variants.filter((row) => !isEmpty(row))
    if (rows.length === 0) faults.push({ field: d.variants[0] ? `c${d.variants[0].key}` : at, key: 'specs.variants.form.noVariant' })
    const called = new Set<string>()
    const variants = rows.map((row) => {
      const variant = { code: tidy(row.code), name: tidy(row.name) }
      // more empty rows than the limit can be filled in afterwards: said at the first one that is too many
      if (++count === L.variants + 1) faults.push({ field: `c${row.key}`, key: 'specs.variants.list.full', values: { max: L.variants } })
      else if (variant.code === '') faults.push({ field: `c${row.key}`, key: 'specs.variants.form.required' })
      else if (variant.code.length > L.codeChars) faults.push({ field: `c${row.key}`, key: 'specs.variants.form.tooLong', values: { max: L.codeChars } })
      else if (isVariantMarkWord(variant.code)) faults.push({ field: `c${row.key}`, key: 'specs.variants.form.codeWord', values: { code: variant.code } })
      else if (!SpecVariantCode.safeParse(variant.code).success) faults.push({ field: `c${row.key}`, key: 'specs.variants.form.code' })
      else if (codes.has(variantCodeKey(variant.code))) faults.push({ field: `c${row.key}`, key: 'specs.variants.form.repeatedCode' })
      codes.add(variantCodeKey(variant.code))
      if (variant.name === '') faults.push({ field: `n${row.key}`, key: 'specs.variants.form.required' })
      else if (variant.name.length > L.nameChars) faults.push({ field: `n${row.key}`, key: 'specs.variants.form.tooLong', values: { max: L.nameChars } })
      else if (called.has(variantCodeKey(variant.name))) faults.push({ field: `n${row.key}`, key: 'specs.variants.form.repeatedName' })
      called.add(variantCodeKey(variant.name))
      return variant
    })
    return { name, variants }
  })
  return { dimensions, faults }
}

/** How many variants a form has, which is what the limit counts. */
export const rowsIn = (form: readonly DimensionForm[]): number => form.reduce((n, d) => n + d.variants.filter((row) => !isEmpty(row)).length, 0)

/** The codes of `before` that `after` does not have any more: marks that name them are then wrong. */
export function codesGone(before: ProjectVariants, after: ProjectVariants): string[] {
  const index = new VariantIndex(after)
  return before.flatMap((d) => d.variants).map((v) => v.code).filter((code) => !index.find(code))
}

/** Whether each of these codes went because its variant got another one: nothing is removed then. */
export function areRecoded(codes: readonly string[], before: ProjectVariants, after: ProjectVariants): boolean {
  const [was, is] = [before, after].map((list) => new VariantIndex(list)) as [VariantIndex, VariantIndex]
  const fresh = new Set(is.variants.flatMap((d) => d.variants.flatMap((v) => (was.find(v.code) ? [] : [variantCodeKey(v.name)]))))
  return codes.length > 0 && codes.every((code) => fresh.has(variantCodeKey(was.find(code)?.variant.name ?? '')))
}

export type VariantsProblem = SpecsProblem & {
  /** Somebody else was first: the list is read again. */
  stale?: boolean
}
export function variantsProblem(error: unknown): VariantsProblem {
  return codeOf(error) === 'version_conflict' ? { key: 'specs.variants.errors.stale', stale: true } : specsProblem(error)
}

/**
 * The form after somebody else saved the list first (`base` is the list the form was made from, `now` the list as it is):
 * what they added is added, what they took away or named otherwise and nobody changed here goes or gets that name, and
 * everything typed here stays.
 */
export function mergedForm(form: readonly DimensionForm[], base: ProjectVariants, now: ProjectVariants): DimensionForm[] {
  const was = new VariantIndex(base)
  const is = new VariantIndex(now)
  /** The row as the others left it; the row itself when it was typed here, null when they took it away. */
  const rowNow = (row: VariantRow): VariantRow | null => {
    const before = was.find(tidy(row.code))?.variant
    if (before === undefined || before.name !== tidy(row.name)) return row
    const after = is.find(row.code)?.variant
    return after === undefined ? null : after.name === before.name ? row : { ...row, name: after.name }
  }
  /** Their name of a list, which has at least one of the variants it had: a name typed here stays. */
  const nameNow = (d: DimensionForm): string => {
    const before = base.find((b) => b.name === tidy(d.name))
    if (!before || now.some((n) => n.name === before.name)) return d.name
    return now.find((n) => n.variants.some((v) => before.variants.some((b) => variantCodeKey(b.code) === variantCodeKey(v.code))))?.name ?? d.name
  }
  const out = form.map((d) => ({ ...d, name: nameNow(d), variants: d.variants.flatMap((row) => rowNow(row) ?? []) }))
  const typed = new Set(form.flatMap((d) => d.variants.map((row) => variantCodeKey(tidy(row.code)))))
  for (const dimension of now) {
    const added = dimension.variants.filter((v) => !was.find(v.code) && !typed.has(variantCodeKey(v.code)))
    if (added.length === 0) continue
    const rows = added.map((v) => newRow(v.code, v.name))
    const codes = new Set(dimension.variants.map((v) => variantCodeKey(v.code)))
    // a list that got another name here is still the one with their other variants
    const same = out.find((d) => variantCodeKey(tidy(d.name)) === variantCodeKey(dimension.name)) ?? out.find((d) => d.variants.some((row) => codes.has(variantCodeKey(tidy(row.code)))))
    if (same) same.variants.push(...rows)
    else out.push({ key: ++keys, name: dimension.name, variants: rows })
  }
  return out.filter((d) => d.variants.length > 0)
}

/** Whether a form says something else than the list it was made from. */
export const formDiffers = (form: readonly DimensionForm[], base: ProjectVariants): boolean =>
  JSON.stringify(form.map((d) => [tidy(d.name), d.variants.filter((row) => !isEmpty(row)).map((row) => [tidy(row.code), tidy(row.name)])])) !==
  JSON.stringify(base.map((d) => [d.name, d.variants.map((v) => [v.code, v.name])]))
