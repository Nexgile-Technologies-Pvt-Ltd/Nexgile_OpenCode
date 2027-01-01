/** RPL-8: what the page of products that become one shows and sends, without React. */
import {
  MERGE_SHOWS,
  PRODUCT_MERGE_LIMITS,
  type ChooseMergeRowsBody,
  type MergeChoice,
  type MergeFeature,
  type MergeRisk,
  type MergeShow,
  type MergeSide,
  type ProductMerge,
  type ProductMergeRefusal,
  type ProductMergeRow,
  type UpdateMergeRowBody,
} from '@nexgile/platform-client'
import { formatNumber } from '../../format'
import { serverNow } from '../../server-clock'
import { parityProblem, type ParityProblem } from '../parity/model'
import { codeOf, detailsOf, invalidFields, reasonOf } from '../../shell/errors'

// ---- the address ----

export interface MergeQuery {
  merge: string | null
  view: 'target' | null
  show: MergeShow | null
  q: string
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
export const SEARCH_CHARS = 200

/** What an address shows; anything the API would refuse is left out. */
export function readMergeQuery(search: string): MergeQuery {
  const p = new URLSearchParams(search)
  const id = p.get('merge')
  const show = p.get('show')
  return {
    merge: id && UUID.test(id) ? id.toLowerCase() : null,
    view: p.get('view') === 'target' ? 'target' : null,
    show: (MERGE_SHOWS as readonly string[]).includes(show ?? '') ? (show as MergeShow) : null,
    q: [...(p.get('q') ?? '')].slice(0, SEARCH_CHARS).join(''),
  }
}
export function mergeSearch(q: Partial<MergeQuery>): string {
  const p = new URLSearchParams()
  if (q.merge) p.set('merge', q.merge)
  if (q.view) p.set('view', q.view)
  if (q.show) p.set('show', q.show)
  if (q.q?.trim()) p.set('q', q.q.trim())
  const s = p.toString()
  return s ? `?${s}` : ''
}

// ---- a drop ----

/** Features of a dropped row whose drop was asked for and that are open again in their product's list: nobody agreed, or somebody opened them. */
export const notDropped = (row: Pick<ProductMergeRow, 'choice' | 'made' | 'features'>): MergeFeature[] =>
  row.choice?.kind === 'drop' && row.made ? row.features.filter((f) => f.parity.state === 'open' && !f.parity.waiting && !f.gone) : []

// ---- words ----

export const LETTERS: Readonly<Record<MergeSide, string>> = { a: 'A', b: 'B', c: 'C' }
export const RISK_KEYS = { low: 'specs.productMerge.risk.low', medium: 'specs.productMerge.risk.medium', high: 'specs.productMerge.risk.high' } as const satisfies Record<MergeRisk, string>
export const SHOW_KEYS = {
  open: 'specs.productMerge.show.open',
  a: 'specs.productMerge.show.side',
  b: 'specs.productMerge.show.side',
  c: 'specs.productMerge.show.side',
  new: 'specs.productMerge.show.new',
  drop: 'specs.productMerge.show.drop',
  common: 'specs.productMerge.show.common',
  alone: 'specs.productMerge.show.alone',
  promised: 'specs.productMerge.show.promised',
  proposed: 'specs.productMerge.show.proposed',
} as const satisfies Record<MergeShow, string>
/** The filters that this merge has rows for by its sides. */
export const showsOf = (merge: Pick<ProductMerge, 'sides'>): MergeShow[] => MERGE_SHOWS.filter((s) => (s !== 'a' && s !== 'b' && s !== 'c') || merge.sides.some((x) => x.side === s))

export const nameOfSide = (merge: Pick<ProductMerge, 'sides'>, side: MergeSide): string => {
  const s = merge.sides.find((x) => x.side === side)
  return s ? (s.folder ? `${s.name}: ${s.folder}` : s.name) : LETTERS[side]
}
export const refOf = (r: Pick<ProductMergeRow, 'id' | 'version'>) => ({ id: r.id, version: r.version })

/** A row that the person may choose for, join and split: they edit the target and read each of its products, and its feature is not made. */
export const mayChange = (row: Pick<ProductMergeRow, 'mayRead' | 'made'>, merge: Pick<ProductMerge, 'mayEdit'>): boolean => merge.mayEdit && row.mayRead && !row.made?.document
/** The sides that every one of these rows has. */
export const sidesInAll = (rows: ReadonlyArray<{ features: ReadonlyArray<Pick<MergeFeature, 'side'>> }>, merge: Pick<ProductMerge, 'sides'>): MergeSide[] =>
  merge.sides.map((s) => s.side).filter((side) => rows.every((r) => r.features.some((f) => f.side === side)))
/** The features of these rows that customers lose with this choice, and that a contract promises them. */
export const promisesLost = (rows: readonly ProductMergeRow[], pick: Choice | null): Array<{ row: ProductMergeRow; feature: MergeFeature }> => {
  if (pick === null) return []
  const taken = sideOfPick(pick)
  return rows.flatMap((row) => row.features.filter((f) => f.side !== taken && f.promises.length + f.morePromises > 0).map((feature) => ({ row, feature })))
}

// ---- choosing ----

/** What is picked in the dialog: a side, built new, or dropped. */
export type Choice = `side:${MergeSide}` | Exclude<MergeChoice, 'side'>
export const sideOfPick = (pick: Choice): MergeSide | null => (pick.startsWith('side:') ? (pick.slice(5) as MergeSide) : null)
export const pickOf = (choice: ProductMergeRow['choice']): Choice | null => (choice === null ? null : choice.kind === 'side' ? `side:${choice.side!}` : choice.kind)

/** A row's choice and what stands in it, to tell whether somebody else chose for it, or made it another row, since a dialog was opened. */
export const choiceFields = ({ choice, features }: Pick<ProductMergeRow, 'choice' | 'features'>) => ({
  pick: pickOf(choice),
  reason: choice?.reason ?? null,
  owner: choice?.owner?.id ?? null,
  features: features.map((f) => f.id).sort(),
})
/** What a dialog says of a row, in the same words; null takes the choice back. It is about the features that the row had when it was opened. */
export const chosenFields = (opened: Pick<ProductMergeRow, 'features'>, chosen: { pick: Choice; reason: string; owner: string } | null) => ({
  ...choiceFields({ choice: null, features: opened.features }),
  ...(chosen && { ...chosen, reason: chosen.reason.trim() }),
})

export function chooseBody(rows: ReadonlyArray<Pick<ProductMergeRow, 'id' | 'version'>>, pick: Choice, reason: string, ownerId: string): ChooseMergeRowsBody {
  const side = sideOfPick(pick)
  return { rows: rows.map(refOf), ...(side ? { choice: 'side', side } : { choice: pick as 'new' | 'drop' }), reason: reason.trim(), ...(ownerId ? { ownerId } : {}) }
}

export type Fault = { key: string; values?: Record<string, string> }
export const reasonFault = (reason: string): Fault | null => {
  const n = reason.trim().length
  if (n === 0) return { key: 'specs.productMerge.choose.reasonMissing' }
  return n > PRODUCT_MERGE_LIMITS.reasonChars ? tooLong(PRODUCT_MERGE_LIMITS.reasonChars) : null
}
export const tooLong = (max: number): Fault => ({ key: 'specs.productMerge.tooLong', values: { max: formatNumber(max) } })

// ---- the facts of a row ----

export interface FeatureForm {
  customers: string
  since: string
  risk: MergeRisk | ''
  cost: string
}
export interface RowForm {
  name: string
  difference: string
  features: Record<string, FeatureForm>
}
export const rowForm = (row: ProductMergeRow): RowForm => ({
  name: row.newName ?? '',
  difference: row.difference?.text ?? '',
  features: Object.fromEntries(row.features.map((f) => [f.id, { customers: f.customers?.toString() ?? '', since: f.since?.toString() ?? '', risk: f.risk ?? '', cost: f.cost ?? '' }])),
})

/** "1 200", "1,200", "1.200" and "1200" are the same number of customers; null: no whole number. */
export function wholeNumber(text: string): number | null {
  const digits = text.trim().replace(/(?<=\d)[\s\u00a0\u202f.,'’](?=\d{3}(?!\d))/g, '')
  return /^\d{1,12}$/.test(digits) ? Number(digits) : null
}

export const stillIn = (opened: Pick<ProductMergeRow, 'features'>, now: Pick<ProductMergeRow, 'features'>): MergeFeature[] => opened.features.filter((f) => now.features.some((x) => x.id === f.id))

/** What is wrong, by its field: `name`, `difference`, or `<field>:<feature>`; in the order of the form. `thisYear`: no feature is there since a later one. */
export function rowFaults(form: RowForm, thisYear = new Date(serverNow()).getFullYear()): Map<string, Fault> {
  const out = new Map<string, Fault>()
  if (form.name.trim().length > PRODUCT_MERGE_LIMITS.featureNameChars) out.set('name', tooLong(PRODUCT_MERGE_LIMITS.featureNameChars))
  for (const [id, f] of Object.entries(form.features)) {
    const n = wholeNumber(f.customers)
    if (f.customers.trim() !== '' && (n === null || n > PRODUCT_MERGE_LIMITS.customers)) out.set(`customers:${id}`, { key: 'specs.productMerge.row.customersWrong', values: { max: formatNumber(PRODUCT_MERGE_LIMITS.customers) } })
    const year = /^\d{4}$/.test(f.since.trim()) ? Number(f.since) : NaN
    if (f.since.trim() !== '' && !(year >= PRODUCT_MERGE_LIMITS.sinceFrom && year <= PRODUCT_MERGE_LIMITS.sinceTo)) out.set(`since:${id}`, { key: 'specs.productMerge.row.sinceWrong' })
    else if (year > thisYear) out.set(`since:${id}`, { key: 'specs.productMerge.row.sinceAhead' })
    if (f.cost.trim().length > PRODUCT_MERGE_LIMITS.costChars) out.set(`cost:${id}`, tooLong(PRODUCT_MERGE_LIMITS.costChars))
  }
  if (form.difference.trim().length > PRODUCT_MERGE_LIMITS.differenceChars) out.set('difference', tooLong(PRODUCT_MERGE_LIMITS.differenceChars))
  return out
}

/** Only what was changed since the form was opened, so that what somebody else typed meanwhile stays; null: nothing was. A feature that has left the row since is not the row's any more. */
export function rowChange(opened: ProductMergeRow, form: RowForm, now: Pick<ProductMergeRow, 'version' | 'features'>): UpdateMergeRowBody | null {
  const before = rowForm(opened)
  const features = stillIn(opened, now).flatMap((f) => {
    const [was, now] = [before.features[f.id]!, form.features[f.id]!]
    const changed = {
      ...(now.customers.trim() !== was.customers ? { customers: now.customers.trim() === '' ? null : wholeNumber(now.customers) } : {}),
      ...(now.since.trim() !== was.since ? { since: now.since.trim() === '' ? null : Number(now.since) } : {}),
      ...(now.risk !== was.risk ? { risk: now.risk || null } : {}),
      ...(now.cost.trim() !== was.cost ? { cost: now.cost.trim() || null } : {}),
    }
    return Object.keys(changed).length === 0 ? [] : [{ id: f.id, ...changed }]
  })
  const change = {
    ...(form.name.trim() !== before.name ? { newName: form.name.trim() || null } : {}),
    ...(form.difference.trim() !== before.difference.trim() ? { difference: form.difference.trim() || null } : {}),
    ...(features.length > 0 ? { features } : {}),
  }
  return Object.keys(change).length === 0 ? null : { version: now.version, ...change }
}

type Typed = Partial<Pick<MergeFeature, 'customers' | 'since' | 'risk' | 'cost'>>
const typedFields = (features: ReadonlyArray<{ id: string } & Typed>) =>
  Object.fromEntries(features.flatMap((f) => (['customers', 'since', 'risk', 'cost'] as const).flatMap((field) => (f[field] === undefined ? [] : [[`${field}:${f.id}`, f[field]]]))))
/** What people type about a row, each fact by itself, as `rowChange` sends it. */
export const rowFields = (row: Pick<ProductMergeRow, 'newName' | 'difference' | 'features'>) => ({ newName: row.newName, difference: row.difference?.text ?? null, ...typedFields(row.features) })
export const changeFields = ({ version: _, features = [], ...own }: UpdateMergeRowBody) => ({ ...own, ...typedFields(features) })

// ---- what goes wrong ----

const REASONS: Record<ProductMergeRefusal, { key: string; stale?: boolean }> = {
  merge_side_missing: { key: 'specs.productMerge.errors.sideMissing', stale: true },
  merge_row_made: { key: 'specs.productMerge.errors.rowMade', stale: true },
  merge_open_rows: { key: 'specs.productMerge.errors.openRows', stale: true },
  merge_nothing_to_make: { key: 'specs.productMerge.errors.nothingToMake', stale: true },
  merge_proposal_gone: { key: 'specs.productMerge.errors.proposalGone', stale: true },
  merge_sides_overlap: { key: 'specs.productMerge.errors.sidesOverlap' },
}
export function mergeProblem(error: unknown): ParityProblem {
  const reason = reasonOf(error)
  if (reason && Object.hasOwn(REASONS, reason)) return REASONS[reason as ProductMergeRefusal]
  if (reason === 'old_side_hidden') return { key: 'specs.productMerge.errors.sideHidden', stale: true }
  if (reason === 'parity_sides_overlap') return { key: 'specs.productMerge.errors.targetOverlap' }
  const code = codeOf(error)
  // a row that is gone was joined, parted or taken out by somebody else
  if (code === 'version_conflict' || code === 'not_found') return { key: 'specs.productMerge.errors.changed', stale: true }
  if (code === 'feature_disabled') return { key: 'specs.productMerge.off', stale: true }
  if (invalidFields(error).includes('ownerId')) return { key: 'specs.productMerge.errors.ownerWithoutRole' }
  if (code === 'limit_reached') {
    const { limit, max } = detailsOf(error)
    if (limit === 'product_merges_per_project') return { key: 'specs.productMerge.errors.tooMany', values: { max: formatNumber(PRODUCT_MERGE_LIMITS.perProject) } }
    if (limit !== 'parity_plans_per_project') return { key: 'specs.productMerge.errors.noRoom', values: { max: typeof max === 'number' ? formatNumber(max) : '' } }
  }
  return parityProblem(error)
}
