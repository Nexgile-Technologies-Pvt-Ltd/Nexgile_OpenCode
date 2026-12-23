/**
 * RPL-1: brings the items of a parity plan up to date with both sides as they are now. Pure: `sync.ts` reads the rows
 * and writes what this answers.
 *
 * - Every feature of the old side, and every rule of these features, has one item. One that comes up later is `late`.
 * - What leaves a side stays in the plan with its last name (`gone`): a deleted feature always, a rule and a feature
 *   that was moved out of the folder when a person did something with it (else its item goes with it).
 * - A feature or rule of the new side that no old item is paired with is an `added` item; a rule is listed below the
 *   feature that its own feature is paired with.
 * - The state of an item follows from its decision (`standingOf`): a decision holds while what it was made on (`judged`:
 *   the words of both sides and the pairs) is still so. When it is not, the item is open again and `lookAgain` says why;
 *   the decision stays beside it, and holds again when the change is taken back.
 */
import { PARITY_LIMITS, type ParityDecision, type ParityGone, type ParityLevel, type ParityLookAgain, type ParityState } from '@nexgile/platform-client'

export interface SideRule {
  id: string
  ref: string | null
  text: string
  digest: string
}
export interface SideFeature {
  id: string
  title: string
  /** 1 at the top of the side's folder. */
  depth: number
  /** What its rules say, or its text when it has none. */
  digest: string
  rules: SideRule[]
}
/** A side as it is now: its features in tree order. Null: its project is gone, and what the plan knows of it stays. */
export interface SideNow {
  features: SideFeature[]
  /** The project's live features outside the folder. */
  elsewhere: ReadonlySet<string>
}

/** What a decision was made on. */
export interface Judged {
  old: { digest: string | null; gone: boolean; ref: string | null; text: string | null }
  /** By the row of the pair (`parity_targets.id`). */
  new: Array<{ id: string; digest: string | null; gone: boolean; name: string; ref: string | null; text: string | null }>
}

export interface ItemRow {
  id: string
  level: ParityLevel
  parentId: string | null
  position: number
  depth: number
  oldFeatureId: string | null
  oldRuleId: string | null
  /** The feature's title, of a rule its feature's; null: on the new side only. */
  oldName: string | null
  oldRef: string | null
  oldText: string | null
  oldDigest: string | null
  oldGone: ParityGone | null
  oldGoneAt: Date | null
  late: boolean
  state: ParityState
  decision: ParityDecision | null
  agreed: boolean
  judged: Judged | null
  lookAgain: ParityLookAgain[]
  lookAgainAt: Date | null
  /** Whether a person ever did something with it (it has a history). */
  touched: boolean
  version: number
}

export interface TargetRow {
  id: string
  itemId: string
  featureId: string | null
  ruleId: string | null
  name: string
  ref: string | null
  text: string | null
  digest: string | null
  gone: ParityGone | null
  goneAt: Date | null
}

export interface ReconcileInput {
  items: readonly ItemRow[]
  targets: readonly TargetRow[]
  old: SideNow | null
  new: SideNow | null
  /** False for the first comparison, and after the folder of a side was changed: nothing is late then. */
  later: boolean
  at: Date
  newId: () => string
  max?: number
}

export interface Reconciled {
  insertItems: ItemRow[]
  updateItems: ItemRow[]
  deleteItems: string[]
  insertTargets: TargetRow[]
  updateTargets: TargetRow[]
  deleteTargets: string[]
  /** The history that Nexgile writes: a decision that needs another look, and one that holds again. */
  events: Array<{ itemId: string; kind: 'look_again' | 'holds_again'; why: ParityLookAgain[] }>
}

/** The places of what is on the new side only: after everything old. */
const ADDED_FEATURES = 1_000_000
const ADDED_RULES = 100_000

/** Whether the item is one of the old side (else it is `added`). */
export const isOld = (i: Pick<ItemRow, 'oldName'>): boolean => i.oldName !== null

