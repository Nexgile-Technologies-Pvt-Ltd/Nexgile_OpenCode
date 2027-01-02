/**
 * What a change of a package means, for people who do not read YAML (PKG-6, docs/agents/changes.md).
 *
 *   const { changes, form, unreadable } = describeChanges(before.package, after.package)
 *   // { key: 'action.limit', kind: 'changed', risk: 'riskier', id: 'book-refund', before: { max: '5000.00', … }, after: { max: '8000.00', … } }
 *
 *   changedWords(change.before, change.after)        // the words of a long text that are different
 *   shorten(change.after, 4000)                      // short enough to send: a new file can have 1 MB
 *   usesOf(after.package.model, { part: 'rules', id: 'refund-allowed' })   // who uses it, also through others
 *
 * Nothing here is a sentence. A page has one for each pair of `CHANGE_KEYS`, in each of its languages.
 */
import { changeKeys } from './table.ts'
import { CHANGE_KINDS, type ChangeKind } from './types.ts'

export { compareConditions } from './conditions.ts'
export type { ConditionChange } from './conditions.ts'
export { connectionsChanged, connectionsReached } from './connections-reached.ts'
export { describeChanges } from './describe.ts'
export type { Version } from './describe.ts'
export { personNeedOf, talkNamesPerson, toolNeedsPerson } from './person-need.ts'
export type { PersonNeed } from './person-need.ts'
export { CHANGE_KINDS, RISKS, THING_KINDS } from './types.ts'
export { decidingSteps } from './steps.ts'
export { cutText, shorten, wordsBetween } from './shorten.ts'
export type { ShownPiece } from './shorten.ts'
export { shownValues } from './shown.ts'
export type { ShownLimits, ShownQuote, ShownValues } from './shown.ts'
export { namedBy, usesIn, usesOf } from './uses.ts'
export type { Named, Use } from './uses.ts'
export { changedWords } from './words.ts'
export type { TextPiece } from './words.ts'
export { withNewNames } from './references.ts'
export type { NewId } from './references.ts'
export type { Change, ChangeKind, PackageChanges, Risk, Standing, Thing, ValuePath } from './types.ts'

/** Every key that a change can have, with its kinds. */
export const CHANGE_KEYS: ReadonlyArray<{ key: string; kinds: readonly ChangeKind[] }> = [...changeKeys()]
  .map(([key, kinds]) => ({ key, kinds: CHANGE_KINDS.filter((kind) => kinds.has(kind)) }))
  .sort((a, b) => (a.key < b.key ? -1 : 1))
