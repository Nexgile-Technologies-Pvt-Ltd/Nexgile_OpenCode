/** What goes wrong and what is proposed for it, as the page has it (QUA-5, docs/agents/improve.md): which group is open, what stands in the table, and what a person may still do. */
import { type ComparedChange, compareChange, type ImproveState, ImproveStateSchema, type ProposedEdit, type TriedRun, type Way } from '@nexgile/agent-spec/improve'
import { STUDIO_IMPROVE_LIMITS as L, studioBranchesMeet, type StudioBranch, type StudioImprove, type StudioImproveChange, type StudioImproveChangeLook, type StudioImproveDecision, type StudioImprovePlace, type StudioWrongGroup, type StudioWrongLook } from '@nexgile/platform-client'
import { hunksOf, type Hunk } from '../changes/comparison'
import { isGroup } from '../unsent'

export const isOpen = ({ state }: Pick<StudioWrongLook, 'state'>): boolean => state === 'waiting' || state === 'running'

/** What was under way when the page was read before and is over now: a look, or the change for a group. `failed`: the page says why in its own place. */
export function overSince(before: Pick<StudioImprove, 'now' | 'changes'>, page: Pick<StudioImprove, 'now' | 'look' | 'changes'>): { over: 'look' | 'failed' } | { over: 'change'; group: string } | null {
  const was = new Set([before.now, ...before.changes].flatMap((one) => (one !== null && isOpen(one) ? [one.id] : [])))
  if (page.look !== null && was.has(page.look.id)) return { over: 'look' }
  // whoever took it over or said no a moment ago has read that already, and it must not take the place of what came of it
  const change = page.changes.find(({ id, state, decision }) => state === 'done' && decision === null && was.has(id))
  if (change) return { over: 'change', group: change.group.name }
  return [page.now, ...page.changes].some((one) => one?.state === 'failed' && was.has(one.id)) ? { over: 'failed' } : null
}

// ── where, and for how much ──────────────────────────────────────────────────

export const placeKey = ({ runtimeId, area }: Pick<StudioImprovePlace, 'runtimeId' | 'area'>): string => `${runtimeId} ${area}`
/** The one of the last look, else the first one that is there and has the package at work. */
export function firstPlace(places: readonly StudioImprovePlace[], last: StudioWrongLook | null): StudioImprovePlace | null {
  const before = last && places.find((one) => placeKey(one) === placeKey({ runtimeId: last.runtime.id, area: last.area }))
  return before ?? places.find(({ isThere, hasPackage }) => isThere && hasPackage) ?? places[0] ?? null
}

/** `1.50` out of what somebody typed, with a comma too. Null: that is no amount for it. */
export function amountOf(typed: string): string | null {
  const plain = typed.normalize('NFKC').trim().replace(',', '.')
  return /^\d{1,3}(?:\.\d{1,2})?$/.test(plain) && Number(plain) > 0 && Number(plain) <= L.usd ? plain : null
}

// ── the groups ───────────────────────────────────────────────────────────────

/** A group of the newest look, or one that is not in it any more and for which a change was tried. */
export interface GroupLine extends Pick<StudioWrongGroup, 'id' | 'name' | 'cause' | 'cases'> {
  /** Null: only a change is known of it. */
  now: StudioWrongGroup | null
  change: StudioImproveChange | null
}
export function linesOf({ look, changes }: Pick<StudioImprove, 'look' | 'changes'>): { now: GroupLine[]; before: GroupLine[] } {
  const changeOf = new Map(changes.map((change) => [change.group.id, change]))
  const groups = look?.report?.groups ?? []
  const known = new Set(groups.map(({ id }) => id))
  return {
    now: groups.map((group) => ({ ...group, now: group, change: changeOf.get(group.id) ?? null })),
    before: changes.filter(({ group }) => !known.has(group.id)).map((change) => ({ ...change.group, now: null, change })),
  }
}

/** A sign beside a group: what came of the change for it. Null: none was tried. */
export type Came = 'working' | 'proposed' | 'same' | 'worse' | 'missing' | 'nothing' | 'unfinished' | 'taken' | 'refused'
export function cameOf(change: StudioImproveChange | null): Came | null {
  if (change === null) return null
  if (isOpen(change)) return 'working'
  if (change.decision !== null) return change.decision
  if (change.state !== 'done') return 'unfinished'
  if (change.ended === 'no_way' || change.ended === 'no_model' || change.ended === 'no_cases') return 'nothing'
  return change.verdict === 'worse' || change.verdict === 'missing' || change.verdict === 'same' ? change.verdict : 'proposed'
}

// ── a change ─────────────────────────────────────────────────────────────────

/** What was tried, or null while nothing is known, or when a newer Runtime says it in another way. */
export function triedOf(look: Pick<StudioImproveChangeLook, 'tried'> | null): ImproveState | null {
  const read = look?.tried ? ImproveStateSchema.safeParse(look.tried) : null
  return read?.success ? read.data : null
}
export const proposalOf = (state: ImproveState | null): Way | null => (state === null || state.best === null ? null : (state.ways?.[state.best] ?? null))