/** Why a decision no longer holds as it was made; none: it holds. Not for a feature's rules, which `reconcile` adds. */
export function changedSince(item: Pick<ItemRow, 'decision' | 'judged' | 'oldDigest' | 'oldGone'>, targets: readonly TargetRow[]): ParityLookAgain[] {
  const { judged, decision } = item
  if (!decision || !judged) return []
  const why: ParityLookAgain[] = []
  if (item.oldDigest !== judged.old.digest) why.push('old_wording')
  const then = new Map(judged.new.map((t) => [t.id, t]))
  const both = targets.flatMap((t) => (then.has(t.id) ? [[then.get(t.id)!, t] as const] : []))
  if (both.some(([a, b]) => a.digest !== b.digest)) why.push('new_wording')
  // what is dropped may leave the old side too
  if (item.oldGone !== null && !judged.old.gone && decision !== 'dropped') why.push('old_gone')
  if (both.some(([a, b]) => b.gone !== null && !a.gone)) why.push('new_gone')
  if (targets.length !== judged.new.length || both.length !== targets.length) why.push('pairs')
  return why
}

const put = <V>(lists: Map<string, V[]>, key: string, value: V) => {
  const list = lists.get(key)
  if (list) list.push(value)
  else lists.set(key, [value])
}
const sameList = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every((v, i) => v === b[i])

export function reconcile(input: ReconcileInput): Reconciled {
  const { at, newId } = input
  const max = input.max ?? PARITY_LIMITS.itemsPerPlan
  const before = new Map(input.items.map((i) => [i.id, i]))
  const items = new Map(input.items.map((i) => [i.id, { ...i }]))
  const targetsBefore = new Map(input.targets.map((t) => [t.id, t]))
  const targets = new Map(input.targets.map((t) => [t.id, { ...t }]))
  const of = new Map<string, TargetRow[]>()
  for (const t of targets.values()) put(of, t.itemId, t)
  const targetsOf = (id: string) => of.get(id) ?? []
  const deleted = new Set<string>()
  const childrenOf = new Map<string, ItemRow[]>()
  for (const i of items.values()) if (i.parentId) put(childrenOf, i.parentId, i)

  const remove = (id: string) => {
    deleted.add(id)
    items.delete(id)
    for (const t of targetsOf(id)) targets.delete(t.id)
    for (const c of childrenOf.get(id) ?? []) if (items.has(c.id)) remove(c.id)
  }
  const room = () => items.size < max
  const add = (row: Pick<ItemRow, 'level' | 'parentId' | 'position' | 'state'> & Partial<ItemRow>): ItemRow => {
    const item: ItemRow = {
      id: newId(),
      depth: 1,
      oldFeatureId: null,
      oldRuleId: null,
      oldName: null,
      oldRef: null,
      oldText: null,
      oldDigest: null,
      oldGone: null,
      oldGoneAt: null,
      late: false,
      decision: null,
      agreed: false,
      judged: null,
      lookAgain: [],
      lookAgainAt: null,
      touched: false,
      version: 1,
      ...row,
    }
    items.set(item.id, item)
    if (item.parentId) put(childrenOf, item.parentId, item)
    return item
  }
  const setGone = (i: ItemRow, why: ParityGone | null) => {
    if (i.oldGone === why) return
    i.oldGoneAt = why === null ? null : (i.oldGoneAt ?? at)
    i.oldGone = why
  }
  const isTouched = (i: ItemRow) => i.touched || i.decision !== null || targetsOf(i.id).length > 0

  // ---- the old side ----
  if (input.old) {
    const now = new Map(input.old.features.map((f, position) => [f.id, { f, position }]))
    const known = new Map<string, ItemRow>()
    let last = input.old.features.length
    for (const i of [...items.values()].filter((x) => x.level === 'feature' && isOld(x)).sort((a, b) => a.position - b.position)) {
      const here = i.oldFeatureId ? now.get(i.oldFeatureId) : undefined
      if (here) {
        known.set(here.f.id, i)
        Object.assign(i, { oldName: here.f.title, oldDigest: here.f.digest, depth: here.f.depth, position: here.position })
        setGone(i, null)
        continue
      }
      const moved = i.oldFeatureId !== null && input.old.elsewhere.has(i.oldFeatureId)
      const rules = childrenOf.get(i.id) ?? []
      if (moved && ![i, ...rules].some((x) => isOld(x) && isTouched(x))) {
        remove(i.id)
        continue
      }
      i.position = last++
      const why = moved ? 'moved' : 'deleted'
      setGone(i, why)
      for (const r of rules) if (isOld(r)) setGone(r, why)
    }
    input.old.features.forEach((f, position) => {
      let item = known.get(f.id)
      if (!item) {
        if (!room()) return
        item = add({ level: 'feature', parentId: null, position, depth: f.depth, state: 'open', oldFeatureId: f.id, oldName: f.title, oldDigest: f.digest, late: input.later })
      }
      const parentId = item.id
      const mine = (childrenOf.get(parentId) ?? []).filter((r) => isOld(r) && items.has(r.id))
      const byRule = new Map(mine.flatMap((r) => (r.oldRuleId ? [[r.oldRuleId, r] as const] : [])))
      const seen = new Set<string>()
      f.rules.forEach((rule, at_) => {
        const r = byRule.get(rule.id)
        if (r) {
          seen.add(r.id)
          Object.assign(r, { oldName: f.title, oldRef: rule.ref, oldText: rule.text, oldDigest: rule.digest, position: at_ })
          setGone(r, null)
        } else if (room()) {
          seen.add(add({ level: 'rule', parentId, position: at_, state: 'open', oldFeatureId: f.id, oldRuleId: rule.id, oldName: f.title, oldRef: rule.ref, oldText: rule.text, oldDigest: rule.digest, late: input.later }).id)
        }
      })
      let end = f.rules.length
      for (const r of mine) {
        if (seen.has(r.id)) continue
        if (!isTouched(r)) {
          remove(r.id)
          continue
        }
        Object.assign(r, { oldName: f.title, position: end++ })
        setGone(r, 'left')
      }
    })
  }

  // ---- the new side: what the pairs point to ----
  const newSide = input.new
  if (newSide) {
    const features = new Map(newSide.features.map((f) => [f.id, f]))
    const rules = new Map(newSide.features.flatMap((f) => f.rules.map((r) => [r.id, { rule: r, feature: f }] as const)))
    const mark = (t: TargetRow, why: ParityGone | null) => {
      if (t.gone === why) return
      t.goneAt = why === null ? null : (t.goneAt ?? at)
      t.gone = why
    }
    const whyGone = (t: TargetRow): ParityGone => (t.featureId === null ? 'deleted' : features.has(t.featureId) ? 'left' : newSide.elsewhere.has(t.featureId) ? 'moved' : 'deleted')
    for (const t of targets.values()) {
      const item = items.get(t.itemId)
      if (!item) continue
      if (item.level === 'feature') {
        const f = t.featureId ? features.get(t.featureId) : undefined
        if (f) Object.assign(t, { name: f.title, digest: f.digest })
        mark(t, f ? null : whyGone(t))
      } else {
        const found = t.ruleId ? rules.get(t.ruleId) : undefined
        if (found) Object.assign(t, { featureId: found.feature.id, name: found.feature.title, ref: found.rule.ref, text: found.rule.text, digest: found.rule.digest })
        mark(t, found ? null : whyGone(t))
      }
    }

    // ---- what is on the new side only ----
    const pairedFeatures = new Map<string, string>()
    const pairedRules = new Set<string>()
    const oldFeatures = [...items.values()].filter((i) => i.level === 'feature' && isOld(i)).sort((a, b) => a.position - b.position)
    for (const i of oldFeatures) for (const t of targetsOf(i.id)) if (t.featureId && !pairedFeatures.has(t.featureId)) pairedFeatures.set(t.featureId, i.id)
    for (const i of items.values()) if (i.level === 'rule' && isOld(i)) for (const t of targetsOf(i.id)) if (t.ruleId) pairedRules.add(t.ruleId)

    const addedFeatures = new Map<string, ItemRow>()
    let lastAdded = ADDED_FEATURES + newSide.features.length
    for (const i of [...items.values()].filter((x) => x.level === 'feature' && !isOld(x))) {
      const [t] = targetsOf(i.id)
      if (!t || (t.featureId && pairedFeatures.has(t.featureId)) || t.gone === 'moved') remove(i.id)
      else if (t.gone !== null) i.position = lastAdded++
      else if (t.featureId) addedFeatures.set(t.featureId, i)
    }
    const addTarget = (item: ItemRow, f: SideFeature, r: SideRule | null) => {
      const t: TargetRow = { id: newId(), itemId: item.id, featureId: f.id, ruleId: r?.id ?? null, name: f.title, ref: r?.ref ?? null, text: r?.text ?? null, digest: r?.digest ?? f.digest, gone: null, goneAt: null }
      targets.set(t.id, t)
      put(of, item.id, t)
    }
    newSide.features.forEach((f, n) => {
      if (pairedFeatures.has(f.id)) return
      const item = addedFeatures.get(f.id)
      if (item) Object.assign(item, { position: ADDED_FEATURES + n, depth: f.depth })
      else if (room()) {
        const made = add({ level: 'feature', parentId: null, position: ADDED_FEATURES + n, depth: f.depth, state: 'added' })
        addTarget(made, f, null)
        addedFeatures.set(f.id, made)
      }
    })

    const addedRules = new Map<string, ItemRow>()
    for (const i of [...items.values()].filter((x) => x.level === 'rule' && !isOld(x))) {
      const [t] = targetsOf(i.id)
      if (!t || !t.ruleId || t.gone !== null || pairedRules.has(t.ruleId)) remove(i.id)
      else addedRules.set(t.ruleId, i)
    }
    let n = ADDED_RULES
    for (const f of newSide.features) {
      const parentId = pairedFeatures.get(f.id) ?? addedFeatures.get(f.id)?.id
      if (!parentId) continue
      for (const r of f.rules) {
        if (pairedRules.has(r.id)) continue
        const item = addedRules.get(r.id)
        if (item) Object.assign(item, { parentId, position: n++ })
        else if (room()) addTarget(add({ level: 'rule', parentId, position: n++, state: 'added' }), f, r)
      }
    }
  }

  // ---- where each item stands ----
  const events: Reconciled['events'] = []
  /** The state the item's own decision gives it; `rules`: those of the feature that were decided otherwise. */
  const own = (i: ItemRow, otherwise: boolean): { state: ParityState; why: ParityLookAgain[] } => {
    if (!isOld(i)) return { state: 'added', why: [] }
    if (!i.decision) return { state: 'open', why: [] }
    const why = changedSince(i, targetsOf(i.id))
    if (i.decision === 'kept' && otherwise) why.push('rules')
    return { state: why.length > 0 || (i.decision === 'dropped' && !i.agreed) ? 'open' : i.decision, why }
  }
  const settle = (i: ItemRow, next: { state: ParityState; why: ParityLookAgain[] }) => {
    if (!sameList(i.lookAgain, next.why)) {
      events.push({ itemId: i.id, kind: next.why.length > 0 ? 'look_again' : 'holds_again', why: next.why })
      i.lookAgainAt = next.why.length === 0 ? null : (i.lookAgainAt ?? at)
      i.lookAgain = next.why
    }
    i.state = next.state
  }
  const otherwise = new Set<string>()
  const rulesOf = [...items.values()].filter((i) => i.level === 'rule')
  for (const i of rulesOf) {
    const next = own(i, false)
    settle(i, next)
    if (i.parentId && (next.state === 'changed' || next.state === 'dropped')) otherwise.add(i.parentId)
  }
  for (const i of items.values()) if (i.level === 'feature') settle(i, own(i, otherwise.has(i.id)))
  for (const i of rulesOf) if (i.decision === null && isOld(i) && items.get(i.parentId!)?.state === 'dropped') i.state = 'dropped'

  // ---- what changed ----
  const insertItems: ItemRow[] = []
  const updateItems: ItemRow[] = []
  const changedTargets = new Set<string>()
  const insertTargets: TargetRow[] = []
  const updateTargets: TargetRow[] = []
  for (const t of targets.values()) {
    const was = targetsBefore.get(t.id)
    if (!was) insertTargets.push(t)
    else if (was.name !== t.name || was.ref !== t.ref || was.text !== t.text || was.digest !== t.digest || was.gone !== t.gone || was.featureId !== t.featureId) {
      updateTargets.push(t)
      if (was.digest !== t.digest || was.gone !== t.gone) changedTargets.add(t.itemId)
    }
  }
  for (const i of items.values()) {
    const was = before.get(i.id)
    if (!was) {
      insertItems.push(i)
      continue
    }
    // what a person decides on: they are asked to look at it again before their answer counts
    const seen = was.oldDigest !== i.oldDigest || was.oldGone !== i.oldGone || was.state !== i.state || !sameList(was.lookAgain, i.lookAgain) || changedTargets.has(i.id)
    if (seen) i.version = was.version + 1
    if (seen || was.parentId !== i.parentId || was.position !== i.position || was.depth !== i.depth || was.oldName !== i.oldName || was.oldRef !== i.oldRef || was.oldText !== i.oldText) updateItems.push(i)
  }
  // a feature goes in before its rules
  insertItems.sort((a, b) => Number(a.level === 'rule') - Number(b.level === 'rule'))
  return {
    insertItems,
    updateItems,
    deleteItems: [...deleted].filter((id) => before.has(id)),
    insertTargets,
    updateTargets,
    deleteTargets: [...targetsBefore.keys()].filter((id) => !targets.has(id) && !deleted.has(targetsBefore.get(id)!.itemId)),
    events,
  }
}