/** What is being done now, while a change is tried. */
export type Doing = { at: 'cases' | 'tests'; done: number; of: number } | { at: 'writing' } | { at: 'ways'; way: number; ways: number; done: number; of: number }
export function doingOf(state: ImproveState): Doing {
  const of = state.cases.length
  if (state.before.length < of || of === 0) return { at: 'cases', done: state.before.length, of }
  if (state.ways === null) return { at: 'writing' }
  if (state.best === null) {
    const tried = state.ways.filter(({ left, edits }) => left === null && edits !== null)
    const at = tried.findIndex(({ runs }) => runs.length < of)
    const way = at === -1 ? tried.length - 1 : at
    return { at: 'ways', way: way + 1, ways: tried.length, done: tried[way]?.runs.length ?? 0, of }
  }
  return { at: 'tests', done: state.tests.filter(({ after }) => after.length > 0).length, of: state.testsOf }
}

export interface FileLines {
  path: string
  hunks: Hunk[]
}
export interface Changed {
  files: FileLines[]
  /** Lines that came or went. */
  lines: number
}
export function changedOf(files: NonNullable<StudioImproveChangeLook['files']>): Changed {
  const read = files.map(({ path, before, after }) => ({ path, hunks: hunksOf(before, after) }))
  return { files: read, lines: read.reduce((all, { hunks }) => all + hunks.reduce((sum, { lines }) => sum + lines.filter(({ kind }) => kind !== 'same').length, 0), 0) }
}

export type Compared = ComparedChange
export const comparedOf = (state: ImproveState): Compared => compareChange(state)
/** How a way did with the cases of the group. */
export const goodOf = (runs: readonly TriedRun[]): { good: number; of: number } => {
  const ran = runs.filter(({ result }) => result === 'good' || result === 'not_good')
  return { good: ran.filter(({ result }) => result === 'good').length, of: ran.length }
}

/** What a person can still do with it. */
export interface May {
  take: boolean
  change: boolean
  refuse: boolean
  /** Let it be tried again, with the newest version. */
  again: boolean
}
export function mayDo({ change, decision, isOutdated }: StudioImproveChangeLook, way: Way | null, mayEdit: boolean): May {
  const isOver = mayEdit && !isOpen(change)
  const said = decision !== null && !isLost(decision) ? decision.decision : null
  const isUndecided = isOver && said === null && way !== null
  return { take: isUndecided && way.edits !== null && !isOutdated, change: isUndecided && way.edits !== null, refuse: isUndecided, again: isOver && said !== 'taken' }
}
/** It was taken over into a branch, and that one went before it was brought in: nobody has the change, so it is decided again. */
export const isLost = ({ branch }: Pick<StudioImproveDecision, 'branch'>): boolean => branch !== null && branch.id === null && branch.arrivedIn === null

/** `repair`, or the first of `repair-2`, `repair-3` … that is free. */
export function newBranchName(branches: readonly Pick<StudioBranch, 'name'>[]): string {
  for (let number = 1; ; number++) {
    const name = number === 1 ? 'repair' : `repair-${number}`
    if (!branches.some((branch) => studioBranchesMeet(branch.name, name))) return name
  }
}

// ── what a person writes instead ─────────────────────────────────────────────

/** The words that a person can change: of a sentence, of an example and of what a tool says about itself. A limit is a number, and what the agent is told about stays. */
export type Draft = { edit: ProposedEdit; isIn: boolean }
export const draftsOf = (edits: readonly ProposedEdit[]): Draft[] => edits.map((edit) => ({ edit, isIn: true }))
/** Whether what the tab has kept is what somebody typed over these edits. */
export const isDraftOf = (edits: readonly ProposedEdit[]) => (kept: unknown): kept is Draft[] =>
  Array.isArray(kept) && kept.length === edits.length && kept.every((one: unknown, at) => {
    if (!isGroup(one) || typeof one.isIn !== 'boolean' || !isGroup(one.edit)) return false
    const typed = one.edit
    return Object.entries(edits[at]!).every(([field, value]) => (field === 'text' || field === 'asked' || field === 'answer' || field === 'to' || (field === 'limit' && typeof value === 'number') ? typeof typed[field] === typeof value : typed[field] === value))
  })
/** Null: something is empty, or nothing is left. */
export function ownOf(drafts: readonly Draft[]): ProposedEdit[] | null {
  const edits = drafts.filter(({ isIn }) => isIn).map(({ edit }): ProposedEdit => (edit.do === 'say' || edit.do === 'describe' ? { ...edit, text: edit.text.trim() } : edit.do === 'example' ? { ...edit, asked: edit.asked.trim(), answer: edit.answer.trim() } : edit))
  const isEmpty = edits.some((edit) => (edit.do === 'say' || edit.do === 'describe' ? edit.text === '' : edit.do === 'example' && (edit.asked === '' || edit.answer === '')))
  return edits.length === 0 || isEmpty ? null : edits
}
